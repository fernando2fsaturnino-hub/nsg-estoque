// ===== Recomendações de aplicação =====
// O administrador lança a recomendação para um ou mais lotes (cada lote com a sua data) e o app já mostra
// se o estoque cobre os volumes. O operador vê a lista "Aplicações a fazer", toca em Feito, anota o que mudou
// (observação, produto acrescentado) e conclui: a aplicação é registrada e o estoque baixa, com ou sem internet.
// Cada lote é um registro (status pendente/feita). O estoque só baixa na conclusão.
// Este arquivo é igual nos apps Grandoagro, Alvorada e NSG; o que muda entre eles chega pelo ctx.
import { imagemRecomendacao, doseTxt, dividirTanques } from './imagem-recomendacao.js';
import { entregar } from './relatorios.js';

// Para qual aplicação é a recomendação (lista definida pelo Fernando em 23/12/2026).
// Outras são digitadas em "Outra" e ficam guardadas na fazenda (config/tiposAplicacao).
const TIPOS = ['Dessecação pré-plantio', 'Aplicação V0', 'Aplicação pós-emergente com herbicida', '1ª Aplicação de Fungicida', '2ª Aplicação de Fungicida', '3ª Aplicação de Fungicida', '4ª Aplicação de Fungicida', 'Aplicação de Inseticida', 'Dessecação pré-colheita'];
const chaveTipo = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/primeira/g, '1').replace(/segunda/g, '2').replace(/terceira/g, '3').replace(/quarta/g, '4').replace(/(\d)\s*[aªº°.]+(?=\s|$)/g, '$1').replace(/\b(aplicacao|de|do|da|com)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
// dose do produto naquele talhão (0 = não vai)
const doseEm = (it, nome) => (it.porLote ? it.porLote[nome] || 0 : it.dose);
const mil = (x) => Math.round(x * 1000) / 1000;

export function criarRecomendacoes(ctx) {
  const { S, col, dc, novoLote, novoDoc, increment, serverTimestamp, gravar, toast, modal, esc, num, fmt, numBR, hoje, dataBR, diasPara,
    prodPorId, optProdutos, buscaProduto, cadastrarProduto, blocoTalhoes, ligarTalhoes, talhoesMarcados, isAdmin, podeLancar, quem, redesenhar, fazenda, ehDono, ehApp, lerImagem, erroLeitura, salvarFoto, verFoto } = ctx;
  let aberta = null; // cartão aberto na lista

  const lista = () => S.recs.filter((r) => r.status === 'pendente')
    .sort((a, b) => (a.data || '').localeCompare(b.data || '') || (a.ordem || 0) - (b.ordem || 0) || a.talhao.localeCompare(b.talhao, 'pt-BR', { numeric: true }));
  const doTalhao = (nome) => lista().filter((r) => r.talhao === nome);

  // Quanto falta de cada produto em cada lote, gastando o estoque na ordem das datas
  function faltas() {
    const saldo = {}, out = {};
    lista().forEach((r) => { out[r.id] = {}; (r.itens || []).forEach((it) => {
      const id = it.produtoId; if (!(id in saldo)) saldo[id] = Math.max(0, Number(prodPorId(id)?.qtd) || 0);
      const falta = mil(it.consumo - saldo[id]); saldo[id] = Math.max(0, mil(saldo[id] - it.consumo));
      if (falta > 0) out[r.id][id] = mil((out[r.id][id] || 0) + falta);
    }); });
    return out;
  }
  const etiqueta = (data) => { const d = diasPara(data);
    if (d === null) return ''; if (d < 0) return `<span class="tag vermelho">Atrasada<small>${dataBR(data)}</small></span>`;
    if (d === 0) return `<span class="tag amarelo">Hoje<small>${dataBR(data)}</small></span>`;
    return `<span class="tag verde">${d === 1 ? 'Amanhã' : `Em ${d} dias`}<small>${dataBR(data)}</small></span>`; };

  function cartao(botaoNova = false) {
    const rs = lista(); if (!rs.length) return '';
    const fs = faltas();
    return `<div class="card destaque" id="recs"><h3>📋 Aplicações a fazer (${rs.length})${botaoNova && isAdmin() ? '<button class="mini" data-rec-nova>+ nova</button>' : ''}</h3>
      ${rs.map((r, i) => { const falta = Object.keys(fs[r.id]).length; const abre = aberta === null ? i === 0 : aberta === r.id;
        return `<div class="rec${abre ? ' aberta' : ''}">
          <button class="rec-cab" data-rec-abrir="${r.id}" aria-expanded="${abre}"><span><b>${esc(r.talhao)} · ${fmt(r.area, 2)} ha</b><small>${esc(r.titulo || 'Aplicação')}${falta ? ' · <i>⚠️ falta produto</i>' : ''}</small></span>${etiqueta(r.data)}</button>
          ${abre ? `<div class="rec-corpo">
            <table class="rec-tab"><tr><th>Produto</th><th>Dose/ha</th><th>No lote</th></tr>
            ${(r.itens || []).map((it) => { const f = fs[r.id][it.produtoId]; return `<tr><td>${esc(it.produtoNome)}${f ? `<small class="rec-falta">⚠️ faltam ${fmt(f, 2)} ${esc(it.unid)}</small>` : ''}</td><td>${esc(doseTxt(it.dose, it.unid))}</td><td><b>${fmt(it.consumo, 2)} ${esc(it.unid)}</b></td></tr>`; }).join('')}
            ${r.vazao ? `<tr><td>Volume de calda</td><td>${fmt(r.vazao, 1)} L</td><td><b>${fmt(r.vazao * r.area, 0)} L</b></td></tr>` : ''}</table>
            ${r.maquina || r.operador ? `<p class="cinza-txt">${esc([r.maquina, r.operador && 'Operador: ' + r.operador].filter(Boolean).join(' · '))}</p>` : ''}
            ${r.obs ? `<p class="rec-obs">📝 ${esc(r.obs)}</p>` : ''}
            <small class="cinza-txt">Recomendado por ${esc(r.usuarioNome || '')}</small>
            <button class="btn largo rec-img" data-rec-img="${r.id}">🖼️ Ver recomendação completa</button>
            ${podeLancar() ? `<button class="btn primario largo" data-rec-feito="${r.id}">✅ Feito</button>` : ''}
            ${isAdmin() ? `<div class="rec-adm"><button class="mini" data-rec-mais-lote="${r.id}">➕ fazer em mais talhões</button><button class="mini" data-rec-editar="${r.id}">✏️ editar</button><button class="mini perigo" data-rec-cancelar="${r.id}">cancelar recomendação</button></div>` : ''}
          </div>` : ''}</div>`; }).join('')}
    </div>`;
  }

  // Linhas de produto + dose, usadas no lançamento e na conclusão. A dose pode ser em mL/g ou L/kg:
  // enquanto a pessoa não escolhe, número abaixo de 10 vale L ou kg e de 10 para cima vale mL ou g.
  function linhasProduto(form, caixa, { novo = false, ordem = false, pref = '', porTalhao = false } = {}) {
    let n = 0;
    const els = () => [...caixa.querySelectorAll('[data-rl]')].map((el) => { const i = el.dataset.rl; return { el, sel: form[pref + 'p' + i], d: form[pref + 'd' + i], u: form[pref + 'u' + i], c: el.querySelector('[data-rc]') }; });
    const unidades = (x) => { const p = prodPorId(x.sel.value); const un = p?.unid || 'L';
      const ops = un === 'L' ? ['mL', 'L'] : un === 'kg' ? ['g', 'kg'] : [un];
      if (x.u.dataset.un !== un) { x.u.dataset.un = un; x.u.dataset.mao = ''; x.u.innerHTML = ops.map((o) => `<option>${esc(o)}</option>`).join(''); }
      if (!x.u.dataset.mao) x.u.value = ops.length > 1 && refDose(x) < 10 ? ops[1] : ops[0]; };
    const refDose = (x) => (x.el._pl ? Math.max(0, ...Object.values(x.el._pl).map((v) => num(v) || 0)) : num(x.d.value));
    const fator = (x) => (x.u.value === 'mL' || x.u.value === 'g' ? 1000 : 1);
    const dose = (x) => num(x.d.value) / fator(x);
    // Dose diferente em cada talhão: x.el._pl = { talhão: texto digitado }. Vazio pede preenchimento; 0 = não vai naquele talhão.
    let nomesPl = [];
    const quadroPl = (x) => {
      const bt = x.el.querySelector('[data-pl-abre]'); if (!bt) return; const liga = !!x.el._pl && nomesPl.length > 1;
      bt.hidden = nomesPl.length < 2; bt.textContent = x.el._pl ? 'usar dose única' : 'dose por talhão'; x.d.disabled = liga; x.d.placeholder = liga ? 'abaixo' : 'dose';
      const cx = x.el.querySelector('[data-pl]'); const chave = liga ? nomesPl.join('|') : ''; if (cx.dataset.chave === chave) return; cx.dataset.chave = chave;
      cx.innerHTML = !liga ? '' : `<small>Dose em cada talhão (0 = não vai):</small>${nomesPl.map((n) => `<label><span>${esc(n)}</span><input inputmode="decimal" data-pl-n="${esc(n)}" value="${esc(x.el._pl[n] ?? '')}"></label>`).join('')}`;
      cx.querySelectorAll('[data-pl-n]').forEach((i) => { i.oninput = () => { x.el._pl[i.dataset.plN] = i.value; }; });
    };
    const sincronizar = (nomes) => { nomesPl = nomes; els().forEach(quadroPl); };
    const add = (it = null) => {
      const i = n++;
      caixa.insertAdjacentHTML('beforeend', `<div class="item-aplic com-un" data-rl="${i}"><select name="${pref}p${i}">${optProdutos()}</select><input name="${pref}d${i}" inputmode="decimal" placeholder="dose" aria-label="Dose por hectare"><select class="un" name="${pref}u${i}" aria-label="Unidade da dose"></select><div class="cons"><span data-rc></span><span class="rl-bts">${porTalhao ? '<button type="button" class="mini" data-pl-abre hidden>dose por talhão</button>' : ''}${ordem ? '<button type="button" class="mini" data-rl-sobe>▲ subir</button>' : ''}</span></div>${porTalhao ? '<div class="pl" data-pl></div>' : ''}</div>`);
      const x = els().at(-1); if (it) x.sel.value = it.produtoId;
      unidades(x);
      if (it) { const maior = it.pl ? Math.max(0, ...Object.values(it.pl)) : it.dose; const peq = maior < 1 && (it.unid === 'L' || it.unid === 'kg'); x.u.value = peq ? (it.unid === 'L' ? 'mL' : 'g') : it.unid; x.u.dataset.mao = '1'; x.d.value = !it.dose ? '' : numBR(peq ? mil(it.dose * 1000) : it.dose); }
      if (it?.pl) x.el._pl = Object.fromEntries(Object.entries(it.pl).map(([k, v]) => [k, numBR(x.u.value === 'mL' || x.u.value === 'g' ? mil(v * 1000) : v)]));
      const abre = x.el.querySelector('[data-pl-abre]');
      if (abre) abre.onclick = () => { if (x.el._pl) { const v = Object.values(x.el._pl).find((y) => num(y) > 0); if (!x.d.value.trim() && v) x.d.value = v; x.el._pl = null; } else x.el._pl = Object.fromEntries(nomesPl.map((k) => [k, x.d.value])); form.dispatchEvent(new Event('change')); };
      if (it?.solta) { x.u.dataset.mao = ''; unidades(x); }
      x.u.addEventListener('change', () => { x.u.dataset.mao = '1'; });
      buscaProduto?.(x.sel, { novo: novo && cadastrarProduto ? (c, t) => cadastrarProduto(x.sel, c, t) : null });
      const sobe = x.el.querySelector('[data-rl-sobe]');
      if (sobe) sobe.onclick = () => { const ant = x.el.previousElementSibling; if (ant) { caixa.insertBefore(x.el, ant); form.dispatchEvent(new Event('change')); } };
    };
    const digitado = (x) => x.sel.nextElementSibling?.querySelector?.('[data-bp]')?.value.trim();
    // devolve os itens na ordem da tela; com avisar=true mostra o erro da linha incompleta e devolve null
    const ler = (avisar = false) => {
      const itens = [];
      for (const x of els()) {
        const p = prodPorId(x.sel.value); const d = dose(x);
        const pl = x.el._pl && nomesPl.length > 1 ? x.el._pl : null;
        if (avisar && !p && (x.d.value.trim() || digitado(x) || pl)) { toast('Escolha o produto na lista ou apague a linha', 'erro'); return null; }
        const arred = (y) => Math.round(y * 1e6) / 1e6;
        if (p && pl) {
          const falta = nomesPl.find((k) => !(num(pl[k]) >= 0)); if (avisar && falta) { toast(`${p.nome}: informe a dose no ${falta} (0 se não vai)`, 'erro'); return null; }
          const doses = Object.fromEntries(nomesPl.map((k) => [k, arred((num(pl[k]) || 0) / fator(x))]));
          if (Object.values(doses).some((y) => y > 0)) itens.push({ produtoId: p.id, produtoNome: p.nome, unid: p.unid, dose: 0, porLote: doses });
          else if (avisar) { toast(`Informe a dose de ${p.nome}`, 'erro'); return null; }
          continue;
        }
        if (avisar && p && !(d > 0)) { toast(`Informe a dose de ${p.nome}`, 'erro'); return null; }
        if (p && d > 0) itens.push({ produtoId: p.id, produtoNome: p.nome, unid: p.unid, dose: arred(d) });
      }
      return itens;
    };
    const consumo = (ts) => els().forEach((x) => { unidades(x); const p = prodPorId(x.sel.value); const d = dose(x); const pl = x.el._pl && nomesPl.length > 1 ? x.el._pl : null;
      const area = ts.reduce((a, t) => a + (t.area > 0 ? t.area : 0), 0); const tot = pl ? ts.reduce((a, t) => a + (t.area > 0 ? (num(pl[t.nome]) || 0) / fator(x) * t.area : 0), 0) : 0;
      x.c.textContent = p && pl && tot > 0 ? `Total = ${fmt(tot, 2)} ${p.unid}` : p && d > 0 && area > 0 ? `${doseTxt(d, p.unid)}/ha = ${fmt(d * area, 2)} ${p.unid}` : p ? `Tem ${fmt(p.qtd, 2)} ${p.unid} em estoque` : ''; });
    const limpar = () => { caixa.innerHTML = ''; };
    return { add, ler, consumo, limpar, sincronizar };
  }

  // ---------- Imagem no modelo AgroSatur (para o WhatsApp) ----------
  // todos os talhões lançados juntos, cada um com a sua dose; a ordem de mistura é a do lançamento
  function itensDaImagem(rs) {
    const chaves = rs.map((x) => { const c = {}; return (x.itens || []).map((it) => ({ it, k: it.produtoId + '#' + (c[it.produtoId] = (c[it.produtoId] || 0) + 1) })); });
    let ordem = [];
    if (chaves.every((l) => l.every(({ it }) => it.pos !== undefined))) ordem = chaves.flat().sort((a, b) => a.it.pos - b.it.pos).map((x) => x.k);
    else [...chaves].sort((a, b) => b.length - a.length).forEach((l) => l.forEach((x, i) => { if (!ordem.includes(x.k)) ordem.splice(i ? ordem.indexOf(l[i - 1].k) + 1 : 0, 0, x.k); }));
    return [...new Set(ordem)].map((k) => {
      const it = chaves.flat().find((x) => x.k === k).it; const p = prodPorId(it.produtoId); const ativo = String(p?.ativo || '').replace(/\s*\(?\d[\d.,]*\s*(g|mg|mL|L|kg)\s*\/\s*(L|kg)\)?/gi, '').replace(/\s+/g, ' ').trim();
      return { nome: it.produtoNome + (p?.marca ? ` (${p.marca})` : ''), curto: it.produtoNome, detalhe: [ativo, p?.segmento?.toLowerCase()].filter(Boolean).join(' · '), unid: it.unid,
        doses: Object.fromEntries(rs.map((x, i) => [x.talhao, chaves[i].find((y) => y.k === k)?.it.dose || 0])) };
    });
  }
  async function verImagem(rs) {
    const r = rs[0]; const fz = fazenda(); const doFernando = !!r.assinaAgroSatur;
    let blob;
    try {
      blob = await imagemRecomendacao({ titulo: r.titulo || 'Aplicação', estagio: r.estagio || '', fazenda: fz.nome, proprietario: fz.proprietario, maquina: r.maquina, obs: r.obs,
        lotes: rs.map((x) => ({ nome: x.talhao, area: x.area, data: x.data })), itens: itensDaImagem(rs), vazao: r.vazao || 0, tanque: r.tanque || 0,
        logo: doFernando ? './logo-agrosatur.png' : fz.logo,
        // só sai assinada pela AgroSatur a recomendação que o próprio Fernando lançou
        assinatura: doFernando ? [['Eng. Agr. Fernando Ferreira Saturnino', 'CREA 334164/D-TO – AgroSatur Consultoria'], ['(63) 99918-1922', 'agrosaturconsultoria@gmail.com']] : [['Lançado por ' + (r.usuarioNome || ''), fz.nome], []] });
    } catch (e) { console.error(e); return toast('Não foi possível montar a imagem', 'erro'); }
    const url = URL.createObjectURL(blob);
    const { form } = modal('🖼️ Recomendação', `<img class="rec-prev" src="${url}" alt="Recomendação de aplicação"><button class="btn primario largo">📤 Enviar no WhatsApp ou salvar</button>${r.fotoId ? '<button type="button" class="btn largo" data-rec-orig>📎 Ver a imagem original enviada</button>' : ''}`, () => {
      const nome = `Recomendacao ${fz.curto || fz.nome} ${rs.map((x) => x.talhao).join(' ')}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '_').slice(0, 90) + '.png';
      entregar(blob, nome, 'Recomendação de aplicação', ehApp()).catch((e) => { console.error(e); toast('Não foi possível enviar a imagem', 'erro'); });
      return false;
    });
    const orig = form.querySelector('[data-rec-orig]'); if (orig) orig.onclick = () => verFoto(r.fotoId, 'Recomendação enviada');
    form.querySelector('img').onclick = () => window.open(url, '_blank');
  }
  const doGrupo = (r) => { const k = (x) => JSON.stringify([x.grupo || x.id, x.titulo, x.estagio, x.vazao, x.tanque, x.maquina, x.obs]); return lista().filter((x) => k(x) === k(r)).sort((a, b) => (a.ordem || 0) - (b.ordem || 0)); };
  const mesmaCalda = (r) => { const k = (x) => JSON.stringify([x.grupo || x.id, x.titulo, x.estagio, x.vazao, x.tanque, x.maquina, x.obs, (x.itens || []).map((i) => [i.produtoId, i.dose])]); return lista().filter((x) => k(x) === k(r)); };

  // ---------- Lançar (ou editar) a recomendação ----------
  // idBase: repete uma recomendação que já existe em outros talhões
  function lancar(id = null, idBase = null) {
    if (!isAdmin()) return;
    const r = id ? S.recs.find((x) => x.id === id) : null; if (id && !r) return;
    const base0 = idBase ? S.recs.find((x) => x.id === idBase) : null; if (idBase && !base0) return; const v = r || base0;
    // vazão, tanque e máquina da última recomendação lançada neste aparelho, por fazenda
    const chaveP = 'rec-padrao:' + (fazenda().id || ''); let padrao = {}; try { padrao = JSON.parse(localStorage.getItem(chaveP) || '{}') || {}; } catch {}
    const { form } = modal(r ? 'Editar recomendação – ' + esc(r.talhao) : base0 ? 'Mesma recomendação em mais talhões' : '📋 Lançar recomendação', `
      ${base0 ? `<p class="cinza-txt">Produtos e doses iguais aos do <b>${esc(base0.talhao)}</b>. Marque os outros talhões e lance.</p>` : r ? '' : `<label class="btn largo">🖼️ Já tenho a imagem pronta: preencher por ela<input type="file" accept="image/*" data-rec-foto hidden></label>
      <div data-rec-lida></div>
      <p class="cinza-txt">Ou monte aqui, com os produtos do estoque da fazenda. No final o app gera a recomendação no modelo padrão, pronta para o WhatsApp.</p>`}
      <label>Qual aplicação?<select name="tipoAp"></select></label>
      <label data-outra hidden>Nome da aplicação<input name="titulo" placeholder="Ex.: adubação foliar"></label>
      <div class="dupla"><label>Data para fazer<input type="date" name="data" value="${v?.data || hoje()}" required></label>
      <label>Estágio (opcional)<input name="estagio" placeholder="Ex.: V8–Vn" value="${esc(v?.estagio || '')}"></label></div>
      ${r ? `<label>Área (ha)<input name="area" inputmode="decimal" value="${numBR(r.area)}" required></label>` : blocoTalhoes([])}
      <div data-rec-datas></div>
      <h4>Produtos da calda <small>(dose por hectare, na ordem de mistura)</small></h4>
      <div data-rec-itens></div>
      <button type="button" class="btn mini-btn" data-rec-mais>+ adicionar produto</button>
      <div class="dupla"><label>Vazão (L/ha)<input name="vazao" inputmode="decimal" value="${numBR(v ? v.vazao : padrao.vazao)}"></label>
      <label>Tanque (L)<input name="tanque" inputmode="decimal" value="${numBR(v ? v.tanque : padrao.tanque)}"></label></div>
      <div class="dupla"><label>Máquina<select name="maquina"><option value="">–</option>${S.maquinas.map((m) => `<option ${(v ? v.maquina : padrao.maquina) === m.nome ? 'selected' : ''}>${esc(m.nome)}</option>`).join('')}</select></label>
      <label>Operador (opcional)<input name="operador" value="${esc(v?.operador || '')}"></label></div>
      <label>Orientação para o operador (opcional)<textarea name="obs" rows="2" placeholder="Ex.: ordem de mistura, bico, horário">${esc(v?.obs || '')}</textarea></label>
      <div data-rec-estoque></div>
      <button class="btn primario largo">${r ? 'Salvar alterações' : 'Lançar recomendação'}</button>`, (f) => {
      const titulo = form.tipoAp.value === 'outra' ? form.titulo.value.trim() : form.tipoAp.value; if (!titulo) { toast(form.tipoAp.value ? 'Digite o nome da aplicação' : 'Escolha qual é a aplicação', 'erro'); return false; }
      const marcados = lotes(); if (!marcados.length) { toast('Marque pelo menos um lote', 'erro'); return false; }
      const semArea = marcados.find((t) => !(t.area > 0)); if (semArea) { toast(`Informe a área de ${semArea.nome}`, 'erro'); return false; }
      const semData = marcados.find((t) => !t.data); if (semData) { toast(`Informe a data de ${semData.nome}`, 'erro'); return false; }
      const itens = linhas.ler(true); if (!itens) return false;
      if (!itens.length) { toast('Inclua ao menos um produto com dose', 'erro'); return false; }
      const { ts, repetidos } = separar(marcados, itens);
      if (!ts.length) { toast('Esses lotes já estão com esta recomendação lançada', 'erro'); return false; }
      const vazio = ts.find((t) => !itensDo(itens, t).length); if (vazio) { toast(`Nenhum produto com dose no ${vazio.nome}`, 'erro'); return false; }
      const falta = balanco(ts, itens).filter((x) => x.falta > 0);
      if (falta.length && !confirm('Falta produto no estoque:\n\n' + falta.map((x) => `${x.nome}: faltam ${fmt(x.falta, 2)} ${x.unid}`).join('\n') + '\n\nLançar a recomendação mesmo assim?')) return false;
      const base = { titulo, estagio: (f.get('estagio') || '').trim(), vazao: num(f.get('vazao')) || null, tanque: num(f.get('tanque')) || null, maquina: f.get('maquina') || '', operador: (f.get('operador') || '').trim(), obs: (f.get('obs') || '').trim() };
      const doc1 = (t) => ({ ...base, data: t.data, area: t.area, itens: itensDo(itens, t) });
      const b = novoLote(); const novos = [];
      if (form.tipoAp.value === 'outra' && !tipos().some((t) => chaveTipo(t) === chaveTipo(titulo))) b.set(dc('config', 'tiposAplicacao'), { lista: [...(S.tiposAp || []), titulo].slice(-40) }, { merge: true }); const fotoId = foto ? salvarFoto(b, foto, { tipo: 'recomendacao' }) : base0?.fotoId || ''; const grupo = base0?.grupo || repetidos[0]?.grupo || Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      if (r) b.update(dc('recomendacoes', r.id), { ...doc1(ts[0]), editadoPor: quem().usuarioNome, editadoEm: serverTimestamp() });
      else ts.forEach((t, i) => { const x = { ...doc1(t), talhao: t.nome, ordem: i, grupo, status: 'pendente', assinaAgroSatur: ehDono(), ...(fotoId ? { fotoId } : {}), ...quem() }; novos.push(x); b.set(novoDoc(col('recomendacoes')), { ...x, criadoEm: serverTimestamp() }); });
      try { localStorage.setItem(chaveP, JSON.stringify({ vazao: base.vazao, tanque: base.tanque, maquina: base.maquina })); } catch {}
      gravar(b, r ? 'Recomendação alterada' : `Recomendação lançada para ${ts.length > 1 ? ts.length + ' lotes' : ts[0].nome}`,
        'Não salvou: este lote já foi concluído ou você não tem permissão');
      if (novos.length) setTimeout(() => { const j = lista().filter((x) => x.grupo === grupo); const n = j.find((x) => x.talhao === novos[0].talhao); verImagem(n ? doGrupo(n) : novos); }, 400);
    });
    const tipos = () => [...TIPOS, ...(S.tiposAp || [])];
    // marca a opção da lista que corresponde ao nome; se não existir, abre "Outra" com o texto
    const definirTipo = (nome) => {
      const achou = tipos().find((t) => chaveTipo(t) === chaveTipo(nome)); const val = !nome ? '' : achou || 'outra';
      form.tipoAp.innerHTML = `<option value="">Selecione...</option>${tipos().map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('')}<option value="outra">Outra (digitar)</option>`;
      form.tipoAp.value = val; form.titulo.value = val === 'outra' ? nome : ''; form.querySelector('[data-outra]').hidden = val !== 'outra';
    };
    definirTipo(v?.titulo || ''); form.tipoAp.onchange = () => { form.querySelector('[data-outra]').hidden = form.tipoAp.value !== 'outra'; };
    let foto = null; // imagem pronta enviada pelo administrador
    const datas = {}; // datas mudadas à mão, por lote
    const lotes = () => (r ? [{ nome: r.talhao, area: num(form.area.value), data: form.data.value }]
      : talhoesMarcados(form).map((t) => ({ ...t, data: datas[t.nome] ?? form.data.value })));
    const linhas = linhasProduto(form, form.querySelector('[data-rec-itens]'), { novo: true, ordem: true, porTalhao: !r });
    const itensDo = (itens, t) => itens.map((it, pos) => ({ produtoId: it.produtoId, produtoNome: it.produtoNome, unid: it.unid, dose: doseEm(it, t.nome), consumo: mil(doseEm(it, t.nome) * t.area), ...(r ? {} : { pos }) })).filter((it) => it.dose > 0);
    function balanco(ts, itens) {
      const pr = {};
      itens.forEach((it) => { const x = pr[it.produtoId] ||= { id: it.produtoId, nome: it.produtoNome, unid: it.unid, precisa: 0 }; ts.forEach((t) => { x.precisa = mil(x.precisa + (t.area > 0 ? doseEm(it, t.nome) * t.area : 0)); }); });
      return Object.values(pr).map((x) => {
        const tem = Number(prodPorId(x.id)?.qtd) || 0;
        const reservado = mil(S.recs.filter((o) => o.status === 'pendente' && o.id !== r?.id).reduce((a, o) => a + (o.itens || []).filter((i) => i.produtoId === x.id).reduce((s, i) => s + i.consumo, 0), 0));
        return { ...x, tem, reservado, falta: Math.max(0, mil(x.precisa - Math.max(0, tem - reservado))) };
      });
    }
    // lote que já está esperando com a mesma calda (ex.: a mesma imagem lançada de novo) não é lançado duas vezes
    const calda = (itens) => JSON.stringify(itens.map((i) => [i.produtoId, i.dose]).sort());
    function separar(ts, itens) {
      const repetidos = []; if (r) return { ts, repetidos };
      const novosLotes = ts.filter((t) => { const x = doTalhao(t.nome).find((o) => calda(o.itens) === calda(itensDo(itens, t)) && Math.abs(new Date(o.data) - new Date(t.data)) <= 7 * 86400000); if (x) repetidos.push(x); return !x; });
      return { ts: novosLotes, repetidos };
    }
    let nomesDatas = '';
    const atualiza = () => {
      const todosLotes = lotes(); linhas.sincronizar(r ? [] : todosLotes.map((t) => t.nome)); const itensAgora = linhas.ler(); const { ts, repetidos } = separar(todosLotes, itensAgora); const area = mil(ts.reduce((a, t) => a + (t.area > 0 ? t.area : 0), 0));
      linhas.consumo(ts);
      const cx = form.querySelector('[data-rec-datas]'); const chave = ts.map((t) => t.nome).join('|') + '#' + form.data.value;
      if (!r && chave !== nomesDatas) { nomesDatas = chave;
        cx.innerHTML = ts.length > 1 ? `<h4>Data de cada lote</h4>${ts.map((t) => `<div class="rec-data"><span>${esc(t.nome)}</span><input type="date" data-rec-data="${esc(t.nome)}" aria-label="Data de ${esc(t.nome)}" value="${t.data}"></div>`).join('')}` : '';
        cx.querySelectorAll('[data-rec-data]').forEach((inp) => inp.onchange = () => { datas[inp.dataset.recData] = inp.value; }); }
      const bal = balanco(ts, itensAgora); const vaz = num(form.vazao.value); const tq = dividirTanques(area, vaz, num(form.tanque.value)); const faltam = bal.filter((x) => x.falta > 0).length;
      const jaTem = repetidos.length ? `<p class="aviso-ia">${esc(repetidos.map((x) => x.talhao).join(', '))} já ${repetidos.length > 1 ? 'estão' : 'está'} com esta recomendação. Vou lançar só nos outros.</p>` : '';
      form.querySelector('[data-rec-estoque]').innerHTML = jaTem + (!bal.length || !(area > 0) ? '' : `<div class="rec-est ${faltam ? 'ruim' : 'bom'}"><b>${faltam ? `⚠️ Falta estoque de ${faltam} produto${faltam > 1 ? 's' : ''}` : '✅ Tem todos os produtos em estoque'}</b>
        <small>${fmt(area, 2)} ha${vaz > 0 ? ` · ${fmt(vaz * area, 0)} L de calda` : ''}${tq ? ` · ${tq.cheios} tanque${tq.cheios === 1 ? '' : 's'} cheio${tq.cheios === 1 ? '' : 's'}${tq.resto ? ` + 1 de ${fmt(tq.resto, 2)} ha` : ''}` : ''}</small>
        ${bal.map((x) => `<div class="linha"><span>${x.falta > 0 ? '❌' : '✅'} ${esc(x.nome)}<small>Tem ${fmt(x.tem, 2)} ${esc(x.unid)}${x.reservado ? ` · ${fmt(x.reservado, 2)} já em outras recomendações` : ''}${x.falta > 0 ? ` · <i class="rec-falta">faltam ${fmt(x.falta, 2)} ${esc(x.unid)}</i>` : ''}</small></span><b>${fmt(x.precisa, 2)} ${esc(x.unid)}</b></div>`).join('')}</div>`);
    };
    if (!r) {
      form.querySelector('.ts-cab').innerHTML = '<b>Lotes</b><small>Marque todos os que vão receber esta aplicação</small>';
      ligarTalhoes(form);
    }
    if (v) v.itens.forEach((it) => linhas.add(it)); else for (let i = 0; i < 3; i++) linhas.add();
    form.querySelector('[data-rec-mais]').onclick = () => linhas.add();
    const inp = form.querySelector('[data-rec-foto]');
    if (inp) inp.onchange = async () => {
      const arq = inp.files[0]; inp.value = ''; if (!arq) return; const av = form.querySelector('[data-rec-lida]');
      if (!S.online) return toast('Para ler a imagem precisa de internet. Dá para montar digitando.', 'erro');
      av.innerHTML = '<p class="aviso-ia">🤖 Lendo a recomendação...</p>'; const salvar = form.querySelector('.btn.primario'); salvar.disabled = true;
      try {
        const x = await lerImagem(arq); if (!form.isConnected) return;
        const itens = (x.lido.itens || []).filter((i) => i.descricao || i.produtoId); if (!itens.length) throw new Error('não encontrei produtos na imagem.');
        foto = x.foto; preencher(x.lido, itens, av);
      } catch (e) { console.error(e); av.innerHTML = `<p class="aviso-ia">${esc(erroLeitura(e))}</p>`; } finally { salvar.disabled = false; }
    };
    function preencher(l, itens, av) {
      const avisos = []; const igual = (a, b) => { const n = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b0+(\d)/g, '$1').trim(); return n(a) === n(b); };
      if (l.titulo) definirTipo(l.titulo); if (l.estagio) form.estagio.value = l.estagio; if (l.obs) form.obs.value = l.obs;
      if (/^\d{4}-\d{2}-\d{2}$/.test(l.data || '')) form.data.value = l.data;
      if (Number(l.vazao) > 0) form.vazao.value = numBR(l.vazao); if (Number(l.tanque) > 0) form.tanque.value = numBR(l.tanque);
      const linhasT = [...form.querySelectorAll('.ts-linha')]; linhasT.forEach((el) => { const c = el.querySelector('[data-ts-chk]'); if (c.checked) c.click(); });
      const vistos = [];
      (l.talhoes || []).forEach((t) => { const el = linhasT.find((x) => igual(x.dataset.tsNome, t.nome)); if (!el) { avisos.push(`Lote "${t.nome}" não está no cadastro: marque na lista.`); return; }
        const c = el.querySelector('[data-ts-chk]'); if (!c.checked) c.click(); if (Number(t.area) > 0) el.querySelector('[data-ts-area]').value = numBR(t.area);
        if (/^\d{4}-\d{2}-\d{2}$/.test(t.data || '')) datas[el.dataset.tsNome] = t.data; vistos.push(el); });
      linhas.limpar();
      itens.forEach((it) => {
        const p = prodPorId(it.produtoId); const u = String(it.unidade || '').toLowerCase(); const bruto = Number(it.dose) || 0;
        const peq = u === 'ml' || u === 'g'; const fam = u === 'ml' || u === 'l' ? 'L' : u === 'g' || u === 'kg' ? 'kg' : ''; const d = peq ? bruto / 1000 : bruto;
        // dose que muda por talhão, ou produto que só vai em alguns
        let pl = null; const marc = vistos.map((el) => el.dataset.tsNome);
        if (it.porTalhao?.length) { pl = Object.fromEntries(marc.map((k) => [k, 0]));
          it.porTalhao.forEach((x) => { const k = marc.find((y) => igual(y, x.nome)); const q = Number(x.dose) || 0; if (k) pl[k] = peq ? q / 1000 : q; else avisos.push(`${p?.nome || it.descricao}: na imagem são ${String(q).replace('.', ',')} ${it.unidade || ''}/ha no "${x.nome}". Confira esse talhão.`); }); }
        if (p && fam && fam !== p.unid) { avisos.push(`${p.nome}: na imagem a dose está em ${it.unidade} e no estoque ele é controlado em ${p.unid}. Digite a dose.`); linhas.add({ produtoId: p.id, unid: p.unid, dose: '' }); return; }
        if (!p) avisos.push(`"${it.descricao}" (${bruto ? String(bruto).replace('.', ',') + ' ' + (it.unidade || '') + '/ha' : 'dose por talhão'}) não está no estoque: escolha o produto na linha vazia.`);
        linhas.add(p ? { produtoId: p.id, unid: p.unid, dose: d || '', ...(pl ? { pl } : {}) } : { produtoId: '', solta: true, unid: fam || 'L', dose: d || '', ...(pl ? { pl } : {}) });
      });
      av.innerHTML = `<p class="aviso-ia">🤖 Preenchi pela imagem. <b>Confira lotes, produtos e doses antes de lançar.</b></p>${avisos.length ? `<p class="aviso-ia">${avisos.map(esc).join('<br>')}</p>` : ''}`;
      nomesDatas = ''; atualiza();
    }
    form.addEventListener('input', atualiza); form.addEventListener('change', atualiza); atualiza();
  }

  function cancelar(id) {
    const r = S.recs.find((x) => x.id === id); if (!r || !isAdmin()) return;
    if (!confirm(`Cancelar a recomendação do ${r.talhao} (${dataBR(r.data)})?\n\nEla sai da lista do operador. O estoque não muda.`)) return;
    const b = novoLote(); b.delete(dc('recomendacoes', id)); gravar(b, 'Recomendação cancelada', 'Não cancelou: este lote já foi concluído ou você não tem permissão');
  }

  // ---------- Feito: perguntas que vão abrindo conforme a resposta ----------
  // 1) foi feito em mais algum talhão?  2) foi acrescentado produto (em cada talhão)?  3) alguma observação?
  // op (opcional): aplicação iniciada/finalizada com foto que está sendo concluída por esta recomendação
  function concluir(id, op = null) {
    const r = S.recs.find((x) => x.id === id); if (!r || !podeLancar()) return;
    const iguais = mesmaCalda(r).filter((x) => x.id !== id); // outros lotes esperando a mesma aplicação
    const pergunta = (k, txt, dentro) => `<div class="rec-perg" data-perg="${k}" hidden><b>${txt}</b><div class="rec-sn"><button type="button" data-resp="nao">Não</button><button type="button" data-resp="sim">Sim</button></div><div data-abre hidden>${dentro}</div></div>`;
    const { form } = modal('✅ Aplicação feita – ' + esc(r.talhao), `
      <p><b>${esc(r.titulo || 'Aplicação')}</b></p>
      <div class="dupla"><label>Data em que foi feita<input type="date" name="data" value="${op?.data || hoje()}" max="${hoje()}" required></label>
      <label>Área do ${esc(r.talhao)} (ha)<input name="area" inputmode="decimal" value="${numBR(r.area)}" required></label></div>
      ${pergunta('talhao', 'Foi feito em mais algum outro talhão?', blocoTalhoes([]))}
      ${pergunta('produto', 'Foi acrescentado algum produto?', '<div data-rec-porlote></div>')}
      ${pergunta('obs', 'Tem alguma observação?', '<textarea name="obs" rows="2" aria-label="Observação" placeholder="Ex.: parou por chuva, terminou de manhã"></textarea>')}
      <div data-rec-resumo></div>
      <button class="btn primario largo rec-concluir" hidden>Concluir aplicação</button>`, (f) => {
      if (Object.values(resp).some((x) => !x)) { toast('Responda as perguntas', 'erro'); return false; }
      const ts = feitos(); const data = f.get('data');
      if (resp.talhao === 'sim' && ts.length < 2) { toast('Marque o outro talhão ou responda Não', 'erro'); return false; }
      const semArea = ts.find((t) => !(t.area > 0)); if (semArea) { toast(`Informe a área aplicada em ${semArea.nome}`, 'erro'); return false; }
      const extras = {}; let nExtras = 0;
      if (resp.produto === 'sim') { for (const t of ts) { const x = porLote.get(t.nome).linhas.ler(true); if (!x) return false; extras[t.nome] = x; nExtras += x.length; }
        if (!nExtras) { toast('Escolha o produto acrescentado ou responda Não', 'erro'); return false; } }
      const registros = ts.map((t) => ({ t, itens: itensDe(t, extras[t.nome] || []) }));
      const semCad = registros[0].itens.filter((it) => !prodPorId(it.produtoId));
      if (semCad.length) { toast('Produto fora do cadastro: ' + semCad.map((x) => x.produtoNome).join(', ') + '. Avise o administrador.', 'erro'); return false; }
      if (registros.reduce((a, x) => a + x.itens.length + 2, 0) > 400) { toast('Muitos talhões de uma vez. Conclua em duas partes.', 'erro'); return false; }
      const baixa = {}; registros.forEach((x) => x.itens.forEach((it) => { baixa[it.produtoId] = mil((baixa[it.produtoId] || 0) + it.consumo); }));
      const ids = Object.keys(baixa);
      const perto = registros.map(({ t, itens }) => S.aplic.find((a) => a.talhao === t.nome && Math.abs((new Date(a.data) - new Date(data)) / 86400000) <= 2 && (a.itens || []).some((it) => itens.some((x) => x.produtoId === it.produtoId)))).filter(Boolean);
      if (perto.length && !confirm(`Já existe aplicação lançada com produto igual em: ${perto.map((a) => `${a.talhao} (${dataBR(a.data)})`).join(', ')}. Se for a mesma, o estoque vai baixar duas vezes.\n\nConcluir mesmo assim?`)) return false;
      const falta = ids.filter((p) => baixa[p] > (Number(prodPorId(p).qtd) || 0));
      if (falta.length && !confirm('O saldo no app é menor que o usado em: ' + falta.map((p) => prodPorId(p).nome).join(', ') + '.\n\nConcluir mesmo assim?')) return false;
      const obsOp = resp.obs === 'sim' ? (f.get('obs') || '').trim() : ''; const operador = r.operador || quem().usuarioNome;
      const b = novoLote();
      registros.forEach(({ t, itens }, i) => {
        const opAqui = i === 0 ? op : null; const rec = i === 0 ? r : iguais.find((x) => x.talhao === t.nome); const aref = novoDoc(col('aplicacoes'));
        b.set(aref, { data, talhao: t.nome, area: t.area, maquina: r.maquina || op?.maquina || '', vazao: r.vazao || null, operador, obs: [r.titulo, opAqui?.obs, obsOp, rec ? '' : `mesma recomendação do ${r.talhao}`].filter(Boolean).join(' · '), itens,
          ...(rec ? { recomendacaoId: rec.id } : { recomendacaoOrigem: id }), ...(opAqui ? { operacaoId: op.id } : {}), ...quem(), criadoEm: serverTimestamp() });
        itens.forEach((it) => b.set(novoDoc(col('movimentos')), { tipo: 'aplicacao', aplicacaoId: aref.id, produtoId: it.produtoId, produtoNome: it.produtoNome, unid: it.unid, qtd: it.consumo, data, talhao: t.nome,
          obs: `${doseTxt(it.dose, it.unid)}/ha em ${fmt(t.area, 2)} ha${it.extra ? ' (acrescentado)' : ''}`, ...quem(), criadoEm: serverTimestamp() }));
        // a regra do banco só aceita concluir o que ainda está pendente: se dois celulares concluírem, só o primeiro baixa o estoque
        if (rec) b.update(dc('recomendacoes', rec.id), { status: 'feita', aplicacaoId: aref.id, feitaEm: data, feitaPor: quem().usuarioNome, concluidaEm: serverTimestamp() });
        if (opAqui) b.update(dc('operacoes', op.id), { aplicacaoId: aref.id });
      });
      ids.forEach((p) => b.update(dc('produtos', p), { qtd: increment(-baixa[p]), atualizadoEm: serverTimestamp() }));
      aberta = null; const nomes = ts.map((t) => t.nome).join(', ');
      gravar(b, `${nomes} concluído${ts.length > 1 ? 's' : ''} – baixa de ${ids.length} produto(s)`, `${nomes}: já tinha sido concluído em outro celular ou foi cancelado. Esta conclusão não foi lançada.`);
    });
    const resp = { talhao: '', produto: '', obs: '' }; const ordem = ['talhao', 'produto', 'obs']; const porLote = new Map();
    const feitos = () => [{ nome: r.talhao, area: num(form.area.value) }, ...(resp.talhao === 'sim' ? talhoesMarcados(form) : [])];
    const itensDe = (t, extras) => [...r.itens.map(({ produtoId, produtoNome, unid, dose }) => ({ produtoId, produtoNome, unid, dose })), ...extras.map((x) => ({ ...x, extra: true }))].map((it) => ({ ...it, consumo: mil(it.dose * t.area) }));
    // um quadro de produtos para cada talhão marcado; desmarcar some com o quadro dele
    function quadros(ts) {
      const cx = form.querySelector('[data-rec-porlote]');
      [...porLote.keys()].filter((n) => !ts.some((t) => t.nome === n)).forEach((n) => { porLote.get(n).el.remove(); porLote.delete(n); });
      ts.forEach((t) => {
        if (porLote.has(t.nome)) return;
        const el = document.createElement('div'); el.className = 'rec-lote'; el.innerHTML = `<b>${esc(t.nome)}</b><div data-rec-itens></div><button type="button" class="btn mini-btn" data-rec-mais>➕ Acrescentar produto</button>`; cx.append(el);
        const linhas = linhasProduto(form, el.querySelector('[data-rec-itens]'), { pref: `x${(quadros.n = (quadros.n || 0) + 1)}_` });
        const mais = el.querySelector('[data-rec-mais]'); mais.onclick = () => { linhas.add(); mais.textContent = '➕ Acrescentar mais um'; atualiza(); };
        porLote.set(t.nome, { el, linhas });
      });
    }
    const atualiza = () => {
      const ts = feitos(); quadros(ts);
      ordem.forEach((k, i) => { const el = form.querySelector(`[data-perg="${k}"]`); el.hidden = i > 0 && !resp[ordem[i - 1]]; el.querySelector('[data-abre]').hidden = resp[k] !== 'sim';
        el.querySelectorAll('[data-resp]').forEach((b) => { b.classList.toggle('ativo', b.dataset.resp === resp[k]); b.setAttribute('aria-pressed', b.dataset.resp === resp[k]); }); });
      const fim = ordem.every((k) => resp[k]); form.querySelector('.rec-concluir').hidden = !fim;
      const tot = {}; ts.forEach((t) => { const l = porLote.get(t.nome).linhas; l.consumo([t]); if (!(t.area > 0)) return;
        itensDe(t, resp.produto === 'sim' ? l.ler() : []).forEach((it) => { const x = tot[it.produtoId] ||= { nome: it.produtoNome, unid: it.unid, q: 0, ex: [] }; x.q = mil(x.q + it.consumo); if (it.extra) x.ex.push(t.nome); }); });
      form.querySelector('[data-rec-resumo]').innerHTML = !fim ? '' : `<div class="rec-est"><b>Vai baixar do estoque</b><small>${ts.map((t) => `${esc(t.nome)} (${fmt(t.area, 2)} ha)`).join(' · ')}</small>${Object.values(tot).map((x) => `<div class="linha"><span>${esc(x.nome)}${x.ex.length ? `<small>acrescentado em ${esc([...new Set(x.ex)].join(', '))}</small>` : ''}</span><b>${fmt(x.q, 2)} ${esc(x.unid)}</b></div>`).join('')}</div>`;
    };
    form.querySelector('.ts-cab').innerHTML = '<b>Quais talhões?</b><small>Marque os que receberam esta mesma aplicação</small>';
    form.querySelectorAll('.ts-linha').forEach((el) => { const n = el.dataset.tsNome; if (n === r.talhao || n === 'Outro') return el.remove();
      const espera = iguais.find((x) => x.talhao === n) ? 'também está na sua lista: será concluído junto' : doTalhao(n).length ? 'tem outra recomendação esperando, que continua na lista' : '';
      if (espera) el.querySelector('label small').textContent += ' · ' + espera; });
    ligarTalhoes(form); form.querySelector('[data-ts-total]').hidden = true;
    form.querySelectorAll('[data-resp]').forEach((b) => b.onclick = () => { const k = b.closest('[data-perg]').dataset.perg; resp[k] = b.dataset.resp; atualiza();
      const prox = form.querySelector(resp[k] === 'sim' ? `[data-perg="${k}"]` : k === 'obs' ? '.rec-concluir' : `[data-perg="${ordem[ordem.indexOf(k) + 1]}"]`); prox?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); });
    form.addEventListener('input', atualiza); form.addEventListener('change', atualiza); atualiza();
  }

  function ligar(raiz) {
    raiz.querySelectorAll('[data-rec-nova]').forEach((b) => b.onclick = () => lancar());
    raiz.querySelectorAll('[data-rec-abrir]').forEach((b) => b.onclick = () => { aberta = b.getAttribute('aria-expanded') === 'true' ? '' : b.dataset.recAbrir; redesenhar(); });
    raiz.querySelectorAll('[data-rec-feito]').forEach((b) => b.onclick = () => concluir(b.dataset.recFeito));
    raiz.querySelectorAll('[data-rec-img]').forEach((b) => b.onclick = () => { const r = S.recs.find((x) => x.id === b.dataset.recImg); if (r) verImagem(doGrupo(r)); });
    raiz.querySelectorAll('[data-rec-mais-lote]').forEach((b) => b.onclick = () => lancar(null, b.dataset.recMaisLote));
    raiz.querySelectorAll('[data-rec-editar]').forEach((b) => b.onclick = () => lancar(b.dataset.recEditar));
    raiz.querySelectorAll('[data-rec-cancelar]').forEach((b) => b.onclick = () => cancelar(b.dataset.recCancelar));
  }
  // Aplicação concluída que foi excluída: o lote volta para a lista do operador
  const reabrir = (b, aplic) => { if (aplic.recomendacaoId) b.update(dc('recomendacoes', aplic.recomendacaoId), { status: 'pendente', aplicacaoId: '', feitaEm: '', feitaPor: '' }); };

  return { cartao, ligar, lancar, concluir, reabrir, doTalhao };
}
