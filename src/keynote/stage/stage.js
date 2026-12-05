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

  function createMediaEl(parent, cls, media) {
    if (media && media.videoSrc) {
      const v = el('video', cls, parent);
      v.src = media.videoSrc;
      v.muted = true;
      v.playsInline = true;
      v.preload = 'auto';
      v.setAttribute('playsinline', '');
      v.setAttribute('muted', '');
      if (media.from > 0) {
        v.addEventListener('loadedmetadata', () => {
          if (v.paused && Math.abs((v.currentTime || 0) - media.from) > 0.05) {
            try { v.currentTime = Math.min(media.from, Math.max(0, (v.duration || media.from) - 0.02)); } catch {}
          }
        }, { once: true });
      }
      return v;
    }
    return el('img', cls, parent);
  }

  function syncMedia(node, media, timeSec, runtimeOpts) {
    if (media && media.videoSrc && node.tagName === 'VIDEO') {
      const target = Math.max(0, (media.from || 0) + timeSec);
      const playing = Boolean(runtimeOpts && runtimeOpts.playing);
      const seeking = Boolean(runtimeOpts && runtimeOpts.seeking);
      const rate = (runtimeOpts && runtimeOpts.playbackRate) || 1;
      if (node.readyState >= 1) {
        const clamped = Number.isFinite(node.duration) && node.duration > 0
          ? Math.min(Math.max(0, target), Math.max(0, node.duration - 0.02))
          : target;
        const drift = Math.abs((node.currentTime || 0) - clamped);
        const justEntered = node.dataset.knActive !== '1';
        node.dataset.knActive = '1';
        if (seeking || !playing || justEntered) {
          if (drift > 0.04) {
            try { node.currentTime = clamped; } catch {}
          }
        } else if (!node.seeking && node.readyState >= 2 && drift > 0.5) {
          try { node.currentTime = clamped; } catch {}
        }
      }
      if (Math.abs((node.playbackRate || 1) - rate) > 0.01) {
        try { node.playbackRate = rate; } catch {}
      }
      if (playing) {
        if (node.paused) {
          const p = node.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      } else if (!node.paused) {
        node.pause();
      }
      return Promise.resolve();
    }
    const f = clamp(Math.round(timeSec * media.fps), 0, media.frameCount - 1);
    return setFrame(node, frameUrl(media, f));
  }

  function screenLike(root, s, opts) {
    const bd = opts.noBackdrop ? null : backdrop(root, opts.laptop ? 'paper' : s.backdrop);
    const cam = el('div', 'camera', root);
    if (opts.laptop) laptopBody(cam, s.window);
    const win = el('div', opts.bare ? 'window bare' : 'window', cam);
    Object.assign(win.style, { left: `${s.window.x}px`, top: `${s.window.y}px`, width: `${s.window.w}px`, height: `${s.window.h}px` });
    const img = createMediaEl(win, 'frame', s.media);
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
      return syncMedia(img, s.media, Math.max(0, layer.sourceTime - (s.data.from || 0)), layer._runtime);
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

  const GLYPHS = {
    shield: '<path d="M12 2.5L4.5 5.6v5.7c0 4.9 3.2 9.4 7.5 10.7 4.3-1.3 7.5-5.8 7.5-10.7V5.6L12 2.5zm-1.1 12.9l-3.3-3.3 1.4-1.4 1.9 1.9 4.5-4.5 1.4 1.4-5.9 5.9z"/>',
    check: '<path d="M12 2.2a9.8 9.8 0 1 0 0 19.6 9.8 9.8 0 0 0 0-19.6zm-1.3 13.7l-3.6-3.6 1.5-1.5 2.1 2.1 4.9-4.9 1.5 1.5-6.4 6.4z"/>',
    eye: '<path d="M12 5C6.5 5 2.2 8.4 1 12c1.2 3.6 5.5 7 11 7s9.8-3.4 11-7c-1.2-3.6-5.5-7-11-7zm0 11.2a4.2 4.2 0 1 1 0-8.4 4.2 4.2 0 0 1 0 8.4zm0-6.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8z"/>',
    browser: '<path d="M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm0 4v10h16V8H4zm1.8-2.2a.9.9 0 1 0 0 1.8.9.9 0 0 0 0-1.8zm3 0a.9.9 0 1 0 0 1.8.9.9 0 0 0 0-1.8zm2.6 4.7l4.6 3-4.6 3v-6z"/>',
    code: '<path d="M8.7 16.6L4.1 12l4.6-4.6L7.3 6 1.3 12l6 6 1.4-1.4zm6.6 0l4.6-4.6-4.6-4.6L16.7 6l6 6-6 6-1.4-1.4zM13.6 4.5l-2 15-1.9-.3 2-15 1.9.3z"/>',
    merge: '<path d="M7 4.2a2.8 2.8 0 1 0 1 5.4v4.8a2.8 2.8 0 1 0 2 0V11c1.2 1.1 2.8 1.8 4.6 2v1.4a2.8 2.8 0 1 0 2 0v-2.4a1 1 0 0 0-1-1c-2.2 0-4.3-.9-5.6-2.4V9.6A2.8 2.8 0 0 0 7 4.2z"/>',
    layers: '<path d="M12 2.8L2.2 7.8 12 12.8l9.8-5L12 2.8zm0 12.1L4.1 10.9 2.2 12 12 17l9.8-5-1.9-1.1-7.9 4zm0 3.7L4.1 14.6 2.2 15.7 12 20.7l9.8-5-1.9-1.1-7.9 4z"/>',
    lock: '<path d="M17 9h-1V7a4 4 0 0 0-8 0v2H7a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2zm-7-2a2 2 0 0 1 4 0v2h-4V7zm2 10.2a1.7 1.7 0 1 1 0-3.4 1.7 1.7 0 0 1 0 3.4z"/>',
    users: '<path d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zm7.5 1a2.7 2.7 0 1 0 0-5.4 2.7 2.7 0 0 0 0 5.4zM9 13c-3.1 0-6 1.6-6 4.2V19h12v-1.8C15 14.6 12.1 13 9 13zm7.5.8c-.6 0-1.2.1-1.7.3 1.1.9 1.7 2 1.7 3.2V19H21v-1.5c0-2.1-2.2-3.7-4.5-3.7z"/>',
    sparkles: '<path d="M11 2l2.1 5.9L19 10l-5.9 2.1L11 18l-2.1-5.9L3 10l5.9-2.1L11 2zm7.5 12l1 2.7 2.5 1-2.5 1-1 2.7-1-2.7-2.5-1 2.5-1 1-2.7z"/>',
    cpu: '<path d="M9 2v2H7a2 2 0 0 0-2 2v2H3v2h2v4H3v2h2v2a2 2 0 0 0 2 2h2v2h2v-2h2v2h2v-2h2a2 2 0 0 0 2-2v-2h2v-2h-2v-4h2V8h-2V6a2 2 0 0 0-2-2h-2V2h-2v2h-2V2H9zm0 7h6v6H9V9z"/>',
    globe: '<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm6.9 6h-3.1a14 14 0 0 0-1.4-3.6A8 8 0 0 1 18.9 8zM12 4.1c.9 1.1 1.6 2.5 2 3.9h-4c.4-1.4 1.1-2.8 2-3.9zM9.6 4.4A14 14 0 0 0 8.2 8H5.1a8 8 0 0 1 4.5-3.6zM4.2 10h3.6c-.1.7-.2 1.3-.2 2s.1 1.3.2 2H4.2a7.9 7.9 0 0 1 0-4zm.9 6h3.1c.3 1.3.8 2.5 1.4 3.6A8 8 0 0 1 5.1 16zm6.9 3.9c-.9-1.1-1.6-2.5-2-3.9h4c-.4 1.4-1.1 2.8-2 3.9zm2.4-.3c.6-1.1 1.1-2.3 1.4-3.6h3.1a8 8 0 0 1-4.5 3.6zm1.8-5.6c.1-.7.2-1.3.2-2s-.1-1.3-.2-2h3.6a7.9 7.9 0 0 1 0 4h-3.6z"/>',
    gauge: '<path d="M12 4a9.5 9.5 0 0 0-9.5 9.5c0 2.5 1 4.8 2.6 6.5h13.8a9.4 9.4 0 0 0 2.6-6.5A9.5 9.5 0 0 0 12 4zm5.1 6.2l-3.9 5a2 2 0 1 1-1.6-1.3l4.6-4.5a.7.7 0 0 1 .9.8z"/>',
    terminal: '<path d="M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm1.8 4.4l3.8 3.6-3.8 3.6 1.4 1.4 5.2-5-5.2-5-1.4 1.4zm6.4 7.6H18v-2h-5.8v2z"/>',
    'file-check': '<path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm7 1.8V8h4.2L13 3.8zm-2.3 12.9l-2.9-2.9 1.4-1.4 1.5 1.5 3.8-3.8 1.4 1.4-5.2 5.2z"/>',
    zap: '<path d="M13.2 2L4 13.5h6.5L9.4 22 20 10.2h-6.4L13.2 2z"/>',
    bot: '<path d="M11 2h2v2.1a7 7 0 0 1 6 6.9v5a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-5a7 7 0 0 1 6-6.9V2zm-2 9.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm6 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z"/>',
    sliders: '<path d="M4 6h7v2H4V6zm11 0h5v2h-5V6zm-3-2h2v6h-2V4zM4 11h3v2H4v-2zm7 0h9v2h-9v-2zm-3-2h2v6H8V9zm-4 7h10v2H4v-2zm14 0h2v2h-2v-2zm-3-2h2v6h-2v-6z"/>',
    play: '<path d="M6 4.5l14 7.5-14 7.5v-15z"/>',
    rocket: '<path d="M14.5 2.5c3.2.2 6.8 1.2 7 7-.3 3.4-2.5 6.4-5.4 8.2l-1.5 3.3-3.2-2.2-1.9.7-4.5-4.5.7-1.9L3.5 9.9l3.3-1.5C8.6 5.5 11.6 3.3 14.5 2.5zm.5 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/>',
  };

  const resolveGlyphUrl = (url) => {
    if (!url) return url;
    if (/^[a-z0-9-]+$/i.test(url) && GLYPHS[url.toLowerCase()]) {
      const body = GLYPHS[url.toLowerCase()];
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#000">${body}</svg>`;
      return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
    }
    if (!url.startsWith('glyph:')) return url;
    const name = url.slice('glyph:'.length).toLowerCase();
    const body = GLYPHS[name] || GLYPHS.sparkles;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#000">${body}</svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  };

  const maskIcon = (node, url) => {
    const src = resolveGlyphUrl(url);
    node.style.webkitMaskImage = `url("${src}")`; node.style.maskImage = `url("${src}")`;
  };
  function motionDiagram(root, s) {
    const isEditorial = film.theme?.surfaceStyle === 'editorial';
    const isDark = s.data.tone ? s.data.tone === 'dark' : film.theme?.mode === 'dark';
    flat(root, isEditorial ? 'brand-ed' : (isDark ? 'bento-dark' : 'bento'));
    if (isDark && !isEditorial) root.classList.add('bento-dark');
    if (isEditorial) {
      root.classList.add('bento-editorial');
      const bar = el('div', 'editorial-accent-bar', root);
      el('span', 'ea-1', bar);
      el('span', 'ea-2', bar);
      el('span', 'ea-3', bar);
    }
    const wrap = el('div', 'diag-wrap', root);
    const head = el('div', 'diag-head', wrap);
    if (s.data.subtitle) el('div', 'diag-kicker', head, s.data.subtitle);
    if (s.data.title) el('div', 'diag-title', head, s.data.title);
    const row = el('div', 'diag-row', wrap);
    const themeColors = [
      film.theme?.accentA || film.theme?.accent || '#3a7bfd',
      film.theme?.accentB || '#a45cf6',
      film.theme?.accentC || '#10b981',
      film.theme?.accentD || '#f59e0b',
    ];
    const items = s.data.items || [];
    const nodes = [];
    const arrows = [];
    items.forEach((it, i) => {
      const color = it.color || themeColors[i % themeColors.length];
      const card = el('div', 'diag-card', row);
      card.style.setProperty('--step-c', color);
      const top = el('div', 'diag-card-top', card);
      el('span', 'diag-badge', top, it.badge || String(i + 1).padStart(2, '0'));
      if (it.display) el('span', 'diag-tag', top, it.display);
      el('div', 'diag-label', card, it.label || '');
      if (it.sub) el('div', 'diag-sub', card, it.sub);
      nodes.push({ card, color });
      if (i < items.length - 1) {
        const conn = el('div', 'diag-conn', row);
        const svg = svgEl('svg', { class: 'diag-arrow-svg', viewBox: '0 0 64 24' }, conn);
        const line = svgEl('line', {
          x1: 2, y1: 12, x2: 52, y2: 12,
          stroke: color, 'stroke-width': '2.6', 'stroke-linecap': 'round',
          'stroke-dasharray': '50', 'stroke-dashoffset': '50',
        }, svg);
        const tip = svgEl('path', {
          d: 'M 46 5 L 56 12 L 46 19',
          fill: 'none', stroke: color, 'stroke-width': '2.6',
          'stroke-linecap': 'round', 'stroke-linejoin': 'round',
          opacity: '0',
        }, svg);
        arrows.push({ line, tip });
      }
    });
    const times = s.itemAt && s.itemAt.length === items.length
      ? s.itemAt
      : items.map((_, i) => 0.28 + i * 0.48);
    return (lt) => {
      const hp = smooth(lt / 0.35);
      head.style.opacity = String(hp);
      head.style.transform = `translateY(${(1 - hp) * 16}px)`;
      nodes.forEach((n, i) => {
        const since = lt - times[i];
        const q = spring(since, 0.48);
        n.card.style.opacity = String(clamp(since / 0.18, 0, 1));
        n.card.style.transform = `translateY(${(1 - q) * 28}px)`;
      });
      arrows.forEach((a, i) => {
        const startA = times[i] + 0.18;
        const p = kease(clamp((lt - startA) / 0.34, 0, 1));
        a.line.setAttribute('stroke-dashoffset', (50 * (1 - p)).toFixed(1));
        a.tip.setAttribute('opacity', String(clamp((p - 0.65) / 0.35, 0, 1)));
      });
    };
  }

  function motionTriptych(root, s) {
    const isEditorial = film.theme?.surfaceStyle === 'editorial';
    const isDark = s.data.tone ? s.data.tone === 'dark' : film.theme?.mode === 'dark';
    flat(root, isEditorial ? 'brand-ed' : (isDark ? 'bento-dark' : 'bento'));
    if (isDark && !isEditorial) root.classList.add('bento-dark');
    if (isEditorial) {
      root.classList.add('bento-editorial');
      const bar = el('div', 'editorial-accent-bar', root);
      el('span', 'ea-1', bar);
      el('span', 'ea-2', bar);
      el('span', 'ea-3', bar);
    }
    const items = s.data.items || [];
    const hasIcons = Boolean(s.icons && s.icons.some(Boolean));
    if (!hasIcons) {
      const wrap = el('div', 'tri-wrap', root);
      if (s.data.title) el('div', 'diag-title tri-head-title', wrap, s.data.title);
      const row = el('div', 'tri-cards', wrap);
      const themeColors = [
        film.theme?.accentA || film.theme?.accent || '#3a7bfd',
        film.theme?.accentB || '#a45cf6',
        film.theme?.accentC || '#10b981',
      ];
      const cards = items.map((it, i) => {
        const color = it.color || themeColors[i % themeColors.length];
        const card = el('div', 'tri-card', row);
        card.style.setProperty('--step-c', color);
        el('div', 'tri-card-num', card, it.badge || it.display || String(i + 1).padStart(2, '0'));
        el('div', 'tri-card-label', card, it.label || '');
        if (it.sub) el('div', 'tri-card-sub', card, it.sub);
        return { card, color };
      });
      const times = s.itemAt && s.itemAt.length === items.length
        ? s.itemAt
        : items.map((_, i) => 0.22 + i * 0.32);
      return (lt) => {
        cards.forEach((c, i) => {
          const since = lt - times[i];
          const q = spring(since, 0.48);
          c.card.style.opacity = String(clamp(since / 0.18, 0, 1));
          c.card.style.transform = `translateY(${(1 - q) * 32}px)`;
        });
      };
    }
    const W = film.canvas.width, H = film.canvas.height;
    const hasHeader = Boolean(s.data.title || s.data.subtitle);
    const hasSub = items.some(it => Boolean(it.sub));
    const head = hasHeader ? el('div', 'tri-icon-head', root) : null;
    if (head) {
      if (s.data.subtitle) el('div', 'diag-kicker', head, s.data.subtitle);
      if (s.data.title) el('div', 'diag-title', head, s.data.title);
    }
    const size = Math.round(H * (hasHeader ? 0.27 : 0.35));
    const gap = Math.round(H * (hasHeader ? 0.085 : 0.1));
    const total = items.length * size + (items.length - 1) * gap;
    const x0 = (W - total) / 2;
    const subSafe = Boolean(film.subtitleSafeZone);
    const y0 = hasHeader
      ? Math.round(H * (subSafe ? (hasSub ? 0.30 : 0.33) : (hasSub ? 0.35 : 0.37)))
      : H / 2 - size / 2 - Math.round(H * (subSafe ? 0.06 : 0.02));
    const focus = el('div', 'tri-focus', root);
    const themeColors = [
      film.theme?.accentA || film.theme?.accent || '#0A84FF',
      film.theme?.accentB || '#30D158',
      film.theme?.accentC || '#FF9F0A',
    ];
    const tiles = items.map((it, i) => {
      const color = it.color || themeColors[i % themeColors.length];
      const x = x0 + i * (size + gap);
      const t = el('div', 'tri-tile', root);
      Object.assign(t.style, { left: `${x}px`, top: `${y0}px`, width: `${size}px`, height: `${size}px` });
      const base = el('div', 'tri-icon', t);
      const lit = el('div', 'tri-icon tri-icon-lit', t);
      const iconPx = Math.round(size * 0.48);
      for (const ic of [base, lit]) {
        Object.assign(ic.style, { width: `${iconPx}px`, height: `${iconPx}px`, margin: `${-iconPx / 2}px 0 0 ${-iconPx / 2}px` });
      }
      const url = s.icons && s.icons[i];
      if (url) { maskIcon(base, url); maskIcon(lit, url); }
      lit.style.background = color;
      const labWrap = el('div', 'tri-label-wrap', root);
      Object.assign(labWrap.style, { left: `${x + size / 2}px`, top: `${y0 + size + Math.round(H * 0.032)}px`, width: `${size + gap * 0.72}px` });
      el('div', 'tri-label', labWrap, it.label || '');
      if (it.sub) el('div', 'tri-sub', labWrap, it.sub);
      return { t, lit, lab: labWrap, x, color };
    });
    const autoStepSpan = Math.max(0.95, Math.min(1.5, (s.duration - 0.8) / Math.max(1, items.length)));
    const stepTimes = s.itemAt && s.itemAt.length
      ? s.itemAt
      : items.map((_, i) => 0.55 + i * autoStepSpan);
    return (lt) => {
      if (head) {
        const hp = smooth(lt / 0.35);
        head.style.opacity = String(hp);
        head.style.transform = `translateY(${(1 - hp) * 14}px)`;
      }
      let k = -1;
      stepTimes.forEach((t, i) => { if (lt >= t) k = i; });
      const u = k < 0 ? 0 : kease(clamp((lt - stepTimes[k]) / 0.38, 0, 1));
      tiles.forEach((o, i) => {
        const since = lt - (0.12 + i * 0.12);
        const a = clamp(since / 0.2, 0, 1);
        const sel = k === i ? u : (k >= 0 && k - 1 === i ? 1 - u : 0);
        const dim = k < 0 ? 1 : 0.42 + 0.58 * sel;
        o.t.style.opacity = String(a * dim);
        o.lab.style.opacity = String(a * dim);
        o.t.style.transform = `translateY(${(1 - spring(since, 0.5)) * 36}px) scale(${1 + 0.04 * sel})`;
        o.lab.style.transform = `translate(-50%, ${(1 - spring(since, 0.5)) * 36}px)`;
        o.lit.style.opacity = String(sel);
      });
      if (k >= 0) {
        const cur = tiles[k], prev = tiles[Math.max(0, k - 1)];
        const x = prev.x + (cur.x - prev.x) * (k === 0 ? 1 : u);
        const pad = Math.round(size * 0.055);
        Object.assign(focus.style, {
          left: `${x - pad}px`,
          top: `${y0 - pad}px`,
          width: `${size + pad * 2}px`,
          height: `${size + pad * 2}px`,
          borderColor: cur.color,
        });
        focus.style.opacity = String(clamp((lt - stepTimes[0]) / 0.15, 0, 1));
        focus.style.transform = `scale(${1 + 0.04 * (k === 0 ? u : 1)})`;
      } else focus.style.opacity = '0';
    };
  }

  function svgEl(tag, attrs, parent) {
    const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    if (parent) parent.appendChild(n);
    return n;
  }

  function parseMetric(str) {
    const m = /^([^0-9.-]*)(-?\d+(?:\.\d+)?)(.*)$/.exec(String(str || '').trim());
    if (!m) return null;
    const dec = m[2].includes('.') ? m[2].split('.')[1].length : 0;
    return { pre: m[1], target: Number(m[2]), dec, post: m[3] };
  }

  function formatMetric(meta, frac) {
    const val = meta.target * clamp(frac, 0, 1);
    return `${meta.pre}${meta.dec > 0 ? val.toFixed(meta.dec) : Math.round(val)}${meta.post}`;
  }

  let bentoSeq = 0;

  function motionBento(root, s) {
    const isEditorial = film.theme?.surfaceStyle === 'editorial';
    const isDark = s.data.tone ? s.data.tone === 'dark' : film.theme?.mode === 'dark';
    flat(root, isDark ? 'bento-dark' : 'bento');
    if (isDark) root.classList.add('bento-dark');
    if (isEditorial) root.classList.add('bento-editorial');
    const W = film.canvas.width, H = film.canvas.height;
    const cam = el('div', 'pick-cam', root);
    const grid = el('div', 'bento-grid', cam);
    const areas = s.data.areas || [];
    grid.style.gridTemplateAreas = areas.map((r) => `"${r}"`).join(' ');
    const cols = areas.length ? areas[0].trim().split(/\s+/).length : 4;
    grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    grid.style.gridTemplateRows = `repeat(${Math.max(1, areas.length)}, minmax(0, 1fr))`;
    const themeA = film.theme?.accentA || film.theme?.accent || '#3a7bfd';
    const themeB = film.theme?.accentB || '#a45cf6';
    const themeC = film.theme?.accentC || '#10b981';
    const palette = [
      [themeA, themeB],
      [themeB, themeC],
      [themeC, themeA],
    ];
    const items = s.data.items || [];
    const tiles = items.map((it, i) => {
      const kind = it.kind || 'text';
      const t = el('div', `bento-tile bento-k-${kind}`, grid);
      if (it.area) t.style.gridArea = it.area;
      const [fallbackA, fallbackB] = palette[i % palette.length];
      const color = it.color || fallbackA;
      const color2 = it.color2 || it.color || fallbackB;
      t.style.setProperty('--tile-a', color);
      t.style.setProperty('--tile-b', color2);
      const o = { t, kind, it, color, color2, parts: [] };
      const icon = s.icons && s.icons[i];
      const gid = `bg${bentoSeq++}`;

      if (kind === 'hero') {
        const vid = s.videos && s.videos[i];
        if (vid) {
          t.classList.add('bento-k-brand');
          o.bg = createMediaEl(t, 'bento-hero-bg', vid); o.vid = vid;
          el('div', 'bento-hero-veil', t);
        } else if (isEditorial) {
          t.classList.add('bento-k-editorial-hero');
          t.style.background = color;
          // Crisp architectural geometric motif (quarter-circle + grid corner) instead of blurry SaaS gradient
          const geo = svgEl('svg', { class: 'bento-hero-geo', viewBox: '0 0 400 400', preserveAspectRatio: 'none' }, t);
          svgEl('path', { d: 'M 400 0 L 400 180 A 180 180 0 0 1 220 0 Z', fill: color2, opacity: '0.26' }, geo);
          svgEl('path', { d: 'M 0 400 L 0 250 A 150 150 0 0 1 150 400 Z', fill: '#000000', opacity: '0.12' }, geo);
          svgEl('line', { x1: 0, y1: 120, x2: 400, y2: 120, stroke: 'rgba(255,255,255,0.16)', 'stroke-width': '1' }, geo);
          svgEl('line', { x1: 120, y1: 0, x2: 120, y2: 400, stroke: 'rgba(255,255,255,0.16)', 'stroke-width': '1' }, geo);
        } else {
          t.style.background = `linear-gradient(135deg, ${color}, ${color2})`;
          el('div', 'bento-hero-grid', t);
          const orbit = svgEl('svg', { class: 'bento-hero-orbit', viewBox: '0 0 420 420' }, t);
          const defs = svgEl('defs', null, orbit);
          const rg = svgEl('radialGradient', { id: `${gid}-glow`, cx: '50%', cy: '50%', r: '50%' }, defs);
          svgEl('stop', { offset: '0%', 'stop-color': '#ffffff', 'stop-opacity': '0.26' }, rg);
          svgEl('stop', { offset: '60%', 'stop-color': '#ffffff', 'stop-opacity': '0.06' }, rg);
          svgEl('stop', { offset: '100%', 'stop-color': '#ffffff', 'stop-opacity': '0' }, rg);
          svgEl('circle', { cx: 210, cy: 210, r: 195, fill: `url(#${gid}-glow)` }, orbit);
          o.rings = [112, 152, 192].map((r, ri) => {
            const g = svgEl('g', null, orbit);
            svgEl('circle', {
              cx: 210, cy: 210, r,
              fill: 'none',
              stroke: 'rgba(255,255,255,0.22)',
              'stroke-width': ri === 1 ? '1.6' : '1.1',
              'stroke-dasharray': ri === 1 ? '7 7' : ri === 2 ? '2 8' : 'none',
            }, g);
            const dot = svgEl('circle', { cx: 210 + r, cy: 210, r: ri === 0 ? 4.5 : 3.5, fill: '#ffffff', opacity: '0.85' }, g);
            return { g, r, dot, speed: (ri % 2 === 0 ? 1 : -1) * (12 - ri * 3) };
          });
        }
        const m = s.imgs && s.imgs[i];
        if (m) { const mk = el('img', 'bento-hero-mark', t); mk.src = m.src; o.parts.push(mk); }
        else if (icon) { const ic = el('div', 'bento-hero-icon', t); maskIcon(ic, icon); o.parts.push(ic); }
        else if (it.badge) { o.parts.push(el('div', 'bento-hero-emblem', t, it.badge)); }
        o.parts.push(el('div', 'bento-hero-word', t, it.label || ''));
        if (it.sub) o.parts.push(el('div', 'bento-hero-sub', t, it.sub));
        if (Array.isArray(it.list) && it.list.length) {
          const tags = el('div', 'bento-hero-tags', t);
          for (const tag of it.list) el('span', 'bento-hero-tag', tags, tag);
          o.parts.push(tags);
        }
      } else if (kind === 'gauge') {
        el('div', 'bento-glow', t);
        const viz = el('div', 'bento-viz bento-viz-gauge', t);
        const svg = svgEl('svg', { class: 'bento-svg', viewBox: '0 0 240 148' }, viz);
        const defs = svgEl('defs', null, svg);
        const lg = svgEl('linearGradient', { id: `${gid}-arc`, x1: '0%', y1: '100%', x2: '100%', y2: '0%' }, defs);
        svgEl('stop', { offset: '0%', 'stop-color': color }, lg);
        svgEl('stop', { offset: '100%', 'stop-color': color2 }, lg);
        const cx = 120, cy = 104, r = 72;
        const startDeg = 160, sweepDeg = 220;
        const pt = (deg, rad) => {
          const a = (deg * Math.PI) / 180;
          return [cx + Math.cos(a) * rad, cy + Math.sin(a) * rad];
        };
        const arcPath = (a0, a1, rad) => {
          const [x0, y0] = pt(a0, rad);
          const [x1, y1] = pt(a1, rad);
          const large = Math.abs(a1 - a0) > 180 ? 1 : 0;
          return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${rad} ${rad} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
        };
        const ticks = [];
        const tickCount = 19;
        for (let k = 0; k < tickCount; k++) {
          const frac = k / (tickCount - 1);
          const deg = startDeg + frac * sweepDeg;
          const [x0, y0] = pt(deg, r + 11);
          const [x1, y1] = pt(deg, r + (k % 3 === 0 ? 18 : 15));
          const ln = svgEl('line', {
            x1: x0.toFixed(1), y1: y0.toFixed(1), x2: x1.toFixed(1), y2: y1.toFixed(1),
            stroke: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(29,29,31,0.16)',
            'stroke-width': k % 3 === 0 ? '2.2' : '1.4',
            'stroke-linecap': 'round',
          }, svg);
          ticks.push({ ln, frac });
        }
        svgEl('path', {
          d: arcPath(startDeg, startDeg + sweepDeg, r),
          fill: 'none',
          stroke: isDark ? 'rgba(255,255,255,0.11)' : 'rgba(29,29,31,0.1)',
          'stroke-width': '11',
          'stroke-linecap': 'round',
        }, svg);
        const arcLen = (sweepDeg * Math.PI / 180) * r;
        const fillArc = svgEl('path', {
          d: arcPath(startDeg, startDeg + sweepDeg, r),
          fill: 'none',
          stroke: `url(#${gid}-arc)`,
          'stroke-width': '11',
          'stroke-linecap': 'round',
          'stroke-dasharray': arcLen.toFixed(2),
          'stroke-dashoffset': arcLen.toFixed(2),
        }, svg);
        const halo = svgEl('circle', { cx: 0, cy: 0, r: 10, fill: color2, opacity: '0.32' }, svg);
        const tip = svgEl('circle', { cx: 0, cy: 0, r: 5.2, fill: '#ffffff', stroke: color2, 'stroke-width': '2.4' }, svg);
        const readout = el('div', 'bento-gauge-readout', viz, it.display || it.label || '');
        const footer = el('div', 'bento-footer', t);
        const headRow = el('div', 'bento-head-row', footer);
        el('div', 'bento-head', headRow, it.label || '');
        if (it.badge) el('span', 'bento-badge', headRow, it.badge);
        if (it.sub) el('div', 'bento-sub', footer, it.sub);
        o.gauge = {
          ticks, fillArc, arcLen, halo, tip, pt, startDeg, sweepDeg, r,
          targetFrac: clamp(typeof it.value === 'number' ? it.value : 0.82, 0.15, 1),
          readout,
          metric: parseMetric(it.display || it.label || ''),
        };
      } else if (kind === 'pulse') {
        el('div', 'bento-glow', t);
        if (it.badge) {
          const pill = el('div', 'bento-live-pill', t);
          o.liveDot = el('span', 'bento-live-dot', pill);
          el('span', '', pill, it.badge);
        }
        const viz = el('div', 'bento-viz bento-viz-pulse', t);
        const svg = svgEl('svg', { class: 'bento-svg', viewBox: '0 0 280 128' }, viz);
        const defs = svgEl('defs', null, svg);
        const lg = svgEl('linearGradient', { id: `${gid}-line`, x1: '0%', y1: '0%', x2: '100%', y2: '0%' }, defs);
        svgEl('stop', { offset: '0%', 'stop-color': color }, lg);
        svgEl('stop', { offset: '100%', 'stop-color': color2 }, lg);
        const ag = svgEl('linearGradient', { id: `${gid}-area`, x1: '0%', y1: '0%', x2: '0%', y2: '100%' }, defs);
        svgEl('stop', { offset: '0%', 'stop-color': color2, 'stop-opacity': isDark ? '0.32' : '0.24' }, ag);
        svgEl('stop', { offset: '100%', 'stop-color': color2, 'stop-opacity': '0' }, ag);
        [30, 62, 94].forEach((y) => {
          svgEl('line', {
            x1: 8, y1: y, x2: 272, y2: y,
            stroke: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(29,29,31,0.07)',
            'stroke-width': '1',
            'stroke-dasharray': '4 5',
          }, svg);
        });
        const area = svgEl('path', { fill: `url(#${gid}-area)` }, svg);
        const trace = svgEl('path', {
          fill: 'none', stroke: `url(#${gid}-line)`, 'stroke-width': '3.4',
          'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        }, svg);
        const ring = svgEl('circle', { cx: 0, cy: 0, r: 9, fill: 'none', stroke: color2, 'stroke-width': '2', opacity: '0' }, svg);
        const dot = svgEl('circle', { cx: 0, cy: 0, r: 4.8, fill: '#ffffff', stroke: color2, 'stroke-width': '2.4' }, svg);
        const footer = el('div', 'bento-footer', t);
        const metricNode = it.display ? el('div', 'bento-metric', footer, it.display) : null;
        el('div', 'bento-head', footer, it.label || '');
        if (it.sub) el('div', 'bento-sub', footer, it.sub);
        o.pulse = { area, trace, ring, dot, metricNode, metric: parseMetric(it.display || '') };
      } else if (kind === 'nodes') {
        el('div', 'bento-glow', t);
        const viz = el('div', 'bento-viz bento-viz-nodes', t);
        const svg = svgEl('svg', { class: 'bento-svg', viewBox: '0 0 280 144' }, viz);
        const cx = 140, cy = 72;
        [34, 60].forEach((ry, ri) => {
          svgEl('ellipse', {
            cx, cy, rx: ry * 1.92, ry,
            fill: 'none',
            stroke: isDark ? 'rgba(255,255,255,0.09)' : 'rgba(29,29,31,0.09)',
            'stroke-width': '1.1',
            'stroke-dasharray': ri === 1 ? '4 5' : 'none',
          }, svg);
        });
        const count = clamp(typeof it.value === 'number' ? Math.round(it.value) : 18, 4, 24);
        const innerCount = Math.min(6, Math.max(3, Math.round(count / 3)));
        const outerCount = Math.max(1, count - innerCount);
        const pts = [];
        for (let k = 0; k < innerCount; k++) {
          const a = (k / innerCount) * Math.PI * 2 - Math.PI / 2;
          pts.push({ x: cx + Math.cos(a) * 65, y: cy + Math.sin(a) * 34, tier: 0, idx: k });
        }
        for (let k = 0; k < outerCount; k++) {
          const a = ((k + 0.5) / outerCount) * Math.PI * 2 - Math.PI / 2;
          pts.push({ x: cx + Math.cos(a) * 116, y: cy + Math.sin(a) * 58, tier: 1, idx: innerCount + k });
        }
        const edges = pts.map((p) => {
          const len = Math.hypot(p.x - cx, p.y - cy);
          const ln = svgEl('line', {
            x1: cx, y1: cy, x2: p.x.toFixed(1), y2: p.y.toFixed(1),
            stroke: p.tier === 0 ? color : color2,
            'stroke-opacity': isDark ? '0.45' : '0.38',
            'stroke-width': p.tier === 0 ? '1.5' : '1.1',
            'stroke-dasharray': len.toFixed(1),
            'stroke-dashoffset': len.toFixed(1),
          }, svg);
          return { ln, len, p };
        });
        const hubHalo = svgEl('circle', { cx, cy, r: 16, fill: color, opacity: '0.24' }, svg);
        svgEl('circle', { cx, cy, r: 7.5, fill: '#ffffff', stroke: color, 'stroke-width': '3' }, svg);
        const dots = pts.map((p) => {
          const halo = svgEl('circle', { cx: p.x.toFixed(1), cy: p.y.toFixed(1), r: 7.5, fill: p.tier === 0 ? color : color2, opacity: '0' }, svg);
          const dot = svgEl('circle', { cx: p.x.toFixed(1), cy: p.y.toFixed(1), r: p.tier === 0 ? 4.2 : 3.4, fill: p.tier === 0 ? color : color2, opacity: '0' }, svg);
          return { halo, dot, p };
        });
        const footer = el('div', 'bento-footer', t);
        const metricRow = el('div', 'bento-head-row', footer);
        const metricNode = el('div', 'bento-metric', metricRow, it.display || String(count));
        if (it.badge) el('span', 'bento-badge', metricRow, it.badge);
        el('div', 'bento-head', footer, it.label || '');
        if (it.sub) el('div', 'bento-sub', footer, it.sub);
        o.nodes = { edges, dots, hubHalo, metricNode, metric: parseMetric(it.display || String(count)) };
      } else if (kind === 'bars') {
        el('div', 'bento-glow', t);
        const viz = el('div', 'bento-viz bento-viz-bars', t);
        const svg = svgEl('svg', { class: 'bento-svg', viewBox: '0 0 260 124' }, viz);
        const defs = svgEl('defs', null, svg);
        const lg = svgEl('linearGradient', { id: `${gid}-bar`, x1: '0%', y1: '100%', x2: '0%', y2: '0%' }, defs);
        svgEl('stop', { offset: '0%', 'stop-color': color }, lg);
        svgEl('stop', { offset: '100%', 'stop-color': color2 }, lg);
        [26, 62, 98].forEach((y) => {
          svgEl('line', {
            x1: 12, y1: y, x2: 248, y2: y,
            stroke: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(29,29,31,0.08)',
            'stroke-width': '1', 'stroke-dasharray': '4 5',
          }, svg);
        });
        const vals = Array.isArray(it.values) && it.values.length ? it.values : [34, 48, 42, 66, 78, 98];
        const maxV = Math.max(...vals, 1);
        const slotW = 224 / vals.length;
        const barW = Math.min(28, slotW * 0.62);
        const rects = vals.map((v, bi) => {
          const x = 18 + bi * slotW + (slotW - barW) / 2;
          const maxH = 88 * (v / maxV);
          const isLead = bi === vals.length - 1;
          const r = svgEl('rect', {
            x: x.toFixed(1), y: 108, width: barW.toFixed(1), height: 0, rx: 5,
            fill: isLead ? `url(#${gid}-bar)` : (isDark ? 'rgba(255,255,255,0.22)' : 'rgba(29,29,31,0.16)'),
          }, svg);
          return { r, maxH, isLead };
        });
        const footer = el('div', 'bento-footer', t);
        if (it.display) el('div', 'bento-metric', footer, it.display);
        el('div', 'bento-head', footer, it.label || '');
        if (it.sub) el('div', 'bento-sub', footer, it.sub);
        o.bars = rects;
      } else if (kind === 'flow') {
        el('div', 'bento-glow', t);
        const flow = el('div', 'bento-flow', t);
        const rail = el('div', 'bento-flow-rail', flow);
        const railFill = el('div', 'bento-flow-rail-fill', rail);
        const steps = (it.list || ['Verify', 'Canary', 'Cutover']).slice(0, 4).map((name) => {
          const row = el('div', 'bento-flow-step', flow);
          const badge = el('div', 'bento-flow-check', row);
          const svg = svgEl('svg', { viewBox: '0 0 16 16', class: 'bento-check-svg' }, badge);
          svgEl('path', { d: 'M3.5 8.5 L6.6 11.4 L12.5 4.8', fill: 'none', stroke: '#ffffff', 'stroke-width': '2.2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, svg);
          el('span', 'bento-flow-name', row, name);
          const state = el('span', 'bento-flow-state', row, 'OK');
          return { row, badge, state };
        });
        const footer = el('div', 'bento-footer', t);
        const headRow = el('div', 'bento-head-row', footer);
        el('div', 'bento-head', headRow, it.label || '');
        if (it.badge) el('span', 'bento-badge', headRow, it.badge);
        if (it.sub) el('div', 'bento-sub', footer, it.sub);
        o.flow = { railFill, steps };
      } else if (kind === 'icon') {
        el('div', 'bento-glow', t);
        const ic = el('div', 'bento-icon', t); if (icon) maskIcon(ic, icon); ic.style.background = color; o.parts.push(ic);
        el('div', 'bento-head', t, it.label || '');
        if (it.sub) el('div', 'bento-sub', t, it.sub);
      } else if (kind === 'chips') {
        el('div', 'bento-glow', t);
        const row = el('div', 'bento-chips', t);
        for (const c of it.list || []) {
          const chip = el('div', 'bento-chip', row);
          if (icon) { const ci = el('span', 'bento-chip-icon', chip); maskIcon(ci, icon); ci.style.background = color; }
          else { const dot = el('span', 'bento-chip-dot', chip); dot.style.background = color; }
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
          line.style.color = r === 1 ? color : (isDark ? 'rgba(245,247,251,0.34)' : '#1d1d1f');
          o.parts.push(line);
        }
        el('div', 'bento-head', t, it.label || '');
      } else if (kind === 'diff') {
        el('div', 'bento-glow', t);
        const box = el('div', 'bento-diff', t);
        [[0.7, 0], [0.5, 1], [0.84, 1], [0.38, -1], [0.62, 1], [0.46, 0], [0.74, -1], [0.56, 1], [0.9, 1], [0.42, 0], [0.66, 1], [0.3, -1]].forEach(([w, sign]) => {
          const line = el('div', `bento-dline ${sign > 0 ? 'add' : sign < 0 ? 'del' : ''}`, box);
          line.dataset.w = String(w); o.parts.push(line);
        });
        el('div', 'bento-head', t, it.label || '');
        if (it.sub) el('div', 'bento-sub', t, it.sub);
      } else if (kind === 'search') {
        el('div', 'bento-glow', t);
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
        el('div', 'bento-glow', t);
        const big = el('div', 'bento-big', t, it.display || it.label || '');
        big.style.backgroundImage = `linear-gradient(100deg, ${color}, ${color2})`;
        o.parts.push(big);
        if (it.sub) el('div', 'bento-sub', t, it.sub);
      }
      return o;
    });
    let laidOut = false;
    const layoutOnce = () => {
      if (laidOut) return; laidOut = true;
      const maxFs = Math.round(H * 0.068);
      const minFs = Math.round(H * 0.032);
      for (const o of tiles) {
        for (const n of o.parts) {
          if (!n.classList || !n.classList.contains('bento-big')) continue;
          let fs = maxFs;
          n.style.fontSize = `${fs}px`;
          while (fs > minFs && n.scrollWidth > n.clientWidth) { fs -= 2; n.style.fontSize = `${fs}px`; }
        }
      }
      const box = (o) => { const r = o.t.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
      const hero = tiles.find((o) => o.kind === 'hero') || tiles[0];
      const [hx0, hy0] = box(hero);
      const dist = tiles.map((o) => { const [x, y] = box(o); return Math.hypot(x - hx0, y - hy0); });
      const order = tiles.map((_, i) => i).sort((a, b) => dist[a] - dist[b]);
      order.forEach((i, k) => { tiles[i].at = k === 0 ? -0.2 : 0.08 + k * 0.08; });
    };
    tiles.forEach((o, k) => { o.at = k * 0.08; });
    return (lt, layer) => {
      layoutOnce();
      const pending = [];
      for (const o of tiles) {
        const since = lt - o.at, k = spring(since, 0.5);
        o.t.style.opacity = String(clamp(since / 0.2, 0, 1));
        o.t.style.transform = `scale(${0.92 + 0.08 * k})`;
        const p = lt - o.at - 0.14;
        if (o.kind === 'hero') {
          if (o.bg) pending.push(syncMedia(o.bg, o.vid, lt, layer && layer._runtime));
          else o.t.style.backgroundPosition = '50% 50%';
          if (o.rings) {
            const settle = kease(clamp(p / 1.15, 0, 1));
            o.rings.forEach((rg, ri) => {
              const deg = ri * 42 + (ri % 2 === 0 ? 1 : -1) * (1 - settle) * 18;
              rg.g.setAttribute('transform', `translate(210 210) rotate(${deg.toFixed(2)}) translate(-210 -210)`);
            });
          }
          o.parts.forEach((n, j) => { const q = spring(p - j * 0.11, 0.5); n.style.opacity = String(clamp((p - j * 0.11) / 0.2, 0, 1)); n.style.transform = `translateY(${(1 - q) * 22}px) scale(${0.96 + 0.04 * q})`; });
        } else if (o.kind === 'gauge' && o.gauge) {
          const g = o.gauge;
          const prog = kease(clamp(p / 1.1, 0, 1));
          const frac = clamp(g.targetFrac * prog, 0, 1);
          g.fillArc.setAttribute('stroke-dashoffset', (g.arcLen * (1 - frac)).toFixed(2));
          const [tx, ty] = g.pt(g.startDeg + frac * g.sweepDeg, g.r);
          g.tip.setAttribute('cx', tx.toFixed(2));
          g.tip.setAttribute('cy', ty.toFixed(2));
          g.halo.setAttribute('cx', tx.toFixed(2));
          g.halo.setAttribute('cy', ty.toFixed(2));
          g.halo.setAttribute('r', '10');
          const showTip = clamp(p / 0.25, 0, 1);
          g.tip.setAttribute('opacity', String(showTip));
          g.halo.setAttribute('opacity', String(showTip * 0.3));
          g.ticks.forEach((tk) => {
            const lit = tk.frac <= frac + 0.01;
            tk.ln.setAttribute('stroke', lit ? o.color2 : (isDark ? 'rgba(255,255,255,0.16)' : 'rgba(29,29,31,0.16)'));
          });
          if (g.metric) g.readout.textContent = formatMetric(g.metric, prog);
        } else if (o.kind === 'pulse' && o.pulse) {
          const pl = o.pulse;
          const reveal = kease(clamp(p / 1.0, 0, 1));
          const xStart = 12, xEnd = 268;
          const curEnd = xStart + (xEnd - xStart) * Math.max(0.06, reveal);
          const steps = 48;
          const pts = [];
          for (let si = 0; si <= steps; si++) {
            const u = si / steps;
            const x = xStart + (curEnd - xStart) * u;
            const normX = (x - xStart) / (xEnd - xStart);
            const swapPeak = Math.exp(-Math.pow((normX - 0.44) / 0.065, 2)) * 46;
            const dip = -Math.exp(-Math.pow((normX - 0.52) / 0.045, 2)) * 16;
            const base = normX > 0.5 ? 58 : 78;
            const y = clamp(base - swapPeak - dip, 16, 108);
            pts.push([x, y]);
          }
          const dLine = pts.map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
          const [lastX, lastY] = pts[pts.length - 1];
          pl.trace.setAttribute('d', dLine);
          pl.area.setAttribute('d', `${dLine} L ${lastX.toFixed(1)} 118 L ${xStart} 118 Z`);
          const showDot = clamp(p / 0.2, 0, 1);
          pl.dot.setAttribute('cx', lastX.toFixed(1));
          pl.dot.setAttribute('cy', lastY.toFixed(1));
          pl.dot.setAttribute('opacity', String(showDot));
          pl.ring.setAttribute('cx', lastX.toFixed(1));
          pl.ring.setAttribute('cy', lastY.toFixed(1));
          pl.ring.setAttribute('r', '10');
          pl.ring.setAttribute('opacity', String(showDot * 0.35));
          if (o.liveDot) o.liveDot.style.opacity = '1';
          if (pl.metricNode && pl.metric) pl.metricNode.textContent = formatMetric(pl.metric, reveal);
        } else if (o.kind === 'nodes' && o.nodes) {
          const nd = o.nodes;
          const totalProg = kease(clamp(p / 1.1, 0, 1));
          nd.hubHalo.setAttribute('r', '15');
          nd.edges.forEach((e, idx) => {
            const delay = e.p.tier * 0.24 + (idx % 6) * 0.05;
            const ep = kease(clamp((p - delay) / 0.55, 0, 1));
            e.ln.setAttribute('stroke-dashoffset', (e.len * (1 - ep)).toFixed(1));
          });
          nd.dots.forEach((d, idx) => {
            const delay = d.p.tier * 0.24 + (idx % 6) * 0.05 + 0.22;
            const dp = spring(p - delay, 0.42);
            const alpha = clamp((p - delay) / 0.16, 0, 1);
            d.dot.setAttribute('opacity', String(alpha));
            d.dot.setAttribute('r', ((d.p.tier === 0 ? 4.2 : 3.4) * Math.max(0.1, dp)).toFixed(2));
            d.halo.setAttribute('opacity', String(alpha * 0.26));
            d.halo.setAttribute('r', (7.5 * Math.max(0.1, dp)).toFixed(2));
          });
          if (nd.metricNode && nd.metric) nd.metricNode.textContent = formatMetric(nd.metric, totalProg);
        } else if (o.kind === 'bars' && o.bars) {
          o.bars.forEach((b, bi) => {
            const bp = spring(p - bi * 0.09, 0.55);
            const h = Math.max(0, b.maxH * bp);
            b.r.setAttribute('height', h.toFixed(1));
            b.r.setAttribute('y', (108 - h).toFixed(1));
          });
        } else if (o.kind === 'flow' && o.flow) {
          const fl = o.flow;
          const n = fl.steps.length;
          const overall = kease(clamp(p / (0.35 + n * 0.34), 0, 1));
          fl.railFill.style.height = `${(overall * 100).toFixed(1)}%`;
          fl.steps.forEach((st, idx) => {
            const t0 = 0.08 + idx * 0.34;
            const sp = spring(p - t0, 0.45);
            const done = clamp((p - t0 - 0.14) / 0.22, 0, 1);
            st.row.style.opacity = String(clamp((p - t0 + 0.1) / 0.2, 0, 1));
            st.row.style.transform = `translateX(${(1 - sp) * -18}px)`;
            st.row.classList.toggle('done', done > 0.5);
            st.badge.style.transform = `scale(${0.75 + 0.25 * spring(p - t0 - 0.12, 0.38)})`;
            st.state.style.opacity = String(done);
          });
        } else if (o.kind === 'icon' || o.kind === 'text' || o.kind === 'ui') {
          const n = o.parts[0]; if (!n) continue;
          const q = spring(p, 0.45);
          n.style.opacity = String(clamp(p / 0.2, 0, 1));
          n.style.transform = o.kind === 'ui' ? `translateY(${(1 - q) * 40}px)` : `scale(${0.7 + 0.3 * q})`;
        } else if (o.kind === 'chips') {
          o.parts.forEach((n, j) => {
            const q = spring(p - j * 0.16, 0.45);
            n.style.opacity = String(clamp((p - j * 0.16) / 0.18, 0, 1));
            n.style.transform = `translateX(${(1 - q) * -26}px)`;
          });
        } else if (o.kind === 'marquee') {
          o.parts.forEach((n, j) => { const dir = j % 2 ? 1 : -1; n.style.transform = `translateX(${dir * (lt * 38) - (dir > 0 ? 400 : 0)}px)`; n.style.opacity = String(clamp(p / 0.3, 0, 1)); });
        } else if (o.kind === 'diff') {
          o.parts.forEach((n, j) => { const q = kease(clamp((p - j * 0.08) / 0.5, 0, 1)); n.style.width = `${Number(n.dataset.w) * 100 * q}%`; });
        } else if (o.kind === 'search') {
          const text = (o.it.list && o.it.list[0]) || '';
          const nChars = clamp(Math.floor((p - 0.2) * 9), 0, text.length);
          o.typed.textContent = text.slice(0, nChars);
          o.caret.style.opacity = String(nChars < text.length ? 1 : 0);
        }
      }
      const z = 1.03 - 0.03 * kease(clamp((lt - 0.15) / 1.4, 0, 1));
      cam.style.transform = `translate(${W / 2}px, ${H / 2}px) scale(${z}) translate(${-W / 2}px, ${-H / 2}px)`;
      return pending.length ? Promise.all(pending) : undefined;
    };
  }

  function motionBars(root, s) {
    const isEditorial = film.theme?.surfaceStyle === 'editorial';
    const isDark = s.data.tone ? s.data.tone === 'dark' : film.theme?.mode === 'dark';
    flat(root, isEditorial ? 'brand-ed' : (isDark ? 'bento-dark' : 'bento'));
    if (isDark && !isEditorial) root.classList.add('bars-dark');
    if (isEditorial) {
      root.classList.add('bars-editorial');
      const bar = el('div', 'editorial-accent-bar', root);
      el('span', 'ea-1', bar);
      el('span', 'ea-2', bar);
      el('span', 'ea-3', bar);
    }
    const box = el('div', 'bars', root);
    if (s.data.subtitle) el('div', 'bars-kicker', box, s.data.subtitle);
    el('div', 'bars-title', box, s.data.title || '');
    const themeColors = [
      film.theme?.accentA || film.theme?.accent || '#3a7bfd',
      film.theme?.accentB || '#a45cf6',
      film.theme?.accentC || '#10b981',
      film.theme?.accentD || '#f59e0b',
    ];
    const items = s.data.items || [];
    const max = Math.max(...items.map((i) => i.value || 0), 1);
    const rows = items.map((it, i) => {
      const row = el('div', 'bars-row', box);
      const head = el('div', 'bars-head', row);
      el('span', 'bars-name', head, it.label || '');
      if (it.sub) el('span', 'bars-sub', head, it.sub);
      const val = el('span', 'bars-value', head, it.display ?? String(it.value ?? ''));
      const track = el('div', 'bars-track', row);
      const fill = el('div', `bars-fill${i === 0 ? ' lead' : ''}`, track);
      fill.style.background = it.color || themeColors[i % themeColors.length];
      return { fill, val, frac: (it.value || 0) / max, at: 0.35 + i * 0.28 };
    });
    const build = (s.data.mode || 'build') === 'build';
    return (lt) => {
      for (const r of rows) {
        const p = build ? kease(clamp((lt - r.at) / 0.85, 0, 1)) : 1;
        r.fill.style.width = `${r.frac * 100 * p}%`;
        r.val.style.opacity = String(build ? clamp((lt - r.at - 0.6) / 0.25, 0, 1) : 1);
      }
    };
  }

  function themePalette() {
    return [
      film.theme?.accentA || film.theme?.accent || '#0071e3',
      film.theme?.accentB || '#8b5cf6',
      film.theme?.accentC || '#10b981',
      film.theme?.accentD || '#f59e0b',
    ];
  }

  function setupMotionSurface(root, s, defaultDark = false) {
    const isEditorial = film.theme?.surfaceStyle === 'editorial';
    const isDark = s.data.tone ? s.data.tone === 'dark' : (film.theme?.mode ? film.theme.mode === 'dark' : defaultDark);
    if (isDark && !isEditorial) root.classList.add('bento-dark');
    if (isEditorial) root.classList.add('bento-editorial');
    el('div', 'ak-studio-bg', root);
    if (isEditorial) {
      const bar = el('div', 'editorial-accent-bar', root);
      el('span', 'ea-1', bar);
      el('span', 'ea-2', bar);
      el('span', 'ea-3', bar);
    }
    return { isEditorial, isDark, palette: themePalette() };
  }

  function buildMotionHeader(parent, s, alignLeft = false) {
    if (!s.data.title && !s.data.subtitle) return null;
    const head = el('div', `ak-head${alignLeft ? ' left' : ''}`, parent);
    if (s.data.subtitle) el('div', 'ak-kicker', head, s.data.subtitle);
    if (s.data.title) el('div', 'ak-title', head, s.data.title);
    return head;
  }

  function makeSquircle(parent, glyphUrl, color) {
    const sq = el('div', 'ak-squircle', parent);
    sq.style.setProperty('--ic-c', color);
    const ic = el('div', 'ak-squircle-glyph', sq);
    maskIcon(ic, glyphUrl || 'sparkles');
    return sq;
  }

  function makeSiliconPattern(parent, variant, isLight, accentColor) {
    const svg = svgEl('svg', { class: 'bp-micro-svg', viewBox: '0 0 200 200', preserveAspectRatio: 'none' }, parent);
    const stroke = isLight
      ? 'rgba(15,23,42,0.18)'
      : (accentColor ? `color-mix(in srgb, ${accentColor} 46%, rgba(255,255,255,0.28))` : 'rgba(125,211,252,0.34)');
    const fill = isLight
      ? 'rgba(15,23,42,0.065)'
      : (accentColor ? `color-mix(in srgb, ${accentColor} 14%, rgba(255,255,255,0.06))` : 'rgba(125,211,252,0.1)');
    const mode = variant % 5;
    if (mode === 0) {
      // Multi-core CPU tile array (4x4 clusters with sub-caches)
      for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
        svgEl('rect', { x: 8 + c * 47, y: 8 + r * 47, width: 40, height: 40, rx: 2, fill, stroke, 'stroke-width': '1' }, svg);
        svgEl('rect', { x: 14 + c * 47, y: 14 + r * 47, width: 14, height: 28, fill: 'none', stroke, 'stroke-width': '0.7' }, svg);
        svgEl('line', { x1: 32 + c * 47, y1: 14 + r * 47, x2: 43 + c * 47, y2: 14 + r * 47, stroke, 'stroke-width': '0.8' }, svg);
        svgEl('line', { x1: 32 + c * 47, y1: 22 + r * 47, x2: 43 + c * 47, y2: 22 + r * 47, stroke, 'stroke-width': '0.8' }, svg);
        svgEl('line', { x1: 32 + c * 47, y1: 30 + r * 47, x2: 43 + c * 47, y2: 30 + r * 47, stroke, 'stroke-width': '0.8' }, svg);
      }
    } else if (mode === 1) {
      // Dense GPU shader columns
      for (let c = 0; c < 8; c++) {
        svgEl('rect', { x: 8 + c * 23.5, y: 8, width: 18, height: 184, rx: 1.5, fill, stroke, 'stroke-width': '0.8' }, svg);
        for (let r = 0; r < 10; r++) {
          svgEl('line', { x1: 10 + c * 23.5, y1: 18 + r * 17.5, x2: 24 + c * 23.5, y2: 18 + r * 17.5, stroke, 'stroke-width': '0.7' }, svg);
        }
      }
    } else if (mode === 2) {
      // Display / IO timing matrix
      for (let r = 0; r < 8; r++) for (let c = 0; c < 6; c++) {
        svgEl('rect', { x: 8 + c * 31, y: 8 + r * 23, width: 25, height: 17, rx: 1, fill: (r + c) % 3 === 0 ? fill : 'none', stroke, 'stroke-width': '0.85' }, svg);
      }
    } else if (mode === 3) {
      // High-bandwidth memory fabric banks
      for (let r = 0; r < 6; r++) {
        svgEl('rect', { x: 8, y: 10 + r * 31, width: 184, height: 22, rx: 1.5, fill, stroke, 'stroke-width': '0.85' }, svg);
        for (let c = 1; c < 12; c++) {
          svgEl('line', { x1: 8 + c * 15.5, y1: 10 + r * 31, x2: 8 + c * 15.5, y2: 32 + r * 31, stroke, 'stroke-width': '0.65' }, svg);
        }
      }
    } else {
      // Neural Engine systolic grid
      for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
        svgEl('rect', { x: 8 + c * 23.5, y: 8 + r * 23.5, width: 18, height: 18, rx: 1.5, fill: (r % 2 === 0 && c % 2 === 0) ? fill : 'none', stroke, 'stroke-width': '0.85' }, svg);
      }
    }
    return svg;
  }

  /* ── 1. Compare: Cinematic Split-Canvas Before / After ────────────────── */
  function motionCompare(root, s) {
    const { palette } = setupMotionSurface(root, s, false);
    const stage = el('div', 'ak-stage', root);
    const head = buildMotionHeader(stage, s);
    const split = el('div', 'cmp-split', stage);
    const items = (s.data.items || []).slice(0, 2);
    const warnSvg = '<svg viewBox="0 0 24 24" fill="none"><path d="M12 3.2L2.6 20h18.8L12 3.2z" stroke="#f59e0b" stroke-width="2.1" stroke-linejoin="round"/><path d="M12 9.4v4.6M12 17.2v.2" stroke="#f59e0b" stroke-width="2.2" stroke-linecap="round"/></svg>';
    const okSvg = (c) => `<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9.5" stroke="${c}" stroke-width="2.1"/><path d="M8 12.2l2.8 2.8L16.2 9.2" stroke="${c}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

    const buildPane = (it, idx) => {
      const tone = it.tone || (idx === 0 ? 'warn' : 'ok');
      const color = it.color || (tone === 'warn' ? '#f59e0b' : palette[0]);
      const pane = el('div', `cmp-pane tone-${tone}`, split);
      pane.style.setProperty('--cmp-c', color);
      const top = el('div', '', pane);
      if (it.badge) el('div', 'cmp-eyebrow', top, it.badge);
      el('div', 'cmp-label', top, it.label || '');
      if (it.sub) el('div', 'cmp-sub', top, it.sub);
      const list = el('div', 'cmp-list', pane);
      const rows = (it.list || []).map((txt) => {
        const row = el('div', 'cmp-row', list);
        const mk = el('span', 'cmp-mark', row);
        mk.innerHTML = tone === 'warn' ? warnSvg : okSvg(color);
        el('span', '', row, txt);
        return row;
      });
      if (it.metric || it.display) {
        const ft = el('div', 'cmp-footer', pane);
        el('span', 'cmp-metric', ft, it.metric || it.display);
      }
      return { pane, rows, tone };
    };

    const left = items[0] ? buildPane(items[0], 0) : null;
    const divider = el('div', 'cmp-divider', split);
    const right = items[1] ? buildPane(items[1], 1) : null;

    const times = s.itemAt && s.itemAt.length >= 2 ? s.itemAt : [0.22, 1.05];
    return (lt) => {
      if (head) {
        const hp = smooth(lt / 0.34);
        head.style.opacity = String(hp);
        head.style.transform = `translateY(${(1 - hp) * 14}px)`;
      }
      const divP = kease(clamp((lt - (times[0] + 0.3)) / 0.45, 0, 1));
      divider.style.transform = `scaleY(${divP})`;

      [left, right].forEach((col, ci) => {
        if (!col) return;
        const t0 = times[ci] ?? (0.22 + ci * 0.82);
        const q = spring(lt - t0, 0.5);
        const arrive = clamp((lt - t0) / 0.22, 0, 1);
        const dimLeft = ci === 0 && right && col.tone === 'warn'
          ? 1 - 0.22 * kease(clamp((lt - (times[1] ?? 1.05) - 0.12) / 0.5, 0, 1))
          : 1;
        col.pane.style.opacity = String(arrive * dimLeft);
        col.pane.style.transform = `translateY(${(1 - q) * 24}px)`;
        col.rows.forEach((r, ri) => {
          const rp = spring(lt - (t0 + 0.14 + ri * 0.13), 0.44);
          r.style.opacity = String(clamp((lt - (t0 + 0.14 + ri * 0.13)) / 0.16, 0, 1));
          r.style.transform = `translateX(${(1 - rp) * -18}px)`;
        });
      });
    };
  }

  /* ── 2. Blueprint: High-Density Apple Silicon Die Schematic ───────────── */
  function motionBlueprint(root, s) {
    const { isEditorial, isDark, palette } = setupMotionSurface(root, s, true);
    const isLight = !isDark && !isEditorial;
    if (isLight) root.classList.add('bp-light');
    const stage = el('div', 'ak-stage', root);
    const head = buildMotionHeader(stage, s, true);
    const layout = el('div', 'bp-layout', stage);
    const dieWrap = el('div', 'bp-die-wrap', layout);
    el('div', 'bp-die-halo', dieWrap);
    const die = el('div', 'bp-die', dieWrap);
    const items = s.data.items || [];
    const areas = s.data.areas || [];
    if (areas.length) {
      die.style.gridTemplateAreas = areas.map((r) => `"${r}"`).join(' ');
      const cols = areas[0].trim().split(/\s+/).length;
      die.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
      die.style.gridTemplateRows = `repeat(${areas.length}, minmax(0, 1fr))`;
    } else {
      const cols = items.length <= 4 ? 2 : 3;
      die.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    }

    const blocks = items.map((it, i) => {
      const color = it.color || palette[i % palette.length];
      const b = el('div', 'bp-block', die);
      if (it.area) b.style.gridArea = it.area;
      b.style.setProperty('--bp-c', color);
      makeSiliconPattern(b, i, isLight || isEditorial, color);
      el('div', 'bp-block-badge', b, it.badge || `UNIT ${String(i + 1).padStart(2, '0')}`);
      el('div', 'bp-block-name', b, it.label || '');
      return { node: b, it, color };
    });

    const leaderSvg = svgEl('svg', { class: 'bp-leader-svg' }, layout);
    const leaderGlow = svgEl('path', { fill: 'none', stroke: palette[0], 'stroke-width': '5', opacity: '0.25', 'stroke-linecap': 'round' }, leaderSvg);
    const leaderLine = svgEl('path', { fill: 'none', stroke: palette[0], 'stroke-width': '1.8', 'stroke-linecap': 'round' }, leaderSvg);
    const leaderDot = svgEl('circle', { r: '5', fill: palette[0] }, leaderSvg);

    const detail = el('div', 'bp-detail', layout);
    const dTag = el('div', 'bp-detail-tag', detail, '');
    const dTitle = el('div', 'bp-detail-title', detail, '');
    const dMetric = el('div', 'bp-detail-metric', detail, '');
    const dSub = el('div', 'bp-detail-sub', detail, '');
    const dSpecs = el('div', 'bp-detail-specs', detail);

    const stepSpan = Math.max(0.9, (s.duration - 0.6) / Math.max(1, items.length));
    const times = s.itemAt && s.itemAt.length ? s.itemAt : items.map((_, i) => 0.32 + i * stepSpan);
    let lastActive = -1;

    return (lt) => {
      if (head) {
        const hp = smooth(lt / 0.32);
        head.style.opacity = String(hp);
        head.style.transform = `translateY(${(1 - hp) * 14}px)`;
      }
      const dieQ = spring(lt - 0.08, 0.55);
      die.style.opacity = String(clamp(lt / 0.25, 0, 1));
      die.style.transform = `scale(${0.92 + 0.08 * dieQ})`;

      let k = 0;
      times.forEach((t, i) => { if (lt >= t) k = i; });
      k = clamp(k, 0, Math.max(0, blocks.length - 1));
      const since = lt - (times[k] ?? 0);
      const u = kease(clamp(since / 0.36, 0, 1));

      blocks.forEach((b, i) => {
        const isAct = i === k;
        b.node.classList.toggle('active', isAct);
        b.node.style.opacity = String(isAct ? 1 : 0.72);
      });

      const cur = blocks[k];
      if (!cur) return;
      if (lastActive !== k) {
        lastActive = k;
        dTag.textContent = cur.it.badge || `SUBSYSTEM ${String(k + 1).padStart(2, '0')}`;
        dTag.style.color = cur.color;
        dTitle.textContent = cur.it.label || '';
        dMetric.textContent = cur.it.metric || cur.it.display || '';
        dMetric.style.display = (cur.it.metric || cur.it.display) ? 'block' : 'none';
        dMetric.style.color = cur.color;
        dSub.textContent = cur.it.sub || '';
        dSub.style.display = cur.it.sub ? 'block' : 'none';
        dSpecs.innerHTML = '';
        const specs = cur.it.list || [];
        dSpecs.style.display = specs.length ? 'flex' : 'none';
        specs.forEach((line) => el('div', 'bp-spec-line', dSpecs, line));
      }
      detail.style.opacity = String(clamp(since / 0.2, 0, 1));
      detail.style.transform = `translateY(${(1 - spring(since, 0.42)) * 16}px)`;

      const lr = layout.getBoundingClientRect();
      const br = cur.node.getBoundingClientRect();
      const dr = detail.getBoundingClientRect();
      if (lr.width > 10 && br.width > 4) {
        const x1 = br.right - lr.left + 4;
        const y1 = br.top + br.height / 2 - lr.top;
        const x2 = dr.left - lr.left - 10;
        const y2 = dr.top + dr.height * 0.34 - lr.top;
        const mx = x1 + (x2 - x1) * 0.52;
        const dPath = `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${mx.toFixed(1)} ${y1.toFixed(1)} L ${mx.toFixed(1)} ${y2.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}`;
        const len = Math.abs(mx - x1) + Math.abs(y2 - y1) + Math.abs(x2 - mx) + 2;
        for (const pEl of [leaderGlow, leaderLine]) {
          pEl.setAttribute('d', dPath);
          pEl.setAttribute('stroke', cur.color);
          pEl.setAttribute('stroke-dasharray', len.toFixed(1));
          pEl.setAttribute('stroke-dashoffset', (len * (1 - u)).toFixed(1));
        }
        leaderGlow.setAttribute('opacity', isEditorial ? '0' : '0.26');
        leaderDot.setAttribute('cx', x1.toFixed(1));
        leaderDot.setAttribute('cy', y1.toFixed(1));
        leaderDot.setAttribute('fill', cur.color);
        leaderDot.setAttribute('opacity', String(clamp(since / 0.15, 0, 1)));
      }
    };
  }

  /* ── 3. Routing: Private Cloud Compute Constellation + Aura Gate ──────── */
  function motionRouting(root, s) {
    const { isEditorial, isDark, palette } = setupMotionSurface(root, s, false);

    // Full-bleed WWDC24 Private Cloud Compute constellation mesh backdrop
    if (!isEditorial) {
      const mesh = svgEl('svg', { class: 'rt-mesh-svg', viewBox: '0 0 1280 720', preserveAspectRatio: 'xMidYMid slice' }, root);
      let seed = 42;
      const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      const pts = [];
      for (let i = 0; i < 64; i++) {
        const x = rnd() * 1280;
        const y = rnd() * 720;
        // Leave calm breathing room around center aura
        if (Math.hypot((x - 560) / 210, (y - 390) / 180) < 0.85) continue;
        pts.push([x, y]);
      }
      const lineCol = isDark ? 'rgba(255,255,255,0.085)' : 'rgba(15,23,42,0.075)';
      const dotCol = isDark ? 'rgba(255,255,255,0.24)' : 'rgba(15,23,42,0.22)';
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
          if (d < 165) {
            svgEl('line', {
              x1: pts[i][0].toFixed(1), y1: pts[i][1].toFixed(1),
              x2: pts[j][0].toFixed(1), y2: pts[j][1].toFixed(1),
              stroke: lineCol, 'stroke-width': '1',
            }, mesh);
          }
        }
      }
      pts.forEach(([x, y]) => svgEl('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: '2.2', fill: dotCol }, mesh));
    }

    const stage = el('div', 'ak-stage', root);
    const head = buildMotionHeader(stage, s);
    const canvas = el('div', 'rt-canvas', stage);
    const svg = svgEl('svg', { class: 'rt-svg' }, canvas);

    const inpSpec = s.data.input || { label: 'User Request', sub: 'Context + prompt payload', icon: 'terminal' };
    const inNode = el('div', 'rt-node', canvas);
    makeSquircle(inNode, inpSpec.icon || 'terminal', palette[0]);
    el('div', 'rt-branch-title', inNode, inpSpec.label);
    if (inpSpec.sub) el('div', 'rt-branch-sub', inNode, inpSpec.sub);

    const gateSpec = s.data.gate || { label: 'On-Device Gate', sub: 'Zero-retention policy check', icon: 'shield' };
    const gate = el('div', 'rt-gate', canvas);
    const aura = el('div', 'rt-gate-aura', gate);
    const core = el('div', 'rt-gate-core', aura);
    const gIc = el('div', 'rt-glyph', core);
    maskIcon(gIc, gateSpec.icon || 'shield');
    el('div', 'rt-branch-title', gate, gateSpec.label);
    if (gateSpec.sub) el('div', 'rt-branch-sub', gate, gateSpec.sub);

    const branchCol = el('div', 'rt-branches', canvas);
    const items = s.data.items || [];
    const branches = items.map((it, i) => {
      const color = it.color || palette[i % palette.length];
      const card = el('div', 'rt-branch', branchCol);
      card.style.setProperty('--rt-c', color);
      makeSquircle(card, (s.icons && s.icons[i]) || it.icon || 'check', color);
      const body = el('div', 'rt-branch-body', card);
      el('div', 'rt-branch-title', body, it.label || '');
      if (it.sub) el('div', 'rt-branch-sub', body, it.sub);
      if (it.badge) el('span', 'rt-badge', card, it.badge);
      const glowEl = svgEl('path', { fill: 'none', stroke: color, 'stroke-width': '8', opacity: '0.18', 'stroke-linecap': 'round' }, svg);
      const pathEl = svgEl('path', { fill: 'none', stroke: color, 'stroke-width': '2.6', 'stroke-linecap': 'round' }, svg);
      const pulseEl = svgEl('circle', { r: '6', fill: '#ffffff', stroke: color, 'stroke-width': '3', opacity: '0' }, svg);
      return { card, color, glowEl, pathEl, pulseEl };
    });

    const inPath = svgEl('path', {
      fill: 'none',
      stroke: isDark ? 'rgba(255,255,255,0.45)' : 'rgba(29,29,31,0.3)',
      'stroke-width': '2.5',
      'stroke-linecap': 'round',
    }, svg);
    const inPulse = svgEl('circle', { r: '6', fill: '#ffffff', stroke: palette[0], 'stroke-width': '3', opacity: '0' }, svg);

    const times = s.itemAt && s.itemAt.length === items.length
      ? s.itemAt
      : items.map((_, i) => 0.9 + i * 0.4);

    const evalCubic = (p0, p1, p2, p3, u) => {
      const m = 1 - u;
      return [
        m * m * m * p0[0] + 3 * m * m * u * p1[0] + 3 * m * u * u * p2[0] + u * u * u * p3[0],
        m * m * m * p0[1] + 3 * m * m * u * p1[1] + 3 * m * u * u * p2[1] + u * u * u * p3[1],
      ];
    };

    return (lt) => {
      if (head) {
        const hp = smooth(lt / 0.32);
        head.style.opacity = String(hp);
        head.style.transform = `translateY(${(1 - hp) * 14}px)`;
      }
      const inQ = spring(lt - 0.12, 0.46);
      inNode.style.opacity = String(clamp((lt - 0.12) / 0.18, 0, 1));
      inNode.style.transform = `translateX(${(1 - inQ) * -28}px)`;

      const gQ = spring(lt - 0.48, 0.48);
      gate.style.opacity = String(clamp((lt - 0.48) / 0.2, 0, 1));
      gate.style.transform = `scale(${0.86 + 0.14 * gQ})`;

      const cr = canvas.getBoundingClientRect();
      const ir = inNode.getBoundingClientRect();
      const gr = core.getBoundingClientRect();
      if (cr.width > 10 && ir.width > 4 && gr.width > 4) {
        const ix = ir.right - cr.left;
        const iy = ir.top + ir.height / 2 - cr.top;
        const gxL = gr.left - cr.left;
        const gxR = gr.right - cr.left;
        const gy = gr.top + gr.height / 2 - cr.top;
        const lenIn = Math.max(10, Math.hypot(gxL - ix, gy - iy));
        const inP = kease(clamp((lt - 0.32) / 0.38, 0, 1));
        inPath.setAttribute('d', `M ${ix.toFixed(1)} ${iy.toFixed(1)} L ${gxL.toFixed(1)} ${gy.toFixed(1)}`);
        inPath.setAttribute('stroke-dasharray', lenIn.toFixed(1));
        inPath.setAttribute('stroke-dashoffset', (lenIn * (1 - inP)).toFixed(1));
        const pIn = clamp((lt - 0.32) / 0.42, 0, 1);
        inPulse.setAttribute('cx', (ix + (gxL - ix) * pIn).toFixed(1));
        inPulse.setAttribute('cy', (iy + (gy - iy) * pIn).toFixed(1));
        inPulse.setAttribute('opacity', String(pIn > 0.02 && pIn < 0.98 ? 1 : 0));

        branches.forEach((b, i) => {
          const t0 = times[i] ?? (0.9 + i * 0.4);
          const bq = spring(lt - t0, 0.46);
          b.card.style.opacity = String(clamp((lt - t0) / 0.2, 0, 1));
          b.card.style.transform = `translateX(${(1 - bq) * 26}px)`;

          const br = b.card.getBoundingClientRect();
          const bx = br.left - cr.left;
          const by = br.top + br.height / 2 - cr.top;
          const cx1 = gxR + (bx - gxR) * 0.54;
          const cx2 = gxR + (bx - gxR) * 0.46;
          const dStr = `M ${gxR.toFixed(1)} ${gy.toFixed(1)} C ${cx1.toFixed(1)} ${gy.toFixed(1)}, ${cx2.toFixed(1)} ${by.toFixed(1)}, ${bx.toFixed(1)} ${by.toFixed(1)}`;
          const approxLen = Math.hypot(bx - gxR, by - gy) * 1.2 + 24;
          const drawP = kease(clamp((lt - (t0 - 0.22)) / 0.44, 0, 1));
          for (const pEl of [b.glowEl, b.pathEl]) {
            pEl.setAttribute('d', dStr);
            pEl.setAttribute('stroke-dasharray', approxLen.toFixed(1));
            pEl.setAttribute('stroke-dashoffset', (approxLen * (1 - drawP)).toFixed(1));
          }
          b.glowEl.setAttribute('opacity', isEditorial ? '0' : '0.18');

          const pulseU = clamp((lt - (t0 - 0.16)) / 0.48, 0, 1);
          const [px, py] = evalCubic([gxR, gy], [cx1, gy], [cx2, by], [bx, by], kease(pulseU));
          b.pulseEl.setAttribute('cx', px.toFixed(1));
          b.pulseEl.setAttribute('cy', py.toFixed(1));
          b.pulseEl.setAttribute('opacity', String(pulseU > 0.03 && pulseU < 0.97 ? 1 : 0));
        });
      }
    };
  }

  /* ── 4. Curve: Apple Silicon 2-Axis Performance-per-Watt Efficiency ───── */
  function motionCurve(root, s) {
    const { isEditorial, isDark, palette } = setupMotionSurface(root, s, false);
    const stage = el('div', 'ak-stage', root);
    const head = buildMotionHeader(stage, s);
    const box = el('div', 'crv-box', stage);
    const svg = svgEl('svg', { class: 'crv-svg', viewBox: '0 0 1160 560' }, box);
    const defs = svgEl('defs', null, svg);
    const gid = `crv${bentoSeq++}`;

    // Soft curve glow filter for non-editorial modes
    const filt = svgEl('filter', { id: `${gid}-glow`, x: '-15%', y: '-15%', width: '130%', height: '130%' }, defs);
    svgEl('feGaussianBlur', { stdDeviation: '5', result: 'blur' }, filt);
    const fm = svgEl('feMerge', null, filt);
    svgEl('feMergeNode', { in: 'blur' }, fm);
    svgEl('feMergeNode', { in: 'SourceGraphic' }, fm);

    const padL = 112, padR = 175, padT = 36, padB = 82;
    const plotW = 1160 - padL - padR;
    const plotH = 560 - padT - padB;
    const mapX = (nx) => padL + clamp(nx, 0, 1) * plotW;
    const mapY = (ny) => padT + (1 - clamp(ny, 0, 1)) * plotH;

    const axisColor = isDark ? 'rgba(255,255,255,0.34)' : 'rgba(29,29,31,0.36)';
    const gridColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(29,29,31,0.075)';
    [0.25, 0.5, 0.75, 1.0].forEach((f, idx) => {
      const y = mapY(f);
      svgEl('line', { x1: padL, y1: y.toFixed(1), x2: padL + plotW, y2: y.toFixed(1), stroke: gridColor, 'stroke-width': '1', 'stroke-dasharray': '4 6' }, svg);
      const t = svgEl('text', { x: padL - 14, y: (y + 4).toFixed(1), 'text-anchor': 'end', class: 'crv-tick' }, svg);
      t.textContent = String((idx + 1) * 30);
    });
    [0, 0.25, 0.5, 0.75, 1.0].forEach((f, idx) => {
      const x = mapX(f);
      svgEl('line', { x1: x.toFixed(1), y1: padT + plotH, x2: x.toFixed(1), y2: padT + plotH + 6, stroke: axisColor, 'stroke-width': '1.5' }, svg);
      const t = svgEl('text', { x: x.toFixed(1), y: (padT + plotH + 24).toFixed(1), 'text-anchor': 'middle', class: 'crv-tick' }, svg);
      t.textContent = String(idx * 10);
    });

    svgEl('line', { x1: padL, y1: padT, x2: padL, y2: padT + plotH, stroke: axisColor, 'stroke-width': '2' }, svg);
    svgEl('line', { x1: padL, y1: padT + plotH, x2: padL + plotW, y2: padT + plotH, stroke: axisColor, 'stroke-width': '2' }, svg);

    const xLbl = svgEl('text', { x: padL + plotW / 2, y: 560 - 16, 'text-anchor': 'middle', class: 'crv-axis-label' }, svg);
    xLbl.textContent = s.data.xAxis || 'Power consumption (watts)';
    const yLbl = svgEl('text', {
      x: 34, y: padT + plotH / 2, 'text-anchor': 'middle',
      transform: `rotate(-90 34 ${padT + plotH / 2})`,
      class: 'crv-axis-label',
    }, svg);
    yLbl.textContent = s.data.yAxis || 'Relative performance';

    const defaultHero = [[0.08, 0.34], [0.16, 0.64], [0.26, 0.82], [0.36, 0.93], [0.45, 0.98]];
    const defaultBase = [[0.18, 0.24], [0.34, 0.44], [0.50, 0.60], [0.68, 0.72], [0.86, 0.80]];
    const items = (s.data.items && s.data.items.length ? s.data.items : [
      { label: 'Our Engine', featured: true, points: defaultHero },
      { label: 'Baseline', points: defaultBase },
    ]);

    const smoothPath = (pts) => {
      const coords = pts.map(([x, y]) => [mapX(x), mapY(y)]);
      if (coords.length < 2) return { d: '', end: coords[0] || [padL, padT + plotH], coords };
      let d = `M ${coords[0][0].toFixed(1)} ${coords[0][1].toFixed(1)}`;
      for (let i = 0; i < coords.length - 1; i++) {
        const p0 = coords[Math.max(0, i - 1)];
        const p1 = coords[i];
        const p2 = coords[i + 1];
        const p3 = coords[Math.min(coords.length - 1, i + 2)];
        const c1x = p1[0] + (p2[0] - p0[0]) / 6;
        const c1y = p1[1] + (p2[1] - p0[1]) / 6;
        const c2x = p2[0] - (p3[0] - p1[0]) / 6;
        const c2y = p2[1] - (p3[1] - p1[1]) / 6;
        d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
      }
      return { d, end: coords[coords.length - 1], coords };
    };

    const sampleCurveY = (pts, nx) => {
      if (!pts.length) return 0.5;
      if (nx <= pts[0][0]) return pts[0][1];
      if (nx >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
      for (let i = 0; i < pts.length - 1; i++) {
        if (nx >= pts[i][0] && nx <= pts[i + 1][0]) {
          const u = (nx - pts[i][0]) / Math.max(1e-5, pts[i + 1][0] - pts[i][0]);
          return pts[i][1] + (pts[i + 1][1] - pts[i][1]) * u;
        }
      }
      return pts[pts.length - 1][1];
    };

    const heroIdx = Math.max(0, items.findIndex((i) => i.featured));
    const curves = items.map((it, i) => {
      const isHero = i === heroIdx;
      const pts = (it.points && it.points.length >= 2) ? it.points : (isHero ? defaultHero : defaultBase);
      const { d, end, coords } = smoothPath(pts);
      const cA = it.color || palette[0];
      const cB = it.color2 || palette[1];
      let stroke = isDark ? 'rgba(255,255,255,0.42)' : 'rgba(29,29,31,0.42)';
      let area = null;
      if (isHero) {
        if (isEditorial) {
          stroke = cA;
        } else {
          const lg = svgEl('linearGradient', { id: `${gid}-stroke-${i}`, x1: '0%', y1: '100%', x2: '100%', y2: '0%' }, defs);
          svgEl('stop', { offset: '0%', 'stop-color': cA }, lg);
          svgEl('stop', { offset: '100%', 'stop-color': cB }, lg);
          stroke = `url(#${gid}-stroke-${i})`;
          const ag = svgEl('linearGradient', { id: `${gid}-area-${i}`, x1: '0%', y1: '0%', x2: '0%', y2: '100%' }, defs);
          svgEl('stop', { offset: '0%', 'stop-color': cA, 'stop-opacity': isDark ? '0.3' : '0.2' }, ag);
          svgEl('stop', { offset: '100%', 'stop-color': cA, 'stop-opacity': '0' }, ag);
          const areaD = `${d} L ${end[0].toFixed(1)} ${(padT + plotH).toFixed(1)} L ${coords[0][0].toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
          area = svgEl('path', { d: areaD, fill: `url(#${gid}-area-${i})`, opacity: '0' }, svg);
        }
      }
      const path = svgEl('path', {
        d, fill: 'none', stroke,
        'stroke-width': isHero ? '6.5' : '3.4',
        'stroke-linecap': 'round',
        ...(isHero && !isEditorial ? { filter: `url(#${gid}-glow)` } : {}),
      }, svg);
      const dot = isHero ? svgEl('circle', { cx: end[0].toFixed(1), cy: end[1].toFixed(1), r: '7', fill: '#ffffff', stroke: isEditorial ? cA : cB, 'stroke-width': '3.5', opacity: '0' }, svg) : null;
      const lbl = svgEl('text', {
        x: (isHero ? end[0] - 4 : end[0] + 18).toFixed(1),
        y: (isHero ? end[1] - 18 : end[1] + 7).toFixed(1),
        class: `crv-curve-label${isHero ? '' : ' muted'}`,
        opacity: '0',
      }, svg);
      lbl.textContent = it.label || '';
      return { path, area, dot, lbl, isHero, pts, at: isHero ? 0.65 : 0.25 };
    });

    let calloutG = null;
    let calloutLine = null;
    if (s.data.callout && curves.length >= 2) {
      const heroC = curves[heroIdx];
      const baseC = curves.find((_, i) => i !== heroIdx) || curves[0];
      const cxNorm = s.data.callout.x ?? heroC.pts[heroC.pts.length - 1][0];
      const cxPx = mapX(cxNorm);
      const yTop = mapY(sampleCurveY(heroC.pts, cxNorm));
      const yBot = mapY(sampleCurveY(baseC.pts, cxNorm));
      calloutLine = svgEl('line', {
        x1: cxPx.toFixed(1), y1: (yTop + 8).toFixed(1),
        x2: cxPx.toFixed(1), y2: (yBot - 6).toFixed(1),
        stroke: isDark ? 'rgba(255,255,255,0.68)' : 'rgba(29,29,31,0.58)',
        'stroke-width': '2.4',
        'stroke-dasharray': '4 6',
        opacity: '0',
      }, svg);
      calloutG = svgEl('g', { opacity: '0' }, svg);
      const midY = yTop + (yBot - yTop) * 0.38;
      const valTxt = svgEl('text', { x: (cxPx + 20).toFixed(1), y: midY.toFixed(1), class: 'crv-callout-val' }, calloutG);
      valTxt.textContent = s.data.callout.value;
      if (s.data.callout.label) {
        const subTxt = svgEl('text', { x: (cxPx + 20).toFixed(1), y: (midY + 23).toFixed(1), class: 'crv-callout-sub' }, calloutG);
        subTxt.textContent = s.data.callout.label;
      }
    }

    let lengthsReady = false;
    return (lt) => {
      if (!lengthsReady) {
        lengthsReady = true;
        curves.forEach((c) => {
          const len = c.path.getTotalLength ? c.path.getTotalLength() : 900;
          c.len = len;
          c.path.setAttribute('stroke-dasharray', len.toFixed(1));
        });
      }
      if (head) {
        const hp = smooth(lt / 0.32);
        head.style.opacity = String(hp);
        head.style.transform = `translateY(${(1 - hp) * 14}px)`;
      }
      curves.forEach((c) => {
        const p = kease(clamp((lt - c.at) / 0.85, 0, 1));
        c.path.setAttribute('stroke-dashoffset', (c.len * (1 - p)).toFixed(1));
        if (c.area) c.area.setAttribute('opacity', String(clamp((lt - c.at - 0.35) / 0.5, 0, 1)));
        const endA = clamp((lt - c.at - 0.65) / 0.25, 0, 1);
        if (c.dot) c.dot.setAttribute('opacity', String(endA));
        c.lbl.setAttribute('opacity', String(endA));
      });
      if (calloutLine && calloutG) {
        const ca = kease(clamp((lt - 1.45) / 0.45, 0, 1));
        calloutLine.setAttribute('opacity', String(ca));
        calloutG.setAttribute('opacity', String(ca));
      }
    };
  }

  /* ── 5. Layers: 3D Extruded Isometric Liquid Glass Stack ──────────────── */
  function motionLayers(root, s) {
    const { palette } = setupMotionSurface(root, s, false);
    const stage = el('div', 'ak-stage', root);
    const head = buildMotionHeader(stage, s, true);
    const grid = el('div', 'lay-grid', stage);
    const isoStage = el('div', 'lay-stage', grid);
    const rail = el('div', 'lay-rail', grid);
    const items = (s.data.items || []).slice(0, 5);
    const H = film.canvas.height;

    const planes = items.map((it, i) => {
      const color = it.color || palette[i % palette.length];
      const plane = el('div', 'lay-plane', isoStage);
      plane.style.setProperty('--lay-c', color);
      plane.style.zIndex = String(items.length - i);
      const top = el('div', 'lay-plane-top', plane);
      el('div', 'lay-plane-num', top, it.badge || `L${String(items.length - i).padStart(2, '0')}`);
      el('div', 'lay-plane-dot', top);
      el('div', 'lay-plane-label', plane, it.label || '');

      const card = el('div', 'lay-item', rail);
      card.style.setProperty('--lay-c', color);
      el('div', 'lay-item-pill', card, it.badge || String(i + 1).padStart(2, '0'));
      const body = el('div', '', card);
      el('div', 'lay-item-title', body, it.label || '');
      if (it.sub) el('div', 'lay-item-sub', body, it.sub);
      return { plane, card, color };
    });

    const stepSpan = Math.max(0.85, (s.duration - 1.0) / Math.max(1, items.length));
    const times = s.itemAt && s.itemAt.length ? s.itemAt : items.map((_, i) => 0.72 + i * stepSpan);

    return (lt) => {
      if (head) {
        const hp = smooth(lt / 0.32);
        head.style.opacity = String(hp);
        head.style.transform = `translateY(${(1 - hp) * 14}px)`;
      }
      const explode = kease(clamp((lt - 0.22) / 0.72, 0, 1));
      const baseGap = H * 0.02;
      const openGap = H * (items.length >= 5 ? 0.084 : 0.106);
      const gap = baseGap + (openGap - baseGap) * explode;
      const mid = (planes.length - 1) / 2;

      let activeIdx = -1;
      times.forEach((t, i) => { if (lt >= t) activeIdx = i; });

      planes.forEach((p, i) => {
        const isAct = activeIdx === i;
        const lift = isAct ? -H * 0.016 : 0;
        const dy = (i - mid) * gap + lift;
        const arrive = clamp((lt - (0.06 + i * 0.06)) / 0.2, 0, 1);
        const dim = activeIdx < 0 ? 1 : (isAct ? 1 : 0.52);
        p.plane.classList.toggle('active', isAct);
        p.plane.style.opacity = String(arrive * dim);
        p.plane.style.transform = `translateY(${dy.toFixed(1)}px) rotateX(55deg) rotateZ(-36deg) scale(${isAct ? 1.05 : 1})`;

        const cardArrive = spring(lt - (0.32 + i * 0.09), 0.48);
        p.card.classList.toggle('active', isAct);
        p.card.style.opacity = String(clamp((lt - (0.32 + i * 0.09)) / 0.2, 0, 1) * (activeIdx < 0 ? 1 : (isAct ? 1 : 0.54)));
        p.card.style.transform = `translateX(${((1 - cardArrive) * 26 + (isAct ? -10 : 0)).toFixed(1)}px)`;
      });
    };
  }

  /* ── 6. Reflow: WWDC25 Liquid Glass Grid-to-Subset Narrowing ──────────── */
  function motionReflow(root, s) {
    const { palette } = setupMotionSurface(root, s, false);
    const stage = el('div', 'ak-stage', root);
    const head = buildMotionHeader(stage, s);
    const field = el('div', 'rfl-field', stage);
    const items = s.data.items || [];
    const W = film.canvas.width;
    const H = film.canvas.height;
    const fieldW = W * 0.876;
    const fieldH = H * (film.subtitleSafeZone ? 0.56 : 0.65);

    const cols = items.length <= 6 ? 3 : items.length <= 8 ? 4 : items.length <= 12 ? 4 : 5;
    const rows = Math.max(1, Math.ceil(items.length / cols));
    const tileS = Math.min(H * 0.148, (fieldW * 0.72) / cols, (fieldH * 0.76) / rows);
    const gapX = tileS * 0.55;
    const gapY = tileS * 0.56;
    const gridW = cols * tileS + (cols - 1) * gapX;
    const gridH = rows * tileS + (rows - 1) * gapY;
    const gx0 = (fieldW - gridW) / 2;
    const gy0 = (fieldH - gridH) / 2 - H * 0.012;

    const keepers = items.map((it, i) => (it.keep ? i : -1)).filter((i) => i >= 0);
    const keepList = keepers.length ? keepers : items.slice(0, Math.min(3, items.length)).map((_, i) => i);
    const keepScale = 1.56;
    const heroS = tileS * keepScale;
    const heroGap = heroS * 0.58;
    const heroTotalW = keepList.length * heroS + (keepList.length - 1) * heroGap;
    const hx0 = (fieldW - heroTotalW) / 2;
    const hy0 = (fieldH - heroS) / 2 - H * 0.032;

    const nodes = items.map((it, i) => {
      const color = it.color || palette[i % palette.length];
      const t = el('div', 'rfl-tile', field);
      t.style.width = `${tileS}px`;
      makeSquircle(t, (s.icons && s.icons[i]) || it.icon || 'sparkles', color);
      const lab = el('div', 'rfl-label', t, it.label || '');
      const sub = it.sub ? el('div', 'rfl-sub', t, it.sub) : null;

      const c = i % cols;
      const r = Math.floor(i / cols);
      const x0 = gx0 + c * (tileS + gapX);
      const y0 = gy0 + r * (tileS + gapY);
      const keepPos = keepList.indexOf(i);
      const dx = (x0 + tileS / 2) - fieldW / 2;
      const dy = (y0 + tileS / 2) - fieldH / 2;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const flyX = (dx / dist) * W * 0.55;
      const flyY = (dy / dist) * H * 0.55;
      const tx = keepPos >= 0 ? hx0 + keepPos * (heroS + heroGap) + (heroS - tileS) / 2 : x0;
      const ty = keepPos >= 0 ? hy0 + (heroS - tileS) / 2 : y0;
      return { t, lab, sub, x0, y0, tx, ty, flyX, flyY, keep: keepPos >= 0, i };
    });

    const narrowAt = (s.itemAt && s.itemAt[0]) ?? 1.25;
    return (lt) => {
      if (head) {
        const hp = smooth(lt / 0.32);
        head.style.opacity = String(hp);
        head.style.transform = `translateY(${(1 - hp) * 14}px)`;
      }
      const nar = kease(clamp((lt - narrowAt) / 0.55, 0, 1));
      const subP = clamp((lt - narrowAt - 0.32) / 0.32, 0, 1);

      for (const n of nodes) {
        const arrive = clamp((lt - (0.06 + n.i * 0.032)) / 0.22, 0, 1);
        const arQ = spring(lt - (0.06 + n.i * 0.032), 0.44);
        if (n.keep) {
          const x = n.x0 + (n.tx - n.x0) * nar;
          const y = n.y0 + (n.ty - n.y0) * nar;
          const sc = (0.82 + 0.18 * arQ) * (1 + (keepScale - 1) * nar);
          n.t.style.left = `${x.toFixed(1)}px`;
          n.t.style.top = `${y.toFixed(1)}px`;
          n.t.style.opacity = String(arrive);
          n.t.style.transform = `scale(${sc.toFixed(3)})`;
          if (n.sub) n.sub.style.opacity = String(subP);
        } else {
          const x = n.x0 + n.flyX * nar;
          const y = n.y0 + n.flyY * nar;
          const fade = Math.max(0, 1 - nar * 1.35);
          n.t.style.left = `${x.toFixed(1)}px`;
          n.t.style.top = `${y.toFixed(1)}px`;
          n.t.style.opacity = String(arrive * fade);
          n.t.style.transform = `scale(${(0.82 + 0.18 * arQ) * (1 - 0.2 * nar)})`;
          if (nar > 0.05) n.t.dataset.knTicker = '1';
          else delete n.t.dataset.knTicker;
        }
      }
    };
  }

  /* ── 7. Agenda: WWDC24 Chapter Index Stack ────────────────────────────── */
  function motionAgenda(root, s) {
    const { palette } = setupMotionSurface(root, s, false);
    const wrap = el('div', 'ag-wrap', root);
    const kicker = s.data.subtitle || s.data.title ? el('div', 'ag-kicker', wrap, s.data.subtitle || s.data.title) : null;
    const list = el('div', 'ag-list', wrap);
    const items = s.data.items || [];
    const rows = items.map((it, i) => {
      const color = it.color || palette[i % palette.length];
      const row = el('div', 'ag-row', list);
      row.style.setProperty('--ag-c', color);
      if (it.badge) el('span', 'ag-num', row, it.badge);
      const label = it.label || '';
      if (it.display) {
        const spanL = el('span', '', row, label);
        spanL.style.whiteSpace = 'pre';
        el('span', 'ag-accent', row, it.display);
      } else {
        el('span', '', row, label);
      }
      return { row, color };
    });

    const hasStaticActive = typeof s.data.active === 'number';
    const stepSpan = Math.max(0.7, (s.duration - 0.5) / Math.max(1, items.length));
    const times = s.itemAt && s.itemAt.length ? s.itemAt : items.map((_, i) => 0.32 + i * stepSpan);

    return (lt) => {
      if (kicker) kicker.style.opacity = String(smooth(lt / 0.3));
      let activeIdx = hasStaticActive ? s.data.active : -1;
      if (!hasStaticActive) {
        times.forEach((t, i) => { if (lt >= t) activeIdx = i; });
      }
      rows.forEach((r, i) => {
        const arrive = clamp((lt - (0.05 + i * 0.065)) / 0.24, 0, 1);
        const q = spring(lt - (0.05 + i * 0.065), 0.48);
        const isAct = activeIdx === i;
        const op = activeIdx < 0 ? 1 : (isAct ? 1 : 0.26);
        r.row.style.opacity = String(arrive * op);
        r.row.style.transform = `translateY(${(1 - q) * 20}px) scale(${isAct ? 1.07 : 0.97})`;
        r.row.style.color = isAct && !items[i].display ? r.color : '';
      });
    };
  }

  /* ── 8. RSVP: WWDC25 Luminous Bokeh Kinetic Verb Chain ────────────────── */
  function motionRsvp(root, s) {
    const palette = themePalette();
    const isEditorial = film.theme?.surfaceStyle === 'editorial';
    const baseDark = s.data.tone ? s.data.tone === 'dark' : film.theme?.mode === 'dark';
    const bg = el('div', 'rsvp-bg', root);
    if (isEditorial) {
      const bar = el('div', 'editorial-accent-bar', root);
      el('span', 'ea-1', bar); el('span', 'ea-2', bar); el('span', 'ea-3', bar);
    }
    const stage = el('div', 'rsvp-stage', root);
    const eyebrow = el('div', 'rsvp-eyebrow', stage, '');
    const word = el('div', 'rsvp-word', stage, '');
    const sub = el('div', 'rsvp-sub', stage, '');
    const items = s.data.items && s.data.items.length ? s.data.items : [{ label: s.data.title || 'Faster.' }];
    const beat = s.duration / Math.max(1, items.length);
    const times = s.itemAt && s.itemAt.length ? s.itemAt : items.map((_, i) => i * beat);
    let lastK = -1;

    return (lt) => {
      let k = 0;
      times.forEach((t, i) => { if (lt >= t) k = i; });
      k = clamp(k, 0, items.length - 1);
      const it = items[k];
      const local = Math.max(0, lt - (times[k] ?? 0));
      if (lastK !== k) {
        lastK = k;
        const accent = it.color || palette[k % palette.length];
        const accent2 = palette[(k + 1) % palette.length];
        const useAccentBg = it.tone === 'accent' || (!it.tone && k === items.length - 1 && items.length > 1);
        const darkBeat = it.tone ? it.tone === 'dark' : (useAccentBg ? true : (k % 2 === 1 ? !baseDark : baseDark));
        word.style.background = 'none';
        word.style.webkitBackgroundClip = 'border-box';
        word.style.backgroundClip = 'border-box';

        if (isEditorial) {
          if (useAccentBg) {
            bg.style.background = accent;
            word.style.color = '#ffffff';
            eyebrow.style.color = 'rgba(255,255,255,0.85)';
            sub.style.color = 'rgba(255,255,255,0.9)';
          } else if (darkBeat) {
            bg.style.background = '#171614';
            word.style.color = '#F5F1E8';
            eyebrow.style.color = accent;
            sub.style.color = '#a8a29e';
          } else {
            bg.style.background = 'var(--brand-bg)';
            word.style.color = 'var(--brand-ink)';
            eyebrow.style.color = accent;
            sub.style.color = 'var(--brand-ink-soft)';
          }
        } else if (useAccentBg) {
          // Luminous WWDC25 bokeh-wash canvas with electric gradient display type (like Call Screening!)
          if (baseDark) {
            bg.style.background = `radial-gradient(62% 60% at 24% 20%, color-mix(in srgb, ${accent} 44%, transparent), transparent 64%), radial-gradient(58% 60% at 78% 82%, color-mix(in srgb, ${accent2} 36%, transparent), transparent 64%), #05070e`;
            word.style.background = `linear-gradient(100deg, #ffffff 0%, color-mix(in srgb, ${accent} 42%, #ffffff) 60%, color-mix(in srgb, ${accent2} 52%, #ffffff) 100%)`;
            word.style.webkitBackgroundClip = 'text';
            word.style.backgroundClip = 'text';
            word.style.color = 'transparent';
            eyebrow.style.color = accent;
            sub.style.color = 'rgba(241,245,249,0.82)';
          } else {
            bg.style.background = `radial-gradient(62% 58% at 18% 12%, color-mix(in srgb, ${accent} 28%, transparent), transparent 64%), radial-gradient(60% 56% at 84% 88%, color-mix(in srgb, ${accent2} 22%, transparent), transparent 64%), radial-gradient(55% 48% at 50% 50%, #ffffff 0%, #eef4fc 100%)`;
            word.style.background = `linear-gradient(100deg, ${accent} 0%, ${accent2} 100%)`;
            word.style.webkitBackgroundClip = 'text';
            word.style.backgroundClip = 'text';
            word.style.color = 'transparent';
            eyebrow.style.color = accent;
            sub.style.color = '#4b5563';
          }
        } else if (darkBeat) {
          bg.style.background = `radial-gradient(62% 58% at 50% 42%, color-mix(in srgb, ${accent} 22%, #0c101b), #05070c 72%)`;
          word.style.color = '#f8fafc';
          eyebrow.style.color = accent;
          sub.style.color = '#94a3b8';
        } else {
          bg.style.background = `radial-gradient(65% 60% at 50% 45%, #ffffff 0%, color-mix(in srgb, ${accent} 10%, #eef2f8) 100%)`;
          word.style.color = '#1d1d1f';
          eyebrow.style.color = accent;
          sub.style.color = '#6e6e73';
        }
        eyebrow.textContent = it.badge || '';
        eyebrow.style.display = it.badge ? 'block' : 'none';
        word.textContent = it.label || '';
        sub.textContent = it.sub || '';
        sub.style.display = it.sub ? 'block' : 'none';
      }
      const q = spring(local, 0.24);
      stage.style.transform = `scale(${(1.07 - 0.07 * q).toFixed(4)})`;
      stage.style.filter = q < 0.96 ? `blur(${((1 - q) * 8).toFixed(1)}px)` : 'none';
    };
  }

  /* ── 9. Showcase: WWDC25 Sculpted Hardware + Airy Side Label / Dual ───── */
  function motionShowcase(root, s) {
    const { palette } = setupMotionSurface(root, s, false);
    const items = s.data.items || [];
    const isDual = s.data.layout === 'dual' || items.length >= 2;
    const sideRight = !isDual && s.data.layout === 'right';
    const wrap = el('div', `shw-wrap${isDual ? ' dual' : (sideRight ? ' side-right' : '')}`, root);

    const buildSurface = (it, i) => {
      const color = it.color || palette[i % palette.length];
      const box = el('div', 'shw-surface', wrap);
      box.style.setProperty('--shw-c', color);
      const bezel = el('div', 'ak-bezel', box);
      const frame = el('div', 'ak-bezel-inner', bezel);
      let mediaEl = null;
      const vid = s.videos && s.videos[i];
      const img = s.imgs && s.imgs[i];
      if (vid) {
        mediaEl = createMediaEl(frame, '', vid);
      } else if (img) {
        const im = el('img', '', frame);
        im.src = img.src;
      } else {
        const mock = el('div', 'shw-mock', frame);
        const bar = el('div', 'shw-mock-bar', mock);
        el('span', 'shw-dot', bar); el('span', 'shw-dot', bar); el('span', 'shw-dot', bar);
        el('span', 'shw-mock-pill', bar, it.badge || 'LIVE');
        const mc = el('div', 'shw-mock-card', mock);
        el('div', 'shw-mock-row accent', mc).style.width = '58%';
        el('div', 'shw-mock-row', mc).style.width = '86%';
        el('div', 'shw-mock-row', mc).style.width = '72%';
      }
      if (isDual && it.label) el('div', 'shw-surface-cap', box, it.label);
      return { box, mediaEl, vid };
    };

    if (isDual) {
      const left = buildSurface(items[0], 0);
      const bridge = el('div', 'shw-bridge', wrap);
      const bSvg = svgEl('svg', { class: 'shw-bridge-svg', viewBox: '0 0 110 40' }, bridge);
      const bLine = svgEl('line', {
        x1: 6, y1: 20, x2: 96, y2: 20, stroke: palette[0], 'stroke-width': '3',
        'stroke-linecap': 'round', 'stroke-dasharray': '90', 'stroke-dashoffset': '90',
      }, bSvg);
      const bTip = svgEl('path', {
        d: 'M 86 11 L 98 20 L 86 29', fill: 'none', stroke: palette[0], 'stroke-width': '3',
        'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: '0',
      }, bSvg);
      const right = buildSurface(items[1], 1);
      return (lt, layer) => {
        const pending = [];
        const lq = spring(lt - 0.12, 0.52);
        left.box.style.opacity = String(clamp((lt - 0.12) / 0.22, 0, 1));
        left.box.style.transform = `translateX(${(1 - lq) * -28}px)`;
        const bp = kease(clamp((lt - 0.62) / 0.45, 0, 1));
        bLine.setAttribute('stroke-dashoffset', (90 * (1 - bp)).toFixed(1));
        bTip.setAttribute('opacity', String(clamp((bp - 0.65) / 0.35, 0, 1)));
        const rq = spring(lt - 0.88, 0.52);
        right.box.style.opacity = String(clamp((lt - 0.88) / 0.22, 0, 1));
        right.box.style.transform = `translateX(${(1 - rq) * 28}px)`;
        if (left.mediaEl && left.vid) pending.push(syncMedia(left.mediaEl, left.vid, lt, layer && layer._runtime));
        if (right.mediaEl && right.vid) pending.push(syncMedia(right.mediaEl, right.vid, lt, layer && layer._runtime));
        return pending.length ? Promise.all(pending) : undefined;
      };
    }

    const first = items[0] || { label: s.data.title || 'Feature' };
    const copy = el('div', 'shw-copy', null);
    if (s.data.subtitle) el('div', 'ak-kicker', copy, s.data.subtitle);
    el('div', 'shw-copy-title', copy, s.data.title || first.label || '');
    if (first.sub) el('div', 'shw-copy-sub', copy, first.sub);
    if (Array.isArray(first.list) && first.list.length) {
      const ul = el('div', 'shw-copy-list', copy);
      first.list.forEach((b) => el('div', 'shw-copy-bullet', ul, b));
    }

    let surf;
    if (sideRight) {
      wrap.appendChild(copy);
      surf = buildSurface(first, 0);
    } else {
      surf = buildSurface(first, 0);
      wrap.appendChild(copy);
    }

    return (lt, layer) => {
      const sq = spring(lt - 0.1, 0.55);
      surf.box.style.opacity = String(clamp((lt - 0.1) / 0.22, 0, 1));
      surf.box.style.transform = `scale(${0.93 + 0.07 * sq})`;
      const cq = spring(lt - 0.32, 0.5);
      copy.style.opacity = String(clamp((lt - 0.32) / 0.22, 0, 1));
      copy.style.transform = `translateY(${(1 - cq) * 22}px)`;
      if (surf.mediaEl && surf.vid) return syncMedia(surf.mediaEl, surf.vid, lt, layer && layer._runtime);
      return undefined;
    };
  }

  /* ── 11. Matrix: Apple Silicon Proportional Scale Tier Comparison ─────── */
  function motionMatrix(root, s) {
    const { isEditorial, palette } = setupMotionSurface(root, s, false);
    const stage = el('div', 'ak-stage', root);
    const head = buildMotionHeader(stage, s);
    const row = el('div', 'mtx-row', stage);
    const items = (s.data.items || []).slice(0, 4);
    const H = film.canvas.height;

    const cols = items.map((it, i) => {
      const color = it.color || palette[i % palette.length];
      const col = el('div', `mtx-col${it.featured ? ' featured' : ''}`, row);
      col.style.setProperty('--mtx-c', color);

      // Proportional visual hardware/tier scale graphic (M3 → M3 Pro → M3 Max progression)
      const embStage = el('div', 'mtx-emblem-stage', col);
      const frac = items.length <= 1 ? 1 : i / (items.length - 1);
      const chipW = Math.round(H * (0.095 + frac * 0.072));
      const chipH = Math.round(H * (0.074 + frac * 0.048));
      const chip = el('div', 'mtx-chip-vis', embStage);
      chip.style.width = `${chipW}px`;
      chip.style.height = `${chipH}px`;
      if (!isEditorial) makeSiliconPattern(chip, i + 1, false);
      el('span', 'mtx-chip-tag', chip, it.label || `T${i + 1}`);

      const hRow = el('div', 'mtx-head-row', col);
      el('div', 'mtx-name', hRow, it.label || '');
      if (it.badge) el('span', 'mtx-badge', hRow, it.badge);
      if (it.metric || it.display) el('div', 'mtx-metric', col, it.metric || it.display);
      if (it.sub) el('div', 'mtx-sub', col, it.sub);
      if (Array.isArray(it.list) && it.list.length) {
        const specs = el('div', 'mtx-specs', col);
        it.list.forEach((sp) => el('div', 'mtx-spec', specs, sp));
      }
      return { col, featured: Boolean(it.featured) };
    });

    const times = s.itemAt && s.itemAt.length === items.length
      ? s.itemAt
      : items.map((_, i) => 0.2 + i * 0.18);

    return (lt) => {
      if (head) {
        const hp = smooth(lt / 0.32);
        head.style.opacity = String(hp);
        head.style.transform = `translateY(${(1 - hp) * 14}px)`;
      }
      cols.forEach((c, i) => {
        const t0 = times[i] ?? (0.2 + i * 0.18);
        const q = spring(lt - t0, 0.5);
        const lift = c.featured ? -10 * q : 0;
        c.col.style.opacity = String(clamp((lt - t0) / 0.2, 0, 1));
        c.col.style.transform = `translateY(${((1 - q) * 32 + lift).toFixed(1)}px)`;
      });
    };
  }

  /* ── 12. Strip: WWDC25 Frosted Liquid Glass Ribbon + Squircle Slide ───── */
  function motionStrip(root, s) {
    const { palette } = setupMotionSurface(root, s, false);
    const stage = el('div', 'ak-stage', root);
    const head = buildMotionHeader(stage, s);
    const wrap = el('div', 'stp-stage', stage);
    const ribbon = el('div', 'stp-ribbon', wrap);
    ribbon.dataset.knTicker = '1';
    const mask = el('div', 'stp-mask', ribbon);
    const track = el('div', 'stp-track', mask);

    const items = s.data.items || [];
    const H = film.canvas.height;
    const cardW = Math.round(H * 0.44);
    const cardGap = Math.round(H * 0.14);
    const pitch = cardW + cardGap;

    const cards = items.map((it, i) => {
      const color = it.color || palette[i % palette.length];
      const card = el('div', 'stp-card', track);
      card.style.width = `${cardW}px`;
      card.style.marginRight = i < items.length - 1 ? `${cardGap}px` : '0px';
      makeSquircle(card, (s.icons && s.icons[i]) || it.icon || 'sparkles', color);
      el('div', 'stp-name', card, it.label || '');
      if (it.sub) el('div', 'stp-sub', card, it.sub);
      return { card };
    });

    const stepSpan = Math.max(0.85, (s.duration - 0.5) / Math.max(1, items.length));
    const times = s.itemAt && s.itemAt.length ? s.itemAt : items.map((_, i) => 0.24 + i * stepSpan);

    return (lt) => {
      if (head) {
        const hp = smooth(lt / 0.32);
        head.style.opacity = String(hp);
        head.style.transform = `translateY(${(1 - hp) * 14}px)`;
      }
      let k = 0;
      times.forEach((t, i) => { if (lt >= t) k = i; });
      k = clamp(k, 0, Math.max(0, cards.length - 1));
      const prevK = Math.max(0, k - 1);
      const u = k === 0 ? 1 : kease(clamp((lt - (times[k] ?? 0)) / 0.52, 0, 1));
      const pos = prevK + (k - prevK) * u;
      const offsetX = -(cardW / 2 + pos * pitch);
      track.style.transform = `translate3d(${offsetX.toFixed(1)}px, -50%, 0)`;

      cards.forEach((c, i) => {
        const d = Math.abs(i - pos);
        const focus = clamp(1 - d, 0, 1);
        c.card.style.opacity = String(0.3 + 0.7 * focus);
        c.card.style.transform = `scale(${(0.82 + 0.22 * focus).toFixed(3)})`;
      });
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
      const useBrandBackdrop = Boolean(film.theme?.background) || s.backdrop === 'brand';
      backdrop(root, section ? (useBrandBackdrop ? s.backdrop : 'paper') : s.backdrop);
      if (film.theme?.surfaceStyle === 'editorial') {
        const bar = el('div', 'editorial-accent-bar', root);
        el('span', 'ea-1', bar);
        el('span', 'ea-2', bar);
        el('span', 'ea-3', bar);
      }
      const c = el('div', `center tone-${s.data.tone || 'ink'}`, root);
      const brandMark = !section && s.icon ? el('img', 'title-brand-mark', c) : null;
      if (brandMark) brandMark.src = s.icon;
      const eyebrow = s.data.eyebrow ? el('div', 'eyebrow', c, s.data.eyebrow) : null;
      const title = el('div', 'title', c);
      if (section) { title.textContent = s.data.text; return () => {}; }
      const words = splitWords(title, s.data.text);
      return (lt) => {
        if (brandMark) {
          const mq = spring(lt, 0.55);
          brandMark.style.opacity = String(clamp(lt / 0.25, 0, 1));
          brandMark.style.transform = `scale(${0.86 + 0.14 * mq})`;
        }
        if (eyebrow) eyebrow.style.opacity = String(smooth(lt / 0.5));
        buildWords(words, lt, brandMark || eyebrow ? 0.18 : 0.05);
      };
    },

    words(root, s) {
      backdrop(root, s.backdrop);
      if (film.theme?.surfaceStyle === 'editorial') {
        const bar = el('div', 'editorial-accent-bar', root);
        el('span', 'ea-1', bar);
        el('span', 'ea-2', bar);
        el('span', 'ea-3', bar);
      }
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
      const img = createMediaEl(wrap, 'frame', s.media);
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
        return syncMedia(img, s.media, Math.max(0, layer.sourceTime - (s.data.from || 0)), layer._runtime);
      };
    },

    motion(root, s) {
      if (s.data.template === 'category') return motionCategory(root, s);
      if (s.data.template === 'bars') return motionBars(root, s);
      if (s.data.template === 'pick') return motionPick(root, s);
      if (s.data.template === 'bento') return motionBento(root, s);
      if (s.data.template === 'triptych') return motionTriptych(root, s);
      if (s.data.template === 'diagram') return motionDiagram(root, s);
      if (s.data.template === 'compare') return motionCompare(root, s);
      if (s.data.template === 'blueprint') return motionBlueprint(root, s);
      if (s.data.template === 'routing') return motionRouting(root, s);
      if (s.data.template === 'curve') return motionCurve(root, s);
      if (s.data.template === 'layers') return motionLayers(root, s);
      if (s.data.template === 'reflow') return motionReflow(root, s);
      if (s.data.template === 'agenda') return motionAgenda(root, s);
      if (s.data.template === 'rsvp') return motionRsvp(root, s);
      if (s.data.template === 'showcase') return motionShowcase(root, s);
      if (s.data.template === 'matrix') return motionMatrix(root, s);
      if (s.data.template === 'strip') return motionStrip(root, s);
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
      const img = createMediaEl(el('div', 'presenter', root), 'frame', s.media);
      const lines = s.data.label ? [].concat(s.data.label) : [];
      const label = lines.length ? el('div', `device-label side-${s.data.labelSide || 'right'}${lines.length > 2 ? ' list' : ''}`, root) : null;
      if (label) lines.forEach((t) => el('div', 'device-label-line', label, t));
      return (lt, layer) => {
        if (label) label.style.opacity = lt >= (s.data.labelAt || 0) ? '1' : '0';
        return syncMedia(img, s.media, Math.max(0, layer.sourceTime - (s.data.from || 0)), layer._runtime);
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
      if (film.theme?.surfaceStyle === 'editorial') {
        const bar = el('div', 'editorial-accent-bar', root);
        el('span', 'ea-1', bar);
        el('span', 'ea-2', bar);
        el('span', 'ea-3', bar);
      }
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
      const lightRecap = film.theme?.mode === 'light';
      backdrop(root, lightRecap ? 'brand' : 'night');
      if (lightRecap) root.classList.add('recap-light');
      if (s.data.layout === 'lineup') {
        const isEditorial = film.theme?.surfaceStyle === 'editorial';
        if (!lightRecap && !isEditorial) root.classList.add('bento-dark');
        if (isEditorial) root.classList.add('bento-editorial');
        el('div', 'ak-studio-bg', root);
        if (isEditorial) {
          const bar = el('div', 'editorial-accent-bar', root);
          el('span', 'ea-1', bar); el('span', 'ea-2', bar); el('span', 'ea-3', bar);
        }
        const cam = el('div', 'recap-lineup-cam', root);
        const framesWrap = el('div', 'recap-lineup-frames', cam);
        const claimsWrap = el('div', 'recap-lineup-claims', cam);
        if (s.data.subtitle) el('div', 'recap-lineup-kicker', claimsWrap, s.data.subtitle);
        const list = (s.recap || []).slice(0, 3);
        const cards = list.map((r, i) => {
          const card = el('div', 'recap-lineup-card', framesWrap);
          card.style.zIndex = String(i + 1);
          const bezel = el('div', 'ak-bezel', card);
          const inner = el('div', 'ak-bezel-inner', bezel);
          const img = el('img', '', inner);
          img.src = r.src;
          const claim = el('div', 'recap-lineup-claim', claimsWrap, r.claim);
          return { card, img, claim };
        });
        return (lt) => {
          const pull = kease(clamp((lt - 0.1) / 0.82, 0, 1));
          const z = 1.44 - 0.44 * pull;
          cam.style.transform = `scale(${z.toFixed(4)})`;
          cards.forEach((c, i) => {
            const fan = (i - (cards.length - 1) / 2) * (1 - pull) * -38;
            const depthScale = 0.9 + (i / Math.max(1, cards.length - 1)) * 0.1;
            const depthY = (cards.length - 1 - i) * 6;
            c.card.style.transform = `translate(${fan.toFixed(1)}px, ${depthY}px) scale(${depthScale.toFixed(3)})`;
            const cp = spring(lt - (0.42 + i * 0.2), 0.48);
            c.claim.style.opacity = String(clamp((lt - (0.42 + i * 0.2)) / 0.22, 0, 1));
            c.claim.style.transform = `translateY(${((1 - cp) * 20).toFixed(1)}px)`;
          });
          return Promise.all(cards.map((c) => c.img.decode().catch(() => {})));
        };
      }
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
    if (film?.theme?.surfaceStyle === 'editorial') return;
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
    const docEl = document.documentElement;
    const theme = spec.theme || {};
    const isDarkTheme = theme.mode === 'dark';
    const surfaceStyle = theme.surfaceStyle || 'apple';
    docEl.classList.add(`style-${surfaceStyle}`, `theme-${isDarkTheme ? 'dark' : 'light'}`);
    docEl.classList.toggle('subtitle-safe', Boolean(spec.subtitleSafeZone));
    docEl.style.setProperty('--w', `${spec.canvas.width}px`);
    docEl.style.setProperty('--h', `${spec.canvas.height}px`);
    if (theme.font) docEl.style.setProperty('--font', theme.font);
    if (theme.mono) docEl.style.setProperty('--mono', theme.mono);
    if (theme.ink) {
      docEl.style.setProperty('--ink', theme.ink);
      docEl.style.setProperty('--brand-ink', theme.ink);
    }
    if (theme.inkSoft) {
      docEl.style.setProperty('--ink-soft', theme.inkSoft);
      docEl.style.setProperty('--brand-ink-soft', theme.inkSoft);
    }
    if (theme.background) docEl.style.setProperty('--brand-bg', theme.background);
    if (theme.surface) docEl.style.setProperty('--brand-surface', theme.surface);
    if (theme.surfaceAlt) docEl.style.setProperty('--brand-surface-alt', theme.surfaceAlt);
    if (theme.border) docEl.style.setProperty('--brand-border', theme.border);
    if (theme.radius != null) {
      docEl.style.setProperty('--brand-radius', typeof theme.radius === 'number' ? `${theme.radius}px` : String(theme.radius));
    }
    if (theme.accent || theme.accentA) docEl.style.setProperty('--accent-a', theme.accentA || theme.accent);
    if (theme.accentB) docEl.style.setProperty('--accent-b', theme.accentB);
    if (theme.accentC) docEl.style.setProperty('--accent-c', theme.accentC);
    if (theme.accentD) docEl.style.setProperty('--accent-d', theme.accentD);
    if (theme.display) {
      docEl.style.setProperty('--display', theme.display);
      docEl.style.setProperty('--display-weight', String(theme.displayWeight ?? theme.fonts?.[0]?.weight ?? 500));
    }
    const faces = (theme.fonts || []).map((f) => {
      const face = new FontFace(f.family, `url(${f.src})`, { weight: String(f.weight ?? 400), style: f.style || 'normal' });
      document.fonts.add(face);
      return face.load();
    });
    for (const s of spec.shots) {
      const shotDark = DARK.has(s.backdrop) || (s.backdrop === 'brand' && isDarkTheme);
      const node = el('div', `shot shot-${s.type}${shotDark ? ' dark' : ''}`, root);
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

  window.__keynoteApply = async (layers, runtimeOpts) => {
    const on = new Set(layers.map((l) => l.index));
    for (const [index, s] of shots) {
      const active = on.has(index);
      s.node.classList.toggle('on', active);
      if (!active && runtimeOpts) {
        s.node.querySelectorAll('video').forEach((v) => {
          v.dataset.knActive = '0';
          if (!v.paused) v.pause();
        });
      }
    }
    const pending = [];
    layers.forEach((layer, z) => {
      const s = shots.get(layer.index);
      s.node.style.zIndex = String(z + 1);
      s.node.style.opacity = String(layer.opacity);
      s.node.style.transform = `translateY(${layer.dy * 100}%) scale(${layer.scale})`;
      s.node.style.filter = layer.blur > 0.05 ? `blur(${layer.blur}px)` : 'none';
      const p = s.draw(layer.lt, runtimeOpts ? { ...layer, _runtime: runtimeOpts } : layer);
      if (p) pending.push(p);
    });
    await Promise.all(pending);
    return true;
  };
})();
