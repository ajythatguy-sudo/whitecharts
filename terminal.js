(function () {
  'use strict';
  const { createPaper } = WhiteChartsEngine;
  const $ = (id) => document.getElementById(id);
  const fmt = (n) => n.toFixed(2),
    usd = (n) => '$' + fmt(n),
    signed = (n) => (n < 0 ? '−' : n > 0 ? '+' : '') + usd(Math.abs(n)),
    cash = (v) => v.toLocaleString('en-US', { style: 'currency', currency: 'USD' }),
    round = (n) => Math.round(n * 100) / 100;
  let sym = 'WX01',
    tf = 1,
    mode = 'candles',
    focusBar = null,
    paused = false,
    tradeSide = 'buy',
    days = 7,
    strike = 604,
    side = 'Call',
    tab = 'positions',
    useEMA = true,
    useVWAP = true,
    useVol = true;
  let tick = 0,
    nowMin = 721,
    last = Date.now(),
    paper = createPaper(100000),
    marks = [],
    stamps = {},
    seed = 54211;
  const instruments = {
    WX01: { base: 604.32, open: 602.18, name: 'Vale Index', scale: 1 },
    WX02: { base: 517.28, open: 518.11, name: 'Nova Index', scale: 1.23 },
    WX03: { base: 223.14, open: 221.95, name: 'Atlas Index', scale: 0.63 },
  };
  // A fixed seed makes every fresh replay reproducible.
  const noise = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  function generate(key, v) {
    const data = [],
      path = [
        -2.41, -2.29, -2.68, -1.71, -2.13, -1.18, -0.64, -0.98, -0.48, -1.04, -1.62, -1.39, -1.83, -0.93,
        -1.04, -0.2, 0.33, 0.05, 0.62, 0.28, -0.19, -0.39, 0.18, -0.24, 0,
      ];
    let last = v.base;
    for (let t = nowMin - 60 * 160; t <= nowMin; t++) {
      let o = last,
        p = last,
        delta = nowMin - t;
      let vol = 24000 + Math.floor(noise() * 72000);
      if (delta <= 144) {
        let f = (144 - delta) / 6,
          j = Math.floor(f),
          a = path[j] + ((path[j + 1] ?? 0) - path[j]) * (f - j);
        if (key === 'WX02') a = -a * 0.86 + Math.sin(delta / 6) * 0.38;
        if (key === 'WX03') a += Math.cos(delta / 5) * 0.42;
        p = v.base + (a + (noise() - 0.5) * 0.34) * v.scale;
        if (delta === 144) o = p + 0.08;
        if (!delta) p = v.base;
      } else p = last + (noise() - 0.5) * 0.32 * v.scale + (v.base - 1.8 - last) * 0.0014;
      if (delta === 145) p = v.base + (key === 'WX02' ? 2.1 : -2.42) * v.scale;
      const c = round(p),
        h = round(Math.max(c, o) + (0.01 + noise() * 0.15) * v.scale),
        l = round(Math.min(c, o) - (0.01 + noise() * 0.15) * v.scale);
      vol += Math.floor(140000 * Math.abs(o - c));
      data.push({ t, o: round(o), h, l, c, vol });
      last = c;
    }
    v.data = data;
    v.s = last;
  }
  for (const [k, v] of Object.entries(instruments)) generate(k, v);
  const time = (n) => {
    const i = ((n % 1440) + 1440) % 1440;
    return String(Math.floor(i / 60)).padStart(2, '0') + ':' + String(i % 60).padStart(2, '0');
  };
  const stamp = () => time(nowMin) + ':' + String((tick * 2) % 60).padStart(2, '0');
  const spot = () => instruments[sym].s;
  let bars = [];
  const aggregate = () => {
    const raw = instruments[sym].data.slice(-tf * 180),
      arr = [];
    let ema,
      vol = 0,
      sum = 0;
    for (const b of raw) {
      const idx = Math.floor(b.t / tf),
        last = arr.at(-1);
      if (!last || last.t !== idx) arr.push({ ...b, t: idx });
      else {
        last.h = Math.max(last.h, b.h);
        last.l = Math.min(last.l, b.l);
        last.c = b.c;
        last.vol += b.vol;
      }
    }
    for (const b of arr) {
      ema = ema === undefined ? b.c : 0.2 * b.c + 0.8 * ema;
      b.ema = ema;
      if (b.t === Math.floor(570 / tf)) {
        vol = 0;
        sum = 0;
      }
      vol += b.vol;
      sum += ((b.h + b.l + b.c) * b.vol) / 3;
      b.vwap = sum / vol;
    }
    bars = arr;
  };
  aggregate();
  // Synthetic premium curve with a positive time component. No real instrument data.
  const tag = (a = sym, k = strike, c = side, d = days) => a + ' ' + k + ' ' + c + ' ' + d + 'D';
  function quote(symbol) {
    const [a, k, c, d] = symbol.split(' '),
      v = instruments[a],
      dist = (v.s - Number(k)) * (c === 'Call' ? 1 : -1);
    const scale = 1.78 * v.scale * Math.sqrt(parseFloat(d) / 7),
      price = Math.max(0.06, (dist + Math.sqrt(dist * dist + 4 * scale * scale)) / 2);
    const spread = Math.max(0.01, round(0.012 + Math.abs(dist) * 0.006));
    return { bid: Math.max(0.01, round(price - spread)), ask: round(price + spread), stale: paused };
  }
  const mid = (q) => round((q.ask + q.bid) / 2);
  function seedPosition() {
    let start = quote(tag());
    let p = round(start.ask - 0.19);
    const first = paper.submit(
      { symbol: tag(), qty: 1, multiplier: 100, side: 'buy' },
      { ask: p, bid: p - 0.04 },
    );
    stamps[first.fill.id] = '11:43:12';
    marks.push({ symbol: tag(), t: nowMin - 18, side: 'buy', qty: 1, price: p });
  }
  seedPosition();

  // Geometry for the offline drawing sample. Input and output use plot pixels.
  function wcGeometry(type, points, r) {
    const [a, b, c] = points;
    if (!a || !b || points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return [];
    const { left: L, right: R, top: T, bottom: B } = r;
    if (!(R > L && B > T)) return [];
    const vx = b.x - a.x,
      vy = b.y - a.y,
      length = Math.hypot(vx, vy);
    const shapes = [],
      labels = [];
    const segment = (p, q, dash = false) => {
      if (Math.hypot(q.x - p.x, q.y - p.y) > 0.01)
        shapes.push({ kind: 'line', x1: p.x, y1: p.y, x2: q.x, y2: q.y, dash });
    };
    // Intersect p + t*v with the two coordinate intervals. A ray also needs t >= 0.
    function extend(p, x, y, ray = false, dash = false) {
      if (Math.hypot(x, y) < 0.01) return;
      let lo = ray ? 0 : -Infinity,
        hi = Infinity;
      for (const [at, speed, min, max] of [
        [p.x, x, L, R],
        [p.y, y, T, B],
      ]) {
        if (Math.abs(speed) < 1e-8) {
          if (at < min || at > max) return;
          continue;
        }
        const u = (min - at) / speed,
          v = (max - at) / speed;
        lo = Math.max(lo, Math.min(u, v));
        hi = Math.min(hi, Math.max(u, v));
        if (lo >= hi) return;
      }
      const pos = (t) => ({ x: p.x + t * x, y: p.y + t * y });
      const start = pos(lo),
        end = pos(hi);
      segment(start, end, dash);
      return { start, end };
    }
    // Leave a small margin for label glyphs and suppress collisions when zoomed out.
    const occupied = [];
    function tag(x, y, text, align = 'start') {
      const w = text.length * 6.8 + 4;
      const x0 = x - (align === 'end' ? w : align === 'middle' ? w / 2 : 0),
        x1 = x0 + w;
      if (x0 < L || x1 > R || y < T + 11 || y > B - 6) return false;
      if (occupied.some((p) => y > p.y - 15 && y < p.y + 15 && x1 + 4 > p.x0 && x0 - 4 < p.x1))
        return false;
      occupied.push({ x0, x1, y });
      labels.push({ kind: 'text', x, y, text, align });
      return true;
    }
    const percent = (value) => Number((100 * value).toFixed(1)) + '%';
    switch (type) {
      case 'parallel':
      case 'priceChannel': {
        if (length < 0.01) break;
        const mirrored = type === 'priceChannel';
        extend(a, vx, vy, false, mirrored);
        if (!c) break;
        const offset = ((c.y - a.y) * vx - (c.x - a.x) * vy) / length;
        if (Math.abs(offset) < 0.5) break;
        extend(c, vx, vy);
        if (mirrored) extend({ x: 2 * a.x - c.x, y: 2 * a.y - c.y }, vx, vy);
        break;
      }
      case 'fib':
      case 'fibExt': {
        // Give 0%, 100% and the primary extension first choice of label positions.
        const levels = [0, 1, 0.5, 0.236, 0.786, 0.382, 0.618];
        if (type === 'fibExt') levels.splice(2, 0, 1.618, 2, 2.618, 1.382);
        const shown = [];
        for (const ratio of levels) {
          const y = b.y - vy * ratio;
          if (y < T || y > B || shown.some((prev) => Math.abs(prev - y) < 3)) continue;
          shown.push(y);
          segment({ x: L, y }, { x: R, y }, ratio > 1);
          const price = r.price(y);
          const caption = percent(ratio) + (Number.isFinite(price) ? '  $' + price.toFixed(2) : '');
          const ty = y - T >= 18 ? y - 6 : y + 12;
          if (!tag(L + 7, ty, caption) && R - L < 145) tag(L + 7, ty, percent(ratio));
        }
        break;
      }
      case 'fibFan': {
        if (Math.abs(vx) < 0.5) {
          segment(a, b, true);
          break;
        }
        segment(a, b, true);
        const dir = Math.sign(vx);
        for (const ratio of [0.5, 0.382, 0.618]) {
          const line = extend(a, vx, vy * ratio, true);
          if (!line) continue;
          const run = Math.abs(line.end.x - line.start.x);
          if (run < 45) continue;
          // Place each label just above its ray, pulling back if it hits a price edge.
          const inset = Math.min(32, run / 2);
          const x = line.end.x - dir * inset,
            y = line.end.y - (dir * inset * vy * ratio) / vx;
          tag(x, y - T >= 19 ? y - 6 : y + 12, percent(ratio), 'middle');
        }
        break;
      }
      case 'fibTime': {
        let previous;
        for (const n of [0, 1, 2, 3, 5, 8, 13, 21, 34, 55]) {
          const x = a.x + n * vx;
          if (x < L || x > R || (previous !== undefined && Math.abs(x - previous) < 3)) continue;
          previous = x;
          segment({ x, y: T }, { x, y: B }, n > 1);
          const leftward = x > R - 29;
          tag(x + (leftward ? -5 : 5), T + 16, String(n), leftward ? 'end' : 'start');
        }
        break;
      }
      case 'polygon':
        if (c)
          shapes.push({ kind: 'poly', points: [a, b, c].map(({ x, y }) => ({ x, y })), fill: 0.09 });
        else segment(a, b, true);
        break;
      case 'circle':
        if (length > 0.01) shapes.push({ kind: 'circle', x: a.x, y: a.y, radius: length, fill: 0.07 });
        break;
      case 'arc': {
        if (length < 0.01) break;
        const angle = Math.atan2(vy, vx),
          turn = 2 * Math.PI;
        const sweep = c ? (Math.atan2(c.y - a.y, c.x - a.x) - angle + turn) % turn : Math.PI;
        // Piecewise chords give the renderer the same geometry for picking and display.
        const steps = Math.min(112, Math.max(2, Math.ceil(sweep * Math.sqrt(length / 1.6))));
        let prev = b;
        for (let i = 1; i <= steps; i++) {
          const phase = angle + (sweep * i) / steps;
          const p = { x: a.x + length * Math.cos(phase), y: a.y + length * Math.sin(phase) };
          segment(prev, p);
          prev = p;
        }
        break;
      }
    }
    return shapes.concat(labels);
  }

  const svg = $('bars');
  const clamp = (v, l, h) => Math.min(h, Math.max(l, v));
  const safe = (s) =>
    String(s).replace(
      /[&<>"']/g,
      (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const icons = {
    cursor: 'M5 3L19 14L13 14L16 20L13 21L10 15L5 19Z',
    trendLine: 'M3 19L21 5M3 17v4M21 3v4',
    hLine: 'M2 12H22M5 10v4M19 10v4',
    rect: 'M3 5h18v14H3Z',
    fib: 'M3 4H21M3 9H16M3 13H21M3 20H21',
    long: 'M3 17L9 11L13 15L21 5M14 5H21V12',
    short: 'M3 6L9 12L13 8L21 18M14 18H21V11',
    annotation: 'M4 4H20V16H11L6 21V16H4ZM8 8H16M8 12H12',
    more: 'M4 4H10V10H4ZM14 4H20V10H14ZM4 14H10V20H4ZM14 14H20V20H14Z',
    undo: 'M8 4L3 9L8 14M3 9H14C23 9 23 20 14 20H10',
    redo: 'M16 4L21 9L16 14M21 9H10C1 9 1 20 10 20H14',
    delete: 'M4 6H20M9 6V3H15V6M6 6L7 21H17L18 6M10 10V17M14 10V17',
    edit: 'M4 16L16 4L20 8L8 20H4ZM13 7L17 11',
    clear: 'M4 4L20 20M4 20L20 4',
    restore: 'M4 10A8 8 0 1 1 6 18M4 4V10H10',
    zoomIn: 'M4 12H20M12 4V20',
    zoomOut: 'M4 12H20',
    reset: 'M3 9V3H9M15 3H21V9M21 15V21H15M9 21H3V15',
    ray: 'M3 19L21 5M14 5H21V12',
    extended: 'M2 19L22 5M7 14V18M17 6V10',
    hRay: 'M2 12H22M16 7L22 12L16 17',
    hSegment: 'M4 12H20M4 9V15M20 9V15',
    vLine: 'M12 2V22M10 6H14M10 18H14',
    priceLine: 'M4 9H20M4 13H20M7 17H17',
    parallel: 'M3 13L18 3M6 21L21 11',
    priceChannel: 'M2 11L15 2M5 17L19 7M9 22L22 13',
    circle: 'M20 12A8 8 0 1 1 4 12A8 8 0 1 1 20 12Z',
    polygon: 'M3 19L10 4L21 19Z',
    arc: 'M3 18Q12 -8 21 18',
    fibExt: 'M3 5H21M3 11H19M3 16H14M3 20H21',
    fibFan: 'M3 19L21 4M3 19L21 11M3 19H21',
    fibTime: 'M3 4V20M7 4V20M12 4V20M20 4V20',
    tag: 'M2 12L9 5H21V19H9ZM8 12H10',
  };
  const icon = (id) =>
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' +
    icons[id] +
    '"/></svg>';
  const groups = [
    [
      'Lines',
      [
        ['trendLine', 'Trend line', 2, 'T', 'Trend'],
        ['hLine', 'Horizontal line', 1, 'H', 'Level'],
        ['ray', 'Ray', 2],
        ['extended', 'Extended line', 2],
        ['hRay', 'Horizontal ray', 1],
        ['hSegment', 'Horizontal segment', 2],
        ['vLine', 'Vertical line', 1],
        ['priceLine', 'Price line', 1],
      ],
    ],
    [
      'Shapes',
      [
        ['rect', 'Rectangle', 2, 'R', 'Box'],
        ['circle', 'Circle', 2],
        ['polygon', 'Polygon · triangle', 3],
        ['arc', 'Arc', 3],
      ],
    ],
    [
      'Fibonacci',
      [
        ['fib', 'Fib retracement', 2, 'F', 'Fib'],
        ['fibExt', 'Fib extension', 2],
        ['fibFan', 'Fib fan', 2],
        ['fibTime', 'Fib time zones', 2],
      ],
    ],
    [
      'Channels',
      [
        ['parallel', 'Parallel channel', 3],
        ['priceChannel', 'Price channel', 3],
      ],
    ],
    [
      'Planning',
      [
        ['long', 'Long position', 3, '', 'Long'],
        ['short', 'Short position', 3, '', 'Short'],
      ],
    ],
    [
      'Labels',
      [
        ['annotation', 'Annotation pin', 1, '', 'Note'],
        ['tag', 'Price tag', 1],
      ],
    ],
  ];
  const specs = new Map([['cursor', { name: 'Cursor', n: 0, key: 'Esc', short: 'Cursor' }]]);
  const palette = [];
  function toolButton(type, short) {
    const d = specs.get(type),
      b = document.createElement('button');
    b.id = (short ? 'tool-' : 'pick-') + type;
    b.className = 'toolChoice';
    b.title = d.name + (d.key ? ' (' + d.key + ')' : '');
    b.setAttribute('aria-label', b.title);
    b.innerHTML =
      icon(type) +
      '<span>' +
      (short ? d.short : d.name) +
      '</span>' +
      (!short && d.key ? '<kbd>' + d.key + '</kbd>' : '');
    b.onclick = () => arm(type);
    palette.push({ b, type });
    return b;
  }
  for (const [label, tools] of groups) {
    const group = document.createElement('div');
    group.className = 'menuGroup';
    group.innerHTML = '<span class="eyebrow">' + label + '</span>';
    for (const [type, name, n, key, short] of tools) {
      specs.set(type, { name, n, key, short });
      group.appendChild(toolButton(type, false));
    }
    $('toolsGrid').appendChild(group);
  }
  for (const id of ['cursor', 'trendLine', 'hLine', 'rect', 'fib', 'long', 'short', 'annotation'])
    $('toolbar').insertBefore(toolButton(id, true), $('more'));
  for (const [id, label] of Object.entries({
    zoomIn: '',
    zoomOut: '',
    reset: '',
    more: 'All 22',
    edit: 'Edit',
    delete: 'Delete',
    undo: '',
    redo: '',
    clear: 'Clear',
    restore: 'Restore sample',
  })) {
    $(id).innerHTML = icon(id) + (label ? '<span>' + label + '</span>' : '');
    $(id).setAttribute('aria-label', $(id).title);
  }
  const initialSpan = () => (window.innerWidth < 560 ? 47 : window.innerWidth < 840 ? 72 : 111);
  let storageKey = 'wc:terminal:' + sym + ':' + tf;
  let view = {},
    tool = 'cursor',
    selected = -1,
    points = [],
    pointer = null,
    drag = null,
    context = null,
    span = initialSpan(),
    offset = 0;
  const back = [],
    forward = [];
  const box = (t) => t === 'long' || t === 'short';
  const note = (t) => t === 'annotation' || t === 'tag';
  const pt = (t, p) => ({ t, p: round(p) });
  const make = (type, points, label = '', color = '#90b7ff') => ({ type, points, label, color });
  function sample() {
    const b = bars.at(-13);
    if (tf !== 1 || sym !== 'WX01') return [];
    const trough = bars.slice(-77, -62).sort((x, y) => x.l - y.l)[0];
    return [make('trendLine', [pt(trough.t, trough.l - 0.06), pt(b.t + 17, b.l - 0.04)], '', '#4fa9fd')];
  }
  // Keep drawings isolated to this tab and this instrument / interval pair.
  const drawingBook = new Map();
  const loadDrawings = () => drawingBook.get(storageKey) ?? sample();
  let drawings = loadDrawings();
  function persist() {
    drawingBook.set(storageKey, drawings);
  }
  function caption(d) {
    return specs.get(d.type).name + (d.label ? ' · ' + d.label : '');
  }
  function anchorNames(type) {
    if (box(type)) return ['Entry', 'Stop', 'Target'];
    if (type === 'circle') return ['Center', 'Radius'];
    if (type === 'arc') return ['Center', 'Start', 'End'];
    if (type === 'parallel' || type === 'priceChannel') return ['Start', 'End', 'Offset'];
    return Array.from({ length: specs.get(type).n }, (_, i) => 'Point ' + (i + 1));
  }
  function refreshHint() {
    const d = drawings[selected],
      spec = specs.get(tool);
    if (tool !== 'cursor') {
      const title = spec.name + ' · ' + (points.length + 1) + ' of ' + spec.n;
      const step = anchorNames(tool)[points.length];
      let direction = '';
      if (box(tool) && points.length)
        direction = ((points.length === 1) === (tool === 'long') ? ' below' : ' above') + ' entry';
      $('hint').textContent =
        title + ' · ' + (spec.n === 1 ? 'Tap to place' : step + direction) + ' · Esc cancels';
    } else if (d) {
      let msg = caption(d) + ' · Drag to move or adjust a handle';
      if (box(d.type)) {
        const [a, b, c] = d.points;
        msg =
          (d.type === 'long' ? 'Long' : 'Short') +
          ' · Entry ' +
          usd(a.p) +
          ' · Stop ' +
          usd(b.p) +
          ' · Target ' +
          usd(c.p) +
          ' · R:R 1:' +
          fmt(Math.abs((c.p - a.p) / (b.p - a.p)));
      }
      $('hint').textContent = msg;
    } else
      $('hint').textContent = 'Select a drawing to edit · Right-click for presets · ← → inspect bars';
  }
  function closeMenus() {
    $('context').hidden = true;
    $('allTools').hidden = true;
    $('more').setAttribute('aria-expanded', 'false');
  }
  function controls() {
    const d = drawings[selected];
    $('layers').innerHTML =
      '<option value="-1">Drawings (' +
      drawings.length +
      ')</option>' +
      drawings
        .map((v, i) => '<option value="' + i + '">' + (i + 1) + ' · ' + safe(caption(v)) + '</option>')
        .join('');
    $('layers').value = String(selected);
    $('delete').disabled = $('edit').disabled = !d;
    $('undo').disabled = !back.length;
    $('redo').disabled = !forward.length;
    $('clear').disabled = !drawings.length;
    $('edit').setAttribute('aria-expanded', String(!$('settings').hidden));
    for (const { b, type } of palette) b.setAttribute('aria-pressed', String(type === tool));
    svg.classList.toggle('armed', tool !== 'cursor');
    svg.classList.toggle('moving', !!drag);
    refreshHint();
  }
  function finish(i = -1, next = 'cursor') {
    points = [];
    pointer = null;
    drag = null;
    focusBar = null;
    tool = next;
    selected = i;
    $('settings').hidden = true;
    closeMenus();
    controls();
    plot();
  }
  function commit(next, i = -1) {
    if (next.length > 250) {
      finish();
      $('hint').textContent = 'Drawing limit reached. Clear a drawing to add another.';
      return;
    }
    back.push(drawings);
    if (back.length > 60) back.shift();
    forward.length = 0;
    drawings = next;
    persist();
    finish(i);
  }
  function historyStep(from, to) {
    if (!from.length) return;
    to.push(drawings);
    drawings = from.pop();
    persist();
    finish();
  }
  function arm(type) {
    finish(-1, tool === type ? 'cursor' : type);
    svg.focus({ preventScroll: true });
  }
  function removeSelected() {
    if (drawings[selected]) commit(drawings.filter((d, i) => i !== selected));
  }
  $('more').onclick = () => {
    const show = $('allTools').hidden;
    closeMenus();
    $('allTools').hidden = !show;
    $('more').setAttribute('aria-expanded', String(show));
    if (show) $('pick-trendLine').focus({ preventScroll: true });
  };
  $('closeTools').onclick = () => {
    closeMenus();
    $('more').focus();
  };
  $('undo').onclick = () => historyStep(back, forward);
  $('redo').onclick = () => historyStep(forward, back);
  $('delete').onclick = removeSelected;
  $('clear').onclick = () => commit([]);
  $('restore').onclick = () => {
    span = initialSpan();
    offset = 0;
    commit(sample());
  };
  $('layers').onchange = () => finish(Number($('layers').value));
  $('reset').onclick = () => {
    span = initialSpan();
    offset = 0;
    finish();
  };
  $('zoomIn').onclick = () => {
    span = Math.max(26, span - 12);
    plot();
  };
  $('zoomOut').onclick = () => {
    span = Math.min(160, span + 12);
    plot();
  };
  function setEditFields() {
    const d = drawings[selected],
      p = d.points[Number($('editPoint').value)];
    $('editTime').value = time(p.t * tf);
    $('editPrice').value = fmt(p.p);
    $('noteHelp').hidden = true;
  }
  function openEdit() {
    const d = drawings[selected];
    if (!d) return;
    $('settings').hidden = false;
    $('edit').setAttribute('aria-expanded', 'true');
    $('editPoint').innerHTML = anchorNames(d.type)
      .map((n, i) => '<option value="' + i + '">' + n + '</option>')
      .join('');
    $('editPoint').value = '0';
    $('editNote').value = d.label;
    $('editColor').value = d.color;
    $('noteField').hidden = !note(d.type);
    setEditFields();
    if (note(d.type)) $('editNote').select();
    else $('editPrice').focus({ preventScroll: true });
  }
  $('edit').onclick = () => {
    if ($('settings').hidden) openEdit();
    else finish(selected);
  };
  $('cancelEdit').onclick = () => finish(selected);
  $('editPoint').onchange = setEditFields;
  function validBox(d) {
    if (!box(d.type)) return true;
    const [a, b, c] = d.points,
      sign = d.type === 'long' ? 1 : -1;
    return (a.p - b.p) * sign > 0 && (c.p - a.p) * sign > 0;
  }
  $('settings').onsubmit = (e) => {
    e.preventDefault();
    const d = drawings[selected];
    if (!d) return;
    const [h, m] = $('editTime').value.split(':').map(Number);
    const i = Number($('editPoint').value),
      p = pt(
        Math.floor((60 * h + m) / tf) + (1440 / tf) * Math.floor((d.points[i].t * tf) / 1440),
        Number($('editPrice').value),
      );
    const out = make(
      d.type,
      d.points.map((v, j) => (j === i ? p : v)),
      $('editNote').value.trim().slice(0, 42),
      $('editColor').value,
    );
    if (d.type === 'hSegment') out.points = out.points.map((v) => pt(v.t, p.p));
    let message = '';
    if (!validBox(out))
      message = 'Keep the stop and target on opposite sides of entry for this ' + d.type + ' setup.';
    if (p.t < view.start || p.t > view.end || p.p < view.lo || p.p > view.hi)
      message =
        'Use ' +
        time(view.start * tf) +
        '–' +
        time(view.end * tf) +
        ' and ' +
        usd(view.lo) +
        '–' +
        usd(view.hi) +
        ' in this view.';
    if (message) {
      $('noteHelp').textContent = message;
      $('noteHelp').hidden = false;
      return;
    }
    commit(
      drawings.map((v, j) => (j === selected ? out : v)),
      selected,
    );
  };
  // A sandboxed preview may disable native form submission entirely.
  $('apply').onclick = (e) => {
    e.preventDefault();
    if ($('settings').reportValidity()) $('settings').onsubmit(e);
  };
  function artwork(d, i, preview = false) {
    const chosen = i === selected && !preview,
      t = d.type,
      { left: L, right: R, top: T, bottom: B } = view,
      C = d.color;
    const xy = d.points.map((p) => ({ x: view.x(p.t), y: view.y(p.p) }));
    const [a, b, c] = xy;
    let result = '';
    function line(x, y, u, v, dash = false, col = C) {
      const q = ' x1="' + x + '" y1="' + y + '" x2="' + u + '" y2="' + v + '"';
      result +=
        '<line' +
        q +
        ' stroke="transparent" stroke-width="13"/><line' +
        q +
        ' stroke="' +
        col +
        '" stroke-width="' +
        (chosen ? 2 : 1.5) +
        '"' +
        (dash ? ' stroke-dasharray="5 4"' : '') +
        '/>';
    }
    function label(x, y, msg, col = C, align = 'start') {
      result +=
        '<text fill="' +
        col +
        '" x="' +
        x +
        '" y="' +
        y +
        '" text-anchor="' +
        align +
        '" font-weight="550" font-size="11" paint-order="stroke" stroke="#111925" stroke-width="3.5" stroke-linejoin="round">' +
        safe(msg) +
        '</text>';
    }
    function rect(x, y, u, v, col = C, alpha = 0.12, edge = col) {
      result +=
        '<rect x="' +
        Math.min(x, u) +
        '" y="' +
        Math.min(y, v) +
        '" width="' +
        Math.max(1, Math.abs(u - x)) +
        '" height="' +
        Math.max(1, Math.abs(v - y)) +
        '" fill="' +
        col +
        '" fill-opacity="' +
        alpha +
        '" stroke="' +
        edge +
        '" stroke-opacity=".8" rx="1"/>';
    }
    if (t === 'hLine' || t === 'hRay' || t === 'priceLine' || t === 'tag') {
      line(t === 'hLine' ? L : a.x, a.y, R, a.y, t === 'priceLine' || t === 'tag');
      if (t === 'tag' || t === 'priceLine')
        label(R - 5, a.y - 5, (d.label ? d.label + ' · ' : '') + usd(d.points[0].p), C, 'end');
    } else if (t === 'vLine') line(a.x, T, a.x, B);
    else if (t === 'annotation') {
      const txt = d.label || 'Note',
        x = clamp(a.x + 7, L + 5, Math.max(L + 5, R - 8 - txt.length * 6.1));
      const y = a.y < T + 38 ? a.y + 26 : a.y - 23;
      line(a.x, a.y, x, y + 2, false);
      result += '<circle cx="' + a.x + '" cy="' + a.y + '" r="3" fill="' + C + '"/>';
      label(x, y, txt);
    } else if (b) {
      if (t === 'trendLine' || t === 'hSegment') line(a.x, a.y, b.x, t === 'hSegment' ? a.y : b.y);
      else if (t === 'extended' || t === 'ray') {
        const unit = (2 * (R - L + B - T)) / Math.max(0.001, Math.hypot(b.x - a.x, b.y - a.y));
        const dx = (b.x - a.x) * unit,
          dy = (b.y - a.y) * unit;
        line(t === 'ray' ? a.x : a.x - dx, t === 'ray' ? a.y : a.y - dy, a.x + dx, a.y + dy);
      } else if (t === 'rect') rect(a.x, a.y, b.x, b.y);
      else if (box(t)) {
        const left = Math.min(a.x, b.x, c ? c.x : b.x),
          right = Math.max(a.x, b.x, c ? c.x : b.x);
        rect(left, a.y, right, b.y, '#fb738a', 0.16, '#ee7285');
        if (c) {
          rect(left, a.y, right, c.y, '#38daad', 0.15, '#38daad');
          const rr = Math.abs((d.points[2].p - d.points[0].p) / (d.points[1].p - d.points[0].p));
          const tag =
            (right - left > 115 ? (t === 'long' ? 'Long  ·  ' : 'Short  ·  ') : '') + '1:' + fmt(rr);
          label(
            clamp(right - 3, L + tag.length * 6, R - 3),
            clamp(c.y + (c.y < a.y ? -6 : 14), T + 11, B - 3),
            tag,
            '#71edc8',
            'end',
          );
        }
        line(left, a.y, right, a.y, false, C);
      } else
        for (const z of wcGeometry(t, xy, view)) {
          if (z.kind === 'line') line(z.x1, z.y1, z.x2, z.y2, z.dash, z.color || C);
          if (z.kind === 'text') label(z.x, z.y, z.text, z.color || C, z.align);
          if (z.kind === 'poly')
            result +=
              '<polygon points="' +
              z.points.map((o) => o.x + ',' + o.y).join(' ') +
              '" fill="' +
              C +
              '" fill-opacity="' +
              z.fill +
              '" stroke="' +
              C +
              '"/>';
          if (z.kind === 'circle')
            result +=
              '<circle cx="' +
              z.x +
              '" cy="' +
              z.y +
              '" r="' +
              z.radius +
              '" fill="' +
              C +
              '" fill-opacity="' +
              z.fill +
              '" stroke="' +
              C +
              '"/>';
        }
    }
    if (preview || chosen || !result)
      xy.forEach((o, j) => {
        result +=
          '<g data-anchor="' +
          j +
          '"><circle cx="' +
          o.x +
          '" cy="' +
          o.y +
          '" r="9" fill="transparent"/><circle cx="' +
          o.x +
          '" cy="' +
          o.y +
          '" r="4.5" fill="#132642" stroke="#d0e2ff" stroke-width="1.8"/></g>';
      });
    return (
      '<g data-drawing="' +
      i +
      '"' +
      (preview ? ' opacity=".8" pointer-events="none"' : '') +
      '>' +
      result +
      '</g>'
    );
  }
  function previewPoints() {
    const q = points.slice();
    if (
      pointer &&
      tool !== 'cursor' &&
      (!q.length || pointer.t !== q[q.length - 1].t || pointer.p !== q[q.length - 1].p)
    ) {
      const p = constrain(tool, q, pointer);
      if (p) q.push(p);
    }
    return q;
  }
  function plot() {
    const W = Math.max(235, Math.floor(svg.clientWidth)),
      H = Math.max(120, Math.floor(svg.clientHeight));
    const left = 5,
      right = W - 65,
      bottom = H - 23,
      top = 10,
      dx = (right - left) / span;
    const lastT = bars.at(-1).t;
    offset = clamp(offset, 0, Math.max(0, bars.length + 12 - span));
    const end = lastT + 12 - offset,
      start = end - span + 1;
    const slice = bars.filter((b) => b.t >= start && b.t <= end);
    if (!slice.length) return;
    const max = Math.max(...slice.map((b) => Math.max(b.h, useVWAP ? b.vwap : 0, useEMA ? b.ema : 0))),
      min = Math.min(...slice.map((b) => Math.min(b.l, useVWAP ? b.vwap : 1e6, useEMA ? b.ema : 1e6)));
    const margin = Math.max(0.1, (max - min) * 0.09),
      hi = max + margin,
      lo = min - margin * (useVol ? 3.5 : 1);
    const y = (p) => top + ((hi - p) / (hi - lo)) * (bottom - top),
      x = (t) => left + dx * (t - start + 0.5);
    view = {
      left,
      right,
      top,
      bottom,
      start,
      end,
      dx,
      x,
      y,
      hi,
      lo,
      price: (v) => hi - ((v - top) * (hi - lo)) / (bottom - top),
    };
    $('zoomIn').disabled = span <= 26;
    $('zoomOut').disabled = span >= 160;
    const line = (x1, y1, x2, y2, col, dash = '') =>
      '<line x1="' +
      x1 +
      '" y1="' +
      y1 +
      '" x2="' +
      x2 +
      '" y2="' +
      y2 +
      '" stroke="' +
      col +
      '"' +
      (dash ? ' stroke-dasharray="' + dash + '"' : '') +
      '/>';
    const text = (x, y, t, color = '#8d98a5', anchor = 'middle') =>
      '<text x="' +
      x +
      '" y="' +
      y +
      '" fill="' +
      color +
      '" text-anchor="' +
      anchor +
      '" font-size="10.8">' +
      t +
      '</text>';
    const latest = spot(),
      zy = y(latest),
      tagColor = latest >= bars.at(-1).o ? '#37d6a4' : '#ff697e';
    let out =
      '<defs><clipPath id="clip"><rect x="0" y="0" width="' +
      right +
      '" height="' +
      bottom +
      '"/></clipPath><linearGradient id="shade" x2="0" y2="1"><stop stop-color="#2896ff" stop-opacity=".3"/><stop offset="1" stop-color="#2896ff" stop-opacity=".01"/></linearGradient></defs>';
    const stepP =
      [0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 50, 100].find(
        (n) => n >= ((hi - lo) * 34) / H,
      ) || 100;
    for (let p = Math.ceil(lo / stepP) * stepP; p < hi; p += stepP) {
      out += line(left, y(p), right, y(p), '#1a2028');
      if (Math.abs(y(p) - zy) > 19) out += text(right + 8, y(p) + 4, fmt(p), '#929ca9', 'start');
    }
    const step = [2, 3, 5, 10, 15, 20, 30, 60].find((n) => n * dx > 65) || 60;
    for (let t = start; t <= end; t++)
      if (t % step === 0 && x(t) > 18 && x(t) < right - 8)
        out += line(x(t), top, x(t), bottom, '#181e26') + text(x(t), bottom + 16, time(t * tf));
    out += '<g clip-path="url(#clip)">';
    const w = Math.max(1, Math.min(18, dx * 0.71)),
      vmax = Math.max(...slice.map((b) => b.vol));
    if (useVol)
      for (const b of slice) {
        const hh = (b.vol / vmax) * (bottom - top) * 0.145;
        out +=
          '<rect x="' +
          (x(b.t) - w / 2) +
          '" y="' +
          (bottom - hh) +
          '" height="' +
          hh +
          '" width="' +
          w +
          '" fill="' +
          (b.c >= b.o ? '#159a76' : '#d54861') +
          '" opacity=".48"/>';
      }
    const curve = (k, c) =>
      '<polyline points="' +
      slice.map((b) => x(b.t) + ',' + y(b[k])).join(' ') +
      '" stroke="' +
      c +
      '" stroke-linejoin="round" stroke-width="1.4" fill="none"/>';
    if (mode === 'area')
      out +=
        '<polygon points="' +
        x(slice[0].t) +
        ',' +
        bottom +
        ' ' +
        slice.map((b) => x(b.t) + ',' + y(b.c)).join(' ') +
        ' ' +
        x(slice.at(-1).t) +
        ',' +
        bottom +
        '" fill="url(#shade)"/>' +
        curve('c', '#4facff');
    else
      for (const b of slice) {
        const cx = x(b.t),
          c = b.c >= b.o ? '#37d6a4' : '#ff697e';
        out += line(cx, y(b.h), cx, y(b.l), c);
        if (mode === 'ohlc')
          out += line(cx - w / 2, y(b.o), cx, y(b.o), c) + line(cx, y(b.c), cx + w / 2, y(b.c), c);
        else
          out +=
            '<rect x="' +
            (cx - w / 2) +
            '" width="' +
            w +
            '" y="' +
            Math.min(y(b.o), y(b.c)) +
            '" height="' +
            Math.max(1.15, Math.abs(y(b.o) - y(b.c))) +
            '" fill="' +
            c +
            '"/>';
      }
    if (useEMA) out += curve('ema', '#f5b955');
    if (useVWAP) out += curve('vwap', '#a986f9');
    out += '</g>';
    if (zy > 2 && zy < bottom) {
      out +=
        line(left, zy, right, zy, tagColor, '3 4') +
        '<rect x="' +
        right +
        '" width="64" height="19" y="' +
        (zy - 9.5) +
        '" rx="1" fill="' +
        tagColor +
        '"/>' +
        text(right + 32, zy + 4, fmt(latest), '#08131a');
    }
    const b = slice.find((q) => focusBar === q.t) || slice.at(-1);
    if (focusBar !== null && b.t === focusBar)
      out +=
        line(x(b.t), top, x(b.t), bottom, '#788698', '4 3') +
        '<rect x="' +
        (x(b.t) - 23) +
        '" y="' +
        bottom +
        '" width="46" height="19" fill="#34404f"/>' +
        text(x(b.t), bottom + 14, time(b.t * tf), 'white');
    out += '<g clip-path="url(#clip)">';
    const byBar = new Map();
    for (const m of marks) {
      if (m.symbol.split(' ')[0] === sym) byBar.set(Math.floor(m.t / tf) + m.side, m);
    }
    for (const m of byBar.values()) {
      const ct = Math.floor(m.t / tf),
        q = slice.find((bb) => bb.t === ct);
      if (!q) continue;
      const buy = m.side === 'buy',
        z = clamp(y(buy ? q.l : q.h) + (buy ? 18 : -18), 12, bottom - 13),
        cx = x(ct),
        c = buy ? '#1a9a72' : '#da4057';
      out +=
        '<g><title>' +
        safe(m.side + ' ' + m.qty + ' × ' + m.symbol + ' @ ' + usd(m.price)) +
        '</title><path d="M' +
        cx +
        ' ' +
        (z + (buy ? -14 : 14)) +
        'l-5 ' +
        (buy ? 7 : -7) +
        'h10Z" fill="' +
        c +
        '"/><rect x="' +
        (cx - 8) +
        '" y="' +
        (z - 9) +
        '" width="16" height="18" rx="3" fill="' +
        c +
        '"/>' +
        text(cx, z + 4, buy ? 'B' : 'S', 'white') +
        '</g>';
    }
    drawings.forEach((d, i) => {
      if (i !== selected) out += artwork(d, i);
    });
    if (drawings[selected]) out += artwork(drag?.current || drawings[selected], selected);
    const preview = previewPoints();
    if (tool !== 'cursor' && preview.length) out += artwork(make(tool, preview), -1, true);
    if (pointer) {
      const py = y(pointer.p);
      out +=
        line(left, py, right, py, '#879ab4', '3 3') +
        '<rect x="' +
        (right - 50) +
        '" y="' +
        (py - 10) +
        '" width="49" height="19" rx="3" fill="#304969"/>' +
        text(right - 26, py + 4, fmt(pointer.p), '#fff');
    }
    out += '</g>';
    $('emaText').textContent = useEMA ? 'EMA 9   ' + fmt(b.ema) : '';
    $('vwapText').textContent = useVWAP ? 'VWAP   ' + fmt(b.vwap) : '';
    $('figures').innerHTML = ['o', 'h', 'l', 'c']
      .map((k) => '<span>' + k.toUpperCase() + '<b>' + fmt(b[k]) + '</b></span>')
      .join('');
    svg.setAttribute(
      'aria-label',
      mode +
        ' at ' +
        time(b.t * tf) +
        ', open ' +
        fmt(b.o) +
        ', high ' +
        fmt(b.h) +
        ', low ' +
        fmt(b.l) +
        ', close ' +
        fmt(b.c) +
        '. Use arrows to inspect a bar.',
    );
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.innerHTML = out;
  }
  function constrain(type, prior, p) {
    if (type === 'hSegment' && prior.length) return pt(p.t, prior[0].p);
    if (box(type) && prior.length) {
      const direction = (prior.length === 1) === (type === 'long') ? -1 : 1;
      if ((p.p - prior[0].p) * direction <= 0) return null;
    }
    return p;
  }
  function place(p) {
    const next = constrain(tool, points, p);
    if (!next) {
      $('hint').textContent =
        'Choose a ' +
        (points.length === 1 ? 'stop' : 'target') +
        ((points.length === 1) === (tool === 'long') ? ' below' : ' above') +
        ' entry at ' +
        usd(points[0].p) +
        '.';
      return;
    }
    if (!points.length && box(tool) && (p.p <= view.lo || p.p >= view.hi)) {
      $('hint').textContent = 'Choose an entry away from the chart edge.';
      return;
    }
    const previous = points.at(-1);
    if (previous && next.t === previous.t && next.p === previous.p) {
      $('hint').textContent = 'Place the next point at a different location.';
      return;
    }
    points.push(next);
    if (points.length === specs.get(tool).n) {
      const editLabel = note(tool),
        d = make(tool, points, tool === 'annotation' ? 'Note' : '', editLabel ? '#efc57f' : '#90b7ff');
      commit(drawings.concat(d), drawings.length);
      if (editLabel && drawings[selected]) openEdit();
    } else {
      refreshHint();
      plot();
    }
  }
  function locationOf(e) {
    const bounds = svg.getBoundingClientRect(),
      x = e.clientX - bounds.left,
      y = e.clientY - bounds.top;
    return pt(
      clamp(view.start + Math.floor((x - view.left) / view.dx), view.start, view.end),
      clamp(view.price(y), view.lo, view.hi),
    );
  }
  let press = null;
  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.isPrimary === false) return;
    const group = e.target.closest('[data-drawing]'),
      handle = e.target.closest('[data-anchor]');
    const p = locationOf(e);
    closeMenus();
    svg.focus({ preventScroll: true });
    if (svg.setPointerCapture) svg.setPointerCapture(e.pointerId);
    press = { p, x: e.clientX, y: e.clientY, offset };
    if (tool !== 'cursor') {
      pointer = p;
      plot();
      return;
    }
    finish(group ? Number(group.dataset.drawing) : -1);
    if (drawings[selected]) {
      drag = {
        anchor: handle ? Number(handle.dataset.anchor) : -1,
        original: drawings[selected],
        current: drawings[selected],
      };
      svg.classList.add('moving');
    } else {
      focusBar = p.t;
      plot();
    }
  });
  svg.addEventListener('pointermove', (e) => {
    if (e.isPrimary === false) return;
    const p = locationOf(e);
    if (drag && press) {
      const d = drag.original,
        idx = drag.anchor;
      let next;
      if (idx >= 0) {
        const modified = d.points.map((q, i) =>
          i === idx ? p : d.type === 'hSegment' ? pt(q.t, p.p) : q,
        );
        next = { ...d, points: modified };
      } else {
        const dt = p.t - press.p.t,
          dp = p.p - press.p.p;
        const min = Math.min(...d.points.map((v) => v.p)),
          max = Math.max(...d.points.map((v) => v.p));
        const shift = clamp(dp, view.lo - min, view.hi - max);
        next = { ...d, points: d.points.map((v) => pt(v.t + dt, v.p + shift)) };
      }
      if (validBox(next)) drag.current = next;
      plot();
      return;
    }
    if (tool === 'cursor' && press) {
      offset = press.offset + Math.round((e.clientX - press.x) / view.dx);
      plot();
      return;
    }
    if (focusBar === p.t && pointer?.p === p.p) return;
    focusBar = p.t;
    pointer = p;
    plot();
  });
  svg.addEventListener('pointerup', (e) => {
    if (e.button !== 0 || !press || e.isPrimary === false) return;
    const start = press;
    press = null;
    const p = locationOf(e);
    if (drag) {
      const after = drag.current,
        before = drag.original;
      if (JSON.stringify(after.points) !== JSON.stringify(before.points))
        commit(
          drawings.map((d, i) => (i === selected ? after : d)),
          selected,
        );
      else finish(selected);
      return;
    }
    if (tool === 'cursor') return;
    if (
      !points.length &&
      specs.get(tool).n > 1 &&
      Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8
    )
      place(start.p);
    if (tool !== 'cursor') place(p);
  });
  svg.addEventListener('pointercancel', () => {
    press = null;
    finish(selected);
  });
  svg.addEventListener('pointerleave', () => {
    if (!press) {
      focusBar = null;
      pointer = null;
      plot();
    }
  });
  svg.addEventListener('blur', () => {
    if (!press) {
      focusBar = null;
      pointer = null;
      plot();
    }
  });
  svg.addEventListener('dblclick', (e) => {
    if (drawings[selected] && tool === 'cursor') {
      e.preventDefault();
      openEdit();
    }
  });
  svg.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    press = null;
    finish();
    context = locationOf(e);
    const bounds = svg.getBoundingClientRect(),
      menu = $('context');
    menu.hidden = false;
    $('contextPrice').textContent = time(context.t * tf) + ' · ' + usd(context.p);
    menu.style.left = clamp(e.clientX - bounds.left, 4, bounds.width - menu.offsetWidth - 4) + 'px';
    menu.style.top = clamp(e.clientY - bounds.top, 4, bounds.height - menu.offsetHeight - 4) + 'px';
    $('presetLong').focus({ preventScroll: true });
  });
  function preset(type) {
    if (!context) return;
    let { p, t } = context;
    if (!box(type)) {
      arm(type);
      place(pt(t, p));
      return;
    }
    const sign = type === 'long' ? 1 : -1;
    const risk = round(
      Math.min(
        0.22,
        Math.max(
          0.01,
          Math.floor(
            Math.min(
              sign === 1 ? p - view.lo : view.hi - p,
              (sign === 1 ? view.hi - p : p - view.lo) / 2,
            ) * 100,
          ) / 100,
        ),
      ),
    );
    if (p <= view.lo + 0.01 || p >= view.hi - 0.01) {
      closeMenus();
      $('hint').textContent = 'Choose a preset price farther from the chart edge.';
      return;
    }
    const width = Math.max(4, Math.round(span * 0.2)),
      end = t + width <= view.end ? t + width : t - width;
    const d = make(type, [pt(t, p), pt(end, p - sign * risk), pt(end, p + 2 * sign * risk)]);
    commit(drawings.concat(d), drawings.length);
  }
  $('presetLong').onclick = () => preset('long');
  $('presetShort').onclick = () => preset('short');
  $('presetLevel').onclick = () => preset('hLine');
  $('presetNote').onclick = () => preset('annotation');
  $('presetReset').onclick = $('reset').onclick;
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.menu,#more')) closeMenus();
  });
  document.addEventListener('keydown', (e) => {
    if ($('guide').open || $('confirm').open) return;
    if (e.key === 'Escape') {
      press = null;
      finish();
      if ($('terminal').classList.contains('full')) $('expand').click();
      return;
    }
    if (e.target.closest('input,textarea,select,[contenteditable]') || e.altKey || $('confirm').open)
      return;
    const k = e.key.toLowerCase();
    if (e.metaKey || e.ctrlKey) {
      if (k === 'z' || k === 'y') {
        e.preventDefault();
        if (k === 'y' || e.shiftKey) $('redo').onclick();
        else $('undo').onclick();
      }
      return;
    }
    if (k === 'delete' || k === 'backspace') {
      e.preventDefault();
      removeSelected();
      return;
    }
    if (k === '0') {
      $('reset').onclick();
      return;
    }
    if (['t', 'h', 'r', 'f'].includes(k) && !e.repeat) {
      e.preventDefault();
      arm({ t: 'trendLine', h: 'hLine', r: 'rect', f: 'fib' }[k]);
      return;
    }
    if (e.target !== svg) return;
    if (k === 'enter' && drawings[selected]) {
      openEdit();
      return;
    }
    if (!['arrowleft', 'arrowright', 'home', 'end'].includes(k)) return;
    e.preventDefault();
    const first = Math.max(bars[0].t, view.start),
      end = Math.min(bars.at(-1).t, view.end);
    focusBar =
      k === 'home'
        ? first
        : k === 'end'
          ? end
          : clamp((focusBar ?? end) + (k === 'arrowleft' ? -1 : 1), first, end);
    plot();
  });
  for (const id of ['ohlc', 'candles', 'area'])
    $(id).onclick = () => {
      mode = id;
      for (const v of ['ohlc', 'candles', 'area']) $(v).setAttribute('aria-pressed', String(id === v));
      plot();
    };
  controls();
  persist();

  const each = (sel, fn) => document.querySelectorAll(sel).forEach(fn);
  const pressState = (b, yes) => b.setAttribute('aria-pressed', String(yes));
  const color = (n) => (n < 0 ? 'red' : n > 0 ? 'green' : '');
  function tabs(sel, field, v) {
    each(sel, (e) => pressState(e, e.dataset[field] === String(v)));
  }
  function display(n, amount) {
    $(n).textContent = signed(amount);
    $(n).className = color(amount);
  }
  function noteStatus(s, kind = '') {
    for (const id of ['message', 'activity']) {
      $(id).textContent = s;
      $(id).className = kind;
    }
  }
  function switchPanel(tab) {
    $('book').hidden = tab !== 'book';
    $('ticket').hidden = tab !== 'ticket';
    tabs('[data-view]', 'view', tab);
    if (tab === 'book') chain();
  }
  each('[data-view]', (e) => (e.onclick = () => switchPanel(e.dataset.view)));
  function chain() {
    let str = '';
    const base = Math.round(instruments[sym].base);
    $('booktitle').textContent = sym + '  ·  ' + usd(spot());
    for (let i = base - 5; i <= base + 5; i++) {
      const vals = ['Call', 'Put'].map((t) => {
        const q = quote(tag(sym, i, t));
        return ['bid', 'ask']
          .map(
            (k) =>
              '<td><button aria-label="' +
              i +
              ' ' +
              t +
              ' ' +
              k +
              '" aria-pressed="' +
              (strike === i && side === t && tradeSide === (k === 'bid' ? 'sell' : 'buy')) +
              '" data-strike="' +
              i +
              '" data-cp="' +
              t +
              '" data-side="' +
              (k === 'bid' ? 'sell' : 'buy') +
              '">' +
              fmt(q[k]) +
              '</button></td>',
          )
          .join('');
      });
      str +=
        '<tr class="' +
        (i === strike ? 'active' : '') +
        '">' +
        vals[0] +
        '<td>' +
        i +
        '</td>' +
        vals[1] +
        '</tr>';
    }
    // Patch prices in place so a two-second tick cannot steal focus from a quote.
    const table = $('chain');
    const signature = [sym, days, strike, side, tradeSide].join('/');
    if (table.dataset.selection !== signature) {
      table.innerHTML = str;
      table.dataset.selection = signature;
    } else {
      for (const button of table.querySelectorAll('[data-strike]')) {
        const q = quote(tag(sym, +button.dataset.strike, button.dataset.cp));
        const value = fmt(q[button.dataset.side === 'buy' ? 'ask' : 'bid']);
        if (button.textContent !== value) button.textContent = value;
      }
    }
  }
  function resetLimit() {
    const q = quote(tag());
    $('limit').value = fmt(tradeSide === 'buy' ? q.ask : q.bid);
  }
  function chooseTicket(s) {
    tradeSide = s;
    resetLimit();
    ticket();
    switchPanel('ticket');
    noteStatus('Paper trading only');
  }
  $('chain').onclick = (e) => {
    let b = e.target.closest('[data-strike]');
    if (!b) return;
    strike = +b.dataset.strike;
    side = b.dataset.cp;
    chooseTicket(b.dataset.side);
  };
  function changeExpiration(e) {
    days = +e.target.value;
    $('bookdays').value = $('expiry').value = String(days);
    resetLimit();
    ticket();
    chain();
  }
  $('expiry').onchange = $('bookdays').onchange = changeExpiration;
  each(
    '[data-type]',
    (e) =>
      (e.onclick = () => {
        side = e.dataset.type;
        resetLimit();
        ticket();
      }),
  );
  $('strike').onchange = (e) => {
    strike = +e.target.value;
    resetLimit();
    ticket();
  };
  function strikes() {
    const base = Math.round(instruments[sym].base);
    strike = base;
    $('strike').innerHTML = Array.from(
      { length: 11 },
      (_, i) => '<option value="' + (base - 5 + i) + '">' + usd(base - 5 + i) + '</option>',
    ).join('');
    $('strike').value = String(strike);
  }
  const quantity = () => Number($('qty').value),
    validQty = () => Number.isInteger(quantity()) && quantity() > 0 && quantity() <= 99;
  function size(n) {
    $('qty').value = clamp(Math.round(n), 1, 99);
    ticket();
  }
  each('[data-size]', (e) => (e.onclick = () => size(+e.dataset.size)));
  $('plus').onclick = () => size(quantity() + 1);
  $('minus').onclick = () => size(quantity() - 1);
  $('buy').onclick = () => chooseTicket('buy');
  $('sell').onclick = () => chooseTicket('sell');
  $('qty').oninput = $('limit').oninput = () => ticket();
  $('orderType').onchange = () => {
    resetLimit();
    ticket();
  };
  function ticket() {
    const q = quote(tag()),
      buy = tradeSide === 'buy',
      market = $('orderType').value === 'Market',
      qty = quantity();
    $('optionName').textContent = sym + ' $' + strike + ' ' + side;
    $('qm').textContent = usd(mid(q));
    $('spread').textContent = usd(q.ask - q.bid);
    const held = paper.positions.find((p) => p.symbol === tag())?.qty || 0;
    $('net').textContent = (held > 0 ? '+' : '') + held;
    $('dte').textContent = days + ' DTE';
    $('strike').value = String(strike);
    tabs('[data-type]', 'type', side);
    tabs('[data-size]', 'size', qty);
    pressState($('buy'), buy);
    pressState($('sell'), !buy);
    $('buyAsk').textContent = $('qask').textContent = fmt(q.ask);
    $('sellBid').textContent = $('qbid').textContent = fmt(q.bid);
    $('qname').textContent = sym + ' ' + strike + side[0] + ' · ' + days + 'D';
    $('quicknote').textContent = 'Market × ' + (validQty() ? qty : '—');
    $('qsell').title = 'Sell ' + qty + ' ' + tag() + ' at market (paper)';
    $('qbuy').title = 'Buy ' + qty + ' ' + tag() + ' at market (paper)';
    $('limitrow').hidden = market;
    const unit = market ? (buy ? q.ask : q.bid) : Number($('limit').value);
    $('estimated').textContent = validQty() && unit > 0 ? cash(unit * qty * 100) : '—';
    $('cashLabel').textContent = (market ? 'Est. ' : 'Limit ') + (buy ? 'debit' : 'credit') + ' · 100×';
    $('submit').textContent = paused
      ? 'Feed paused'
      : (buy ? 'Buy ' : 'Sell ') +
        (validQty() ? qty : '—') +
        ' ' +
        sym +
        ' ' +
        strike +
        side[0] +
        (market ? ' at market' : ' at ' + usd(unit));
    $('submit').className = buy ? '' : 'sell';
    $('qsell').disabled = $('qbuy').disabled = paused || !validQty();
    $('submit').disabled =
      paused || !validQty() || !(unit > 0) || (!market && !$('limit').validity.valid);
    if (!$('book').hidden) chain();
  }
  function blotter() {
    const pos = paper.positions,
      fills = paper.fills,
      orders = paper.orders;
    let open = 0;
    const pp = pos.map((p) => {
      const mark = mid(quote(p.symbol)),
        gain = round((mark - p.avg) * 100 * p.qty);
      open += gain;
      return [
        p.symbol,
        '<span class="' + color(p.qty) + '">' + (p.qty > 0 ? 'Long' : 'Short') + '</span>',
        Math.abs(p.qty),
        usd(p.avg),
        usd(mark),
        '<span class="' + color(gain) + '">' + signed(gain) + '</span>',
        '<button data-exit="' + p.symbol + '" ' + (paused ? 'disabled' : '') + '>Close</button>',
      ];
    });
    display('openPL', open);
    display('closedPL', paper.realized);
    $('equity').textContent = cash(paper.balance + open);
    $('np').textContent = pos.length;
    $('no').textContent = orders.length;
    $('nf').textContent = fills.length;
    $('flatten').disabled = paused || !(pos.length + orders.length);
    const action = (o) =>
      '<span class="' +
      (o.side === 'buy' ? 'green' : 'red') +
      '">' +
      (o.side === 'buy' ? 'Buy' : 'Sell') +
      '</span>';
    const [heads, rows, empty] =
      tab === 'positions'
        ? [['Contract', 'Side', 'Qty', 'Avg price', 'Mark', 'Open P&L', ''], pp, 'No open positions']
        : tab === 'orders'
          ? [
              ['Contract', 'Side', 'Qty', 'Limit', 'Status', ''],
              orders.map((o) => [
                o.symbol,
                action(o),
                o.qty,
                usd(o.limit),
                'Working',
                '<button data-cancel="' + o.id + '">Cancel</button>',
              ]),
              'No working limit orders',
            ]
          : [
              ['Contract', 'Side', 'Qty', 'Fill price', 'Realized', 'Time'],
              fills.map((f) => [
                f.symbol,
                action(f),
                f.qty,
                usd(f.price),
                '<span class="' + color(f.realized) + '">' + signed(f.realized) + '</span>',
                stamps[f.id],
              ]),
              'No fills yet',
            ];
    const table = rows.length
      ? '<table><thead><tr>' +
        heads.map((h) => '<th>' + h + '</th>').join('') +
        '</tr></thead><tbody>' +
        rows.map((r) => '<tr>' + r.map((a) => '<td>' + a + '</td>').join('') + '</tr>').join('') +
        '</tbody></table>'
      : '<p>' + empty + '</p>';
    // Only live marks and open profit vary without a change in ledger state.
    const grid = $('grid');
    const key = [tab, orders.map((o) => o.id), fills.length, pos.map((p) => p.symbol)].join('/');
    if (grid.dataset.ledger !== key) {
      grid.innerHTML = table;
      grid.dataset.ledger = key;
    } else if (tab === 'positions') {
      grid.querySelectorAll('tbody tr').forEach((row, i) => {
        for (const col of [4, 5])
          if (row.cells[col].innerHTML !== pp[i][col]) row.cells[col].innerHTML = pp[i][col];
      });
    }
    tabs('[data-tab]', 'tab', tab);
  }
  each(
    '[data-tab]',
    (b) =>
      (b.onclick = () => {
        tab = b.dataset.tab;
        blotter();
      }),
  );
  function onFill(f) {
    stamps[f.id] = stamp();
    marks.push({ ...f, t: nowMin });
    noteStatus(
      (f.side === 'buy' ? 'Bought ' : 'Sold ') + f.qty + ' × ' + f.symbol + ' at ' + usd(f.price),
      f.side === 'buy' ? 'green' : 'red',
    );
  }
  function submitTrade(dir, quick) {
    if (!validQty() || paused || (!quick && $('submit').disabled)) return;
    const symbol = tag(),
      limit = quick || $('orderType').value === 'Market' ? null : Number($('limit').value);
    const result = paper.submit(
      { side: dir, symbol, qty: quantity(), limit, multiplier: 100 },
      quote(symbol),
    );
    if (!result.ok) return noteStatus(result.error, 'red');
    if (result.fill) {
      onFill(result.fill);
      tab = 'positions';
    } else {
      tab = 'orders';
      noteStatus('Working · ' + dir + ' ' + quantity() + ' at ' + usd(limit));
    }
    render();
  }
  $('submit').onclick = () => submitTrade(tradeSide, false);
  $('qbuy').onclick = () => submitTrade('buy', true);
  $('qsell').onclick = () => submitTrade('sell', true);
  $('grid').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.exit && !paused) {
      const k = b.dataset.exit,
        r = paper.flatten(k, quote(k));
      if (r.ok) onFill(r.fill);
      else noteStatus(r.error, 'red');
    }
    if (b.dataset.cancel && paper.cancel(b.dataset.cancel)) noteStatus('Limit order cancelled');
    render();
  };
  function confirmAction(title, warning, action) {
    $('confirmtitle').textContent = title;
    $('warning').textContent = warning;
    $('accept').onclick = () => {
      $('confirm').close();
      action();
      render();
    };
    $('abort').onclick = () => $('confirm').close();
    $('confirm').showModal();
  }
  $('flatten').onclick = () =>
    confirmAction(
      'Close all paper positions?',
      'Cancel every working order and close all open contracts at the current simulated bid or ask.',
      () => {
        if (paused) return;
        paper.orders.forEach((o) => paper.cancel(o.id));
        paper.positions.forEach((p) => {
          const r = paper.flatten(p.symbol, quote(p.symbol));
          if (r.ok) onFill(r.fill);
        });
        tab = 'fills';
        noteStatus('All positions closed');
      },
    );
  $('resetAccount').onclick = () =>
    confirmAction(
      'Reset paper account?',
      'Clear simulated orders, fills and positions and start with $100,000. Drawings will stay.',
      () => {
        paper = createPaper(100000);
        marks = [];
        stamps = {};
        tab = 'positions';
        noteStatus('Paper account reset');
      },
    );
  function switchMarket(newSym, n) {
    persist();
    let changed = newSym !== sym;
    sym = newSym;
    tf = n;
    aggregate();
    $('symbol').value = sym;
    if (changed) {
      // Retire the old contract, quantity and any typed limit before the next order.
      side = 'Call';
      tradeSide = 'buy';
      $('qty').value = '1';
      $('orderType').value = 'Market';
      strikes();
      resetLimit();
      noteStatus('New index · Ticket reset');
    }
    storageKey = 'wc:terminal:' + sym + ':' + tf;
    drawings = loadDrawings();
    back.length = 0;
    forward.length = 0;
    span = initialSpan();
    offset = 0;
    finish();
    render();
  }
  $('symbol').onchange = (e) => switchMarket(e.target.value, tf);
  // Each sparkline is derived from the same synthetic bars as the chart.
  function sparkline(v) {
    const samples = v.data.slice(-48).map((b) => b.c);
    const low = Math.min(...samples),
      range = Math.max(0.01, Math.max(...samples) - low);
    return samples.map((p, i) => i + ',' + (16 - (14 * (p - low)) / range).toFixed(2)).join(' ');
  }
  $('tickers').innerHTML = Object.keys(instruments)
    .map(
      (a) =>
        '<button data-ticker="' +
        a +
        '"><strong>' +
        a +
        '</strong><svg class="spark" viewBox="0 0 48 18" aria-hidden="true"><polyline id="spark' +
        a +
        '" stroke-width="1.4" fill="none" stroke="currentColor" stroke-linejoin="round"/></svg><span id="last' +
        a +
        '"></span><span id="pct' +
        a +
        '"></span></button>',
    )
    .join('');
  each('[data-ticker]', (b) => (b.onclick = () => switchMarket(b.dataset.ticker, tf)));
  each('[data-tf]', (b) => (b.onclick = () => switchMarket(sym, +b.dataset.tf)));
  $('ema').onclick = () => {
    useEMA = !useEMA;
    pressState($('ema'), useEMA);
    plot();
  };
  $('vwap').onclick = () => {
    useVWAP = !useVWAP;
    pressState($('vwap'), useVWAP);
    plot();
  };
  $('vol').onclick = () => {
    useVol = !useVol;
    pressState($('vol'), useVol);
    plot();
  };
  $('expand').onclick = () => {
    const expanded = $('terminal').classList.toggle('full');
    pressState($('expand'), expanded);
    $('expand').title = expanded ? 'Restore workspace' : 'Expand chart';
    plot();
  };
  svg.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      span = clamp(span + (e.deltaY > 0 ? 8 : -8), 26, 160);
      plot();
    },
    { passive: false },
  );
  function render() {
    for (const [k, v] of Object.entries(instruments)) {
      const pc = ((v.s - v.open) * 100) / v.open;
      $('spark' + k).setAttribute('points', sparkline(v));
      $('spark' + k).setAttribute('class', color(pc));
      $('last' + k).textContent = fmt(v.s);
      $('pct' + k).textContent = (pc >= 0 ? '+' : '') + fmt(pc) + '%';
      $('pct' + k).className = color(pc);
    }
    tabs('[data-ticker]', 'ticker', sym);
    tabs('[data-tf]', 'tf', tf);
    const v = instruments[sym];
    $('monogram').textContent = sym.slice(-2);
    $('asset').textContent = v.name;
    $('frame').textContent = tf === 60 ? '1h' : tf + 'm';
    $('price').textContent = fmt(spot());
    $('change').textContent = $('pct' + sym).textContent;
    $('change').className = color(spot() - v.open);
    $('clock').textContent = stamp() + ' · Sim';
    $('clock2').textContent = paused
      ? 'Paused'
      : 'Bar closes in ' +
        String(Math.floor((tf * 60 - ((nowMin % tf) * 60 + ((tick * 2) % 60))) / 60)).padStart(2, '0') +
        ':' +
        String((60 - ((tick * 2) % 60)) % 60).padStart(2, '0');
    ticket();
    blotter();
    plot();
  }
  function advance() {
    tick++;
    if (tick % 30 === 0) nowMin++;
    for (const [key, v] of Object.entries(instruments)) {
      const b = v.data.at(-1),
        s = round(v.s + (noise() - 0.5) * 0.135 * v.scale + (v.base - v.s) * 0.032);
      if (tick % 30 === 0) {
        v.data.push({ t: nowMin, o: b.c, h: Math.max(s, b.c), l: Math.min(s, b.c), c: s, vol: 1100 });
        v.data.shift();
      } else {
        b.h = Math.max(b.h, s);
        b.l = Math.min(b.l, s);
        b.c = s;
        b.vol += Math.floor(2000 * noise() + 460);
      }
      v.s = s;
    }
    if (tick % 30 === 0 && offset && nowMin % tf === 0) offset++;
    aggregate();
    for (const k of new Set(paper.orders.map((o) => o.symbol))) paper.tick(k, quote(k)).forEach(onFill);
    last = Date.now();
    render();
  }
  $('freeze').onclick = () => {
    paused = !paused;
    document.body.classList.toggle('stale', paused);
    $('state').textContent = paused ? 'Resume' : 'Pause';
    $('freeze').title = paused ? 'Resume simulated quotes' : 'Pause simulated quotes';
    $('freeze').setAttribute('aria-pressed', String(paused));
    noteStatus(paused ? 'Stale quotes · Trading paused' : 'Feed resumed');
    if (!paused) advance();
    else render();
  };
  setInterval(() => {
    if (!paused && !press && Date.now() - last >= 2000) advance();
  }, 250);
  window.addEventListener('resize', plot);
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(plot).observe(svg.parentElement);
  strikes();
  render();
  $('help').onclick = () => $('guide').showModal();
  $('dismiss').onclick = () => $('guide').close();
  $('explore').onclick = () => {
    $('guide').close();
    if ($('terminal').classList.contains('full')) $('expand').click();
    switchPanel('book');
    $('book').scrollIntoView({ block: 'nearest' });
  };
  $('image').onclick = async () => {
    try {
      const src = $('terminal'),
        w = src.offsetWidth,
        h = src.offsetHeight,
        cloned = src.cloneNode(true);
      const originals = [src, ...src.querySelectorAll('*')],
        copies = [cloned, ...cloned.querySelectorAll('*')];
      originals.forEach((n, i) => {
        let c = copies[i],
          g = getComputedStyle(n);
        if (n.namespaceURI.includes('/svg') && n.tagName !== 'svg') return;
        for (const prop of [
          'display',
          'flex-direction',
          'flex-shrink',
          'flex-grow',
          'flex-basis',
          'justify-content',
          'align-items',
          'align-content',
          'grid-template-columns',
          'grid-template-rows',
          'grid-template-areas',
          'grid-area',
          'width',
          'height',
          'max-width',
          'min-width',
          'max-height',
          'min-height',
          'padding',
          'margin',
          'border-top',
          'border-left',
          'border-bottom',
          'border-right',
          'border-radius',
          'appearance',
          'letter-spacing',
          'background-color',
          'color',
          'line-height',
          'font-family',
          'font-size',
          'font-weight',
          'letter-spacing',
          'text-align',
          'gap',
          'flex-wrap',
          'box-sizing',
          'white-space',
          'overflow',
          'position',
          'inset',
          'opacity',
          'vertical-align',
          'border-collapse',
          'table-layout',
        ])
          c.style.setProperty(prop, g.getPropertyValue(prop));
        if (n.matches('input, select')) {
          const d = document.createElement('div');
          d.style.cssText = c.style.cssText;
          d.style.lineHeight = Math.max(14, n.offsetHeight - 9) + 'px';
          d.textContent = n.tagName === 'SELECT' ? n.selectedOptions[0]?.textContent : n.value;
          c.replaceWith(d);
        }
      });
      cloned.querySelectorAll('dialog').forEach((el) => el.remove());
      cloned.querySelectorAll('button,span,b,strong,small,th,td').forEach((n) => {
        n.style.whiteSpace = 'nowrap';
        n.style.fontKerning = 'normal';
      });
      const data = new XMLSerializer().serializeToString(cloned);
      const doc =
        '<svg xmlns="' +
        svg.namespaceURI +
        '" width="' +
        w +
        '" height="' +
        h +
        '"><rect width="100%" height="100%" fill="#080c11"/><foreignObject x="0" y="0" width="' +
        w +
        '" height="' +
        h +
        '">' +
        data +
        '</foreignObject></svg>';
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(doc);
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = w * 2;
      canvas.height = h * 2;
      const ctx = canvas.getContext('2d');
      ctx.scale(2, 2);
      ctx.drawImage(img, 0, 0);
      const link = document.createElement('a');
      link.download = 'WhiteCharts-Terminal.png';
      link.href = canvas.toDataURL('image/png');
      link.click();
      noteStatus('Workspace exported');
    } catch {
      noteStatus('Image export needs a standalone browser window.', 'red');
    }
  };
})();
