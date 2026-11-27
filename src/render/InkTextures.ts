import Phaser from 'phaser';
import { PALETTE_HEX } from '../sim/contracts';
import { SeededRng } from '../sim/core';

export const TEXTURE_KEYS = {
  RICE_PAPER: 'rice-paper',
  ARENA_VIGNETTE: 'arena-vignette',
  VIEWPORT_VIGNETTE: 'viewport-vignette',
  INK_SPIRIT: 'ink-spirit',
  PLAYER_LANTERN: 'player-lantern',
  LANTERN_GLOW: 'lantern-glow',
  INK_DROP: 'ink-drop',
  INK_SPLAT: 'ink-splat',
  INK_STAIN: 'ink-stain',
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
 * Repeat draw callback across wrapped tile offsets so tileable textures have zero seams.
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
 * Procedurally generate all Chinese ink-wash textures aligned to docs/ART_UI_DIRECTION.md.
 * Zero external image assets. Idempotent across scene restarts.
 */
export function generateInkTextures(scene: Phaser.Scene): void {
  const rng = new SeededRng('inkwick-textures-v3');

  // 1. Tileable 512x512 handmade Xuan / Rice Paper texture (#E9E1CF base, gentle seamless grain)
  createCanvas(scene, TEXTURE_KEYS.RICE_PAPER, 512, 512, (ctx, w, h) => {
    ctx.fillStyle = PALETTE_HEX.ricePaper;
    ctx.fillRect(0, 0, w, h);

    // Broad low-frequency warm paper clouding (eliminates noticeable repeat)
    for (let i = 0; i < 42; i++) {
      const cx = rng.nextFloat(0, w);
      const cy = rng.nextFloat(0, h);
      const r = rng.nextFloat(68, 156);
      const warm = rng.chance(0.72);
      const alpha = rng.nextFloat(0.012, 0.028);
      const color = warm
        ? `rgba(186, 165, 134, ${alpha})`
        : `rgba(104, 94, 80, ${alpha * 0.6})`;

      drawWrapped(w, cx, cy, r, (wx, wy) => {
        const grad = ctx.createRadialGradient(wx, wy, 4, wx, wy, r);
        grad.addColorStop(0, color);
        grad.addColorStop(1, 'rgba(233, 225, 207, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(wx, wy, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Gentle organic Xuan mulberry paper fibers (low contrast, handmade feel)
    for (let i = 0; i < 420; i++) {
      const x = rng.nextFloat(0, w);
      const y = rng.nextFloat(0, h);
      const angle = rng.nextFloat(0, Math.PI * 2);
      const len = rng.nextFloat(8, 28);
      const bend = rng.nextFloat(-6, 6);
      const light = rng.chance(0.5);
      ctx.strokeStyle = light
        ? `rgba(250, 245, 234, ${rng.nextFloat(0.11, 0.21)})`
        : `rgba(170, 152, 126, ${rng.nextFloat(0.07, 0.145)})`;
      ctx.lineWidth = rng.nextFloat(0.45, 0.95);

      drawWrapped(w, x, y, len + 5, (wx, wy) => {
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

    // Subtle fine paper tooth speckles
    for (let i = 0; i < 900; i++) {
      const gx = rng.nextFloat(0, w);
      const gy = rng.nextFloat(0, h);
      const dark = rng.chance(0.55);
      ctx.fillStyle = dark
        ? `rgba(92, 80, 66, ${rng.nextFloat(0.015, 0.042)})`
        : `rgba(255, 251, 242, ${rng.nextFloat(0.03, 0.075)})`;
      const sz = rng.nextFloat(0.7, 1.35);
      ctx.fillRect(gx, gy, sz, sz);
    }
  });

  // 2. Arena Radial Vignette: bright center fading softly into <=0.44 alpha at playable corners
  //    (Deep 0.86+ Night Ink is drawn strictly outside wallInset so corner enemies stay sharp!)
  createCanvas(scene, TEXTURE_KEYS.ARENA_VIGNETTE, 512, 512, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;
    // Use corner distance (~0.707 * w) so even the 4 playable corners stay capped around ~0.44 alpha
    const outerR = w * 0.72;
    const grad = ctx.createRadialGradient(cx, cy, w * 0.2, cx, cy, outerR);
    grad.addColorStop(0.0, 'rgba(21, 18, 14, 0.0)');
    grad.addColorStop(0.5, 'rgba(21, 18, 14, 0.04)');
    grad.addColorStop(0.74, 'rgba(21, 18, 14, 0.18)');
    grad.addColorStop(0.9, 'rgba(21, 18, 14, 0.34)');
    grad.addColorStop(1.0, 'rgba(21, 18, 14, 0.44)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  });

  // 3. Smooth Viewport Edge Vignette (single continuous gradient — ZERO stepped stripes!)
  createCanvas(scene, TEXTURE_KEYS.VIEWPORT_VIGNETTE, 256, 256, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const radial = ctx.createRadialGradient(cx, cy, w * 0.32, cx, cy, w * 0.72);
    radial.addColorStop(0.0, 'rgba(21, 18, 14, 0.0)');
    radial.addColorStop(0.62, 'rgba(21, 18, 14, 0.02)');
    radial.addColorStop(0.84, 'rgba(21, 18, 14, 0.14)');
    radial.addColorStop(1.0, 'rgba(21, 18, 14, 0.28)');
    ctx.fillStyle = radial;
    ctx.fillRect(0, 0, w, h);
  });

  // 4. Ink Spirit (墨灵) — Ink Black (#1A1714) round blot with unmistakable wispy tapered tail
  createCanvas(scene, TEXTURE_KEYS.INK_SPIRIT, 72, 56, (ctx, _w, h) => {
    const hx = 44;
    const hy = h * 0.5;

    const bleed = ctx.createRadialGradient(hx - 2, hy, 8, hx - 2, hy, 24);
    bleed.addColorStop(0, 'rgba(26, 23, 20, 0.36)');
    bleed.addColorStop(0.65, 'rgba(26, 23, 20, 0.13)');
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
      ctx.fillStyle = 'rgba(233, 225, 207, 0.42)';
      ctx.beginPath();
      ctx.arc(eye.x, eye.y, 4.0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = PALETTE_HEX.ricePaper;
      ctx.beginPath();
      ctx.ellipse(eye.x, eye.y, 2.3, 1.6, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  });

  // 5. Player (提灯行者) — Crisp white paper lantern silhouette (#F8F4EA) + fine ink ribs + warm candle core
  createCanvas(scene, TEXTURE_KEYS.PLAYER_LANTERN, 64, 64, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.49;

    const halo = ctx.createRadialGradient(cx, cy, 8, cx, cy, 29);
    halo.addColorStop(0, 'rgba(242, 179, 91, 0.44)');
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

    const core = ctx.createRadialGradient(cx, cy + 1, 1, cx, cy + 1, 11.5);
    core.addColorStop(0, 'rgba(242, 179, 91, 0.58)');
    core.addColorStop(0.65, 'rgba(242, 179, 91, 0.16)');
    core.addColorStop(1, 'rgba(242, 179, 91, 0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx - 1, ry - 1, 0, 0, Math.PI * 2);
    ctx.fill();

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

    ctx.strokeStyle = PALETTE_HEX.inkBlack;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.fillRect(cx - 7.5, cy - ry - 2.5, 15, 4.4);
    ctx.fillRect(cx - 6.5, cy + ry - 1.6, 13, 4.0);
  });

  // 6. Lantern Glow — Pure warm #F2B35B additive halo (zero vermilion)
  createCanvas(scene, TEXTURE_KEYS.LANTERN_GLOW, 192, 192, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const r = w * 0.5;
    const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
    grad.addColorStop(0.0, 'rgba(255, 242, 206, 0.62)');
    grad.addColorStop(0.3, 'rgba(242, 179, 91, 0.34)');
    grad.addColorStop(0.68, 'rgba(242, 179, 91, 0.09)');
    grad.addColorStop(1.0, 'rgba(242, 179, 91, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  });

  // 7. Ink Drop (墨滴) — Glossy jet-black teardrop with bold white highlight & luminous #F2B35B rim
  createCanvas(scene, TEXTURE_KEYS.INK_DROP, 28, 28, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.54;

    // Subtle luminous warm #F2B35B outer halo rim so collectible drops pop instantly from stains
    const rimGlow = ctx.createRadialGradient(cx, cy + 0.5, 4, cx, cy + 0.5, 13.2);
    rimGlow.addColorStop(0.0, 'rgba(242, 179, 91, 0.58)');
    rimGlow.addColorStop(0.58, 'rgba(242, 179, 91, 0.42)');
    rimGlow.addColorStop(0.84, 'rgba(242, 179, 91, 0.14)');
    rimGlow.addColorStop(1.0, 'rgba(242, 179, 91, 0.0)');
    ctx.fillStyle = rimGlow;
    ctx.beginPath();
    ctx.arc(cx, cy + 0.5, 13.2, 0, Math.PI * 2);
    ctx.fill();

    // Crisp glossy jet-black teardrop silhouette (#0F0D0B)
    ctx.beginPath();
    ctx.moveTo(cx, cy - 9.8);
    ctx.bezierCurveTo(cx + 7.4, cy - 1.8, cx + 7.6, cy + 7.4, cx, cy + 8.2);
    ctx.bezierCurveTo(cx - 7.6, cy + 7.4, cx - 7.4, cy - 1.8, cx, cy - 9.8);
    ctx.closePath();

    const grad = ctx.createRadialGradient(cx - 2.2, cy - 0.5, 1, cx, cy + 1, 9);
    grad.addColorStop(0, '#2B2622');
    grad.addColorStop(0.4, '#0F0D0B');
    grad.addColorStop(1, '#070605');
    ctx.fillStyle = grad;
    ctx.fill();

    // Crisp luminous golden-ivory micro outline
    ctx.strokeStyle = 'rgba(242, 179, 91, 0.55)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Bold pure-white specular crescent highlight
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2.0;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx - 0.6, cy + 1.3, 4.1, Math.PI * 1.04, Math.PI * 1.54);
    ctx.stroke();

    // Bold pure-white specular highlight dot
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(cx + 2.2, cy + 3.9, 1.35, 0, Math.PI * 2);
    ctx.fill();
  });

  // 8. Ink Splat — crisp organic flying splatter droplet (tintable white base)
  createCanvas(scene, TEXTURE_KEYS.INK_SPLAT, 32, 32, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    const steps = 20;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const r = 6.5 + Math.sin(a * 3 + 0.5) * 1.9 + Math.cos(a * 5) * 1.1;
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
    ];
    for (const f of flecks) {
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
  });

  // 9. Ink Stain (64x64) — Sumi-e asymmetric watercolor-bleed soaking stain
  //    Features uneven organic lobes, translucent interior, slightly darker capillary outer ring,
  //    and asymmetric off-center satellite ink droplets.
  createCanvas(scene, TEXTURE_KEYS.INK_STAIN, 64, 64, (ctx, w, h) => {
    const cx = w * 0.48;
    const cy = h * 0.51;

    const buildAsymLobePath = (scale: number, ox: number, oy: number) => {
      ctx.beginPath();
      const steps = 44;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const r =
          scale *
          (15.5 +
            Math.cos(a - 0.5) * 2.8 +
            Math.sin(a * 2 + 1.1) * 2.4 +
            Math.cos(a * 3 - 0.4) * 1.9 +
            Math.sin(a * 5 + 0.7) * 1.15);
        const px = cx + ox + Math.cos(a) * r;
        const py = cy + oy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    };

    // Soft outer feather bleed into Xuan paper fibers
    const feather = ctx.createRadialGradient(cx, cy, 8, cx, cy, 28);
    feather.addColorStop(0.0, 'rgba(26, 23, 20, 0.36)');
    feather.addColorStop(0.68, 'rgba(26, 23, 20, 0.24)');
    feather.addColorStop(0.88, 'rgba(26, 23, 20, 0.10)');
    feather.addColorStop(1.0, 'rgba(26, 23, 20, 0.0)');
    ctx.fillStyle = feather;
    buildAsymLobePath(1.18, 0.5, -0.5);
    ctx.fill();

    // Main asymmetric watercolor puddle (slightly lighter center, darker capillary pigment rim)
    const puddle = ctx.createRadialGradient(cx - 2, cy - 2, 2, cx, cy, 22);
    puddle.addColorStop(0.0, 'rgba(26, 23, 20, 0.50)');
    puddle.addColorStop(0.62, 'rgba(26, 23, 20, 0.62)');
    puddle.addColorStop(0.86, 'rgba(26, 23, 20, 0.88)');
    puddle.addColorStop(1.0, 'rgba(26, 23, 20, 0.30)');
    ctx.fillStyle = puddle;
    buildAsymLobePath(1.0, 0, 0);
    ctx.fill();

    // Secondary off-center merged ink blotch for organic asymmetry
    ctx.fillStyle = 'rgba(26, 23, 20, 0.44)';
    buildAsymLobePath(0.56, 7.5, -5.5);
    ctx.fill();

    // Subtle darker capillary edge ring (sumi-e water-line)
    ctx.strokeStyle = 'rgba(21, 18, 14, 0.52)';
    ctx.lineWidth = 1.4;
    buildAsymLobePath(0.99, 0, 0);
    ctx.stroke();

    // Asymmetric off-center satellite splatters
    const drops = [
      { x: cx + 21, y: cy - 11, r: 2.8, a: 0.72 },
      { x: cx + 24, y: cy - 4, r: 1.5, a: 0.58 },
      { x: cx - 19, y: cy + 12, r: 2.3, a: 0.66 },
      { x: cx - 23, y: cy + 6, r: 1.2, a: 0.5 },
      { x: cx + 8, y: cy + 20, r: 2.1, a: 0.64 },
      { x: cx - 9, y: cy - 20, r: 1.7, a: 0.56 },
      { x: cx + 16, y: cy + 15, r: 1.3, a: 0.52 },
    ];
    for (const d of drops) {
      ctx.fillStyle = `rgba(26, 23, 20, ${d.a})`;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}
