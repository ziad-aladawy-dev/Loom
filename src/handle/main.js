// The edge handle: a tiny liquid pill that wakes up as the cursor approaches, or — when the
// Timer/Stopwatch pin is active — a fluid, jello-like edge bubble with smooth meniscus curves
// flowing out of the screen edge and its boundary colored by the timer's status.
// Hover mode: follows the cursor along the edge. Click mode: stays put, leans magnetically
// toward the cursor, and opens Glide on click.
const pill = document.getElementById('pill');
const fill = document.getElementById('fill');
const bsvg = document.getElementById('bsvg');
const bgroup = document.getElementById('bgroup');
const bbody = document.getElementById('bbody');
const bclipPath = document.getElementById('bclip-path');
const bliquid = document.getElementById('bliquid');
const bstroke = document.getElementById('bstroke');
const bripple = document.getElementById('bripple');
const bcontent = document.getElementById('bcontent');
const btime = document.getElementById('btime');
const bsub = document.getElementById('bsub');
const g = window.glide;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const pad = (n) => String(n).padStart(2, '0');
const reducedMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

function fmtClock(ms) {
  const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return hh ? `${hh}:${pad(mm)}:${pad(ss)}` : `${pad(mm)}:${pad(ss)}`;
}

class Spring {
  constructor(v, k = 260, c = 26) { this.v = v; this.t = v; this.vel = 0; this.k = k; this.c = c; }
  step(dt) {
    const f = -this.k * (this.v - this.t) - this.c * this.vel;
    this.vel += f * dt;
    this.v += this.vel * dt;
  }
  get settled() { return Math.abs(this.v - this.t) < 0.008 && Math.abs(this.vel) < 0.008; }
}

let edge = 'right';
let rest = window.innerHeight / 2;
const y = new Spring(rest, 155, 13.5);        // fluid vertical glide (bouncy liquid follow)
const lean = new Spring(0, 165, 11);          // magnetic apex lean toward cursor
const near = new Spring(0, 210, 15);          // approach wake-up
const vis = new Spring(1, 195, 11.5);         // open/close bloom out of the edge (juicy jello overshoot)
const hot = new Spring(0, 235, 11.5);         // focus/hover swell (real elastic jello bounce!)
const press = new Spring(0, 480, 17);         // click squash
const pinMix = new Spring(0, 195, 12.5);      // 0 = slim pill, 1 = liquid timer bubble
const done = new Spring(0, 165, 6.2);         // completion jello wobble
let click = false;
let hidden = false;
let timerState = {
  active: false, running: false, progress: 0, mode: 'pomodoro', phase: 'focus',
  status: 'stopped', remaining: 1500000, elapsed: 0, duration: 1500000,
  accent: '#F2F2F4', finishedColor: '#34C759', pinned: false, dark: true,
};
let raf = 0;
let last = 0;
let nowMs = 0;
let lastGeom = { cx: 0, cy: 0, w: 8, h: 70, bubble: false };
let timerSeen = false;
let lastDoneAt = 0;
let rippleAnim = null;

// Frame pacing while the handle animates on approach
let pace = [];
let paceSent = false;
function sendPace() {
  if (paceSent || pace.length < 6) return;
  const s = pace.slice(3).sort((a, b) => a - b);
  paceSent = true;
  if (g) g.send('handle:pace', { median: s[s.length >> 1], n: s.length });
}

Object.assign(pill.style, {
  position: 'absolute', top: '0', borderRadius: '99px', willChange: 'transform, opacity, height, width',
  background: 'rgba(255,255,255,0.9)', overflow: 'hidden',
  boxShadow: '0 0 0 0.5px rgba(0,0,0,0.3), 0 1px 6px rgba(0,0,0,0.3)',
});
Object.assign(fill.style, {
  position: 'absolute', left: '0', right: '0', bottom: '0', height: '0%',
  borderRadius: '99px', background: 'rgba(255,255,255,0.95)', opacity: '0',
  transition: 'height 0.16s linear, opacity 0.2s linear', pointerEvents: 'none',
});

