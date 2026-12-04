(() => {
  const DARK = new Set(['graphite', 'night']);
  const shots = new Map();
  let film = null;

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const smooth = (x) => { const c = clamp(x, 0, 1); return c * c * c * (c * (c * 6 - 15) + 10); };
  const easeOut = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);
  const kease = (x) => {
    const c = clamp(x, 0, 1);
    if (c <= 0) return 0;
    if (c >= 1) return 1;
    const bx = (t) => 3 * (1 - t) * (1 - t) * t * 0.4 + 3 * (1 - t) * t * t * 0.4 + t * t * t;
    const by = (t) => 3 * (1 - t) * (1 - t) * t * 0.3 + 3 * (1 - t) * t * t * 0.9 + t * t * t;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (bx(m) < c) lo = m; else hi = m; }
    return by((lo + hi) / 2);
  };
  const kvel = (x) => (kease(x + 0.01) - kease(x - 0.01)) / 0.02;
  const spring = (t, d) => { if (t <= 0) return 0; const w = (2 * Math.PI) / d; return 1 - (1 + w * t) * Math.exp(-w * t); };

  function focusSettle(node, lt) {
    const q = spring(lt, 0.35);
    node.style.opacity = String(0.3 + 0.7 * Math.min(1, q * 1.15));
    node.style.transform = `scale(${1.6 - 0.6 * q})`;
    node.style.filter = q < 0.985 ? `blur(${(1 - q) * 16}px)` : 'none';
  }

  function rollNumber(parent) {
    const box = el('span', 'roll', parent);
    let cols = [];
    const ensure = (n) => {
      while (cols.length < n) {
        const col = el('span', 'roll-col', box);
        const strip = el('span', 'roll-strip', col);
        for (let d = 0; d <= 10; d++) el('span', 'roll-digit', strip, String(d % 10));
        cols.unshift({ col, strip, blur: hblur(strip, 'y') });
        box.prepend(col);
      }
    };
    return (value, velocity, suffix) => {
      const places = Math.max(1, Math.floor(Math.log10(Math.max(1, value))) + 1) + 1;
      ensure(places);
      const n = cols.length;
      cols.forEach((c, i) => {
        const place = n - 1 - i;
        const p = value / Math.pow(10, place);
        const visible = place === 0 || p >= 0.999;
        c.col.style.display = visible || p > 0.05 ? 'inline-block' : 'none';
        c.col.style.opacity = String(place === 0 ? 1 : Math.min(1, p));
        c.col.style.width = place === 0 ? '0.58em' : `${0.58 * Math.min(1, p)}em`;
        const frac = p % 10;
        c.strip.style.transform = `translateY(${-frac * 1.1}em)`;
        const speed = Math.abs(velocity / Math.pow(10, place));
        c.blur(Math.min(14, speed * 2.2));
      });
      box.dataset.suffix = suffix || '';
    };
  }


  let blurDefs = null;
  let blurSeq = 0;
  function hblur(node, axis = 'x') {
    if (!blurDefs) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('width', '0');
      svg.setAttribute('height', '0');
      svg.style.position = 'absolute';
      blurDefs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
      svg.appendChild(blurDefs);
      document.body.appendChild(svg);
    }
    const id = `hb${blurSeq++}`;
    const f = document.createElementNS('http://www.w3.org/2000/svg', 'filter');
    f.setAttribute('id', id);
    f.setAttribute('x', '-50%');
    f.setAttribute('width', '200%');
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'feGaussianBlur');
    f.appendChild(g);
    blurDefs.appendChild(f);
    return (amount) => {
      if (amount < 0.4) { node.style.filter = 'none'; return; }
      g.setAttribute('stdDeviation', axis === 'x' ? `${amount.toFixed(1)} 0` : `0 ${amount.toFixed(1)}`);
      node.style.filter = `url(#${id})`;
    };
  }


  const el = (tag, cls, parent, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    if (parent) parent.appendChild(n);
    return n;
  };
  const pad5 = (n) => String(n).padStart(5, '0');

  function splitWords(parent, text) {
    return text.split(/(\s+)/).filter(Boolean).map((part) => el('span', 'w', parent, part));
  }

  function buildWords(words, lt, start = 0, stagger = 0.11, dur = 0.55) {
    words.forEach((w, i) => {
      const p = smooth((lt - start - i * stagger) / dur);
      w.style.opacity = String(p);
      w.style.transform = `translateY(${(1 - p) * 0.35}em)`;
      w.style.filter = p < 1 ? `blur(${(1 - p) * 14}px)` : 'none';
    });
  }

  function backdrop(root, name) {
    return el('div', `backdrop bd-${name}`, root);
  }

  function frameUrl(m, index) {
    return `${m.frames}${pad5(index + 1)}${m.ext || '.jpg'}`;
  }

  function plateFrame(plate, lt) {
    return frameUrl(plate, clamp(Math.round(lt * plate.fps), 0, plate.frameCount - 1));
  }

  function lowerThird(root, who) {
    const lower = el('div', 'lower-third', root);
    el('div', 'name', lower, who.name);
    if (who.role) el('div', 'role', lower, who.role);
    return (lt) => {
      const inP = smooth((lt - 0.6) / 0.5);
      const outP = smooth((lt - 4.2) / 0.5);
      lower.style.opacity = String(inP * (1 - outP));
      lower.style.transform = `translateY(${(1 - inP) * 12}px)`;
    };
  }

  function screenLike(root, s, opts) {
    const bd = opts.noBackdrop ? null : backdrop(root, opts.laptop ? 'paper' : s.backdrop);
    const cam = el('div', 'camera', root);
    if (opts.laptop) laptopBody(cam, s.window);
    const win = el('div', opts.bare ? 'window bare' : 'window', cam);
    Object.assign(win.style, { left: `${s.window.x}px`, top: `${s.window.y}px`, width: `${s.window.w}px`, height: `${s.window.h}px` });
    const img = el('img', 'frame', win);
    const scale = s.window.w / s.media.width;
    const cursorSize = Math.max(24, Math.round(s.window.w * 0.036));
    const cursorScale = cursorSize / 26;
    let cursor = null;
    let ripple = null;
    if (s.hasCursor) {
      ripple = el('div', 'click-ripple', win);
      cursor = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      cursor.setAttribute('viewBox', '0 0 26 26');
      cursor.setAttribute('class', 'cursor');
      cursor.innerHTML = '<path d="M3 2 L3 21 L8.2 16.4 L11.6 24 L15 22.5 L11.7 15 L18.6 15 Z" fill="#111" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/>';
      win.appendChild(cursor);
    }
    return (lt, layer) => {
      const c = layer.camera;
      if (c) {
        const tx = film.canvas.width / 2 - c.z * c.cx;
        const ty = film.canvas.height / 2 - c.z * c.cy;
        cam.style.transform = `translate(${tx}px, ${ty}px) scale(${c.z})`;
        if (bd && !opts.laptop) bd.style.transform = `scale(${1 + (c.z - 1) * 0.12})`;
      }
      if (cursor && layer.cursor) {
        const k = layer.cursor;
        const op = k.opacity == null ? 1 : k.opacity;
        if (op > 0.001) {
          cursor.style.display = 'block';
          cursor.style.opacity = String(op);
          cursor.style.left = `${k.x * scale - 3}px`;
          cursor.style.top = `${k.y * scale - 2}px`;
          cursor.style.transform = `scale(${(1 - 0.12 * k.pressed) * cursorScale})`;
        } else {
          cursor.style.display = 'none';
        }
        if (ripple) {
          const rp = k.ripple || 0;
          if (rp > 0 && rp < 1) {
            const easeOut = 1 - Math.pow(1 - rp, 3);
            const alpha = Math.pow(1 - rp, 2.2) * 0.78;
            const d = cursorSize * (0.65 + easeOut * 1.9);
            ripple.style.display = 'block';
            ripple.style.left = `${k.x * scale}px`;
            ripple.style.top = `${k.y * scale}px`;
            ripple.style.width = `${d}px`;
            ripple.style.height = `${d}px`;
            ripple.style.opacity = String(alpha);
          } else {
            ripple.style.display = 'none';
          }
        }
      } else if (cursor) {
        cursor.style.display = 'none';
        if (ripple) ripple.style.display = 'none';
      }
      const f = clamp(Math.round(layer.sourceTime * s.media.fps) - Math.round((s.data.from || 0) * s.media.fps), 0, s.media.frameCount - 1);
      return setFrame(img, frameUrl(s.media, f));
    };
  }

  function laptopBody(parent, r) {
    const bezel = Math.max(6, r.w * 0.018);
    const lid = el('div', 'lt-lid', parent);
    Object.assign(lid.style, { left: `${r.x - bezel}px`, top: `${r.y - bezel}px`, width: `${r.w + bezel * 2}px`, height: `${r.h + bezel * 2.2}px`, borderRadius: `${bezel * 1.6}px ${bezel * 1.6}px ${bezel * 0.4}px ${bezel * 0.4}px` });
    const deck = el('div', 'lt-deck', parent);
    const dw = r.w * 1.2;
    const dh = r.w * 0.028;
    Object.assign(deck.style, { left: `${r.x + r.w / 2 - dw / 2}px`, top: `${r.y + r.h + bezel * 2.2 - 1}px`, width: `${dw}px`, height: `${dh}px` });
    const notch = el('div', 'lt-lip', deck);
    Object.assign(notch.style, { width: `${r.w * 0.16}px`, height: `${dh * 0.32}px` });
  }

  function flat(root, tone) {
    const b = el('div', `flat flat-${tone || 'dark'}`, root);
    return b;
  }
  function motionCategory(root, s) {
    flat(root, s.data.tone);
    const W = film.canvas.width, H = film.canvas.height;
    const field = el('div', 'cat-field', root);
    const hero = el('div', 'cat-hero', root);
    el('div', 'cat-number', hero, s.data.title || '');
    if (s.data.subtitle) el('div', 'cat-sub', hero, s.data.subtitle);
    const tiles = (s.items || []).length > 0;
    const names = tiles ? s.items.map((m, i) => ({ src: m.src, i })) : (s.data.items || []).map((i) => i.label).filter((n) => n.length <= 16);
    const placed = [];
    const bleed = tiles && !!s.data.bleed;
    if (bleed) hero.classList.add('cat-hero-bleed');
    const TILE = bleed ? 204 : 112;
    const cellW = bleed ? 250 : tiles ? 150 : 330, rowH = bleed ? 250 : tiles ? 150 : 104;
    let cols = bleed ? Math.ceil(W / cellW) + 2 : Math.floor((W - 80) / cellW); if (cols % 2 === 0) cols += bleed ? 1 : -1;
    let rows = bleed ? Math.ceil(H / rowH) + 2 : Math.floor((H - 60) / rowH); if (rows % 2 === 0) rows += bleed ? 1 : -1;
    const heroCols = bleed ? 3 : tiles ? 5 : 3, heroRows = bleed ? 1 : 3;
    const build = (c, r) => {
      const cells = [];
      for (let ri = 0; ri < r; ri++) for (let ci = 0; ci < c; ci++) {
        const dc = ci - (c - 1) / 2, dr = ri - (r - 1) / 2;
        if (Math.abs(dc) <= (heroCols - 1) / 2 && Math.abs(dr) <= (heroRows - 1) / 2) continue;
        cells.push({ cx: W / 2 + dc * cellW, y: H / 2 + dr * rowH, d: Math.hypot(dc * cellW, dr * rowH * 1.15) });
      }
      return cells;
    };
    let cells = build(cols, rows);
    while (!bleed && cells.length > names.length && cols > heroCols + 2) { cols -= 2; if (rows > heroRows + 2 && build(cols, rows).length > names.length) rows -= 2; cells = build(cols, rows); }
    cells.sort((a, b) => a.d - b.d);
    const count = Math.min(cells.length, names.length);
    const keep = [];
    for (let i = 0; i < cells.length;) {
      let j = i; while (j < cells.length && Math.abs(cells[j].d - cells[i].d) < 0.5) j++;
      if (keep.length + (j - i) > count) break;
      keep.push(...cells.slice(i, j)); i = j;
    }
    cells = keep;
    cells.forEach((c, k) => {
      let n;
      if (tiles) {
        n = el('img', 'cat-tile', field); n.src = names[k].src;
        Object.assign(n.style, { width: `${TILE}px`, height: `${TILE}px` });
      } else n = el('div', 'cat-name', field, names[k]);
      n.style.left = `${c.cx}px`; n.style.top = `${c.y}px`;
      placed.push({ node: n, rank: k });
    });
    const perWave = Math.max(8, Math.ceil(placed.length / 5));
    for (const p of placed) { p.wave = Math.floor(p.rank / perWave); p.jitter = (p.rank % perWave) / perWave * 0.3; }
    const heroAt = 0.15, wave0 = bleed ? 0.45 : 0.9, waveGap = bleed ? 0.2 : 0.35;
    if (bleed) {
      const cam = el('div', 'cat-cam', root);
      cam.appendChild(field); cam.appendChild(hero);
      return (lt) => {
        const hs = spring(lt - heroAt, 0.5);
        hero.style.opacity = String(clamp((lt - heroAt) / 0.2, 0, 1));
        hero.style.transform = `translate(-50%, -50%) scale(${0.94 + 0.06 * hs})`;
        for (const p of placed) {
          const t0 = wave0 + p.wave * waveGap + p.jitter * 0.6;
          p.node.style.opacity = String(clamp((lt - t0) / 0.25, 0, 1));
          p.node.style.transform = `translate(-50%, -50%) scale(${0.86 + 0.14 * spring(lt - t0, 0.45)})`;
        }
        const z = 1.28 - 0.28 * kease(clamp((lt - 0.3) / 2.6, 0, 1));
        cam.style.transform = `translate3d(${W / 2}px, ${H / 2}px, 0) scale(${z}) translate3d(${-W / 2}px, ${-H / 2}px, 0)`;
      };
    }
    return (lt) => {
      const hs = spring(lt - heroAt, 0.5);
      hero.style.opacity = String(clamp((lt - heroAt) / 0.2, 0, 1));
      hero.style.transform = `translate(-50%, -50%) scale(${0.94 + 0.06 * hs})`;
      for (const p of placed) {
        const t0 = wave0 + p.wave * waveGap + p.jitter;
        p.node.style.opacity = String(clamp((lt - t0) / 0.3, 0, 1) * (tiles ? 1 : 0.92));
        if (tiles) p.node.style.transform = `translate(-50%, -50%) scale(${0.86 + 0.14 * spring(lt - t0, 0.45)})`;
      }
      field.style.transform = `translate3d(0, ${-6 * kease(clamp(lt / 6, 0, 1))}px, 0)`;
    };
  }
  function motionPick(root, s) {
    flat(root, s.data.tone);
    const W = film.canvas.width, H = film.canvas.height;
    const cam = el('div', 'pick-cam', root);
    const SC = 2 / 3;
    const textRows = !(s.items && s.items.length);
    const media = textRows
      ? (s.data.items || []).map(() => ({ width: 820, height: 118 }))
      : (s.items || []).map((m) => ({ ...m, width: m.width * SC, height: m.height * SC }));
    const dmedia = (s.detail || []).map((m) => ({ ...m, width: m.width * SC, height: m.height * SC }));
    const gap = 4;
    const total = media.reduce((a, m) => a + m.height, 0) + gap * (media.length - 1);
    const width = Math.max(...media.map((m) => m.width));
    const blockW = Math.max(width, ...dmedia.map((m) => m.width));
    const x0 = (W - blockW) / 2, y0 = (H - total) / 2;
    const pick = s.data.pick ?? 0;
    const sel = el('div', 'pick-sel', cam);
    let y = y0;
    const rows = media.map((m, i) => {
      let img;
      if (textRows) {
        img = el('div', 'pick-row pick-text', cam);
        el('div', 'pick-text-label', img, s.data.items[i].label || '');
        if (s.data.items[i].sub) el('div', 'pick-text-sub', img, s.data.items[i].sub);
      } else { img = el('img', 'pick-row', cam); img.src = m.src; }
      Object.assign(img.style, { left: `${x0}px`, top: `${y}px`, width: `${m.width}px`, height: `${m.height}px` });
      let selImg = null;
      const selSrc = s.itemsSel && s.itemsSel[i];
      if (selSrc) { selImg = el('img', 'pick-row', cam); selImg.src = selSrc; Object.assign(selImg.style, { left: `${x0}px`, top: `${y}px`, width: `${m.width}px`, height: `${m.height}px`, opacity: '0' }); }
      if (s.data.rowRadius) for (const n of [img, selImg]) if (n) n.style.borderRadius = `${s.data.rowRadius}px`;
      const r = { img, selImg, y, h: m.height };
      y += m.height + gap;
      return r;
    });
    const step = !!s.data.step;
    const target = rows[pick];
    Object.assign(sel.style, { left: `${x0 - 16}px`, top: `${target.y - 3}px`, width: `${width + 32}px`, height: `${target.h + 6}px` });
    const hm = s.header ? { ...s.header, width: s.header.width * SC, height: s.header.height * SC } : null;
    const hdr = hm ? el('img', 'pick-detail', cam) : null;
    if (hdr) hdr.src = hm.src;
    const detail = dmedia.map((m) => {
      const img = el('img', 'pick-detail', cam); img.src = m.src;
      return { img, w: m.width, h: m.height };
    });
    const detailH = detail.reduce((a, d) => a + d.h + 22, 0);
    const detailW = Math.max(0, ...detail.map((d) => d.w));
    const headH = hm ? hm.height : target.h;
    const rowTop = hm ? target.y + target.h / 2 - headH / 2 : Math.max(70, (H - (headH + 30 + detailH)) / 2);
    const hx = hm ? x0 + width / 2 - hm.width / 2 : x0 - 16;
    const hdrX = s.data.header && s.data.header.x;
    const leftAligned = hm && hdrX != null;
    const dx0 = hm ? hx + hm.width - Math.max(detailW, hm.width) : x0;
    if (hdr) Object.assign(hdr.style, { left: `${hx}px`, top: `${rowTop}px`, width: `${hm.width}px`, height: `${hm.height}px` });
    let dy = rowTop + headH + (leftAligned ? 12 : 30);
    detail.forEach((d, i) => {
      const dxI = leftAligned && s.data.detail[i] && s.data.detail[i].x != null ? hx + (s.data.detail[i].x - hdrX) * 2 : dx0;
      Object.assign(d.img.style, { left: `${dxI}px`, top: `${dy}px`, width: `${d.w}px`, height: `${d.h}px` });
      d.x = dxI; d.y = dy; dy += d.h + 22;
    });
    const finalBox = { x0: Math.min(hx, ...detail.map((d) => d.x)), x1: Math.max(hx + (hm ? hm.width : 0), ...detail.map((d) => d.x + d.w)), y0: rowTop, y1: dy - 22 };
    const arrive = 0.15, stagger = 0.16;
    const pickAt = (s.itemAt && s.itemAt[0]) ?? arrive + stagger * rows.length + 0.9;
    const detailAt = (s.itemAt && s.itemAt[1]) ?? pickAt + 1.4;
    const lift = target.y - rowTop;
    return (lt) => {
      const clear = kease(clamp((lt - detailAt) / 0.35, 0, 1));
      const rise = kease(clamp((lt - detailAt - 0.1) / 0.7, 0, 1));
      rows.forEach((r, i) => {
        const since = lt - (arrive + i * stagger);
        const k = spring(since, 0.5);
        const morphOut = hm && i === pick ? 1 - clamp((lt - detailAt - (r.selImg ? 0.5 : 0.82)) / (r.selImg ? 0.2 : 0.18), 0, 1) : 1;
        const dim = (i === pick ? 1 : (1 - 0.62 * kease(clamp((lt - pickAt) / 0.45, 0, 1))) * (1 - clear)) * morphOut;
        r.img.style.opacity = String(clamp(since / 0.14, 0, 1) * dim);
        if (r.selImg) r.selImg.style.opacity = i === pick ? String(kease(clamp((lt - pickAt) / 0.3, 0, 1)) * morphOut) : '0';
        const up = i === pick && !hm ? -lift * rise : 0;
        r.img.style.transform = `translateY(${(1 - k) * 46 + up}px)`;
      });
      const sk = spring(lt - pickAt, 0.42);
      if (step && s.itemAt && s.itemAt.length) {
        let k = -1; s.itemAt.forEach((t, i) => { if (lt >= t) k = i; });
        const cur = rows[Math.max(0, k)], prev = rows[Math.max(0, k - 1)];
        const u = k < 0 ? 0 : kease(clamp((lt - s.itemAt[k]) / 0.35, 0, 1));
        const y = prev.y + (cur.y - prev.y) * (k <= 0 ? 1 : u);
        Object.assign(sel.style, { left: `${x0 - 16}px`, top: `${y - 3}px`, width: `${width + 32}px`, height: `${cur.h + 6}px`, transform: 'none' });
        sel.style.opacity = String(clamp((lt - s.itemAt[0]) / 0.12, 0, 1));
        rows.forEach((r, i) => { const since = lt - (arrive + i * stagger); r.img.style.opacity = String(clamp(since / 0.14, 0, 1) * (k < 0 || i === k ? 1 : 0.42)); r.img.style.transform = `translateY(${(1 - spring(since, 0.5)) * 46}px)`; });
        const listCx = x0 + width / 2, listCy = y0 + total / 2, Z1 = Math.min(1.45, (W * 0.62) / width, (H * 0.8) / total);
        cam.style.transform = `translate(${W / 2}px, ${H / 2}px) scale(${Z1}) translate(${-listCx}px, ${-listCy}px)`;
        return;
      }
      const mAt = detailAt + (hm ? 0.5 : 0);
      const mph = hm ? kease(clamp((lt - mAt) / 0.6, 0, 1)) : 0;
      const rr = s.data.rowRadius || 18;
      const [sx0, sy0, sw0, sh0] = target.selImg ? [x0, target.y, width, target.h] : [x0 - 16, target.y - 3, width + 32, target.h + 6];
      const lerp = (a, b, u) => a + (b - a) * u;
      if (hm) {
        Object.assign(sel.style, { left: `${lerp(sx0, hx, mph)}px`, top: `${lerp(sy0, rowTop, mph)}px`, width: `${lerp(sw0, hm.width, mph)}px`, height: `${lerp(sh0, hm.height, mph)}px`,
          borderRadius: `${lerp(target.selImg ? rr : 18, 26, mph)}px`, background: (mph > 0 || target.selImg) ? (s.data.header.color || '#1b1b1b') : '' });
        sel.style.transform = mph > 0 ? 'none' : `scale(${0.97 + 0.03 * sk})`;
        hdr.style.opacity = String(clamp((lt - mAt - 0.52) / 0.18, 0, 1));
      } else {
        sel.style.transform = `translateY(${-lift * rise}px) scale(${0.97 + 0.03 * sk})`;
      }
      const hasSel = !!target.selImg;
      sel.style.opacity = String((hasSel ? (lt >= mAt ? 1 : 0) : clamp((lt - pickAt) / 0.12, 0, 1)) * (hm ? 1 - clamp((lt - mAt - 0.6) / 0.15, 0, 1) : 1));
      const listCx = x0 + width / 2, listCy = y0 + total / 2;
      const Z1 = Math.min(1.5, (W * 0.62) / width, (H * 0.8) / total);
      const back = hm ? kease(clamp((lt - detailAt - 0.5) / 1.1, 0, 1)) : kease(clamp((lt - detailAt) / 0.85, 0, 1));
      const Zend = hm ? Math.min(1.15, (W * 0.84) / (finalBox.x1 - finalBox.x0), (H * 0.86) / (finalBox.y1 - finalBox.y0)) : 1;
      const z = Z1 + (Zend - Z1) * back;
      const endCx = hm ? (finalBox.x0 + finalBox.x1) / 2 : W / 2, endCy = hm ? (finalBox.y0 + finalBox.y1) / 2 : H / 2;
      const fx = listCx + (endCx - listCx) * back, fy = listCy + (endCy - listCy) * back;
      cam.style.transform = `translate(${W / 2}px, ${H / 2}px) scale(${z}) translate(${-fx}px, ${-fy}px)`;
      detail.forEach((d, i) => {
        const t0 = detailAt + (hm ? 1.25 : 0.55) + i * 0.38;
        const k = spring(lt - t0, 0.45);
        d.img.style.opacity = String(clamp((lt - t0) / 0.15, 0, 1));
        d.img.style.transform = `translateY(${(1 - k) * 30}px)`;
      });
    };
  }

  const maskIcon = (node, url) => {
    node.style.webkitMaskImage = `url("${url}")`; node.style.maskImage = `url("${url}")`;
  };
  function motionTriptych(root, s) {
    flat(root, s.data.tone);
    const W = film.canvas.width, H = film.canvas.height;
    const items = s.data.items || [];
    const size = 400, gap = 110;
    const total = items.length * size + (items.length - 1) * gap;
    const x0 = (W - total) / 2, y0 = H / 2 - size / 2 - 44;
    const focus = el('div', 'tri-focus', root);
    const tiles = items.map((it, i) => {
      const x = x0 + i * (size + gap);
      const t = el('div', 'tri-tile', root);
      Object.assign(t.style, { left: `${x}px`, top: `${y0}px`, width: `${size}px`, height: `${size}px` });
      const base = el('div', 'tri-icon', t);
      const lit = el('div', 'tri-icon', t);
      const url = s.icons && s.icons[i];
      if (url) { maskIcon(base, url); maskIcon(lit, url); }
      lit.style.background = it.color || '#f5f5f7';
      const lab = el('div', 'tri-label', root, it.label || '');
      Object.assign(lab.style, { left: `${x + size / 2}px`, top: `${y0 + size + 40}px` });
      return { t, lit, lab, x, color: it.color || '#f5f5f7' };
    });
    return (lt) => {
      const at = s.itemAt || [];
      let k = -1; at.forEach((t, i) => { if (lt >= t) k = i; });
      const u = k < 0 ? 0 : kease(clamp((lt - at[k]) / 0.4, 0, 1));
      tiles.forEach((o, i) => {
        const since = lt - (0.15 + i * 0.12);
        const a = clamp(since / 0.2, 0, 1);
        const sel = k === i ? u : (k >= 0 && k - 1 === i ? 1 - u : 0);
        const dim = k < 0 ? 1 : 0.38 + 0.62 * sel;
        o.t.style.opacity = String(a * dim);
        o.lab.style.opacity = String(a * dim);
        o.t.style.transform = `translateY(${(1 - spring(since, 0.5)) * 40}px) scale(${1 + 0.04 * sel})`;
        o.lab.style.transform = `translate(-50%, ${(1 - spring(since, 0.5)) * 40}px)`;
        o.lit.style.opacity = String(sel);
      });
      if (k >= 0) {
        const cur = tiles[k], prev = tiles[Math.max(0, k - 1)];
        const x = prev.x + (cur.x - prev.x) * (k === 0 ? 1 : u);
        Object.assign(focus.style, { left: `${x - 18}px`, top: `${y0 - 18}px`, width: `${size + 36}px`, height: `${size + 36}px`, borderColor: cur.color });
        focus.style.opacity = String(clamp((lt - at[0]) / 0.15, 0, 1));
        focus.style.transform = `scale(${1 + 0.04 * (k === 0 ? u : 1)})`;
      } else focus.style.opacity = '0';
    };
  }

  function motionBento(root, s) {
    flat(root, 'bento');
    const W = film.canvas.width, H = film.canvas.height;
    const cam = el('div', 'pick-cam', root);
    const grid = el('div', 'bento-grid', cam);
    const areas = s.data.areas || [];
    grid.style.gridTemplateAreas = areas.map((r) => `"${r}"`).join(' ');
    const cols = areas.length ? areas[0].trim().split(/\s+/).length : 4;
    grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    grid.style.gridTemplateRows = `repeat(${Math.max(1, areas.length)}, minmax(0, 1fr))`;
    const items = s.data.items || [];
    const tiles = items.map((it, i) => {
      const kind = it.kind || 'text';
      const t = el('div', `bento-tile bento-k-${kind}`, grid);
      if (it.area) t.style.gridArea = it.area;
      const color = it.color || '#1d1d1f';
      const o = { t, kind, it, parts: [] };
      const icon = s.icons && s.icons[i];
      if (kind === 'hero') {
        const vid = s.videos && s.videos[i];
        if (vid) {
          t.classList.add('bento-k-brand');
          o.bg = el('img', 'bento-hero-bg', t); o.vid = vid;
          el('div', 'bento-hero-veil', t);
        } else t.style.background = `linear-gradient(135deg, ${color}, ${it.color2 || color})`;
        const m = s.imgs && s.imgs[i];
        if (m) { const mk = el('img', 'bento-hero-mark', t); mk.src = m.src; o.parts.push(mk); }
        else if (icon) { const ic = el('div', 'bento-hero-icon', t); maskIcon(ic, icon); o.parts.push(ic); }
        o.parts.push(el('div', 'bento-hero-word', t, it.label || ''));
        if (it.sub) o.parts.push(el('div', 'bento-hero-sub', t, it.sub));
      } else if (kind === 'icon') {
        const ic = el('div', 'bento-icon', t); if (icon) maskIcon(ic, icon); ic.style.background = color; o.parts.push(ic);
        el('div', 'bento-head', t, it.label || '');
        if (it.sub) el('div', 'bento-sub', t, it.sub);
      } else if (kind === 'chips') {
        const row = el('div', 'bento-chips', t);
        for (const c of it.list || []) {
          const chip = el('div', 'bento-chip', row);
          if (icon) { const ci = el('span', 'bento-chip-icon', chip); maskIcon(ci, icon); ci.style.background = color; }
          el('span', '', chip, c); o.parts.push(chip);
        }
        el('div', 'bento-head', t, it.label || '');
        if (it.sub) el('div', 'bento-sub', t, it.sub);
      } else if (kind === 'marquee') {
        const box = el('div', 'bento-marquee', t);
        box.dataset.knTicker = '1';
        const list = it.list || [];
        for (let r = 0; r < 4; r++) {
          const line = el('div', 'bento-mline', box);
          const seq = list.slice(r * 2).concat(list.slice(0, r * 2));
          for (let rep = 0; rep < 3; rep++) for (const n of seq) el('span', 'bento-mword', line, n);
          line.style.color = r === 1 ? color : '#1d1d1f';
          o.parts.push(line);
        }
        el('div', 'bento-head', t, it.label || '');
      } else if (kind === 'diff') {
        const box = el('div', 'bento-diff', t);
        [[0.7, 0], [0.5, 1], [0.84, 1], [0.38, -1], [0.62, 1], [0.46, 0], [0.74, -1], [0.56, 1], [0.9, 1], [0.42, 0], [0.66, 1], [0.3, -1]].forEach(([w, sign]) => {
          const line = el('div', `bento-dline ${sign > 0 ? 'add' : sign < 0 ? 'del' : ''}`, box);
          line.dataset.w = String(w); o.parts.push(line);
        });
        el('div', 'bento-head', t, it.label || '');
        if (it.sub) el('div', 'bento-sub', t, it.sub);
      } else if (kind === 'search') {
        const field = el('div', 'bento-search', t);
        const ic = el('span', 'bento-search-icon', field); if (icon) maskIcon(ic, icon);
        o.typed = el('span', 'bento-typed', field, '');
        o.caret = el('span', 'bento-caret', field);
        el('div', 'bento-head', t, it.label || '');
        if (it.sub) el('div', 'bento-sub', t, it.sub);
      } else if (kind === 'ui') {
        const im = el('img', 'bento-ui', t); const m = s.imgs && s.imgs[i]; if (m) im.src = m.src; o.parts.push(im);
        el('div', 'bento-head', t, it.label || '');
      } else {
        const big = el('div', 'bento-big', t, it.display || it.label || '');
        big.style.backgroundImage = `linear-gradient(90deg, ${color}, ${it.color2 || color})`;
        o.parts.push(big);
        if (it.sub) el('div', 'bento-sub', t, it.sub);
      }
      return o;
    });
    let laidOut = false;
    const layoutOnce = () => {
      if (laidOut) return; laidOut = true;
      for (const o of tiles) {
        for (const n of o.parts) {
          if (!n.classList || !n.classList.contains('bento-big')) continue;
          let fs = 78;
          n.style.fontSize = `${fs}px`;
          while (fs > 36 && n.scrollWidth > n.clientWidth) { fs -= 2; n.style.fontSize = `${fs}px`; }
        }
      }
      const box = (o) => { const r = o.t.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
      const hero = tiles.find((o) => o.kind === 'hero') || tiles[0];
      const [hx0, hy0] = box(hero);
      const dist = tiles.map((o) => { const [x, y] = box(o); return Math.hypot(x - hx0, y - hy0); });
      const order = tiles.map((_, i) => i).sort((a, b) => dist[a] - dist[b]);
      order.forEach((i, k) => { tiles[i].at = k === 0 ? -0.2 : 0.05 + k * 0.05; });
    };
    tiles.forEach((o, k) => { o.at = k * 0.05; });
    return (lt) => {
      layoutOnce();
      const pending = [];
      for (const o of tiles) {
        const since = lt - o.at, k = spring(since, 0.5);
        o.t.style.opacity = String(clamp(since / 0.2, 0, 1));
        o.t.style.transform = `scale(${0.92 + 0.08 * k})`;
        const p = lt - o.at - 0.15;
        if (o.kind === 'hero') {
          if (o.bg) pending.push(setFrame(o.bg, frameUrl(o.vid, clamp(Math.round(lt * o.vid.fps), 0, o.vid.frameCount - 1))));
          else o.t.style.backgroundPosition = `${50 + 30 * Math.sin(lt * 0.35)}% 50%`;
          o.parts.forEach((n, j) => { const q = spring(p - j * 0.12, 0.5); n.style.opacity = String(clamp((p - j * 0.12) / 0.2, 0, 1)); n.style.transform = `translateY(${(1 - q) * 24}px) scale(${0.96 + 0.04 * q})`; });
        } else if (o.kind === 'icon' || o.kind === 'text' || o.kind === 'ui') {
          const n = o.parts[0]; if (!n) continue;
          const q = spring(p, 0.45);
          n.style.opacity = String(clamp(p / 0.2, 0, 1));
          n.style.transform = o.kind === 'ui' ? `translateY(${(1 - q) * 40}px)` : `scale(${0.7 + 0.3 * q})`;
        } else if (o.kind === 'chips') {
          o.parts.forEach((n, j) => { const q = spring(p - j * 0.16, 0.45); n.style.opacity = String(clamp((p - j * 0.16) / 0.18, 0, 1)); n.style.transform = `translateX(${(1 - q) * -30}px)`; });
        } else if (o.kind === 'marquee') {
          o.parts.forEach((n, j) => { const dir = j % 2 ? 1 : -1; n.style.transform = `translateX(${dir * (lt * 38) - (dir > 0 ? 400 : 0)}px)`; n.style.opacity = String(clamp(p / 0.3, 0, 1)); });
        } else if (o.kind === 'diff') {
          o.parts.forEach((n, j) => { const q = kease(clamp((p - j * 0.08) / 0.5, 0, 1)); n.style.width = `${Number(n.dataset.w) * 100 * q}%`; });
        } else if (o.kind === 'search') {
          const text = (o.it.list && o.it.list[0]) || '';
          const nChars = clamp(Math.floor((p - 0.2) * 9), 0, text.length);
          o.typed.textContent = text.slice(0, nChars);
          o.caret.style.opacity = String(Math.floor(lt * 2) % 2 === 0 || nChars < text.length ? 1 : 0);
        }
      }
      const z = 1.035 - 0.035 * kease(clamp((lt - 0.2) / 2.6, 0, 1));
      cam.style.transform = `translate(${W / 2}px, ${H / 2}px) scale(${z}) translate(${-W / 2}px, ${-H / 2}px)`;
      return pending.length ? Promise.all(pending) : undefined;
    };
  }

  function motionBars(root, s) {
    flat(root, s.data.tone);
    const box = el('div', 'bars', root);
    el('div', 'bars-title', box, s.data.title || '');
    const items = s.data.items || [];
    const max = Math.max(...items.map((i) => i.value || 0), 1);
    const rows = items.map((it, i) => {
      const row = el('div', 'bars-row', box);
      const head = el('div', 'bars-head', row);
      const name = el('span', 'bars-name', head, it.label);
      if (it.sub) el('span', 'bars-sub', head, it.sub);
      const val = el('span', 'bars-value', head, it.display ?? String(it.value ?? ''));
      const track = el('div', 'bars-track', row);
      const fill = el('div', `bars-fill${i === 0 ? ' lead' : ''}`, track);
      return { fill, val, frac: (it.value || 0) / max, at: 0.5 + i * 0.28 };
    });
    const build = (s.data.mode || 'build') === 'build';
    return (lt) => {
      for (const r of rows) {
        const p = build ? kease(clamp((lt - r.at) / 0.9, 0, 1)) : 1;
        r.fill.style.width = `${r.frac * 100 * p}%`;
        r.val.style.opacity = String(build ? clamp((lt - r.at - 0.75) / 0.25, 0, 1) : 1);
      }
      box.style.transform = `translateY(-50%) scale(${build ? 1 : 1 + 0.02 * kease(clamp(lt / 6, 0, 1))})`;
    };
  }

  function releaseCard(root, s) {
    backdrop(root, 'paper');
    const W = film.canvas.width;
    const H = film.canvas.height;
    const wrap = el('div', 'release', root);
    el('div', 'release-title', wrap, s.data.title);
    const stageBox = el('div', 'release-devices', wrap);
    if (s.devices.lineup) {
      const img = el('img', 'release-lineup', stageBox);
      img.src = s.devices.lineup.src;
    } else if (s.devices.laptop) {
      const lw = W * 0.5;
      const m = s.devices.laptop;
      const lh = lw * (m.height / m.width);
      const box = el('div', 'release-laptop', stageBox);
      Object.assign(box.style, { width: `${lw}px`, height: `${lh}px` });
      laptopBody(box, { x: 0, y: 0, w: lw, h: lh });
      const img = el('img', 'release-screen', box);
      img.src = m.src;
      Object.assign(img.style, { left: '0px', top: '0px', width: `${lw}px`, height: `${lh}px` });
    }
    if (s.devices.phone && !s.devices.lineup) {
      const m = s.devices.phone;
      const ph = H * 0.42;
      const pw = ph * (m.width / m.height);
      const phone = el('div', 'release-phone', stageBox);
      Object.assign(phone.style, { width: `${pw}px`, height: `${ph}px` });
      const img = el('img', '', phone);
      img.src = m.src;
    }
    if (s.data.availability) el('div', 'release-availability', wrap, s.data.availability);
    return () => Promise.all([...wrap.querySelectorAll('img')].map((i) => i.decode().catch(() => {})));
  }

  const builders = {
    title(root, s) {
      if (s.data.tone === 'feature') {
        if (s.plate) {
          const bg = el('img', 'feature-plate', root); bg.src = s.plate;
        } else backdrop(root, 'paper');
        const c = el('div', 'feature-card', root);
        const icon = s.icon || (s.wall && s.wall.icon);
        if (icon) { const i = el('img', 'feature-icon', c); i.src = icon; }
        el('div', 'feature-name', c, s.data.text);
        return () => {};
      }
      const section = s.data.tone === 'section';
      backdrop(root, section ? 'paper' : s.backdrop);
      const c = el('div', `center tone-${s.data.tone || 'ink'}`, root);
      const eyebrow = s.data.eyebrow ? el('div', 'eyebrow', c, s.data.eyebrow) : null;
      const title = el('div', 'title', c);
      if (section) { title.textContent = s.data.text; return () => {}; }
      const words = splitWords(title, s.data.text);
      return (lt) => {
        if (eyebrow) eyebrow.style.opacity = String(smooth(lt / 0.5));
        buildWords(words, lt, eyebrow ? 0.2 : 0.05);
      };
    },

    words(root, s) {
      backdrop(root, s.backdrop);
      const c = el('div', `center tone-${s.data.tone || 'ink'}`, root);
      const per = s.duration / s.data.phrases.length;
      const phrases = s.data.phrases.map((p) => {
        const node = el('div', 'phrase', c);
        node.textContent = p;
        return node;
      });
      const times = s.phraseTimes || phrases.map((_, i) => i * per);
      return (lt) => {
        let k = 0;
        times.forEach((t, i) => { if (lt >= t) k = i; });
        phrases.forEach((node, i) => { node.style.display = i === k ? 'block' : 'none'; });
      };
    },

    screen(root, s) {
      return screenLike(root, s, { bare: s.data.frame === 'none' });
    },

    demo(root, s) {
      const split = s.data.layout === 'split' && s.presenter;
      const laptop = s.data.frame === 'laptop' && !split;
      const draw = screenLike(root, s, { bare: !split, noBackdrop: !split && !laptop, laptop });
      let plate = null;
      if (split) {
        const wrap = el('div', 'split-plate', root);
        plate = el('img', '', wrap);
      }
      const lower = s.presenter?.name ? lowerThird(root, s.presenter) : null;
      return (lt, layer) => {
        const p = [draw(lt, layer)];
        if (plate) p.push(setFrame(plate, plateFrame(s.presenter, lt)));
        if (lower) lower(lt);
        return Promise.all(p);
      };
    },

    stage(root, s) {
      const space = s.data.space || 'studio';
      root.classList.add(`space-${space}`);
      root.classList.remove('dark');
      const room = el('div', 'stage-room', root);
      const set = el('div', 'stage-3d', room);
      el('div', 'stage-backwall', set);
      el('div', 'stage-side l', set);
      el('div', 'stage-side r', set);
      el('div', 'stage-floor', set);
      const W = film.canvas.width;
      const H = film.canvas.height;
      const screenRect = { w: W * 0.64, h: W * 0.64 * (H / W) };
      screenRect.x = (W - screenRect.w) / 2;
      screenRect.y = H * 0.605 - screenRect.h;
      const floorY = H * 0.62;
      set.querySelector('.stage-backwall').style.height = `${((floorY + H * 0.2) / (H * 1.4)) * 100}%`;
      set.querySelector('.stage-floor').style.top = `${((floorY + H * 0.2) / (H * 1.4)) * 100}%`;
      set.querySelectorAll('.stage-side').forEach((n) => { n.style.height = `${((floorY + H * 0.2) / (H * 1.4)) * 100}%`; });
      const screen = el('div', 'stage-screen', room);
      Object.assign(screen.style, { left: `${screenRect.x}px`, top: `${screenRect.y}px`, width: `${screenRect.w}px`, height: `${screenRect.h}px` });
      const inner = el('div', `stage-screen-inner${DARK.has(s.backdrop) ? ' dark' : ''}`, screen);
      inner.style.transform = `scale(${screenRect.w / W})`;
      const wallSpec = { ...s.wall, backdrop: s.backdrop, index: s.index, hasCursor: false };
      const drawWall = builders[s.wall.type](inner, wallSpec);
      const spill = el('div', 'stage-spill', room);
      Object.assign(spill.style, {
        left: `${screenRect.x - screenRect.w * 0.15}px`, width: `${screenRect.w * 1.3}px`,
        top: `${floorY}px`, height: `${H * 0.34}px`,
        background: space === 'theater'
          ? 'radial-gradient(50% 55% at 50% 0%, rgba(150, 160, 255, 0.16), transparent 75%)'
          : 'radial-gradient(50% 55% at 50% 0%, rgba(255, 255, 255, 0.55), transparent 75%)',
      });

      let plateImg = null;
      if (s.presenter) {
        const side = s.presenter.side === 'right' ? 'right' : 'left';
        const ph = H * 0.7;
        const pw = ph * (s.presenter.width / s.presenter.height);
        const px = side === 'left' ? W * 0.2 - pw / 2 : W * 0.8 - pw / 2;
        const py = H * 0.9 - ph;
        const shadow = el('div', 'plate-shadow', room);
        Object.assign(shadow.style, { left: `${px + pw * 0.2}px`, width: `${pw * 0.6}px`, top: `${py + ph - H * 0.012}px` });
        const plate = el('div', 'plate', room);
        Object.assign(plate.style, { left: `${px}px`, top: `${py}px`, width: `${pw}px`, height: `${ph}px` });
        plateImg = el('img', '', plate);
      }
      const lower = s.presenter?.name ? lowerThird(root, s.presenter) : null;

      const framing = (name) => {
        if (name === 'full') return { z: W / screenRect.w, cx: W / 2, cy: screenRect.y + screenRect.h / 2 };
        if (name === 'medium') return { z: (W * 0.8) / screenRect.w, cx: W / 2, cy: screenRect.y + screenRect.h * 0.56 };
        return { z: 1, cx: W / 2, cy: H / 2 };
      };
      const cam = Array.isArray(s.data.camera) ? s.data.camera : [s.data.camera || 'wide', s.data.camera || 'wide'];
      const a = framing(cam[0]);
      const b = framing(cam[1]);
      const moveStart = 0.35;
      const moveDur = Math.max(0.8, Math.min(3.2, s.duration - 0.6));
      return (lt, layer) => {
        const p = smooth((lt - moveStart) / moveDur);
        const drift = cam[0] === cam[1] ? 1 + 0.018 * (lt / Math.max(1, s.duration)) : 1;
        const z = Math.exp(Math.log(a.z) + (Math.log(b.z) - Math.log(a.z)) * p) * drift;
        const cx = a.cx + (b.cx - a.cx) * p;
        const cy = a.cy + (b.cy - a.cy) * p;
        room.style.transform = `translate(${W / 2 - z * cx}px, ${H / 2 - z * cy}px) scale(${z})`;
        const pending = [];
        const wallLayer = { ...layer, camera: null, cursor: null, sourceTime: (s.wall.data.from || 0) + lt };
        const w = drawWall(lt, wallLayer);
        if (w) pending.push(w);
        if (plateImg) pending.push(setFrame(plateImg, plateFrame(s.presenter, lt)));
        if (lower) lower(lt);
        return Promise.all(pending);
      };
    },

    presenter(root, s) {
      const wrap = el('div', 'presenter', root);
      const img = el('img', 'frame', wrap);
      let lower = null;
      if (s.data.name) {
        lower = el('div', 'lower-third', root);
        el('div', 'name', lower, s.data.name);
        if (s.data.role) el('div', 'role', lower, s.data.role);
      }
      return (lt, layer) => {
        if (lower) {
          const inP = smooth((lt - 0.6) / 0.5);
          const outP = smooth((lt - 4.2) / 0.5);
          lower.style.opacity = String(inP * (1 - outP));
          lower.style.transform = `translateY(${(1 - inP) * 12}px)`;
        }
        const f = clamp(Math.round((layer.sourceTime - (s.data.from || 0)) * s.media.fps), 0, s.media.frameCount - 1);
        return setFrame(img, frameUrl(s.media, f));
      };
    },

    motion(root, s) {
      if (s.data.template === 'category') return motionCategory(root, s);
      if (s.data.template === 'bars') return motionBars(root, s);
      if (s.data.template === 'pick') return motionPick(root, s);
      if (s.data.template === 'bento') return motionBento(root, s);
      if (s.data.template === 'triptych') return motionTriptych(root, s);
      if (s.data.tone) flat(root, s.data.tone); else backdrop(root, 'paper');
      const W = film.canvas.width, H = film.canvas.height;
      const items = s.data.items || [];
      const n = items.length;
      const times = s.itemAt && s.itemAt.length === n ? s.itemAt : items.map((_, i) => 0.3 + i * 0.7);
      let ui = null, target = null;
      if (s.media && s.data.ui) {
        const fit = Math.min((W * 0.72) / s.media.width, (H * 0.62) / s.media.height, 2.4);
        const uw = s.media.width * fit, uh = s.media.height * fit;
        const ux = (W - uw) / 2, uy = (H - uh) / 2;
        ui = el('img', 'motion-ui', root); ui.src = s.media.src;
        Object.assign(ui.style, { left: `${ux}px`, top: `${uy}px`, width: `${uw}px`, height: `${uh}px` });
        const t = s.data.ui.target;
        target = { x: ux + t.x * fit, y: uy + t.y * fit, w: t.w * fit, h: t.h * fit };
      }
      const pw = 620, ph = 88, gap = 18;
      const top0 = (H - (n * ph + (n - 1) * gap)) / 2;
      const pills = items.map((it, i) => {
        const p = el('div', 'motion-pill', root);
        p.style.background = it.color;
        el('span', 'motion-pill-label', p, it.label);
        return { node: p, label: p.firstChild, home: { x: (W - pw) / 2, y: top0 + i * (ph + gap), w: pw, h: ph, r: 24 } };
      });
      const handoff = s.data.handoffAt ?? (times[n - 1] + 0.55);
      const MORPH = 0.7;
      const lerp = (a, b, u) => a + (b - a) * u;
      return (lt) => {
        const m = target ? kease(clamp((lt - handoff) / MORPH, 0, 1)) : 0;
        pills.forEach((p, i) => {
          const since = lt - times[i];
          const shown = since >= 0;
          const settle = spring(since, 0.45);
          let r = { ...p.home, y: p.home.y + (1 - settle) * 60 };
          if (target && m > 0) {
            const seg = { x: target.x + (target.w / n) * i, y: target.y, w: target.w / n, h: target.h, r: target.h / 2 };
            r = { x: lerp(r.x, seg.x, m), y: lerp(r.y, seg.y, m), w: lerp(r.w, seg.w, m), h: lerp(r.h, seg.h, m), r: lerp(p.home.r, seg.r, m) };
          }
          Object.assign(p.node.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px`, borderRadius: `${r.r}px` });
          const landed = clamp((lt - handoff - MORPH) / 0.25, 0, 1);
          p.node.style.opacity = String(shown ? clamp(since / 0.12, 0, 1) * (1 - landed) : 0);
          p.label.style.opacity = String(1 - clamp(m / 0.4, 0, 1));
        });
        if (ui) ui.style.opacity = String(clamp((m - 0.45) / 0.55, 0, 1));
      };
    },

    clip(root, s) {
      const img = el('img', 'frame', el('div', 'presenter', root));
      const lines = s.data.label ? [].concat(s.data.label) : [];
      const label = lines.length ? el('div', `device-label side-${s.data.labelSide || 'right'}${lines.length > 2 ? ' list' : ''}`, root) : null;
      if (label) lines.forEach((t) => el('div', 'device-label-line', label, t));
      return (lt, layer) => {
        if (label) label.style.opacity = lt >= (s.data.labelAt || 0) ? '1' : '0';
        const f = clamp(Math.round((layer.sourceTime - (s.data.from || 0)) * s.media.fps), 0, s.media.frameCount - 1);
        return setFrame(img, frameUrl(s.media, f));
      };
    },

    lift(root, s) {
      backdrop(root, s.backdrop);
      const img = el('img', 'lift-img', root);
      img.src = s.media.src;
      const maxW = film.canvas.width * 0.7;
      const maxH = film.canvas.height * 0.58;
      const fit = Math.min(maxW / s.media.width, maxH / s.media.height, s.data.scale || 2.4);
      img.style.width = `${s.media.width * fit}px`;
      img.style.height = `${s.media.height * fit}px`;
      const capWords = s.data.caption ? splitWords(el('div', 'caption', root), s.data.caption) : [];
      const cap = capWords.length ? capWords[0].parentElement : null;
      return (lt) => {
        const q = kease(lt / 1.0);
        img.style.opacity = '1';
        img.style.transform = `translate(-50%, -50%) scale(${1.14 - 0.14 * q})`;
        if (cap) { cap.style.opacity = String(smooth((lt - 0.45) / 0.35)); capWords.forEach((w) => { w.style.opacity = '1'; }); }
        return img.decode().catch(() => {});
      };
    },

    stat(root, s) {
      const bd = backdrop(root, s.backdrop);
      const hasList = Array.isArray(s.data.list) && s.data.list.length > 0;
      const wrap = el('div', hasList ? 'stat' : 'stat solo', root);
      const main = el('div', 'stat-main', wrap);
      const prefix = el('div', 'stat-prefix', main, s.data.prefix || '');
      const valueBox = el('div', 'stat-value', main);
      const staticValue = el('span', '', valueBox, s.data.value);
      const rollBox = el('span', 'stat-roll', valueBox);
      const roll = rollNumber(rollBox);
      const rollSuffix = el('span', '', rollBox, '');
      const label = el('div', 'stat-label', main, s.data.label);
      const listBox = hasList ? el('div', 'stat-list-box', wrap) : null;
      const list = hasList ? el('div', 'stat-list', listBox) : null;
      const items = hasList ? s.data.list.map((t) => el('div', '', list, t)) : [];
      const steps = [{ value: s.data.value, label: s.data.label, prefix: s.data.prefix, highlight: s.data.highlight ?? 0 }, ...(s.data.steps || [])];
      const per = s.duration / steps.length;
      const itemY = (i) => (items[i] ? items[i].offsetTop + items[i].offsetHeight / 2 : 0);
      const num = (v) => { const m = /^(\D*)([\d.,]+)(.*)$/.exec(v || ''); return m ? { pre: m[1], n: Number(m[2].replace(/,/g, '')), post: m[3] } : null; };
      return (lt) => {
        const k = Math.min(steps.length - 1, Math.floor(lt / per));
        const local = lt - k * per;
        const st = steps[k];
        prefix.textContent = st.prefix || '';
        label.textContent = st.label || s.data.label;
        const prev = k > 0 ? steps[k - 1] : null;
        const a = prev && num(prev.value);
        const b = num(st.value);
        if (st.roll && a && b) {
          staticValue.style.display = 'none';
          rollBox.style.display = 'inline-block';
          const q = spring(local, 1.4);
          const logPath = Math.max(a.n, b.n) / Math.max(1e-9, Math.min(a.n, b.n)) >= 10;
          const at = (x) => (logPath ? Math.exp(Math.log(a.n) + (Math.log(b.n) - Math.log(a.n)) * x) : a.n + (b.n - a.n) * x);
          const v = at(q);
          const vel = (at(spring(local + 1 / 60, 1.4)) - v) * 60;
          roll(v, vel);
          rollSuffix.textContent = b.post;
          valueBox.style.transform = 'none';
          valueBox.style.filter = 'none';
          valueBox.style.opacity = '1';
          if (st.dim) bd.style.filter = `brightness(${1 - 0.82 * q})`;
        } else {
          staticValue.style.display = 'inline';
          rollBox.style.display = 'none';
          staticValue.textContent = st.value;
          const gap = k === 0 ? 0 : 0.2;
          if (local < gap) { valueBox.style.opacity = '0'; } else { focusSettle(valueBox, local - gap); }
        }
        if (list) {
          const hl = st.highlight ?? 0;
          const prevHl = prev ? prev.highlight ?? 0 : hl;
          const y = itemY(prevHl) + (itemY(hl) - itemY(prevHl)) * spring(local, 0.5);
          list.style.transform = `translateY(${listBox.clientHeight / 2 - y}px)`;
          items.forEach((n, i) => n.classList.toggle('hl', i === hl));
        }
      };
    },

    wall(root, s) {
      backdrop(root, s.backdrop);
      const cam = el('div', 'wall-cam', root);
      const wall = el('div', 'wall', cam);
      let seed = 11;
      const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      const nodes = s.data.items.map((t, i) => {
        const n = el('span', '', wall, t);
        n.style.fontSize = `${film.canvas.height * (0.026 + rand() * 0.016)}px`;
        return { n };
      });
      const stagger = 0.14;
      const pull = Math.max(2.2, Math.min(s.duration * 0.9, nodes.length * stagger + 1.2));
      return (lt) => {
        const z = Math.exp(Math.log(2.6) * (1 - kease(lt / pull)));
        cam.style.transform = `scale(${z})`;
        nodes.forEach((x, i) => { x.n.style.opacity = lt >= 0.1 + i * stagger ? '1' : '0'; });
      };
    },

    macro(root, s) {
      const W = film.canvas.width;
      const H = film.canvas.height;
      const items = s.macro.map((m) => {
        const box = el('div', 'macro-item', root);
        const img = el('img', '', box);
        const k = Math.max(W / m.crop.w, H / m.crop.h);
        img.style.width = `${m.width * k}px`;
        img.style.height = `${m.height * k}px`;
        return { ...m, box, img, k };
      });
      return (lt) => {
        let acc = 0;
        let cur = items[items.length - 1];
        let local = 0;
        for (const it of items) {
          if (lt < acc + it.dur) { cur = it; local = lt - acc; break; }
          acc += it.dur;
        }
        items.forEach((it) => it.box.classList.toggle('on', it === cur));
        const p = clamp(local / cur.dur, 0, 1);
        const settle = 1.08 - 0.08 * kease(local / 0.6);
        const px = (cur.pan?.x || 0) * p;
        const py = (cur.pan?.y || 0) * p;
        const cx = cur.crop.x + cur.crop.w / 2 + px;
        const cy = cur.crop.y + cur.crop.h / 2 + py;
        cur.img.style.transform = `translate(${W / 2 - cx * cur.k * settle}px, ${H / 2 - cy * cur.k * settle}px) scale(${settle})`;
        cur.img.style.transformOrigin = '0 0';
        const f = clamp(Math.round(local * cur.fps), 0, cur.frameCount - 1);
        return setFrame(cur.img, frameUrl(cur, f));
      };
    },

    endcard(root, s) {
      if (s.devices) return releaseCard(root, s);
      backdrop(root, s.backdrop);
      const c = el('div', 'center tone-ink', root);
      const title = el('div', 'end-title', c);
      const words = splitWords(title, s.data.title);
      const sub = s.data.subtitle ? el('div', 'end-sub', c, s.data.subtitle) : null;
      const url = s.data.url ? el('div', 'end-url', c, s.data.url) : null;
      return (lt) => {
        words.forEach((w) => { w.style.opacity = '1'; });
        if (sub) sub.style.opacity = String(smooth((lt - 0.5) / 0.4));
        if (url) url.style.opacity = String(smooth((lt - 0.8) / 0.4));
      };
    },

    recap(root, s) {
      backdrop(root, 'night');
      const items = s.recap.map((r) => {
        const item = el('div', 'recap-item', root);
        const frame = el('div', 'recap-frame', item);
        const img = el('img', '', frame);
        img.src = r.src;
        const claim = el('div', 'claim', item);
        return { item, frame, img, words: splitWords(claim, r.claim) };
      });
      const beat = s.duration / Math.max(1, items.length);
      return (lt) => {
        const k = Math.min(items.length - 1, Math.floor(lt / beat));
        items.forEach((it, i) => it.item.classList.toggle('on', i === k));
        const cur = items[k];
        if (!cur) return;
        const local = lt - k * beat;
        cur.frame.style.transform = `translate(-50%, -50%) scale(${1.03 - 0.03 * kease(local / 0.55)})`;
        cur.words.forEach((w) => { w.style.opacity = String(smooth((local - 0.08) / 0.2)); w.style.transform = 'none'; w.style.filter = 'none'; });
        return cur.img.decode().catch(() => {});
      };
    },
  };

  function setFrame(img, src) {
    if (img.getAttribute('src') !== src) img.setAttribute('src', src);
    return img.decode().catch(() => {});
  }

  function sliceGradients() {
    document.querySelectorAll('.tone-gradient .title, .tone-gradient .phrase').forEach((line) => {
      const box = line.getBoundingClientRect();
      const k = line.offsetWidth ? box.width / line.offsetWidth : 1;
      line.querySelectorAll('.w').forEach((w) => {
        const r = w.getBoundingClientRect();
        w.style.backgroundImage = 'linear-gradient(100deg, var(--accent-a) 0%, var(--accent-b) 55%, var(--accent-c) 100%)';
        w.style.backgroundSize = `${box.width / k}px ${box.height / k}px`;
        w.style.backgroundPosition = `${(box.left - r.left) / k}px ${(box.top - r.top) / k}px`;
        w.style.webkitBackgroundClip = 'text';
        w.style.backgroundClip = 'text';
        w.style.color = 'transparent';
      });
      line.style.background = 'none';
    });
  }

  window.__keynoteInit = (spec) => {
    film = spec;
    const root = document.getElementById('film');
    document.documentElement.style.setProperty('--w', `${spec.canvas.width}px`);
    document.documentElement.style.setProperty('--h', `${spec.canvas.height}px`);
    if (spec.theme?.font) document.documentElement.style.setProperty('--font', spec.theme.font);
    if (spec.theme?.ink) document.documentElement.style.setProperty('--ink', spec.theme.ink);
    if (spec.theme?.accent) document.documentElement.style.setProperty('--accent-a', spec.theme.accent);
    if (spec.theme?.display) {
      document.documentElement.style.setProperty('--display', spec.theme.display);
      document.documentElement.style.setProperty('--display-weight', String(spec.theme.displayWeight ?? spec.theme.fonts?.[0]?.weight ?? 500));
    }
    const faces = (spec.theme?.fonts || []).map((f) => {
      const face = new FontFace(f.family, `url(${f.src})`, { weight: String(f.weight ?? 400), style: f.style || 'normal' });
      document.fonts.add(face);
      return face.load();
    });
    for (const s of spec.shots) {
      const node = el('div', `shot shot-${s.type}${DARK.has(s.backdrop) ? ' dark' : ''}`, root);
      const draw = builders[s.type](node, s);
      shots.set(s.index, { node, draw, spec: s });
    }
    return Promise.all(faces).then(() => document.fonts.ready).then(() => {
      for (const [, s] of shots) s.node.classList.add('on');
      sliceGradients();
      for (const [, s] of shots) s.node.classList.remove('on');
      return true;
    });
  };

  window.__keynoteTextIssues = () => {
    const W = film.canvas.width, H = film.canvas.height;
    const issues = [];
    const range = document.createRange();
    for (const [index, s] of shots) {
      if (!s.node.classList.contains('on')) continue;
      const walker = document.createTreeWalker(s.node, NodeFilter.SHOW_TEXT);
      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        const text = t.textContent.trim();
        const el = t.parentElement;
        if (!text || !el) continue;
        if (el.closest('[data-kn-ticker]')) continue;
        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue;
        range.selectNodeContents(t);
        const r = range.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        const where = `shot ${index} "${text.slice(0, 40)}"`;
        if (r.left < -1 || r.top < -1 || r.right > W + 1 || r.bottom > H + 1) issues.push(`${where}: outside the frame`);
        for (let a = el; a && a !== s.node.parentElement; a = a.parentElement) {
          const acs = getComputedStyle(a);
          if (acs.overflow === 'visible' && acs.overflowX === 'visible' && acs.overflowY === 'visible') continue;
          const ar = a.getBoundingClientRect();
          if (r.left < ar.left - 1 || r.right > ar.right + 1 || r.top < ar.top - 1 || r.bottom > ar.bottom + 1) {
            issues.push(`${where}: clipped by .${String(a.className).split(' ')[0] || a.tagName.toLowerCase()}`);
            break;
          }
        }
      }
    }
    return issues;
  };

  window.__keynoteApply = async (layers) => {
    const on = new Set(layers.map((l) => l.index));
    for (const [index, s] of shots) s.node.classList.toggle('on', on.has(index));
    const pending = [];
    layers.forEach((layer, z) => {
      const s = shots.get(layer.index);
      s.node.style.zIndex = String(z + 1);
      s.node.style.opacity = String(layer.opacity);
      s.node.style.transform = `translateY(${layer.dy * 100}%) scale(${layer.scale})`;
      s.node.style.filter = layer.blur > 0.05 ? `blur(${layer.blur}px)` : 'none';
      const p = s.draw(layer.lt, layer);
      if (p) pending.push(p);
    });
    await Promise.all(pending);
    return true;
  };
})();
