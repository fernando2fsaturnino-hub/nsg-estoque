import './style.css';
import { initializeApp } from 'firebase/app';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, onSnapshot, writeBatch, increment, serverTimestamp,
  query, orderBy, limit, getDocs, getDoc
} from 'firebase/firestore';
import {
  initializeAuth, indexedDBLocalPersistence, browserLocalPersistence,
  signInWithEmailAndPassword, signOut, onAuthStateChanged, sendPasswordResetEmail
} from 'firebase/auth';
import { firebaseConfig, FAZENDA, ADMIN_EMAIL } from './config.js';
import DADOS from './dados-iniciais.js';

// ---------------- Atualização do aplicativo ----------------
const VERSAO = __VERSAO__;
const REPO = 'fernando2fsaturnino-hub/nsg-estoque';
const ehApp = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const numVer = (v) => String(v || '').replace(/^v/, '').split('.').map((x) => parseInt(x) || 0);
const maisNova = (a, b) => { const x = numVer(a), y = numVer(b); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
let ultimaChecagem = 0;
// Onde o app procura a versão nova: primeiro no site da fazenda (Firebase Hosting),
// que funciona com o código no GitHub privado; o GitHub fica só como reserva.
const SITE = 'https://nsg-estoque.web.app';
async function buscarUltimaVersao() {
  try {
    const r = await fetch(SITE + '/versao.json?t=' + Date.now(), { cache: 'no-store' });
    if (r.ok) { const j = await r.json(); if (j.versao && j.apk) return { tag: 'v' + j.versao, url: j.apk }; }
  } catch {}
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { cache: 'no-store' });
    if (r.ok) { const j = await r.json(); const apk = (j.assets || []).find((a) => a.name.endsWith('.apk')); if (apk) return { tag: j.tag_name, url: apk.browser_download_url }; }
  } catch {}
  return null;
}
async function checarAtualizacao(manual = false) {
  if (!ehApp()) { if (manual) { toast('Versão web: atualizando...'); setTimeout(() => location.reload(), 600); } return; }
  if (!manual && Date.now() - ultimaChecagem < 30 * 60 * 1000) return;
  ultimaChecagem = Date.now();
  try {
    const ult = await buscarUltimaVersao();
    if (!ult) { if (manual) toast('Não foi possível verificar agora', 'erro'); return; }
    if (VERSAO !== 'dev' && maisNova(ult.tag, VERSAO)) {
      S.atualizacao = { versao: ult.tag.replace(/^v/, ''), url: ult.url };
      agendarRender();
    } else { S.atualizacao = null; if (manual) toast('Você já está na versão mais nova (' + VERSAO + ')'); }
  } catch { if (manual) toast('Sem internet para verificar atualização', 'erro'); }
}
function baixarAtualizacao() {
  if (!S.atualizacao) return;
  toast('Baixando a nova versão... ao terminar, toque no arquivo para instalar');
  window.location.href = S.atualizacao.url;
}

// ---------------- Firebase ----------------
const fbApp = initializeApp(firebaseConfig);
const db = initializeFirestore(fbApp, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
});
const auth = initializeAuth(fbApp, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });

// ---------------- Estado ----------------
const S = {
  user: null, papel: null, nomeUsuario: '',
  produtos: [], lotes: [], movs: [], aplic: [], comb: [],
  maquinas: [], talhoes: [], usuarios: [], pend: [], tanque: null,
  tela: 'inicio', filtroSeg: 'Todos', busca: '', online: navigator.onLine,
  pendentes: false, carregado: false, atualizacao: null
};
let unsubs = [];

const SEGMENTOS = ['Herbicida', 'Fungicida', 'Inseticida', 'Nutrição', 'Tratamento de sementes', 'Adjuvante', 'Biológico', 'Outros'];
const $app = document.getElementById('app');

// ---------------- Utilidades ----------------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => { if (v === null || v === undefined || v === '') return NaN; return parseFloat(String(v).replace(/\./g, (m, i, s) => (s.includes(',') ? '' : m)).replace(',', '.')); };
const fmt = (n, d = 1) => (isNaN(n) || n === null || n === undefined) ? '–' : Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: d });
const hoje = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const dataBR = (s) => s ? s.split('-').reverse().join('/') : '–';
const slug = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const diasPara = (iso) => { if (!iso) return null; const a = new Date(iso + 'T00:00:00'); const b = new Date(hoje() + 'T00:00:00'); return Math.round((a - b) / 86400000); };
const situacaoLote = (iso) => { const d = diasPara(iso); if (d === null) return { txt: 'Sem validade', cls: 'cinza' }; if (d < 0) return { txt: 'Vencido', cls: 'vermelho' }; if (d <= 90) return { txt: `Vence em ${d} dias`, cls: 'amarelo' }; return { txt: 'OK', cls: 'verde' }; };
const podeLancar = () => S.papel === 'admin' || S.papel === 'lanca';
const isAdmin = () => S.papel === 'admin';
const quem = () => ({ usuario: S.user?.email || '', usuarioNome: S.nomeUsuario || S.user?.email || '' });
const prodPorId = (id) => S.produtos.find((p) => p.id === id);

function toast(msg, tipo = 'ok') {
  const t = document.createElement('div');
  t.className = `toast ${tipo}`; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 3200);
}

// grava sem esperar o servidor (funciona offline; sincroniza quando voltar a internet)
function gravar(batch, msg) {
  batch.commit().catch((e) => { console.error(e); toast('Erro ao salvar: ' + (e.code === 'permission-denied' ? 'sem permissão' : e.message), 'erro'); });
  toast(S.online ? msg : msg + ' (sem internet – sincroniza depois)');
}

// ---------------- Login ----------------
function telaLogin(erro = '') {
  $app.innerHTML = `
  <div class="login">
    <img src="./logo-fazenda.png" class="login-fazenda" alt="${esc(FAZENDA.nome)}">
    <h2>Controle de Estoque</h2>
    <form id="fLogin">
      <label>E-mail<input name="email" type="email" autocomplete="username" required></label>
      <label>Senha<input name="senha" type="password" autocomplete="current-password" required></label>
      ${erro ? `<p class="erro">${esc(erro)}</p>` : ''}
      <button class="btn primario" type="submit">Entrar</button>
      <button class="btn link" type="button" id="esqueci">Esqueci minha senha</button>
    </form>
    ${/iphone|ipad|ipod/i.test(navigator.userAgent) && !navigator.standalone ? `<div class="dica-ios">📲 <b>Para instalar no iPhone:</b> no Safari, toque em <b>Compartilhar</b> (quadrado com seta ↑) → <b>Adicionar à Tela de Início</b> → <b>Adicionar</b>.</div>` : ''}
    <div class="rodape"><span>Assistência técnica</span><img src="./logo-agrosatur.png" class="login-logo" alt="AgroSatur Consultoria"><span>${esc(FAZENDA.local)}</span></div>
  </div>`;
  document.getElementById('fLogin').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const b = e.target.querySelector('button[type=submit]'); b.disabled = true; b.textContent = 'Entrando...';
    try { await signInWithEmailAndPassword(auth, f.get('email').trim(), f.get('senha')); }
    catch (err) {
      const m = { 'auth/invalid-credential': 'E-mail ou senha incorretos.', 'auth/network-request-failed': 'Sem internet. O primeiro acesso precisa de conexão.', 'auth/too-many-requests': 'Muitas tentativas. Aguarde alguns minutos.' };
      telaLogin(m[err.code] || 'Não foi possível entrar (' + err.code + ').');
    }
  };
  document.getElementById('esqueci').onclick = async () => {
    const email = document.querySelector('#fLogin [name=email]').value.trim();
    if (!email) return toast('Digite seu e-mail primeiro', 'erro');
    try { await sendPasswordResetEmail(auth, email); toast('Enviamos um link para redefinir a senha no seu e-mail'); }
    catch { toast('Não foi possível enviar o e-mail', 'erro'); }
  };
}