function statusColors() {
  const isDark = timerState.dark !== false;
  const status = timerState.status || (timerState.running ? 'running' : 'stopped');
  if (timerState.active) {
    if (status === 'finished') {
      const c = timerState.finishedColor || '#34C759';
      return { status, border: c, glow: c, fill: c, fillOp: 0.20, subColor: c };
    }
    if (status === 'running') {
      const c = timerState.accent || '#F2F2F4';
      return { status, border: c, glow: c, fill: c, fillOp: 0.16, subColor: null };
    }
    return {
      status,
      border: isDark ? 'rgba(255,255,255,0.50)' : 'rgba(28,28,30,0.42)',
      glow: null,
      fill: isDark ? 'rgba(255,255,255,0.66)' : 'rgba(28,28,30,0.34)',
      fillOp: 0.12,
      subColor: null,
    };
  }
  return {
    status: 'idle',
    border: isDark ? 'rgba(255,255,255,0.34)' : 'rgba(28,28,30,0.26)',
    glow: null,
    fill: 'transparent',
    fillOp: 0,
    subColor: null,
  };
}

/**
 * Build a plump, genuinely circular bubble fused seamlessly onto the screen edge with smooth
 * concave liquid-meniscus fillets. The outer half is a true circular arc (κ = 0.5523) that
 * squashes/stretches elastically like jello, while top and bottom fillets flow tangentially
 * into the screen edge with zero sharp corners.
 */
function buildBubblePaths({ right, edgeX, cy, bulge, halfH, neckHalfH, tiltY }) {
  const dir = right ? -1 : 1;
  const ax = edgeX;
  const topEdgeY = cy - neckHalfH;
  const botEdgeY = cy + neckHalfH;

  // True circular bubble dimensions (rx ≈ ry = halfH for a round bubble, allowing jello squash/stretch)
  const ry = halfH;
  const rx = Math.min(bulge * 0.62, Math.max(ry * 0.88, bulge * 0.54));
  const cx = ax + dir * Math.max(rx * 0.3, bulge - rx);
  const by = cy + tiltY;
  const apexX = cx + dir * rx;
  const kx = rx * 0.5523;
  const ky = ry * 0.5523;

  // Back side of the circle smoothly merges into the screen edge via concave liquid fillets
  const backGap = Math.abs(cx - ax);
  const filletH = Math.max(8, neckHalfH - ry);

  const f = (n) => n.toFixed(2);
  const strokePath =
    // Top edge anchor -> top crest of the round bubble (concave liquid fillet, horizontal tangent at crest)
    `M ${f(ax)} ${f(topEdgeY)} ` +
    `C ${f(ax)} ${f(topEdgeY + filletH * 0.62)}, ${f(cx - dir * backGap * 0.52)} ${f(by - ry)}, ${f(cx)} ${f(by - ry)} ` +
    // Top-outer quarter circle (true circular arc to apex)
    `C ${f(cx + dir * kx)} ${f(by - ry)}, ${f(apexX)} ${f(by - ky)}, ${f(apexX)} ${f(by)} ` +
    // Bottom-outer quarter circle (true circular arc to bottom crest)
    `C ${f(apexX)} ${f(by + ky)}, ${f(cx + dir * kx)} ${f(by + ry)}, ${f(cx)} ${f(by + ry)} ` +
    // Bottom crest -> bottom edge anchor (concave liquid fillet back into screen edge)
    `C ${f(cx - dir * backGap * 0.52)} ${f(by + ry)}, ${f(ax)} ${f(botEdgeY - filletH * 0.62)}, ${f(ax)} ${f(botEdgeY)}`;

  const fillPath = `${strokePath} L ${f(ax)} ${f(topEdgeY)} Z`;
  return { fillPath, strokePath, centerX: cx + dir * (rx * 0.08), centerY: by };
}

/** Smooth gently-waving liquid fill path inside the bubble for progress visualization. */
function buildLiquidWave({ right, edgeX, cy, bulge, neckHalfH, progress, phase }) {
  const f = (n) => n.toFixed(2);
  const top = cy - neckHalfH;
  const bot = cy + neckHalfH;
  const span = bot - top;
  const levelY = bot - span * clamp(progress, 0, 1);
  const x0 = right ? edgeX - bulge - 6 : edgeX - 2;
  const x1 = right ? edgeX + 2 : edgeX + bulge + 6;
  const xm = (x0 + x1) / 2;
  const amp = progress > 0.02 && progress < 0.98 && timerState.running && !reducedMotion() ? 2.2 : 0;
  const w1 = Math.sin(phase) * amp;
  const w2 = Math.cos(phase * 0.85) * amp;
  return `M ${f(x0)} ${f(levelY + w1)} Q ${f(xm)} ${f(levelY - w2)} ${f(x1)} ${f(levelY + w1)} L ${f(x1)} ${f(bot + 4)} L ${f(x0)} ${f(bot + 4)} Z`;
}

