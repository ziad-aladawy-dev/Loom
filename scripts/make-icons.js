// Renders Loom's icons with canvas and writes PNG + multi-size ICO.  Run: electron scripts/make-icons.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'assets');
const PUBLIC_ICON = path.join(ROOT, 'src', 'public', 'icon.png');

const draw = `
function squircle(ctx, x, y, w, h, r) {
  const k = 0.62;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.bezierCurveTo(x + w - r * (1 - k), y, x + w, y + r * (1 - k), x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.bezierCurveTo(x + w, y + h - r * (1 - k), x + w - r * (1 - k), y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.bezierCurveTo(x + r * (1 - k), y + h, x, y + h - r * (1 - k), x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.bezierCurveTo(x, y + r * (1 - k), x + r * (1 - k), y, x + r, y);
  ctx.closePath();
}

function capsule(ctx, x, y, w, h) {
  const r = Math.min(w, h) / 2;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.closePath();
}

function appIcon(S) {
  const c = document.createElement('canvas'); c.width = c.height = S;
  const ctx = c.getContext('2d');
  const m = S * 0.04;
  const s = S - m * 2;
  const rad = s * 0.285;

  // Deep obsidian-indigo glass squircle body
  squircle(ctx, m, m, s, s, rad);
  const bg = ctx.createLinearGradient(m, m, m + s, m + s);
  bg.addColorStop(0, '#1C223A');
  bg.addColorStop(0.52, '#111423');
  bg.addColorStop(1, '#0B0D17');
  ctx.fillStyle = bg;
  ctx.fill();

  ctx.save();
  ctx.clip();

  // Soft luminous ambient glows behind the weave
  const glow1 = ctx.createRadialGradient(S * 0.24, S * 0.18, 0, S * 0.24, S * 0.18, S * 0.72);
  glow1.addColorStop(0, 'rgba(98, 152, 255, 0.36)');
  glow1.addColorStop(0.55, 'rgba(82, 114, 255, 0.11)');
  glow1.addColorStop(1, 'rgba(82, 114, 255, 0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, S, S);

  const glow2 = ctx.createRadialGradient(S * 0.82, S * 0.84, 0, S * 0.82, S * 0.84, S * 0.65);
  glow2.addColorStop(0, 'rgba(139, 108, 255, 0.30)');
  glow2.addColorStop(0.6, 'rgba(99, 102, 241, 0.08)');
  glow2.addColorStop(1, 'rgba(99, 102, 241, 0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, S, S);

  // Subtle top glass specular sheen
  const sheen = ctx.createLinearGradient(0, m, 0, m + s * 0.42);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.10)');
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, S, S * 0.46);

  // Minimal 2x2 alternating woven Loom emblem
  const small = S <= 32;
  const thick = S * (small ? 0.132 : 0.118);
  const span = S * (small ? 0.62 : 0.58);
  const half = span / 2;
  const off = S * (small ? 0.138 : 0.13);
  const cx = S / 2;
  const cy = S / 2;

  const vGrad = ctx.createLinearGradient(cx - half, cy - half, cx + half, cy + half);
  vGrad.addColorStop(0, '#FFFFFF');
  vGrad.addColorStop(0.58, '#EEF3FF');
  vGrad.addColorStop(1, '#D3DFFF');

  const hGrad = ctx.createLinearGradient(cx - half, cy - half, cx + half, cy + half);
  hGrad.addColorStop(0, '#78D8FF');
  hGrad.addColorStop(0.5, '#5996FF');
  hGrad.addColorStop(1, '#8A7AFF');

  const fillV = (x) => { capsule(ctx, x - thick / 2, cy - half, thick, span); ctx.fillStyle = vGrad; ctx.fill(); };
  const fillH = (y) => { capsule(ctx, cx - half, y - thick / 2, span, thick); ctx.fillStyle = hGrad; ctx.fill(); };

  // 1. Paint all 4 threads cleanly with soft elevation shadow onto the dark glass backdrop
  ctx.save();
  ctx.shadowColor = 'rgba(4, 6, 16, 0.55)';
  ctx.shadowBlur = S * 0.055;
  ctx.shadowOffsetY = S * 0.02;
  fillV(cx - off);
  fillV(cx + off);
  ctx.restore();

  ctx.save();
  ctx.shadowColor = 'rgba(4, 6, 16, 0.52)';
  ctx.shadowBlur = S * 0.05;
  ctx.shadowOffsetY = S * 0.018;
  fillH(cy - off);
  fillH(cy + off);
  ctx.restore();

  // 2. Smooth directional crossing shadows ONLY on the under-thread (using smooth linear gradients, zero clip seams!)
  const fade = thick * 0.52;

  function castOnV(vx, hy) {
    ctx.save();
    capsule(ctx, vx - thick / 2, cy - half, thick, span);
    ctx.clip();
    // Shadow above horizontal bar
    const gTop = ctx.createLinearGradient(0, hy - thick / 2 - fade, 0, hy - thick / 2);
    gTop.addColorStop(0, 'rgba(8, 12, 32, 0)');
    gTop.addColorStop(1, 'rgba(8, 12, 32, 0.34)');
    ctx.fillStyle = gTop;
    ctx.fillRect(vx - thick / 2 - 1, hy - thick / 2 - fade, thick + 2, fade + 1);
    // Shadow below horizontal bar
    const gBot = ctx.createLinearGradient(0, hy + thick / 2, 0, hy + thick / 2 + fade);
    gBot.addColorStop(0, 'rgba(8, 12, 32, 0.38)');
    gBot.addColorStop(1, 'rgba(8, 12, 32, 0)');
    ctx.fillStyle = gBot;
    ctx.fillRect(vx - thick / 2 - 1, hy + thick / 2 - 1, thick + 2, fade + 1);
    ctx.restore();
  }

  function castOnH(vx, hy) {
    ctx.save();
    capsule(ctx, cx - half, hy - thick / 2, span, thick);
    ctx.clip();
    // Shadow left of vertical bar
    const gLeft = ctx.createLinearGradient(vx - thick / 2 - fade, 0, vx - thick / 2, 0);
    gLeft.addColorStop(0, 'rgba(8, 12, 32, 0)');
    gLeft.addColorStop(1, 'rgba(8, 12, 32, 0.34)');
    ctx.fillStyle = gLeft;
    ctx.fillRect(vx - thick / 2 - fade, hy - thick / 2 - 1, fade + 1, thick + 2);
    // Shadow right of vertical bar
    const gRight = ctx.createLinearGradient(vx + thick / 2, 0, vx + thick / 2 + fade, 0);
    gRight.addColorStop(0, 'rgba(8, 12, 32, 0.36)');
    gRight.addColorStop(1, 'rgba(8, 12, 32, 0)');
    ctx.fillStyle = gRight;
    ctx.fillRect(vx + thick / 2 - 1, hy - thick / 2 - 1, fade + 1, thick + 2);
    ctx.restore();
  }

  // Top-Left & Bottom-Right: Horizontal is OVER Vertical
  castOnV(cx - off, cy - off);
  castOnV(cx + off, cy + off);

  // Top-Right & Bottom-Left: Vertical is OVER Horizontal
  // Cast shadows onto Horizontal first, then cleanly overpaint the vertical bar crossing region
  castOnH(cx + off, cy - off);
  castOnH(cx - off, cy + off);

  function paintVOverH(vx, hy) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(vx - thick / 2 - 1, hy - thick / 2 - 1, thick + 2, thick + 2);
    ctx.clip();
    fillV(vx);
    ctx.restore();
  }
  paintVOverH(cx + off, cy - off);
  paintVOverH(cx - off, cy + off);

  ctx.restore();

  // Delicate outer glass rim
  squircle(ctx, m + 0.5, m + 0.5, s - 1, s - 1, rad);
  const rim = ctx.createLinearGradient(m, m, m + s, m + s);
  rim.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
  rim.addColorStop(0.5, 'rgba(255, 255, 255, 0.09)');
  rim.addColorStop(1, 'rgba(138, 124, 255, 0.24)');
  ctx.strokeStyle = rim;
  ctx.lineWidth = Math.max(1, S / 100);
  ctx.stroke();

  return c.toDataURL('image/png');
}

function trayIcon(S, color) {
  const c = document.createElement('canvas'); c.width = c.height = S;
  const ctx = c.getContext('2d');
  const u = S / 16;

  // Symmetric 2x2 rounded Loom weave matching the app icon silhouette cleanly at 16px & 32px
  const t = 2.2 * u;
  const span = 13.2 * u;
  const half = span / 2;
  const off = 2.9 * u;
  const cx = S / 2;
  const cy = S / 2;

  ctx.fillStyle = color;
  capsule(ctx, cx - off - t / 2, cy - half, t, span); ctx.fill();
  capsule(ctx, cx + off - t / 2, cy - half, t, span); ctx.fill();
  capsule(ctx, cx - half, cy - off - t / 2, span, t); ctx.fill();
  capsule(ctx, cx - half, cy + off - t / 2, span, t); ctx.fill();

  return c.toDataURL('image/png');
}
`;