onAuthStateChanged(auth, async (u) => {
  unsubs.forEach((f) => f()); unsubs = [];
  S.user = u; S.carregado = false;
  if (!u) { telaLogin(); return; }
  const email = u.email.toLowerCase();
  if (email === ADMIN_EMAIL.toLowerCase()) { S.papel = 'admin'; S.nomeUsuario = 'Fernando (AgroSatur)'; }
  else {
    try {
      const d = await getDoc(doc(db, 'usuarios', email));
      if (!d.exists()) {
        $app.innerHTML = `<div class="login"><img src="./logo-fazenda.png" class="login-fazenda"><h2>Acesso ainda não liberado</h2>
          <p>O login <b>${esc(email)}</b> existe, mas ainda não foi cadastrado no aplicativo. Peça ao administrador para liberar seu acesso em <i>Mais → Usuários</i>.</p>
          <button class="btn" id="sair">Sair</button></div>`;
        document.getElementById('sair').onclick = () => signOut(auth);
        return;
      }
      S.papel = d.data().papel; S.nomeUsuario = d.data().nome || email;
    } catch (e) {
      // offline sem cache: tenta seguir como consulta
      S.papel = S.papel || 'consulta';
    }
  }
  iniciarDados();
  checarAtualizacao();
});

// ---------------- Dados em tempo real ----------------
function ouvir(q, chave, mapa) {
  const un = onSnapshot(q, { includeMetadataChanges: true }, (snap) => {
    S[chave] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (mapa) S[chave] = mapa(S[chave]);
    S.pendentes = snap.metadata.hasPendingWrites;
    S.carregado = true;
    agendarRender();
  }, (err) => { console.error(chave, err); if (err.code === 'permission-denied') toast('Sem permissão para ler ' + chave, 'erro'); });
  unsubs.push(un);
}
function iniciarDados() {
  const ord = (arr) => arr.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  ouvir(collection(db, 'produtos'), 'produtos', ord);
  ouvir(collection(db, 'lotes'), 'lotes');
  ouvir(query(collection(db, 'movimentos'), orderBy('data', 'desc'), limit(800)), 'movs');
  ouvir(query(collection(db, 'aplicacoes'), orderBy('data', 'desc'), limit(300)), 'aplic');
  ouvir(query(collection(db, 'combustivel'), orderBy('data', 'desc'), limit(800)), 'comb');
  ouvir(collection(db, 'maquinas'), 'maquinas', ord);
  ouvir(collection(db, 'talhoes'), 'talhoes', ord);
  ouvir(collection(db, 'pendentes'), 'pend', (a) => a.sort((x, y) => (y.data || '').localeCompare(x.data || '')));
  const un = onSnapshot(doc(db, 'config', 'tanque'), (d) => { S.tanque = d.exists() ? d.data() : null; agendarRender(); });
  unsubs.push(un);
  if (isAdmin()) ouvir(collection(db, 'usuarios'), 'usuarios');
  render();
}
let rafPend = false;
function agendarRender() { if (rafPend) return; rafPend = true; requestAnimationFrame(() => { rafPend = false; if (!document.querySelector('.modal')) render(); }); }

window.addEventListener('online', () => { S.online = true; agendarRender(); });
window.addEventListener('offline', () => { S.online = false; agendarRender(); });

// ---------------- Layout ----------------
const ABAS = [
  ['inicio', 'Início', '🏠'], ['estoque', 'Estoque', '📦'], ['aplicacoes', 'Aplicações', '🚜'],
  ['combustivel', 'Diesel', '⛽'], ['mais', 'Mais', '☰']
];
function render() {
  if (!S.user) return;
  const y = window.scrollY;
  const telas = { inicio: telaInicio, estoque: telaEstoque, aplicacoes: telaAplicacoes, combustivel: telaCombustivel, mais: telaMais, vencimentos: telaVencimentos, historico: telaHistorico, usuarios: telaUsuarios, cadastros: telaCadastros };
  $app.innerHTML = `
    <header class="topo">
      <img src="./emblema-fazenda.png" alt="">
      <div><b>${esc(FAZENDA.nome)}</b><small>Estoque · ${esc(S.nomeUsuario)}</small></div>
      <span class="status ${S.online ? (S.pendentes ? 'pend' : 'on') : 'off'}">${S.online ? (S.pendentes ? 'Sincronizando' : 'Online') : 'Offline'}</span>
    </header>
    ${S.atualizacao ? `<div class="faixa-atualizacao"><span>🔔 Nova versão ${esc(S.atualizacao.versao)} disponível</span><button data-acao="atualizar">Atualizar</button></div>` : ''}
    <main id="conteudo">${(telas[S.tela] || telaInicio)()}</main>
    <nav class="abas">${ABAS.map(([k, t, i]) => `<button data-aba="${k}" class="${S.tela === k || (k === 'mais' && ['vencimentos', 'historico', 'usuarios', 'cadastros'].includes(S.tela)) ? 'ativa' : ''}"><span>${i}</span>${t}</button>`).join('')}</nav>`;
  ligarEventos();
  window.scrollTo(0, y);
}
function irPara(tela) { S.tela = tela; render(); window.scrollTo(0, 0); }

