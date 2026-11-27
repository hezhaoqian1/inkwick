import Phaser from 'phaser';
import { PALETTE_HEX } from '../sim/contracts';
import { SeededRng } from '../sim/core';

export const TEXTURE_KEYS = {
  RICE_PAPER: 'rice-paper',
  ARENA_VIGNETTE: 'arena-vignette',
  INK_SPIRIT: 'ink-spirit',
  PLAYER_LANTERN: 'player-lantern',
  LANTERN_GLOW: 'lantern-glow',
  INK_DROP: 'ink-drop',
  INK_SPLAT: 'ink-splat',
} as const;

export type InkTextureKey = (typeof TEXTURE_KEYS)[keyof typeof TEXTURE_KEYS];

function createCanvas(
  scene: Phaser.Scene,
  key: string,
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
): void {
  if (scene.textures.exists(key)) return;
  const tex = scene.textures.createCanvas(key, width, height);
  if (!tex) return;
  const ctx = tex.getContext();
  ctx.clearRect(0, 0, width, height);
  draw(ctx, width, height);
  tex.refresh();
}

/**
 * Repeat draw callback across wrapped tile offsets so 256x256 texture tiles seamlessly.
 */
function drawWrapped(
  size: number,
  x: number,
  y: number,
  margin: number,
  fn: (wx: number, wy: number) => void,
): void {
  const oxs = [0];
  const oys = [0];
  if (x - margin < 0) oxs.push(size);
  if (x + margin > size) oxs.push(-size);
  if (y - margin < 0) oys.push(size);
  if (y + margin > size) oys.push(-size);

  for (let i = 0; i < oxs.length; i++) {
    for (let j = 0; j < oys.length; j++) {
      fn(x + oxs[i], y + oys[j]);
    }
  }
}

/**
 * Procedurally generate all M0 Chinese ink-wash textures aligned to docs/ART_UI_DIRECTION.md.
 * Zero external image assets. Idempotent across scene restarts.
 */