function ico(pngs) {
  const n = pngs.length;
  const header = Buffer.alloc(6 + 16 * n);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(n, 4);
  let off = header.length;
  pngs.forEach(({ size, buf }, i) => {
    const e = 6 + i * 16;
    header.writeUInt8(size >= 256 ? 0 : size, e);
    header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt16LE(1, e + 4); header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(buf.length, e + 8); header.writeUInt32LE(off, e + 12);
    off += buf.length;
  });
  return Buffer.concat([header, ...pngs.map((p) => p.buf)]);
}

app.whenReady().then(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const w = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await w.loadURL('data:text/html,<html><body></body></html>');
  await w.webContents.executeJavaScript(draw + ';0');
  const png = async (expr) => Buffer.from((await w.webContents.executeJavaScript(expr)).split(',')[1], 'base64');
  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
  const icons = [];
  for (const s of sizes) icons.push({ size: s, buf: await png(`appIcon(${s})`) });
  const icon512 = await png('appIcon(512)');
  fs.writeFileSync(path.join(OUT, 'icon.png'), icon512);
  fs.writeFileSync(PUBLIC_ICON, icon512);
  fs.writeFileSync(path.join(OUT, 'icon.ico'), ico(icons));
  fs.writeFileSync(path.join(OUT, 'tray-light.png'), await png(`trayIcon(16, '#ffffff')`));
  fs.writeFileSync(path.join(OUT, 'tray-light@2x.png'), await png(`trayIcon(32, '#ffffff')`));
  fs.writeFileSync(path.join(OUT, 'tray-dark.png'), await png(`trayIcon(16, '#1c1c1e')`));
  fs.writeFileSync(path.join(OUT, 'tray-dark@2x.png'), await png(`trayIcon(32, '#1c1c1e')`));
  console.log('icons written to', OUT, 'and', PUBLIC_ICON);
  app.quit();
});
