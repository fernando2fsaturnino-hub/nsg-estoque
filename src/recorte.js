// Recorte de foto antes da leitura: o usuário arrasta o retângulo (ou os cantos) para pegar só o trecho que interessa.
// recortarFoto(file) -> Promise<File|null>  (null = cancelou; devolve o próprio arquivo se escolher "foto inteira")

export function recortarFoto(file, { titulo = '✂️ Recortar a foto', dica = 'Arraste os cantos ou o retângulo para deixar só o trecho que importa.' } = {}) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
    img.onload = () => {
      const m = document.createElement('div'); m.className = 'modal recorte-modal';
      m.innerHTML = `<div class="sheet"><div class="sheet-cab"><h3>${titulo}</h3><button class="x" type="button">✕</button></div>
        <p class="cinza-txt">${dica}</p>
        <div class="recorte-area"><canvas></canvas></div>
        <div class="dupla"><button class="btn" type="button" data-inteira>Usar foto inteira</button><button class="btn primario" type="button" data-ok>✂️ Usar recorte</button></div></div>`;
      document.body.appendChild(m);
      const cv = m.querySelector('canvas'); const ctx = cv.getContext('2d');
      const area = m.querySelector('.recorte-area');
      const maxW = Math.min(area.clientWidth || 340, 900); const maxH = Math.min(window.innerHeight * 0.58, 900);
      const k = Math.min(maxW / img.width, maxH / img.height, 1);
      const W = Math.round(img.width * k); const H = Math.round(img.height * k);
      const dpr = window.devicePixelRatio || 1;
      cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px'; ctx.scale(dpr, dpr);
      let r = { x: W * 0.08, y: H * 0.08, w: W * 0.84, h: H * 0.84 };
      const MIN = 30; const HANDLE = 22;
      const desenha = () => {
        ctx.clearRect(0, 0, W, H); ctx.drawImage(img, 0, 0, W, H);
        ctx.fillStyle = 'rgba(0,0,0,0.5)';
        ctx.fillRect(0, 0, W, r.y); ctx.fillRect(0, r.y + r.h, W, H - r.y - r.h);
        ctx.fillRect(0, r.y, r.x, r.h); ctx.fillRect(r.x + r.w, r.y, W - r.x - r.w, r.h);
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.strokeRect(r.x, r.y, r.w, r.h);
        ctx.fillStyle = '#2e7d32';
        [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]].forEach(([x, y]) => { ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); });
      };
      desenha();
      let modo = null; let ini = null;
      const pos = (e) => { const b = cv.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
      const perto = (p, x, y) => Math.abs(p.x - x) < HANDLE && Math.abs(p.y - y) < HANDLE;
      cv.addEventListener('pointerdown', (e) => {
        const p = pos(e); cv.setPointerCapture(e.pointerId);
        if (perto(p, r.x, r.y)) modo = 'nw'; else if (perto(p, r.x + r.w, r.y)) modo = 'ne';
        else if (perto(p, r.x, r.y + r.h)) modo = 'sw'; else if (perto(p, r.x + r.w, r.y + r.h)) modo = 'se';
        else if (p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h) modo = 'move';
        else { modo = 'se'; r = { x: p.x, y: p.y, w: MIN, h: MIN }; }
        ini = { p, r: { ...r } }; e.preventDefault();
      });
      cv.addEventListener('pointermove', (e) => {
        if (!modo) return; const p = pos(e); const dx = p.x - ini.p.x; const dy = p.y - ini.p.y; const o = ini.r;
        let { x, y, w, h } = o;
        if (modo === 'move') { x = Math.max(0, Math.min(W - w, o.x + dx)); y = Math.max(0, Math.min(H - h, o.y + dy)); }
        if (modo.includes('w')) { x = Math.max(0, Math.min(o.x + o.w - MIN, o.x + dx)); w = o.x + o.w - x; }
        if (modo.includes('e') && modo !== 'move') { w = Math.max(MIN, Math.min(W - o.x, o.w + dx)); }
        if (modo.includes('n')) { y = Math.max(0, Math.min(o.y + o.h - MIN, o.y + dy)); h = o.y + o.h - y; }
        if (modo.includes('s')) { h = Math.max(MIN, Math.min(H - o.y, o.h + dy)); }
        r = { x, y, w, h }; desenha(); e.preventDefault();
      });
      const solta = () => { modo = null; };
      cv.addEventListener('pointerup', solta); cv.addEventListener('pointercancel', solta);
      const fim = (v) => { m.remove(); URL.revokeObjectURL(url); resolve(v); };
      m.querySelector('.x').onclick = () => fim(null);
      m.querySelector('[data-inteira]').onclick = () => fim(file);
      m.querySelector('[data-ok]').onclick = () => {
        const sx = r.x / k; const sy = r.y / k; const sw = r.w / k; const sh = r.h / k;
        const out = document.createElement('canvas'); out.width = Math.round(sw); out.height = Math.round(sh);
        out.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, out.width, out.height);
        out.toBlob((b) => fim(b ? new File([b], 'recorte.jpg', { type: 'image/jpeg' }) : file), 'image/jpeg', 0.92);
      };
    };
    img.src = url;
  });
}