export function generateInkTextures(scene: Phaser.Scene): void {
  const rng = new SeededRng('inkwick-textures-v2');

  // 1. Tileable 256x256 Xuan / Rice Paper texture (#E9E1CF base)
  createCanvas(scene, TEXTURE_KEYS.RICE_PAPER, 256, 256, (ctx, w, h) => {
    ctx.fillStyle = PALETTE_HEX.ricePaper;
    ctx.fillRect(0, 0, w, h);

    // Subtle tileable tea-wash & warm paper clouding
    for (let i = 0; i < 24; i++) {
      const cx = rng.nextFloat(0, w);
      const cy = rng.nextFloat(0, h);
      const r = rng.nextFloat(30, 74);
      const warm = rng.chance(0.7);
      const alpha = rng.nextFloat(0.018, 0.045);
      const color = warm
        ? `rgba(186, 165, 132, ${alpha})`
        : `rgba(82, 74, 64, ${alpha * 0.65})`;

      drawWrapped(w, cx, cy, r, (wx, wy) => {
        const grad = ctx.createRadialGradient(wx, wy, 2, wx, wy, r);
        grad.addColorStop(0, color);
        grad.addColorStop(1, 'rgba(233, 225, 207, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(wx, wy, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Organic Xuan paper mulberry fibers (short wispy curved strokes)
    for (let i = 0; i < 185; i++) {
      const x = rng.nextFloat(0, w);
      const y = rng.nextFloat(0, h);
      const angle = rng.nextFloat(0, Math.PI * 2);
      const len = rng.nextFloat(6, 20);
      const bend = rng.nextFloat(-5, 5);
      const light = rng.chance(0.48);
      ctx.strokeStyle = light
        ? `rgba(250, 244, 232, ${rng.nextFloat(0.22, 0.4)})`
        : `rgba(174, 156, 128, ${rng.nextFloat(0.12, 0.24)})`;
      ctx.lineWidth = rng.nextFloat(0.5, 1.1);

      drawWrapped(w, x, y, len + 4, (wx, wy) => {
        const ex = wx + Math.cos(angle) * len;
        const ey = wy + Math.sin(angle) * len;
        const mx = (wx + ex) * 0.5 - Math.sin(angle) * bend;
        const my = (wy + ey) * 0.5 + Math.cos(angle) * bend;
        ctx.beginPath();
        ctx.moveTo(wx, wy);
        ctx.quadraticCurveTo(mx, my, ex, ey);
        ctx.stroke();
      });
    }

    // Fine mineral paper grain speckles
    for (let i = 0; i < 420; i++) {
      const gx = rng.nextFloat(0, w);
      const gy = rng.nextFloat(0, h);
      const dark = rng.chance(0.55);
      ctx.fillStyle = dark
        ? `rgba(88, 76, 62, ${rng.nextFloat(0.025, 0.068)})`
        : `rgba(255, 251, 242, ${rng.nextFloat(0.05, 0.11)})`;
      const sz = rng.nextFloat(0.7, 1.4);
      ctx.fillRect(gx, gy, sz, sz);
    }
  });

  // 2. Arena Radial Vignette: bright lantern-lit center fading into Night Ink (#15120E) edges
  createCanvas(scene, TEXTURE_KEYS.ARENA_VIGNETTE, 512, 512, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const outerR = w * 0.54;
    const grad = ctx.createRadialGradient(cx, cy, w * 0.18, cx, cy, outerR);
    grad.addColorStop(0.0, 'rgba(21, 18, 14, 0.0)');
    grad.addColorStop(0.52, 'rgba(21, 18, 14, 0.04)');
    grad.addColorStop(0.74, 'rgba(21, 18, 14, 0.30)');
    grad.addColorStop(0.89, 'rgba(21, 18, 14, 0.68)');
    grad.addColorStop(1.0, 'rgba(21, 18, 14, 0.90)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  });

  // 3. Ink Spirit (墨灵) — Ink Black (#1A1714) round blot with unmistakable wispy tapered tail
  //    Head sits around (44, 28) facing +X; tail streams back toward -X so velocity rotation aligns naturally.
  createCanvas(scene, TEXTURE_KEYS.INK_SPIRIT, 72, 56, (ctx, _w, h) => {
    const hx = 44;
    const hy = h * 0.5;

    // Soft ink soak halo behind body
    const bleed = ctx.createRadialGradient(hx - 2, hy, 8, hx - 2, hy, 24);
    bleed.addColorStop(0, 'rgba(26, 23, 20, 0.38)');
    bleed.addColorStop(0.65, 'rgba(26, 23, 20, 0.14)');
    bleed.addColorStop(1, 'rgba(26, 23, 20, 0)');
    ctx.fillStyle = bleed;
    ctx.beginPath();
    ctx.arc(hx - 2, hy, 24, 0, Math.PI * 2);
    ctx.fill();

    // Organic tapered wispy tail sweeping back to -X
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    ctx.moveTo(hx - 4, hy - 13.5);
    ctx.bezierCurveTo(hx - 16, hy - 13, hx - 24, hy - 4, 6, hy - 1.5);
    ctx.quadraticCurveTo(3.5, hy, 6.5, hy + 2.2);
    ctx.bezierCurveTo(hx - 22, hy + 6.5, hx - 16, hy + 13.5, hx - 4, hy + 13.5);
    ctx.closePath();
    ctx.fill();

    // Secondary dry-brush upper/lower wispy tail filaments
    ctx.strokeStyle = 'rgba(26, 23, 20, 0.65)';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(hx - 14, hy - 6.5);
    ctx.quadraticCurveTo(hx - 25, hy - 9, 13, hy - 5.5);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(hx - 14, hy + 7);
    ctx.quadraticCurveTo(hx - 24, hy + 10, 15, hy + 7.5);
    ctx.stroke();

    // Plump ink-black round head silhouette (readable at 24px!)
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    const steps = 32;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const r = 15.5 + Math.cos(a * 3 + 0.4) * 1.1 + Math.sin(a * 5) * 0.7;
      const px = hx + Math.cos(a) * r;
      const py = hy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();

    // Trailing ink flecks near tail tip
    const flecks = [
      { x: 10, y: hy - 8, r: 1.7 },
      { x: 17, y: hy + 11, r: 1.5 },
      { x: 4.5, y: hy + 3.8, r: 1.2 },
    ];
    ctx.fillStyle = 'rgba(26, 23, 20, 0.85)';
    for (const f of flecks) {
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp Xuan-paper glowing eyes facing forward (+X)
    const eyes = [
      { x: hx + 6.5, y: hy - 4.8 },
      { x: hx + 6.5, y: hy + 4.8 },
    ];
    for (const eye of eyes) {
      ctx.fillStyle = 'rgba(233, 225, 207, 0.38)';
      ctx.beginPath();
      ctx.arc(eye.x, eye.y, 4.0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = PALETTE_HEX.ricePaper;
      ctx.beginPath();
      ctx.ellipse(eye.x, eye.y, 2.3, 1.6, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  });

  // 4. Player (提灯行者) — Crisp white paper lantern silhouette (#F8F4EA) + fine ink ribs + warm candle core
  //    Centered at (32, 32) so origin (0.5, 0.5) pivots cleanly for walking sway.
  createCanvas(scene, TEXTURE_KEYS.PLAYER_LANTERN, 64, 64, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.49;

    // Subtle warm outer glow hugging the paper silhouette
    const halo = ctx.createRadialGradient(cx, cy, 8, cx, cy, 29);
    halo.addColorStop(0, 'rgba(242, 179, 91, 0.42)');
    halo.addColorStop(0.65, 'rgba(242, 179, 91, 0.14)');
    halo.addColorStop(1, 'rgba(242, 179, 91, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, 29, 0, Math.PI * 2);
    ctx.fill();

    // Hanging cord & ring at top
    ctx.strokeStyle = PALETTE_HEX.inkBlack;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy - 22.5, 2.8, 0, Math.PI * 2);
    ctx.stroke();

    // Warm golden silk tassel at bottom
    ctx.strokeStyle = PALETTE_HEX.lanternWarm;
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, cy + 19.5);
    ctx.lineTo(cx, cy + 26.5);
    ctx.stroke();
    ctx.strokeStyle = PALETTE_HEX.inkBlack;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - 1.8, cy + 21.5);
    ctx.lineTo(cx - 2.3, cy + 26);
    ctx.moveTo(cx + 1.8, cy + 21.5);
    ctx.lineTo(cx + 2.3, cy + 26);
    ctx.stroke();

    // White oval paper lantern body (#F8F4EA with warm candlelit core)
    const rx = 14.5;
    const ry = 17.5;
    const bodyGrad = ctx.createRadialGradient(cx, cy - 1, 2, cx, cy, ry + 2);
    bodyGrad.addColorStop(0.0, '#FFFDF7');
    bodyGrad.addColorStop(0.45, '#FBF6EC');
    bodyGrad.addColorStop(0.82, '#F4ECE0');
    bodyGrad.addColorStop(1.0, '#E5DAC5');

    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();

    // Subtle warm candlelight core inside translucent paper
    const core = ctx.createRadialGradient(cx, cy + 1, 1, cx, cy + 1, 11.5);
    core.addColorStop(0, 'rgba(242, 179, 91, 0.58)');
    core.addColorStop(0.65, 'rgba(242, 179, 91, 0.16)');
    core.addColorStop(1, 'rgba(242, 179, 91, 0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx - 1, ry - 1, 0, 0, Math.PI * 2);
    ctx.fill();

    // Fine vertical bamboo lantern ribs inside the oval
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.clip();

    ctx.strokeStyle = 'rgba(26, 23, 20, 0.42)';
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * 0.46, ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(26, 23, 20, 0.22)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(cx, cy - ry);
    ctx.lineTo(cx, cy + ry);
    ctx.stroke();
    ctx.restore();

    // Bold Ink Black (#1A1714) silhouette outline for unmistakable contrast at 24px
    ctx.strokeStyle = PALETTE_HEX.inkBlack;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Top & bottom dark wooden lantern caps
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.fillRect(cx - 7.5, cy - ry - 2.5, 15, 4.4);
    ctx.fillRect(cx - 6.5, cy + ry - 1.6, 13, 4.0);
  });

  // 5. Lantern Glow — Pure warm #F2B35B additive halo (zero vermilion)
  createCanvas(scene, TEXTURE_KEYS.LANTERN_GLOW, 192, 192, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const r = w * 0.5;
    const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
    grad.addColorStop(0.0, 'rgba(255, 242, 206, 0.62)');
    grad.addColorStop(0.30, 'rgba(242, 179, 91, 0.34)');
    grad.addColorStop(0.68, 'rgba(242, 179, 91, 0.09)');
    grad.addColorStop(1.0, 'rgba(242, 179, 91, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  });

  // 6. Ink Drop (墨滴) — small bright-edged black droplet with white crescent highlight
  createCanvas(scene, TEXTURE_KEYS.INK_DROP, 24, 24, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.54;

    const halo = ctx.createRadialGradient(cx, cy, 3, cx, cy, 11);
    halo.addColorStop(0, 'rgba(248, 244, 234, 0.85)');
    halo.addColorStop(0.65, 'rgba(233, 225, 207, 0.28)');
    halo.addColorStop(1, 'rgba(233, 225, 207, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, 11, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(cx, cy - 8.5);
    ctx.bezierCurveTo(cx + 6.5, cy - 1.5, cx + 6.8, cy + 6.5, cx, cy + 7.2);
    ctx.bezierCurveTo(cx - 6.8, cy + 6.5, cx - 6.5, cy - 1.5, cx, cy - 8.5);
    ctx.closePath();

    const grad = ctx.createRadialGradient(cx - 2, cy, 1, cx, cy + 1, 8);
    grad.addColorStop(0, '#332E2A');
    grad.addColorStop(0.45, PALETTE_HEX.inkBlack);
    grad.addColorStop(1, '#0C0A09');
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 252, 244, 0.94)';
    ctx.lineWidth = 1.65;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx - 0.5, cy + 1.2, 3.6, Math.PI * 1.05, Math.PI * 1.52);
    ctx.stroke();

    ctx.fillStyle = '#FFFDF7';
    ctx.beginPath();
    ctx.arc(cx + 1.8, cy + 3.6, 0.95, 0, Math.PI * 2);
    ctx.fill();
  });

  // 7. Ink Splat — organic white-with-alpha ink blotch for tintable splatters & soaking death stains
  createCanvas(scene, TEXTURE_KEYS.INK_SPLAT, 32, 32, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;

    // Soft outer ink bleed ring
    const soft = ctx.createRadialGradient(cx, cy, 4, cx, cy, 13.5);
    soft.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
    soft.addColorStop(0.62, 'rgba(255, 255, 255, 0.58)');
    soft.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = soft;
    ctx.beginPath();
    ctx.arc(cx, cy, 13.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    const steps = 20;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const r = 6.8 + Math.sin(a * 3 + 0.5) * 1.9 + Math.cos(a * 5) * 1.1;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();

    const flecks = [
      { x: cx + 10.5, y: cy - 6, r: 2.0 },
      { x: cx - 10, y: cy + 5.5, r: 1.8 },
      { x: cx + 6, y: cy + 10.5, r: 1.5 },
      { x: cx - 7, y: cy - 9.5, r: 1.6 },
      { x: cx + 12, y: cy + 3, r: 1.1 },
    ];
    for (const f of flecks) {
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}
