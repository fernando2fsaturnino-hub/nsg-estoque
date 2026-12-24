// ===== Relatórios em PDF e CSV (Excel) =====
// Gera o arquivo e, no celular, abre o menu de compartilhar (salvar, WhatsApp, imprimir).
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

const VERDE = [46, 125, 50];

// jsPDF (fonte padrão) só escreve os caracteres do Windows-1252: troca o resto
const TROCA = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '⁹': '9', '⁸': '8', '≤': '<=', '≥': '>=', '→': '->', '✓': 'OK', '✔': 'OK' };
const CP1252 = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
function limpa(v) {
  const s = v === null || v === undefined ? '' : String(v);
  let o = '';
  for (const ch of s) {
    if (TROCA[ch]) o += TROCA[ch];
    else if (ch.charCodeAt(0) < 256 || CP1252.includes(ch)) o += ch;
    else if (/\p{Extended_Pictographic}/u.test(ch)) o += '';
    else o += '?';
  }
  return o.trim();
}

function nomeArquivo(titulo, ext) {
  const base = titulo.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const d = new Date(); const p = (n) => String(n).padStart(2, '0');
  return `${base}_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.${ext}`;
}

async function imagemBase64(url) {
  try {
    const r = await fetch(url); const b = await r.blob();
    return await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = () => ok(null); fr.readAsDataURL(b); });
  } catch { return null; }
}

function blobBase64(blob) {
  return new Promise((ok, erro) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.onerror = erro; fr.readAsDataURL(blob); });
}

