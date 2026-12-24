import './style.css';
import { initializeApp } from 'firebase/app';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, onSnapshot, writeBatch, increment, serverTimestamp,
  query, where, orderBy, limit, getDocs, getDoc
} from 'firebase/firestore';
import {
  initializeAuth, indexedDBLocalPersistence, browserLocalPersistence,
  signInWithEmailAndPassword, signOut, onAuthStateChanged, sendPasswordResetEmail
} from 'firebase/auth';
import { firebaseConfig, FAZENDA, ADMIN_EMAIL } from './config.js';
import DADOS from './dados-iniciais.js';
import { gerarPDF, gerarCSV } from './relatorios.js';
import { lerFoto, fotoParaLeitura, mensagemErro } from './leitura.js';
import { recortarFoto } from './recorte.js';
import { criarRecomendacoes } from './recomendacoes.js';
import { LocalNotifications } from '@capacitor/local-notifications';
import { registrarPush } from './push.js';
import { calcularAlertasFungicida, textoAlerta, idNotificacao, diasDeAviso } from './alerta-fungicida.js';
// Catálogo (≈5.700 produtos) carregado em segundo plano para não atrasar a abertura do app.
let CATALOGO = [];
import('./catalogo.js').then((m) => { CATALOGO = m.CATALOGO; }).catch(() => {});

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
  if (!manual && Date.now() - ultimaChecagem < 30 * 60 * 1000) return;
  ultimaChecagem = Date.now();
  if (!ehApp()) return checarVersaoSite(manual);
  try {
    const ult = await buscarUltimaVersao();
    if (!ult) { if (manual) toast('Não foi possível verificar agora', 'erro'); return; }
    if (VERSAO !== 'dev' && maisNova(ult.tag, VERSAO)) {
      S.atualizacao = { versao: ult.tag.replace(/^v/, ''), url: ult.url };
      agendarRender();
    } else { S.atualizacao = null; if (manual) toast('Você já está na versão mais nova (' + VERSAO + ')'); }
  } catch { if (manual) toast('Sem internet para verificar atualização', 'erro'); }
}
// Versão web (iPhone / navegador): o site já é a versão nova; só precisa recarregar
async function checarVersaoSite(manual) {
  try {
    const r = await fetch('./versao.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) { if (manual) toast('Não foi possível verificar agora', 'erro'); return; }
    const j = await r.json();
    if (VERSAO !== 'dev' && maisNova('v' + j.versao, VERSAO)) { S.atualizacao = { versao: j.versao, web: true }; agendarRender(); }
    else { S.atualizacao = null; if (manual) toast('Você já está na versão mais nova (' + VERSAO + ')'); }
  } catch { if (manual) toast('Sem internet para verificar atualização', 'erro'); }
}
function baixarAtualizacao() {
  if (!S.atualizacao) return;
  if (S.atualizacao.web) { location.reload(); return; }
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
  user: null, papel: null, nomeUsuario: '', fin: false,
  produtos: [], lotes: [], movs: [], aplic: [], comb: [],
  maquinas: [], talhoes: [], usuarios: [], pend: [], oper: [], recs: [], solic: [], tanque: null, notas: [], precos: [],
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
const podeVerValores = () => S.fin === true;
const ehDono = () => (S.user?.email || '').toLowerCase() === ADMIN_EMAIL.toLowerCase();
const reais = (n) => (isNaN(n) || n === null || n === undefined) ? '–' : Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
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
function gravar(batch, msg, msgRecusa = '') {
  batch.commit().catch((e) => { console.error(e); toast(e.code === 'permission-denied' && msgRecusa ? msgRecusa : 'Erro ao salvar: ' + (e.code === 'permission-denied' ? 'sem permissão' : e.message), 'erro'); });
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
  S.fin = false;
  if (email === ADMIN_EMAIL.toLowerCase()) { S.papel = 'admin'; S.nomeUsuario = 'Fernando (AgroSatur)'; S.fin = true; }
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
      S.papel = d.data().papel; S.nomeUsuario = d.data().nome || email; S.fin = d.data().financeiro === true;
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
    if (chave === 'aplic' || chave === 'produtos') sincronizarAlertas();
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
  ouvir(collection(db, 'solicitacoes'), 'solic');
  ouvir(query(collection(db, 'recomendacoes'), where('status', '==', 'pendente')), 'recs');
  ouvir(query(collection(db, 'operacoes'), orderBy('inicio', 'desc'), limit(200)), 'oper');
  ouvir(collection(db, 'pendentes'), 'pend', (a) => a.sort((x, y) => (y.data || '').localeCompare(x.data || '')));
  unsubs.push(onSnapshot(doc(db, 'config', 'tiposAplicacao'), (d) => { S.tiposAp = (d.exists() && d.data().lista) || []; }, () => {}));
  const un = onSnapshot(doc(db, 'config', 'tanque'), (d) => { S.tanque = d.exists() ? d.data() : null; agendarRender(); });
  unsubs.push(un);
  if (isAdmin()) ouvir(collection(db, 'usuarios'), 'usuarios');
  if (podeVerValores()) {
    ouvir(collection(db, 'notas'), 'notas', (a) => a.sort((x, y) => (y.data || '').localeCompare(x.data || '')));
    ouvir(collection(db, 'precos'), 'precos');
  }
  render();
}
let rafPend = false;
function agendarRender() { if (rafPend) return; rafPend = true; requestAnimationFrame(() => { rafPend = false; if (!document.querySelector('.modal')) render(); }); }

window.addEventListener('online', () => { S.online = true; agendarRender(); });
const conferirNet = () => { if (document.visibilityState === 'visible' && S.online !== navigator.onLine) window.dispatchEvent(new Event(navigator.onLine ? 'online' : 'offline')); };
document.addEventListener('visibilitychange', conferirNet); window.addEventListener('pageshow', conferirNet); setInterval(conferirNet, 5000);
window.addEventListener('offline', () => { S.online = false; agendarRender(); });

// ---------------- Layout ----------------
const abas = () => [
  ['inicio', 'Início', '🏠'], ['estoque', 'Estoque', '📦'], ['aplicacoes', 'Aplicações', '🚜'],
  ['combustivel', 'Diesel', '⛽'], ...(podeVerValores() ? [['valores', 'Valores', '💰']] : []), ['mais', 'Mais', '☰']
];
function render() {
  if (!S.user) return;
  const y = window.scrollY;
  const telas = { inicio: telaInicio, estoque: telaEstoque, aplicacoes: telaAplicacoes, combustivel: telaCombustivel, mais: telaMais, vencimentos: telaVencimentos, historico: telaHistorico, usuarios: telaUsuarios, cadastros: telaCadastros, valores: telaValores, relatorios: telaRelatorios };
  if (S.tela === 'valores' && !podeVerValores()) S.tela = 'inicio';
  $app.innerHTML = `
    <header class="topo">
      <img src="./emblema-fazenda.png" alt="">
      <div><b>${esc(FAZENDA.nome)}</b><small>Estoque · ${esc(S.nomeUsuario)}</small></div>
      <span class="status ${S.online ? (S.pendentes ? 'pend' : 'on') : 'off'}">${S.online ? (S.pendentes ? 'Sincronizando' : 'Online') : 'Offline'}</span>
    </header>
    ${S.atualizacao ? `<div class="faixa-atualizacao"><span>🔔 Nova versão ${esc(S.atualizacao.versao)} disponível</span><button data-acao="atualizar">Atualizar</button></div>` : ''}
    <main id="conteudo">${(telas[S.tela] || telaInicio)()}</main>
    <nav class="abas">${abas().map(([k, t, i]) => `<button data-aba="${k}" class="${S.tela === k || (k === 'mais' && ['vencimentos', 'historico', 'usuarios', 'cadastros'].includes(S.tela)) ? 'ativa' : ''}"><span>${i}</span>${t}</button>`).join('')}</nav>`;
  ligarEventos();
  window.scrollTo(0, y);
}
function irPara(tela) { S.tela = tela; render(); window.scrollTo(0, 0); }


// ---------------- Previsão do tempo (Open-Meteo, gratuito e sem chave) ----------------
const CLIMA_COD = (c) => c === 0 ? ['☀️', 'Céu limpo'] : c <= 2 ? ['🌤️', 'Poucas nuvens'] : c === 3 ? ['☁️', 'Nublado'] : c <= 48 ? ['🌫️', 'Neblina'] : c <= 57 ? ['🌦️', 'Garoa'] : c <= 67 ? ['🌧️', 'Chuva'] : c <= 77 ? ['🌨️', 'Neve'] : c <= 82 ? ['🌧️', 'Pancadas de chuva'] : ['⛈️', 'Trovoadas'];
let CLIMA = (() => { try { return JSON.parse(localStorage.getItem('clima') || 'null'); } catch { return null; } })();
let climaBuscando = false;
async function buscarClima() {
  if (climaBuscando || FAZENDA.lat == null) return;
  if (CLIMA && Date.now() - CLIMA.t < 30 * 60000) return;
  climaBuscando = true;
  try {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${FAZENDA.lat}&longitude=${FAZENDA.lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code,precipitation&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max&timezone=America%2FSao_Paulo&forecast_days=4`;
    const r = await fetch(u); if (!r.ok) throw new Error('clima');
    CLIMA = { t: Date.now(), d: await r.json() };
    try { localStorage.setItem('clima', JSON.stringify(CLIMA)); } catch {}
    if (S.tela === 'inicio') agendarRender();
  } catch {} finally { climaBuscando = false; }
}
function cardClima() {
  buscarClima();
  if (!CLIMA?.d?.current) return '';
  const c = CLIMA.d.current, d = CLIMA.d.daily; const [ic, txt] = CLIMA_COD(c.weather_code);
  const dia = (i) => i === 0 ? 'Hoje' : i === 1 ? 'Amanhã' : new Date(d.time[i] + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
  const hora = new Date(CLIMA.t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return `<div class="card clima">
    <div class="clima-agora"><span class="clima-ic">${ic}</span><div><b>${Math.round(c.temperature_2m)}°C</b><small>${txt} · ${esc(FAZENDA.nome)}</small></div></div>
    <div class="clima-info"><span>💧 Umidade <b>${Math.round(c.relative_humidity_2m)}%</b></span><span>💨 Vento <b>${Math.round(c.wind_speed_10m)} km/h</b></span></div>
    <div class="clima-dias">${d.time.map((_, i) => `<div><small>${dia(i)}</small><span>${CLIMA_COD(d.weather_code[i])[0]}</span><b>${Math.round(d.temperature_2m_max[i])}° <i>${Math.round(d.temperature_2m_min[i])}°</i></b><small>🌧 ${fmt(d.precipitation_sum[i], 0)} mm</small><small>${d.precipitation_probability_max[i] ?? 0}% de chance</small></div>`).join('')}</div>
    <small class="cinza-txt">Previsão Open-Meteo · atualizada às ${hora}</small>
  </div>`;
}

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
  const vence30 = al.filter((l) => { const d = diasPara(l.validade); return d >= 0 && d <= 30; }).length;
  const fung = (S.alertasFung || []).filter((a) => a.ativo).length;
  const hora = new Date().getHours();
  const saud = hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite';
  const primeiro = esc(String(S.nomeUsuario || '').split(' ')[0]);
  const dataExt = (d => d.charAt(0).toUpperCase() + d.slice(1))(new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }));
  const resumo = [
    fung ? `<button class="res alerta" data-rolar="alertas-fung"><b>${fung}</b><span>fungicida${fung > 1 ? 's' : ''} perto do vencimento</span></button>` : '',
    venc ? `<button class="res alerta" data-ir="vencimentos"><b>${venc}</b><span>lote${venc > 1 ? 's' : ''} vencido${venc > 1 ? 's' : ''}</span></button>` : '',
    vence30 ? `<button class="res aviso" data-ir="vencimentos"><b>${vence30}</b><span>vence${vence30 > 1 ? 'm' : ''} em até 30 dias</span></button>` : '',
    S.pend.length ? `<button class="res aviso" data-rolar="pend-foto"><b>${S.pend.length}</b><span>foto${S.pend.length > 1 ? 's' : ''} aguardando</span></button>` : '',
    (S.solic || []).length && isAdmin() ? `<button class="res aviso" data-rolar="solic"><b>${S.solic.length}</b><span>pedido${S.solic.length > 1 ? 's' : ''} para aprovar</span></button>` : ''
  ].filter(Boolean);
  const tile = (acao, ic, txt, cor, attr = 'data-acao') => `<button class="tile ${cor}" ${attr}="${acao}"><span class="tile-ic">${ic}</span><span class="tile-txt">${txt}</span></button>`;
  return `
    <section class="ola">
      <div><h2>${saud}${primeiro ? ', ' + primeiro : ''}!</h2><small>${esc(dataExt)}</small></div>
    </section>
    <div class="painel-dia">
      ${resumo.length ? resumo.join('') : '<div class="res ok"><b>✓</b><span>Tudo em dia, nenhum alerta agora</span></div>'}
    </div>
    ${REC.cartao(true)}
    ${cardClima()}
    ${podeLancar() ? `<h4 class="titulo-sec">O que você vai fazer?</h4>
    <div class="tiles">
      ${tile('ler-foto', '📷', 'Lançar por foto', 'destaque')}
      ${tile('iniciar-operacao', '▶️', 'Iniciar aplicação', 'verde')}
      ${tile('nova-entrada', '📥', 'Entrada de nota', 'azul')}
      ${tile('nova-saida', '📤', 'Saída de produto', 'laranja')}
      ${tile('abastecer', '⛽', 'Abastecer máquina', 'amarelo')}
      ${tile('nova-aplicacao', '🚜', 'Registrar aplicação', 'verde')}
      ${tile('nova-devolucao', '↩️', 'Devolução / venda', 'cinza')}
    </div>` : ''}
    <h4 class="titulo-sec">Consultar</h4>
    <div class="tiles mini-tiles">
      ${tile('estoque', '📦', 'Estoque', 'claro', 'data-ir')}
      ${tile('aplicacoes', '🧪', 'Aplicações', 'claro', 'data-ir')}
      ${tile('combustivel', '⛽', 'Diesel', 'claro', 'data-ir')}
      ${tile('vencimentos', '📅', 'Validades', 'claro', 'data-ir')}
      ${tile('relatorios', '📊', 'Relatórios', 'claro', 'data-ir')}
      ${podeVerValores() ? tile('valores', '💰', 'Valores', 'claro', 'data-ir') : tile('historico', '📜', 'Histórico', 'claro', 'data-ir')}
    </div>
    <div class="kpis">
      <div class="kpi"><b>${S.produtos.filter((p) => (p.qtd || 0) > 0).length}</b><span>produtos com saldo</span></div>
      <div class="kpi"><b>${fmt(L, 0)}</b><span>litros em estoque</span></div>
      <div class="kpi"><b>${fmt(K, 0)}</b><span>kg em estoque</span></div>
      <div class="kpi ${venc ? 'alerta' : ''}" data-ir="vencimentos"><b>${venc}</b><span>lotes vencidos</span></div>
    </div>
    ${cardAlertasFungicida()}
    ${cardSolicitacoes()}
    ${cardOperacoes()}
    ${S.pend.length ? `<div class="card destaque" id="pend-foto"><h3>📷 Lançamentos por foto aguardando (${S.pend.length})</h3>
      ${S.pend.map((p) => `<div class="linha"><span data-pend-foto="${p.id}">${({ entrada: 'Entrada', devolucao: 'Devolução', nota: 'Nota fiscal', aplicacao: 'Caderno de aplicação' })[p.tipo] || 'Saída'} · ${dataBR(p.data)}<small>${p.nota ? esc(p.nota) + ' · ' : ''}${esc(p.usuarioNome || '')} · toque para ver a foto</small></span>
        ${!podeLancar() ? '' : p.tipo === 'saida' ? `<button class="btn mini-btn" data-pend-lancar="${p.id}">Lançar saída</button>` : S.online ? `<button class="btn primario mini-btn ler-foto" data-pend-ler="${p.id}">🤖 Ler foto</button>` : '<small class="espera-net">📶 esperando internet</small>'}</div>`).join('')}</div>` : ''}
    ${t ? `<div class="card"><h3>Tanque de diesel</h3><div class="barra"><div style="width:${pct ?? 0}%"></div></div>
      <p><b>${fmt(t.saldo, 0)} L</b>${t.capacidade ? ` de ${fmt(t.capacidade, 0)} L` : ''}</p></div>` : ''}
    <div class="card"><h3>Validades (até 90 dias) <button class="mini" data-ir="vencimentos">ver todos</button></h3>
      ${al.length ? al.slice(0, 8).map((l) => { const s = situacaoLote(l.validade); return `<div class="linha"><span>${esc(l.produto)}<small>Lote ${esc(l.lote || '–')} · ${fmt(l.qtd)} ${esc(l.unid || '')}</small></span><span class="tag ${s.cls}">${s.txt}<small>${dataBR(l.validade)}</small></span></div>`; }).join('') : '<p class="cinza-txt">Nenhum lote vencendo.</p>'}
    </div>
    <div class="card"><h3>Últimas movimentações <button class="mini" data-ir="historico">ver tudo</button></h3>
      ${ult.length ? ult.map(linhaMov).join('') : '<p class="cinza-txt">Nenhuma movimentação ainda.</p>'}
    </div>`;
}
function rotuloMov(m) { return m.tipo === 'devolucao' ? (m.destino === 'terceiros' ? 'Venda a terceiros' : 'Devolução') : ({ entrada: 'Entrada', saida: 'Saída', ajuste: 'Ajuste', aplicacao: 'Aplicação' }[m.tipo] || m.tipo); }
function linhaMov(m) {
  const sinal = m.tipo === 'entrada' ? '+' : m.tipo === 'ajuste' ? (m.qtd >= 0 ? '+' : '') : '−';
  const q = m.tipo === 'ajuste' ? m.qtd : Math.abs(m.qtd);
  const rot = rotuloMov(m);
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
  const temHist = S.aplic.some((a) => a.historico);
  return `${isAdmin() ? '<button class="btn primario largo" data-rec-nova>📋 Lançar recomendação</button>' : ''}${REC.cartao()}${podeLancar() ? `<button class="btn primario largo" data-acao="iniciar-operacao">▶️ Iniciar aplicação no talhão (foto)</button><button class="btn largo" data-acao="nova-aplicacao">🚜 Registrar nova aplicação</button><button class="btn largo" data-acao="ler-foto">🤖 Lançar pela foto do caderno</button>` : ''}
    ${listaOperacoes()}
    ${ehDono() && !temHist ? `<div class="card"><h3>📥 Importar histórico de aplicações</h3><p class="cinza-txt">Aplicações já lançadas na planilha da AgroSatur. Entram só como histórico – o estoque NÃO é descontado de novo.</p>
      <label class="btn">Escolher arquivo<input type="file" data-importar-aplic hidden></label>
      <p class="cinza-txt">Ou abra o arquivo, copie todo o texto e cole aqui:</p>
      <textarea id="txtAplic" rows="3" placeholder="Cole aqui o conteúdo do arquivo de aplicações"></textarea>
      <button class="btn" data-importar-aplic-texto>Importar texto colado</button></div>` : ''}
    <div class="lista">${S.aplic.map((a) => `<div class="card aplic" data-aplic="${a.id}">
      <div class="aplic-cab"><b>${dataBR(a.data)} · ${esc(a.talhao)}</b><span>${fmt(a.area, 1)} ha</span></div>
      <small>${esc(a.operador || '')}${a.maquina ? ' · ' + esc(a.maquina) : ''}${a.vazao ? ' · ' + fmt(a.vazao) + ' L/ha' : ''}</small>
      <ul>${(a.itens || []).map((i) => `<li>${esc(i.produtoNome)} – ${i.dose ? fmt(i.dose, 3) + ' ' + esc(i.unid) + '/ha' : 'complemento'} <b>(${fmt(i.consumo, 2)} ${esc(i.unid)})</b></li>`).join('')}</ul>
      ${a.obs ? `<small>Obs.: ${esc(a.obs)}</small>` : ''}${a.fotoId ? `<button class="mini" data-op-foto="${a.fotoId}">📷 foto</button>` : ''}<small class="cinza-txt">${a.historico ? 'Histórico da planilha AgroSatur (baixa já feita no estoque)' : 'Lançado por ' + esc(a.usuarioNome || '')}</small>
      ${isAdmin() ? `<button class="mini perigo" data-excluir-aplic="${a.id}">${a.historico ? 'Excluir do histórico' : 'Excluir e devolver ao estoque'}</button>` : podeLancar() ? (S.solic.some((x) => x.alvoId === a.id) ? '<small class="cinza-txt">Exclusão solicitada – aguardando o administrador</small>' : `<button class="mini" data-pedir-exc="aplicacao|${a.id}">Pedir exclusão</button>`) : ''}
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
    <button data-ir="relatorios">📊 Relatórios (PDF e Excel)</button>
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
// ---------------- Relatórios ----------------
const REL = { tipo: 'estoque', de: '', ate: '', talhao: '', base: 'venc', situ: 'todas' };
const TIPOS_REL = () => [
  ['estoque', '📦 Estoque atual'], ['movimentos', '🔄 Entradas e saídas'], ['aplicacoes', '🚜 Aplicações por talhão'],
  ['operacoes', '⏱️ Início e fim das aplicações'], ['diesel', '⛽ Diesel'], ['lotes', '📅 Lotes e validades'], ...(podeVerValores() ? [['valores', '💰 Valores e vencimentos']] : [])
];
const isoData = (d) => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
function PERIODOS_REL() {
  const h = new Date(); const y = h.getFullYear(); const m = h.getMonth();
  const safraIni = m >= 6 ? y : y - 1;
  return [
    ['mes', 'Este mês', isoData(new Date(y, m, 1)), isoData(new Date(y, m + 1, 0))],
    ['prox', 'Próximo mês', isoData(new Date(y, m + 1, 1)), isoData(new Date(y, m + 2, 0))],
    ['ant', 'Mês passado', isoData(new Date(y, m - 1, 1)), isoData(new Date(y, m, 0))],
    ['ano', `Ano ${y}`, `${y}-01-01`, `${y}-12-31`],
    ['anoant', `Ano ${y - 1}`, `${y - 1}-01-01`, `${y - 1}-12-31`],
    ['safra', `Safra ${String(safraIni).slice(2)}/${String(safraIni + 1).slice(2)}`, `${safraIni}-07-01`, `${safraIni + 1}-06-30`]
  ];
}
const periodoAtivo = () => (PERIODOS_REL().find(([, , de, ate]) => de === REL.de && ate === REL.ate) || [''])[0];
function telaRelatorios() {
  if (!REL.ate) { REL.ate = hoje(); const d = new Date(); d.setDate(d.getDate() - 30); REL.de = d.toISOString().slice(0, 10); }
  if (!TIPOS_REL().some(([k]) => k === REL.tipo)) REL.tipo = 'estoque';
  const periodo = ['movimentos', 'aplicacoes', 'diesel', 'valores'].includes(REL.tipo);
  return `<button class="voltar" data-ir="mais">‹ Voltar</button><h2>Relatórios</h2>
    <div class="card"><form id="fRel">
      <label>Relatório<select name="tipo">${TIPOS_REL().map(([k, t]) => `<option value="${k}" ${REL.tipo === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      ${REL.tipo === 'valores' ? `<p class="rot-op">Buscar as notas pela data de:</p>
        <div class="opcoes">${[['venc', '📅 Vencimento', 'o que vence no período'], ['entrada', '📥 Entrada', 'o que entrou no período']].map(([k, t, d]) => `<button type="button" class="opcao ${REL.base === k ? 'ativa' : ''}" data-rel-base="${k}"><b>${t}</b><small>${d}</small></button>`).join('')}</div>
        <p class="rot-op">Período:</p>
        <div class="chips quebra">${PERIODOS_REL().map(([k, t]) => `<button type="button" class="chip ${periodoAtivo() === k ? 'ativo' : ''}" data-rel-per="${k}">${t}</button>`).join('')}</div>
        <p class="rot-op">Situação:</p>
        <div class="chips quebra">${[['todas', 'Todas'], ['aberto', 'Em aberto'], ['pago', 'Pagas']].map(([k, t]) => `<button type="button" class="chip ${REL.situ === k ? 'ativo' : ''}" data-rel-situ="${k}">${t}</button>`).join('')}</div>` : ''}
      ${periodo ? `<div class="dupla"><label>${REL.tipo === 'valores' ? (REL.base === 'venc' ? 'Vencimento de' : 'Entrada de') : 'De'}<input type="date" name="de" value="${REL.de}"></label><label>${REL.tipo === 'valores' ? (REL.base === 'venc' ? 'Vencimento até' : 'Entrada até') : 'Até'}<input type="date" name="ate" value="${REL.ate}"></label></div>` : ''}
      ${REL.tipo === 'aplicacoes' || REL.tipo === 'operacoes' ? `<label>Talhão<select name="talhao"><option value="">Todos</option>${S.talhoes.map((t) => `<option ${REL.talhao === t.nome ? 'selected' : ''}>${esc(t.nome)}</option>`).join('')}</select></label>` : ''}
      <div class="atalhos dois"><button type="button" class="btn primario" data-rel="pdf">📄 Gerar PDF</button><button type="button" class="btn" data-rel="csv">📊 Gerar Excel (CSV)</button></div>
    </form>
    <small class="cinza-txt">No celular abre a opção de salvar, mandar no WhatsApp ou imprimir. O CSV abre no Excel e no Google Planilhas.</small></div>`;
}
function montarRelatorio() {
  const noPer = (d) => (!REL.de || (d || '') >= REL.de) && (!REL.ate || (d || '') <= REL.ate);
  const per = `Período: ${dataBR(REL.de)} a ${dataBR(REL.ate)}`;
  const t = REL.tipo;
  if (t === 'estoque') {
    const linhas = [];
    SEGMENTOS.forEach((sg) => {
      const ps = S.produtos.filter((p) => (SEGMENTOS.includes(p.segmento) ? p.segmento : 'Outros') === sg);
      if (!ps.length) return;
      linhas.push({ _grupo: 1, nome: sg.toUpperCase() });
      ps.forEach((p) => linhas.push({ nome: p.nome, saldo: Number(p.qtd || 0), unid: p.unid, ativo: p.ativo, marca: p.marca, dose: p.dose }));
    });
    return { titulo: 'Estoque atual', subtitulo: `Posição em ${dataBR(hoje())} · ${S.produtos.length} produtos`, linhas,
      colunas: [{ t: 'Produto', k: 'nome', larg: 38 }, { t: 'Saldo', k: 'saldo', num: 1, casas: 2 }, { t: 'Unid.', k: 'unid' }, { t: 'Princípio ativo / garantias', k: 'ativo' }, { t: 'Marca', k: 'marca' }, { t: 'Dose', k: 'dose' }] };
  }
  if (t === 'movimentos') {
    const rot = { entrada: 'Entrada', saida: 'Saída', ajuste: 'Ajuste', aplicacao: 'Aplicação', devolucao: 'Devolução' };
    const ms = S.movs.filter((m) => noPer(m.data)).sort((a, b) => (a.data || '').localeCompare(b.data || ''));
    const res = {};
    ms.forEach((m) => { const r = res[m.produtoNome] ||= { nome: m.produtoNome, unid: m.unid, ent: 0, sai: 0 }; const q = Number(m.qtd || 0); if (m.tipo === 'entrada' || (m.tipo === 'ajuste' && q > 0)) r.ent += Math.abs(q); else r.sai += Math.abs(q); });
    return { titulo: 'Entradas e saídas de produtos', subtitulo: per + ` · ${ms.length} lançamentos`,
      colunas: [{ t: 'Data', k: 'data' }, { t: 'Tipo', k: 'tipo' }, { t: 'Produto', k: 'prod' }, { t: 'Qtd.', k: 'qtd', num: 1, casas: 2 }, { t: 'Unid.', k: 'unid' }, { t: 'Talhão', k: 'talhao' }, { t: 'NF', k: 'nf' }, { t: 'Fornecedor', k: 'forn' }, { t: 'Lançado por', k: 'usu' }, { t: 'Obs.', k: 'obs' }],
      linhas: ms.map((m) => ({ data: dataBR(m.data), tipo: rotuloMov(m) || rot[m.tipo], prod: m.produtoNome, qtd: m.tipo === 'ajuste' ? Number(m.qtd) : Math.abs(Number(m.qtd || 0)), unid: m.unid, talhao: m.talhao, nf: m.nf, forn: m.fornecedor, usu: m.usuarioNome, obs: m.obs })),
      resumo: { titulo: 'Resumo por produto no período', colunas: [{ t: 'Produto', k: 'nome' }, { t: 'Entradas', k: 'ent', num: 1 }, { t: 'Saídas', k: 'sai', num: 1 }, { t: 'Unid.', k: 'unid' }], linhas: Object.values(res).sort((a, b) => a.nome.localeCompare(b.nome)) } };
  }
  if (t === 'aplicacoes') {
    const as = S.aplic.filter((a) => noPer(a.data) && (!REL.talhao || a.talhao === REL.talhao)).sort((a, b) => (a.data || '').localeCompare(b.data || ''));
    const linhas = []; const tot = {}; let area = 0;
    as.forEach((a) => {
      area += Number(a.area || 0);
      linhas.push({ _grupo: 1, data: dataBR(a.data), talhao: a.talhao, area: Number(a.area || 0), prod: [a.operador, a.maquina, a.vazao ? fmt(a.vazao) + ' L/ha' : ''].filter(Boolean).join(' · '), obs: a.obs });
      (a.itens || []).forEach((i) => { linhas.push({ prod: i.produtoNome, dose: i.dose ? Number(i.dose) : null, unid: i.dose ? i.unid + '/ha' : i.unid, cons: Number(i.consumo) }); const r = tot[i.produtoNome] ||= { nome: i.produtoNome, unid: i.unid, cons: 0 }; r.cons += Number(i.consumo || 0); });
    });
    return { titulo: 'Aplicações' + (REL.talhao ? ' – ' + REL.talhao : ''), subtitulo: per + ` · ${as.length} aplicações · ${fmt(area, 1)} ha aplicados`,
      colunas: [{ t: 'Data', k: 'data' }, { t: 'Talhão', k: 'talhao' }, { t: 'Área (ha)', k: 'area', num: 1, casas: 1 }, { t: 'Produto / operador', k: 'prod', larg: 55 }, { t: 'Dose', k: 'dose', num: 1, casas: 3 }, { t: 'Unid.', k: 'unid' }, { t: 'Consumo', k: 'cons', num: 1, casas: 2 }, { t: 'Obs.', k: 'obs' }],
      linhas, resumo: { titulo: 'Consumo total por produto', colunas: [{ t: 'Produto', k: 'nome' }, { t: 'Consumo', k: 'cons', num: 1 }, { t: 'Unid.', k: 'unid' }], linhas: Object.values(tot).sort((a, b) => a.nome.localeCompare(b.nome)) } };
  }
  if (t === 'operacoes') {
    const os = S.oper.filter((o) => noPer((o.inicio || '').slice(0, 10)) && (!REL.talhao || o.talhao === REL.talhao)).sort((a, b) => (a.inicio || '').localeCompare(b.inicio || ''));
    return { titulo: 'Início e fim das aplicações' + (REL.talhao ? ' – ' + REL.talhao : ''), subtitulo: per + ` · ${os.length} registros`,
      colunas: [{ t: 'Talhão', k: 'talhao' }, { t: 'Área (ha)', k: 'area', num: 1, casas: 1 }, { t: 'Início', k: 'ini' }, { t: 'Fim', k: 'fim' }, { t: 'Duração', k: 'dur' }, { t: 'Operador', k: 'op' }, { t: 'Máquina', k: 'maq' }, { t: 'Justificativa / obs.', k: 'obs', larg: 50 }],
      linhas: os.map((o) => ({ talhao: o.talhao, area: Number(o.area || 0), ini: dataHoraBR(o.inicio), fim: o.fim ? dataHoraBR(o.fim) : 'em andamento', dur: o.fim ? duracaoTxt(o.inicio, o.fim) : '', op: o.operador || o.usuarioNome, maq: o.maquina, obs: [o.obsInicio, o.justificativa, o.obsFim].filter(Boolean).join(' · ') })) };
  }
  if (t === 'diesel') {
    const cs = S.comb.filter((c) => noPer(c.data)).sort((a, b) => (a.data || '').localeCompare(b.data || ''));
    const ent = cs.filter((c) => c.tipo === 'entrada').reduce((a, c) => a + Number(c.litros || 0), 0);
    const sai = cs.filter((c) => c.tipo !== 'entrada').reduce((a, c) => a + Number(c.litros || 0), 0);
    const pm = {}; cs.filter((c) => c.tipo !== 'entrada').forEach((c) => { const r = pm[c.maquina || '–'] ||= { maq: c.maquina || '–', litros: 0, n: 0 }; r.litros += Number(c.litros || 0); r.n++; });
    return { titulo: 'Controle de diesel', subtitulo: per,
      colunas: [{ t: 'Data', k: 'data' }, { t: 'Tipo', k: 'tipo' }, { t: 'Máquina', k: 'maq' }, { t: 'Litros', k: 'l', num: 1, casas: 0 }, { t: 'Horímetro', k: 'h', num: 1, casas: 1 }, { t: 'Operador', k: 'op' }, { t: 'Atividade', k: 'at' }, { t: 'NF', k: 'nf' }, ...(podeVerValores() ? [{ t: 'R$/L', k: 'pl', num: 1, casas: 2 }, { t: 'Total (R$)', k: 'tot', num: 1, casas: 2 }] : [])],
      linhas: cs.map((c) => { const n = S.notas.find((x) => x.combustivelId === c.id); return { data: dataBR(c.data), tipo: c.tipo === 'entrada' ? 'Entrada no tanque' : 'Abastecimento', maq: c.tipo === 'entrada' ? c.fornecedor : c.maquina, l: Number(c.litros || 0), h: c.horimetro || null, op: c.operador, at: c.atividade, nf: c.nf, pl: n && n.qtd ? n.valorLiquido / n.qtd : null, tot: n ? n.valorLiquido : null }; }),
      totais: [['Entradas no tanque', fmt(ent, 0) + ' L'], ['Abastecimentos', fmt(sai, 0) + ' L'], ...(podeVerValores() ? (() => { const ns = S.notas.filter((n) => n.tipo === 'diesel' && noPer(n.data) && n.qtd > 0); const tv = ns.reduce((a, n) => a + n.valorLiquido, 0); const tl = ns.reduce((a, n) => a + n.qtd, 0); return tl ? [['Gasto com diesel no período', reais(tv)], ['Preço médio', reais(tv / tl) + '/L']] : []; })() : []), ...(S.tanque ? [['Saldo atual do tanque', fmt(S.tanque.saldo, 0) + ' L']] : [])],
      resumo: { titulo: 'Consumo por máquina no período', colunas: [{ t: 'Máquina', k: 'maq' }, { t: 'Abastecimentos', k: 'n', num: 1, casas: 0 }, { t: 'Litros', k: 'litros', num: 1, casas: 0 }], linhas: Object.values(pm) } };
  }
  if (t === 'lotes') {
    const ls = [...S.lotes].sort((a, b) => (a.validade || '9999').localeCompare(b.validade || '9999'));
    return { titulo: 'Lotes e validades', subtitulo: `Posição em ${dataBR(hoje())}`,
      colunas: [{ t: 'Produto', k: 'p' }, { t: 'Lote', k: 'l' }, { t: 'Validade', k: 'v' }, { t: 'Situação', k: 's' }, { t: 'Qtd.', k: 'q', num: 1, casas: 2 }, { t: 'Unid.', k: 'u' }, { t: 'Obs.', k: 'o' }],
      linhas: ls.map((l) => ({ p: l.produto, l: l.lote, v: dataBR(l.validade), s: situacaoLote(l.validade).txt, q: Number(l.qtd || 0), u: l.unid, o: l.obs })) };
  }
  if (t === 'valores' && podeVerValores()) {
    const pelaVenc = REL.base !== 'entrada';
    const dRef = (n) => pelaVenc ? (n.vencimento || n.data) : n.data;
    const ns = S.notas.filter((n) => noPer(dRef(n)) && (REL.situ === 'todas' || (REL.situ === 'pago' ? n.pago : !n.pago))).sort((a, b) => (dRef(a) || '').localeCompare(dRef(b) || ''));
    const porNota = {}; ns.forEach((n) => { const k = (n.nf || 's/n') + '|' + (n.fornecedor || ''); const g = porNota[k] || (porNota[k] = { nf: n.nf || 's/n', f: n.fornecedor, d: n.data, v: n.vencimento, itens: 0, vl: 0, ab: 0 }); g.itens++; g.vl += Number(n.valorLiquido || 0); if (!n.pago) g.ab += Number(n.valorLiquido || 0); if ((n.vencimento || '') < (g.v || '9999')) g.v = n.vencimento; });
    const porForn = {}; ns.forEach((n) => { const k = n.fornecedor || 'Sem fornecedor'; const g = porForn[k] || (porForn[k] = { f: k, notas: new Set(), vl: 0, ab: 0 }); g.notas.add(n.nf || 's/n'); g.vl += Number(n.valorLiquido || 0); if (!n.pago) g.ab += Number(n.valorLiquido || 0); });
    const est = S.produtos.filter((p) => (p.qtd || 0) > 0).map((p) => { const cu = custoUnit(p.id); return { nome: p.nome, saldo: Number(p.qtd), unid: p.unid, cu, valor: cu ? cu * p.qtd : null }; });
    const tl = ns.reduce((a, n) => a + Number(n.valorLiquido || 0), 0); const ab = ns.filter((n) => !n.pago).reduce((a, n) => a + Number(n.valorLiquido || 0), 0);
    return { titulo: 'Valores e vencimentos', subtitulo: per + (pelaVenc ? ' (pela data de vencimento)' : ' (pela data de entrada da nota)') + (REL.situ === 'aberto' ? ' · só em aberto' : REL.situ === 'pago' ? ' · só pagas' : '') + ' · CONFIDENCIAL',
      colunas: [{ t: 'Entrada', k: 'd' }, { t: 'NF', k: 'nf' }, { t: 'Fornecedor', k: 'f' }, { t: 'Produto', k: 'p' }, { t: 'Qtd.', k: 'q', num: 1, casas: 2 }, { t: 'Unid.', k: 'u' }, { t: 'Valor bruto', k: 'vb', num: 1 }, { t: 'Valor líquido', k: 'vl', num: 1 }, { t: 'Vencimento', k: 'v' }, { t: 'Situação', k: 's' }],
      linhas: ns.map((n) => ({ d: dataBR(n.data), nf: n.nf, f: n.fornecedor, p: n.produtoNome, q: Number(n.qtd || 0), u: n.unid, vb: Number(n.valorBruto || 0), vl: Number(n.valorLiquido || 0), v: dataBR(n.vencimento), s: n.pago ? 'Pago' : 'Em aberto' })),
      totais: [['Notas fiscais', String(Object.keys(porNota).length)], ['Total líquido das notas', reais(tl)], ['Em aberto', reais(ab)], ['Pago', reais(tl - ab)], ['Valor do estoque atual', reais(est.reduce((a, x) => a + (x.valor || 0), 0))]],
      resumos: [
        { titulo: 'Resumo por nota fiscal', colunas: [{ t: 'NF', k: 'nf' }, { t: 'Fornecedor', k: 'f' }, { t: 'Entrada', k: 'd' }, { t: 'Vencimento', k: 'v' }, { t: 'Itens', k: 'itens', num: 1, casas: 0 }, { t: 'Total (R$)', k: 'vl', num: 1 }, { t: 'Em aberto (R$)', k: 'ab', num: 1 }], linhas: Object.values(porNota).sort((a, b) => ((pelaVenc ? a.v : a.d) || '').localeCompare((pelaVenc ? b.v : b.d) || '')).map((g) => ({ ...g, d: dataBR(g.d), v: dataBR(g.v) })) },
        { titulo: 'Resumo por fornecedor', colunas: [{ t: 'Fornecedor', k: 'f' }, { t: 'Notas', k: 'n', num: 1, casas: 0 }, { t: 'Total (R$)', k: 'vl', num: 1 }, { t: 'Em aberto (R$)', k: 'ab', num: 1 }], linhas: Object.values(porForn).sort((a, b) => b.vl - a.vl).map((g) => ({ f: g.f, n: g.notas.size, vl: g.vl, ab: g.ab })) },
        { titulo: 'Valor do estoque atual (R$)', colunas: [{ t: 'Produto', k: 'nome' }, { t: 'Saldo', k: 'saldo', num: 1 }, { t: 'Unid.', k: 'unid' }, { t: 'R$/unid.', k: 'cu', num: 1 }, { t: 'Valor (R$)', k: 'valor', num: 1 }], linhas: est.sort((a, b) => (b.valor || 0) - (a.valor || 0)) }
      ] };
  }
  return null;
}
async function gerarRelatorio(formato) {
  const rel = montarRelatorio();
  if (!rel) return;
  if (!rel.linhas.length) { toast('Nada para mostrar nesse período', 'erro'); return; }
  toast('Gerando ' + (formato === 'pdf' ? 'PDF' : 'Excel') + '…');
  try { await (formato === 'pdf' ? gerarPDF : gerarCSV)(rel, FAZENDA, ehApp()); }
  catch (e) { if (!/cancel/i.test(e?.message || '')) toast('Não foi possível gerar: ' + (e?.message || e), 'erro'); }
}

// Soma de hectares dos talhões. Nomes no formato "Área – Talhão" (ex.: "Cano – Sede 1 Lote 1") ganham subtotal por área.
function resumoTalhoes() {
  if (!S.talhoes.length) return '';
  const total = S.talhoes.reduce((s, t) => s + (Number(t.area) || 0), 0);
  const grupos = {};
  S.talhoes.forEach((t) => { const i = t.nome.indexOf(' – '); if (i > 0) { const g = t.nome.slice(0, i); grupos[g] = grupos[g] || { n: 0, ha: 0 }; grupos[g].n++; grupos[g].ha += Number(t.area) || 0; } });
  const sub = Object.entries(grupos).filter(([, v]) => v.n > 1).map(([g, v]) => `<div class="linha"><span><small>Subtotal ${esc(g)} (${v.n} talhões)</small></span><b>${fmt(v.ha, 1)} ha</b></div>`).join('');
  return `${sub}<div class="linha total-talhoes"><span><b>Total – ${S.talhoes.length} talhões</b></span><b>${fmt(total, 1)} ha</b></div>`;
}
function telaCadastros() {
  return `<button class="voltar" data-ir="mais">‹ Voltar</button><h2>Talhões</h2>
    <div class="card">${S.talhoes.map((t) => `<div class="linha"><span>${esc(t.nome)}</span><b>${fmt(t.area, 1)} ha</b><button class="x" data-excluir-talhao="${t.id}">✕</button></div>`).join('')}
    ${resumoTalhoes()}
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
    ${S.usuarios.map((u) => `<div class="linha"><span>${esc(u.nome)}<small>${esc(u.id)} · ${rot[u.papel] || u.papel}${u.financeiro ? ' · 💰 vê valores' : ''}</small></span><button class="x" data-excluir-usuario="${esc(u.id)}">✕</button></div>`).join('')}</div>
    <form class="card form" id="fUsuario"><h3>Liberar acesso</h3>
      <label>Nome<input name="nome" required></label>
      <label>E-mail de login<input name="email" type="email" required></label>
      <label>Permissão<select name="papel"><option value="lanca">Lança e consulta</option><option value="consulta">Só consulta</option><option value="admin">Administrador</option></select></label>
      ${ehDono() ? '<label class="check"><input type="checkbox" name="financeiro"> 💰 Pode ver valores e vencimentos (só você e o proprietário)</label>' : ''}
      <button class="btn primario">Salvar</button></form>`;
}

// ---------------- Valores e vencimentos (só quem tem permissão) ----------------
// custo médio do produto: notas com valor; se não houver nota, o preço de referência cadastrado
function custoUnit(produtoId) {
  const ns = S.notas.filter((n) => n.produtoId === produtoId && n.qtd > 0 && n.valorLiquido > 0);
  if (ns.length) return ns.reduce((a, n) => a + n.valorLiquido, 0) / ns.reduce((a, n) => a + n.qtd, 0);
  const pr = S.precos.find((x) => x.id === produtoId);
  return pr && pr.custoUnit > 0 ? pr.custoUnit : null;
}
function faturas() {
  // agrupa por NF + vencimento (uma nota pode ter vários produtos)
  const g = {};
  S.notas.filter((n) => n.tipo !== 'credito').forEach((n) => {
    const k = (n.nf || n.id) + '|' + (n.vencimento || '');
    const f = g[k] ||= { chave: k, nf: n.nf, fornecedor: n.fornecedor, data: n.data, vencimento: n.vencimento, total: 0, itens: [], ids: [], pago: true };
    f.total += n.valorLiquido || 0; f.itens.push(n.produtoNome); f.ids.push(n.id); if (!n.pago) f.pago = false;
  });
  return Object.values(g).sort((a, b) => (a.vencimento || '9999').localeCompare(b.vencimento || '9999'));
}
function telaValores() {
  if (!podeVerValores()) return '<div class="vazio">Sem permissão.</div>';
  const prods = S.produtos.map((p) => ({ p, cu: custoUnit(p.id) })).map((x) => ({ ...x, valor: x.cu ? x.cu * Math.max(0, x.p.qtd || 0) : null }));
  const totalEst = prods.reduce((a, x) => a + (x.valor || 0), 0);
  const fs = faturas();
  const abertas = fs.filter((f) => !f.pago);
  const aPagar = abertas.reduce((a, f) => a + f.total, 0);
  const prox30 = abertas.filter((f) => f.vencimento && diasPara(f.vencimento) <= 30).reduce((a, f) => a + f.total, 0);
  const porVenc = {};
  abertas.forEach((f) => { (porVenc[f.vencimento || 'sem data'] ||= []).push(f); });
  const semPreco = prods.filter((x) => !x.cu && (x.p.qtd || 0) > 0);
  return `
    <div class="kpis">
      <div class="kpi"><b class="kpi-rs">${reais(totalEst)}</b><span>valor em estoque</span></div>
      <div class="kpi ${aPagar ? 'alerta' : ''}"><b class="kpi-rs">${reais(aPagar)}</b><span>a pagar (notas em aberto)</span></div>
      <div class="kpi ${prox30 ? 'alerta' : ''}"><b class="kpi-rs">${reais(prox30)}</b><span>vence em até 30 dias</span></div>
      <div class="kpi"><b>${abertas.length}</b><span>faturas em aberto</span></div>
    </div>
    ${podeLancar() ? '<button class="btn primario largo" data-acao="nova-entrada">➕ Entrada com nota fiscal e valor</button><button class="btn largo" data-acao="nova-devolucao">↩️ Devolução ao fornecedor (desconta do a pagar)</button>' : ''}
    <div class="card"><h3>📅 Vencimentos das faturas</h3>
      ${Object.keys(porVenc).length ? Object.entries(porVenc).map(([v, lista]) => { const d = diasPara(v); const cls = d === null ? 'cinza' : d < 0 ? 'vermelho' : d <= 30 ? 'amarelo' : 'verde';
        return `<div class="venc-grupo"><div class="linha"><span><b>${v === 'sem data' ? 'Sem vencimento' : dataBR(v)}</b><small>${d === null ? '' : d < 0 ? `venceu há ${-d} dias` : d === 0 ? 'vence hoje' : `faltam ${d} dias`}</small></span><span class="tag ${cls}">${reais(lista.reduce((a, f) => a + f.total, 0))}</span></div>
        ${lista.map((f) => `<div class="linha sub"><span>NF ${esc(f.nf || '–')} · ${esc(f.fornecedor || '')}<small>${esc(f.itens.join(', '))} · emitida ${dataBR(f.data)}</small></span><span class="acoes"><b>${reais(f.total)}</b><button class="mini" data-pagar="${esc(f.chave)}">pago</button></span></div>`).join('')}</div>`; }).join('') : '<p class="cinza-txt">Nenhuma fatura em aberto.</p>'}
    </div>
    ${precosDiesel().length ? `<div class="card"><h3>⛽ Preço do diesel</h3>
      ${precosDiesel().slice().reverse().slice(0, 12).map((n) => `<div class="linha"><span>${dataBR(n.data)} · ${fmt(n.qtd, 0)} L<small>${esc(n.fornecedor || '')}${n.nf ? ' · NF ' + esc(n.nf) : ''}</small></span><b>${reais(n.valorLiquido / n.qtd)}/L</b></div>`).join('')}
      ${precoDieselTxt()}</div>` : ''}
    ${resumoSafra()}
    <div class="card"><h3>💰 Valor dos produtos em estoque</h3>
      ${prods.filter((x) => (x.p.qtd || 0) > 0).sort((a, b) => (b.valor || 0) - (a.valor || 0)).map((x) => `<div class="linha" data-preco="${x.p.id}"><span>${esc(x.p.nome)}<small>${fmt(x.p.qtd, 2)} ${esc(x.p.unid)} × ${x.cu ? reais(x.cu) + '/' + esc(x.p.unid) : 'sem preço – toque para informar'}</small></span><b>${x.valor !== null ? reais(x.valor) : '–'}</b></div>`).join('') || '<p class="cinza-txt">Sem produtos com saldo.</p>'}
      ${semPreco.length ? `<small class="cinza-txt">${semPreco.length} produto(s) com saldo ainda sem preço. Toque no produto para informar o preço de referência.</small>` : ''}
      <small class="cinza-txt">Preço = custo médio líquido das notas lançadas (com desconto e ICMS dispensado); sem nota, vale o preço de referência.</small>
    </div>
    ${ehDono() ? `<div class="card"><h3>📥 Importar valores de notas</h3><p class="cinza-txt">Escolha o arquivo de valores enviado pela AgroSatur (.json). Os valores ficam só no banco protegido – nunca no código do app.</p><label class="btn">Escolher arquivo<input type="file" data-importar-notas hidden></label>
      <p class="cinza-txt">Se o arquivo não aparecer para escolher, abra-o, copie todo o texto e cole aqui:</p>
      <textarea id="txtNotas" rows="3" placeholder="Cole aqui o conteúdo do arquivo de valores"></textarea>
      <button class="btn" data-importar-texto>Importar texto colado</button></div>` : ''}
    <div class="card"><h3>🧾 Notas lançadas</h3>
      ${fs.slice().reverse().map((f) => `<div class="linha"><span>NF ${esc(f.nf || '–')} · ${esc(f.fornecedor || '')}<small>${dataBR(f.data)} · ${esc(f.itens.join(', '))} · venc. ${dataBR(f.vencimento)}</small></span><span class="acoes"><b>${reais(f.total)}</b>${f.pago ? `<button class="mini" data-reabrir="${esc(f.chave)}">✔ pago</button>` : ''}${isAdmin() ? `<button class="x" data-excluir-nota="${esc(f.chave)}">✕</button>` : ''}</span></div>`).join('') || '<p class="cinza-txt">Nenhuma nota com valor.</p>'}
    </div>`;
}
function resumoSafra() {
  const compras = S.notas.filter((n) => n.tipo !== 'diesel' && n.valorLiquido > 0).reduce((a, n) => a + n.valorLiquido, 0);
  const abat = -S.notas.filter((n) => (n.tipo === 'devolucao' || n.tipo === 'credito') && n.valorLiquido < 0).reduce((a, n) => a + n.valorLiquido, 0);
  const diesel = S.notas.filter((n) => n.tipo === 'diesel').reduce((a, n) => a + (n.valorLiquido || 0), 0);
  const comNota = new Set(S.notas.map((n) => n.movimentoId).filter(Boolean));
  const prej = S.movs.filter((m) => m.tipo === 'devolucao' && !comNota.has(m.id)).map((m) => { const cu = custoUnit(m.produtoId); return { m, est: cu ? cu * Number(m.qtd || 0) : null }; });
  const totPrej = prej.reduce((a, x) => a + (x.est || 0), 0);
  if (!compras && !abat && !diesel && !prej.length) return '';
  const creditos = S.notas.filter((n) => n.tipo === 'credito');
  return `<div class="card"><h3>📊 Custo da safra (insumos e diesel)</h3>
    <div class="linha"><span>Compras de insumos (notas de entrada)</span><b>${reais(compras)}</b></div>
    ${abat ? `<div class="linha"><span>(−) Devoluções e vendas abatidas</span><b>− ${reais(abat)}</b></div>` : ''}
    ${diesel ? `<div class="linha"><span>Diesel</span><b>${reais(diesel)}</b></div>` : ''}
    <div class="linha"><span><b>Custo líquido</b></span><b>${reais(compras - abat + diesel)}</b></div>
    ${creditos.length ? `<details><summary class="cinza-txt">Abatimentos sem NF original (${creditos.length})</summary>${creditos.map((n) => `<div class="linha sub"><span>${esc(n.produtoNome)}<small>${dataBR(n.data)} · ${n.destino === 'terceiros' ? 'venda a terceiros' : 'devolução'}${n.fornecedor ? ' · ' + esc(n.fornecedor) : ''}</small></span><b>${reais(-n.valorLiquido)}</b></div>`).join('')}</details>` : ''}
    ${prej.length ? `<details><summary class="cinza-txt">📉 Prejuízos – saídas sem valor (${prej.length}) · estimado ${reais(totPrej)}</summary>${prej.map((x) => `<div class="linha sub"><span>${esc(x.m.produtoNome)} · ${fmt(x.m.qtd, 2)} ${esc(x.m.unid)}<small>${dataBR(x.m.data)} · ${rotuloMov(x.m)}${x.m.fornecedor ? ' · ' + esc(x.m.fornecedor) : ''}${x.m.obs ? ' · ' + esc(x.m.obs) : ''}</small></span><b>${x.est !== null ? reais(x.est) : '–'}</b></div>`).join('')}<small class="cinza-txt">Valor estimado pelo custo médio das notas de entrada.</small></details>` : ''}
  </div>`;
}
function marcarPago(chave, pago) {
  const f = faturas().find((x) => x.chave === chave); if (!f) return;
  if (pago && !confirm(`Marcar a NF ${f.nf || ''} (${reais(f.total)}) como paga?`)) return;
  const b = writeBatch(db);
  f.ids.forEach((id) => b.update(doc(db, 'notas', id), { pago, pagoEm: pago ? hoje() : '', ...quem() }));
  gravar(b, pago ? 'Fatura marcada como paga' : 'Fatura reaberta');
}
function excluirNota(chave) {
  const f = faturas().find((x) => x.chave === chave); if (!f || !confirm(`Excluir os valores da NF ${f.nf || ''}? (o estoque não muda)`)) return;
  const b = writeBatch(db); f.ids.forEach((id) => b.delete(doc(db, 'notas', id))); gravar(b, 'Valores da nota excluídos');
}
function formPreco(produtoId) {
  const p = prodPorId(produtoId); if (!p) return;
  const pr = S.precos.find((x) => x.id === produtoId);
  const temNota = S.notas.some((n) => n.produtoId === produtoId && n.valorLiquido > 0);
  modal('Preço de ' + esc(p.nome), `
    ${temNota ? `<p class="cinza-txt">Custo médio pelas notas: <b>${reais(custoUnit(produtoId))}/${esc(p.unid)}</b>. O preço de referência só é usado quando não há nota com valor.</p>` : ''}
    <label>Preço de referência (R$ por ${esc(p.unid)})<input name="preco" inputmode="decimal" value="${pr?.custoUnit ? String(pr.custoUnit).replace('.', ',') : ''}" required></label>
    <button class="btn primario largo">Salvar</button>`, (f) => {
    const v = num(f.get('preco')); if (!(v >= 0)) { toast('Preço inválido', 'erro'); return false; }
    const b = writeBatch(db); b.set(doc(db, 'precos', produtoId), { produtoNome: p.nome, custoUnit: v, ...quem(), atualizadoEm: serverTimestamp() }); gravar(b, 'Preço salvo');
  });
}

function importarAplicTexto(texto) {
  try {
    const j = JSON.parse(texto.slice(texto.indexOf('{')));
    const as = j.aplicacoes; if (!Array.isArray(as) || !as.length) throw new Error('arquivo sem aplicações');
    const ja = new Set(S.aplic.map((a) => a.data + '|' + a.talhao));
    const novas = as.filter((a) => !ja.has(a.data + '|' + a.talhao));
    if (!novas.length) return toast('Essas aplicações já estão no histórico');
    if (!confirm(`Importar ${novas.length} aplicações para o histórico? O estoque NÃO será descontado (as baixas já estão no saldo).`)) return;
    const bt = writeBatch(db);
    novas.forEach((a) => bt.set(doc(collection(db, 'aplicacoes')), { ...a, historico: true,
      itens: a.itens.map((i) => { const p = S.produtos.find((x) => x.nome === i.produtoNome); return { ...i, produtoId: p ? p.id : '' }; }), ...quem(), criadoEm: serverTimestamp() }));
    gravar(bt, `${novas.length} aplicações importadas para o histórico`);
  } catch (e) { toast('Arquivo inválido: ' + e.message, 'erro'); }
}
function importarNotasTexto(texto) {
    try {
      const j = JSON.parse(texto.slice(texto.indexOf('{') >= 0 && (texto.indexOf('[') < 0 || texto.indexOf('{') < texto.indexOf('[')) ? texto.indexOf('{') : texto.indexOf('['))); const ns = Array.isArray(j) ? j : j.notas;
      if (!Array.isArray(ns) || !ns.length) throw new Error('arquivo sem notas');
      const ja = new Set(S.notas.map((n) => (n.nf || '') + '|' + (n.produtoNome || '')));
      const novas = ns.filter((n) => !ja.has((n.nf || '') + '|' + (n.produtoNome || '')));
      if (!novas.length) return toast('Essas notas já foram importadas');
      const tot = novas.reduce((a, n) => a + (n.valorLiquido || 0), 0);
      if (!confirm(`Importar ${novas.length} lançamento(s) de notas, total líquido ${reais(tot)}?`)) return;
      const bt = writeBatch(db);
      novas.forEach((n) => { const p = S.produtos.find((x) => x.nome === n.produtoNome); bt.set(doc(collection(db, 'notas')), { ...n, produtoId: p ? p.id : '', pago: !!n.pago, ...quem(), criadoEm: serverTimestamp() }); });
      gravar(bt, 'Valores importados');
    } catch (e) { toast('Arquivo inválido: ' + e.message, 'erro'); }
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
// foto que vai ficar esperando para ser lida depois: maior, para o robô enxergar bem (limite do banco: 1 MB)
async function fotoParaEnviar(file) {
  for (const [max, q] of [[1700, 0.72], [1600, 0.55], [1400, 0.45]]) { const d = await fotoParaLeitura(file, max, q); if (d.length < 900000) return d; }
  return comprimirFoto(file);
}
function blocoFoto() {
  return `<div class="foto-box"><div class="foto-btns">
      <label class="btn">📷 Tirar foto<input type="file" accept="image/*" capture="environment" data-foto hidden></label>
      <label class="btn">🖼️ Galeria<input type="file" accept="image/*" data-foto hidden></label></div>
    <img class="foto-prev" hidden alt=""></div>`;
}
function botaoRecorte(img, fn) {
  let b = img.nextElementSibling;
  if (!b || !b.matches('[data-recortar]')) { img.insertAdjacentHTML('afterend', '<button type="button" class="btn mini-btn" data-recortar>✂️ Recortar a foto (só o trecho que importa)</button>'); b = img.nextElementSibling; }
  b.onclick = fn;
}
function ligarFoto(form, estado) {
  const mostrar = async (f) => {
    estado.arquivo = f; estado.foto = await comprimirFoto(f); estado.fotoEnvio = await fotoParaEnviar(f).catch(() => estado.foto);
    const im = form.querySelector('.foto-prev'); im.src = estado.foto; im.hidden = false;
    botaoRecorte(im, async () => { const c = await recortarFoto(estado.arquivo); if (c && c !== estado.arquivo) mostrar(c); });
  };
  form.querySelectorAll('[data-foto]').forEach((inp) => inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    try { await mostrar(f); } catch { toast('Não foi possível ler a foto', 'erro'); }
  });
}
function salvarFoto(b, dataUrl, info) {
  const ref = doc(collection(db, 'fotos'));
  b.set(ref, { img: dataUrl, ...info, ...quem(), criadoEm: serverTimestamp() });
  return ref.id;
}
async function verFoto(fotoId, titulo = 'Foto', extra = null) {
  const m = document.createElement('div'); m.className = 'modal visor';
  m.innerHTML = `<div class="sheet"><div class="sheet-cab"><h3>${esc(titulo)}</h3><button class="x">✕</button></div><p class="cinza-txt">Carregando foto...</p>${extra ? `<button type="button" class="btn largo perigo-btn" data-extra>${extra.txt}</button>` : ''}</div>`;
  document.body.appendChild(m); m.querySelector('.x').onclick = () => m.remove(); m.onclick = (e) => { if (e.target === m) m.remove(); };
  if (extra) m.querySelector('[data-extra]').onclick = () => { if (extra.fn() !== false) m.remove(); };
  try { const d = await getDoc(doc(db, 'fotos', fotoId)); m.querySelector('p').outerHTML = d.exists() ? `<img src="${d.data().img}" class="foto-grande">` : '<p>Foto não encontrada (pode estar sincronizando).</p>'; }
  catch { m.querySelector('p').textContent = 'Sem internet para carregar a foto.'; }
}

function formMovimento(tipo, produtoId = '', pendente = null) {
  if (tipo === 'nota') tipo = 'entrada';
  const titulos = { entrada: 'Entrada de produto', saida: 'Saída de produto', ajuste: 'Ajuste de estoque (contagem)', devolucao: 'Devolução ou venda a terceiros' };
  const estado = { modo: pendente ? 'digitado' : 'digitado', foto: null };
  const alterna = tipo === 'ajuste' || pendente ? '' : `<div class="modo"><button type="button" data-modo="digitado" class="ativo">⌨️ Digitado</button><button type="button" data-modo="foto">📷 Por foto</button></div>
    <div class="dica-foto" hidden>Tire a foto da <b>${tipo === 'devolucao' ? 'nota fiscal de devolução' : 'nota fiscal'}</b>${tipo === 'saida' ? ', da <b>requisição</b> ou dos <b>produtos retirados</b>' : tipo === 'devolucao' ? '' : ' ou dos <b>produtos recebidos</b>'}. Se souber, preencha produto e quantidade e o estoque já é atualizado. Se não, salve só a foto e o responsável faz o lançamento depois.</div>
    <div class="area-foto" hidden>${blocoFoto()}${tipo !== 'saida' ? '<button type="button" class="btn largo" data-ler-auto>🤖 Ler a nota automaticamente</button>' : ''}</div>`;
  const corpo = `${alterna}
    ${pendente ? `<button type="button" class="btn mini-btn" data-verfoto>📷 Ver a foto enviada${pendente.nota ? ' · ' + esc(pendente.nota) : ''}</button>` : ''}
    <label>Produto<select name="produto">${optProdutos(produtoId)}</select></label>
    ${tipo === 'entrada' && podeLancar() ? '<button type="button" class="btn mini-btn" data-cad-novo>➕ Produto não está na lista? Cadastrar</button>' : ''}
    ${tipo === 'devolucao' ? '<small class="cinza-txt">Só produtos já cadastrados no estoque.</small>' : ''}
    <label>Data<input type="date" name="data" value="${pendente?.data || hoje()}" required></label>
    <label>${tipo === 'ajuste' ? 'Quantidade contada (saldo real)' : 'Quantidade'} <span id="und"></span><input name="qtd" inputmode="decimal"></label>
    ${tipo === 'entrada' ? `<label>Nota fiscal<input name="nf"></label><label>Fornecedor<input name="fornecedor"></label>
      <div class="dupla"><label>Lote<input name="lote"></label><label>Validade<input type="date" name="validade"></label></div>
      ${podeVerValores() ? `<div class="bloco-valor"><b>💰 Valores (só você e quem tem permissão vê)</b>
        <label>Preço por litro/kg na nota (R$)<input name="vunit" inputmode="decimal" placeholder="ex. 45,90"></label>
        <div class="dupla"><label>ou valor total p/ este produto (R$)<input name="vbruto" inputmode="decimal" placeholder="bruto"></label><label>Valor líquido pago (R$)<input name="vliq" inputmode="decimal" placeholder="com desconto"></label></div>
        <label>Vencimento da fatura<input type="date" name="vencfat"></label></div>` : ''}` : ''}
    ${tipo === 'devolucao' ? `<label>Destino<select name="destino"><option value="fornecedor">Devolução ao fornecedor</option><option value="terceiros">Venda / repasse a terceiros</option></select></label>
      <label>Nº da nota (opcional)<input name="nf"></label><label>Fornecedor / comprador (opcional)<input name="fornecedor" list="dlForn"></label>
      <datalist id="dlForn">${[...new Set(S.movs.filter((m) => m.fornecedor).map((m) => m.fornecedor))].map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      <label>NF original da compra (opcional)<input name="nforig" list="dlNfs"></label>
      <datalist id="dlNfs">${[...new Set(S.notas.filter((n) => n.nf && n.valorLiquido > 0).map((n) => n.nf))].map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      ${podeVerValores() ? `<div class="bloco-valor"><b>💰 Valor recebido / abatido (opcional – só quem tem permissão vê)</b>
        <label>Valor (R$)<input name="vdev" inputmode="decimal"></label>
        <small class="cinza-txt">Com a NF original, abate da fatura dela no "a pagar". Sem NF original, abate do custo da safra. Sem valor, fica registrado em "Prejuízos" (aba Valores).</small></div>` : ''}` : ''}
    ${tipo === 'saida' ? `<label>Destino / talhão<input name="talhao" list="dlTalhoes"></label><datalist id="dlTalhoes">${S.talhoes.map((t) => `<option value="${esc(t.nome)}">`).join('')}</datalist>` : ''}
    <label>Observação<input name="obs" value="${esc(pendente?.nota || '')}"></label>
    <button class="btn primario largo" id="btSalvar">Salvar</button>`;
  const { form, fechar } = modal(titulos[tipo], corpo, (f) => {
    const p = prodPorId(f.get('produto')); const q = num(f.get('qtd'));
    const temDados = p && !isNaN(q);
    // modo foto sem produto/quantidade -> fica pendente para o responsável lançar
    if (estado.modo === 'foto' && !temDados) {
      if (!estado.foto) { toast('Tire ou escolha a foto', 'erro'); return false; }
      const b = writeBatch(db);
      const fotoId = salvarFoto(b, estado.fotoEnvio || estado.foto, { tipo });
      b.set(doc(collection(db, 'pendentes')), { tipo, fotoId, data: f.get('data'), nota: f.get('obs') || '', ...quem(), criadoEm: serverTimestamp() });
      gravar(b, 'Foto enviada – aguardando lançamento');
      return;
    }
    if (!p) { toast('Escolha o produto', 'erro'); return false; }
    if (isNaN(q) || q < 0) { toast('Quantidade inválida', 'erro'); return false; }
    if (tipo === 'entrada' && (!f.get('lote') || !f.get('validade')) && !confirm('Lote e/ou validade não preenchidos. Esses dados ficam na nota ou no rótulo do galão.\n\nToque em CANCELAR para preencher, ou OK para salvar sem eles.')) return false;
    let delta = tipo === 'entrada' ? q : (tipo === 'saida' || tipo === 'devolucao') ? -q : q - (p.qtd || 0);
    if ((tipo === 'saida' || tipo === 'devolucao') && q > (p.qtd || 0) && !confirm(`O saldo de ${p.nome} é ${fmt(p.qtd, 2)} ${p.unid}. Lançar ${tipo === 'devolucao' ? 'a devolução' : 'a saída'} mesmo assim?`)) return false;
    const b = writeBatch(db);
    let fotoId = pendente?.fotoId || '';
    if (estado.foto) fotoId = salvarFoto(b, estado.foto, { tipo, produtoNome: p.nome });
    const mref = doc(collection(db, 'movimentos'));
    b.set(mref, { tipo, produtoId: p.id, produtoNome: p.nome, unid: p.unid, qtd: tipo === 'ajuste' ? delta : q, data: f.get('data'), fotoId,
      nf: f.get('nf') || '', fornecedor: f.get('fornecedor') || '', talhao: f.get('talhao') || '', obs: f.get('obs') || '', ...(tipo === 'devolucao' ? { nfOrigem: f.get('nforig') || '', destino: f.get('destino') || 'fornecedor' } : {}), ...quem(), criadoEm: serverTimestamp() });
    b.update(doc(db, 'produtos', p.id), { qtd: increment(delta), atualizadoEm: serverTimestamp() });
    if (tipo === 'entrada' && (f.get('lote') || f.get('validade'))) {
      b.set(doc(collection(db, 'lotes')), { produtoId: p.id, produto: p.nome, lote: f.get('lote') || '', validade: f.get('validade') || '', qtd: q, unid: p.unid, obs: f.get('nf') ? 'NF ' + f.get('nf') : '', ...quem(), criadoEm: serverTimestamp() });
    }
    if (tipo === 'entrada' && podeVerValores() && (f.get('vliq') || f.get('vbruto') || f.get('vunit'))) {
      const vu = num(f.get('vunit'));
      const vb = !isNaN(num(f.get('vbruto'))) ? num(f.get('vbruto')) : (vu > 0 ? Math.round(vu * q * 100) / 100 : NaN); const vl = num(f.get('vliq'));
      const liq = !isNaN(vl) ? vl : vb;
      b.set(doc(collection(db, 'notas')), { data: f.get('data'), nf: f.get('nf') || '', fornecedor: f.get('fornecedor') || '', produtoId: p.id, produtoNome: p.nome, qtd: q, unid: p.unid,
        valorBruto: !isNaN(vb) ? vb : liq, valorLiquido: liq, valorUnit: q ? liq / q : null, vencimento: f.get('vencfat') || '', pago: false, movimentoId: mref.id, ...quem(), criadoEm: serverTimestamp() });
    }
    if (tipo === 'devolucao' && podeVerValores() && f.get('vdev')) {
      const vd = num(f.get('vdev'));
      if (!isNaN(vd) && vd > 0) notaDevolucao(b, { p, q, vd, nfDev: f.get('nf') || '', nfOrig: f.get('nforig') || '', fornecedor: f.get('fornecedor') || '', data: f.get('data'), movId: mref.id, destino: f.get('destino') });
    }
    const maisUm = pendente && tipo !== 'saida' && confirm('Falta lançar outro produto desta mesma nota?\n\nOK = lançar o próximo\nCANCELAR = terminei esta nota');
    if (pendente && !maisUm) b.delete(doc(db, 'pendentes', pendente.id));
    if (maisUm) setTimeout(() => formMovimento(tipo, '', pendente), 400);
    gravar(b, tipo === 'ajuste' ? `Estoque ajustado para ${fmt(q, 2)} ${p.unid}` : tipo === 'devolucao' ? 'Devolução/venda lançada – estoque atualizado' : 'Lançamento salvo');
  });
  const sel = form.querySelector('[name=produto]');
  const cn = form.querySelector('[data-cad-novo]');
  if (cn) cn.onclick = () => formProduto(null, { semQtd: true, titulo: 'Cadastrar produto novo', depois: (id) => { sel.innerHTML = optProdutos(id); sel.value = id; sel.onchange?.(); } });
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
  const la = form.querySelector('[data-ler-auto]');
  if (la) la.onclick = async () => {
    if (!estado.arquivo) return toast('Tire ou escolha a foto da nota primeiro', 'erro');
    const grande = await fotoParaLeitura(estado.arquivo).catch(() => estado.foto);
    fechar(); executarLeitura('nota', grande, estado.foto, { tipoForcado: tipo });
  };
}

function detalheMov(id) {
  const mv = S.movs.find((x) => x.id === id); if (!mv) return;
  const rot = mv.tipo === 'aplicacao' ? 'Baixa por aplicação' : mv.tipo === 'devolucao' && mv.destino !== 'terceiros' ? 'Devolução ao fornecedor' : rotuloMov(mv);
  const { m } = modal(rot, `
    <dl><dt>Produto</dt><dd>${esc(mv.produtoNome)}</dd><dt>Quantidade</dt><dd>${fmt(Math.abs(mv.qtd), 3)} ${esc(mv.unid)}</dd><dt>Data</dt><dd>${dataBR(mv.data)}</dd>
    ${mv.nf ? `<dt>Nota fiscal</dt><dd>${esc(mv.nf)}</dd>` : ''}${mv.fornecedor ? `<dt>Fornecedor</dt><dd>${esc(mv.fornecedor)}</dd>` : ''}${mv.talhao ? `<dt>Talhão</dt><dd>${esc(mv.talhao)}</dd>` : ''}
    ${mv.obs ? `<dt>Obs.</dt><dd>${esc(mv.obs)}</dd>` : ''}<dt>Lançado por</dt><dd>${esc(mv.usuarioNome || '')}</dd></dl>
    ${mv.fotoId ? '<button type="button" class="btn largo" data-vf>📷 Ver foto</button>' : ''}
    ${isAdmin() && mv.tipo !== 'aplicacao' ? '<button type="button" class="btn largo perigo-btn" data-ex>Excluir e corrigir o estoque</button>' : ''}
    ${!isAdmin() && podeLancar() && mv.tipo !== 'aplicacao' ? (S.solic.some((x) => x.alvoId === id) ? '<p class="cinza-txt">Exclusão solicitada – aguardando o administrador.</p>' : '<button type="button" class="btn largo" data-pedir>Pedir exclusão ao administrador</button>') : ''}`, () => {});
  const pd = m.querySelector('[data-pedir]'); if (pd) pd.onclick = () => { m.remove(); document.body.classList.remove('travado'); pedirExclusao('movimento', id); };
  const vf = m.querySelector('[data-vf]'); if (vf) vf.onclick = () => verFoto(mv.fotoId, mv.produtoNome);
  const ex = m.querySelector('[data-ex]'); if (ex) ex.onclick = () => { m.remove(); document.body.classList.remove('travado'); excluirMov(id); };
}

// ---------------- Seleção de um ou mais talhões ----------------
// Cada talhão marcado tem a sua área (já vem com a do cadastro e pode ser corrigida se a aplicação foi parcial).
function blocoTalhoes(marcados = []) {
  const doCad = S.talhoes.map((t) => ({ nome: t.nome, area: Number(t.area) || 0 }));
  const lidos = marcados.filter((x) => x.nome && x.nome !== 'Outro' && !doCad.some((t) => t.nome === x.nome)).map((x) => ({ nome: x.nome, area: 0, lido: true }));
  const linhas = [...lidos, ...doCad, { nome: 'Outro', area: 0 }];
  return `<div class="ts" data-ts-bloco>
    <div class="ts-cab"><b>Talhões aplicados</b><small>Marque todos os que receberam esta aplicação</small></div>
    ${linhas.length > 10 ? '<input type="search" data-ts-busca placeholder="🔎 Buscar talhão" autocomplete="off">' : ''}
    <div class="ts-lista">${linhas.map((t) => { const mk = marcados.find((x) => x.nome === t.nome);
      return `<div class="ts-linha${mk ? ' marcado' : ''}" data-ts-nome="${esc(t.nome)}"><label><input type="checkbox" data-ts-chk ${mk ? 'checked' : ''}><span>${esc(t.nome)}<small>${t.lido ? 'lido da foto, fora do cadastro' : t.area ? fmt(t.area, 2) + ' ha' : ''}</small></span></label>
        <span class="ts-area" ${mk ? '' : 'hidden'}><input data-ts-area inputmode="decimal" aria-label="Área aplicada em ${esc(t.nome)} (ha)" value="${numBR((mk && mk.area > 0 ? mk.area : t.area) || '')}"> ha</span></div>`; }).join('')}</div>
    <div class="ts-total" data-ts-total></div></div>`;
}
const talhoesMarcados = (form) => [...form.querySelectorAll('.ts-linha')].filter((l) => l.querySelector('[data-ts-chk]').checked)
  .map((l) => ({ nome: l.dataset.tsNome, area: num(l.querySelector('[data-ts-area]').value) }));
const somaArea = (ts) => Math.round(ts.reduce((a, t) => a + (t.area > 0 ? t.area : 0), 0) * 1000) / 1000;
function ligarTalhoes(form) {
  const total = () => { const ts = talhoesMarcados(form);
    form.querySelector('[data-ts-total]').innerHTML = !ts.length ? 'Nenhum talhão marcado' : `<b>${ts.length} ${ts.length > 1 ? 'talhões' : 'talhão'} · ${fmt(somaArea(ts), 2)} ha</b>${ts.length > 1 ? '<small>Fica um registro para cada talhão, com a baixa pela área de cada um.</small>' : ''}`; };
  form.querySelectorAll('.ts-linha').forEach((l) => { const c = l.querySelector('[data-ts-chk]');
    c.addEventListener('change', () => { l.classList.toggle('marcado', c.checked); l.querySelector('.ts-area').hidden = !c.checked; total(); });
    l.querySelector('[data-ts-area]').addEventListener('input', total); });
  const bs = form.querySelector('[data-ts-busca]');
  if (bs) { const n = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    bs.oninput = () => form.querySelectorAll('.ts-linha').forEach((l) => { l.hidden = !n(l.dataset.tsNome).includes(n(bs.value.trim())); });
    bs.onkeydown = (e) => { if (e.key === 'Enter') e.preventDefault(); }; }
  total();
}

function formAplicacao(pre = null) {
  if (pre && !Array.isArray(pre.itens)) pre = null;
  const linhaItem = (i) => `<div class="item-aplic" data-i="${i}"><select name="p${i}">${optProdutos()}</select><input name="d${i}" inputmode="decimal" placeholder="dose/ha"><span class="cons" id="c${i}"></span></div>`;
  const naoAchou = (pre?.itens || []).filter((i) => !prodPorId(i.produtoId)).map((i) => i.descricao).filter(Boolean);
  const marcados = pre?.talhoes || (pre?.talhao ? [{ nome: pre.talhao, area: Number(pre.area) || 0 }] : []);
  const corpo = `
    ${pre ? `${pre.comp?.fotoId || pre.comp?.foto ? '<button type="button" class="btn mini-btn" data-ver-foto-ap>📷 Ver a foto</button>' : ''}
      ${pre.lido ? '<p class="aviso-ia">🤖 Dados lidos da foto. <b>Confira tudo antes de salvar.</b></p>' : ''}
      ${naoAchou.length ? `<p class="aviso-ia">Não identifiquei no cadastro: <b>${naoAchou.map(esc).join(', ')}</b>. Escolha o produto nas linhas vazias.</p>` : ''}
      ${pre.operacaoId && !pre.lido ? '<label class="btn largo">🤖 Ler a página do caderno (foto)<input type="file" accept="image/*" data-ler-cad-op hidden></label>' : ''}` : '<button type="button" class="btn largo" data-ler-caderno>🤖 Preencher pela foto do caderno</button>'}
    <label>Data<input type="date" name="data" value="${hoje()}" required></label>
    ${blocoTalhoes(marcados)}
    <div class="dupla"><label>Máquina<select name="maquina"><option value="">–</option>${S.maquinas.map((m) => `<option>${esc(m.nome)}</option>`).join('')}</select></label>
    <label>Vazão (L/ha)<input name="vazao" inputmode="decimal"></label></div>
    <label>Operador<input name="operador"></label>
    <h4>Produtos da calda <small>(dose por hectare, na unidade do produto)</small></h4>
    <div id="itens">${Array.from({ length: Math.max(3, pre?.itens?.length || 0) }, (_, i) => linhaItem(i)).join('')}</div>
    <button type="button" class="btn mini-btn" id="maisItem">+ adicionar produto</button>
    <label>Observação<input name="obs" placeholder="Ex.: estádio, alvo, condições"></label>
    <button class="btn primario largo">Salvar aplicação e dar baixa</button>`;
  let n = Math.max(3, pre?.itens?.length || 0);
  const { form, fechar } = modal(pre?.titulo || 'Nova aplicação', corpo, (f) => {
    const ts = talhoesMarcados(form);
    if (!ts.length) { toast('Marque pelo menos um talhão', 'erro'); return false; }
    const semArea = ts.find((t) => !(t.area > 0)); if (semArea) { toast(`Informe a área aplicada em ${semArea.nome}`, 'erro'); return false; }
    const itens = [];
    for (let i = 0; i < n; i++) {
      const p = prodPorId(f.get('p' + i)); const d = num(f.get('d' + i));
      if (p && d > 0) itens.push({ produtoId: p.id, produtoNome: p.nome, unid: p.unid, dose: d });
    }
    if (!itens.length) { toast('Inclua ao menos um produto com dose', 'erro'); return false; }
    if (ts.length * (itens.length + 1) + itens.length > 450) { toast('Muitos talhões de uma vez. Lance em duas partes.', 'erro'); return false; }
    const mil = (x) => Math.round(x * 1000) / 1000;
    const registros = ts.map((t) => ({ t, itens: itens.map((it) => ({ ...it, consumo: mil(it.dose * t.area) })) }));
    const baixa = {}; // total de cada produto, somando os talhões
    registros.forEach((r) => r.itens.forEach((it) => { baixa[it.produtoId] = mil((baixa[it.produtoId] || 0) + it.consumo); }));
    const falta = Object.keys(baixa).filter((id) => baixa[id] > (prodPorId(id).qtd || 0));
    const comRec = ts.filter((t) => REC.doTalhao(t.nome).some((x) => x.itens.some((it) => baixa[it.produtoId])));
    if (comRec.length && !confirm(`Há recomendação esperando em ${comRec.map((t) => t.nome).join(', ')} com produto igual. Se for a mesma aplicação, toque em CANCELAR e conclua pelo botão Feito, para o estoque não baixar duas vezes.\n\nSalvar mesmo assim?`)) return false;
    if (falta.length && !confirm('Saldo insuficiente para: ' + falta.map((id) => prodPorId(id).nome).join(', ') + '. Salvar mesmo assim?')) return false;
    const b = writeBatch(db);
    const base = { data: f.get('data'), maquina: f.get('maquina') || '', vazao: num(f.get('vazao')) || null, operador: f.get('operador') || '' };
    let fotoId = '';
    if (pre?.comp) { if (!pre.comp.fotoId && pre.comp.foto) pre.comp.fotoId = salvarFoto(b, pre.comp.foto, { tipo: 'aplicacao' }); fotoId = pre.comp.fotoId || ''; }
    // início/fim no talhão: a ligação e os horários valem só para o talhão daquela operação
    const iOp = pre?.operacaoId ? Math.max(0, ts.findIndex((t) => t.nome === pre.talhao)) : -1;
    const obsTxt = f.get('obs') || '';
    registros.forEach((r, i) => {
      const aref = doc(collection(db, 'aplicacoes')); const talhao = r.t.nome; const area = r.t.area;
      const obs = pre?.operacaoId && i !== iOp && pre.obs ? obsTxt.replace(pre.obs, '').replace(/^[ ·]+/, '') : obsTxt;
      b.set(aref, { ...base, talhao, area, obs, itens: r.itens, ...(fotoId ? { fotoId } : {}), ...(i === iOp ? { operacaoId: pre.operacaoId } : {}), ...(pre?.lido ? { lidoPorFoto: true } : {}), ...quem(), criadoEm: serverTimestamp() });
      if (i === iOp) b.update(doc(db, 'operacoes', pre.operacaoId), { aplicacaoId: aref.id });
      r.itens.forEach((it) => b.set(doc(collection(db, 'movimentos')), { tipo: 'aplicacao', aplicacaoId: aref.id, produtoId: it.produtoId, produtoNome: it.produtoNome, unid: it.unid, qtd: it.consumo, data: base.data, talhao, obs: `${fmt(it.dose, 3)} ${it.unid}/ha em ${fmt(area, 2)} ha`, ...quem(), criadoEm: serverTimestamp() }));
    });
    Object.keys(baixa).forEach((id) => b.update(doc(db, 'produtos', id), { qtd: increment(-baixa[id]), atualizadoEm: serverTimestamp() }));
    gravar(b, `Aplicação salva em ${ts.length > 1 ? ts.length + ' talhões' : ts[0].nome} – baixa de ${Object.keys(baixa).length} produto(s)`);
    if (pre?.depois) setTimeout(pre.depois, 400);
  });
  const atualiza = () => {
    const ts = talhoesMarcados(form); const area = somaArea(ts);
    for (let i = 0; i < n; i++) {
      const p = prodPorId(form['p' + i]?.value); const d = num(form['d' + i]?.value); const c = form.querySelector('#c' + i);
      if (c) c.textContent = p && d > 0 && area > 0 ? `= ${fmt(d * area, 2)} ${p.unid}${ts.length > 1 ? ' nos ' + ts.length + ' talhões' : ''}` : p ? p.unid + '/ha' : '';
    }
  };
  ligarTalhoes(form);
  form.addEventListener('input', atualiza); form.addEventListener('change', atualiza);
  form.querySelector('#maisItem').onclick = () => { form.querySelector('#itens').insertAdjacentHTML('beforeend', linhaItem(n)); n++; };
  if (pre) {
    if (dataOk(pre.data)) form.data.value = pre.data;
    if (pre.vazao > 0) form.vazao.value = numBR(pre.vazao);
    if (pre.maquina) form.maquina.value = pre.maquina;
    if (pre.operador) form.operador.value = pre.operador;
    if (pre.obs) form.obs.value = pre.obs;
    pre.itens.forEach((it, i) => { if (prodPorId(it.produtoId)) form['p' + i].value = it.produtoId; if (it.dose > 0) form['d' + i].value = numBR(it.dose); });
    atualiza();
    const vf = form.querySelector('[data-ver-foto-ap]');
    if (vf) vf.onclick = () => { if (pre.comp.fotoId) verFoto(pre.comp.fotoId, 'Foto'); else { const m = document.createElement('div'); m.className = 'modal visor'; m.innerHTML = `<div class="sheet"><div class="sheet-cab"><h3>Foto</h3><button class="x">✕</button></div><img src="${pre.comp.foto}" class="foto-grande"></div>`; document.body.appendChild(m); m.querySelector('.x').onclick = () => m.remove(); } };
  }
  const lc = form.querySelector('[data-ler-caderno]');
  if (lc) lc.onclick = () => { fechar(); leitorFoto('caderno'); };
  const lco = form.querySelector('[data-ler-cad-op]');
  if (lco) lco.onchange = async () => {
    let f = lco.files[0]; if (!f) return;
    if (!S.online) return toast('Sem internet para ler a foto', 'erro');
    f = await recortarFoto(f, { titulo: '✂️ Recortar a página do caderno' }); if (!f) { lco.value = ''; return; }
    const peq = await comprimirFoto(f); const grande = await fotoParaLeitura(f).catch(() => peq);
    const o = S.oper.find((x) => x.id === pre.operacaoId) || {};
    fechar(); executarLeitura('caderno', grande, peq, { operacao: { ...o, id: pre.operacaoId } });
  };
}

// ---------------- Recomendações (lançar, lista do operador e botão Feito) ----------------
const REC = criarRecomendacoes({
  S, col: (n) => collection(db, n), dc: (n, i) => doc(db, n, i), novoLote: () => writeBatch(db), novoDoc: (c) => doc(c), increment, serverTimestamp,
  gravar, toast, modal, esc, num, fmt, numBR: (v) => numBR(v), hoje, dataBR, diasPara, prodPorId, optProdutos, 
  blocoTalhoes, ligarTalhoes, talhoesMarcados, isAdmin, podeLancar, quem, redesenhar: () => render(), fazenda: () => ({ ...FAZENDA, logo: './logo-fazenda.png' }), ehDono, ehApp, salvarFoto, verFoto,
  lerImagem: async (arq) => { const lido = await lerFoto(fbApp, await fotoParaLeitura(arq, 2000, 0.85), 'recomendacao', ctxLeitura()); return { lido, foto: await fotoParaEnviar(arq) }; }, erroLeitura: mensagemErro
});

// ---------------- Utilidades da leitura e das operações ----------------
const dataOk = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? d : '');
const numBR = (v) => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? '' : String(Number(v)).replace('.', ','));
const agoraLocal = () => { const d = new Date(); const z = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`; };
const dataHoraBR = (s) => (s ? `${dataBR(s.slice(0, 10))} ${s.slice(11, 16)}` : '');
const horasEntre = (a, b) => (new Date(b) - new Date(a)) / 3600000;
const duracaoTxt = (a, b) => { const h = horasEntre(a, b); if (!(h >= 0)) return ''; const hh = Math.floor(h); const mm = Math.round((h - hh) * 60); return hh >= 24 ? `${Math.floor(hh / 24)}d ${hh % 24}h${String(mm).padStart(2, '0')}` : `${hh}h${String(mm).padStart(2, '0')}`; };
const HA_POR_HORA = 12; // rendimento de referência do pulverizador (ha por hora, já contando reabastecimentos)

function notaDevolucao(b, { p, q, vd, nfDev, nfOrig, fornecedor, data, movId, destino }) {
  // com NF original: nota negativa na mesma fatura (abate o "a pagar"); sem NF original: crédito que abate o custo da safra
  const nfo = (nfOrig || '').trim();
  const orig = nfo ? S.notas.find((n) => n.nf === nfo && n.valorLiquido > 0) : null;
  b.set(doc(collection(db, 'notas')), { tipo: orig ? 'devolucao' : 'credito', destino: destino || 'fornecedor', data, nf: orig ? orig.nf : nfDev, nfDevolucao: nfDev, fornecedor: fornecedor || orig?.fornecedor || '',
    produtoId: p.id, produtoNome: p.nome + ' (devolução)', qtd: -q, unid: p.unid, valorBruto: -vd, valorLiquido: -vd, valorUnit: q ? vd / q : null,
    vencimento: orig ? orig.vencimento || '' : '', pago: orig ? !!orig.pago : true, movimentoId: movId, ...quem(), criadoEm: serverTimestamp() });
}
function lancarPendenteDigitado(p) {
  if (p.tipo === 'aplicacao') formAplicacao({ comp: { fotoId: p.fotoId }, itens: [], depois: () => apagarPendente(p.id) });
  else formMovimento(p.tipo === 'nota' ? 'entrada' : p.tipo, '', p);
}
function descartarPendente(p) {
  if (!confirm('Descartar esta foto sem lançar?')) return false;
  const b = writeBatch(db); b.delete(doc(db, 'pendentes', p.id)); if (p.fotoId) b.delete(doc(db, 'fotos', p.fotoId)); gravar(b, 'Foto descartada');
}
function apagarPendente(id) { const b = writeBatch(db); b.delete(doc(db, 'pendentes', id)); b.commit().catch(() => {}); }

// ---------------- Leitura automática de fotos (IA) ----------------
const ctxLeitura = () => ({ segmentos: SEGMENTOS, produtos: S.produtos.map((p) => ({ id: p.id, nome: p.nome, unid: p.unid, marca: p.marca || '', ativo: p.ativo || '' })), talhoes: S.talhoes.map((t) => ({ nome: t.nome, area: t.area })), ano: hoje().slice(0, 4) });

function leitorFoto(tipoIni = 'nota') {
  const estado = { foto: null, arquivo: null, tipo: tipoIni };
  const { form, fechar } = modal('🤖 Lançar por foto', `
    <div class="modo"><button type="button" data-tl="nota" class="${tipoIni === 'nota' ? 'ativo' : ''}">🧾 Nota fiscal</button><button type="button" data-tl="caderno" class="${tipoIni === 'caderno' ? 'ativo' : ''}">🚜 Caderno de aplicação</button>${podeLancar() ? `<button type="button" data-tl="produto" class="${tipoIni === 'produto' ? 'ativo' : ''}">📦 Produto novo</button>` : ''}</div>
    <p class="cinza-txt" id="dicaLeitor"></p>
    ${blocoFoto()}
    <button type="button" class="btn primario largo" data-ler>🤖 Ler a foto e conferir</button>
    <button type="button" class="btn largo" data-so-foto>📤 Só enviar a foto (lançar depois)</button>`, () => false);
  const dica = () => { form.querySelector('#dicaLeitor').innerHTML = estado.tipo === 'nota'
    ? 'Foto da <b>nota de entrada ou de devolução</b>, inteira e bem iluminada. O app identifica o tipo, os produtos, quantidades, lote e validade. Você confere antes de salvar.'
    : estado.tipo === 'produto' ? 'Foto do <b>rótulo, bula, galão ou da nota</b> do produto que ainda não está cadastrado. O app preenche nome, marca, princípio ativo, unidade e embalagem. Você confere antes de salvar.'
    : 'Foto da <b>ficha / caderno de aplicação</b>. O app lê data, talhão, área e as doses. Você confere cada aplicação antes de dar baixa no estoque.'; dicaSoFoto(); };
  const dicaSoFoto = () => { const b = form.querySelector('[data-so-foto]'); if (b) b.hidden = estado.tipo === 'produto'; };
  dica();
  form.querySelectorAll('[data-tl]').forEach((bt) => bt.onclick = () => { estado.tipo = bt.dataset.tl; form.querySelectorAll('[data-tl]').forEach((x) => x.classList.toggle('ativo', x === bt)); dica(); });
  ligarFoto(form, estado);
  form.querySelector('[data-ler]').onclick = async () => {
    if (!estado.arquivo) return toast('Tire ou escolha a foto', 'erro');
    if (!S.online) return toast('Sem internet para ler. Use "Só enviar a foto".', 'erro');
    const grande = await fotoParaLeitura(estado.arquivo).catch(() => estado.foto);
    fechar(); executarLeitura(estado.tipo, grande, estado.foto, {});
  };
  dicaSoFoto();
  form.querySelector('[data-so-foto]').onclick = () => {
    if (!estado.foto) return toast('Tire ou escolha a foto', 'erro');
    const b = writeBatch(db);
    const tipo = estado.tipo === 'caderno' ? 'aplicacao' : 'nota';
    const fotoId = salvarFoto(b, estado.fotoEnvio || estado.foto, { tipo });
    b.set(doc(collection(db, 'pendentes')), { tipo, fotoId, data: hoje(), nota: '', ...quem(), criadoEm: serverTimestamp() });
    gravar(b, 'Foto enviada – aguardando lançamento'); fechar();
  };
}

async function executarLeitura(tipo, fotoGrande, fotoPequena, extra) {
  const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = '<div class="sheet"><h3>🤖 Lendo a foto...</h3><p class="cinza-txt">Isso leva de 10 a 40 segundos. Não feche o aplicativo.</p><div class="carregando"></div></div>';
  document.body.appendChild(m);
  try {
    const r = await lerFoto(fbApp, fotoGrande, tipo, ctxLeitura());
    m.remove();
    if (tipo === 'caderno') revisarAplicacoes(r.aplicacoes || [], fotoPequena, extra);
    else if (tipo === 'produto') revisarProdutos(r.produtos || [], extra);
    else revisarNota(r, fotoPequena, extra);
  } catch (e) { console.error(e); m.remove(); avisoErroLeitura(e, tipo, extra); }
}

function avisoErroLeitura(e, tipo = 'nota', extra = {}) {
  const pend = extra?.pendenteId ? S.pend.find((x) => x.id === extra.pendenteId) : null;
  const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = `<div class="sheet"><div class="sheet-cab"><h3>⚠️ Não foi possível ler</h3><button class="x">✕</button></div>
    <p>${esc(mensagemErro(e))}</p><p class="cinza-txt">${pend ? 'A foto continua guardada na tela inicial.' : 'Você pode lançar digitado ou usar "Só enviar a foto".'} Se o erro continuar, tire um print desta tela e mande para a AgroSatur.</p>
    <details><summary class="cinza-txt">Detalhe técnico</summary><small style="word-break:break-all">${esc(String(e?.message || e).slice(0, 600))}</small></details>
    ${pend ? '<button class="btn largo" data-de-novo>🔁 Tentar ler de novo</button>' : ''}
    ${podeLancar() ? `<button class="btn largo" data-digitar>✍️ Lançar digitado agora</button>` : ''}
    <button class="btn primario largo" data-ok>OK</button></div>`;
  document.body.appendChild(m); m.querySelectorAll('.x, [data-ok]').forEach((b) => b.onclick = () => m.remove());
  const dn = m.querySelector('[data-de-novo]'); if (dn) dn.onclick = () => { m.remove(); lerPendente(pend); };
  const dg = m.querySelector('[data-digitar]');
  if (dg) dg.onclick = () => { m.remove(); if (pend) lancarPendenteDigitado(pend); else if (tipo === 'caderno') formAplicacao(); else if (tipo === 'produto') formProduto(); else formMovimento('entrada'); };
}
async function lerPendente(p) {
  if (navigator.onLine === false) return toast('Sem internet para ler a foto', 'erro');
  try {
    const d = await getDoc(doc(db, 'fotos', p.fotoId)); if (!d.exists()) return toast('Foto não encontrada', 'erro');
    const img = d.data().img;
    const tipoF = p.tipo === 'devolucao' ? 'devolucao' : p.tipo === 'entrada' ? 'entrada' : undefined;
    executarLeitura(p.tipo === 'aplicacao' ? 'caderno' : 'nota', img, img, { fotoId: p.fotoId, pendenteId: p.id, tipoForcado: tipoF });
  } catch (e) { avisoErroLeitura(e, p.tipo === 'aplicacao' ? 'caderno' : 'nota', { pendenteId: p.id }); }
}

function revisarNota(r, foto, extra) {
  const itens = Array.isArray(r.itens) ? r.itens : [];
  if (!itens.length && extra.pendenteId) return avisoErroLeitura(new Error('Não encontrei produtos na foto.'), 'nota', extra);
  if (!itens.length) { toast('Não encontrei produtos na foto. Tente outra foto ou lance digitado.', 'erro'); return; }
  const fin = podeVerValores();
  const tipoIni = extra.tipoForcado || (r.tipoDocumento === 'devolucao' ? 'devolucao' : 'entrada');
  const linha = (it, i) => `<div class="item-lido">
      <div class="item-lido-cab"><label class="chk"><input type="checkbox" name="ok${i}" checked> Lançar</label><small>Na nota: <b>${esc(it.descricao || '?')}</b>${it.quantidade ? ` · ${fmt(Number(it.quantidade), 2)} ${esc(it.unidadeNota || '')}` : ''}</small></div>
      <select name="p${i}">${optProdutos(prodPorId(it.produtoId) ? it.produtoId : '')}</select>
      ${prodPorId(it.produtoId) ? '' : `<small class="alerta-txt">Produto não identificado no cadastro – escolha acima${podeLancar() ? ', cadastre (só na entrada)' : ''} ou desmarque.</small>${podeLancar() ? `<button type="button" class="btn mini-btn so-entrada" data-cad-item="${i}">➕ Cadastrar este produto</button>` : ''}`}
      <div class="dupla"><label>Quantidade (unid. do estoque)<input name="q${i}" inputmode="decimal" value="${numBR(it.quantidade)}"></label>${fin ? `<label>Valor do item (R$)<input name="v${i}" inputmode="decimal" value="${numBR(it.valorTotal)}"></label>` : ''}</div>
      <div class="dupla so-entrada"><label>Lote<input name="l${i}" value="${esc(it.lote || '')}"></label><label>Validade<input type="date" name="val${i}" value="${dataOk(it.validade)}"></label></div></div>`;
  const { form, fechar } = modal('🤖 Conferir nota lida', `
    <p class="aviso-ia">Confira cada campo com a nota antes de salvar.</p>
    ${foto ? '<button type="button" class="btn mini-btn" data-ver-foto-lida>📷 Ver a foto</button>' : ''}
    <label>Tipo de nota<select name="tipo"><option value="entrada" ${tipoIni === 'entrada' ? 'selected' : ''}>Entrada (compra)</option><option value="devolucao" ${tipoIni === 'devolucao' ? 'selected' : ''}>Devolução ao fornecedor</option></select></label>
    <div class="dupla"><label>Nº da nota<input name="nf" value="${esc(r.nf || '')}"></label><label>Data<input type="date" name="data" value="${dataOk(r.dataEmissao) || hoje()}" required></label></div>
    <label>Fornecedor<input name="fornecedor" value="${esc(r.fornecedor || '')}"></label>
    <label class="so-devol">NF original da compra<input name="nforig" value="${esc(r.nfReferenciada || '')}"></label>
    ${fin ? `<label class="so-entrada">Vencimento da fatura<input type="date" name="vencfat" value="${dataOk(r.vencimento)}"></label>` : ''}
    <h4>Produtos (${itens.length})</h4>
    ${itens.map(linha).join('')}
    <button class="btn primario largo">Salvar e atualizar o estoque</button>`, (f) => {
    const tipo = f.get('tipo'); const data = f.get('data'); const nf = f.get('nf') || ''; const forn = f.get('fornecedor') || '';
    const sel = [];
    for (let i = 0; i < itens.length; i++) {
      if (!f.get('ok' + i)) continue;
      const p = prodPorId(f.get('p' + i)); const q = num(f.get('q' + i));
      if (!p) { toast(`Item ${i + 1}: escolha o produto ou desmarque "Lançar"`, 'erro'); return false; }
      if (!(q > 0)) { toast(`Item ${i + 1}: quantidade inválida`, 'erro'); return false; }
      sel.push({ p, q, v: num(f.get('v' + i)), lote: f.get('l' + i) || '', val: f.get('val' + i) || '' });
    }
    if (!sel.length) { toast('Nenhum produto marcado para lançar', 'erro'); return false; }
    if (tipo === 'entrada') { const sem = sel.filter((x) => !x.lote || !x.val); if (sem.length && !confirm('Sem lote e/ou validade: ' + sem.map((x) => x.p.nome).join(', ') + '.\nNão apareceu na nota? Confira no rótulo do galão.\n\nCANCELAR para preencher, OK para salvar sem eles.')) return false; }
    if (tipo === 'devolucao') { const falta = sel.filter((x) => x.q > (x.p.qtd || 0)); if (falta.length && !confirm('Saldo menor que a devolução para: ' + falta.map((x) => x.p.nome).join(', ') + '. Lançar mesmo assim?')) return false; }
    const b = writeBatch(db);
    const fotoId = extra.fotoId || (foto ? salvarFoto(b, foto, { tipo, nf }) : '');
    sel.forEach((it) => {
      const mref = doc(collection(db, 'movimentos'));
      b.set(mref, { tipo, produtoId: it.p.id, produtoNome: it.p.nome, unid: it.p.unid, qtd: it.q, data, fotoId, nf, fornecedor: forn, talhao: '', obs: 'Lido da foto e conferido',
        ...(tipo === 'devolucao' ? { nfOrigem: f.get('nforig') || '', destino: 'fornecedor' } : {}), ...quem(), criadoEm: serverTimestamp() });
      b.update(doc(db, 'produtos', it.p.id), { qtd: increment(tipo === 'entrada' ? it.q : -it.q), atualizadoEm: serverTimestamp() });
      if (tipo === 'entrada' && (it.lote || it.val)) b.set(doc(collection(db, 'lotes')), { produtoId: it.p.id, produto: it.p.nome, lote: it.lote, validade: it.val, qtd: it.q, unid: it.p.unid, obs: nf ? 'NF ' + nf : '', ...quem(), criadoEm: serverTimestamp() });
      if (fin && it.v > 0) {
        if (tipo === 'entrada') b.set(doc(collection(db, 'notas')), { data, nf, fornecedor: forn, produtoId: it.p.id, produtoNome: it.p.nome, qtd: it.q, unid: it.p.unid, valorBruto: it.v, valorLiquido: it.v, valorUnit: it.v / it.q, vencimento: f.get('vencfat') || '', pago: false, movimentoId: mref.id, ...quem(), criadoEm: serverTimestamp() });
        else notaDevolucao(b, { p: it.p, q: it.q, vd: it.v, nfDev: nf, nfOrig: f.get('nforig') || '', fornecedor: forn, data, movId: mref.id, destino: 'fornecedor' });
      }
    });
    if (extra.pendenteId) b.delete(doc(db, 'pendentes', extra.pendenteId));
    gravar(b, `${tipo === 'devolucao' ? 'Devolução' : 'Entrada'} lançada – ${sel.length} produto(s)`);
  });
  const mostra = () => { const dev = form.tipo.value === 'devolucao'; form.querySelectorAll('.so-entrada').forEach((x) => x.hidden = dev); form.querySelectorAll('.so-devol').forEach((x) => x.hidden = !dev); };
  form.tipo.onchange = mostra; mostra();
  form.querySelectorAll('[data-cad-item]').forEach((bt) => bt.onclick = () => {
    const i = Number(bt.dataset.cadItem); const it = itens[i];
    const un = /kg|sc|saco|g\b/i.test(it.unidadeNota || '') ? 'kg' : /dose/i.test(it.unidadeNota || '') ? 'doses' : 'L';
    formProduto(null, { nome: it.descricao || '', unid: un, semQtd: true, depois: (id) => { const sel = form['p' + i]; sel.innerHTML = optProdutos(id); sel.value = id; bt.remove(); } });
  });
  const vf = form.querySelector('[data-ver-foto-lida]');
  if (vf) vf.onclick = () => { const m = document.createElement('div'); m.className = 'modal visor'; m.innerHTML = `<div class="sheet"><div class="sheet-cab"><h3>Foto</h3><button class="x">✕</button></div><img src="${foto}" class="foto-grande"></div>`; document.body.appendChild(m); m.querySelector('.x').onclick = () => m.remove(); };
  void fechar;
}

function revisarAplicacoes(lista, foto, extra) {
  if (!lista.length && extra.pendenteId) return avisoErroLeitura(new Error('Não encontrei aplicações na foto.'), 'caderno', extra);
  if (!lista.length) { toast('Não encontrei aplicações na foto. Tente outra foto ou lance digitado.', 'erro'); return; }
  const comp = { fotoId: extra.fotoId || '', foto: extra.fotoId ? null : foto };
  const acha = (nome) => { const t = S.talhoes.find((x) => x.nome.toLowerCase() === String(nome || '').toLowerCase().trim()); return t ? t.nome : (nome || ''); };
  if (extra.operacao) {
    // leitura do caderno ligada a um início/fim no talhão: usa talhão, área e horários da operação e os produtos lidos
    const o = extra.operacao;
    const a = lista.find((x) => acha(x.talhao) === o.talhao) || lista[0];
    const obs = [`Início ${dataHoraBR(o.inicio)}`, o.fim ? `fim ${dataHoraBR(o.fim)} (${duracaoTxt(o.inicio, o.fim)})` : '', o.justificativa ? 'motivo: ' + o.justificativa : '', a.obs, o.obsInicio].filter(Boolean).join(' · ');
    formAplicacao({ lido: true, comp, titulo: 'Produtos aplicados – ' + o.talhao + ' (lido do caderno)', operacaoId: o.id, data: o.inicio.slice(0, 10), talhao: o.talhao, area: Number(o.area) || Number(a.area) || 0,
      vazao: Number(a.vazao) || 0, maquina: o.maquina, operador: o.operador || a.operador || '', obs,
      itens: (a.itens || []).map((x) => ({ produtoId: x.produtoId, dose: Number(x.dose) || 0, descricao: x.descricao })) });
    return;
  }
  // mesma data, mesmos produtos e doses em vários talhões = uma tela só, com todos os talhões marcados
  const grupos = [];
  lista.forEach((a) => {
    const itens = (a.itens || []).map((x) => ({ produtoId: x.produtoId, dose: Number(x.dose) || 0, descricao: x.descricao }));
    const chave = JSON.stringify([a.data || '', Number(a.vazao) || 0, a.operador || '', itens.map((x) => [x.produtoId || x.descricao || '', x.dose]).sort()]);
    const nome = acha(a.talhao); const area = Number(a.area) || 0;
    const g = grupos.find((x) => x.chave === chave && nome && x.talhoes.every((t) => t.nome && t.nome !== nome));
    if (g) { g.talhoes.push({ nome, area }); if (a.obs && !g.obs.includes(a.obs)) g.obs.push(a.obs); }
    else grupos.push({ chave, itens, data: a.data, vazao: Number(a.vazao) || 0, operador: a.operador || '', obs: a.obs ? [a.obs] : [], talhoes: [{ nome, area }] });
  });
  const abrir = (i) => {
    if (i >= grupos.length) { if (extra.pendenteId) apagarPendente(extra.pendenteId); return; }
    const g = grupos[i];
    formAplicacao({ lido: true, comp, titulo: grupos.length > 1 ? `Aplicação ${i + 1} de ${grupos.length} (lida da foto)` : 'Aplicação lida da foto',
      data: g.data, talhoes: g.talhoes.filter((t) => t.nome), vazao: g.vazao, operador: g.operador, obs: g.obs.join(' · '), itens: g.itens, depois: () => abrir(i + 1) });
  };
  abrir(0);
}

// ---------------- Início e fim da aplicação no talhão (foto com hora) ----------------
// A aplicação no talhão conta como lançada se os produtos foram lançados por ela
// ou direto em Aplicações (mesmo talhão, com data entre o início e o dia seguinte ao fim).
function opLancada(o) {
  if (o.aplicacaoId) return true;
  const ini = (o.inicio || '').slice(0, 10), fim = (o.fim || o.inicio || '').slice(0, 10);
  if (!ini) return false;
  const ate = somaDiasISO(fim, 1);
  return S.aplic.some((a) => a.talhao === o.talhao && a.data >= ini && a.data <= ate);
}
const somaDiasISO = (iso, dias) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + dias); const z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; };

function cardOperacoes() {
  const and = S.oper.filter((o) => !o.fim);
  const semLanc = podeLancar() ? S.oper.filter((o) => o.fim && !opLancada(o) && diasPara(o.fim.slice(0, 10)) >= -7) : [];
  if (!and.length && !semLanc.length) return '';
  return `<div class="card destaque"><h3>⏱️ Aplicações no talhão</h3>
    ${and.map((o) => `<div class="linha"><span>▶️ ${esc(o.talhao)} · ${fmt(o.area, 1)} ha<small>Iniciada ${dataHoraBR(o.inicio)} · ${esc(o.operador || o.usuarioNome || '')}</small></span>${podeLancar() ? `<button class="mini" data-finalizar-op="${o.id}">⏹ finalizar</button>` : ''}</div>`).join('')}
    ${semLanc.map((o) => `<div class="linha"><span>✅ ${esc(o.talhao)} · ${duracaoTxt(o.inicio, o.fim)}<small>Finalizada ${dataHoraBR(o.fim)} – falta lançar os produtos</small></span><button class="mini" data-lancar-op="${o.id}">lançar produtos</button></div>`).join('')}
  </div>`;
}
function listaOperacoes() {
  const os = S.oper.slice(0, 20);
  if (!os.length) return '';
  return `<div class="card"><h3>⏱️ Início e fim das aplicações</h3>
    ${os.map((o) => `<div class="linha"><span>${o.fim ? (o.alerta ? '⚠️' : '✅') : '▶️'} ${esc(o.talhao)} · ${fmt(o.area, 1)} ha
      <small>Início ${dataHoraBR(o.inicio)}${o.fim ? ` · Fim ${dataHoraBR(o.fim)} · <b>${duracaoTxt(o.inicio, o.fim)}</b>` : ' · em andamento'} · ${esc(o.operador || o.usuarioNome || '')}</small>
      ${o.justificativa ? `<small>Motivo da demora: ${esc(o.justificativa)}</small>` : ''}${o.obsFim ? `<small>Obs.: ${esc(o.obsFim)}</small>` : ''}</span>
      <span class="acoes">${o.fotoInicioId ? `<button class="mini" data-op-foto="${o.fotoInicioId}">📷 início</button>` : ''}${o.fotoFimId ? `<button class="mini" data-op-foto="${o.fotoFimId}">📷 fim</button>` : ''}
      ${!o.fim && podeLancar() ? `<button class="mini" data-finalizar-op="${o.id}">⏹ finalizar</button>` : ''}${o.fim && !opLancada(o) && podeLancar() ? `<button class="mini" data-lancar-op="${o.id}">lançar produtos</button>` : ''}
      ${isAdmin() ? `<button class="x" data-excluir-op="${o.id}">✕</button>` : ''}</span></div>`).join('')}
  </div>`;
}
function blocoFotoCaderno() {
  return `<div class="foto-box cad-box"><b>📖 Página do caderno de aplicação (opcional)</b><div class="foto-btns">
      <label class="btn">📷 Foto do caderno<input type="file" accept="image/*" capture="environment" data-foto-cad hidden></label>
      <label class="btn">🖼️ Galeria<input type="file" accept="image/*" data-foto-cad hidden></label></div>
    <img class="foto-prev-cad foto-prev" hidden alt=""></div>`;
}
function ligarFotoCaderno(form, estado) {
  form.querySelectorAll('[data-foto-cad]').forEach((inp) => inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    const mostrar = async (arq) => {
      estado.arqCad = arq; estado.fotoCad = await comprimirFoto(arq);
      const im = form.querySelector('.foto-prev-cad'); im.src = estado.fotoCad; im.hidden = false;
      botaoRecorte(im, async () => { const c = await recortarFoto(estado.arqCad); if (c && c !== estado.arqCad) mostrar(c); });
    };
    try { await mostrar(f); } catch { toast('Não foi possível ler a foto', 'erro'); }
  });
}
function blocoFotoCamera() {
  return `<div class="foto-box"><div class="foto-btns"><label class="btn primario">📷 Tirar foto agora<input type="file" accept="image/*" capture="environment" data-foto hidden></label></div>
    <img class="foto-prev" hidden alt=""><p class="hora-foto" hidden></p></div>`;
}
function ligarFotoHora(form, estado, aoTirar) {
  form.querySelectorAll('[data-foto]').forEach((inp) => inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    estado.hora = agoraLocal();
    try { estado.foto = await comprimirFoto(f); const im = form.querySelector('.foto-prev'); im.src = estado.foto; im.hidden = false;
      const h = form.querySelector('.hora-foto'); h.hidden = false; h.innerHTML = `🕒 Hora registrada: <b>${dataHoraBR(estado.hora)}</b>`; aoTirar?.(); }
    catch { toast('Não foi possível ler a foto', 'erro'); }
  });
}
function iniciarOperacao() {
  const estado = { foto: null, hora: '' };
  const { form } = modal('▶️ Iniciar aplicação no talhão', `
    <p class="cinza-txt">Tire a foto ao <b>entrar no talhão</b>. A hora é gravada sozinha.</p>
    <label>Talhão<select name="talhao" required><option value="">Selecione... (total ${fmt(S.talhoes.reduce((s, t) => s + (Number(t.area) || 0), 0), 1)} ha)</option>${S.talhoes.map((t) => `<option value="${esc(t.nome)}" data-area="${t.area}">${esc(t.nome)} (${fmt(t.area, 1)} ha)</option>`).join('')}</select></label>
    <div class="dupla"><label>Área (ha)<input name="area" inputmode="decimal" required></label><label>Máquina<select name="maquina"><option value="">–</option>${S.maquinas.map((m) => `<option>${esc(m.nome)}</option>`).join('')}</select></label></div>
    <label>Operador<input name="operador" value="${esc(S.nomeUsuario || '')}"></label>
    <label>Observação (opcional)<input name="obs" placeholder="Ex.: fungicida, vento fraco"></label>
    ${blocoFotoCamera()}
    ${blocoFotoCaderno()}
    <button class="btn primario largo">Registrar início</button>`, (f) => {
    if (!f.get('talhao')) { toast('Escolha o talhão', 'erro'); return false; }
    if (!estado.foto) { toast('Tire a foto de início', 'erro'); return false; }
    const area = num(f.get('area'));
    if (S.oper.some((o) => !o.fim && o.talhao === f.get('talhao')) && !confirm('Já existe uma aplicação em andamento neste talhão. Iniciar outra mesmo assim?')) return false;
    const b = writeBatch(db);
    const fotoInicioId = salvarFoto(b, estado.foto, { tipo: 'operacao-inicio', talhao: f.get('talhao') });
    const fotoCadernoId = estado.fotoCad ? salvarFoto(b, estado.fotoCad, { tipo: 'caderno', talhao: f.get('talhao') }) : '';
    b.set(doc(collection(db, 'operacoes')), { fotoCadernoId, talhao: f.get('talhao'), area: area > 0 ? area : 0, maquina: f.get('maquina') || '', operador: f.get('operador') || '', obsInicio: f.get('obs') || '',
      inicio: estado.hora, inicioServidor: serverTimestamp(), fotoInicioId, fim: '', ...quem(), criadoEm: serverTimestamp() });
    gravar(b, `Início registrado às ${estado.hora.slice(11, 16)}`);
  });
  form.talhao.onchange = () => { const o = form.talhao.selectedOptions[0]; if (o?.dataset.area) form.area.value = numBR(o.dataset.area); };
  ligarFotoHora(form, estado);
  ligarFotoCaderno(form, estado);
}
function finalizarOperacao(id) {
  const o = S.oper.find((x) => x.id === id); if (!o) return;
  const estado = { foto: null, hora: '' };
  const esperado = Math.max(1.5, (Number(o.area) || 0) / HA_POR_HORA * 2);
  const { form } = modal('⏹ Finalizar aplicação', `
    <p><b>${esc(o.talhao)}</b> · ${fmt(o.area, 1)} ha<br><small class="cinza-txt">Iniciada em ${dataHoraBR(o.inicio)}</small></p>
    <p class="cinza-txt">Tire a foto ao <b>terminar o talhão</b>. A hora é gravada sozinha.</p>
    ${blocoFotoCamera()}
    <div class="alerta-demora" hidden><p class="aviso-ia">⚠️ <b>A aplicação demorou mais que o normal</b> para esta área (<span id="durTxt"></span>). Explique o motivo:</p>
      <label>Por que demorou?<textarea name="justificativa" rows="2" placeholder="Ex.: choveu durante a aplicação e terminei no dia seguinte"></textarea></label></div>
    <label>Observação (opcional)<input name="obs"></label>
    ${blocoFotoCaderno()}
    <button class="btn primario largo">Registrar fim</button>`, (f) => {
    if (!estado.foto) { toast('Tire a foto de fim', 'erro'); return false; }
    const h = horasEntre(o.inicio, estado.hora);
    const alerta = h > esperado || estado.hora.slice(0, 10) !== o.inicio.slice(0, 10);
    const just = (f.get('justificativa') || '').trim();
    if (alerta && just.length < 5) { toast('Explique o motivo da demora', 'erro'); return false; }
    const b = writeBatch(db);
    const fotoFimId = salvarFoto(b, estado.foto, { tipo: 'operacao-fim', talhao: o.talhao });
    const fotoCadFim = estado.fotoCad ? salvarFoto(b, estado.fotoCad, { tipo: 'caderno', talhao: o.talhao }) : '';
    b.update(doc(db, 'operacoes', id), { ...(fotoCadFim ? { fotoCadernoId: fotoCadFim } : {}), fim: estado.hora, fimServidor: serverTimestamp(), fotoFimId, horas: Math.round(h * 100) / 100, alerta, justificativa: just, obsFim: f.get('obs') || '', finalizadoPor: S.nomeUsuario || '' });
    gravar(b, `Fim registrado – ${duracaoTxt(o.inicio, estado.hora)}`);
    const novo = { fim: estado.hora, justificativa: just };
    if (podeLancar()) setTimeout(async () => {
      if (estado.arqCad && S.online) {
        if (!confirm('Ler a página do caderno e lançar os produtos aplicados neste talhão?')) return;
        const grande = await fotoParaLeitura(estado.arqCad).catch(() => estado.fotoCad);
        executarLeitura('caderno', grande, estado.fotoCad, { fotoId: fotoCadFim, operacao: { ...o, ...novo, id } });
      } else if (o.fotoCadernoId && S.online) {
        if (!confirm('Ler a foto do caderno tirada no início e lançar os produtos aplicados?')) return;
        lerCadernoOperacao({ ...o, ...novo, id });
      } else if (confirm('Lançar agora os produtos aplicados neste talhão (baixa no estoque)?')) lancarDaOperacao(id, novo);
    }, 500);
  });
  ligarFotoCaderno(form, estado);
  ligarFotoHora(form, estado, () => {
    const h = horasEntre(o.inicio, estado.hora);
    const alerta = h > esperado || estado.hora.slice(0, 10) !== o.inicio.slice(0, 10);
    form.querySelector('.alerta-demora').hidden = !alerta;
    form.querySelector('#durTxt').textContent = duracaoTxt(o.inicio, estado.hora) + (estado.hora.slice(0, 10) !== o.inicio.slice(0, 10) ? ', terminou em outro dia' : '');
  });
}
async function lerCadernoOperacao(o) {
  try { const d = await getDoc(doc(db, 'fotos', o.fotoCadernoId)); if (!d.exists()) return lancarDaOperacao(o.id);
    const img = d.data().img; executarLeitura('caderno', img, img, { fotoId: o.fotoCadernoId, operacao: o }); }
  catch (e) { avisoErroLeitura(e, 'caderno'); }
}
function lancarDaOperacao(id, novo = {}) {
  const o0 = S.oper.find((x) => x.id === id); if (!o0) return;
  const o = { ...o0, ...novo };
  const rec = REC.doTalhao(o.talhao)[0];
  if (rec && confirm(`Há recomendação para o ${o.talhao} (${rec.titulo || dataBR(rec.data)}). Usar os produtos dela?`))
    return REC.concluir(rec.id, { id, data: o.inicio.slice(0, 10), maquina: o.maquina, obs: [`Início ${dataHoraBR(o.inicio)}`, o.fim ? `fim ${dataHoraBR(o.fim)} (${duracaoTxt(o.inicio, o.fim)})` : '', o.justificativa ? 'motivo: ' + o.justificativa : '', o.obsInicio].filter(Boolean).join(' · ') });
  if (o.fotoCadernoId && S.online && !novo.manual && confirm('Há foto do caderno nesta aplicação. Ler a foto para preencher os produtos?\n(CANCELAR = digitar)')) return lerCadernoOperacao({ ...o, id });
  const obs = [`Início ${dataHoraBR(o.inicio)}`, o.fim ? `fim ${dataHoraBR(o.fim)} (${duracaoTxt(o.inicio, o.fim)})` : '', o.justificativa ? 'motivo: ' + o.justificativa : '', o.obsInicio].filter(Boolean).join(' · ');
  formAplicacao({ titulo: 'Produtos aplicados – ' + o.talhao, operacaoId: id, data: o.inicio.slice(0, 10), talhao: o.talhao, area: Number(o.area) || 0, maquina: o.maquina, operador: o.operador, obs, itens: [], comp: o.fotoCadernoId ? { fotoId: o.fotoCadernoId } : undefined });
}
function excluirOperacao(id) {
  const o = S.oper.find((x) => x.id === id); if (!o || !isAdmin() || !confirm(`Excluir o registro de início/fim do ${o.talhao}? (o estoque não muda)`)) return;
  const b = writeBatch(db); b.delete(doc(db, 'operacoes', id));
  [o.fotoInicioId, o.fotoFimId].filter(Boolean).forEach((f) => b.delete(doc(db, 'fotos', f)));
  gravar(b, 'Registro excluído');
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
    ${podeVerValores() ? `<div class="bloco-valor"><b>💰 Valor do diesel (só você e quem tem permissão vê)</b>
      <div class="dupla"><label>Preço por litro (R$/L)<input name="precoL" inputmode="decimal" placeholder="ex. 6,29"></label><label>Valor total da nota (R$)<input name="totalD" inputmode="decimal"></label></div>
      <label>Vencimento da fatura<input type="date" name="vencD"></label>
      ${precoDieselTxt()}</div>` : ''}
    <label>Observação<input name="obs"></label>
    <button class="btn primario largo">Salvar entrada</button>`;
  modal(tipo === 'abastecimento' ? 'Abastecer máquina' : 'Entrada de diesel no tanque', corpo, (f) => {
    const l = num(f.get('litros')); if (!(l > 0)) { toast('Informe os litros', 'erro'); return false; }
    const b = writeBatch(db);
    const cref = doc(collection(db, 'combustivel'));
    if (tipo === 'entrada' && podeVerValores()) {
      let pl = num(f.get('precoL')); let tot = num(f.get('totalD'));
      if (!(tot > 0) && pl > 0) tot = Math.round(pl * l * 100) / 100;
      if (!(pl > 0) && tot > 0) pl = tot / l;
      if (tot > 0) b.set(doc(collection(db, 'notas')), { tipo: 'diesel', data: f.get('data'), nf: f.get('nf') || '', fornecedor: f.get('fornecedor') || '', produtoId: 'diesel', produtoNome: 'Diesel', qtd: l, unid: 'L',
        valorBruto: tot, valorLiquido: tot, valorUnit: pl, vencimento: f.get('vencD') || '', pago: false, combustivelId: cref.id, ...quem(), criadoEm: serverTimestamp() });
    }
    b.set(cref, { tipo, data: f.get('data'), litros: l, maquina: f.get('maquina') || '', horimetro: num(f.get('horimetro')) || null, operador: f.get('operador') || '', atividade: f.get('atividade') || '', nf: f.get('nf') || '', fornecedor: f.get('fornecedor') || '', obs: f.get('obs') || '', ...quem(), criadoEm: serverTimestamp() });
    b.set(doc(db, 'config', 'tanque'), { saldo: increment(tipo === 'entrada' ? l : -l) }, { merge: true });
    gravar(b, tipo === 'entrada' ? 'Entrada de diesel salva' : 'Abastecimento salvo');
  });
}

function precosDiesel() { return S.notas.filter((n) => n.tipo === 'diesel' && n.qtd > 0 && n.valorLiquido > 0).sort((a, b) => (a.data || '').localeCompare(b.data || '')); }
function precoDieselTxt() {
  const ps = precosDiesel(); if (!ps.length) return '';
  const u = ps[ps.length - 1]; const med = ps.reduce((a, n) => a + n.valorLiquido, 0) / ps.reduce((a, n) => a + n.qtd, 0);
  return `<small class="cinza-txt">Última compra: ${reais(u.valorLiquido / u.qtd)}/L em ${dataBR(u.data)} · média: ${reais(med)}/L</small>`;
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

function formProduto(p = null, pre = null) {
  const v = p || pre || {};
  const { form, fechar } = modal(p ? 'Editar produto' : pre?.titulo || 'Cadastrar produto', `
    ${!p && !pre?.lido ? `<div class="modo cad-modo"><button type="button" class="ativo" data-cad-digitar>⌨️ Digitar</button><label class="btn" style="margin:0">📷 Pela foto da bula / rótulo<input type="file" accept="image/*" data-cad-arq hidden></label></div>
      <p class="cinza-txt cad-dica">Tire a foto da <b>bula, do rótulo do galão ou da nota</b>: o app preenche nome, marca, segmento, unidade, embalagem, princípio ativo e dose. Você confere antes de salvar.</p>
      <label>🔎 Buscar no catálogo AgroSatur (${CATALOGO.length} produtos)<input data-busca-cat type="search" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="Digite parte do nome ou do ativo, ex.: Fox, glifosato..."></label>
      <div class="cat-sug" data-cat-sug></div>` : ''}
    ${pre?.lido ? '<p class="aviso-ia">🤖 Dados lidos da foto. <b>Confira antes de salvar.</b></p>' : ''}
    <label>Nome comercial<input name="nome" value="${esc(v.nome || '')}" required></label>
    <div class="dupla"><label>Segmento<select name="segmento">${SEGMENTOS.map((s) => `<option ${v.segmento === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
    <label>Unidade<select name="unid">${['L', 'kg', 'doses'].map((u) => `<option ${v.unid === u ? 'selected' : ''}>${u}</option>`).join('')}</select></label></div>
    ${p || pre?.semQtd ? '' : '<label>Quantidade inicial em estoque<input name="qtd" inputmode="decimal" value="0"></label>'}
    <div class="dupla"><label>Embalagem<select name="embSel" data-emb-sel></select><input name="emb" inputmode="decimal" placeholder="Outro tamanho" value="${numBR(v.emb)}" data-emb-outro style="margin-top:6px"></label><label>Marca<input name="marca" value="${esc(v.marca || '')}"></label></div>
    <label>Princípio ativo / garantias<input name="ativo" value="${esc(v.ativo || '')}"></label>
    <label>Dose<input name="dose" value="${esc(v.dose || '')}"></label>
    <label>Observações<input name="obs" value="${esc(v.obs || '')}"></label>
    <button class="btn primario largo">Salvar</button>`, (f) => {
    if (!p && S.produtos.some((x) => x.nome.toLowerCase() === f.get('nome').trim().toLowerCase()) && !confirm('Já existe um produto com esse nome. Cadastrar mesmo assim?')) return false;
    const dados = { nome: f.get('nome').trim(), segmento: f.get('segmento'), unid: f.get('unid'), emb: num(f.get('emb')) || null, marca: f.get('marca'), ativo: f.get('ativo'), dose: f.get('dose'), obs: f.get('obs'), atualizadoEm: serverTimestamp() };
    const b = writeBatch(db);
    if (p) b.update(doc(db, 'produtos', p.id), dados);
    else {
      let id = slug(dados.nome); if (S.produtos.some((x) => x.id === id)) id += '-' + Date.now().toString(36);
      const q = num(f.get('qtd')) || 0;
      b.set(doc(db, 'produtos', id), { ...dados, qtd: q });
      if (q) b.set(doc(collection(db, 'movimentos')), { tipo: 'entrada', produtoId: id, produtoNome: dados.nome, unid: dados.unid, qtd: q, data: hoje(), obs: 'Saldo inicial no cadastro', ...quem(), criadoEm: serverTimestamp() });
      if (pre?.depois) { const novoId = id; setTimeout(() => pre.depois(novoId), 400); }
    }
    gravar(b, 'Produto salvo');
  });
  // Embalagem: litros = lista (1, 5, 10, 15, 20, 25 L) + outro; kg/doses = digitar o tamanho de cada embalagem
  function atualizaEmb() {
    const sel = form.querySelector('[data-emb-sel]'), outro = form.querySelector('[data-emb-outro]');
    if (!sel || !outro) return;
    const u = form.unid.value, tamanhos = u === 'L' ? [1, 5, 10, 15, 20, 25] : [];
    outro.placeholder = u === 'kg' ? 'Digite os kg de cada embalagem (ex.: 0,24 ou 50)' : u === 'L' ? 'Outro tamanho (L)' : 'Tamanho da embalagem';
    const atual = num(outro.value);
    const naLista = tamanhos.includes(atual);
    sel.innerHTML = '<option value="">Selecione...</option>' + tamanhos.map((t) => `<option value="${t}" ${naLista && atual === t ? 'selected' : ''}>${t} ${u}${u === 'L' && t > 1 ? ' (galão)' : ''}</option>`).join('') + `<option value="outro" ${!naLista && atual ? 'selected' : ''}>Outro tamanho</option>`;
    if (!tamanhos.length) sel.value = 'outro';
    sel.style.display = tamanhos.length ? '' : 'none';
    outro.style.display = sel.value === 'outro' ? '' : 'none';
  }
  form.querySelector('[data-emb-sel]')?.addEventListener('change', (e) => {
    const outro = form.querySelector('[data-emb-outro]');
    if (e.target.value === 'outro') { outro.style.display = ''; outro.focus(); }
    else { outro.value = e.target.value ? numBR(e.target.value) : ''; outro.style.display = 'none'; }
  });
  form.unid?.addEventListener('change', atualizaEmb);
  atualizaEmb();
  const bc = form.querySelector('[data-busca-cat]');
  const sug = form.querySelector('[data-cat-sug]');
  const normal = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  let achados = [];
  if (bc && sug) {
    bc.oninput = () => {
      const termos = normal(bc.value).split(/\s+/).filter(Boolean);
      if (!termos.length || normal(bc.value).trim().length < 2) { sug.innerHTML = ''; achados = []; return; }
      const pontua = (c) => { const n = normal(c.nome), tudo = n + ' ' + normal(c.ativo) + ' ' + normal(c.marca);
        if (!termos.every((t) => tudo.includes(t))) return -1;
        return (n.startsWith(termos[0]) ? 0 : n.includes(termos[0]) ? 1 : 2); };
      achados = CATALOGO.map((c) => [pontua(c), c]).filter((x) => x[0] >= 0).sort((a, b) => a[0] - b[0] || a[1].nome.localeCompare(b[1].nome, 'pt-BR')).slice(0, 25).map((x) => x[1]);
      sug.innerHTML = achados.length
        ? achados.map((c, i) => `<button type="button" class="cat-item" data-cat-i="${i}"><b>${esc(c.nome)}</b><small>${esc([c.marca, c.ativo].filter(Boolean).join(' · '))}</small></button>`).join('')
        : '<p class="cinza-txt cat-vazio">Nenhum produto encontrado. Preencha à mão abaixo.</p>';
    };
    sug.onclick = (e) => { const b = e.target.closest('[data-cat-i]'); if (!b) return; const c = achados[Number(b.dataset.catI)]; if (!c) return;
      bc.value = c.nome; sug.innerHTML = ''; achados = []; usarCatalogo(c); };
  }
  function usarCatalogo(c) {
    if (!c) return;
    const ja = S.produtos.find((x) => x.nome.toLowerCase() === c.nome.toLowerCase());
    if (ja) toast(`"${ja.nome}" já está cadastrado nesta fazenda`, 'erro');
    const set = (n, v) => { if (v !== undefined && v !== null && v !== '' && form[n]) form[n].value = v; };
    set('nome', c.nome); set('marca', c.marca); set('ativo', c.ativo); set('dose', c.dose);
    if (SEGMENTOS.includes(c.segmento)) form.segmento.value = c.segmento;
    if (['L', 'kg', 'doses'].includes(c.unid)) form.unid.value = c.unid;
    if (Number(c.emb) > 0) form.emb.value = numBR(c.emb);
    atualizaEmb();
    toast('Dados do catálogo preenchidos – confira a embalagem');
  }
  const arq = form.querySelector('[data-cad-arq]');
  if (arq) arq.onchange = async () => {
    let f = arq.files[0]; if (!f) return;
    if (!S.online) return toast('Sem internet para ler a foto. Preencha à mão.', 'erro');
    f = await recortarFoto(f, { titulo: '✂️ Recortar a bula / rótulo', dica: 'Deixe só o nome do produto, a composição e a dose. Ou use a foto inteira.' });
    if (!f) { arq.value = ''; return; }
    const espera = document.createElement('div'); espera.className = 'modal';
    espera.innerHTML = '<div class="sheet"><h3>🤖 Lendo a foto...</h3><p class="cinza-txt">Leva de 10 a 40 segundos.</p><div class="carregando"></div></div>';
    document.body.appendChild(espera);
    try {
      const grande = await fotoParaLeitura(f);
      const r = await lerFoto(fbApp, grande, 'produto', ctxLeitura());
      espera.remove();
      const x = (r.produtos || [])[0];
      if (!x) return toast('Não identifiquei o produto na foto. Preencha à mão.', 'erro');
      const ja = prodPorId(x.jaCadastradoId);
      if (ja && !confirm(`Parece que "${ja.nome}" já está cadastrado. Cadastrar mesmo assim?`)) return;
      const set = (n, v) => { if (v !== undefined && v !== null && v !== '' && form[n]) form[n].value = v; };
      set('nome', x.nome); set('marca', x.marca); set('ativo', x.ativo); set('dose', x.dose); set('obs', x.obs);
      if (SEGMENTOS.includes(x.segmento)) form.segmento.value = x.segmento;
      if (['L', 'kg', 'doses'].includes(x.unid)) form.unid.value = x.unid;
      if (Number(x.emb) > 0) form.emb.value = numBR(x.emb);
      atualizaEmb();
      if (!form.querySelector('.aviso-ia')) form.insertAdjacentHTML('afterbegin', '<p class="aviso-ia">🤖 Dados lidos da foto. <b>Confira antes de salvar.</b></p>');
      toast('Campos preenchidos pela foto');
    } catch (e) { espera.remove(); avisoErroLeitura(e, 'produto'); }
    arq.value = '';
  };
}

function revisarProdutos(lista, extra) {
  if (!lista.length) { toast('Não identifiquei produto na foto. Tente outra foto ou cadastre à mão.', 'erro'); return; }
  const novos = lista.filter((x) => !prodPorId(x.jaCadastradoId));
  const ja = lista.filter((x) => prodPorId(x.jaCadastradoId)).map((x) => prodPorId(x.jaCadastradoId).nome);
  if (ja.length) toast('Já cadastrado: ' + ja.join(', '));
  const abrir = (i) => {
    if (i >= novos.length) return;
    const x = novos[i];
    formProduto(null, { lido: true, titulo: novos.length > 1 ? `Produto ${i + 1} de ${novos.length} (lido da foto)` : 'Cadastrar produto (lido da foto)',
      nome: x.nome, marca: x.marca, segmento: SEGMENTOS.includes(x.segmento) ? x.segmento : 'Outros', unid: ['L', 'kg', 'doses'].includes(x.unid) ? x.unid : 'L', emb: Number(x.emb) || '', ativo: x.ativo, dose: x.dose,
      depois: () => abrir(i + 1) });
  };
  if (novos.length) abrir(0);
  void extra;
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
    ${podeVerValores() ? `<div class="bloco-valor" data-m="preco"><b>💰 ${custoUnit(id) ? reais(custoUnit(id)) + '/' + esc(p.unid) + ' · em estoque: ' + reais(custoUnit(id) * Math.max(0, p.qtd || 0)) : 'Sem preço – toque para informar'}</b></div>` : ''}
    <dl><dt>Segmento</dt><dd>${esc(p.segmento)}</dd>${p.marca ? `<dt>Marca</dt><dd>${esc(p.marca)}</dd>` : ''}${p.ativo ? `<dt>Ativo / garantias</dt><dd>${esc(p.ativo)}</dd>` : ''}${p.dose ? `<dt>Dose</dt><dd>${esc(p.dose)}</dd>` : ''}${p.obs ? `<dt>Obs.</dt><dd>${esc(p.obs)}</dd>` : ''}</dl>
    ${podeLancar() ? `<div class="atalhos tres"><button type="button" class="btn" data-m="entrada">➕ Entrada</button><button type="button" class="btn" data-m="saida">➖ Saída</button>${isAdmin() ? '<button type="button" class="btn" data-m="ajuste">⚖️ Ajuste</button>' : ''}</div>` : ''}
    ${isAdmin() ? '<button type="button" class="btn mini-btn" data-m="editar">✏️ Editar cadastro</button>' : ''}
    <h4>Lotes</h4>${ls.map((l) => { const s = situacaoLote(l.validade); return `<div class="linha"><span>Lote ${esc(l.lote || '–')}<small>${fmt(l.qtd)} ${esc(l.unid || '')}</small></span><span class="tag ${s.cls}">${s.txt}<small>${dataBR(l.validade)}</small></span></div>`; }).join('') || '<p class="cinza-txt">Sem lotes registrados.</p>'}
    <h4>Movimentações</h4>${ms.map(linhaMov).join('') || '<p class="cinza-txt">Sem movimentações.</p>'}`, () => {});
  m.querySelectorAll('[data-m]').forEach((b) => b.onclick = () => {
    const a = b.dataset.m; m.remove(); document.body.classList.remove('travado');
    if (a === 'editar') formProduto(p); else if (a === 'preco') formPreco(id); else formMovimento(a, id);
  });
}

// ---------------- Exclusões (admin) com estorno ----------------
async function excluirMov(id, ok = false) {
  const mv = S.movs.find((x) => x.id === id); if (!mv || !isAdmin()) return;
  if (mv.tipo === 'aplicacao') return toast('Esta baixa veio de uma aplicação. Exclua a aplicação na aba Aplicações.', 'erro');
  if (!ok && !confirm(`Excluir este lançamento de ${mv.produtoNome} e corrigir o estoque?`)) return;
  const delta = mv.tipo === 'entrada' ? -mv.qtd : (mv.tipo === 'saida' || mv.tipo === 'devolucao') ? mv.qtd : -mv.qtd;
  const b = writeBatch(db);
  b.delete(doc(db, 'movimentos', id));
  if (mv.tipo === 'devolucao' && S.fin) S.notas.filter((n) => n.movimentoId === id).forEach((n) => b.delete(doc(db, 'notas', n.id)));
  if (prodPorId(mv.produtoId)) b.update(doc(db, 'produtos', mv.produtoId), { qtd: increment(delta), atualizadoEm: serverTimestamp() });
  gravar(b, 'Lançamento excluído e estoque corrigido');
}
function descreverAlvo(tipo, id) {
  if (tipo === 'aplicacao') { const a = S.aplic.find((x) => x.id === id); return a ? `Aplicação ${dataBR(a.data)} · ${a.talhao} · ${(a.itens || []).map((i) => i.produtoNome).join(', ')}` : 'Aplicação'; }
  const m = S.movs.find((x) => x.id === id); return m ? `${rotuloMov(m)} ${dataBR(m.data)} · ${m.produtoNome} · ${fmt(m.qtd, 2)} ${m.unid}` : 'Lançamento';
}
function pedirExclusao(tipo, id) {
  const motivo = prompt('Por que este lançamento deve ser excluído? (o administrador vai avaliar)');
  if (motivo === null) return;
  if (motivo.trim().length < 3) return toast('Explique o motivo', 'erro');
  const b = writeBatch(db);
  b.set(doc(collection(db, 'solicitacoes')), { tipo, alvoId: id, descricao: descreverAlvo(tipo, id), motivo: motivo.trim(), ...quem(), criadoEm: serverTimestamp() });
  gravar(b, 'Pedido de exclusão enviado ao administrador');
}
// ---------------- Alertas de fungicida (12 dias após cada aplicação verdadeira) ----------------
const iosNaoInstalado = () => !ehApp() && /iPhone|iPad/.test(navigator.userAgent) && !window.navigator.standalone;
const chaveVisto = (a, dia) => 'alerta-visto|' + a.id + '|' + dia;

function cardAlertasFungicida() {
  const ativos = (S.alertasFung || []).filter((a) => a.ativo);
  const precisaAtivar = !ehApp() && 'Notification' in window && Notification.permission === 'default';
  if (!ativos.length && !precisaAtivar && !iosNaoInstalado()) return '';
  return `<div class="card destaque" id="alertas-fung"><h3>🧪 Alertas de fungicida</h3>
    ${ativos.map((a) => `<div class="linha"><span>${esc(a.talhao)} · ${esc(a.produtos.join(', '))}<small>${a.proxima}ª aplicação vence em ${dataBR(a.vencimento)} · última entrada ${dataBR(a.data)}</small></span></div>`).join('')}
    ${precisaAtivar ? '<button class="btn primario" data-acao="ativar-alertas">🔔 Ativar alertas no celular</button>' : ''}
    ${iosNaoInstalado() ? '<p class="aviso-ia">No iPhone, toque em Compartilhar › Adicionar à Tela de Início e abra o app por lá para receber os alertas.</p>' : ''}
  </div>`;
}

async function ativarAlertasWeb() {
  if (!('Notification' in window)) return toast('Este celular não permite notificações aqui', 'erro');
  const r = await Notification.requestPermission();
  if (r === 'granted') { toast('Alertas ativados'); await registrarAparelho(); checarAlertasWeb(); } else toast('Permissão de notificação não concedida', 'erro');
  agendarRender();
}

// Navegador/iPhone: só consegue avisar com o app aberto (ou instalado na tela inicial, quando o sistema permitir)
async function registrarAparelho() {
  try { await registrarPush(fbApp, db, S.user?.email); } catch (e) { console.error('push', e); }
}

async function checarAlertasWeb() {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  registrarAparelho();
  const hojeISO = hoje();
  for (const a of (S.alertasFung || []).filter((x) => x.ativo)) {
    if (localStorage.getItem(chaveVisto(a, hojeISO))) continue;
    const { titulo, corpo } = textoAlerta(a, hojeISO);
    try {
      const reg = await navigator.serviceWorker?.ready;
      reg ? reg.showNotification(titulo, { body: corpo, icon: './icone.png', tag: a.id }) : new Notification(titulo, { body: corpo, icon: './icone.png' });
      localStorage.setItem(chaveVisto(a, hojeISO), '1');
    } catch (e) { console.error(e); }
  }
}

// Pergunta uma vez por dia, ao abrir o app, se a pessoa quer receber os alertas
let perguntouAlertas = false;
function perguntarAlertas(aoAceitar) {
  const dia = hoje();
  if (perguntouAlertas || document.querySelector('.modal')) return;
  try { if (localStorage.getItem('pergunta-alertas') === dia) return; localStorage.setItem('pergunta-alertas', dia); } catch (e) { /* sem armazenamento */ }
  perguntouAlertas = true;
  const { form, fechar } = modal('🔔 Alertas de fungicida', `
    <p>Quer receber no celular o aviso de <b>fungicida</b> e dos <b>vencimentos entre aplicações</b>?</p>
    <p class="aviso-ia">O aviso chega 12 dias depois de cada aplicação de fungicida no talhão, 3 dias antes de vencer o intervalo de 15 dias.</p>
    <button class="btn primario" type="submit">Sim, quero receber</button>
    <button class="btn" type="button" data-nao>Agora não</button>`, () => { aoAceitar(); });
  form.querySelector('[data-nao]').onclick = fechar;
}

// App Android (Capacitor): agenda o aviso no próprio aparelho, para chegar mesmo com o app fechado
async function sincronizarAlertas() {
  if (!S.carregado) return;
  const hojeISO = hoje();
  S.alertasFung = calcularAlertasFungicida({ aplicacoes: S.aplic, produtos: S.produtos, hoje: hojeISO });
  if (!ehApp()) {
    if ('Notification' in window && Notification.permission === 'default') perguntarAlertas(ativarAlertasWeb);
    checarAlertasWeb(); return;
  }
  try {
    const perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') {
      if (perm.display !== 'denied') perguntarAlertas(async () => {
        const r = await LocalNotifications.requestPermissions();
        if (r.display === 'granted') { toast('Alertas ativados'); sincronizarAlertas(); } else toast('Permissão de notificação não concedida', 'erro');
      });
      return;
    }
    const pend = await LocalNotifications.getPending();
    if (pend.notifications.length) await LocalNotifications.cancel({ notifications: pend.notifications.map((n) => ({ id: n.id })) });
    const agora = new Date();
    const aAgendar = [];
    for (const a of S.alertasFung) {
      for (const dia of diasDeAviso(a, hojeISO)) {
        const { titulo, corpo } = textoAlerta(a, dia);
        const id = idNotificacao(a.id + '|' + dia);
        if (dia > hojeISO) {
          const [y, m, d] = dia.split('-').map(Number);
          aAgendar.push({ id, title: titulo, body: corpo, schedule: { at: new Date(y, m - 1, d, 8, 0, 0), allowWhileIdle: true } });
        } else if (!localStorage.getItem(chaveVisto(a, hojeISO))) {
          const oito = new Date(); oito.setHours(8, 0, 0, 0);
          const quando = oito > agora ? oito : new Date(agora.getTime() + 5000);
          aAgendar.push({ id, title: titulo, body: corpo, schedule: { at: quando, allowWhileIdle: true } });
          localStorage.setItem(chaveVisto(a, hojeISO), '1');
        }
      }
    }
    if (aAgendar.length) await LocalNotifications.schedule({ notifications: aAgendar });
  } catch (e) { console.error('alertas', e); }
  agendarRender();
}

function cardSolicitacoes() {
  if (!isAdmin() || !S.solic.length) return '';
  return `<div class="card destaque" id="solic"><h3>🗑️ Pedidos de exclusão (${S.solic.length})</h3>
    ${S.solic.map((x) => `<div class="linha"><span>${esc(x.descricao || '')}<small>Pedido por ${esc(x.usuarioNome || '')} · motivo: ${esc(x.motivo || '')}</small></span>
      <span class="acoes"><button class="mini perigo" data-aprovar-exc="${x.id}">aprovar</button><button class="mini" data-recusar-exc="${x.id}">recusar</button></span></div>`).join('')}</div>`;
}
async function aprovarExclusao(sid) {
  const x = S.solic.find((y) => y.id === sid); if (!x) return;
  const existe = x.tipo === 'aplicacao' ? S.aplic.some((a) => a.id === x.alvoId) : S.movs.some((m) => m.id === x.alvoId);
  if (existe && !confirm(`Aprovar e excluir?\n\n${x.descricao}\n\nO estoque é corrigido automaticamente.`)) return;
  if (existe) { if (x.tipo === 'aplicacao') await excluirAplic(x.alvoId, true); else await excluirMov(x.alvoId, true); }
  const b = writeBatch(db); b.delete(doc(db, 'solicitacoes', sid)); b.commit().catch(() => {});
}
function recusarExclusao(sid) { if (!confirm('Recusar este pedido de exclusão?')) return; const b = writeBatch(db); b.delete(doc(db, 'solicitacoes', sid)); gravar(b, 'Pedido recusado'); }
async function excluirAplic(id, ok = false) {
  const a = S.aplic.find((x) => x.id === id); if (!a) return;
  if (a.historico) { if (!ok && !confirm(`Excluir do histórico a aplicação de ${dataBR(a.data)} no ${a.talhao}? (o estoque não muda)`)) return; const bh = writeBatch(db); bh.delete(doc(db, 'aplicacoes', id)); gravar(bh, 'Removida do histórico'); return; }
  if (!ok && !confirm(`Excluir a aplicação de ${dataBR(a.data)} no ${a.talhao} e devolver os produtos ao estoque?`)) return;
  const b = writeBatch(db);
  b.delete(doc(db, 'aplicacoes', id));
  S.movs.filter((m) => m.aplicacaoId === id).forEach((m) => b.delete(doc(db, 'movimentos', m.id)));
  (a.itens || []).forEach((it) => { if (prodPorId(it.produtoId)) b.update(doc(db, 'produtos', it.produtoId), { qtd: increment(it.consumo), atualizadoEm: serverTimestamp() }); });
  REC.reabrir(b, a);
  gravar(b, 'Aplicação excluída e estoque devolvido');
}
function excluirComb(id) {
  const c = S.comb.find((x) => x.id === id); if (!c || !confirm('Excluir este registro de diesel e corrigir o saldo do tanque?')) return;
  const b = writeBatch(db);
  b.delete(doc(db, 'combustivel', id));
  if (S.fin) S.notas.filter((n) => n.combustivelId === id).forEach((n) => b.delete(doc(db, 'notas', n.id)));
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
    b.set(doc(collection(db, 'movimentos')), { tipo: 'entrada', produtoId: id, produtoNome: p.nome, unid: p.unid, qtd: p.qtd, data: '2026-12-10', obs: 'Estoque inicial – contagem física de 10/12/2026 (planilha AgroSatur)', ...quem(), criadoEm: serverTimestamp() });
  });
  DADOS.lotes.forEach((l) => b.set(doc(collection(db, 'lotes')), { ...l, produtoId: ids[l.produto] || '', criadoEm: serverTimestamp() }));
  DADOS.talhoes.forEach((t) => b.set(doc(db, 'talhoes', slug(t.nome)), t));
  DADOS.maquinas.forEach((m) => b.set(doc(db, 'maquinas', slug(m.nome)), m));
  gravar(b, 'Estoque inicial carregado!');
}

// ---------------- Eventos ----------------
function ligarEventos() {
  REC.ligar($app);
  $app.querySelectorAll('[data-aba]').forEach((b) => b.onclick = () => irPara(b.dataset.aba));
  $app.querySelectorAll('[data-ir]').forEach((b) => b.onclick = () => irPara(b.dataset.ir));
  $app.querySelectorAll('[data-rolar]').forEach((b) => b.onclick = () => document.getElementById(b.dataset.rolar)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  const fRel = $app.querySelector('#fRel');
  if (fRel) {
    fRel.onchange = () => { const f = new FormData(fRel); REL.tipo = f.get('tipo'); if (f.get('de') !== null) REL.de = f.get('de'); if (f.get('ate') !== null) REL.ate = f.get('ate'); REL.talhao = f.get('talhao') || ''; render(); };
    fRel.querySelectorAll('[data-rel]').forEach((b) => b.onclick = () => gerarRelatorio(b.dataset.rel));
    fRel.querySelectorAll('[data-rel-base]').forEach((b) => b.onclick = () => { REL.base = b.dataset.relBase; render(); });
    fRel.querySelectorAll('[data-rel-situ]').forEach((b) => b.onclick = () => { REL.situ = b.dataset.relSitu; render(); });
    fRel.querySelectorAll('[data-rel-per]').forEach((b) => b.onclick = () => { const p = PERIODOS_REL().find(([k]) => k === b.dataset.relPer); if (p) { REL.de = p[2]; REL.ate = p[3]; render(); } });
  }
  $app.querySelectorAll('[data-seg]').forEach((b) => b.onclick = () => { S.filtroSeg = b.dataset.seg; render(); });
  $app.querySelectorAll('[data-prod]').forEach((b) => b.onclick = () => detalheProduto(b.dataset.prod));
  $app.querySelectorAll('#conteudo [data-mov]').forEach((b) => b.onclick = () => detalheMov(b.dataset.mov));
  $app.querySelectorAll('[data-pend-lancar]').forEach((b) => b.onclick = () => { const p = S.pend.find((x) => x.id === b.dataset.pendLancar); if (p) lancarPendenteDigitado(p); });
  $app.querySelectorAll('[data-pend-ler]').forEach((b) => b.onclick = () => { const p = S.pend.find((x) => x.id === b.dataset.pendLer); if (p) lerPendente(p); });
  $app.querySelectorAll('[data-finalizar-op]').forEach((b) => b.onclick = () => finalizarOperacao(b.dataset.finalizarOp));
  $app.querySelectorAll('[data-lancar-op]').forEach((b) => b.onclick = () => lancarDaOperacao(b.dataset.lancarOp));
  $app.querySelectorAll('[data-op-foto]').forEach((b) => b.onclick = () => verFoto(b.dataset.opFoto, 'Foto da operação'));
  $app.querySelectorAll('[data-excluir-op]').forEach((b) => b.onclick = () => excluirOperacao(b.dataset.excluirOp));
  $app.querySelectorAll('[data-pend-foto]').forEach((b) => b.onclick = () => { const p = S.pend.find((x) => x.id === b.dataset.pendFoto); if (p) verFoto(p.fotoId, 'Foto enviada', isAdmin() ? { txt: '🗑️ Descartar esta foto', fn: () => descartarPendente(p) } : null); });
  $app.querySelectorAll('[data-pedir-exc]').forEach((b) => b.onclick = (e) => { e.stopPropagation(); const [t, i] = b.dataset.pedirExc.split('|'); pedirExclusao(t, i); });
  $app.querySelectorAll('[data-aprovar-exc]').forEach((b) => b.onclick = () => aprovarExclusao(b.dataset.aprovarExc));
  $app.querySelectorAll('[data-recusar-exc]').forEach((b) => b.onclick = () => recusarExclusao(b.dataset.recusarExc));
  $app.querySelectorAll('[data-excluir-aplic]').forEach((b) => b.onclick = (e) => { e.stopPropagation(); excluirAplic(b.dataset.excluirAplic); });
  $app.querySelectorAll('[data-excluir-comb]').forEach((b) => b.onclick = () => excluirComb(b.dataset.excluirComb));
  $app.querySelectorAll('[data-excluir-lote]').forEach((b) => b.onclick = () => excluirSimples('lotes', b.dataset.excluirLote, 'Excluir este lote?'));
  $app.querySelectorAll('[data-excluir-talhao]').forEach((b) => b.onclick = () => excluirSimples('talhoes', b.dataset.excluirTalhao, 'Excluir este talhão?'));
  $app.querySelectorAll('[data-excluir-maquina]').forEach((b) => b.onclick = () => excluirSimples('maquinas', b.dataset.excluirMaquina, 'Excluir esta máquina?'));
  $app.querySelectorAll('[data-excluir-usuario]').forEach((b) => b.onclick = () => excluirSimples('usuarios', b.dataset.excluirUsuario, 'Remover o acesso deste usuário?'));
  $app.querySelectorAll('[data-pagar]').forEach((b) => b.onclick = (e) => { e.stopPropagation(); marcarPago(b.dataset.pagar, true); });
  $app.querySelectorAll('[data-reabrir]').forEach((b) => b.onclick = (e) => { e.stopPropagation(); if (confirm('Reabrir esta fatura (marcar como não paga)?')) marcarPago(b.dataset.reabrir, false); });
  $app.querySelectorAll('[data-excluir-nota]').forEach((b) => b.onclick = (e) => { e.stopPropagation(); excluirNota(b.dataset.excluirNota); });
  $app.querySelectorAll('[data-preco]').forEach((b) => b.onclick = () => formPreco(b.dataset.preco));
  const inpN = $app.querySelector('[data-importar-notas]');
  if (inpN) inpN.onchange = async () => {
    const f = inpN.files[0]; if (!f) return;
    importarNotasTexto(await f.text());
  };
  const inpA = $app.querySelector('[data-importar-aplic]');
  if (inpA) inpA.onchange = async () => { const f = inpA.files[0]; if (f) importarAplicTexto(await f.text()); };
  const btA = $app.querySelector('[data-importar-aplic-texto]');
  if (btA) btA.onclick = (e) => { e.stopPropagation(); const t = $app.querySelector('#txtAplic').value.trim(); if (!t) return toast('Cole o conteúdo do arquivo primeiro', 'erro'); importarAplicTexto(t); };
  const btTxt = $app.querySelector('[data-importar-texto]');
  if (btTxt) btTxt.onclick = (e) => { e.stopPropagation(); const t = $app.querySelector('#txtNotas').value.trim(); if (!t) return toast('Cole o conteúdo do arquivo primeiro', 'erro'); importarNotasTexto(t); };
  const acoes = {
    'importar': importar, 'nova-aplicacao': () => formAplicacao(), 'ler-foto': () => leitorFoto(), 'iniciar-operacao': iniciarOperacao, 'nova-saida': () => formMovimento('saida'), 'nova-entrada': () => formMovimento('entrada'), 'nova-devolucao': () => formMovimento('devolucao'),
    'abastecer': () => formCombustivel('abastecimento'), 'entrada-diesel': () => formCombustivel('entrada'), 'config-tanque': formTanque,
    'ativar-alertas': ativarAlertasWeb, 'atualizar': baixarAtualizacao, 'checar-versao': () => checarAtualizacao(true),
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
  if (fU) fU.onsubmit = (e) => { e.preventDefault(); const f = new FormData(fU); const b = writeBatch(db); b.set(doc(db, 'usuarios', f.get('email').trim().toLowerCase()), { nome: f.get('nome').trim(), papel: f.get('papel'), financeiro: ehDono() && f.get('financeiro') === 'on' }); gravar(b, 'Acesso liberado'); };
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

// versão web (iPhone): guarda o app no aparelho para abrir mesmo sem internet
if (!ehApp() && 'serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