function render(ts = performance.now()) {
  nowMs = ts;
  const n = clamp(near.v, 0, 1);
  const k = clamp(hot.v, 0, 1.35);
  const p = clamp(press.v, 0, 1.35);
  const d = done.v;
  const m = clamp(pinMix.v, 0, 1.25);
  const v = clamp(vis.v, 0, 1.25);
  const right = edge === 'right';
  const showBubble = m > 0.02;

  // ── Slim edge pill (when unpinned) ──
  const pillVis = clamp(1 - m, 0, 1) * clamp(v, 0, 1);
  if (pillVis > 0.005) {
    const speed = Math.min(1, Math.abs(y.vel) / 1400);
    const w = 4 + n * 2.5 + k * 1.5 + p * 2 + Math.max(0, d) * 2.5;
    const h = 58 + n * 34 + speed * 46 - p * 8 + d * 30;
    const op = clamp(0.38 + n * 0.55 + k * 0.07 + Math.min(1, Math.abs(d) * 2), 0, 1) * pillVis;
    const inset = 3 + n * 2;
    pill.style.display = 'block';
    pill.style.width = w + 'px';
    pill.style.height = h + 'px';
    pill.style.opacity = op.toFixed(3);
    if (timerState.active) {
      const status = timerState.status || (timerState.running ? 'running' : 'stopped');
      if (status === 'finished') {
        pill.style.background = timerState.finishedColor || '#34C759';
        fill.style.background = timerState.finishedColor || '#34C759';
        fill.style.height = '100%';
        fill.style.opacity = '1';
      } else if (status === 'running') {
        pill.style.background = 'rgba(255,255,255,0.24)';
        fill.style.background = timerState.accent || '#F2F2F4';
        fill.style.height = (clamp(timerState.progress, 0, 1) * 100).toFixed(2) + '%';
        fill.style.opacity = '1';
      } else {
        pill.style.background = 'rgba(255,255,255,0.26)';
        fill.style.background = 'rgba(255,255,255,0.66)';
        fill.style.height = (clamp(timerState.progress, 0, 1) * 100).toFixed(2) + '%';
        fill.style.opacity = '0.65';
      }
    } else {
      pill.style.background = 'rgba(255,255,255,0.9)';
      fill.style.background = 'rgba(255,255,255,0.95)';
      fill.style.height = '0%';
      fill.style.opacity = '0';
    }
    const x = right ? window.innerWidth - inset - w : inset;
    if (!showBubble) lastGeom = { cx: right ? window.innerWidth - inset - w / 2 : inset + w / 2, cy: y.v, w, h, bubble: false };
    pill.style.transform = `translate(${x}px, ${y.v - h / 2}px) scaleX(${1 + (1 - clamp(v, 0, 1)) * 0.6})`;
  } else {
    pill.style.display = 'none';
  }

  // ── Organic liquid jello edge bubble (when timer pin is ON) ──
  if (showBubble) {
    const isDark = timerState.dark !== false;
    const sw = timerState.mode === 'stopwatch';
    const ms = sw ? timerState.elapsed : timerState.remaining;
    const text = fmtClock(ms);
    const hasHours = text.length > 5;
    const st = statusColors();
    const paused = timerState.active && !timerState.running && st.status !== 'finished';

    btime.textContent = text;
    bsub.textContent = st.status === 'finished'
      ? 'DONE'
      : paused
        ? 'PAUSED'
        : sw
          ? (timerState.running ? 'TIMER' : 'READY')
          : timerState.phase === 'short'
            ? 'BREAK'
            : timerState.phase === 'long'
              ? 'LONG'
              : 'FOCUS';

    const bloom = clamp(v * m, 0, 1.32);
    const breathe = (timerState.running && !reducedMotion()) ? Math.sin(ts / 620) * 1.4 : 0;
    const velStretch = clamp(Math.abs(y.vel) / 620, 0, 1.25);

    // Expressive volume-conserving jello deformation around a plump circular bubble:
    const baseBulge = hasHours ? 78 : 68;
    const rawBulge = baseBulge + n * 12 + k * 11 - p * 13 + d * 9 + breathe - velStretch * 6;
    const bulge = Math.max(2, rawBulge * bloom);

    const baseHalfH = hasHours ? 36 : 33;
    const halfH = Math.max(12, (baseHalfH + n * 4 + k * 3 + p * 6 - d * 4 + velStretch * 13) * Math.min(1.15, 0.35 + bloom * 0.65));
    const neckHalfH = halfH + 16 + n * 3 - k * 2.5 + p * 8 + velStretch * 16;

    // Fluid apex lag when moving + magnetic cursor pull
    const velLag = clamp(-y.vel * 0.022, -16, 16);
    const tiltY = clamp(lean.v + velLag, -18, 18);

    const edgeX = right ? window.innerWidth : 0;
    const { fillPath, strokePath, centerX, centerY } = buildBubblePaths({ right, edgeX, cy: y.v, bulge, halfH, neckHalfH, tiltY });

    const wakeOp = clamp(0.82 + n * 0.14 + k * 0.06 + Math.min(0.18, Math.abs(d)), 0, 1);
    const op = wakeOp * clamp(vis.v, 0, 1) * clamp(pinMix.v * 1.15, 0, 1);
    bsvg.style.display = 'block';
    bgroup.style.opacity = op.toFixed(3);
    bbody.setAttribute('d', fillPath);
    // Flat, even surface matching Glide's own dark/light panel material (no gradient sheen)
    bbody.setAttribute('fill', isDark ? 'rgba(27, 27, 30, 0.94)' : 'rgba(240, 240, 244, 0.95)');
    bclipPath.setAttribute('d', fillPath);

    // Smooth status-colored boundary along the curved meniscus silhouette
    bstroke.setAttribute('d', strokePath);
    bstroke.setAttribute('stroke', st.border);
    bstroke.setAttribute('stroke-width', (1.8 + n * 0.35 + k * 0.55 + Math.max(0, d) * 0.5).toFixed(2));
    bstroke.style.filter = st.glow
      ? `drop-shadow(0 0 ${(st.status === 'finished' ? 7 : 4.5 + n * 2 + k * 3).toFixed(1)}px ${st.glow})`
      : (k > 0.1 ? `drop-shadow(0 0 ${(k * 4).toFixed(1)}px ${st.border})` : 'none');

    // Liquid progress wash inside the bubble
    const prog = st.status === 'finished' ? 1 : (timerState.active ? clamp(timerState.progress, 0, 1) : 0);
    if (prog > 0.005 && st.fillOp > 0) {
      bliquid.setAttribute('d', buildLiquidWave({ right, edgeX, cy: y.v, bulge, neckHalfH, progress: prog, phase: ts / 480 }));
      bliquid.setAttribute('fill', st.fill);
      bliquid.setAttribute('opacity', st.fillOp.toFixed(2));
    } else {
      bliquid.setAttribute('opacity', '0');
    }

    // Center text smoothly inside the optical center of the circular bubble
    const textW = hasHours ? 64 : 52;
    const textH = 28;
    const textScale = clamp(0.70 + bloom * 0.28 + n * 0.03 + k * 0.055 - p * 0.08, 0.4, 1.14);
    const textOp = clamp((bloom - 0.32) / 0.52, 0, 1) * clamp(vis.v, 0, 1);

    bcontent.style.display = 'flex';
    bcontent.style.width = textW + 'px';
    bcontent.style.height = textH + 'px';
    bcontent.style.color = isDark ? 'rgba(255, 255, 255, 0.95)' : 'rgba(16, 16, 20, 0.92)';
    bcontent.style.opacity = textOp.toFixed(3);
    bcontent.style.transform = `translate3d(${(centerX - textW / 2).toFixed(1)}px, ${(centerY - textH / 2).toFixed(1)}px, 0) scale(${textScale.toFixed(3)})`;
    bsub.style.color = st.subColor || '';
    bsub.style.opacity = st.subColor ? '0.96' : '0.56';

    lastGeom = { right, edgeX, cy: y.v, bulge, halfH, neckHalfH, tiltY, bubble: true };
  } else {
    bsvg.style.display = 'none';
    bcontent.style.display = 'none';
  }
}