// ---------------- Telas ----------------
function alertasLotes() {
  return S.lotes.filter((l) => l.validade && diasPara(l.validade) <= 90).sort((a, b) => a.validade.localeCompare(b.validade));
}
function telaInicio() {
  if (!S.carregado) return `<div class="vazio">Carregando dados...</div>`;
  if (!S.produtos.length) {
    return `<div class="card"><h3>Bem-vindo!</h3><p>O estoque ainda está vazio.</p>
      ${isAdmin() ? `<p>Toque abaixo para carregar o estoque da contagem de 10/12/2026 (${DADOS.produtos.length} produtos, talhões e máquinas).</p><button class="btn primario" data-acao="importar">Carregar estoque inicial</button>` : '<p>Aguarde o administrador carregar o estoque inicial.</p>'}</div>`;
  }
  const L = S.produtos.filter((p) => p.unid === 'L').reduce((a, p) => a + (p.qtd || 0), 0);
  const K = S.produtos.filter((p) => p.unid === 'kg').reduce((a, p) => a + (p.qtd || 0), 0);
  const al = alertasLotes();
  const venc = al.filter((l) => diasPara(l.validade) < 0).length;
  const ult = S.movs.slice(0, 6);
  const t = S.tanque;
  const pct = t && t.capacidade ? Math.max(0, Math.min(100, (t.saldo / t.capacidade) * 100)) : null;
  return `
    <div class="kpis">
      <div class="kpi"><b>${S.produtos.filter((p) => (p.qtd || 0) > 0).length}</b><span>produtos com saldo</span></div>
      <div class="kpi"><b>${fmt(L, 0)}</b><span>litros em estoque</span></div>
      <div class="kpi"><b>${fmt(K, 0)}</b><span>kg em estoque</span></div>
      <div class="kpi ${venc ? 'alerta' : ''}" data-ir="vencimentos"><b>${venc}</b><span>lotes vencidos</span></div>
    </div>
    ${podeLancar() ? `<div class="atalhos">
      <button class="btn primario" data-acao="nova-aplicacao">🚜 Nova aplicação</button>
      <button class="btn" data-acao="nova-saida">➖ Saída de produto</button>
      <button class="btn" data-acao="nova-entrada">➕ Entrada (NF)</button>
      <button class="btn" data-acao="abastecer">⛽ Abastecer máquina</button>
    </div>` : ''}
    ${S.pend.length ? `<div class="card destaque"><h3>📷 Lançamentos por foto aguardando (${S.pend.length})</h3>
      ${S.pend.map((p) => `<div class="linha"><span>${p.tipo === 'entrada' ? 'Entrada' : 'Saída'} · ${dataBR(p.data)}<small>${esc(p.nota || 'sem observação')} · ${esc(p.usuarioNome || '')}</small></span>
        <span class="acoes"><button class="mini" data-pend-foto="${p.fotoId}">ver</button>${podeLancar() ? `<button class="mini" data-pend-lancar="${p.id}">lançar</button>` : ''}${isAdmin() ? `<button class="x" data-pend-descartar="${p.id}">✕</button>` : ''}</span></div>`).join('')}</div>` : ''}
    ${t ? `<div class="card"><h3>Tanque de diesel</h3><div class="barra"><div style="width:${pct ?? 0}%"></div></div>
      <p><b>${fmt(t.saldo, 0)} L</b>${t.capacidade ? ` de ${fmt(t.capacidade, 0)} L` : ''}</p></div>` : ''}
    <div class="card"><h3>Validades (até 90 dias) <button class="mini" data-ir="vencimentos">ver todos</button></h3>
      ${al.length ? al.slice(0, 8).map((l) => { const s = situacaoLote(l.validade); return `<div class="linha"><span>${esc(l.produto)}<small>Lote ${esc(l.lote || '–')} · ${fmt(l.qtd)} ${esc(l.unid || '')}</small></span><span class="tag ${s.cls}">${s.txt}<small>${dataBR(l.validade)}</small></span></div>`; }).join('') : '<p class="cinza-txt">Nenhum lote vencendo.</p>'}
    </div>
    <div class="card"><h3>Últimas movimentações <button class="mini" data-ir="historico">ver tudo</button></h3>
      ${ult.length ? ult.map(linhaMov).join('') : '<p class="cinza-txt">Nenhuma movimentação ainda.</p>'}
    </div>`;
}
function linhaMov(m) {
  const sinal = m.tipo === 'entrada' ? '+' : m.tipo === 'ajuste' ? (m.qtd >= 0 ? '+' : '') : '−';
  const q = m.tipo === 'ajuste' ? m.qtd : Math.abs(m.qtd);
  const rot = { entrada: 'Entrada', saida: 'Saída', ajuste: 'Ajuste', aplicacao: 'Aplicação' }[m.tipo] || m.tipo;
  return `<div class="linha mov ${m.tipo}" data-mov="${m.id}"><span>${esc(m.produtoNome)}<small>${dataBR(m.data)} · ${rot}${m.talhao ? ' · ' + esc(m.talhao) : ''}${m.nf ? ' · NF ' + esc(m.nf) : ''} · ${esc(m.usuarioNome || '')}${m.fotoId ? ' · 📷' : ''}</small></span><b>${sinal}${fmt(q, 2)} ${esc(m.unid)}</b></div>`;
}
function telaEstoque() {
  const b = S.busca.toLowerCase();
  let lista = S.produtos.filter((p) => (S.filtroSeg === 'Todos' || p.segmento === S.filtroSeg) && (!b || (p.nome + ' ' + (p.ativo || '') + ' ' + (p.marca || '')).toLowerCase().includes(b)));
  const segs = ['Todos', ...SEGMENTOS.filter((s) => S.produtos.some((p) => p.segmento === s))];
  return `
    <div class="busca"><input id="busca" placeholder="🔍 Buscar produto, ativo ou marca" value="${esc(S.busca)}"></div>
    <div class="chips">${segs.map((s) => `<button class="chip ${S.filtroSeg === s ? 'ativo' : ''}" data-seg="${esc(s)}">${esc(s)}</button>`).join('')}</div>
    ${isAdmin() ? `<button class="btn mini-btn" data-acao="novo-produto">+ Cadastrar produto</button>` : ''}
    <div class="lista">${lista.map((p) => {
      const ls = S.lotes.filter((l) => l.produtoId === p.id && l.validade);
      const pior = ls.map((l) => situacaoLote(l.validade)).find((s) => s.cls === 'vermelho') || ls.map((l) => situacaoLote(l.validade)).find((s) => s.cls === 'amarelo');
      return `<div class="item" data-prod="${p.id}"><div><b>${esc(p.nome)}</b><small>${esc(p.segmento)}${p.marca ? ' · ' + esc(p.marca) : ''}</small>${pior ? `<span class="tag ${pior.cls}">${pior.txt}</span>` : ''}</div>
        <div class="qtd ${(p.qtd || 0) <= 0 ? 'zero' : ''}">${fmt(p.qtd, 2)}<small>${esc(p.unid)}</small></div></div>`;
    }).join('') || '<div class="vazio">Nenhum produto encontrado.</div>'}</div>`;
}
function telaAplicacoes() {
  return `${podeLancar() ? `<button class="btn primario largo" data-acao="nova-aplicacao">🚜 Registrar nova aplicação</button>` : ''}
    <div class="lista">${S.aplic.map((a) => `<div class="card aplic" data-aplic="${a.id}">
      <div class="aplic-cab"><b>${dataBR(a.data)} · ${esc(a.talhao)}</b><span>${fmt(a.area, 1)} ha</span></div>
      <small>${esc(a.operador || '')}${a.maquina ? ' · ' + esc(a.maquina) : ''}${a.vazao ? ' · ' + fmt(a.vazao) + ' L/ha' : ''}</small>
      <ul>${(a.itens || []).map((i) => `<li>${esc(i.produtoNome)} – ${fmt(i.dose, 3)} ${esc(i.unid)}/ha <b>(${fmt(i.consumo, 2)} ${esc(i.unid)})</b></li>`).join('')}</ul>
      ${a.obs ? `<small>Obs.: ${esc(a.obs)}</small>` : ''}<small class="cinza-txt">Lançado por ${esc(a.usuarioNome || '')}</small>
      ${isAdmin() ? `<button class="mini perigo" data-excluir-aplic="${a.id}">Excluir e devolver ao estoque</button>` : ''}
    </div>`).join('') || '<div class="vazio">Nenhuma aplicação registrada.</div>'}</div>`;
}
function consumoMaquinas() {
  // L/h entre abastecimentos com horímetro, por máquina
  const porMaq = {};
  [...S.comb].filter((c) => c.tipo === 'abastecimento').sort((a, b) => (a.data + (a.horimetro || 0)).localeCompare(b.data + (b.horimetro || 0))).forEach((c) => {
    const m = porMaq[c.maquina] ||= { litros30: 0, litrosTot: 0, ultHor: null, lph: [] };
    if (diasPara(c.data) >= -30) m.litros30 += c.litros;
    m.litrosTot += c.litros;
    if (c.horimetro && m.ultHor !== null && c.horimetro > m.ultHor) m.lph.push(c.litros / (c.horimetro - m.ultHor));
    if (c.horimetro) m.ultHor = c.horimetro;
  });
  return porMaq;
}
function telaCombustivel() {
  const t = S.tanque;
  const pct = t && t.capacidade ? Math.max(0, Math.min(100, (t.saldo / t.capacidade) * 100)) : 0;
  const cm = consumoMaquinas();
  return `
    <div class="card"><h3>Tanque de diesel ${isAdmin() ? '<button class="mini" data-acao="config-tanque">configurar</button>' : ''}</h3>
      ${t ? `<div class="barra grande"><div style="width:${pct}%"></div></div><p class="saldo"><b>${fmt(t.saldo, 0)} L</b>${t.capacidade ? ` de ${fmt(t.capacidade, 0)} L` : ''}</p>` : `<p>Tanque não configurado. ${isAdmin() ? 'Toque em configurar.' : ''}</p>`}
      ${podeLancar() ? `<div class="atalhos dois"><button class="btn primario" data-acao="abastecer">⛽ Abastecer máquina</button><button class="btn" data-acao="entrada-diesel">➕ Entrada no tanque</button></div>` : ''}
    </div>
    <div class="card"><h3>Consumo por máquina</h3>
      ${Object.keys(cm).length ? Object.entries(cm).map(([m, v]) => `<div class="linha"><span>${esc(m)}<small>Últimos 30 dias: ${fmt(v.litros30, 0)} L · Total: ${fmt(v.litrosTot, 0)} L</small></span><b>${v.lph.length ? fmt(v.lph.slice(-5).reduce((a, b) => a + b, 0) / Math.min(5, v.lph.length), 1) + ' L/h' : '–'}</b></div>`).join('') : '<p class="cinza-txt">Sem abastecimentos ainda.</p>'}
      <small class="cinza-txt">L/h calculado pelo horímetro (média dos 5 últimos abastecimentos).</small>
    </div>
    <div class="card"><h3>Histórico</h3>
      ${S.comb.map((c) => `<div class="linha mov ${c.tipo === 'entrada' ? 'entrada' : 'saida'}"><span>${c.tipo === 'entrada' ? 'Entrada no tanque' + (c.fornecedor ? ' · ' + esc(c.fornecedor) : '') : esc(c.maquina)}<small>${dataBR(c.data)}${c.operador ? ' · ' + esc(c.operador) : ''}${c.horimetro ? ' · Horím. ' + fmt(c.horimetro, 1) : ''}${c.atividade ? ' · ' + esc(c.atividade) : ''}${c.nf ? ' · NF ' + esc(c.nf) : ''} · ${esc(c.usuarioNome || '')}</small></span>
        <b>${c.tipo === 'entrada' ? '+' : '−'}${fmt(c.litros, 0)} L</b>${isAdmin() ? `<button class="x" data-excluir-comb="${c.id}">✕</button>` : ''}</div>`).join('') || '<p class="cinza-txt">Nenhum registro.</p>'}
    </div>`;
}
function telaMais() {
  return `<div class="menu">
    <button data-ir="vencimentos">📅 Lotes e validades</button>
    <button data-ir="historico">📜 Histórico de movimentações</button>
    ${isAdmin() ? '<button data-ir="cadastros">🗂️ Talhões e máquinas</button><button data-ir="usuarios">👥 Usuários e permissões</button>' : ''}
    <button data-acao="sair">🚪 Sair (${esc(S.user.email)})</button>
  </div>
  <div class="card sobre"><img src="./logo-fazenda.png" class="sobre-fazenda" alt=""><img src="./logo-agrosatur.png" alt="AgroSatur"><p><b>${esc(FAZENDA.nome)}</b><br>${esc(FAZENDA.local)} · Proprietário: ${esc(FAZENDA.proprietario)}<br>Responsável técnico: ${esc(FAZENDA.responsavel)}</p><small class="cinza-txt">Versão ${esc(VERSAO)} · funciona sem internet e sincroniza sozinho</small><br><button class="mini" data-acao="checar-versao">Verificar atualização</button></div>`;
}
function telaVencimentos() {
  const ls = [...S.lotes].sort((a, b) => (a.validade || '9999').localeCompare(b.validade || '9999'));
  return `<button class="voltar" data-ir="mais">‹ Voltar</button><h2>Lotes e validades</h2>
    ${podeLancar() ? '<button class="btn mini-btn" data-acao="novo-lote">+ Registrar lote</button>' : ''}
    <div class="lista">${ls.map((l) => { const s = situacaoLote(l.validade); return `<div class="item"><div><b>${esc(l.produto)}</b><small>Lote ${esc(l.lote || '–')} · ${fmt(l.qtd)} ${esc(l.unid || '')}${l.obs ? ' · ' + esc(l.obs) : ''}</small></div><div class="dir"><span class="tag ${s.cls}">${s.txt}</span><small>${dataBR(l.validade)}</small>${isAdmin() ? `<button class="x" data-excluir-lote="${l.id}">✕</button>` : ''}</div></div>`; }).join('') || '<div class="vazio">Nenhum lote.</div>'}</div>`;
}
function telaHistorico() {
  return `<button class="voltar" data-ir="mais">‹ Voltar</button><h2>Histórico de movimentações</h2>
    <div class="card">${S.movs.map(linhaMov).join('') || '<p class="cinza-txt">Nenhuma movimentação.</p>'}</div>
    ${true ? '<small class="cinza-txt">Toque em uma movimentação para ver os detalhes, a foto ou excluir.</small>' : ''}`;
}
function telaCadastros() {
  return `<button class="voltar" data-ir="mais">‹ Voltar</button><h2>Talhões</h2>
    <div class="card">${S.talhoes.map((t) => `<div class="linha"><span>${esc(t.nome)}</span><b>${fmt(t.area, 1)} ha</b><button class="x" data-excluir-talhao="${t.id}">✕</button></div>`).join('')}
    <form class="inline" id="fTalhao"><input name="nome" placeholder="Nome do talhão" required><input name="area" placeholder="ha" inputmode="decimal" required><button class="btn primario">+</button></form></div>
    <h2>Máquinas</h2>
    <div class="card">${S.maquinas.map((m) => `<div class="linha"><span>${esc(m.nome)}</span><button class="x" data-excluir-maquina="${m.id}">✕</button></div>`).join('')}
    <form class="inline" id="fMaquina"><input name="nome" placeholder="Ex.: Trator JD 6110J" required><button class="btn primario">+</button></form></div>`;
}
function telaUsuarios() {
  const rot = { admin: 'Administrador', lanca: 'Lança e consulta', consulta: 'Só consulta' };
  return `<button class="voltar" data-ir="mais">‹ Voltar</button><h2>Usuários</h2>
    <div class="card info"><p><b>Como liberar alguém:</b> 1) crie o login (e-mail e senha) no Firebase → Authentication → Adicionar usuário; 2) cadastre o mesmo e-mail aqui e escolha a permissão.</p></div>
    <div class="card"><div class="linha"><span>${esc(ADMIN_EMAIL)}<small>Administrador principal</small></span></div>
    ${S.usuarios.map((u) => `<div class="linha"><span>${esc(u.nome)}<small>${esc(u.id)} · ${rot[u.papel] || u.papel}</small></span><button class="x" data-excluir-usuario="${esc(u.id)}">✕</button></div>`).join('')}</div>
    <form class="card form" id="fUsuario"><h3>Liberar acesso</h3>
      <label>Nome<input name="nome" required></label>
      <label>E-mail de login<input name="email" type="email" required></label>
      <label>Permissão<select name="papel"><option value="lanca">Lança e consulta</option><option value="consulta">Só consulta</option><option value="admin">Administrador</option></select></label>
      <button class="btn primario">Salvar</button></form>`;
}

