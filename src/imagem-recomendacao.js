// ===== Imagem da recomendação no modelo padrão da AgroSatur =====
// Desenha tudo no próprio celular (funciona sem internet) e devolve um PNG pronto para o WhatsApp.
const W = 860, M = 22, ESC = 1.6, FONTE = '"Liberation Sans", Arial, Helvetica, sans-serif';
const ESCURO = '#1b5e20', VERDE = '#2e7d32', LIMA = '#7cb342', CLARO = '#f0f5f0', CINZA = '#666666', PRETO = '#1a1a1a';
const nBR = (x, d) => Number(x).toLocaleString('pt-BR', { maximumFractionDigits: d });
const dataBR = (s) => (s ? s.split('-').reverse().join('/') : '');
export const doseTxt = (d, unid) => ((unid === 'L' || unid === 'kg') && d < 1 ? `${nBR(d * 1000, 1)} ${unid === 'L' ? 'mL' : 'g'}` : `${nBR(d, 3)} ${unid}`);
const vol = (x, unid) => `${nBR(x, x < 10 ? 2 : 1)} ${unid}`;
const carregar = (src) => new Promise((ok) => { if (!src) return ok(null); const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });

// tanques cheios e o que sobra para o último
export function dividirTanques(area, vazao, tanque) {
  if (!(area > 0 && vazao > 0 && tanque > 0)) return null;
  const ha = tanque / vazao; let cheios = Math.floor(area / ha + 1e-6); const resto = Math.round((area - cheios * ha) * 100) / 100;
  return { ha, cheios, resto: resto > 0.005 ? resto : 0 };
}

