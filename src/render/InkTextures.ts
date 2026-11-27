import Phaser from 'phaser';
import { PALETTE_HEX, type EnemyId } from '../sim/contracts';
import { SeededRng } from '../sim/core';

export const TEXTURE_KEYS = {
  RICE_PAPER: 'rice-paper',
  ARENA_VIGNETTE: 'arena-vignette',
  VIEWPORT_VIGNETTE: 'viewport-vignette',
  // Legacy alias kept for backward compatibility
  INK_SPIRIT: 'enemy-ink_spirit',
  // 8 unmistakable ink-wash enemy silhouettes
  ENEMY_INK_SPIRIT: 'enemy-ink_spirit',
  ENEMY_PAPER_KITE: 'enemy-paper_kite',
  ENEMY_LANTERN_GHOST: 'enemy-lantern_ghost',
  ENEMY_SHADOW_UMBRELLA: 'enemy-shadow_umbrella',
  ENEMY_CROW_FLOCK: 'enemy-crow_flock',
  ENEMY_INKSTONE_GOLEM: 'enemy-inkstone_golem',
  ENEMY_TALISMAN_DOLL: 'enemy-talisman_doll',
  ENEMY_NIGHT_WATCHMAN: 'enemy-night_watchman',
  // Player & World VFX
  PLAYER_LANTERN: 'player-lantern',
  LANTERN_GLOW: 'lantern-glow',
  INK_DROP: 'ink-drop',
  INK_SPLAT: 'ink-splat',
  INK_STAIN: 'ink-stain',
  // Weapons & Projectiles
  WEAPON_PAPER_UMBRELLA: 'weapon-paper_umbrella',
  PROJ_ENEMY_DANGER: 'proj-enemy-danger',
  PROJ_TALISMAN_DART: 'proj-talisman_dart',
  PROJ_LANTERN_FLAME: 'proj-lantern_flame',
  PROJ_INK_BOLT: 'proj-ink_bolt',
  PROJ_ABACUS_BEAD: 'proj-abacus_bead',
  PROJ_REFLECTED: 'proj-reflected',
  // Night 7 Multi-Part Boss: Paper Judge (纸面判官)
  BOSS_PAPER_JUDGE_BODY: 'boss-paper_judge-body',
  BOSS_PAPER_JUDGE_BRUSH: 'boss-paper_judge-brush',
  BOSS_PAPER_JUDGE_TABLET: 'boss-paper_judge-tablet',
} as const;

export type InkTextureKey = (typeof TEXTURE_KEYS)[keyof typeof TEXTURE_KEYS];

export interface EnemyVisualSpec {
  readonly key: InkTextureKey;
  readonly originX: number;
  readonly originY: number;
  /** Reference simulation radius this texture is authored at (scale = enemy.radius / refRadius) */
  readonly refRadius: number;
  readonly rotateMode: 'move' | 'facing' | 'upright';
}