// ---------------- Modais / formulários ----------------
function modal(titulo, corpo, onSubmit) {
  const m = document.createElement('div');
  m.className = 'modal';
  m.innerHTML = `<div class="sheet"><div class="sheet-cab"><h3>${titulo}</h3><button class="x" data-fechar>✕</button></div><form>${corpo}</form></div>`;
  document.body.appendChild(m);
  document.body.classList.add('travado');
  const fechar = () => { m.remove(); document.body.classList.remove('travado'); render(); };
  m.querySelector('[data-fechar]').onclick = fechar;
  m.addEventListener('click', (e) => { if (e.target === m) fechar(); });
  const form = m.querySelector('form');
  form.onsubmit = (e) => { e.preventDefault(); if (onSubmit(new FormData(form), form) !== false) fechar(); };
  return { m, form, fechar };
}
const optProdutos = (sel = '') => `<option value="">Selecione...</option>` + SEGMENTOS.map((s) => {
  const ps = S.produtos.filter((p) => p.segmento === s); if (!ps.length) return '';
  return `<optgroup label="${esc(s)}">${ps.map((p) => `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>${esc(p.nome)} (${fmt(p.qtd, 2)} ${esc(p.unid)})</option>`).join('')}</optgroup>`;
}).join('');

// ---------- Fotos (comprimidas e guardadas no próprio banco, sem custo) ----------
function comprimirFoto(file, max = 1100, q = 0.62) {
  return new Promise((ok, erro) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      let d = c.toDataURL('image/jpeg', q); if (d.length > 900000) d = c.toDataURL('image/jpeg', 0.4);
      ok(d);
    };
    img.onerror = erro; img.src = url;
  });
}
function blocoFoto() {
  return `<div class="foto-box"><div class="foto-btns">
      <label class="btn">📷 Tirar foto<input type="file" accept="image/*" capture="environment" data-foto hidden></label>
      <label class="btn">🖼️ Galeria<input type="file" accept="image/*" data-foto hidden></label></div>
    <img class="foto-prev" hidden alt=""></div>`;
}
function ligarFoto(form, estado) {
  form.querySelectorAll('[data-foto]').forEach((inp) => inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    try { estado.foto = await comprimirFoto(f); const im = form.querySelector('.foto-prev'); im.src = estado.foto; im.hidden = false; }
    catch { toast('Não foi possível ler a foto', 'erro'); }
  });
}
function salvarFoto(b, dataUrl, info) {
  const ref = doc(collection(db, 'fotos'));
  b.set(ref, { img: dataUrl, ...info, ...quem(), criadoEm: serverTimestamp() });
  return ref.id;
}
async function verFoto(fotoId, titulo = 'Foto') {
  const m = document.createElement('div'); m.className = 'modal visor';
  m.innerHTML = `<div class="sheet"><div class="sheet-cab"><h3>${esc(titulo)}</h3><button class="x">✕</button></div><p class="cinza-txt">Carregando foto...</p></div>`;
  document.body.appendChild(m); m.querySelector('.x').onclick = () => m.remove(); m.onclick = (e) => { if (e.target === m) m.remove(); };
  try { const d = await getDoc(doc(db, 'fotos', fotoId)); m.querySelector('p').outerHTML = d.exists() ? `<img src="${d.data().img}" class="foto-grande">` : '<p>Foto não encontrada (pode estar sincronizando).</p>'; }
  catch { m.querySelector('p').textContent = 'Sem internet para carregar a foto.'; }
}