// Timer/stopwatch finished: jello spring wobble + one smooth meniscus-matched ripple
function celebrate(color) {
  const c = color || '#34C759';
  done.v = 0; done.vel = 10.5;
  kick();
  if (reducedMotion()) return;
  if (lastGeom.bubble) {
    const { right, edgeX, cy, bulge, halfH, neckHalfH, tiltY } = lastGeom;
    const { strokePath } = buildBubblePaths({ right, edgeX, cy, bulge: bulge + 2, halfH, neckHalfH, tiltY });
    bripple.setAttribute('d', strokePath);
    bripple.setAttribute('stroke', c);
    bripple.setAttribute('stroke-width', '2');
    bripple.style.transformOrigin = `${edgeX}px ${cy}px`;
    if (rippleAnim) rippleAnim.cancel();
    rippleAnim = bripple.animate([
      { transform: 'scale(1, 1)', opacity: 0.78 },
      { transform: 'scale(1.26, 1.24)', opacity: 0 },
    ], { duration: 950, delay: 50, easing: 'cubic-bezier(0.2, 0.82, 0.25, 1)', fill: 'both' });
    rippleAnim.onfinish = () => { bripple.setAttribute('opacity', '0'); rippleAnim = null; };
    return;
  }
  const { cx, cy, w, h } = lastGeom;
  const ring = document.createElement('div');
  Object.assign(ring.style, {
    position: 'absolute', left: (cx - w / 2 - 1.5) + 'px', top: (cy - h / 2 - 1.5) + 'px',
    width: (w + 3) + 'px', height: (h + 3) + 'px', borderRadius: '99px', boxSizing: 'border-box',
    border: '1.5px solid ' + c, pointerEvents: 'none', zIndex: '2', opacity: '0',
    transformOrigin: edge === 'right' ? '100% 50%' : '0% 50%',
  });
  document.body.appendChild(ring);
  const sx = Math.min(3.2, 22 / Math.max(4, w));
  const a = ring.animate([
    { transform: 'scale(1, 1)', opacity: 0.7 },
    { transform: `scale(${sx}, 1.55)`, opacity: 0 },
  ], { duration: 900, delay: 60, easing: 'cubic-bezier(0.2, 0.8, 0.25, 1)', fill: 'both' });
  a.onfinish = () => ring.remove();
}