// d = { titulo, estagio, fazenda, proprietario, lotes:[{nome,area,data}], itens:[{nome,detalhe,unid,dose}], vazao, tanque, maquina, obs, logo, assinatura:[[esq],[dir]] }
export async function imagemRecomendacao(d) {
  const logo = await carregar(d.logo);
  const area = Math.round(d.lotes.reduce((a, l) => a + l.area, 0) * 100) / 100;
  const tq = dividirTanques(area, d.vazao, d.tanque);
  const cv = document.createElement('canvas'); let c = cv.getContext('2d');
  const f = (px, negrito) => { c.font = `${negrito ? 'bold ' : ''}${px}px ${FONTE}`; };
  const ret = (x, y, w, h, cor, r = 0) => { c.fillStyle = cor; c.beginPath(); if (r && c.roundRect) c.roundRect(x, y, w, h, r); else c.rect(x, y, w, h); c.fill(); };
  const txt = (t, x, y, px, cor = PRETO, neg = false, al = 'left') => { f(px, neg); c.fillStyle = cor; c.textAlign = al; c.fillText(t, x, y); };
  const quebrar = (t, larg, px, neg) => { f(px, neg); const out = [];
    String(t).split('\n').forEach((par) => { let l = ''; par.split(/\s+/).filter(Boolean).forEach((p) => { const n = l ? l + ' ' + p : p; if (l && c.measureText(n).width > larg) { out.push(l); l = p; } else l = n; }); if (l) out.push(l); }); return out; };
  const espaco = (t) => t.split('').join('\u200a\u200a');

  const desenhar = () => {
    let y = M;
    // cabeçalho
    if (logo) { let h = 100, w = h * logo.width / logo.height; if (w > 330) { w = 330; h = w * logo.height / logo.width; } c.drawImage(logo, M, y + (100 - h) / 2, w, h); }
    txt(espaco('RECOMENDAÇÃO TÉCNICA'), W - M, y + 14, 12, CINZA, false, 'right');
    const tits = quebrar(d.titulo, 470, 30, true); let yt = y + 46;
    tits.forEach((t) => { txt(t, W - M, yt, 30, ESCURO, true, 'right'); yt += 34; });
    let pil = [d.lotes.length > 3 ? `${d.lotes.length} LOTES` : d.lotes.map((l) => l.nome).join(' · '), d.estagio ? 'ESTÁGIO ' + d.estagio : ''].filter(Boolean).join(' · ').toUpperCase();
    f(14, true); while (c.measureText(pil).width > 460) pil = pil.slice(0, -2).trimEnd() + '…';
    const pw = c.measureText(pil).width + 28; ret(W - M - pw, yt - 22, pw, 27, LIMA, 14); txt(pil, W - M - 14, yt - 4, 14, '#fff', true, 'right');
    y = Math.max(y + 100, yt + 5) + 18;

    // fazenda, data, área
    const caixa = (x, w, rot, linhas) => { const ls = linhas.flatMap((l) => quebrar(l, w - 34, 18, true)); const h = 32 + ls.length * 25; return { h, pinta: (alt) => { ret(x, y, w, alt, CLARO); ret(x, y, 6, alt, VERDE); txt(espaco(rot), x + 22, y + 21, 12, CINZA); ls.forEach((l, i) => txt(l, x + 22, y + 44 + i * 25, 18, PRETO, true)); } }; };
    const datas = [...new Set(d.lotes.map((l) => l.data))]; const cheia = W - 2 * M; const w1 = Math.round((cheia - 14) * 2 / 3);
    const a = caixa(M, w1, 'FAZENDA', [[d.fazenda, d.proprietario].filter(Boolean).join(' – ')]);
    const b = caixa(M + w1 + 14, cheia - 14 - w1, 'DATA', [datas.length === 1 ? dataBR(datas[0]) : 'Conforme o lote']);
    let h = Math.max(a.h, b.h); a.pinta(h); b.pinta(h); y += h + 14;
    const rotLote = (l) => `${l.nome} (${nBR(l.area, 2)} ha${datas.length > 1 ? ', ' + dataBR(l.data).slice(0, 5) : ''})`;
    const la = [d.lotes.length > 1 ? d.lotes.map(rotLote).join(' · ') : `${d.lotes[0].nome}: ${nBR(area, 2)} ha`]; if (d.lotes.length > 1) la.push(`Total: ${nBR(area, 2)} ha`);
    if (tq) la.push(`${d.maquina || 'Pulverizador'} (${nBR(d.tanque, 0)} L / ${nBR(tq.ha, 1)} ha · ${nBR(d.vazao, 1)} L/ha)`); else if (d.maquina) la.push(d.maquina);
    const e = caixa(M, cheia, 'ÁREA', la); e.pinta(e.h); y += e.h;

    const secao = (t) => { y += 44; txt(t, M, y, 20, VERDE, true); ret(M, y + 9, cheia, 3, VERDE); y += 24; };
    // tabela genérica: colunas numéricas à direita, a do nome pega o que sobra
    const tabela = (ordem, cols, linhas, ultima) => {
      const wc = cols.length > 4 ? 92 : cols.length > 3 ? 108 : 125; const w0 = ordem ? 72 : 0; const wn = cheia - w0 - cols.length * wc;
      const cabs = cols.map((t) => t.split('\n').flatMap((p) => quebrar(p, wc - 12, 13, true))); const hc = 22 + Math.max(1, ...cabs.map((x) => x.length)) * 16;
      ret(M, y, cheia, hc, ESCURO); const cy = (n) => y + hc / 2 - (n - 1) * 8 + 5;
      if (ordem) txt('ORDEM', M + 10, cy(1), 13, '#fff', true); txt('PRODUTO', M + w0 + 10, cy(1), 13, '#fff', true);
      cabs.forEach((ls, i) => ls.forEach((l, k) => txt(l, M + w0 + wn + (i + 1) * wc - 10, cy(ls.length) + k * 16, 13, '#fff', true, 'right'))); y += hc;
      [...linhas, ...(ultima ? [ultima] : [])].forEach((l, i) => {
        const calda = l === ultima; const ns = quebrar(l.nome, wn - 20, 17, calda); const ds = l.detalhe ? quebrar(l.detalhe, wn - 20, 13) : []; const hl = 18 + ns.length * 20 + ds.length * 17;
        if (i % 2) ret(M, y, cheia, hl, CLARO); ret(M, y + hl - 1, cheia, 1, '#dddddd'); const meio = y + hl / 2 + 6;
        if (ordem && !calda) { c.fillStyle = LIMA; c.beginPath(); c.arc(M + 36, y + hl / 2, 14, 0, 7); c.fill(); txt(String(i + 1), M + 36, y + hl / 2 + 5, 14, '#fff', true, 'center'); }
        ns.forEach((t, k) => txt(t, M + w0 + 10, y + 25 + k * 20, 17, PRETO, calda)); ds.forEach((t, k) => txt(t, M + w0 + 10, y + 25 + ns.length * 20 - 1 + k * 17, 13, CINZA));
        l.vals.forEach((v, k) => { const fim = k === l.vals.length - 1; let px = 17; f(px, fim); while (px > 12 && c.measureText(v).width > wc - 12) { px--; f(px, fim); } txt(v, M + w0 + wn + (k + 1) * wc - 10, meio, px, fim ? ESCURO : PRETO, fim, 'right'); });
        y += hl;
      });
    };
    const partes = []; // [título da coluna, hectares]
    if (tq && tq.cheios) { partes.push([`TANQUE CHEIO\n(${nBR(tq.ha, 1)} ha)`, tq.ha]); if (tq.resto) partes.push([`ÚLTIMO TANQUE\n(${nBR(tq.resto, 2)} ha)`, tq.resto]); }
    partes.push([`TOTAL\n(${nBR(area, 2)} ha)`, area]);
    const caldas = (v, l = false) => (d.vazao ? { nome: 'Volume de calda', vals: [...(l ? [] : [`${nBR(d.vazao, 1)} L`]), ...v.map((x) => `${nBR(d.vazao * x, 0)} L`)] } : null);
    secao('PRODUTOS E DOSES: ORDEM DE MISTURA');
    tabela(true, ['DOSE / ha', ...partes.map((p) => p[0])], d.itens.map((i) => ({ nome: i.nome, detalhe: i.detalhe, vals: [doseTxt(i.dose, i.unid), ...partes.map((p) => vol(i.dose * p[1], i.unid))] })), caldas(partes.map((p) => p[1])));
    // quantidades por lote, de 4 em 4 para caber
    if (d.lotes.length > 1) for (let k = 0; k < d.lotes.length; k += 4) { const g = d.lotes.slice(k, k + 4);
      if (!k) secao('QUANTIDADES POR LOTE'); else y += 14;
      tabela(false, g.map((l) => `${l.nome.toUpperCase()}\n(${nBR(l.area, 2)} ha)`), d.itens.map((i) => ({ nome: i.nome, vals: g.map((l) => vol(i.dose * l.area, i.unid)) })), caldas(g.map((l) => l.area), true)); }

    secao('ORIENTAÇÕES DE PREPARO');
    const orient = ['Encher o tanque com metade da água, ligar o agitador e adicionar um produto por vez, na ordem da tabela.'];
    if (tq) orient.push(tq.cheios ? `${tq.cheios} tanque${tq.cheios > 1 ? 's' : ''} cheio${tq.cheios > 1 ? 's' : ''} (${nBR(tq.cheios * tq.ha, 1)} ha)${tq.resto ? ` + 1 parcial de ${nBR(tq.resto, 2)} ha (${nBR(tq.resto * d.vazao, 0)} L)` : ''}${d.lotes.length > 1 && datas.length === 1 ? ', fazendo os lotes em sequência' : ''}.` : `1 tanque parcial de ${nBR(area, 2)} ha (${nBR(area * d.vazao, 0)} L).`);
    orient.push('Aplicar toda a calda no mesmo dia. Não deixar calda parada no tanque.', ...String(d.obs || '').split('\n').map((x) => x.trim()).filter(Boolean));
    orient.forEach((o) => { const ls = quebrar(o, cheia - 26, 16); c.fillStyle = PRETO; c.beginPath(); c.arc(M + 9, y + 10, 3, 0, 7); c.fill(); ls.forEach((l, i) => txt(l, M + 22, y + 16 + i * 20, 16)); y += ls.length * 20 + 7; }); y -= 4;

    secao('CONDIÇÕES DE APLICAÇÃO'); const w3 = (cheia - 24) / 3;
    [['VENTO', 'até 12–13 km/h', 'máximo 15 km/h'], ['TEMPERATURA', 'até 33 °C', 'máximo 35 °C'], ['SEM CHUVA APÓS', '4 a 6 horas', 'mínimo 2 a 3 horas']].forEach(([p, q, r], i) => { const x = M + i * (w3 + 12), m = x + w3 / 2; ret(x, y, w3, 88, ESCURO, 6); txt(p, m, y + 25, 14, '#fff', false, 'center'); txt(q, m, y + 51, 21, '#fff', true, 'center'); txt(r, m, y + 74, 14, '#fff', false, 'center'); }); y += 88;

    if (d.vazao) {
      secao('TESTE DE GARRAFA (2 L de calda – mesma ordem)'); const w2 = (cheia - 12) / 2;
      d.itens.forEach((i, k) => { const x = M + (k % 2) * (w2 + 12), yy = y + Math.floor(k / 2) * 43; c.strokeStyle = '#cccccc'; c.lineWidth = 1; c.strokeRect(x, yy, w2, 35);
        const g = i.dose * 2 / d.vazao; const v = i.unid === 'L' || i.unid === 'kg' ? `${nBR(g * 1000, 1)} ${i.unid === 'L' ? 'mL' : 'g'}` : `${nBR(g, 3)} ${i.unid}`;
        let nm = `${k + 1}. ${i.curto || i.nome}`; f(16); while (c.measureText(nm).width > w2 - 110) nm = nm.slice(0, -2).trimEnd() + '…'; txt(nm, x + 12, yy + 23, 16); txt(v, x + w2 - 12, yy + 23, 16, PRETO, true, 'right'); });
      y += Math.ceil(d.itens.length / 2) * 43 + 6;
      const av = quebrar(`Proporções para a vazão de ${nBR(d.vazao, 1)} L/ha. Agitar e deixar em repouso por 15–20 min. Se formar grumos, borra, separação de fases ou entupir: NÃO PROSSEGUIR e comunicar o responsável técnico.`, cheia - 38, 15);
      ret(M, y, cheia, av.length * 22 + 22, '#fff8e1'); ret(M, y, 6, av.length * 22 + 22, '#f9a825'); av.forEach((l, i) => txt(l, M + 22, y + 27 + i * 22, 15)); y += av.length * 22 + 22;
    }
    y += 22; ret(M, y, cheia, 3, VERDE); y += 28;
    const [esq, dir] = d.assinatura; esq.forEach((t, i) => txt(t, M, y + i * 21, 16, i ? PRETO : VERDE, !i)); (dir || []).forEach((t, i) => txt(t, W - M, y + i * 21, 16, PRETO, false, 'right'));
    return y + Math.max(esq.length, (dir || []).length) * 21 + 4;
  };
  cv.width = 10; cv.height = 10; const alt = Math.ceil(desenhar()); // 1ª passada só mede a altura
  cv.width = Math.round(W * ESC); cv.height = Math.round(alt * ESC); c = cv.getContext('2d');
  c.scale(ESC, ESC); c.fillStyle = '#fff'; c.fillRect(0, 0, W, alt); desenhar();
  return new Promise((ok, nao) => cv.toBlob((x) => (x ? ok(x) : nao(new Error('imagem'))), 'image/png'));
}