function formMovimento(tipo, produtoId = '', pendente = null) {
  const titulos = { entrada: 'Entrada de produto', saida: 'Saída de produto', ajuste: 'Ajuste de estoque (contagem)' };
  const estado = { modo: pendente ? 'digitado' : 'digitado', foto: null };
  const alterna = tipo === 'ajuste' || pendente ? '' : `<div class="modo"><button type="button" data-modo="digitado" class="ativo">⌨️ Digitado</button><button type="button" data-modo="foto">📷 Por foto</button></div>
    <div class="dica-foto" hidden>Tire a foto da <b>nota fiscal</b>${tipo === 'saida' ? ', da <b>requisição</b> ou dos <b>produtos retirados</b>' : ' ou dos <b>produtos recebidos</b>'}. Se souber, preencha produto e quantidade e o estoque já é atualizado. Se não, salve só a foto e o responsável faz o lançamento depois.</div>
    <div class="area-foto" hidden>${blocoFoto()}</div>`;
  const corpo = `${alterna}
    ${pendente ? `<button type="button" class="btn mini-btn" data-verfoto>📷 Ver a foto enviada${pendente.nota ? ' · ' + esc(pendente.nota) : ''}</button>` : ''}
    <label>Produto<select name="produto">${optProdutos(produtoId)}</select></label>
    <label>Data<input type="date" name="data" value="${pendente?.data || hoje()}" required></label>
    <label>${tipo === 'ajuste' ? 'Quantidade contada (saldo real)' : 'Quantidade'} <span id="und"></span><input name="qtd" inputmode="decimal"></label>
    ${tipo === 'entrada' ? `<label>Nota fiscal<input name="nf"></label><label>Fornecedor<input name="fornecedor"></label>
      <div class="dupla"><label>Lote<input name="lote"></label><label>Validade<input type="date" name="validade"></label></div>` : ''}
    ${tipo === 'saida' ? `<label>Destino / talhão<input name="talhao" list="dlTalhoes"></label><datalist id="dlTalhoes">${S.talhoes.map((t) => `<option value="${esc(t.nome)}">`).join('')}</datalist>` : ''}
    <label>Observação<input name="obs" value="${esc(pendente?.nota || '')}"></label>
    <button class="btn primario largo" id="btSalvar">Salvar</button>`;
  const { form } = modal(titulos[tipo], corpo, (f) => {
    const p = prodPorId(f.get('produto')); const q = num(f.get('qtd'));
    const temDados = p && !isNaN(q);
    // modo foto sem produto/quantidade -> fica pendente para o responsável lançar
    if (estado.modo === 'foto' && !temDados) {
      if (!estado.foto) { toast('Tire ou escolha a foto', 'erro'); return false; }
      const b = writeBatch(db);
      const fotoId = salvarFoto(b, estado.foto, { tipo });
      b.set(doc(collection(db, 'pendentes')), { tipo, fotoId, data: f.get('data'), nota: f.get('obs') || '', ...quem(), criadoEm: serverTimestamp() });
      gravar(b, 'Foto enviada – aguardando lançamento');
      return;
    }
    if (!p) { toast('Escolha o produto', 'erro'); return false; }
    if (isNaN(q) || q < 0) { toast('Quantidade inválida', 'erro'); return false; }
    let delta = tipo === 'entrada' ? q : tipo === 'saida' ? -q : q - (p.qtd || 0);
    if (tipo === 'saida' && q > (p.qtd || 0) && !confirm(`O saldo de ${p.nome} é ${fmt(p.qtd, 2)} ${p.unid}. Lançar a saída mesmo assim?`)) return false;
    const b = writeBatch(db);
    let fotoId = pendente?.fotoId || '';
    if (estado.foto) fotoId = salvarFoto(b, estado.foto, { tipo, produtoNome: p.nome });
    const mref = doc(collection(db, 'movimentos'));
    b.set(mref, { tipo, produtoId: p.id, produtoNome: p.nome, unid: p.unid, qtd: tipo === 'ajuste' ? delta : q, data: f.get('data'), fotoId,
      nf: f.get('nf') || '', fornecedor: f.get('fornecedor') || '', talhao: f.get('talhao') || '', obs: f.get('obs') || '', ...quem(), criadoEm: serverTimestamp() });
    b.update(doc(db, 'produtos', p.id), { qtd: increment(delta), atualizadoEm: serverTimestamp() });
    if (tipo === 'entrada' && (f.get('lote') || f.get('validade'))) {
      b.set(doc(collection(db, 'lotes')), { produtoId: p.id, produto: p.nome, lote: f.get('lote') || '', validade: f.get('validade') || '', qtd: q, unid: p.unid, obs: f.get('nf') ? 'NF ' + f.get('nf') : '', ...quem(), criadoEm: serverTimestamp() });
    }
    if (pendente) b.delete(doc(db, 'pendentes', pendente.id));
    gravar(b, tipo === 'ajuste' ? `Estoque ajustado para ${fmt(q, 2)} ${p.unid}` : 'Lançamento salvo');
  });
  const sel = form.querySelector('[name=produto]');
  const und = () => { const p = prodPorId(sel.value); form.querySelector('#und').textContent = p ? `(${p.unid})` : ''; };
  sel.onchange = und; und();
  ligarFoto(form, estado);
  form.querySelectorAll('[data-modo]').forEach((bt) => bt.onclick = () => {
    estado.modo = bt.dataset.modo;
    form.querySelectorAll('[data-modo]').forEach((x) => x.classList.toggle('ativo', x === bt));
    const foto = estado.modo === 'foto';
    form.querySelector('.area-foto').hidden = !foto; form.querySelector('.dica-foto').hidden = !foto;
    form.querySelector('#btSalvar').textContent = foto ? 'Salvar (com foto)' : 'Salvar';
  });
  const vf = form.querySelector('[data-verfoto]'); if (vf) vf.onclick = () => verFoto(pendente.fotoId, 'Foto enviada');
}

