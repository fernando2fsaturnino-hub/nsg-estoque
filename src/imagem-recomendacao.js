// ===== Imagem da recomendação no modelo padrão da AgroSatur (modelo definido em 23/12/2026) =====
// Desenha tudo no próprio celular (funciona sem internet) e devolve um PNG pronto para o WhatsApp.
// Cada produto tem a dose de cada talhão: pode mudar de um para outro ou só ir em alguns.
const W = 634, M = 29, ESC = 2.2, FONTE = '"Liberation Sans", Arial, Helvetica, sans-serif';
const ESCURO = '#1b5e20', VERDE = '#2e7d32', LIMA = '#7cb342', CLARO = '#f0f5f0', ZEBRA = '#f3f8f3', COLUNA = '#edf5ec', LINHA = '#dbe7da', CINZA = '#666666', PRETO = '#1a1a1a';
const nBR = (x, d, m = 0) => Number(x).toLocaleString('pt-BR', { maximumFractionDigits: d, minimumFractionDigits: m });
const dataBR = (s) => (s ? s.split('-').reverse().join('/') : '');
const pequena = (unid) => (unid === 'L' ? 'mL' : unid === 'kg' ? 'g' : '');
export const doseTxt = (d, unid) => (pequena(unid) && d < 1 ? `${nBR(d * 1000, 1)} ${pequena(unid)}` : `${nBR(d, 3)} ${unid}`);
// volumes: inteiro sem casas; quebrado com duas (11,25 kg); menos de 1 L ou kg em mL ou g para medir na proveta
const vol = (x, unid) => { const v = Math.round(x * 100) / 100; return pequena(unid) && x < 1 ? `${nBR(x * 1000, 0)} ${pequena(unid)}` : `${nBR(v, 2, Number.isInteger(v) ? 0 : 2)} ${unid}`; };
const calda = (x) => `${Math.abs(x - Math.round(x)) > 0.01 ? '≈ ' : ''}${nBR(x, 0)} L`;
const juntar = (ns) => (ns.length < 2 ? ns.join('') : ns.slice(0, -1).join(', ') + ' e ' + ns.at(-1));
// "Lote 1", "Lote 2" e "Sede 2" viram "Lotes 1, 2 e Sede 2"
const nomes = (ns) => { const l = ns.filter((n) => /^(lote|talhão) \S+$/i.test(n)); if (l.length < 2 || new Set(l.map((n) => n.split(' ')[0].toLowerCase())).size > 1) return juntar(ns);
  const p = l[0].split(' ')[0]; let i = 0; return juntar([...l, ...ns.filter((n) => !l.includes(n))].map((n) => (l.includes(n) ? (i++ ? n.split(' ')[1] : `${p}${/ão$/i.test(p) ? '' : 's'} ${n.split(' ')[1]}`) : n))).replace(/talhão /i, 'Talhões '); };
const carregar = (src) => new Promise((ok) => { if (!src) return ok(null); const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });

// tanques cheios e o que sobra para o último
export function dividirTanques(area, vazao, tanque) {
  if (!(area > 0 && vazao > 0 && tanque > 0)) return null;
  const ha = tanque / vazao; const cheios = Math.floor(area / ha + 1e-6); const resto = Math.round((area - cheios * ha) * 100) / 100;
  return { ha, cheios, resto: resto > 0.005 ? resto : 0 };
}

