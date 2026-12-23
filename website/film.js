// Waters Edge Plumbing: build-to-finish scroll film.
// One continuous piece of footage, stored as still frames. Scrolling moves through the frames,
// scrolling back up plays it in reverse. No cuts.
(() => {
  const CLIPS = 11, PER = 80, TOTAL = CLIPS * PER;       // 11 linking clips, 80 frames each
  // scroll range over which each linking clip plays; between ranges the picture holds still
  const SEG = [[0.03, 0.13], [0.15, 0.225], [0.24, 0.325], [0.335, 0.405], [0.42, 0.51],
               [0.525, 0.60], [0.645, 0.73], [0.755, 0.815], [0.835, 0.885],
               [1.002, 1.028], [1.050, 1.096]];
  // After clip CUT the scene changes (laundry room to the driveway). That change happens while the
  // page is closed over the film and only the letters of the name are open: over SWAP the new
  // scene is faded in inside the letters.
  const CUT = 8, SWAP = [0.944, 0.952];
  // The last clip has two parts: the garage door rolls down (to DOOR_F of the clip), then day turns
  // to dusk. The door gets the first DOOR_S of the clip's scroll range, the light change the rest,
  // so the dusk comes in slowly as section 12 arrives.
  const DUSK = 10, DOOR_F = 0.425, DOOR_S = 0.36;
  // After the reviews card the picture fades to black; the closing card sits on black.
  const NIGHT = [1.150, 1.166];
  // Not every frame is stored. Where the camera is locked and the picture changes slowly (the build
  // stages, the dusk) only every 4th frame is kept and the ones in between are made by blending its
  // two neighbours. KEEP[k] lists the frames of clip k that are stored, BASE[k] is where they start
  // in the stored sequence, AT[k][i] is the place in KEEP[k] of the last stored frame at or before i.
  const KEEP = [], BASE = [], AT = [];
  let STORED = 0;
  for (let k = 0; k < CLIPS; k++) {
    const list = [], at = new Uint8Array(PER);
    for (let i = 0; i < PER; i++) {
      const keep = k < 4 ? i % 4 === 0 : k === DUSK ? i < 36 || i % 4 === 0 : true;
      if (keep) list.push(i);
      at[i] = list.length - 1;
    }
    KEEP.push(list); AT.push(at); BASE.push(STORED); STORED += list.length;
  }
  const canvas = document.getElementById('scene');
  const ctx = canvas.getContext('2d');
  const bar = document.querySelector('#load i'), barBox = document.getElementById('load');
  const clamp01 = v => Math.max(0, Math.min(1, v));
  const prog = (t, a, b) => clamp01((t - a) / (b - a));

  // ---- frames: load a coarse pass first so the whole film is scrubbable early, then fill in
  // stored frames sit four to a sheet (2 x 2): f/000.webp holds stored frames 0 to 3, and so on.
  const SHEETS = Math.ceil(STORED / 4), SLOTS = SHEETS * 4;
  const imgs = new Array(SLOTS), ready = new Uint8Array(SLOTS);
  let loaded = 0, dirty = true, want = 0;
  // Load every 8th sheet first so the whole film can be scrubbed early. After that, always fetch
  // the sheet closest to the part of the film on screen (ahead first), so where the visitor is
  // looking gets its full detail before the rest of the page does.
  const seen = new Uint8Array(SHEETS), coarse = [];
  for (let i = 0; i < SHEETS; i += 8) coarse.push(i);
  function pick() {
    while (coarse.length) { const n = coarse.shift(); if (!seen[n]) return n; }
    const c = want >> 2;
    for (let d = 0; d < SHEETS; d++) {
      if (c + d < SHEETS && !seen[c + d]) return c + d;
      if (c - d >= 0 && !seen[c - d]) return c - d;
    }
    return -1;
  }
  let active = 0;
  function pump() {
    while (active < 6) {
      const n = pick(); if (n < 0) return;
      seen[n] = 1;
      const im = new Image();
      active++;
      im.onload = im.onerror = () => {
        active--;
        if (im.naturalWidth) for (let k = 0; k < 4; k++) if (n * 4 + k < STORED) { imgs[n * 4 + k] = im; ready[n * 4 + k] = 1; }
        loaded += 4; bar.style.width = (100 * loaded / SLOTS).toFixed(1) + '%';
        if (loaded >= SLOTS) barBox.classList.add('done');
        dirty = true; pump();
      };
      im.src = 'f/' + String(n).padStart(3, '0') + '.webp';
    }
  }
  function nearest(i) {
    for (let d = 0; d < STORED; d++) {
      if (i - d >= 0 && ready[i - d]) return i - d;
      if (i + d < STORED && ready[i + d]) return i + d;
    }
    return -1;
  }
  // Which frame to show at scroll position t (a position in the full 80-frames-a-clip film, which
  // may fall between two frames). Each clip ends on (nearly) the picture the next
  // one starts on; over a clip's last few frames the next clip's first frame is faded in on top,
  // so the hand-over between clips cannot be seen. mix.over is that frame, mix.a its strength.
  const mix = { over: -1, a: 0 }, FADE = 0.09;
  function frameAt(t) {
    let f = 0; mix.over = -1; mix.a = 0;
    for (let k = 0; k < CLIPS; k++) {
      const last = k === CLIPS - 1;
      if (t >= SEG[k][1]) {
        f = last ? TOTAL - 1 : (k + 1) * PER;
        if (k === CUT && t < SWAP[1]) {
          f = (k + 1) * PER - 1;
          if (t > SWAP[0]) { mix.over = BASE[k + 1]; mix.a = prog(t, SWAP[0], SWAP[1]); }
          break;
        }
      } else {
        if (t > SEG[k][0]) {
          let p = prog(t, SEG[k][0], SEG[k][1]);
          if (k === DUSK) p = p < DOOR_S ? p * DOOR_F / DOOR_S : DOOR_F + (p - DOOR_S) * (1 - DOOR_F) / (1 - DOOR_S);
          f = Math.min((k + 1) * PER - 1, (k + p) * PER);
          if (!last && k !== CUT && p > 1 - FADE) { mix.over = BASE[k + 1]; mix.a = (p - (1 - FADE)) / FADE; }
        }
        break;
      }
    }
    return f;
  }

  // ---- drawing: cover the screen, keeping the subject clear of the text panel
  let W = 0, H = 0, shown = -1, night = 0;
  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    W = innerWidth; H = innerHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    dirty = true;
  }
  // Frames near the one on screen are cut out of their sheets and decoded ahead of time,
  // so scrolling never waits on a picture being unpacked.
  const cache = new Map(), pending = new Set();
  function cut(k) {                       // copy frame k out of its sheet onto a small canvas of its own
    const im = imgs[k], fw = im.naturalWidth / 2, fh = im.naturalHeight / 2;
    const c = document.createElement('canvas'); c.width = fw; c.height = fh;
    c.getContext('2d').drawImage(im, (k % 2) * fw, ((k % 4) >> 1) * fh, fw, fh, 0, 0, fw, fh);
    cache.set(k, c); if (k === want || k === spot.b) dirty = true;
  }
  function warm(j) {
    for (let k = j - 8; k <= j + 12; k++) {
      if (k < 0 || k >= STORED || !ready[k] || cache.has(k) || pending.has(k)) continue;
      const im = imgs[k];
      pending.add(k);
      (im.decode ? im.decode() : Promise.resolve()).then(() => cut(k), () => {}).finally(() => pending.delete(k));
    }
    if (cache.size > 48) for (const k of cache.keys()) {
      if (Math.abs(k - j) > 20 && k !== mix.over) cache.delete(k);
      if (cache.size <= 36) break;
    }
  }
  // Film position f to stored frames: a is the frame to draw, b (if any) the next stored frame
  // to blend over it with strength w.
  const spot = { a: 0, b: -1, w: 0 };
  function place(f) {
    const k = Math.min(CLIPS - 1, Math.floor(f / PER)), i = f - k * PER, list = KEEP[k];
    const n = AT[k][Math.min(PER - 1, Math.floor(i))], a = list[n], b = n + 1 < list.length ? list[n + 1] : a;
    spot.b = -1; spot.w = 0;
    if (b - a <= 1) spot.a = BASE[k] + (b > a && i - a >= 0.5 ? n + 1 : n);    // stored at full rate: nearest frame
    else { spot.a = BASE[k] + n; spot.b = BASE[k] + n + 1; spot.w = (i - a) / (b - a); }
  }
  function paint(j, alpha) {
    const cw = canvas.width, ch = canvas.height, c = cache.get(j), im = imgs[j];
    const fw = c ? c.width : im.naturalWidth / 2, fh = c ? c.height : im.naturalHeight / 2;
    const sc = Math.max(cw / fw, ch / fh), w = fw * sc, h = fh * sc;
    // wide screens: no crop to speak of. Phones: the picture is cropped at the sides, so each
    // panel can name the part to keep in view (data-focus, 0 = left edge, 1 = right edge).
    let x = (cw - w) * (W > 820 ? 0.62 : 0.5), y = (ch - h) * (W > 820 ? 0.5 : 0.35);
    if (W <= 820 && view.k > 0) {
      const fx = Math.max(cw - w, Math.min(0, cw / 2 - view.focus * w));
      x += (fx - x) * view.k;
    }
    ctx.globalAlpha = alpha;
    if (c) ctx.drawImage(c, x, y, w, h);
    else ctx.drawImage(im, (j % 2) * fw + 0.5, ((j % 4) >> 1) * fh + 0.5, fw - 1, fh - 1, x, y, w, h);
    ctx.globalAlpha = 1;
  }
  function draw(f) {
    place(f);
    const j = nearest(spot.a); if (j < 0) return;
    want = j; warm(j);
    paint(j, 1);
    if (j === spot.a && spot.b >= 0 && spot.w > 0.004 && ready[spot.b]) paint(spot.b, spot.w);
    if (mix.over >= 0 && ready[mix.over]) { warm(mix.over); paint(mix.over, mix.a); }
    if (night > 0) { ctx.globalAlpha = night; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.globalAlpha = 1; }
    shown = j;
  }

  // ---- scroll and text
  const panels = [...document.querySelectorAll('.panel')].map(el => ({ el, a: +el.dataset.from, b: +el.dataset.to,
    focus: +el.dataset.focus || 0 }));
  const view = { k: 0, focus: 0.5 };
  // a stage dot lights up a little before its jump point, or from data-at where that is given
  const railBtns = [...document.querySelectorAll('.rail button')].map(el => ({ el, go: +el.dataset.go, at: +el.dataset.at || 0 }));
  let target = 0, cur = -1;
  // The last stretch (pricing, then the name closing in) sits on one still picture, so it gets
  // more scroll room per unit of t than the film does: KNEE_S of the scroll covers the first KNEE_T.
  const KNEE_T = 0.885, KNEE_S = 0.654;
  const warp = u => u < KNEE_S ? u * KNEE_T / KNEE_S : KNEE_T + (u - KNEE_S) * (1 - KNEE_T) / (1 - KNEE_S);
  const unwarp = t => t < KNEE_T ? t * KNEE_S / KNEE_T : KNEE_S + (t - KNEE_T) * (1 - KNEE_S) / (1 - KNEE_T);
  // The film ends at T_END, on the closing card.
  const T_END = 1.176, U_END = unwarp(T_END), FILM_VH = Math.round(U_END * 2561);
  // The opening block (headline and booking form) is part of the page and scrolls away with it.
  // Where it is taller than the screen, the film waits ("lead") until its end has come into view.
  const intro = document.getElementById('intro'), track = document.getElementById('track');
  let lead = 0;
  function measure() {
    lead = Math.max(0, Math.round(intro.offsetHeight - innerHeight));
    track.style.height = 'calc(' + (FILM_VH + 100) + 'vh + ' + lead + 'px)';
  }
  const span = () => track.offsetHeight - innerHeight - lead;
  function readScroll() {
    const max = span(), y = scrollY - lead;
    target = warp(clamp01(max > 0 ? y / max : 0) * U_END);
  }
  const topFor = t => t <= 0 ? 0 : lead + Math.min(1, unwarp(t) / U_END) * span();
  function goTo(t) { scrollTo({ top: topFor(t), behavior: 'smooth' }); }
  document.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', e => { e.preventDefault(); goTo(+b.dataset.go); }));
  function updateText(t) {
    view.k = 0;
    for (const p of panels) {
      const edge = p.a >= KNEE_T ? 0.003 : 0.012;
      const o = Math.min(prog(t, p.a - edge, p.a + edge), 1 - prog(t, p.b - edge, p.b + edge));
      const v = p.b > T_END ? prog(t, p.a - edge, p.a + edge) : o;
      p.el.style.opacity = v.toFixed(3);
      p.el.style.visibility = v > 0.01 ? 'visible' : 'hidden';
      p.el.classList.toggle('on', v > 0.5);
      if (p.focus && v > 0) { view.k = v * v * (3 - 2 * v); view.focus = p.focus; }
    }
    let on = -1;
    railBtns.forEach((b, i) => {
      if (t >= (b.at || b.go - (b.go > KNEE_T ? 0.012 : 0.04))) on = i;
    });
    railBtns.forEach((b, i) => b.el.classList.toggle('on', i === on));
    // the stage dots wait until the opening block has scrolled away
    document.body.classList.toggle('story', t > 0.045);
  }
  // ---- name transition after the pricing card. The page colour closes in from the edges of the
  // screen until the film is left showing only inside the letters of the company name. Inside
  // the letters the scene changes to the driveway, then the page opens again the way it closed.
  // Built as one SVG: a page-coloured sheet with holes cut in it (the letters, plus the "windows"
  // that shrink while it closes in).
  const curtain = document.getElementById('curtain'), cover = document.getElementById('cover');
  const mAll = document.getElementById('mAll'), mWin = document.getElementById('mWin'), mText = document.getElementById('mText');
  const tagline = document.getElementById('tagline');
  const FX0 = 0.920, FX1 = 0.940, OP0 = 0.952, OP1 = 0.972;      // closes in over FX0..FX1, opens over OP0..OP1
  const ease = p => p * p * (3 - 2 * p);
  const NS = 'http://www.w3.org/2000/svg', FONT = '700 100px "Barlow Condensed","Arial Narrow",Impact,sans-serif';
  const box = { x: 0, y: 0, w: 0, h: 0, cols: 6 }, wins = [];
  function layoutName() {
    const lines = W > 820 ? ['WATERS EDGE', 'PLUMBING'] : ['WATERS', 'EDGE', 'PLUMBING'];
    const m = document.createElement('canvas').getContext('2d'); m.font = FONT;
    const CAP = 0.70;                                            // height of a capital letter, in ems
    let bw = Math.min(W * (W > 820 ? 0.80 : 0.86), 1500);
    const per = lines.map(l => m.measureText(l).width / 100);    // width of each line at 1px type
    const total = w => lines.reduce((a, l, i) => a + w / per[i] * CAP, 0) + (lines.length - 1) * w * 0.045;
    const room = H * (W > 820 ? 0.58 : 0.50);
    if (total(bw) > room) bw *= room / total(bw);
    const gap = bw * 0.045, x = (W - bw) / 2;
    let y = (H - total(bw)) / 2 - H * 0.02;
    box.x = x - bw * 0.03; box.y = y - bw * 0.03; box.w = bw * 1.06; box.h = total(bw) + bw * 0.06;
    box.cols = W > 820 ? 6 : 4;
    while (mText.firstChild) mText.firstChild.remove();
    lines.forEach((l, i) => {
      const fs = bw / per[i], t = document.createElementNS(NS, 'text');
      y += fs * CAP;
      t.setAttribute('x', x.toFixed(1)); t.setAttribute('y', y.toFixed(1)); t.setAttribute('font-size', fs.toFixed(1));
      t.setAttribute('textLength', bw.toFixed(1)); t.setAttribute('lengthAdjust', 'spacingAndGlyphs');
      t.textContent = l; mText.appendChild(t);
      y += gap;
    });
    curtain.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    for (const r of [mAll, cover]) { r.setAttribute('x', 0); r.setAttribute('y', -H * 2); r.setAttribute('width', W); r.setAttribute('height', H * 5); }
    while (mWin.firstChild) mWin.firstChild.remove();
    wins.length = 0;
    for (let i = 0; i <= box.cols; i++) { const r = document.createElementNS(NS, 'rect'); mWin.appendChild(r); wins.push(r); }
    tagline.style.top = (box.y + box.h + Math.max(10, H * 0.02)).toFixed(0) + 'px';
    dirty = true;
  }
  const setRect = (r, x, y, w, h) => { r.setAttribute('x', x.toFixed(1)); r.setAttribute('y', y.toFixed(1));
    r.setAttribute('width', Math.max(0, w).toFixed(1)); r.setAttribute('height', Math.max(0, h).toFixed(1)); };
  function updateFx(t) {
    const on = t > FX0 && t < OP1;
    curtain.style.visibility = on ? 'visible' : 'hidden';
    tagline.style.visibility = on && t > FX1 - 0.004 && t < OP0 + 0.004 ? 'visible' : 'hidden';
    if (!on) return;
    const b = t < OP0 ? prog(t, FX0, FX1) : 1 - prog(t, OP0, OP1), SPLIT = 0.56;
    // first the open window shrinks from the whole screen to a block around the name, one side
    // after the other; then that block closes in strips, leaving only the letters open
    if (b < SPLIT) {
      const l = ease(prog(b, 0.00, 0.30)) * box.x, bo = H - ease(prog(b, 0.09, 0.40)) * (H - box.y - box.h);
      const r = W - ease(prog(b, 0.20, 0.48)) * (W - box.x - box.w), tp = ease(prog(b, 0.30, SPLIT)) * box.y;
      setRect(wins[0], l, tp, r - l, bo - tp);
      for (let i = 1; i < wins.length; i++) setRect(wins[i], 0, 0, 0, 0);
    } else {
      setRect(wins[0], 0, 0, 0, 0);
      const n = box.cols, cw = box.w / n, order = n === 6 ? [2, 5, 0, 3, 1, 4] : [1, 3, 0, 2];
      for (let j = 0; j < n; j++) {
        const s = SPLIT + (1 - SPLIT - 0.16) * order[j] / (n - 1), k = 1 - ease(prog(b, s, s + 0.16));
        const hh = box.h * k;
        setRect(wins[j + 1], box.x + j * cw - 0.5, j % 2 ? box.y + box.h - hh : box.y, cw + 1, hh);
      }
    }
    tagline.style.opacity = Math.min(prog(t, FX1 - 0.003, FX1 + 0.002), 1 - prog(t, OP0 - 0.003, OP0 + 0.002)).toFixed(3);
  }
  function tick() {
    requestAnimationFrame(tick);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const nx = cur < 0 || reduce ? target : cur + (target - cur) * 0.14;
    if (!dirty && Math.abs(nx - cur) < 0.00002) return;
    cur = Math.abs(target - nx) < 0.00002 ? target : nx;
    dirty = false;
    updateText(cur); updateFx(cur);
    const nt = prog(cur, NIGHT[0], NIGHT[1]); night = nt * nt * (3 - 2 * nt);
    draw(frameAt(cur));
  }
  addEventListener('scroll', readScroll, { passive: true });
  addEventListener('resize', () => { resize(); layoutName(); measure(); readScroll(); });
  if (window.ResizeObserver) new ResizeObserver(() => { measure(); readScroll(); }).observe(intro);
  resize(); layoutName(); measure(); readScroll(); pump(); tick();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(layoutName);
  // book.js: after a jump straight to the top, show the first frame at once instead of rewinding
  window.__snap = () => { readScroll(); cur = target; dirty = true; };

  // the "Design preview" label shows only in the Claude preview or when opened as a file, never on the real site
  if (/claude/.test(location.hostname) || location.protocol === 'file:') { const tag = document.getElementById('previewTag'); if (tag) tag.hidden = false; }

  // for checking stills
  window.__seek = t => { scrollTo(0, topFor(t)); readScroll(); cur = target; dirty = true; };
  window.__loaded = () => loaded; window.__total = SLOTS;
})();