function detalheMov(id) {
  const mv = S.movs.find((x) => x.id === id); if (!mv) return;
  const rot = { entrada: 'Entrada', saida: 'Saída', ajuste: 'Ajuste', aplicacao: 'Baixa por aplicação' }[mv.tipo];
  const { m } = modal(rot, `
    <dl><dt>Produto</dt><dd>${esc(mv.produtoNome)}</dd><dt>Quantidade</dt><dd>${fmt(Math.abs(mv.qtd), 3)} ${esc(mv.unid)}</dd><dt>Data</dt><dd>${dataBR(mv.data)}</dd>
    ${mv.nf ? `<dt>Nota fiscal</dt><dd>${esc(mv.nf)}</dd>` : ''}${mv.fornecedor ? `<dt>Fornecedor</dt><dd>${esc(mv.fornecedor)}</dd>` : ''}${mv.talhao ? `<dt>Talhão</dt><dd>${esc(mv.talhao)}</dd>` : ''}
    ${mv.obs ? `<dt>Obs.</dt><dd>${esc(mv.obs)}</dd>` : ''}<dt>Lançado por</dt><dd>${esc(mv.usuarioNome || '')}</dd></dl>
    ${mv.fotoId ? '<button type="button" class="btn largo" data-vf>📷 Ver foto</button>' : ''}
    ${isAdmin() && mv.tipo !== 'aplicacao' ? '<button type="button" class="btn largo perigo-btn" data-ex>Excluir e corrigir o estoque</button>' : ''}`, () => {});
  const vf = m.querySelector('[data-vf]'); if (vf) vf.onclick = () => verFoto(mv.fotoId, mv.produtoNome);
  const ex = m.querySelector('[data-ex]'); if (ex) ex.onclick = () => { m.remove(); document.body.classList.remove('travado'); excluirMov(id); };
}

function formAplicacao() {
  const linhaItem = (i) => `<div class="item-aplic" data-i="${i}"><select name="p${i}">${optProdutos()}</select><input name="d${i}" inputmode="decimal" placeholder="dose/ha"><span class="cons" id="c${i}"></span></div>`;
  const corpo = `
    <div class="dupla"><label>Data<input type="date" name="data" value="${hoje()}" required></label>
    <label>Área (ha)<input name="area" inputmode="decimal" required></label></div>
    <label>Talhão<select name="talhao" required><option value="">Selecione...</option>${S.talhoes.map((t) => `<option value="${esc(t.nome)}" data-area="${t.area}">${esc(t.nome)} (${fmt(t.area, 1)} ha)</option>`).join('')}<option value="Outro">Outro</option></select></label>
    <div class="dupla"><label>Máquina<select name="maquina"><option value="">–</option>${S.maquinas.map((m) => `<option>${esc(m.nome)}</option>`).join('')}</select></label>
    <label>Vazão (L/ha)<input name="vazao" inputmode="decimal"></label></div>
    <label>Operador<input name="operador"></label>
    <h4>Produtos da calda <small>(dose por hectare, na unidade do produto)</small></h4>
    <div id="itens">${[0, 1, 2].map(linhaItem).join('')}</div>
    <button type="button" class="btn mini-btn" id="maisItem">+ adicionar produto</button>
    <label>Observação<input name="obs" placeholder="Ex.: estádio, alvo, condições"></label>
    <button class="btn primario largo">Salvar aplicação e dar baixa</button>`;
  let n = 3;
  const { form } = modal('Nova aplicação', corpo, (f) => {
    const area = num(f.get('area')); if (!(area > 0)) { toast('Informe a área', 'erro'); return false; }
    const itens = [];
    for (let i = 0; i < n; i++) {
      const p = prodPorId(f.get('p' + i)); const d = num(f.get('d' + i));
      if (p && d > 0) itens.push({ produtoId: p.id, produtoNome: p.nome, unid: p.unid, dose: d, consumo: Math.round(d * area * 1000) / 1000 });
    }
    if (!itens.length) { toast('Inclua ao menos um produto com dose', 'erro'); return false; }
    const falta = itens.filter((it) => it.consumo > (prodPorId(it.produtoId).qtd || 0));
    if (falta.length && !confirm('Saldo insuficiente para: ' + falta.map((x) => x.produtoNome).join(', ') + '. Salvar mesmo assim?')) return false;
    const b = writeBatch(db);
    const aref = doc(collection(db, 'aplicacoes'));
    const base = { data: f.get('data'), talhao: f.get('talhao'), area, maquina: f.get('maquina') || '', vazao: num(f.get('vazao')) || null, operador: f.get('operador') || '', obs: f.get('obs') || '' };
    b.set(aref, { ...base, itens, ...quem(), criadoEm: serverTimestamp() });
    itens.forEach((it) => {
      b.set(doc(collection(db, 'movimentos')), { tipo: 'aplicacao', aplicacaoId: aref.id, produtoId: it.produtoId, produtoNome: it.produtoNome, unid: it.unid, qtd: it.consumo, data: base.data, talhao: base.talhao, obs: `${fmt(it.dose, 3)} ${it.unid}/ha em ${fmt(area, 1)} ha`, ...quem(), criadoEm: serverTimestamp() });
      b.update(doc(db, 'produtos', it.produtoId), { qtd: increment(-it.consumo), atualizadoEm: serverTimestamp() });
    });
    gravar(b, `Aplicação salva – baixa de ${itens.length} produto(s)`);
  });
  const atualiza = () => {
    const area = num(form.area.value);
    for (let i = 0; i < n; i++) {
      const p = prodPorId(form['p' + i]?.value); const d = num(form['d' + i]?.value); const c = form.querySelector('#c' + i);
      if (c) c.textContent = p && d > 0 && area > 0 ? `= ${fmt(d * area, 2)} ${p.unid}` : p ? p.unid + '/ha' : '';
    }
  };
  form.talhao.onchange = () => { const o = form.talhao.selectedOptions[0]; if (o?.dataset.area) form.area.value = String(o.dataset.area).replace('.', ','); atualiza(); };
  form.addEventListener('input', atualiza); form.addEventListener('change', atualiza);
  form.querySelector('#maisItem').onclick = () => { form.querySelector('#itens').insertAdjacentHTML('beforeend', linhaItem(n)); n++; };
}

function formCombustivel(tipo) {
  const corpo = tipo === 'abastecimento' ? `
    <label>Máquina<select name="maquina" required><option value="">Selecione...</option>${S.maquinas.map((m) => `<option>${esc(m.nome)}</option>`).join('')}</select></label>
    <div class="dupla"><label>Data<input type="date" name="data" value="${hoje()}" required></label><label>Litros<input name="litros" inputmode="decimal" required></label></div>
    <div class="dupla"><label>Horímetro/km<input name="horimetro" inputmode="decimal"></label><label>Operador<input name="operador"></label></div>
    <label>Atividade / talhão<input name="atividade" list="dlT2"></label><datalist id="dlT2">${S.talhoes.map((t) => `<option value="${esc(t.nome)}">`).join('')}</datalist>
    <label>Observação<input name="obs"></label>
    <button class="btn primario largo">Salvar abastecimento</button>` : `
    <div class="dupla"><label>Data<input type="date" name="data" value="${hoje()}" required></label><label>Litros<input name="litros" inputmode="decimal" required></label></div>
    <div class="dupla"><label>Nota fiscal<input name="nf"></label><label>Fornecedor<input name="fornecedor"></label></div>
    <label>Observação<input name="obs"></label>
    <button class="btn primario largo">Salvar entrada</button>`;
  modal(tipo === 'abastecimento' ? 'Abastecer máquina' : 'Entrada de diesel no tanque', corpo, (f) => {
    const l = num(f.get('litros')); if (!(l > 0)) { toast('Informe os litros', 'erro'); return false; }
    const b = writeBatch(db);
    b.set(doc(collection(db, 'combustivel')), { tipo, data: f.get('data'), litros: l, maquina: f.get('maquina') || '', horimetro: num(f.get('horimetro')) || null, operador: f.get('operador') || '', atividade: f.get('atividade') || '', nf: f.get('nf') || '', fornecedor: f.get('fornecedor') || '', obs: f.get('obs') || '', ...quem(), criadoEm: serverTimestamp() });
    b.set(doc(db, 'config', 'tanque'), { saldo: increment(tipo === 'entrada' ? l : -l) }, { merge: true });
    gravar(b, tipo === 'entrada' ? 'Entrada de diesel salva' : 'Abastecimento salvo');
  });
}