// Entrega o arquivo: no app abre o "Compartilhar"; no navegador, baixa.
export async function entregar(blob, arquivo, titulo, ehApp) {
  if (ehApp) {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const { Share } = await import('@capacitor/share');
    const data = await blobBase64(blob);
    const r = await Filesystem.writeFile({ path: arquivo, data, directory: Directory.Cache });
    await Share.share({ title: titulo, dialogTitle: 'Salvar, enviar ou imprimir', files: [r.uri] });
    return;
  }
  try {
    const f = new File([blob], arquivo, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [f] }) && /iPhone|iPad|Android/i.test(navigator.userAgent)) { await navigator.share({ files: [f], title: titulo }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = arquivo; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// rel = { titulo, subtitulo, colunas:[{t, k, num?, casas?, larg?}], linhas:[{...}], totais?:[[rotulo, valor]] , resumo?: {titulo, colunas, linhas} }
function valorCSV(v, c) {
  if (v === null || v === undefined || v === '') return '';
  if (c.num && typeof v === 'number') return v.toFixed(c.casas ?? 2).replace('.', ',');
  const s = String(v).replace(/\r?\n/g, ' ');
  return /[;"]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function tabelaCSV(colunas, linhas) {
  return [colunas.map((c) => valorCSV(c.t, {})).join(';'), ...linhas.map((l) => colunas.map((c) => valorCSV(l[c.k], c)).join(';'))].join('\r\n');
}

export async function gerarCSV(rel, fazenda, ehApp) {
  let txt = `${fazenda.nome} – ${rel.titulo}\r\n${rel.subtitulo || ''}\r\nGerado em ${new Date().toLocaleString('pt-BR')}\r\n\r\n`;
  txt += tabelaCSV(rel.colunas, rel.linhas);
  if (rel.totais?.length) txt += '\r\n\r\n' + rel.totais.map(([a, b]) => `${a};${b}`).join('\r\n');
  (rel.resumos || (rel.resumo ? [rel.resumo] : [])).forEach((r) => { txt += `\r\n\r\n${r.titulo}\r\n` + tabelaCSV(r.colunas, r.linhas); });
  const blob = new Blob(['﻿' + txt], { type: 'text/csv;charset=utf-8' }); // BOM: o Excel abre com acentos certos
  await entregar(blob, nomeArquivo(rel.titulo, 'csv'), rel.titulo, ehApp);
}

function fmtCel(v, c) {
  if (v === null || v === undefined || v === '') return '';
  if (c.num && typeof v === 'number') return v.toLocaleString('pt-BR', { minimumFractionDigits: c.casas ?? 2, maximumFractionDigits: c.casas ?? 2 });
  return limpa(v);
}

export async function gerarPDF(rel, fazenda, ehApp) {
  const paisagem = rel.colunas.length > 6;
  const doc = new jsPDF({ orientation: paisagem ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth(); const H = doc.internal.pageSize.getHeight();
  const [logoF, logoA] = await Promise.all([imagemBase64('./logo-fazenda.png'), imagemBase64('./logo-agrosatur.png')]);
  const cab = () => {
    if (logoF) { const p = doc.getImageProperties(logoF); const h = 16; doc.addImage(logoF, 'PNG', 12, 8, h * p.width / p.height, h); }
    if (logoA) { const p = doc.getImageProperties(logoA); const h = 12; const w = h * p.width / p.height; doc.addImage(logoA, 'PNG', W - 12 - w, 10, w, h); }
    doc.setDrawColor(...VERDE); doc.setLineWidth(0.6); doc.line(12, 27, W - 12, 27);
  };
  cab();
  doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(30, 60, 30);
  doc.text(limpa(rel.titulo), 12, 35);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(90);
  doc.text(limpa(`${fazenda.nome} – ${fazenda.local} · Proprietário: ${fazenda.proprietario}`), 12, 41);
  if (rel.subtitulo) doc.text(limpa(rel.subtitulo), 12, 46);
  const tab = (colunas, linhas, y, titulo) => {
    if (titulo) { doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(30, 60, 30); doc.text(limpa(titulo), 12, y); y += 3; }
    autoTable(doc, {
      startY: y, margin: { left: 12, right: 12, top: 32, bottom: 16 },
      head: [colunas.map((c) => limpa(c.t))],
      body: linhas.map((l) => colunas.map((c) => fmtCel(l[c.k], c))),
      styles: { font: 'helvetica', fontSize: paisagem ? 7.5 : 8.5, cellPadding: 1.6, overflow: 'linebreak', valign: 'middle' },
      headStyles: { fillColor: VERDE, textColor: 255, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [244, 248, 243] },
      columnStyles: Object.fromEntries(colunas.map((c, i) => [i, { halign: c.num ? 'right' : 'left', ...(c.larg ? { cellWidth: c.larg } : {}) }])),
      didParseCell: (d) => { if (d.section === 'body' && linhas[d.row.index]?._grupo) { d.cell.styles.fontStyle = 'bold'; d.cell.styles.fillColor = [225, 236, 222]; } },
      willDrawPage: (d) => { if (d.pageNumber > 1) cab(); }
    });
    return doc.lastAutoTable.finalY;
  };
  let y = tab(rel.colunas, rel.linhas, rel.subtitulo ? 51 : 47);
  if (rel.totais?.length) {
    y += 6; if (y > H - 30) { doc.addPage(); cab(); y = 36; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(30, 60, 30);
    rel.totais.forEach(([a, b]) => { doc.text(limpa(`${a}: ${b}`), 12, y); y += 5.5; });
  }
  (rel.resumos || (rel.resumo ? [rel.resumo] : [])).forEach((r) => { y += 8; if (y > H - 40) { doc.addPage(); cab(); y = 36; } y = tab(r.colunas, r.linhas, y, r.titulo); });
  const n = doc.getNumberOfPages(); const gerado = new Date().toLocaleString('pt-BR');
  for (let i = 1; i <= n; i++) {
    doc.setPage(i); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(120);
    doc.text(limpa(`${fazenda.responsavel} · Gerado em ${gerado}`), 12, H - 8);
    doc.text(`Página ${i} de ${n}`, W - 12, H - 8, { align: 'right' });
  }
  await entregar(doc.output('blob'), nomeArquivo(rel.titulo, 'pdf'), rel.titulo, ehApp);
}