// d = { titulo, estagio, fazenda, proprietario, lotes:[{nome,area,data}], itens:[{nome,curto,detalhe,unid,doses:{lote:dose}}], vazao, tanque, maquina, obs, logo, assinatura:[[esq],[dir]] }
export async function imagemRecomendacao(d) {
  const logo = await carregar(d.logo);
  const area = Math.round(d.lotes.reduce((a, l) => a + l.area, 0) * 100) / 100; const varios = d.lotes.length > 1;
  const tq = dividirTanques(area, d.vazao, d.tanque); const porLote = d.lotes.map((l) => ({ l, t: dividirTanques(l.area, d.vazao, d.tanque) }));
  // coluna do tanque: cheio, ou o tanque único quando a área toda cabe em menos de um
  const unico = tq && !varios && !tq.cheios; const haCol = tq ? (unico ? area : tq.ha) : area;
  const itens = d.itens.map((it) => {
    const g = []; d.lotes.forEach((l) => { const dose = it.doses[l.nome] || 0; if (!dose) return; const x = g.find((y) => y.dose === dose); if (x) x.lotes.push(l.nome); else g.push({ dose, lotes: [l.nome] }); });
    const n = g.reduce((a, x) => a + x.lotes.length, 0); return { ...it, g, parcial: n < d.lotes.length, onde: n < d.lotes.length ? nomes(g.flatMap((x) => x.lotes)) : '' };
  });
  const cv = document.createElement('canvas'); let c = cv.getContext('2d');
  const f = (px, neg) => { c.font = `${neg ? 'bold ' : ''}${px}px ${FONTE}`; };
  const ret = (x, y, w, h, cor, r = 0) => { c.fillStyle = cor; c.beginPath(); if (r && c.roundRect) c.roundRect(x, y, w, h, r); else c.rect(x, y, w, h); c.fill(); };
  const txt = (t, x, y, px, cor = PRETO, neg = false, al = 'left') => { f(px, neg); c.fillStyle = cor; c.textAlign = al; c.fillText(t, x, y); };
  const cabe = (t, larg, px, neg) => { f(px, neg); while (px > 7 && c.measureText(t).width > larg) { px -= 0.5; f(px, neg); } return px; };
  // aceita **negrito** e devolve linhas de pedaços [{t, b}]
  const quebrar = (t, larg, px, neg) => { const out = [];
    String(t).split('\n').forEach((par) => { let b = !!neg, l = [], w = 0, fimEsp = true; f(px); const esp = c.measureText(' ').width;
      par.split(/(\*\*)/).forEach((ped) => { if (ped === '**') { b = !b; return; } if (!ped) return; const cola = !fimEsp && !/^\s/.test(ped); fimEsp = /\s$/.test(ped);
        ped.split(/\s+/).filter(Boolean).forEach((p, i) => { f(px, b); const pw = c.measureText(p).width; const e = l.length && !(i === 0 && cola) ? esp : 0;
          if (l.length && w + e + pw > larg) { out.push(l); l = []; w = 0; } const x = l.length ? w + e : 0; l.push({ t: p, b, x }); w = x + pw; }); });
      if (l.length) out.push(l); }); return out; };
  const linhasT = (ls, x, y, px, alt, cor = PRETO) => ls.forEach((l, i) => l.forEach((p) => txt(p.t, x + p.x, y + i * alt, px, cor, p.b)));
  const espaco = (t) => t.split('').join('\u200a\u200a');
  const cheia = W - 2 * M, dir = W - M;

  const desenhar = () => {
    let y = 22;
    if (logo) { let h = 54, w = h * logo.width / logo.height; if (w > 170) { w = 170; h = w * logo.height / logo.width; } c.drawImage(logo, M, y + (54 - h) / 2, w, h); }
    txt(espaco('RECOMENDAÇÃO TÉCNICA'), dir, y + 9, 8.5, CINZA, false, 'right');
    let yt = y + 31; quebrar(d.titulo, 370, 21, true).forEach((l) => { txt(l.map((p) => p.t).join(' '), dir, yt, 21, ESCURO, true, 'right'); yt += 24; });
    let pil = [d.lotes.length > 4 ? `${d.lotes.length} talhões` : d.lotes.map((l) => l.nome).join(' · '), d.estagio ? 'Estágio ' + d.estagio : ''].filter(Boolean).join(' · ').toUpperCase();
    f(9, true); while (c.measureText(pil).width > 330) pil = pil.replace(/…$/, '').slice(0, -1).trimEnd() + '…';
    const pw = c.measureText(pil).width + 18; ret(dir - pw, yt - 17, pw, 15, LIMA, 7.5); txt(pil, dir - 9, yt - 6.3, 9, '#fff', true, 'right');
    y = Math.max(y + 54, yt - 2) + 13;

    const caixa = (x, w, rot, t) => { const ls = quebrar(t, w - 24, 11.5, true); const h = 21 + ls.length * 14; return { h, pinta: (alt) => { ret(x, y, w, alt, CLARO, 4); ret(x, y, 3.5, alt, VERDE, 2); txt(espaco(rot), x + 13, y + 13, 7.5, CINZA); linhasT(ls, x + 13, y + 26, 11.5, 14); } }; };
    const datas = [...new Set(d.lotes.map((l) => l.data))]; const w1 = Math.round((cheia - 9) * 0.675);
    const a = caixa(M, w1, 'FAZENDA', [d.fazenda, d.proprietario].filter(Boolean).join(' – ')); const b = caixa(M + w1 + 9, cheia - 9 - w1, 'DATA', datas.length === 1 ? dataBR(datas[0]) : 'Conforme o talhão');
    const h0 = Math.max(a.h, b.h); a.pinta(h0); b.pinta(h0); y += h0 + 6;
    const pulv = tq ? `${d.maquina || 'Pulverizador'} (${nBR(d.tanque, 0)} L / ${nBR(tq.ha, 1)} ha)` : d.maquina || '';
    const e = caixa(M, cheia, 'ÁREA', `${datas.length > 1 ? d.lotes.map((l) => `${l.nome} (${dataBR(l.data).slice(0, 5)})`).join(', ') : nomes(d.lotes.map((l) => l.nome))} – ${nBR(area, 2)} ha${pulv ? ' · ' + pulv : ''}`); e.pinta(e.h); y += e.h;

    const secao = (t) => { y += 24; txt(t, M, y, 13.5, VERDE); ret(M, y + 6.5, cheia, 1.5, VERDE); y += 16; };
    // ---- produtos e doses ----
    secao('PRODUTOS E DOSES — ORDEM DE MISTURA');
    const wt = 92; ret(M, y, cheia, 34, ESCURO); txt('ORDEM', M + 5, y + 20.5, 9, '#fff', true); txt('PRODUTO', M + 52, y + 20.5, 9, '#fff', true); txt('DOSE / ha', dir - wt - 6, y + 20.5, 9, '#fff', true, 'right');
    txt(!tq ? 'TOTAL' : unico ? 'TANQUE ÚNICO' : 'TANQUE CHEIO', dir - 6, y + 15, 9, '#fff', true, 'right'); txt(`${nBR(haCol, 1)} ha${d.vazao ? ` · ${nBR(haCol * d.vazao, 0)} L` : ''}`, dir - 6, y + 26, 9, '#fff', true, 'right'); y += 34;
    itens.forEach((it, i) => {
      const doses = it.g.map((g) => doseTxt(g.dose, it.unid) + (it.g.length > 1 ? ` (${nomes(g.lotes)})` : it.parcial ? ` (só ${it.onde})` : ''));
      f(11, true); const wd = Math.min(230, Math.max(...doses.map((t) => c.measureText(t).width))); const wn = cheia - 52 - wt - wd - 18;
      const ns = quebrar(it.nome, wn, 11, true), det = [it.detalhe, it.g.length > 1 ? 'dose por talhão' : '', it.parcial ? `SÓ ${it.onde}` : ''].filter(Boolean).join(' · '), ds = det ? quebrar(det, wn, 8.5) : [];
      const hl = Math.max(16 + ns.length * 12.5 + ds.length * 10 - 4, 12 + doses.length * 12); if (!(i % 2)) ret(M, y, cheia, hl, ZEBRA); ret(dir - wt, y, wt, hl, COLUNA); ret(M, y + hl - 0.7, cheia, 0.7, LINHA);
      c.fillStyle = LIMA; c.beginPath(); c.arc(M + 22.5, y + hl / 2, 9.5, 0, 7); c.fill(); txt(String(i + 1), M + 22.5, y + hl / 2 + 3.2, 9, '#fff', true, 'center');
      const y0 = y + (hl - ns.length * 12.5 - ds.length * 10) / 2 + 10; linhasT(ns, M + 52, y0, 11, 12.5); linhasT(ds, M + 52, y0 + ns.length * 12.5 - 2, 8.5, 10, CINZA);
      const yd = y + hl / 2 + 4 - (doses.length - 1) * 6; doses.forEach((t, k) => { txt(t, dir - wt - 6, yd + k * 12, cabe(t, 230, 11, true), PRETO, true, 'right'); txt(vol(it.g[k].dose * haCol, it.unid), dir - 6, yd + k * 12, 11, VERDE, true, 'right'); });
      y += hl;
    });

    // ---- quantidades por talhão (até 5 por tabela; o total vai na última) ----
    secao('QUANTIDADES POR TALHÃO');
    for (let k = 0; k < d.lotes.length; k += 5) { const g = d.lotes.slice(k, k + 5); const fim = varios && k + 5 >= d.lotes.length; const nc = g.length + (fim ? 1 : 0); const wc = Math.min(110, (cheia - 125) / nc); if (k) y += 9;
      const linha = (nome, vals, neg, i) => { ret(M, y, cheia, 24.5, i % 2 ? '#fff' : ZEBRA); ret(M, y + 23.8, cheia, 0.7, LINHA); const wn = cheia - nc * wc - 8; txt(nome, M + 5, y + 15.5, cabe(nome, wn, 10, neg), PRETO, neg);
        vals.forEach((v, j) => { const n = neg || (fim && j === nc - 1); txt(v, dir - (nc - 1 - j) * wc - 6, y + 15.5, cabe(v, wc - 8, 10, n), PRETO, n, 'right'); }); y += 24.5; };
      ret(M, y, cheia, 24, ESCURO); txt('Produto', M + 5, y + 15, 9, '#fff', true); [...g.map((l) => `${l.nome} · ${nBR(l.area, 2)} ha`), ...(fim ? [`Total · ${nBR(area, 2)} ha`] : [])].forEach((t, j) => txt(t, dir - (nc - 1 - j) * wc - 6, y + 15, cabe(t, wc - 7, 9, true), '#fff', true, 'right')); y += 24; let i = 0;
      if (d.vazao) linha('Volume de calda', [...g.map((l) => calda(l.area * d.vazao)), ...(fim ? [calda(area * d.vazao)] : [])], true, i++);
      itens.forEach((it) => linha(it.curto || it.nome, [...g.map((l) => (it.doses[l.nome] ? vol(it.doses[l.nome] * l.area, it.unid) : '—')), ...(fim ? [vol(d.lotes.reduce((s, l) => s + (it.doses[l.nome] || 0) * l.area, 0), it.unid)] : [])], false, i++)); }

    // ---- orientações ----
    secao('ORIENTAÇÕES DE PREPARO'); y -= 4; const cur = (it) => it.curto || it.nome;
    const ori = ['Encher o tanque com **metade da água**, ligar o agitador e adicionar **um produto por vez**, na ordem da tabela.'];
    itens.filter((it) => it.g.length > 1).forEach((it) => ori.push(`**${cur(it)} muda por talhão:** ${juntar(it.g.map((g) => `${doseTxt(g.dose, it.unid)}/ha (${nomes(g.lotes)})`))}. Conferir antes de montar cada tanque.`));
    const so = itens.filter((it) => it.parcial); if (so.length) ori.push(`${juntar(so.map((it) => `**${cur(it)}: só ${it.onde}**`))}. Nos demais talhões, montar a calda sem ${so.length > 1 ? 'esses produtos' : 'esse produto'}.`);
    if (unico) ori.push(`Um tanque só: **${calda(area * d.vazao)}** para os ${nBR(area, 2)} ha.`);
    else if (tq) { const div = (t) => [t.cheios ? `${t.cheios} cheio${t.cheios > 1 ? 's' : ''}` : '', t.resto ? `1 parcial de ${nBR(t.resto, 2)} ha (${calda(t.resto * d.vazao)})` : ''].filter(Boolean).join(' + ');
      ori.push(`Tanques: ${porLote.map(({ l, t }) => `${l.nome} – ${div(t)}`).join('; ')}.`); }
    ori.push(`${tq && !unico && porLote.some((x) => x.t.resto) ? 'No tanque parcial, multiplicar a dose/ha pelos hectares do tanque. ' : ''}Aplicar toda a calda no mesmo dia.`, ...String(d.obs || '').split('\n').map((x) => x.trim()).filter(Boolean));
    ori.forEach((o) => { const ls = quebrar(o, cheia - 18, 10); c.fillStyle = PRETO; c.beginPath(); c.arc(M + 6, y + 6.6, 1.6, 0, 7); c.fill(); linhasT(ls, M + 14, y + 10, 10, 13); y += ls.length * 13 + 3; }); y -= 5;

    secao('CONDIÇÕES DE APLICAÇÃO'); const w3 = (cheia - 18) / 3;
    [['VENTO', 'até 12–13 km/h', 'máximo 15 km/h'], ['TEMPERATURA', 'até 33 °C', 'máximo 35 °C'], ['SEM CHUVA APÓS', '4 a 6 horas', 'mínimo 2 a 3 horas']].forEach(([p, q, r], i) => { const x = M + i * (w3 + 9), m = x + w3 / 2; ret(x, y, w3, 63, ESCURO, 5); txt(espaco(p), m, y + 16, 7.5, '#dcebdc', false, 'center'); txt(q, m, y + 34, 15, '#fff', true, 'center'); txt(r, m, y + 51, 10, '#fff', false, 'center'); }); y += 63;

    if (d.vazao) {
      secao('TESTE DE GARRAFA (2 L de calda – mesma ordem)'); const w2 = (cheia - 5) / 2;
      itens.forEach((it, k) => { const x = M + (k % 2) * (w2 + 5), yy = y + Math.floor(k / 2) * 26; c.strokeStyle = '#d5ddd5'; c.lineWidth = 0.8; c.beginPath(); if (c.roundRect) c.roundRect(x, yy, w2, 21, 3); else c.rect(x, yy, w2, 21); c.stroke();
        const v = it.g.map((g) => { const q = g.dose * 2 / d.vazao; return pequena(it.unid) ? nBR(q * 1000, 1) : nBR(q, 3); }).join(' / ') + ' ' + (pequena(it.unid) || it.unid); const nm = `${k + 1}. ${cur(it)}${it.parcial ? ` (só ${it.onde})` : ''}`;
        txt(nm, x + 8, yy + 14, cabe(nm, w2 - 95, 9.5)); txt(v, x + w2 - 7, yy + 14, 9.5, PRETO, true, 'right'); });
      y += Math.ceil(itens.length / 2) * 26 + 2;
      const av = quebrar(`⚠ Proporções para a vazão de ${nBR(d.vazao, 1)} L/ha${tq ? ` (${nBR(d.tanque, 0)} L para ${nBR(tq.ha, 1)} ha)` : ''}. Agitar e deixar em repouso por 15–20 min. Se formar grumos, borra, separação de fases ou entupir: **não prosseguir** e comunicar o responsável técnico.`, cheia - 26, 10);
      const ha = av.length * 13 + 13; ret(M, y, cheia, ha, '#fff8e1', 4); ret(M, y, 3.5, ha, '#e0a010', 2); av.forEach((l, i) => l.forEach((p) => txt(p.t, M + 14 + p.x, y + 16 + i * 13, 10, p.b ? '#c62828' : PRETO, p.b))); y += ha;
    }
    y += 18; ret(M, y, cheia, 1.5, VERDE); y += 17; const [esq, di] = d.assinatura; esq.forEach((t, i) => txt(t, M, y + i * 12.5, 10, i ? PRETO : VERDE, !i)); (di || []).forEach((t, i) => txt(t, dir, y + i * 12.5, 10, PRETO, false, 'right'));
    return y + Math.max(esq.length, (di || []).length) * 12.5 + 12;
  };
  cv.width = 10; cv.height = 10; const alt = Math.ceil(desenhar()); // 1ª passada só mede a altura
  cv.width = Math.round(W * ESC); cv.height = Math.round(alt * ESC); c = cv.getContext('2d');
  c.scale(ESC, ESC); c.fillStyle = '#fff'; c.fillRect(0, 0, W, alt); desenhar();
  return new Promise((ok, nao) => cv.toBlob((x) => (x ? ok(x) : nao(new Error('imagem'))), 'image/png'));
}