function formTanque() {
  const t = S.tanque || {};
  modal('Configurar tanque de diesel', `
    <label>Capacidade do tanque (L)<input name="cap" inputmode="decimal" value="${t.capacidade ?? ''}" required></label>
    <label>Saldo atual medido (L)<input name="saldo" inputmode="decimal" value="${t.saldo ?? ''}" required></label>
    <button class="btn primario largo">Salvar</button>`, (f) => {
    const b = writeBatch(db);
    b.set(doc(db, 'config', 'tanque'), { capacidade: num(f.get('cap')) || 0, saldo: num(f.get('saldo')) || 0 }, { merge: true });
    gravar(b, 'Tanque configurado');
  });
}

function formProduto(p = null) {
  modal(p ? 'Editar produto' : 'Cadastrar produto', `
    <label>Nome comercial<input name="nome" value="${esc(p?.nome || '')}" required></label>
    <div class="dupla"><label>Segmento<select name="segmento">${SEGMENTOS.map((s) => `<option ${p?.segmento === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
    <label>Unidade<select name="unid">${['L', 'kg', 'doses'].map((u) => `<option ${p?.unid === u ? 'selected' : ''}>${u}</option>`).join('')}</select></label></div>
    ${p ? '' : '<label>Quantidade inicial<input name="qtd" inputmode="decimal" value="0"></label>'}
    <div class="dupla"><label>Embalagem (L ou kg)<input name="emb" inputmode="decimal" value="${p?.emb ?? ''}"></label><label>Marca<input name="marca" value="${esc(p?.marca || '')}"></label></div>
    <label>Princípio ativo / garantias<input name="ativo" value="${esc(p?.ativo || '')}"></label>
    <label>Dose<input name="dose" value="${esc(p?.dose || '')}"></label>
    <label>Observações<input name="obs" value="${esc(p?.obs || '')}"></label>
    <button class="btn primario largo">Salvar</button>`, (f) => {
    const dados = { nome: f.get('nome').trim(), segmento: f.get('segmento'), unid: f.get('unid'), emb: num(f.get('emb')) || null, marca: f.get('marca'), ativo: f.get('ativo'), dose: f.get('dose'), obs: f.get('obs'), atualizadoEm: serverTimestamp() };
    const b = writeBatch(db);
    if (p) b.update(doc(db, 'produtos', p.id), dados);
    else {
      let id = slug(dados.nome); if (S.produtos.some((x) => x.id === id)) id += '-' + Date.now().toString(36);
      const q = num(f.get('qtd')) || 0;
      b.set(doc(db, 'produtos', id), { ...dados, qtd: q });
      if (q) b.set(doc(collection(db, 'movimentos')), { tipo: 'entrada', produtoId: id, produtoNome: dados.nome, unid: dados.unid, qtd: q, data: hoje(), obs: 'Saldo inicial no cadastro', ...quem(), criadoEm: serverTimestamp() });
    }
    gravar(b, 'Produto salvo');
  });
}

function formLote() {
  modal('Registrar lote', `
    <label>Produto<select name="produto" required>${optProdutos()}</select></label>
    <div class="dupla"><label>Lote<input name="lote"></label><label>Validade<input type="date" name="validade" required></label></div>
    <label>Quantidade desse lote<input name="qtd" inputmode="decimal"></label>
    <label>Observação<input name="obs"></label>
    <button class="btn primario largo">Salvar</button>`, (f) => {
    const p = prodPorId(f.get('produto')); if (!p) return false;
    const b = writeBatch(db);
    b.set(doc(collection(db, 'lotes')), { produtoId: p.id, produto: p.nome, lote: f.get('lote'), validade: f.get('validade'), qtd: num(f.get('qtd')) || null, unid: p.unid, obs: f.get('obs'), ...quem(), criadoEm: serverTimestamp() });
    gravar(b, 'Lote registrado');
  });
}

function detalheProduto(id) {
  const p = prodPorId(id); if (!p) return;
  const ls = S.lotes.filter((l) => l.produtoId === id);
  const ms = S.movs.filter((m) => m.produtoId === id).slice(0, 30);
  const { m } = modal(esc(p.nome), `
    <div class="saldo-grande">${fmt(p.qtd, 2)} <small>${esc(p.unid)}</small>${p.emb ? `<span>≈ ${fmt((p.qtd || 0) / p.emb, 1)} embalagens de ${fmt(p.emb)} ${esc(p.unid)}</span>` : ''}</div>
    <dl><dt>Segmento</dt><dd>${esc(p.segmento)}</dd>${p.marca ? `<dt>Marca</dt><dd>${esc(p.marca)}</dd>` : ''}${p.ativo ? `<dt>Ativo / garantias</dt><dd>${esc(p.ativo)}</dd>` : ''}${p.dose ? `<dt>Dose</dt><dd>${esc(p.dose)}</dd>` : ''}${p.obs ? `<dt>Obs.</dt><dd>${esc(p.obs)}</dd>` : ''}</dl>
    ${podeLancar() ? `<div class="atalhos tres"><button type="button" class="btn" data-m="entrada">➕ Entrada</button><button type="button" class="btn" data-m="saida">➖ Saída</button>${isAdmin() ? '<button type="button" class="btn" data-m="ajuste">⚖️ Ajuste</button>' : ''}</div>` : ''}
    ${isAdmin() ? '<button type="button" class="btn mini-btn" data-m="editar">✏️ Editar cadastro</button>' : ''}
    <h4>Lotes</h4>${ls.map((l) => { const s = situacaoLote(l.validade); return `<div class="linha"><span>Lote ${esc(l.lote || '–')}<small>${fmt(l.qtd)} ${esc(l.unid || '')}</small></span><span class="tag ${s.cls}">${s.txt}<small>${dataBR(l.validade)}</small></span></div>`; }).join('') || '<p class="cinza-txt">Sem lotes registrados.</p>'}
    <h4>Movimentações</h4>${ms.map(linhaMov).join('') || '<p class="cinza-txt">Sem movimentações.</p>'}`, () => {});
  m.querySelectorAll('[data-m]').forEach((b) => b.onclick = () => {
    const a = b.dataset.m; m.remove(); document.body.classList.remove('travado');
    if (a === 'editar') formProduto(p); else formMovimento(a, id);
  });
}

// ---------------- Exclusões (admin) com estorno ----------------
async function excluirMov(id) {
  const mv = S.movs.find((x) => x.id === id); if (!mv || !isAdmin()) return;
  if (mv.tipo === 'aplicacao') return toast('Esta baixa veio de uma aplicação. Exclua a aplicação na aba Aplicações.', 'erro');
  if (!confirm(`Excluir este lançamento de ${mv.produtoNome} e corrigir o estoque?`)) return;
  const delta = mv.tipo === 'entrada' ? -mv.qtd : mv.tipo === 'saida' ? mv.qtd : -mv.qtd;
  const b = writeBatch(db);
  b.delete(doc(db, 'movimentos', id));
  if (prodPorId(mv.produtoId)) b.update(doc(db, 'produtos', mv.produtoId), { qtd: increment(delta), atualizadoEm: serverTimestamp() });
  gravar(b, 'Lançamento excluído e estoque corrigido');
}
async function excluirAplic(id) {
  const a = S.aplic.find((x) => x.id === id); if (!a || !confirm(`Excluir a aplicação de ${dataBR(a.data)} no ${a.talhao} e devolver os produtos ao estoque?`)) return;
  const b = writeBatch(db);
  b.delete(doc(db, 'aplicacoes', id));
  S.movs.filter((m) => m.aplicacaoId === id).forEach((m) => b.delete(doc(db, 'movimentos', m.id)));
  (a.itens || []).forEach((it) => { if (prodPorId(it.produtoId)) b.update(doc(db, 'produtos', it.produtoId), { qtd: increment(it.consumo), atualizadoEm: serverTimestamp() }); });
  gravar(b, 'Aplicação excluída e estoque devolvido');
}
function excluirComb(id) {
  const c = S.comb.find((x) => x.id === id); if (!c || !confirm('Excluir este registro de diesel e corrigir o saldo do tanque?')) return;
  const b = writeBatch(db);
  b.delete(doc(db, 'combustivel', id));
  b.set(doc(db, 'config', 'tanque'), { saldo: increment(c.tipo === 'entrada' ? -c.litros : c.litros) }, { merge: true });
  gravar(b, 'Registro excluído');
}
function excluirSimples(col, id, msg) { if (!confirm(msg)) return; const b = writeBatch(db); b.delete(doc(db, col, id)); gravar(b, 'Excluído'); }

// ---------------- Importação inicial ----------------
async function importar() {
  if (!isAdmin()) return;
  const ex = await getDocs(collection(db, 'produtos'));
  if (!ex.empty) return toast('O estoque já foi carregado', 'erro');
  if (!confirm(`Carregar ${DADOS.produtos.length} produtos, ${DADOS.lotes.length} lotes, ${DADOS.talhoes.length} talhões e as máquinas?`)) return;
  const b = writeBatch(db);
  const ids = {};
  DADOS.produtos.forEach((p) => {
    let id = slug(p.nome); while (Object.values(ids).includes(id)) id += '-2';
    ids[p.nome] = id;
    b.set(doc(db, 'produtos', id), { ...p, atualizadoEm: serverTimestamp() });
    b.set(doc(collection(db, 'movimentos')), { tipo: 'entrada', produtoId: id, produtoNome: p.nome, unid: p.unid, qtd: p.qtd, data: '2026-12-10', obs: 'Estoque inicial – contagem física de 10/12/2026', ...quem(), criadoEm: serverTimestamp() });
  });
  DADOS.lotes.forEach((l) => b.set(doc(collection(db, 'lotes')), { ...l, produtoId: ids[l.produto] || '', criadoEm: serverTimestamp() }));
  DADOS.talhoes.forEach((t) => b.set(doc(db, 'talhoes', slug(t.nome)), t));
  DADOS.maquinas.forEach((m) => b.set(doc(db, 'maquinas', slug(m.nome)), m));
  gravar(b, 'Estoque inicial carregado!');
}

// ---------------- Eventos ----------------
function ligarEventos() {
  $app.querySelectorAll('[data-aba]').forEach((b) => b.onclick = () => irPara(b.dataset.aba));
  $app.querySelectorAll('[data-ir]').forEach((b) => b.onclick = () => irPara(b.dataset.ir));
  $app.querySelectorAll('[data-seg]').forEach((b) => b.onclick = () => { S.filtroSeg = b.dataset.seg; render(); });
  $app.querySelectorAll('[data-prod]').forEach((b) => b.onclick = () => detalheProduto(b.dataset.prod));
  $app.querySelectorAll('#conteudo [data-mov]').forEach((b) => b.onclick = () => detalheMov(b.dataset.mov));
  $app.querySelectorAll('[data-pend-lancar]').forEach((b) => b.onclick = () => { const p = S.pend.find((x) => x.id === b.dataset.pendLancar); if (p) formMovimento(p.tipo, '', p); });
  $app.querySelectorAll('[data-pend-foto]').forEach((b) => b.onclick = () => verFoto(b.dataset.pendFoto, 'Foto enviada'));
  $app.querySelectorAll('[data-pend-descartar]').forEach((b) => b.onclick = () => { const p = S.pend.find((x) => x.id === b.dataset.pendDescartar); if (!p || !confirm('Descartar esta foto sem lançar?')) return; const bt = writeBatch(db); bt.delete(doc(db, 'pendentes', p.id)); if (p.fotoId) bt.delete(doc(db, 'fotos', p.fotoId)); gravar(bt, 'Descartado'); });
  $app.querySelectorAll('[data-excluir-aplic]').forEach((b) => b.onclick = (e) => { e.stopPropagation(); excluirAplic(b.dataset.excluirAplic); });
  $app.querySelectorAll('[data-excluir-comb]').forEach((b) => b.onclick = () => excluirComb(b.dataset.excluirComb));
  $app.querySelectorAll('[data-excluir-lote]').forEach((b) => b.onclick = () => excluirSimples('lotes', b.dataset.excluirLote, 'Excluir este lote?'));
  $app.querySelectorAll('[data-excluir-talhao]').forEach((b) => b.onclick = () => excluirSimples('talhoes', b.dataset.excluirTalhao, 'Excluir este talhão?'));
  $app.querySelectorAll('[data-excluir-maquina]').forEach((b) => b.onclick = () => excluirSimples('maquinas', b.dataset.excluirMaquina, 'Excluir esta máquina?'));
  $app.querySelectorAll('[data-excluir-usuario]').forEach((b) => b.onclick = () => excluirSimples('usuarios', b.dataset.excluirUsuario, 'Remover o acesso deste usuário?'));
  const acoes = {
    'importar': importar, 'nova-aplicacao': formAplicacao, 'nova-saida': () => formMovimento('saida'), 'nova-entrada': () => formMovimento('entrada'),
    'abastecer': () => formCombustivel('abastecimento'), 'entrada-diesel': () => formCombustivel('entrada'), 'config-tanque': formTanque,
    'atualizar': baixarAtualizacao, 'checar-versao': () => checarAtualizacao(true),
    'novo-produto': () => formProduto(), 'novo-lote': formLote, 'sair': () => confirm('Sair do aplicativo?') && signOut(auth)
  };
  $app.querySelectorAll('[data-acao]').forEach((b) => b.onclick = () => acoes[b.dataset.acao]?.());
  const busca = document.getElementById('busca');
  if (busca) busca.oninput = (e) => { S.busca = e.target.value; const pos = e.target.selectionStart; render(); const nb = document.getElementById('busca'); nb.focus(); nb.setSelectionRange(pos, pos); };
  const fT = document.getElementById('fTalhao');
  if (fT) fT.onsubmit = (e) => { e.preventDefault(); const f = new FormData(fT); const b = writeBatch(db); b.set(doc(db, 'talhoes', slug(f.get('nome'))), { nome: f.get('nome').trim(), area: num(f.get('area')) || 0 }); gravar(b, 'Talhão salvo'); };
  const fM = document.getElementById('fMaquina');
  if (fM) fM.onsubmit = (e) => { e.preventDefault(); const f = new FormData(fM); const b = writeBatch(db); b.set(doc(db, 'maquinas', slug(f.get('nome'))), { nome: f.get('nome').trim() }); gravar(b, 'Máquina salva'); };
  const fU = document.getElementById('fUsuario');
  if (fU) fU.onsubmit = (e) => { e.preventDefault(); const f = new FormData(fU); const b = writeBatch(db); b.set(doc(db, 'usuarios', f.get('email').trim().toLowerCase()), { nome: f.get('nome').trim(), papel: f.get('papel') }); gravar(b, 'Acesso liberado'); };
}

// botão voltar do Android
import('@capacitor/app').then(({ App }) => {
  App.addListener('resume', () => { if (S.user) checarAtualizacao(); });
  App.addListener('backButton', () => {
    const md = document.querySelector('.modal');
    if (md) { md.remove(); document.body.classList.remove('travado'); render(); return; }
    if (S.tela !== 'inicio') { irPara(['vencimentos', 'historico', 'usuarios', 'cadastros'].includes(S.tela) ? 'mais' : 'inicio'); return; }
    App.exitApp();
  });
}).catch(() => {});