function loop(t) {
  if (last && near.t > 0 && !hidden && !paceSent) {
    pace.push(t - last);
    if (pace.length >= 12) sendPace();
  }
  const dt = Math.min(0.032, last ? (t - last) / 1000 : 0.016);
  last = t;
  y.step(dt); lean.step(dt); near.step(dt); vis.step(dt); hot.step(dt); press.step(dt); pinMix.step(dt); done.step(dt);
  render(t);
  const keepBreathing = timerState.pinned && timerState.running && !hidden && !reducedMotion();
  if (!keepBreathing && y.settled && lean.settled && near.settled && vis.settled && hot.settled && press.settled && pinMix.settled && done.settled) {
    sendPace(); raf = 0; last = 0; return;
  }
  raf = requestAnimationFrame(loop);
}
const kick = () => { if (!raf) raf = requestAnimationFrame(loop); };

render();
window.addEventListener('resize', () => render());

if (g) {
  g.on('handle:geo', (p) => {
    edge = p.edge;
    rest = p.rest;
    click = !!p.click;
    y.v = y.t = rest;
    kick();
  });
  g.on('handle:near', (p) => {
    if (p.near <= 0) { pace = []; paceSent = false; }
    near.t = p.near;
    const h = window.innerHeight;
    if (p.near <= 0.02) {
      y.t = rest;
      lean.t = 0;
    } else if (click) {
      const pull = timerState.pinned ? 0.28 : 0.12;
      const cap = timerState.pinned ? 28 : 10;
      y.t = rest + clamp((p.y - rest) * pull, -cap, cap);
      lean.t = clamp((p.y - rest) * 0.22, -16, 16);
    } else {
      y.t = clamp(p.y, 72, h - 72);
      lean.t = 0;
    }
    kick();
  });
  g.on('handle:hot', (v) => {
    const was = hot.t > 0.5;
    hot.t = v ? 1 : 0;
    if (v && !was && timerState.pinned) hot.vel += 3.2; // crisp elastic focus plop!
    document.body.style.cursor = v ? 'pointer' : '';
    kick();
  });
  g.on('handle:hide', (v) => {
    hidden = v;
    vis.t = v ? 0 : 1;
    if (!v) {
      near.v = near.t = 0; hot.v = hot.t = 0; press.v = press.t = 0; lean.v = lean.t = 0; y.t = rest;
      if (timerState.pinned) vis.vel = 2.6; // soft jello bloom when returning to the edge
    }
    kick();
  });
  g.on('handle:press', () => {
    press.vel = 48;
    kick();
  });
  g.on('handle:timer', (p) => {
    const prevPinned = timerState.pinned;
    const prevRunning = timerState.running;
    timerState = {
      active: !!(p && p.active),
      running: !!(p && p.running),
      progress: (p && Number(p.progress)) || 0,
      mode: (p && p.mode) || 'pomodoro',
      phase: (p && p.phase) || 'focus',
      status: (p && p.status) || 'stopped',
      remaining: p && Number.isFinite(Number(p.remaining)) ? Number(p.remaining) : 1500000,
      elapsed: p && Number.isFinite(Number(p.elapsed)) ? Number(p.elapsed) : 0,
      duration: p && Number.isFinite(Number(p.duration)) ? Number(p.duration) : 1500000,
      accent: (p && p.accent) || '#F2F2F4',
      finishedColor: (p && p.finishedColor) || '#34C759',
      pinned: !!(p && p.pinned),
      dark: p && typeof p.dark === 'boolean' ? p.dark : true,
    };
    pinMix.t = timerState.pinned ? 1 : 0;
    if (timerState.pinned !== prevPinned || (timerState.pinned && timerState.running !== prevRunning)) kick();
    const doneAt = Number(p && p.doneAt) || 0;
    if (!timerSeen) { timerSeen = true; lastDoneAt = doneAt; }
    else if (doneAt > lastDoneAt) { lastDoneAt = doneAt; celebrate(timerState.finishedColor); }
    render();
  });
  window.addEventListener('mouseup', (e) => {
    if (!click || hidden || e.button !== 0) return;
    g.send('handle:click');
  });
} else {
  // Dev preview in plain browser: ?preview=running|paused|finished|idle
  const qs = new URLSearchParams(window.location.search);
  const mode = qs.get('preview');
  if (mode) {
    document.body.style.background = '#101218';
    timerState = {
      ...timerState,
      pinned: true,
      active: mode !== 'idle',
      running: mode === 'running',
      status: mode === 'finished' ? 'finished' : mode === 'running' ? 'running' : 'stopped',
      progress: mode === 'finished' ? 1 : mode === 'idle' ? 0 : 0.62,
      remaining: mode === 'finished' ? 0 : 14 * 60000 + 32000,
      accent: '#3B8CFF',
    };
    pinMix.v = pinMix.t = 1;
    rest = window.innerHeight / 2;
    y.v = y.t = rest;
    // Interactive mouse preview so you can feel the hover/glide/press jello right in the browser!
    window.addEventListener('pointermove', (e) => {
      const dist = window.innerWidth - e.clientX;
      const dy = e.clientY - rest;
      const reach = Math.hypot(Math.max(0, dist - 66), Math.max(0, Math.abs(dy) - 44));
      near.t = clamp(1 - reach / 150, 0, 1);
      const onB = dist < 94 && Math.abs(dy) < 62;
      if (onB && hot.t < 0.5) hot.vel += 3.2;
      hot.t = onB ? 1 : 0;
      if (near.t > 0.02) {
        y.t = rest + clamp(dy * 0.28, -28, 28);
        lean.t = clamp(dy * 0.22, -16, 16);
      } else { y.t = rest; lean.t = 0; }
      kick();
    });
    window.addEventListener('pointerdown', () => { press.vel = 48; kick(); });
    kick();
  }
}