export const ENEMY_VISUAL_SPECS: Readonly<Record<EnemyId, EnemyVisualSpec>> = {
  ink_spirit: {
    key: TEXTURE_KEYS.ENEMY_INK_SPIRIT,
    originX: 0.61,
    originY: 0.5,
    refRadius: 17,
    rotateMode: 'move',
  },
  paper_kite: {
    key: TEXTURE_KEYS.ENEMY_PAPER_KITE,
    originX: 0.54,
    originY: 0.5,
    refRadius: 17,
    rotateMode: 'move',
  },
  lantern_ghost: {
    key: TEXTURE_KEYS.ENEMY_LANTERN_GHOST,
    originX: 0.5,
    originY: 0.5,
    refRadius: 16,
    rotateMode: 'upright',
  },
  shadow_umbrella: {
    key: TEXTURE_KEYS.ENEMY_SHADOW_UMBRELLA,
    originX: 0.5,
    originY: 0.5,
    refRadius: 20,
    rotateMode: 'facing',
  },
  crow_flock: {
    key: TEXTURE_KEYS.ENEMY_CROW_FLOCK,
    originX: 0.54,
    originY: 0.5,
    refRadius: 13,
    rotateMode: 'move',
  },
  inkstone_golem: {
    key: TEXTURE_KEYS.ENEMY_INKSTONE_GOLEM,
    originX: 0.5,
    originY: 0.5,
    refRadius: 30,
    rotateMode: 'upright',
  },
  talisman_doll: {
    key: TEXTURE_KEYS.ENEMY_TALISMAN_DOLL,
    originX: 0.5,
    originY: 0.5,
    refRadius: 16,
    rotateMode: 'upright',
  },
  night_watchman: {
    key: TEXTURE_KEYS.ENEMY_NIGHT_WATCHMAN,
    originX: 0.5,
    originY: 0.52,
    refRadius: 19,
    rotateMode: 'upright',
  },
};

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
  const rng = new SeededRng('inkwick-textures-v4');

  // 1. Tileable 512x512 handmade Xuan / Rice Paper texture (#E9E1CF base, gentle seamless grain)
  createCanvas(scene, TEXTURE_KEYS.RICE_PAPER, 512, 512, (ctx, w, h) => {
    ctx.fillStyle = PALETTE_HEX.ricePaper;
    ctx.fillRect(0, 0, w, h);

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

  // 2. Arena Radial Vignette (<=0.44 alpha in playable corners)
  createCanvas(scene, TEXTURE_KEYS.ARENA_VIGNETTE, 512, 512, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;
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

  // =========================================================================
  // 8 UNMISTAKABLE INK-WASH ENEMY SILHOUETTES (instant 24px readability!)
  // =========================================================================

  // E1. Ink Spirit (墨灵) — Plump round ink blot + sweeping wispy tail + dual white eyes
  createCanvas(scene, TEXTURE_KEYS.ENEMY_INK_SPIRIT, 72, 56, (ctx, _w, h) => {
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

  // E2. Paper Kite (纸鸢) — Sharp crisp diamond kite + crossed bamboo ribs + flowing dual ribbon tails
  createCanvas(scene, TEXTURE_KEYS.ENEMY_PAPER_KITE, 76, 60, (ctx, _w, h) => {
    const cx = 42;
    const cy = h * 0.5;

    // Two long fluttering ink ribbon tails trailing back toward -X
    ctx.strokeStyle = PALETTE_HEX.inkBlack;
    ctx.lineCap = 'round';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(cx - 18, cy - 2);
    ctx.bezierCurveTo(cx - 28, cy - 11, 14, cy + 4, 4, cy - 7);
    ctx.stroke();

    ctx.lineWidth = 1.9;
    ctx.beginPath();
    ctx.moveTo(cx - 18, cy + 2);
    ctx.bezierCurveTo(cx - 26, cy + 12, 16, cy - 3, 6, cy + 10);
    ctx.stroke();

    // Small ink bows tied along the kite tail
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.fillRect(15, cy - 3.5, 4, 2.2);
    ctx.fillRect(10, cy + 5.5, 3.8, 2);

    // Crisp angular diamond kite body pointing forward (+X)
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    ctx.moveTo(cx + 24, cy); // razor nose
    ctx.lineTo(cx + 2, cy - 22); // top wing tip
    ctx.lineTo(cx - 19, cy); // tail notch
    ctx.lineTo(cx + 2, cy + 22); // bottom wing tip
    ctx.closePath();
    ctx.fill();

    // Inner Xuan-paper inset panels so bamboo cross-ribs pop sharply
    ctx.fillStyle = 'rgba(233, 225, 207, 0.22)';
    ctx.beginPath();
    ctx.moveTo(cx + 16, cy);
    ctx.lineTo(cx + 2, cy - 14);
    ctx.lineTo(cx - 11, cy);
    ctx.lineTo(cx + 2, cy + 14);
    ctx.closePath();
    ctx.fill();

    // Crossed bamboo spar skeleton lines
    ctx.strokeStyle = PALETTE_HEX.ricePaper;
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(cx - 17, cy);
    ctx.lineTo(cx + 22, cy);
    ctx.moveTo(cx + 2, cy - 20);
    ctx.lineTo(cx + 2, cy + 20);
    ctx.stroke();

    // Crisp center kite eye
    ctx.fillStyle = PALETTE_HEX.ricePaper;
    ctx.beginPath();
    ctx.arc(cx + 7, cy, 2.6, 0, Math.PI * 2);
    ctx.fill();
  });

  // E3. Lantern Ghost (灯笼鬼) — Tall narrow octagonal paper lantern + pointed pagoda eaves + eerie vertical slit eye
  createCanvas(scene, TEXTURE_KEYS.ENEMY_LANTERN_GHOST, 56, 72, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;

    // Hanging dark hook & top pagoda spire
    ctx.strokeStyle = PALETTE_HEX.inkBlack;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(cx, 4);
    ctx.lineTo(cx, 12);
    ctx.stroke();

    // Pointed top roof eaves
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    ctx.moveTo(cx, 8);
    ctx.lineTo(cx + 16, 17);
    ctx.lineTo(cx - 16, 17);
    ctx.closePath();
    ctx.fill();

    // Tall narrow octagonal lantern silhouette (very distinct vertical outline)
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    ctx.moveTo(cx - 10, 17);
    ctx.lineTo(cx + 10, 17);
    ctx.lineTo(cx + 14, 25);
    ctx.lineTo(cx + 14, 47);
    ctx.lineTo(cx + 10, 55);
    ctx.lineTo(cx - 10, 55);
    ctx.lineTo(cx - 14, 47);
    ctx.lineTo(cx - 14, 25);
    ctx.closePath();
    ctx.fill();

    // Bottom spiked tassel & base rim
    ctx.beginPath();
    ctx.moveTo(cx - 12, 55);
    ctx.lineTo(cx + 12, 55);
    ctx.lineTo(cx + 7, 60);
    ctx.lineTo(cx - 7, 60);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = PALETTE_HEX.inkBlack;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, 60);
    ctx.lineTo(cx, 69);
    ctx.moveTo(cx - 4, 60);
    ctx.lineTo(cx - 6, 66);
    ctx.moveTo(cx + 4, 60);
    ctx.lineTo(cx + 6, 66);
    ctx.stroke();

    // Subtle Xuan vertical bamboo ribs
    ctx.strokeStyle = 'rgba(233, 225, 207, 0.34)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(cx - 6, 18);
    ctx.lineTo(cx - 7, 54);
    ctx.moveTo(cx + 6, 18);
    ctx.lineTo(cx + 7, 54);
    ctx.stroke();

    // Eerie glowing vertical slit eye down the center
    const glow = ctx.createRadialGradient(cx, cy, 1, cx, cy, 10);
    glow.addColorStop(0, 'rgba(255, 243, 214, 0.95)');
    glow.addColorStop(0.55, 'rgba(242, 179, 91, 0.55)');
    glow.addColorStop(1, 'rgba(242, 179, 91, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 6.5, 13, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FFF3D6';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 11);
    ctx.quadraticCurveTo(cx + 4.2, cy, cx, cy + 11);
    ctx.quadraticCurveTo(cx - 4.2, cy, cx, cy - 11);
    ctx.closePath();
    ctx.fill();

    // Dark razor vertical pupil inside the eye
    ctx.fillStyle = PALETTE_HEX.nightInk;
    ctx.fillRect(cx - 0.9, cy - 7, 1.8, 14);
  });

  // E4. Shadow Umbrella (影伞) — Wide forward-facing domed ink oil-paper umbrella canopy + dark bearer behind
  createCanvas(scene, TEXTURE_KEYS.ENEMY_SHADOW_UMBRELLA, 72, 72, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;

    // Dark hunched shadow silhouette tucked behind canopy (-X)
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    ctx.arc(cx - 10, cy, 11.5, 0, Math.PI * 2);
    ctx.fill();

    // Handle shaft reaching forward
    ctx.strokeStyle = PALETTE_HEX.inkBlack;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - 16, cy);
    ctx.lineTo(cx + 22, cy);
    ctx.stroke();

    // Large sweeping arched umbrella dome opening toward +X (visually matching 130° front shield!)
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    ctx.arc(cx - 4, cy, 26, -Math.PI * 0.47, Math.PI * 0.47, false);
    ctx.quadraticCurveTo(cx + 6, cy + 12, cx + 2, cy);
    ctx.quadraticCurveTo(cx + 6, cy - 12, cx - 4 + Math.cos(-Math.PI * 0.47) * 26, cy + Math.sin(-Math.PI * 0.47) * 26);
    ctx.closePath();
    ctx.fill();

    // Crisp radial Xuan-paper umbrella ribs across the forward dome
    ctx.strokeStyle = 'rgba(233, 225, 207, 0.58)';
    ctx.lineWidth = 1.4;
    const ribs = [-0.72, -0.36, 0, 0.36, 0.72];
    for (let i = 0; i < ribs.length; i++) {
      const a = ribs[i];
      ctx.beginPath();
      ctx.moveTo(cx + 4, cy);
      ctx.lineTo(cx - 4 + Math.cos(a) * 25, cy + Math.sin(a) * 25);
      ctx.stroke();
    }

    // Umbrella tip finial pointing forward (+X)
    ctx.fillStyle = PALETTE_HEX.ricePaper;
    ctx.beginPath();
    ctx.moveTo(cx + 28, cy);
    ctx.lineTo(cx + 21, cy - 3);
    ctx.lineTo(cx + 21, cy + 3);
    ctx.closePath();
    ctx.fill();

    // Subtle peering eye behind the umbrella shoulder
    ctx.fillStyle = PALETTE_HEX.ricePaper;
    ctx.beginPath();
    ctx.arc(cx - 9, cy - 4, 2.0, 0, Math.PI * 2);
    ctx.arc(cx - 9, cy + 4, 2.0, 0, Math.PI * 2);
    ctx.fill();
  });

  // E5. Crow Flock (群鸦) — Sharp swept-back angular V-wing diving crow (razor-clear even at 20px!)
  createCanvas(scene, TEXTURE_KEYS.ENEMY_CROW_FLOCK, 64, 64, (ctx, w, h) => {
    const cx = w * 0.54;
    const cy = h * 0.5;

    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    // Razor beak pointing +X
    ctx.moveTo(cx + 23, cy);
    // Upper head & swept angular wing
    ctx.lineTo(cx + 10, cy - 4.5);
    ctx.lineTo(cx - 2, cy - 26);
    ctx.lineTo(cx - 12, cy - 22);
    ctx.lineTo(cx - 4, cy - 7);
    // Forked tail feathers (-X)
    ctx.lineTo(cx - 23, cy - 6);
    ctx.lineTo(cx - 17, cy);
    ctx.lineTo(cx - 23, cy + 6);
    // Lower swept angular wing
    ctx.lineTo(cx - 4, cy + 7);
    ctx.lineTo(cx - 12, cy + 22);
    ctx.lineTo(cx - 2, cy + 26);
    ctx.lineTo(cx + 10, cy + 4.5);
    ctx.closePath();
    ctx.fill();

    // Crisp dry-brush feather highlight streaks on both wings
    ctx.strokeStyle = 'rgba(233, 225, 207, 0.45)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(cx + 4, cy - 6);
    ctx.lineTo(cx - 5, cy - 20);
    ctx.moveTo(cx + 4, cy + 6);
    ctx.lineTo(cx - 5, cy + 20);
    ctx.stroke();

    // Piercing white bird eye
    ctx.fillStyle = PALETTE_HEX.ricePaper;
    ctx.beginPath();
    ctx.arc(cx + 10.5, cy - 1.5, 1.8, 0, Math.PI * 2);
    ctx.fill();
  });

  // E6. Inkstone Golem (砚台怪) — Massive broad carved square stone inkstone monolith + recessed dark ink pool
  createCanvas(scene, TEXTURE_KEYS.ENEMY_INKSTONE_GOLEM, 88, 88, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;

    // Grounded heavy ink shadow
    ctx.fillStyle = 'rgba(21, 18, 14, 0.25)';
    ctx.fillRect(cx - 34, cy - 28, 68, 62);

    // Broad chiseled stone slab body (distinct heavy rectangular silhouette!)
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    ctx.moveTo(cx - 28, cy - 32);
    ctx.lineTo(cx + 28, cy - 32);
    ctx.lineTo(cx + 36, cy - 22);
    ctx.lineTo(cx + 36, cy + 24);
    ctx.lineTo(cx + 27, cy + 33);
    ctx.lineTo(cx - 27, cy + 33);
    ctx.lineTo(cx - 36, cy + 24);
    ctx.lineTo(cx - 36, cy - 22);
    ctx.closePath();
    ctx.fill();

    // Carved inner bevel frame (ancient Duan inkstone ridge)
    ctx.strokeStyle = 'rgba(233, 225, 207, 0.42)';
    ctx.lineWidth = 2.2;
    ctx.strokeRect(cx - 26, cy - 24, 52, 48);

    // Recessed glossy dark ink-pool basin in upper-center
    ctx.fillStyle = '#0A0807';
    ctx.beginPath();
    ctx.roundRect(cx - 20, cy - 18, 40, 26, 6);
    ctx.fill();

    // Liquid ink specular sheen inside basin
    ctx.strokeStyle = 'rgba(233, 225, 207, 0.52)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(cx - 14, cy - 12);
    ctx.lineTo(cx + 8, cy - 12);
    ctx.stroke();

    // Subtle carved stone crack veins
    ctx.strokeStyle = 'rgba(233, 225, 207, 0.24)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(cx - 33, cy + 6);
    ctx.lineTo(cx - 22, cy + 12);
    ctx.lineTo(cx - 18, cy + 24);
    ctx.moveTo(cx + 32, cy - 8);
    ctx.lineTo(cx + 24, cy);
    ctx.stroke();

    // Twin heavy glowering carved slit eyes along lower stone brow
    ctx.fillStyle = PALETTE_HEX.ricePaper;
    ctx.fillRect(cx - 14, cy + 13, 9, 4);
    ctx.fillRect(cx + 5, cy + 13, 9, 4);
  });

  // E7. Talisman Doll (符纸人) — Slender upright paper-cut humanoid + drooping paper sleeves + bold Xuan chest talisman (NO red/orange outer glow!)
  createCanvas(scene, TEXTURE_KEYS.ENEMY_TALISMAN_DOLL, 56, 72, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;

    ctx.fillStyle = PALETTE_HEX.inkBlack;

    // Paper-cut round head
    ctx.beginPath();
    ctx.arc(cx, cy - 21, 9.5, 0, Math.PI * 2);
    ctx.fill();

    // Outstretched drooping paper-cut sleeves + slender torso + forked legs
    ctx.beginPath();
    ctx.moveTo(cx - 7, cy - 11);
    ctx.lineTo(cx - 23, cy - 6); // left sleeve tip
    ctx.lineTo(cx - 20, cy + 6); // left drooping cuff
    ctx.lineTo(cx - 9, cy + 2);
    ctx.lineTo(cx - 12, cy + 28); // left paper leg
    ctx.lineTo(cx - 4, cy + 28);
    ctx.lineTo(cx, cy + 15); // center fork
    ctx.lineTo(cx + 4, cy + 28);
    ctx.lineTo(cx + 12, cy + 28); // right paper leg
    ctx.lineTo(cx + 9, cy + 2);
    ctx.lineTo(cx + 20, cy + 6); // right drooping cuff
    ctx.lineTo(cx + 23, cy - 6); // right sleeve tip
    ctx.lineTo(cx + 7, cy - 11);
    ctx.closePath();
    ctx.fill();

    // Unmistakable bright Xuan-paper vertical talisman pasted down the chest
    ctx.fillStyle = PALETTE_HEX.ricePaper;
    ctx.fillRect(cx - 4.8, cy - 11, 9.6, 23);

    // Tiny ink calligraphy brush rune strokes on the talisman (pure ink black)
    ctx.strokeStyle = PALETTE_HEX.inkBlack;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(cx - 2.6, cy - 7.5);
    ctx.lineTo(cx + 2.6, cy - 7.5);
    ctx.moveTo(cx, cy - 9);
    ctx.lineTo(cx, cy + 8.5);
    ctx.moveTo(cx - 2.6, cy - 2);
    ctx.lineTo(cx + 2.6, cy - 1);
    ctx.moveTo(cx - 2.4, cy + 3.5);
    ctx.lineTo(cx + 2.4, cy + 5.5);
    ctx.stroke();

    // Two sharp paper-cut eye dots on head
    ctx.fillStyle = PALETTE_HEX.ricePaper;
    ctx.fillRect(cx - 4, cy - 22.5, 2.4, 2.2);
    ctx.fillRect(cx + 1.6, cy - 22.5, 2.4, 2.2);
  });

  // E8. Night Watchman (更夫) — Tall hat + lean long robe + round bronze gong on one side + hanging lantern pole on other
  createCanvas(scene, TEXTURE_KEYS.ENEMY_NIGHT_WATCHMAN, 72, 76, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.52;

    ctx.fillStyle = PALETTE_HEX.inkBlack;

    // Tall tapered watchman bamboo hat (distinct vertical crest!)
    ctx.beginPath();
    ctx.moveTo(cx - 6, cy - 34);
    ctx.lineTo(cx + 6, cy - 34);
    ctx.lineTo(cx + 9, cy - 21);
    ctx.lineTo(cx - 9, cy - 21);
    ctx.closePath();
    ctx.fill();
    // Wide hat brim
    ctx.fillRect(cx - 14, cy - 22, 28, 3.6);

    // Lean long ink-black watchman robe
    ctx.beginPath();
    ctx.moveTo(cx - 8, cy - 18);
    ctx.lineTo(cx + 8, cy - 18);
    ctx.lineTo(cx + 13, cy + 28);
    ctx.lineTo(cx - 13, cy + 28);
    ctx.closePath();
    ctx.fill();

    // Right arm holding large round bronze gong (+X side)
    ctx.strokeStyle = PALETTE_HEX.inkBlack;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx + 7, cy - 6);
    ctx.lineTo(cx + 20, cy - 2);
    ctx.stroke();

    // Distinct round bronze gong disc
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    ctx.arc(cx + 21, cy + 2, 10.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#D9A72B';
    ctx.beginPath();
    ctx.arc(cx + 21, cy + 2, 8.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PALETTE_HEX.lanternWarm;
    ctx.beginPath();
    ctx.arc(cx + 21, cy + 2, 3.6, 0, Math.PI * 2);
    ctx.fill();

    // Left arm & thin hanging paper-lantern pole (-X side)
    ctx.strokeStyle = PALETTE_HEX.inkBlack;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(cx - 7, cy - 6);
    ctx.lineTo(cx - 21, cy - 12);
    ctx.lineTo(cx - 21, cy - 2);
    ctx.stroke();

    // Tiny hanging warm paper lantern at pole tip
    ctx.fillStyle = PALETTE_HEX.lanternWarm;
    ctx.beginPath();
    ctx.ellipse(cx - 21, cy + 3, 4.5, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = PALETTE_HEX.inkBlack;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Subtle Xuan sash stripe & glowing eyes under hat brim
    ctx.fillStyle = PALETTE_HEX.ricePaper;
    ctx.fillRect(cx - 4.5, cy - 16, 2.5, 2.2);
    ctx.fillRect(cx + 2, cy - 16, 2.5, 2.2);
    ctx.strokeStyle = 'rgba(233, 225, 207, 0.4)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(cx - 9, cy + 4);
    ctx.lineTo(cx + 9, cy + 4);
    ctx.stroke();
  });

  // =========================================================================
  // PLAYER, LANTERN GLOW, INK DROPS, SPLATS, FLOOR STAINS
  // =========================================================================

  // Player (提灯行者) — Crisp white paper lantern silhouette (#F8F4EA) + fine ink ribs + warm candle core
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

    ctx.strokeStyle = PALETTE_HEX.inkBlack;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy - 22.5, 2.8, 0, Math.PI * 2);
    ctx.stroke();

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

  // Lantern Glow — Pure warm #F2B35B additive halo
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

  // Ink Drop (墨滴) — Glossy jet-black teardrop with luminous #F2B35B rim
  createCanvas(scene, TEXTURE_KEYS.INK_DROP, 28, 28, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.54;

    const rimGlow = ctx.createRadialGradient(cx, cy + 0.5, 4, cx, cy + 0.5, 13.2);
    rimGlow.addColorStop(0.0, 'rgba(242, 179, 91, 0.58)');
    rimGlow.addColorStop(0.58, 'rgba(242, 179, 91, 0.42)');
    rimGlow.addColorStop(0.84, 'rgba(242, 179, 91, 0.14)');
    rimGlow.addColorStop(1.0, 'rgba(242, 179, 91, 0.0)');
    ctx.fillStyle = rimGlow;
    ctx.beginPath();
    ctx.arc(cx, cy + 0.5, 13.2, 0, Math.PI * 2);
    ctx.fill();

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

    ctx.strokeStyle = 'rgba(242, 179, 91, 0.55)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2.0;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx - 0.6, cy + 1.3, 4.1, Math.PI * 1.04, Math.PI * 1.54);
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(cx + 2.2, cy + 3.9, 1.35, 0, Math.PI * 2);
    ctx.fill();
  });

  // Ink Splat — crisp organic flying splatter droplet (tintable white base)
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

  // Ink Stain (64x64) — Sumi-e asymmetric watercolor-bleed soaking stain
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

    const feather = ctx.createRadialGradient(cx, cy, 8, cx, cy, 28);
    feather.addColorStop(0.0, 'rgba(26, 23, 20, 0.36)');
    feather.addColorStop(0.68, 'rgba(26, 23, 20, 0.24)');
    feather.addColorStop(0.88, 'rgba(26, 23, 20, 0.10)');
    feather.addColorStop(1.0, 'rgba(26, 23, 20, 0.0)');
    ctx.fillStyle = feather;
    buildAsymLobePath(1.18, 0.5, -0.5);
    ctx.fill();

    const puddle = ctx.createRadialGradient(cx - 2, cy - 2, 2, cx, cy, 22);
    puddle.addColorStop(0.0, 'rgba(26, 23, 20, 0.50)');
    puddle.addColorStop(0.62, 'rgba(26, 23, 20, 0.62)');
    puddle.addColorStop(0.86, 'rgba(26, 23, 20, 0.88)');
    puddle.addColorStop(1.0, 'rgba(26, 23, 20, 0.30)');
    ctx.fillStyle = puddle;
    buildAsymLobePath(1.0, 0, 0);
    ctx.fill();

    ctx.fillStyle = 'rgba(26, 23, 20, 0.44)';
    buildAsymLobePath(0.56, 7.5, -5.5);
    ctx.fill();

    ctx.strokeStyle = 'rgba(21, 18, 14, 0.52)';
    ctx.lineWidth = 1.4;
    buildAsymLobePath(0.99, 0, 0);
    ctx.stroke();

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

  // =========================================================================
  // ENEMY DANGER PROJECTILE & 6 PLAYER WEAPON / PROJECTILE TEXTURES
  // =========================================================================

  // Enemy Danger Projectile (§1 Danger Color Iron Law: bold #C8412D vermilion outline + bright inner core)
  createCanvas(scene, TEXTURE_KEYS.PROJ_ENEMY_DANGER, 32, 32, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;

    const halo = ctx.createRadialGradient(cx, cy, 4, cx, cy, 15);
    halo.addColorStop(0.0, 'rgba(200, 65, 45, 0.68)');
    halo.addColorStop(0.55, 'rgba(200, 65, 45, 0.30)');
    halo.addColorStop(1.0, 'rgba(200, 65, 45, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, 15, 0, Math.PI * 2);
    ctx.fill();

    // Bright warm-white inner core with vivid cinnabar inner ring
    const core = ctx.createRadialGradient(cx, cy, 1, cx, cy, 8.2);
    core.addColorStop(0.0, '#FFFDF7');
    core.addColorStop(0.52, '#FFE0C2');
    core.addColorStop(0.85, '#E2553C');
    core.addColorStop(1.0, '#C8412D');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, 8.2, 0, Math.PI * 2);
    ctx.fill();

    // Bold reserved vermilion danger outline (#C8412D)
    ctx.strokeStyle = '#C8412D';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.arc(cx, cy, 8.6, 0, Math.PI * 2);
    ctx.stroke();
  });

  // Player Weapon: Spinning Paper Umbrella (纸伞 — Xuan canopy + jet-ink ribs + warm lantern-gold rim)
  createCanvas(scene, TEXTURE_KEYS.WEAPON_PAPER_UMBRELLA, 56, 56, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const r = 21;

    // Subtle soft drop shadow
    ctx.fillStyle = 'rgba(21, 18, 14, 0.22)';
    ctx.beginPath();
    ctx.arc(cx + 1.5, cy + 2, r + 1.5, 0, Math.PI * 2);
    ctx.fill();

    // 10-lobed oiled-paper umbrella canopy
    const lobes = 10;
    const buildCanopy = (rad: number) => {
      ctx.beginPath();
      for (let i = 0; i <= lobes * 4; i++) {
        const a = (i / (lobes * 4)) * Math.PI * 2;
        const scallop = Math.abs(Math.sin((a * lobes) * 0.5));
        const cr = rad - 1.8 + scallop * 2.2;
        const px = cx + Math.cos(a) * cr;
        const py = cy + Math.sin(a) * cr;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    };

    const canopyGrad = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
    canopyGrad.addColorStop(0.0, '#FFFDF7');
    canopyGrad.addColorStop(0.65, '#F4ECE0');
    canopyGrad.addColorStop(1.0, '#DFD3BE');
    ctx.fillStyle = canopyGrad;
    buildCanopy(r);
    ctx.fill();

    // Warm lantern-gold decorative rim ring
    ctx.strokeStyle = PALETTE_HEX.lanternWarm;
    ctx.lineWidth = 2.8;
    buildCanopy(r - 1.2);
    ctx.stroke();

    // Crisp outer ink outline
    ctx.strokeStyle = PALETTE_HEX.inkBlack;
    ctx.lineWidth = 2.0;
    buildCanopy(r);
    ctx.stroke();

    // 10 jet-ink radial bamboo ribs
    ctx.strokeStyle = 'rgba(26, 23, 20, 0.72)';
    ctx.lineWidth = 1.25;
    for (let i = 0; i < lobes; i++) {
      const a = (i / lobes) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * (r - 1.5), cy + Math.sin(a) * (r - 1.5));
      ctx.stroke();
    }

    // Center dark bamboo finial hub with gold stud
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PALETTE_HEX.lanternWarm;
    ctx.beginPath();
    ctx.arc(cx, cy, 2.0, 0, Math.PI * 2);
    ctx.fill();
  });

  // Player Projectile: Talisman Dart (符镖 — sleek sharp calligraphic paper dart pointing +X)
  createCanvas(scene, TEXTURE_KEYS.PROJ_TALISMAN_DART, 36, 18, (ctx, w, h) => {
    const cy = h * 0.5;

    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    ctx.moveTo(w - 2, cy);
    ctx.lineTo(14, cy - 6.5);
    ctx.lineTo(3, cy - 3.5);
    ctx.lineTo(8, cy);
    ctx.lineTo(3, cy + 3.5);
    ctx.lineTo(14, cy + 6.5);
    ctx.closePath();
    ctx.fill();

    // Pale Xuan talisman strip down the dart body
    ctx.fillStyle = '#F7F1E3';
    ctx.beginPath();
    ctx.moveTo(w - 8, cy);
    ctx.lineTo(14, cy - 3.4);
    ctx.lineTo(10, cy);
    ctx.lineTo(14, cy + 3.4);
    ctx.closePath();
    ctx.fill();

    // Warm gold tip accent
    ctx.fillStyle = PALETTE_HEX.lanternWarm;
    ctx.beginPath();
    ctx.arc(w - 11, cy, 1.8, 0, Math.PI * 2);
    ctx.fill();
  });

  // Player Projectile: Lantern Flame (灯火 — warm gold/cinnabar filled flame orb, ZERO red/orange outline per §7!)
  createCanvas(scene, TEXTURE_KEYS.PROJ_LANTERN_FLAME, 36, 36, (ctx, w, h) => {
    const cx = w * 0.56;
    const cy = h * 0.5;

    // Swept organic cinnabar flame tail pointing back (-X) — pure fill, zero stroke!
    ctx.fillStyle = '#C8412D';
    ctx.beginPath();
    ctx.moveTo(cx + 10, cy);
    ctx.bezierCurveTo(cx + 8, cy - 11, cx - 5, cy - 12, 3, cy - 3);
    ctx.quadraticCurveTo(8, cy, 3, cy + 4);
    ctx.bezierCurveTo(cx - 5, cy + 12, cx + 8, cy + 11, cx + 10, cy);
    ctx.closePath();
    ctx.fill();

    // Inner warm lantern-gold flame body
    ctx.fillStyle = PALETTE_HEX.lanternWarm;
    ctx.beginPath();
    ctx.ellipse(cx - 1, cy, 8.2, 6.8, 0, 0, Math.PI * 2);
    ctx.fill();

    // Hot ivory incandescent core
    ctx.fillStyle = '#FFF5DC';
    ctx.beginPath();
    ctx.arc(cx + 1, cy, 4.2, 0, Math.PI * 2);
    ctx.fill();
  });

  // Player Projectile: Ink Bolt (墨弹 — razor-slender calligraphy ink lance pointing +X)
  createCanvas(scene, TEXTURE_KEYS.PROJ_INK_BOLT, 44, 16, (ctx, w, h) => {
    const cy = h * 0.5;

    // Outer pale paper halo for instant legibility over dark edges
    ctx.fillStyle = 'rgba(248, 244, 234, 0.72)';
    ctx.beginPath();
    ctx.moveTo(w - 1, cy);
    ctx.quadraticCurveTo(w * 0.55, cy - 6.5, 2, cy);
    ctx.quadraticCurveTo(w * 0.55, cy + 6.5, w - 1, cy);
    ctx.closePath();
    ctx.fill();

    // Jet-ink tapered needle core
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    ctx.moveTo(w - 3, cy);
    ctx.quadraticCurveTo(w * 0.58, cy - 4.6, 5, cy);
    ctx.quadraticCurveTo(w * 0.58, cy + 4.6, w - 3, cy);
    ctx.closePath();
    ctx.fill();

    // Dry-brush "飞白" bright center spine
    ctx.strokeStyle = '#F8F4EA';
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(14, cy);
    ctx.lineTo(w - 9, cy);
    ctx.stroke();
  });

  // Player Projectile: Abacus Bead (算盘珠 — warm polished bronze/copper bead with ink rim & glint)
  createCanvas(scene, TEXTURE_KEYS.PROJ_ABACUS_BEAD, 24, 24, (ctx, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;

    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    ctx.arc(cx, cy, 8.6, 0, Math.PI * 2);
    ctx.fill();

    const grad = ctx.createRadialGradient(cx - 2.5, cy - 2.5, 1, cx, cy, 7.2);
    grad.addColorStop(0.0, '#FFF2C8');
    grad.addColorStop(0.42, PALETTE_HEX.lanternWarm);
    grad.addColorStop(0.88, '#B37B22');
    grad.addColorStop(1.0, '#6E4711');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, 7.0, 0, Math.PI * 2);
    ctx.fill();

    // Central abacus rod hole & crisp glint
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    ctx.arc(cx, cy, 2.0, 0, Math.PI * 2);
    ctx.fill();
  });

  // Player Projectile: Reflected Counter-Shot (纸伞反弹 — radiant warm lantern-gold comet)
  createCanvas(scene, TEXTURE_KEYS.PROJ_REFLECTED, 36, 22, (ctx, w, h) => {
    const cx = w * 0.66;
    const cy = h * 0.5;

    const tail = ctx.createLinearGradient(2, cy, cx + 6, cy);
    tail.addColorStop(0.0, 'rgba(242, 179, 91, 0)');
    tail.addColorStop(0.65, 'rgba(242, 179, 91, 0.72)');
    tail.addColorStop(1.0, 'rgba(255, 248, 220, 0.96)');
    ctx.fillStyle = tail;
    ctx.beginPath();
    ctx.moveTo(cx + 8, cy);
    ctx.lineTo(cx - 2, cy - 8);
    ctx.lineTo(2, cy);
    ctx.lineTo(cx - 2, cy + 8);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#FFF8E0';
    ctx.beginPath();
    ctx.arc(cx, cy, 6.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = PALETTE_HEX.lanternWarm;
    ctx.lineWidth = 2.2;
    ctx.stroke();
  });

  // =========================================================================
  // Night 7 Multi-Part Boss: Paper Judge (纸面判官) — 3 independent animated parts
  // =========================================================================

  // Boss Part 1: Body (136x156) — Official winged gauze hat + layered ink paper robes + pale 「判」 mask
  createCanvas(scene, TEXTURE_KEYS.BOSS_PAPER_JUDGE_BODY, 136, 156, (ctx, w) => {
    const cx = w * 0.5;

    // 1. Subtle Xuan-paper contour rim under robes for unmistakable legibility over dark edges
    ctx.save();
    ctx.fillStyle = 'rgba(243, 236, 221, 0.45)';
    ctx.beginPath();
    ctx.moveTo(cx, 66);
    ctx.lineTo(14, 96);
    ctx.lineTo(24, 144);
    ctx.lineTo(cx, 154);
    ctx.lineTo(w - 24, 144);
    ctx.lineTo(w - 14, 96);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // 2. Layered origami ink-wash magistrate paper robes (outer dark cloak + wide flared sleeves)
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    ctx.moveTo(cx - 24, 68);
    ctx.lineTo(12, 92);
    ctx.lineTo(18, 128);
    ctx.lineTo(35, 118);
    ctx.lineTo(28, 145);
    ctx.lineTo(48, 137);
    ctx.lineTo(cx, 152);
    ctx.lineTo(w - 48, 137);
    ctx.lineTo(w - 28, 145);
    ctx.lineTo(w - 35, 118);
    ctx.lineTo(w - 18, 128);
    ctx.lineTo(w - 12, 92);
    ctx.lineTo(cx + 24, 68);
    ctx.closePath();
    ctx.fill();

    // Secondary inner layered paper mantle (deep charcoal fold depth)
    ctx.fillStyle = '#2B251F';
    ctx.beginPath();
    ctx.moveTo(cx - 22, 74);
    ctx.lineTo(24, 98);
    ctx.lineTo(34, 134);
    ctx.lineTo(cx, 144);
    ctx.lineTo(w - 34, 134);
    ctx.lineTo(w - 24, 98);
    ctx.lineTo(cx + 22, 74);
    ctx.closePath();
    ctx.fill();

    // Crisp dry-brush "飞白" pale paper folds on sleeves & lapels
    ctx.strokeStyle = 'rgba(243, 236, 221, 0.52)';
    ctx.lineWidth = 2.0;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 19, 76);
    ctx.lineTo(20, 96);
    ctx.lineTo(24, 122);
    ctx.moveTo(cx + 19, 76);
    ctx.lineTo(w - 20, 96);
    ctx.lineTo(w - 24, 122);
    // Crossed magistrate V-collar lapel
    ctx.moveTo(cx - 16, 72);
    ctx.lineTo(cx + 4, 96);
    ctx.moveTo(cx + 16, 72);
    ctx.lineTo(cx - 4, 96);
    ctx.stroke();

    // Ceremonial lantern-gold chest plaque & belt sash
    ctx.fillStyle = '#B88424';
    ctx.fillRect(cx - 24, 102, 48, 8);
    ctx.strokeStyle = PALETTE_HEX.lanternWarm;
    ctx.lineWidth = 1.6;
    ctx.strokeRect(cx - 24, 102, 48, 8);

    // Ornate central square rank badge (补子) on chest
    ctx.fillStyle = PALETTE_HEX.nightInk;
    ctx.fillRect(cx - 13, 84, 26, 17);
    ctx.strokeStyle = PALETTE_HEX.lanternWarm;
    ctx.lineWidth = 1.6;
    ctx.strokeRect(cx - 13, 84, 26, 17);
    ctx.fillStyle = '#C8412D';
    ctx.beginPath();
    ctx.arc(cx, 92.5, 4.2, 0, Math.PI * 2);
    ctx.fill();

    // Hanging pale paper sash strip down center skirt
    ctx.fillStyle = '#EFE7D6';
    ctx.beginPath();
    ctx.moveTo(cx - 6, 110);
    ctx.lineTo(cx + 6, 110);
    ctx.lineTo(cx + 4, 140);
    ctx.lineTo(cx, 146);
    ctx.lineTo(cx - 4, 140);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = PALETTE_HEX.inkBlack;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // 3. Tall official winged gauze hat (乌纱展脚帽) — iconic wide silhouette!
    // Left & right rigid horizontal hat wings (展脚)
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    ctx.moveTo(cx - 18, 25);
    ctx.lineTo(8, 21);
    ctx.quadraticCurveTo(4, 26, 10, 31);
    ctx.lineTo(cx - 18, 32);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(cx + 18, 25);
    ctx.lineTo(w - 8, 21);
    ctx.quadraticCurveTo(w - 4, 26, w - 10, 31);
    ctx.lineTo(cx + 18, 32);
    ctx.closePath();
    ctx.fill();

    // Crisp Xuan-paper rim highlight along the hat wings
    ctx.strokeStyle = 'rgba(243, 236, 221, 0.72)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(10, 22.5);
    ctx.lineTo(cx - 18, 26);
    ctx.moveTo(w - 10, 22.5);
    ctx.lineTo(cx + 18, 26);
    ctx.stroke();

    // Two-tiered stepped hat crown
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    ctx.moveTo(cx - 16, 12);
    ctx.lineTo(cx + 16, 12);
    ctx.lineTo(cx + 21, 28);
    ctx.lineTo(cx + 24, 41);
    ctx.lineTo(cx - 24, 41);
    ctx.lineTo(cx - 21, 28);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(243, 236, 221, 0.55)';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    // Hat front gold brow band & jewel
    ctx.fillStyle = PALETTE_HEX.lanternWarm;
    ctx.fillRect(cx - 22, 36, 44, 4);
    ctx.fillStyle = '#C8412D';
    ctx.beginPath();
    ctx.arc(cx, 30, 4.2, 0, Math.PI * 2);
    ctx.fill();

    // 4. Pale bone-white paper magistrate mask (惨白判官面具)
    ctx.fillStyle = '#F6F0E4';
    ctx.beginPath();
    ctx.ellipse(cx, 57, 19.5, 22.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = PALETTE_HEX.inkBlack;
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Forehead bold calligraphic ink seal 「判」
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.font =
      '900 13px "Noto Serif SC", "Songti SC", "SimSun", "STSong", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('判', cx, 47.5);

    // Stern ink brow ridges
    ctx.strokeStyle = PALETTE_HEX.inkBlack;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 13, 55);
    ctx.lineTo(cx - 4, 58);
    ctx.moveTo(cx + 13, 55);
    ctx.lineTo(cx + 4, 58);
    ctx.stroke();

    // Piercing slanted eye slits with cold lantern-gold pupils
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    ctx.ellipse(cx - 8, 61, 4.6, 2.2, 0.16, 0, Math.PI * 2);
    ctx.ellipse(cx + 8, 61, 4.6, 2.2, -0.16, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PALETTE_HEX.lanternWarm;
    ctx.beginPath();
    ctx.arc(cx - 7.8, 61, 1.4, 0, Math.PI * 2);
    ctx.arc(cx + 7.8, 61, 1.4, 0, Math.PI * 2);
    ctx.fill();

    // Austere thin ink mouth line & stylized paper beard tuft
    ctx.strokeStyle = PALETTE_HEX.inkBlack;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(cx - 6, 70);
    ctx.quadraticCurveTo(cx, 67.5, cx + 6, 70);
    ctx.stroke();
  });

  // Boss Part 2: Giant Floating Cinnabar Judge's Brush (44x132, bristle tip pointing UP)
  createCanvas(scene, TEXTURE_KEYS.BOSS_PAPER_JUDGE_BRUSH, 44, 132, (ctx, w) => {
    const cx = w * 0.5;

    // Pale Xuan-paper silhouette halo
    ctx.fillStyle = 'rgba(243, 236, 221, 0.62)';
    ctx.beginPath();
    ctx.moveTo(cx, 3);
    ctx.bezierCurveTo(cx + 15, 22, cx + 14, 42, cx + 8, 52);
    ctx.lineTo(cx + 7, 123);
    ctx.lineTo(cx - 7, 123);
    ctx.lineTo(cx - 8, 52);
    ctx.bezierCurveTo(cx - 14, 42, cx - 15, 22, cx, 3);
    ctx.closePath();
    ctx.fill();

    // Jet-ink bamboo shaft
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    ctx.moveTo(cx - 6, 48);
    ctx.lineTo(cx + 6, 48);
    ctx.lineTo(cx + 4.5, 121);
    ctx.lineTo(cx - 4.5, 121);
    ctx.closePath();
    ctx.fill();

    // Pale dry-brush bamboo highlight streak
    ctx.strokeStyle = 'rgba(243, 236, 221, 0.36)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(cx - 2.2, 54);
    ctx.lineTo(cx - 1.8, 116);
    ctx.stroke();

    // Bamboo joint nodes & bronze ferrule collar (笔箍)
    ctx.fillStyle = '#D9A72B';
    ctx.fillRect(cx - 7.5, 45, 15, 6);
    ctx.fillRect(cx - 6, 74, 12, 3);
    ctx.fillRect(cx - 5.5, 98, 11, 3);
    ctx.fillStyle = PALETTE_HEX.lanternWarm;
    ctx.fillRect(cx - 6, 118, 12, 4);

    // Pommel tassel cord
    ctx.strokeStyle = '#C8412D';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.arc(cx, 125.5, 3.6, 0, Math.PI * 2);
    ctx.stroke();

    // Plump tapered wolf-hair brush head (base ink-black, upper tip dipped in cinnabar fill #C8412D)
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    ctx.moveTo(cx, 6);
    ctx.bezierCurveTo(cx + 12.5, 22, cx + 11.5, 39, cx + 7, 46);
    ctx.lineTo(cx - 7, 46);
    ctx.bezierCurveTo(cx - 11.5, 39, cx - 12.5, 22, cx, 6);
    ctx.closePath();
    ctx.fill();

    // Deep cinnabar ink soak at the upper brush point (pure fill, zero red outer stroke!)
    ctx.fillStyle = '#C8412D';
    ctx.beginPath();
    ctx.moveTo(cx, 6);
    ctx.bezierCurveTo(cx + 10.5, 19, cx + 10, 31, cx + 7.5, 36);
    ctx.quadraticCurveTo(cx, 32, cx - 7.5, 36);
    ctx.bezierCurveTo(cx - 10, 31, cx - 10.5, 19, cx, 6);
    ctx.closePath();
    ctx.fill();

    // Crisp bristle striations
    ctx.strokeStyle = 'rgba(248, 244, 234, 0.55)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(cx - 2, 16);
    ctx.lineTo(cx - 4, 38);
    ctx.moveTo(cx + 2.2, 18);
    ctx.lineTo(cx + 3.5, 36);
    ctx.stroke();
  });

  // Boss Part 3: Floating Judgement Tablet (68x104) — Xuan-paper & ink-framed 「生死判牍」木牌
  createCanvas(scene, TEXTURE_KEYS.BOSS_PAPER_JUDGE_TABLET, 68, 104, (ctx, w, h) => {
    const cx = w * 0.5;

    // Top golden ring finial
    ctx.strokeStyle = PALETTE_HEX.lanternWarm;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(cx, 9, 5, 0, Math.PI * 2);
    ctx.stroke();

    // Outer jet-ink wooden tally silhouette with stepped cloud-scroll crown
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.beginPath();
    ctx.moveTo(cx - 12, 13);
    ctx.lineTo(cx + 12, 13);
    ctx.lineTo(cx + 18, 20);
    ctx.lineTo(w - 8, 22);
    ctx.lineTo(w - 11, h - 8);
    ctx.lineTo(11, h - 8);
    ctx.lineTo(8, 22);
    ctx.lineTo(cx - 18, 20);
    ctx.closePath();
    ctx.fill();

    // Crisp Xuan-paper outer edge highlight
    ctx.strokeStyle = 'rgba(243, 236, 221, 0.65)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Warm Xuan-paper plaque interior face (#F3ECDD)
    ctx.fillStyle = '#F3ECDD';
    ctx.fillRect(14, 26, w - 28, h - 40);

    // Double dark-ink inner ruling frame
    ctx.strokeStyle = PALETTE_HEX.inkBlack;
    ctx.lineWidth = 1.6;
    ctx.strokeRect(16.5, 28.5, w - 33, h - 45);

    // Bold top calligraphy character 「判」
    ctx.fillStyle = PALETTE_HEX.inkBlack;
    ctx.font =
      '900 20px "Noto Serif SC", "Songti SC", "SimSun", "STSong", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('判', cx, 45);

    // Vertical Book-of-Life-and-Death ledger tally strokes
    ctx.strokeStyle = 'rgba(26, 23, 20, 0.72)';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    // Right column strokes
    ctx.moveTo(cx + 8, 60);
    ctx.lineTo(cx + 8, 82);
    ctx.moveTo(cx + 4, 65);
    ctx.lineTo(cx + 11, 65);
    ctx.moveTo(cx + 4, 73);
    ctx.lineTo(cx + 11, 73);
    // Center divider rule
    ctx.moveTo(cx, 58);
    ctx.lineTo(cx, 84);
    ctx.stroke();

    // Stamped cinnabar magistrate square seal in bottom-left corner
    ctx.fillStyle = '#C8412D';
    ctx.fillRect(20, 70, 11, 12);
    ctx.strokeStyle = '#F3ECDD';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(22.2, 72.2, 6.6, 7.6);
  });
}
