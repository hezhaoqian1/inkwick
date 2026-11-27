import Phaser from 'phaser';
import {
  ELEMENT_COLORS,
  ELEMENT_HEX,
  MAX_NIGHTS,
  PALETTE,
  PALETTE_HEX,
  type GamePhase,
  type SimEvent,
} from '../sim/contracts';
import { SeededRng } from '../sim/core';
import type {
  ArenaConfig,
  CombatSnapshot,
  EnemyEntity,
  InkDropEntity,
  PlayerState,
  ProjectileEntity,
  SlashEffect,
} from '../sim/combat';
import { generateInkTextures, TEXTURE_KEYS } from './InkTextures';

interface CornerLantern {
  x: number;
  y: number;
  glow: Phaser.GameObjects.Image;
  phase: number;
  baseScale: number;
}

interface SplatParticle {
  sprite: Phaser.GameObjects.Image;
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  drag: number;
  life: number;
  maxLife: number;
  startScale: number;
  endScale: number;
  startAlpha: number;
}

interface DashAfterimage {
  sprite: Phaser.GameObjects.Image;
  active: boolean;
  life: number;
  maxLife: number;
}

interface FloorStain {
  sprite: Phaser.GameObjects.Image;
  active: boolean;
  life: number;
  maxLife: number;
  startScale: number;
  endScale: number;
  baseAlpha: number;
}

interface FloatingNumber {
  text: Phaser.GameObjects.Text;
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  baseScale: number;
  isCrit: boolean;
}

const FONT_SERIF =
  '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "Microsoft YaHei", serif';
const FONT_MONO =
  'ui-monospace, "Cascadia Mono", "Consolas", "SFMono-Regular", monospace';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function formatClock(seconds: number): string {
  const total = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export class ArenaRenderer {
  private readonly scene: Phaser.Scene;
  private readonly arena: ArenaConfig;
  private readonly vfxRng = new SeededRng('inkwick-vfx-v2');

  // World layers
  private readonly voidBg: Phaser.GameObjects.Rectangle;
  private readonly floorTile: Phaser.GameObjects.TileSprite;
  private readonly courtyardGraphics: Phaser.GameObjects.Graphics;
  private readonly arenaVignette: Phaser.GameObjects.Image;
  private readonly diegeticGraphics: Phaser.GameObjects.Graphics;
  private readonly hpBarGraphics: Phaser.GameObjects.Graphics;
  private readonly fxGraphics: Phaser.GameObjects.Graphics;

  // Player & Lanterns
  private readonly playerSprite: Phaser.GameObjects.Image;
  private readonly playerLanternGlow: Phaser.GameObjects.Image;
  private readonly cornerLanterns: CornerLantern[] = [];

  // Pooled synced world sprites
  private readonly enemySprites = new Map<number, Phaser.GameObjects.Image>();
  private readonly enemyPool: Phaser.GameObjects.Image[] = [];
  private readonly seenEnemyIds = new Set<number>();

  private readonly dropSprites = new Map<number, Phaser.GameObjects.Image>();
  private readonly dropPool: Phaser.GameObjects.Image[] = [];
  private readonly seenDropIds = new Set<number>();

  // VFX pools
  private readonly splatPool: SplatParticle[] = [];
  private readonly afterimagePool: DashAfterimage[] = [];
  private readonly floorStains: FloorStain[] = [];
  private readonly floatingNumbers: FloatingNumber[] = [];
  private floorStainCursor = 0;

  // Hoisted scratch buffers for calligraphic slash ribbon tessellation (zero per-frame allocs)
  private readonly ribbonOuterX: number[] = [];
  private readonly ribbonOuterY: number[] = [];
  private readonly ribbonInnerX: number[] = [];
  private readonly ribbonInnerY: number[] = [];

  // Camera, Feel & Accessibility toggles
  private camAnchorX: number;
  private camAnchorY: number;
  private trauma = 0;
  private shakeScale = 1.0;
  private showDamageNumbers = true;
  private renderTime = 0;
  private walkPhase = 0;
  private playerSway = 0;
  private afterimageCooldown = 0;
  private hitstopTimer = 0;
  private hitstopNormalCooldown = 0;
  private hitstopHeavyCooldown = 0;
  private displayHpRatio = 1;
  private muted = false;
  private cornerHudVisible = true;

  // HUD elements (scrollFactor 0 — STRICTLY top-left, top-right, bottom-left only!)
  // Top-center (Wick Bar) and Bottom-center (Hand + Cast Preview) remain 100% clear.
  private readonly screenVignetteGraphics: Phaser.GameObjects.Graphics;
  private readonly hudBgGraphics: Phaser.GameObjects.Graphics;
  private readonly hudDynamicGraphics: Phaser.GameObjects.Graphics;
  private readonly hpTitleText: Phaser.GameObjects.Text;
  private readonly hpValueText: Phaser.GameObjects.Text;
  private readonly dashTitleText: Phaser.GameObjects.Text;
  private readonly nightTitleText: Phaser.GameObjects.Text;
  private readonly timerText: Phaser.GameObjects.Text;
  private readonly hudInkIcon: Phaser.GameObjects.Image;
  private readonly inkLabelText: Phaser.GameObjects.Text;
  private readonly inkValueText: Phaser.GameObjects.Text;
  private readonly killLabelText: Phaser.GameObjects.Text;
  private readonly killValueText: Phaser.GameObjects.Text;
  private readonly legendText: Phaser.GameObjects.Text;

  // Subtle replay indicator tucked below top-right HUD card
  private readonly replayBadgeContainer: Phaser.GameObjects.Container;
  private readonly replayBadgeText: Phaser.GameObjects.Text;
  private lastReplayBadgeStr = '';

  // Overlay banner (Night Clear / Defeat / Victory)
  private readonly overlayContainer: Phaser.GameObjects.Container;
  private readonly overlayTitle: Phaser.GameObjects.Text;
  private readonly overlaySubtitle: Phaser.GameObjects.Text;
  private readonly overlayStats: Phaser.GameObjects.Text;
  private readonly overlayHint: Phaser.GameObjects.Text;
  private lastBannerPhase: GamePhase = 'combat';

  // Cached HUD strings & colors to prevent redundant canvas text redraws
  private lastNightStr = '';
  private lastTimerStr = '';
  private lastTimerColor: string = PALETTE_HEX.lanternWarm;
  private lastHpStr = '';
  private lastInkStr = '';
  private lastKillStr = '';
  private lastLegendStr = '';

  constructor(scene: Phaser.Scene, arena: ArenaConfig) {
    this.scene = scene;
    this.arena = arena;
    this.camAnchorX = arena.width * 0.5;
    this.camAnchorY = arena.height * 0.5;

    generateInkTextures(scene);

    // Night-Ink surround outside the courtyard
    this.voidBg = scene.add
      .rectangle(
        arena.width * 0.5,
        arena.height * 0.5,
        arena.width + 640,
        arena.height + 640,
        PALETTE.nightInk,
      )
      .setDepth(-2);

    // Tiled Xuan / rice-paper courtyard floor (#E9E1CF)
    this.floorTile = scene.add
      .tileSprite(
        arena.width * 0.5,
        arena.height * 0.5,
        arena.width,
        arena.height,
        TEXTURE_KEYS.RICE_PAPER,
      )
      .setDepth(0);

    // Static brushed-ink courtyard floor markings & perimeter walls
    this.courtyardGraphics = scene.add.graphics().setDepth(2);
    this.drawCourtyardArchitecture();

    // Expanding/soaking death ink stains on the Xuan paper
    this.initFloorStainPool(40);

    // Radial Night-Ink perimeter vignette: bright lantern-lit center, dark ink edges
    this.arenaVignette = scene.add
      .image(
        arena.width * 0.5,
        arena.height * 0.5,
        TEXTURE_KEYS.ARENA_VIGNETTE,
      )
      .setDisplaySize(arena.width, arena.height)
      .setDepth(4);

    // Perimeter paper lanterns with flickering warm #F2B35B additive glow
    this.createCornerLanterns();

    // Dynamic world graphics layers
    this.diegeticGraphics = scene.add.graphics().setDepth(9);
    this.hpBarGraphics = scene.add.graphics().setDepth(11);
    this.fxGraphics = scene.add.graphics().setDepth(15);

    // Player (white paper lantern silhouette centered at origin 0.5, 0.5) + warm additive halo
    this.playerSprite = scene.add
      .image(arena.width * 0.5, arena.height * 0.5, TEXTURE_KEYS.PLAYER_LANTERN)
      .setOrigin(0.5, 0.5)
      .setDepth(12);

    this.playerLanternGlow = scene.add
      .image(arena.width * 0.5, arena.height * 0.5, TEXTURE_KEYS.LANTERN_GLOW)
      .setDepth(13)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setScale(1.05)
      .setAlpha(0.42);

    // Pre-allocate VFX pools
    this.initAfterimagePool(12);
    this.initSplatPool(120);
    this.initFloatingNumberPool(44);

    // Camera setup with slack for trauma shake near walls
    const cam = scene.cameras.main;
    cam.setBounds(-28, -28, arena.width + 56, arena.height + 56);
    this.applyCameraPosition(0);

    // Screen-space vignette + HUD (strict ART_UI_DIRECTION.md §4 quadrant layout)
    this.screenVignetteGraphics = scene.add
      .graphics()
      .setScrollFactor(0)
      .setDepth(24);
    this.hudBgGraphics = scene.add.graphics().setScrollFactor(0).setDepth(30);
    this.hudDynamicGraphics = scene.add
      .graphics()
      .setScrollFactor(0)
      .setDepth(31);

    const { width, height } = scene.scale;
    this.drawVignetteAndStaticHud(width, height);

    // --- TOP-LEFT: HP Bar + Dash Charges ---
    this.hpTitleText = scene.add
      .text(28, 26, '生命', {
        fontFamily: FONT_SERIF,
        fontSize: '14px',
        fontStyle: 'bold',
        color: PALETTE_HEX.ricePaper,
      })
      .setOrigin(0, 0.5)
      .setScrollFactor(0)
      .setDepth(32);

    this.hpValueText = scene.add
      .text(238, 26, '100 / 100', {
        fontFamily: FONT_MONO,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#F8F4EA',
      })
      .setOrigin(1, 0.5)
      .setScrollFactor(0)
      .setDepth(32);

    this.dashTitleText = scene.add
      .text(28, 74, '冲刺', {
        fontFamily: FONT_SERIF,
        fontSize: '14px',
        fontStyle: 'bold',
        color: PALETTE_HEX.ricePaper,
      })
      .setOrigin(0, 0.5)
      .setScrollFactor(0)
      .setDepth(32);

    // --- TOP-RIGHT: Night / 20, Countdown Timer, Ink Drops, Kills ---
    const rightCardX = width - 252;
    this.nightTitleText = scene.add
      .text(rightCardX + 14, 30, `第 1 / ${MAX_NIGHTS} 夜`, {
        fontFamily: FONT_SERIF,
        fontSize: '17px',
        fontStyle: 'bold',
        color: PALETTE_HEX.ricePaper,
      })
      .setOrigin(0, 0.5)
      .setScrollFactor(0)
      .setDepth(32);

    this.timerText = scene.add
      .text(rightCardX + 222, 30, '00:45', {
        fontFamily: FONT_MONO,
        fontSize: '19px',
        fontStyle: 'bold',
        color: PALETTE_HEX.lanternWarm,
      })
      .setOrigin(1, 0.5)
      .setScrollFactor(0)
      .setDepth(32);

    this.hudInkIcon = scene.add
      .image(rightCardX + 22, 70, TEXTURE_KEYS.INK_DROP)
      .setScale(0.82)
      .setScrollFactor(0)
      .setDepth(32);

    this.inkLabelText = scene.add
      .text(rightCardX + 36, 70, '墨滴', {
        fontFamily: FONT_SERIF,
        fontSize: '14px',
        color: PALETTE_HEX.ricePaper,
      })
      .setOrigin(0, 0.5)
      .setScrollFactor(0)
      .setDepth(32);

    this.inkValueText = scene.add
      .text(rightCardX + 74, 70, '0', {
        fontFamily: FONT_MONO,
        fontSize: '15px',
        fontStyle: 'bold',
        color: PALETTE_HEX.lanternWarm,
      })
      .setOrigin(0, 0.5)
      .setScrollFactor(0)
      .setDepth(32);

    this.killLabelText = scene.add
      .text(rightCardX + 136, 70, '斩墨', {
        fontFamily: FONT_SERIF,
        fontSize: '14px',
        color: PALETTE_HEX.ricePaper,
      })
      .setOrigin(0, 0.5)
      .setScrollFactor(0)
      .setDepth(32);

    this.killValueText = scene.add
      .text(rightCardX + 174, 70, '0', {
        fontFamily: FONT_MONO,
        fontSize: '15px',
        fontStyle: 'bold',
        color: '#F8F4EA',
      })
      .setOrigin(0, 0.5)
      .setScrollFactor(0)
      .setDepth(32);

    // Subtle replay badge tucked below top-right panel
    const replayBadgeBg = scene.add.graphics();
    replayBadgeBg.fillStyle(PALETTE.nightInk, 0.88);
    replayBadgeBg.fillRoundedRect(rightCardX + 92, 108, 144, 26, 5);
    replayBadgeBg.lineStyle(1.2, PALETTE.lanternWarm, 0.85);
    replayBadgeBg.strokeRoundedRect(rightCardX + 92, 108, 144, 26, 5);

    this.replayBadgeText = scene.add
      .text(rightCardX + 164, 121, '回放中', {
        fontFamily: FONT_MONO,
        fontSize: '12px',
        fontStyle: 'bold',
        color: PALETTE_HEX.lanternWarm,
      })
      .setOrigin(0.5);

    this.replayBadgeContainer = scene.add
      .container(0, 0, [replayBadgeBg, this.replayBadgeText])
      .setScrollFactor(0)
      .setDepth(34)
      .setVisible(false);

    // --- BOTTOM-LEFT: Subtle control legend (Bottom-center left 100% clear for Cards UI!) ---
    this.legendText = scene.add
      .text(
        24,
        height - 22,
        'WASD 移动 · Space 冲刺 · F3 调试 · F9 重放 · M 静音',
        {
          fontFamily: FONT_SERIF,
          fontSize: '11.5px',
          color: PALETTE_HEX.ricePaper,
        },
      )
      .setOrigin(0, 0.5)
      .setAlpha(0.88)
      .setScrollFactor(0)
      .setDepth(32);

    // Night Clear / Defeat / Victory banner overlay
    const overlay = this.createOverlayBanner(width, height);
    this.overlayContainer = overlay.container;
    this.overlayTitle = overlay.title;
    this.overlaySubtitle = overlay.subtitle;
    this.overlayStats = overlay.stats;
    this.overlayHint = overlay.hint;
  }

  /**
   * Consume visual hitstop (40-65ms freeze on hits/crits/kills) purely in the render
   * accumulator so FixedStepClock simulation remains 100% deterministic.
   */
  consumeHitstop(deltaSec: number): number {
    if (this.hitstopNormalCooldown > 0) {
      this.hitstopNormalCooldown = Math.max(0, this.hitstopNormalCooldown - deltaSec);
    }
    if (this.hitstopHeavyCooldown > 0) {
      this.hitstopHeavyCooldown = Math.max(0, this.hitstopHeavyCooldown - deltaSec);
    }
    if (this.hitstopTimer > 0) {
      if (deltaSec <= this.hitstopTimer) {
        this.hitstopTimer -= deltaSec;
        return 0;
      }
      const leftover = deltaSec - this.hitstopTimer;
      this.hitstopTimer = 0;
      return leftover;
    }
    return deltaSec;
  }

  triggerHitstop(durationSec: number, heavy = false): void {
    if (heavy) {
      if (this.hitstopHeavyCooldown > 0) return;
      this.hitstopTimer = Math.max(this.hitstopTimer, durationSec);
      this.hitstopHeavyCooldown = 0.13;
      this.hitstopNormalCooldown = Math.max(this.hitstopNormalCooldown, 0.16);
    } else {
      if (this.hitstopNormalCooldown > 0) return;
      this.hitstopTimer = Math.max(this.hitstopTimer, durationSec);
      this.hitstopNormalCooldown = 0.2;
    }
  }

  addTrauma(amount: number): void {
    this.trauma = clamp(this.trauma + amount, 0, 1);
  }

  setShakeScale(scale: number): void {
    this.shakeScale = Number.isFinite(scale) ? clamp(scale, 0, 1) : 1.0;
  }

  getShakeScale(): number {
    return this.shakeScale;
  }

  setShowDamageNumbers(show: boolean): void {
    this.showDamageNumbers = show;
    if (!show) {
      for (let i = 0; i < this.floatingNumbers.length; i++) {
        const fn = this.floatingNumbers[i];
        fn.active = false;
        fn.life = 0;
        fn.text.setVisible(false);
      }
    }
  }

  getShowDamageNumbers(): boolean {
    return this.showDamageNumbers;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  /**
   * Show or hide the Phaser corner HUD cards (top-left HP/Dash, top-right Night/Ink/Kills,
   * bottom-left legend) so an external DOM/SVG HUD can mount cleanly in M1 without overlap.
   */
  setCornerHudVisible(visible: boolean): void {
    this.cornerHudVisible = visible;
    this.hudBgGraphics.setVisible(visible);
    this.hudDynamicGraphics.setVisible(visible);
    this.hpTitleText.setVisible(visible);
    this.hpValueText.setVisible(visible);
    this.dashTitleText.setVisible(visible);
    this.nightTitleText.setVisible(visible);
    this.timerText.setVisible(visible);
    this.hudInkIcon.setVisible(visible);
    this.inkLabelText.setVisible(visible);
    this.inkValueText.setVisible(visible);
    this.killLabelText.setVisible(visible);
    this.killValueText.setVisible(visible);
    this.legendText.setVisible(visible);
  }

  isCornerHudVisible(): boolean {
    return this.cornerHudVisible;
  }

  setReplayMode(active: boolean, currentTick = 0, totalTicks = 0): void {
    this.replayBadgeContainer.setVisible(active);
    if (active) {
      const pct = totalTicks > 0 ? Math.min(100, Math.round((currentTick / totalTicks) * 100)) : 0;
      const label = `回放中 ${pct}%`;
      if (label !== this.lastReplayBadgeStr) {
        this.lastReplayBadgeStr = label;
        this.replayBadgeText.setText(label);
      }
    }
  }

  /**
   * Clear transient pools, juice timers, and snap camera to the player on night transition or reset.
   */
  resetTransientVfx(playerX: number, playerY: number): void {
    for (let i = 0; i < this.splatPool.length; i++) {
      const p = this.splatPool[i];
      p.active = false;
      p.life = 0;
      p.sprite.setVisible(false);
    }

    for (let i = 0; i < this.afterimagePool.length; i++) {
      const a = this.afterimagePool[i];
      a.active = false;
      a.life = 0;
      a.sprite.setVisible(false);
    }

    for (let i = 0; i < this.floorStains.length; i++) {
      const f = this.floorStains[i];
      f.active = false;
      f.life = 0;
      f.sprite.setVisible(false);
    }
    this.floorStainCursor = 0;

    for (let i = 0; i < this.floatingNumbers.length; i++) {
      const fn = this.floatingNumbers[i];
      fn.active = false;
      fn.life = 0;
      fn.text.setVisible(false);
    }

    this.trauma = 0;
    this.hitstopTimer = 0;
    this.hitstopNormalCooldown = 0;
    this.hitstopHeavyCooldown = 0;
    this.afterimageCooldown = 0;
    this.walkPhase = 0;
    this.playerSway = 0;
    this.fxGraphics.clear();
    this.hpBarGraphics.clear();
    this.diegeticGraphics.clear();

    this.camAnchorX = playerX;
    this.camAnchorY = playerY;
    this.applyCameraPosition(0);
  }

  /**
   * Feed drained simulation events to trigger ink splatters, floating numbers,
   * screen shake trauma, and visual hitstop (40-65ms).
   */
  onSimEvents(events: readonly SimEvent[]): void {
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      switch (ev.type) {
        case 'player_dashed':
          this.addTrauma(0.16);
          this.spawnInkBurst(ev.x, ev.y, 6, PALETTE.inkBlack, 130, 0.72);
          break;

        case 'damage_dealt': {
          const color = ev.element
            ? ELEMENT_COLORS[ev.element]
            : ev.crit
              ? PALETTE.lanternWarm
              : PALETTE.inkBlack;
          this.spawnInkBurst(
            ev.x,
            ev.y,
            ev.crit ? 8 : 5,
            PALETTE.inkBlack,
            ev.crit ? 195 : 125,
            ev.crit ? 0.92 : 0.65,
          );
          if (ev.crit) {
            this.spawnInkBurst(ev.x, ev.y, 4, color, 155, 0.68);
            this.addTrauma(0.24);
            this.triggerHitstop(0.06, true);
          } else {
            this.addTrauma(0.08);
            this.triggerHitstop(0.04, false);
          }
          if (this.showDamageNumbers) {
            this.spawnFloatingText(
              ev.x,
              ev.y - 14,
              ev.crit ? `${ev.amount}!` : `${ev.amount}`,
              ev.crit ? ELEMENT_HEX.thunder : PALETTE_HEX.inkBlack,
              ev.crit,
            );
          }
          break;
        }

        case 'enemy_killed':
          this.spawnInkBurst(
            ev.x,
            ev.y,
            ev.elite ? 18 : 11,
            PALETTE.inkBlack,
            215,
            1.0,
          );
          this.spawnFloorStain(ev.x, ev.y, ev.elite ? 1.45 : 1.0);
          this.addTrauma(ev.elite ? 0.42 : 0.22);
          this.triggerHitstop(0.064, true);
          break;

        case 'player_damaged':
          if (ev.dodged) {
            if (this.showDamageNumbers) {
              this.spawnFloatingText(
                this.playerSprite.x,
                this.playerSprite.y - 26,
                '闪避',
                ELEMENT_HEX.frost,
                false,
              );
            }
          } else {
            this.addTrauma(0.46);
            this.spawnInkBurst(
              this.playerSprite.x,
              this.playerSprite.y,
              9,
              ELEMENT_COLORS.ember,
              175,
              0.8,
            );
            if (this.showDamageNumbers) {
              this.spawnFloatingText(
                this.playerSprite.x,
                this.playerSprite.y - 26,
                `-${ev.amount}`,
                ELEMENT_HEX.ember,
                true,
              );
            }
          }
          break;

        case 'ink_collected':
          this.spawnInkBurst(
            this.playerSprite.x,
            this.playerSprite.y,
            2,
            PALETTE.inkBlack,
            65,
            0.38,
          );
          break;

        case 'night_cleared':
          this.addTrauma(0.14);
          break;

        case 'player_died':
          this.addTrauma(0.62);
          this.spawnInkBurst(
            this.playerSprite.x,
            this.playerSprite.y,
            20,
            PALETTE.inkBlack,
            235,
            1.1,
          );
          break;

        default:
          break;
      }
    }
  }

  /** Synchronize all visual layers, VFX, camera, and HUD with the latest CombatSnapshot. */
  render(snapshot: CombatSnapshot, deltaSec: number): void {
    const dt = clamp(deltaSec, 0, 0.1);
    this.renderTime += dt;

    this.syncPlayer(snapshot.player, dt);
    this.syncEnemies(snapshot.enemies, snapshot.player);
    this.syncDrops(snapshot.drops);
    this.drawDiegeticPlayerHud(snapshot.player);
    this.drawDynamicFx(snapshot.slashes, snapshot.projectiles);
    this.updateCornerLanterns();
    this.updateVfxPools(dt);
    this.updateCamera(snapshot.player, dt);
    this.updateHud(snapshot, dt);
    this.updateOverlayBanner(snapshot);
  }

  destroy(): void {
    this.voidBg.destroy();
    this.floorTile.destroy();
    this.courtyardGraphics.destroy();
    this.arenaVignette.destroy();
    this.diegeticGraphics.destroy();
    this.hpBarGraphics.destroy();
    this.fxGraphics.destroy();
    this.playerSprite.destroy();
    this.playerLanternGlow.destroy();
    this.screenVignetteGraphics.destroy();
    this.hudBgGraphics.destroy();
    this.hudDynamicGraphics.destroy();
    this.hpTitleText.destroy();
    this.hpValueText.destroy();
    this.dashTitleText.destroy();
    this.nightTitleText.destroy();
    this.timerText.destroy();
    this.hudInkIcon.destroy();
    this.inkLabelText.destroy();
    this.inkValueText.destroy();
    this.killLabelText.destroy();
    this.killValueText.destroy();
    this.legendText.destroy();
    this.replayBadgeContainer.destroy(true);
    this.overlayContainer.destroy(true);

    for (const l of this.cornerLanterns) l.glow.destroy();
    for (const s of this.enemySprites.values()) s.destroy();
    for (const s of this.enemyPool) s.destroy();
    for (const s of this.dropSprites.values()) s.destroy();
    for (const s of this.dropPool) s.destroy();
    for (const p of this.splatPool) p.sprite.destroy();
    for (const a of this.afterimagePool) a.sprite.destroy();
    for (const f of this.floorStains) f.sprite.destroy();
    for (const t of this.floatingNumbers) t.text.destroy();
  }

  // --- Static Courtyard & Lantern Setup ---

  private drawCourtyardArchitecture(): void {
    const g = this.courtyardGraphics;
    const { width, height, wallInset } = this.arena;
    g.clear();

    // Subtle stone courtyard tile grid for motion reference
    g.lineStyle(1, 0x877763, 0.13);
    const tileStep = 160;
    for (let x = wallInset + tileStep; x < width - wallInset; x += tileStep) {
      g.lineBetween(x, wallInset, x, height - wallInset);
    }
    for (let y = wallInset + tileStep; y < height - wallInset; y += tileStep) {
      g.lineBetween(wallInset, y, width - wallInset, y);
    }

    // Center calligraphy compass mark
    const cx = width * 0.5;
    const cy = height * 0.5;
    g.lineStyle(2, PALETTE.inkBlack, 0.14);
    g.strokeCircle(cx, cy, 132);
    g.lineStyle(1.1, PALETTE.inkBlack, 0.1);
    g.strokeCircle(cx, cy, 148);
    g.strokeCircle(cx, cy, 38);

    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const r0 = i % 2 === 0 ? 118 : 126;
      const r1 = i % 2 === 0 ? 158 : 144;
      g.lineBetween(
        cx + Math.cos(a) * r0,
        cy + Math.sin(a) * r0,
        cx + Math.cos(a) * r1,
        cy + Math.sin(a) * r1,
      );
    }

    // Outer courtyard Night-Ink margin
    g.fillStyle(PALETTE.nightInk, 0.55);
    g.fillRect(0, 0, width, wallInset);
    g.fillRect(0, height - wallInset, width, wallInset);
    g.fillRect(0, wallInset, wallInset, height - wallInset * 2);
    g.fillRect(width - wallInset, wallInset, wallInset, height - wallInset * 2);

    // Bold Ink-Black brushed courtyard boundary walls
    g.lineStyle(6, PALETTE.inkBlack, 0.94);
    g.strokeRect(
      wallInset,
      wallInset,
      width - wallInset * 2,
      height - wallInset * 2,
    );

    g.lineStyle(1.6, 0x3b332c, 0.5);
    g.strokeRect(
      wallInset - 9,
      wallInset - 9,
      width - (wallInset - 9) * 2,
      height - (wallInset - 9) * 2,
    );
    g.lineStyle(1.2, 0x5c5045, 0.3);
    g.strokeRect(
      wallInset + 8,
      wallInset + 8,
      width - (wallInset + 8) * 2,
      height - (wallInset + 8) * 2,
    );

    // Corner lattice ornaments
    const cornerSize = 32;
    const corners = [
      { x: wallInset, y: wallInset, sx: 1, sy: 1 },
      { x: width - wallInset, y: wallInset, sx: -1, sy: 1 },
      { x: wallInset, y: height - wallInset, sx: 1, sy: -1 },
      { x: width - wallInset, y: height - wallInset, sx: -1, sy: -1 },
    ];
    g.lineStyle(2.4, PALETTE.inkBlack, 0.8);
    for (const c of corners) {
      g.strokeRect(
        c.sx > 0 ? c.x + 8 : c.x - 8 - cornerSize,
        c.sy > 0 ? c.y + 8 : c.y - 8 - cornerSize,
        cornerSize,
        cornerSize,
      );
    }
  }

  private createCornerLanterns(): void {
    const { width, height, wallInset } = this.arena;
    const inset = wallInset + 22;
    const positions = [
      { x: inset, y: inset, scale: 1.6 },
      { x: width - inset, y: inset, scale: 1.6 },
      { x: inset, y: height - inset, scale: 1.6 },
      { x: width - inset, y: height - inset, scale: 1.6 },
      { x: width * 0.5, y: inset - 14, scale: 1.4 },
      { x: width * 0.5, y: height - inset + 14, scale: 1.4 },
      { x: inset - 14, y: height * 0.5, scale: 1.4 },
      { x: width - inset + 14, y: height * 0.5, scale: 1.4 },
    ];

    const g = this.courtyardGraphics;
    for (let i = 0; i < positions.length; i++) {
      const pos = positions[i];
      g.fillStyle(PALETTE.inkBlack, 0.92);
      g.fillCircle(pos.x, pos.y, 11);
      g.fillStyle(PALETTE.lanternWarm, 0.95);
      g.fillCircle(pos.x, pos.y, 7.6);
      g.fillStyle(0xfff6dd, 0.96);
      g.fillCircle(pos.x, pos.y, 4);

      const glow = this.scene.add
        .image(pos.x, pos.y, TEXTURE_KEYS.LANTERN_GLOW)
        .setDepth(5)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setScale(pos.scale)
        .setAlpha(0.36);

      this.cornerLanterns.push({
        x: pos.x,
        y: pos.y,
        glow,
        phase: i * 1.37,
        baseScale: pos.scale,
      });
    }
  }

  // --- VFX Pools ---

  private initFloorStainPool(count: number): void {
    for (let i = 0; i < count; i++) {
      const sprite = this.scene.add
        .image(0, 0, TEXTURE_KEYS.INK_SPLAT)
        .setDepth(3)
        .setTint(PALETTE.inkBlack)
        .setVisible(false);
      this.floorStains.push({
        sprite,
        active: false,
        life: 0,
        maxLife: 1,
        startScale: 0.45,
        endScale: 1.35,
        baseAlpha: 0.34,
      });
    }
  }

  private initAfterimagePool(count: number): void {
    for (let i = 0; i < count; i++) {
      const sprite = this.scene.add
        .image(0, 0, TEXTURE_KEYS.PLAYER_LANTERN)
        .setOrigin(0.5, 0.5)
        .setDepth(8)
        .setTintFill(PALETTE.inkBlack)
        .setVisible(false);
      this.afterimagePool.push({
        sprite,
        active: false,
        life: 0,
        maxLife: 0.24,
      });
    }
  }

  private initSplatPool(count: number): void {
    for (let i = 0; i < count; i++) {
      const sprite = this.scene.add
        .image(0, 0, TEXTURE_KEYS.INK_SPLAT)
        .setDepth(16)
        .setVisible(false);
      this.splatPool.push({
        sprite,
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        drag: 5,
        life: 0,
        maxLife: 0.4,
        startScale: 0.5,
        endScale: 0.1,
        startAlpha: 0.9,
      });
    }
  }

  private initFloatingNumberPool(count: number): void {
    for (let i = 0; i < count; i++) {
      const text = this.scene.add
        .text(0, 0, '', {
          fontFamily: FONT_MONO,
          fontSize: '17px',
          fontStyle: 'bold',
          color: PALETTE_HEX.inkBlack,
          stroke: '#F8F4EA',
          strokeThickness: 3,
        })
        .setOrigin(0.5)
        .setDepth(18)
        .setVisible(false);
      this.floatingNumbers.push({
        text,
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: -45,
        life: 0,
        maxLife: 0.6,
        baseScale: 1,
        isCrit: false,
      });
    }
  }

  private spawnFloorStain(x: number, y: number, scaleMult: number): void {
    const slot = this.floorStains[this.floorStainCursor];
    this.floorStainCursor = (this.floorStainCursor + 1) % this.floorStains.length;
    slot.active = true;
    slot.maxLife = 9.5;
    slot.life = slot.maxLife;
    slot.startScale = 0.45 * scaleMult;
    slot.endScale = this.vfxRng.nextFloat(1.25, 1.48) * scaleMult;
    slot.baseAlpha = 0.36;
    slot.sprite
      .setPosition(x, y)
      .setRotation(this.vfxRng.nextFloat(0, Math.PI * 2))
      .setScale(slot.startScale)
      .setAlpha(slot.baseAlpha)
      .setVisible(true);
  }

  private spawnAfterimage(x: number, y: number, rotation: number): void {
    for (let i = 0; i < this.afterimagePool.length; i++) {
      const slot = this.afterimagePool[i];
      if (!slot.active) {
        slot.active = true;
        slot.maxLife = 0.24;
        slot.life = slot.maxLife;
        slot.sprite
          .setPosition(x, y)
          .setRotation(rotation)
          .setTintFill(PALETTE.inkBlack)
          .setAlpha(0.52)
          .setScale(0.98)
          .setVisible(true);
        return;
      }
    }
  }

  private spawnInkBurst(
    x: number,
    y: number,
    count: number,
    tint: number,
    maxSpeed: number,
    scaleMult: number,
  ): void {
    let spawned = 0;
    for (let i = 0; i < this.splatPool.length && spawned < count; i++) {
      const p = this.splatPool[i];
      if (p.active) continue;

      const angle = this.vfxRng.nextFloat(0, Math.PI * 2);
      const speed = this.vfxRng.nextFloat(maxSpeed * 0.28, maxSpeed);
      p.active = true;
      p.x = x + Math.cos(angle) * this.vfxRng.nextFloat(0, 6);
      p.y = y + Math.sin(angle) * this.vfxRng.nextFloat(0, 6);
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed;
      p.drag = this.vfxRng.nextFloat(4.5, 7.5);
      p.maxLife = this.vfxRng.nextFloat(0.24, 0.46);
      p.life = p.maxLife;
      p.startScale = this.vfxRng.nextFloat(0.28, 0.6) * scaleMult;
      p.endScale = p.startScale * 0.2;
      p.startAlpha = 0.92;

      p.sprite
        .setPosition(p.x, p.y)
        .setRotation(this.vfxRng.nextFloat(0, Math.PI * 2))
        .setTint(tint)
        .setScale(p.startScale)
        .setAlpha(p.startAlpha)
        .setVisible(true);
      spawned += 1;
    }
  }

  private spawnFloatingText(
    x: number,
    y: number,
    label: string,
    color: string,
    isCrit: boolean,
  ): void {
    for (let i = 0; i < this.floatingNumbers.length; i++) {
      const fn = this.floatingNumbers[i];
      if (fn.active) continue;

      fn.active = true;
      fn.x = x + this.vfxRng.nextFloat(-10, 10);
      fn.y = y;
      fn.vx = this.vfxRng.nextFloat(-16, 16);
      fn.vy = isCrit ? -68 : -46;
      fn.maxLife = isCrit ? 0.72 : 0.56;
      fn.life = fn.maxLife;
      fn.isCrit = isCrit;
      fn.baseScale = isCrit ? 1.32 : 0.94;

      fn.text
        .setText(label)
        .setColor(color)
        .setStroke(isCrit ? PALETTE_HEX.nightInk : '#F8F4EA', isCrit ? 4 : 3)
        .setPosition(fn.x, fn.y)
        .setScale(fn.baseScale * (isCrit ? 1.35 : 1.0))
        .setAlpha(1)
        .setVisible(true);
      return;
    }
  }

  // --- Frame Sync & Rendering ---

  private syncPlayer(player: Readonly<PlayerState>, dt: number): void {
    const speed = Math.hypot(player.vx, player.vy);
    const moving = speed > 10;

    let targetSway = 0;
    if (player.dashActiveTimer > 0) {
      targetSway = clamp(player.dashDirX * 0.2, -0.22, 0.22);
      this.playerSprite.setScale(1.12, 0.9);
      this.afterimageCooldown -= dt;
      if (this.afterimageCooldown <= 0) {
        this.afterimageCooldown = 0.026;
        this.spawnAfterimage(player.x, player.y, this.playerSway);
      }
    } else if (moving) {
      this.walkPhase += dt * 11.5;
      targetSway = Math.sin(this.walkPhase) * 0.14;
      const bob = Math.abs(Math.sin(this.walkPhase)) * 0.04;
      this.playerSprite.setScale(1 - bob * 0.5, 1 + bob);
      this.afterimageCooldown = 0;
    } else {
      const breathe = Math.sin(this.renderTime * 3.0) * 0.02;
      this.playerSprite.setScale(1 + breathe, 1 - breathe);
      this.afterimageCooldown = 0;
    }

    const swayBlend = 1 - Math.exp(-14 * dt);
    this.playerSway += (targetSway - this.playerSway) * swayBlend;

    this.playerSprite
      .setPosition(player.x, player.y)
      .setRotation(this.playerSway);

    // Hurt blink feedback
    if (player.hurtTimer > 0) {
      const blinkOn = Math.floor(this.renderTime * 26) % 2 === 0;
      this.playerSprite.setAlpha(blinkOn ? 0.5 : 1);
      if (blinkOn) {
        this.playerSprite.setTint(ELEMENT_COLORS.ember);
      } else {
        this.playerSprite.clearTint();
      }
    } else if (player.invulnTimer > 0) {
      this.playerSprite.clearTint();
      this.playerSprite.setAlpha(0.8);
    } else {
      this.playerSprite.clearTint();
      this.playerSprite.setAlpha(1);
    }

    // Centered warm #F2B35B additive halo directly illuminating the white paper lantern
    const flicker =
      1 +
      Math.sin(this.renderTime * 6.8) * 0.055 +
      Math.sin(this.renderTime * 13.1) * 0.025;
    this.playerLanternGlow
      .setPosition(player.x, player.y)
      .setScale(1.06 * flicker)
      .setAlpha(0.42 + Math.sin(this.renderTime * 8.4) * 0.045);
  }

  private syncEnemies(
    enemies: readonly EnemyEntity[],
    player: Readonly<PlayerState>,
  ): void {
    this.seenEnemyIds.clear();
    const hpG = this.hpBarGraphics;
    hpG.clear();

    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      this.seenEnemyIds.add(e.id);

      let sprite = this.enemySprites.get(e.id);
      if (!sprite) {
        sprite = this.enemyPool.pop();
        if (!sprite) {
          sprite = this.scene.add
            .image(e.x, e.y, TEXTURE_KEYS.INK_SPIRIT)
            .setOrigin(0.61, 0.5)
            .setDepth(10);
        } else {
          sprite.setVisible(true).clearTint().setAlpha(1);
        }
        this.enemySprites.set(e.id, sprite);
      }

      // Orient ink spirit head toward movement velocity so wispy tail trails behind
      const speedSq = e.vx * e.vx + e.vy * e.vy;
      const moveAngle =
        speedSq > 64
          ? Math.atan2(e.vy, e.vx)
          : Math.atan2(player.y - e.y, player.x - e.x);
      const tailWag = Math.sin(this.renderTime * 7.2 + e.wobblePhase) * 0.09;

      const wobble = Math.sin(this.renderTime * 6.5 + e.wobblePhase) * 0.055;
      const baseScale = (e.radius / 17) * (e.elite ? 1.08 : 1.0);
      sprite.setPosition(e.x, e.y);
      sprite.setScale(baseScale * (1 + wobble), baseScale * (1 - wobble));
      sprite.setRotation(moveAngle + tailWag);

      // Crisp 1-frame pure white hit flash (hitFlashTimer starts at 0.11s -> >0.088s is ~1-2 frames)
      if (e.hitFlashTimer > 0.088) {
        sprite.setTintFill(0xffffff);
      } else if (e.frozenTimer > 0) {
        sprite.setTint(ELEMENT_COLORS.frost);
      } else {
        sprite.clearTint();
      }

      // Batched mini HP bar for damaged enemies (1 draw call for all 500 enemies!)
      if (e.hp < e.maxHp && e.hp > 0) {
        const barW = Math.max(24, e.radius * 1.7);
        const barH = 4;
        const bx = e.x - barW * 0.5;
        const by = e.y - e.radius - 12;
        const ratio = clamp(e.hp / e.maxHp, 0, 1);

        hpG.fillStyle(PALETTE.nightInk, 0.8);
        hpG.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
        hpG.fillStyle(PALETTE.ricePaper, 0.85);
        hpG.fillRect(bx, by, barW, barH);
        hpG.fillStyle(e.elite ? PALETTE.lanternWarm : PALETTE.inkBlack, 0.95);
        hpG.fillRect(bx, by, barW * ratio, barH);
      }
    }

    // Recycle removed enemy sprites into pool
    for (const [id, sprite] of this.enemySprites) {
      if (!this.seenEnemyIds.has(id)) {
        sprite.setVisible(false).clearTint();
        this.enemySprites.delete(id);
        this.enemyPool.push(sprite);
      }
    }
  }

  private syncDrops(drops: readonly InkDropEntity[]): void {
    this.seenDropIds.clear();

    for (let i = 0; i < drops.length; i++) {
      const d = drops[i];
      this.seenDropIds.add(d.id);

      let sprite = this.dropSprites.get(d.id);
      if (!sprite) {
        sprite = this.dropPool.pop();
        if (!sprite) {
          sprite = this.scene.add
            .image(d.x, d.y, TEXTURE_KEYS.INK_DROP)
            .setDepth(6);
        } else {
          sprite.setVisible(true).setAlpha(1);
        }
        this.dropSprites.set(d.id, sprite);
      }

      const bob = Math.sin(this.renderTime * 5 + d.id * 0.9) * 1.8;
      const scale = d.magnetized
        ? 1.08
        : 0.92 + Math.sin(this.renderTime * 4 + d.id) * 0.05;
      sprite.setPosition(d.x, d.y + bob).setScale(scale);
    }

    for (const [id, sprite] of this.dropSprites) {
      if (!this.seenDropIds.has(id)) {
        sprite.setVisible(false);
        this.dropSprites.delete(id);
        this.dropPool.push(sprite);
      }
    }
  }

  private drawDiegeticPlayerHud(player: Readonly<PlayerState>): void {
    const g = this.diegeticGraphics;
    g.clear();

    const px = player.x;
    const py = player.y;
    const facingAngle = Math.atan2(player.facingY, player.facingX);

    // Subtle ink compass ring + facing arc around feet
    const ringR = player.radius + 9;
    g.lineStyle(1.3, PALETTE.inkBlack, 0.24);
    g.strokeCircle(px, py, ringR);

    g.lineStyle(2.4, PALETTE.inkBlack, 0.65);
    g.beginPath();
    g.arc(px, py, ringR, facingAngle - 0.34, facingAngle + 0.34, false);
    g.strokePath();

    // Diegetic dash pips beneath feet
    const pipY = py + player.radius + 17;
    const spacing = 12;
    const totalW = (player.maxDashCharges - 1) * spacing;
    const startX = px - totalW * 0.5;

    for (let i = 0; i < player.maxDashCharges; i++) {
      const cx = startX + i * spacing;
      const charged = i < player.dashCharges;
      const recharging = i === player.dashCharges;

      g.fillStyle(PALETTE.nightInk, 0.78);
      g.fillCircle(cx, pipY, 4.2);

      if (charged) {
        g.fillStyle(PALETTE.lanternWarm, 0.98);
        g.fillCircle(cx, pipY, 2.9);
      } else if (recharging && player.dashRechargeTime > 0) {
        const pct = clamp(player.dashRechargeTimer / player.dashRechargeTime, 0, 1);
        g.lineStyle(1.8, PALETTE.lanternWarm, 0.88);
        g.beginPath();
        g.arc(
          cx,
          pipY,
          3.2,
          -Math.PI * 0.5,
          -Math.PI * 0.5 + Math.PI * 2 * pct,
          false,
        );
        g.strokePath();
      } else {
        g.fillStyle(PALETTE.ricePaper, 0.32);
        g.fillCircle(cx, pipY, 2.1);
      }
    }
  }

  private drawDynamicFx(
    slashes: readonly SlashEffect[],
    projectiles: readonly ProjectileEntity[],
  ): void {
    const g = this.fxGraphics;
    g.clear();

    for (let i = 0; i < slashes.length; i++) {
      this.drawCalligraphicSlash(g, slashes[i]);
    }

    // M1-ready projectile rendering:
    // Enemy projectiles strictly use reserved danger style (vermilion outline + inner glow).
    for (let i = 0; i < projectiles.length; i++) {
      const proj = projectiles[i];
      if (proj.owner === 'enemy') {
        g.fillStyle(ELEMENT_COLORS.ember, 0.28);
        g.fillCircle(proj.x, proj.y, proj.radius + 5);
        g.fillStyle(0xffe7c8, 0.95);
        g.fillCircle(proj.x, proj.y, proj.radius);
        g.lineStyle(2.4, ELEMENT_COLORS.ember, 1);
        g.strokeCircle(proj.x, proj.y, proj.radius);
      } else {
        const fill = proj.element ? ELEMENT_COLORS[proj.element] : PALETTE.inkBlack;
        g.fillStyle(PALETTE.ricePaper, 0.75);
        g.fillCircle(proj.x, proj.y, proj.radius + 2);
        g.fillStyle(fill, 0.95);
        g.fillCircle(proj.x, proj.y, proj.radius);
      }
    }
  }

  private drawCalligraphicSlash(
    g: Phaser.GameObjects.Graphics,
    slash: SlashEffect,
  ): void {
    const progress = clamp(1 - slash.timer / slash.duration, 0, 1);
    const fade =
      progress < 0.22
        ? progress / 0.22
        : Math.pow(1 - (progress - 0.22) / 0.78, 1.35);
    if (fade <= 0.01) return;

    const halfArc = slash.arcRad * 0.5;
    const startA = slash.angle - halfArc * slash.swingDir;
    const endA = slash.angle + halfArc * slash.swingDir;

    const headT = clamp(progress * 2.35, 0, 1);
    const tailT = clamp((progress - 0.16) / 0.84, 0, 0.92);
    if (headT - tailT <= 0.03) return;

    const segs = 14;
    const rBase = slash.radius * 0.94;
    const maxThickness = Math.min(34, slash.radius * 0.26);

    const outerX = this.ribbonOuterX;
    const outerY = this.ribbonOuterY;
    const innerX = this.ribbonInnerX;
    const innerY = this.ribbonInnerY;

    const drawRibbon = (
      thickMult: number,
      radiusOffset: number,
      color: number,
      alpha: number,
    ) => {
      outerX.length = 0;
      outerY.length = 0;
      innerX.length = 0;
      innerY.length = 0;

      for (let s = 0; s <= segs; s++) {
        const u = s / segs;
        const t = tailT + (headT - tailT) * u;
        const a = startA + (endA - startA) * t;
        const taper = Math.sin(u * Math.PI) * (0.55 + 0.45 * u);
        const thickness = maxThickness * thickMult * taper;
        const rOut = rBase + radiusOffset + thickness * 0.35;
        const rIn = Math.max(14, rBase + radiusOffset - thickness * 0.78);
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        outerX.push(slash.x + cos * rOut);
        outerY.push(slash.y + sin * rOut);
        innerX.push(slash.x + cos * rIn);
        innerY.push(slash.y + sin * rIn);
      }

      g.fillStyle(color, alpha);
      g.beginPath();
      g.moveTo(outerX[0], outerY[0]);
      for (let s = 1; s <= segs; s++) {
        g.lineTo(outerX[s], outerY[s]);
      }
      for (let s = segs; s >= 0; s--) {
        g.lineTo(innerX[s], innerY[s]);
      }
      g.closePath();
      g.fillPath();
    };

    // Pass 1: diluted sumi-e ink wash halo
    drawRibbon(1.38, 2, 0x3a332c, fade * 0.24);
    // Pass 2: rich Ink-Black main calligraphy crescent
    drawRibbon(1.0, 0, PALETTE.inkBlack, fade * 0.94);
    // Pass 3: crisp inner blade sheen (warm lantern gold on crit, Xuan paper glint otherwise)
    drawRibbon(
      0.34,
      5,
      slash.hadCrit ? PALETTE.lanternWarm : PALETTE.ricePaper,
      fade * (slash.hadCrit ? 0.9 : 0.62),
    );

    if (slash.hadCrit) {
      drawRibbon(0.16, 7, 0xfff4d6, fade * 0.92);
    }

    // Dry-brush trailing ink filament along outer arc
    g.lineStyle(1.6, PALETTE.inkBlack, fade * 0.48);
    const arcStart = Math.min(
      startA + (endA - startA) * tailT,
      startA + (endA - startA) * headT,
    );
    const arcEnd = Math.max(
      startA + (endA - startA) * tailT,
      startA + (endA - startA) * headT,
    );
    g.beginPath();
    g.arc(slash.x, slash.y, rBase + 10, arcStart, arcEnd, false);
    g.strokePath();
  }

  private updateCornerLanterns(): void {
    for (let i = 0; i < this.cornerLanterns.length; i++) {
      const l = this.cornerLanterns[i];
      const wave =
        Math.sin(this.renderTime * 3.1 + l.phase) * 0.06 +
        Math.sin(this.renderTime * 7.7 + l.phase * 1.9) * 0.03;
      l.glow.setScale(l.baseScale * (1 + wave));
      l.glow.setAlpha(0.34 + wave * 0.55);
    }
  }

  private updateVfxPools(dt: number): void {
    // Ink splatter particles
    for (let i = 0; i < this.splatPool.length; i++) {
      const p = this.splatPool[i];
      if (!p.active) continue;

      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        p.sprite.setVisible(false);
        continue;
      }

      const damping = Math.exp(-p.drag * dt);
      p.vx *= damping;
      p.vy *= damping;
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      const t = 1 - p.life / p.maxLife;
      const scale = p.startScale + (p.endScale - p.startScale) * t;
      const alpha = p.startAlpha * (1 - t * t);
      p.sprite.setPosition(p.x, p.y).setScale(scale).setAlpha(alpha);
    }

    // Ink-black dash afterimages
    for (let i = 0; i < this.afterimagePool.length; i++) {
      const a = this.afterimagePool[i];
      if (!a.active) continue;
      a.life -= dt;
      if (a.life <= 0) {
        a.active = false;
        a.sprite.setVisible(false);
        continue;
      }
      const ratio = a.life / a.maxLife;
      a.sprite.setAlpha(ratio * 0.48).setScale(0.86 + ratio * 0.12);
    }

    // Expanding & soaking death ink stains on the Xuan paper
    for (let i = 0; i < this.floorStains.length; i++) {
      const f = this.floorStains[i];
      if (!f.active) continue;
      f.life -= dt;
      if (f.life <= 0) {
        f.active = false;
        f.sprite.setVisible(false);
        continue;
      }
      const t = 1 - f.life / f.maxLife;
      // Bleed/soak expansion rapidly over the first ~1.7s, then slowly ease out alpha
      const soakProgress = clamp(t / 0.18, 0, 1);
      const soakEase = 1 - (1 - soakProgress) * (1 - soakProgress);
      const scale = f.startScale + (f.endScale - f.startScale) * soakEase;
      const alpha = f.baseAlpha * Math.pow(1 - t, 1.35);
      f.sprite.setScale(scale).setAlpha(alpha);
    }

    // Floating damage numbers
    for (let i = 0; i < this.floatingNumbers.length; i++) {
      const fn = this.floatingNumbers[i];
      if (!fn.active) continue;
      fn.life -= dt;
      if (fn.life <= 0) {
        fn.active = false;
        fn.text.setVisible(false);
        continue;
      }
      const t = 1 - fn.life / fn.maxLife;
      fn.x += fn.vx * dt;
      fn.y += fn.vy * dt;
      fn.vy *= Math.exp(-3.5 * dt);

      const scalePunch =
        fn.isCrit && t < 0.2
          ? fn.baseScale * (1.35 - t * 1.75)
          : fn.baseScale;
      const alpha = t > 0.55 ? 1 - (t - 0.55) / 0.45 : 1;
      fn.text
        .setPosition(fn.x, fn.y)
        .setScale(scalePunch)
        .setAlpha(alpha);
    }
  }

  private updateCamera(player: Readonly<PlayerState>, dt: number): void {
    const smooth = 1 - Math.exp(-8.5 * dt);
    this.camAnchorX += (player.x - this.camAnchorX) * smooth;
    this.camAnchorY += (player.y - this.camAnchorY) * smooth;

    if (this.trauma > 0) {
      this.trauma = Math.max(0, this.trauma - dt * 1.9);
    }

    this.applyCameraPosition(this.trauma * this.trauma * this.shakeScale);
  }

  private applyCameraPosition(shakeIntensity: number): void {
    const cam = this.scene.cameras.main;
    const viewW = cam.width;
    const viewH = cam.height;

    let cx = this.camAnchorX;
    let cy = this.camAnchorY;

    const halfW = viewW * 0.5;
    const halfH = viewH * 0.5;
    if (this.arena.width > viewW) {
      cx = clamp(cx, halfW, this.arena.width - halfW);
    } else {
      cx = this.arena.width * 0.5;
    }
    if (this.arena.height > viewH) {
      cy = clamp(cy, halfH, this.arena.height - halfH);
    } else {
      cy = this.arena.height * 0.5;
    }

    const maxShake = 10;
    const shakeX =
      shakeIntensity > 0.001
        ? Math.sin(this.renderTime * 57.3) * maxShake * shakeIntensity
        : 0;
    const shakeY =
      shakeIntensity > 0.001
        ? Math.cos(this.renderTime * 68.9) * maxShake * shakeIntensity
        : 0;

    cam.scrollX = cx - halfW + shakeX;
    cam.scrollY = cy - halfH + shakeY;
  }

  // --- Ink-Wash HUD (STRICTLY ART_UI_DIRECTION.md §4 Layout) ---

  private drawVignetteAndStaticHud(width: number, height: number): void {
    // Subtle Night-Ink screen-edge atmospheric framing
    const v = this.screenVignetteGraphics;
    v.clear();
    const edgeSteps = 7;
    for (let i = 0; i < edgeSteps; i++) {
      const inset = i * 10;
      const alpha = (1 - i / edgeSteps) * 0.13;
      v.lineStyle(12, PALETTE.nightInk, alpha);
      v.strokeRect(inset, inset, width - inset * 2, height - inset * 2);
    }

    const bg = this.hudBgGraphics;
    bg.clear();

    // TOP-LEFT card: HP bar + Dash charges (Night-Ink #15120E backing, crisp Xuan border)
    bg.fillStyle(PALETTE.nightInk, 0.86);
    bg.fillRoundedRect(16, 12, 236, 88, 6);
    bg.lineStyle(1.5, PALETTE.ricePaper, 0.34);
    bg.strokeRoundedRect(16, 12, 236, 88, 6);

    // TOP-RIGHT card: Night / 20, Timer, Ink Drops, Kills
    const rightX = width - 252;
    bg.fillStyle(PALETTE.nightInk, 0.86);
    bg.fillRoundedRect(rightX, 12, 236, 88, 6);
    bg.lineStyle(1.5, PALETTE.ricePaper, 0.34);
    bg.strokeRoundedRect(rightX, 12, 236, 88, 6);
    bg.lineStyle(1, PALETTE.ricePaper, 0.16);
    bg.lineBetween(rightX + 12, 50, rightX + 224, 50);

    // BOTTOM-LEFT subtle control hint pill (bottom-center left 100% clear for Cards UI!)
    bg.fillStyle(PALETTE.nightInk, 0.78);
    bg.fillRoundedRect(16, height - 34, 376, 24, 5);
    bg.lineStyle(1.1, PALETTE.ricePaper, 0.24);
    bg.strokeRoundedRect(16, height - 34, 376, 24, 5);
  }

  private updateHud(snapshot: CombatSnapshot, dt: number): void {
    const p = snapshot.player;

    // Trailing damage bar ratio stays synced even if corner HUD is hidden
    const hpRatio = p.maxHp > 0 ? clamp(p.hp / p.maxHp, 0, 1) : 0;
    if (this.displayHpRatio > hpRatio) {
      this.displayHpRatio = Math.max(hpRatio, this.displayHpRatio - dt * 1.4);
    } else {
      this.displayHpRatio = hpRatio;
    }

    if (!this.cornerHudVisible) {
      return;
    }

    const g = this.hudDynamicGraphics;
    g.clear();

    const barX = 28;
    const barY = 40;
    const barW = 210;
    const barH = 12;

    g.fillStyle(0x2a241e, 1);
    g.fillRoundedRect(barX, barY, barW, barH, 3);
    g.lineStyle(1, PALETTE.ricePaper, 0.28);
    g.strokeRoundedRect(barX, barY, barW, barH, 3);

    if (this.displayHpRatio > hpRatio) {
      g.fillStyle(PALETTE.lanternWarm, 0.88);
      g.fillRoundedRect(barX + 1, barY + 1, (barW - 2) * this.displayHpRatio, barH - 2, 2);
    }
    if (hpRatio > 0) {
      g.fillStyle(hpRatio < 0.3 ? ELEMENT_COLORS.ember : 0xa83628, 1);
      g.fillRoundedRect(barX + 1, barY + 1, (barW - 2) * hpRatio, barH - 2, 2);
    }

    // Dash charge pips right below HP bar inside TOP-LEFT card
    const pipY = 74;
    const pipStartX = 82;
    const pipGap = 30;
    for (let i = 0; i < p.maxDashCharges; i++) {
      const sx = pipStartX + i * pipGap;
      const ready = i < p.dashCharges;
      const charging = i === p.dashCharges;

      g.fillStyle(0x28221c, 1);
      g.fillCircle(sx, pipY, 9.5);
      g.lineStyle(1.3, PALETTE.ricePaper, ready ? 0.55 : 0.25);
      g.strokeCircle(sx, pipY, 9.5);

      if (ready) {
        g.fillStyle(PALETTE.lanternWarm, 1);
        g.fillCircle(sx, pipY, 6.8);
        g.fillStyle(0xfff7df, 0.9);
        g.fillCircle(sx - 1.5, pipY - 1.5, 2.2);
      } else if (charging && p.dashRechargeTime > 0) {
        const pct = clamp(p.dashRechargeTimer / p.dashRechargeTime, 0, 1);
        g.lineStyle(2.6, PALETTE.lanternWarm, 0.95);
        g.beginPath();
        g.arc(
          sx,
          pipY,
          6.8,
          -Math.PI * 0.5,
          -Math.PI * 0.5 + Math.PI * 2 * pct,
          false,
        );
        g.strokePath();
      }
    }

    // Dirty-checked HUD text & style updates
    const nightStr = `第 ${snapshot.night} / ${MAX_NIGHTS} 夜`;
    if (nightStr !== this.lastNightStr) {
      this.lastNightStr = nightStr;
      this.nightTitleText.setText(nightStr);
    }

    const timerStr = formatClock(snapshot.nightTimeRemaining);
    if (timerStr !== this.lastTimerStr) {
      this.lastTimerStr = timerStr;
      this.timerText.setText(timerStr);
    }

    const lowTime = snapshot.phase === 'combat' && snapshot.nightTimeRemaining <= 5;
    const nextTimerColor: string =
      lowTime && Math.floor(this.renderTime * 4) % 2 === 0
        ? ELEMENT_HEX.ember
        : PALETTE_HEX.lanternWarm;
    if (nextTimerColor !== this.lastTimerColor) {
      this.lastTimerColor = nextTimerColor;
      this.timerText.setColor(nextTimerColor);
    }

    const hpStr = `${Math.ceil(p.hp)} / ${p.maxHp}`;
    if (hpStr !== this.lastHpStr) {
      this.lastHpStr = hpStr;
      this.hpValueText.setText(hpStr);
    }

    const inkStr = `${snapshot.inkDrops}`;
    if (inkStr !== this.lastInkStr) {
      this.lastInkStr = inkStr;
      this.inkValueText.setText(inkStr);
    }

    const killStr = `${snapshot.killsThisNight}`;
    if (killStr !== this.lastKillStr) {
      this.lastKillStr = killStr;
      this.killValueText.setText(killStr);
    }

    const legendStr = this.muted
      ? 'WASD 移动 · Space 冲刺 · F3 调试 · F9 重放 · M 静音 [已静音]'
      : 'WASD 移动 · Space 冲刺 · F3 调试 · F9 重放 · M 静音';
    if (legendStr !== this.lastLegendStr) {
      this.lastLegendStr = legendStr;
      this.legendText.setText(legendStr);
    }
  }

  private createOverlayBanner(width: number, height: number): {
    container: Phaser.GameObjects.Container;
    title: Phaser.GameObjects.Text;
    subtitle: Phaser.GameObjects.Text;
    stats: Phaser.GameObjects.Text;
    hint: Phaser.GameObjects.Text;
  } {
    const container = this.scene.add
      .container(0, 0)
      .setScrollFactor(0)
      .setDepth(42)
      .setVisible(false);

    const scrim = this.scene.add.rectangle(
      width * 0.5,
      height * 0.5,
      width,
      height,
      PALETTE.nightInk,
      0.62,
    );

    const panelW = 500;
    const panelH = 264;
    const panel = this.scene.add.graphics();
    panel.fillStyle(PALETTE.ricePaper, 0.97);
    panel.fillRoundedRect(
      width * 0.5 - panelW * 0.5,
      height * 0.5 - panelH * 0.5,
      panelW,
      panelH,
      8,
    );
    panel.lineStyle(3, PALETTE.inkBlack, 0.95);
    panel.strokeRoundedRect(
      width * 0.5 - panelW * 0.5,
      height * 0.5 - panelH * 0.5,
      panelW,
      panelH,
      8,
    );
    panel.lineStyle(1.2, 0x8b7862, 0.6);
    panel.strokeRoundedRect(
      width * 0.5 - panelW * 0.5 + 8,
      height * 0.5 - panelH * 0.5 + 8,
      panelW - 16,
      panelH - 16,
      5,
    );

    const title = this.scene.add
      .text(width * 0.5, height * 0.5 - 76, '', {
        fontFamily: FONT_SERIF,
        fontSize: '34px',
        fontStyle: 'bold',
        color: PALETTE_HEX.inkBlack,
      })
      .setOrigin(0.5);

    const subtitle = this.scene.add
      .text(width * 0.5, height * 0.5 - 32, '', {
        fontFamily: FONT_SERIF,
        fontSize: '16px',
        color: '#5B4C3E',
      })
      .setOrigin(0.5);

    const stats = this.scene.add
      .text(width * 0.5, height * 0.5 + 22, '', {
        fontFamily: FONT_MONO,
        fontSize: '16px',
        color: PALETTE_HEX.inkBlack,
        align: 'center',
        lineSpacing: 8,
      })
      .setOrigin(0.5);

    const hint = this.scene.add
      .text(width * 0.5, height * 0.5 + 94, '', {
        fontFamily: FONT_SERIF,
        fontSize: '15px',
        fontStyle: 'bold',
        color: ELEMENT_HEX.ember,
      })
      .setOrigin(0.5);

    container.add([scrim, panel, title, subtitle, stats, hint]);

    return { container, title, subtitle, stats, hint };
  }

  private updateOverlayBanner(snapshot: CombatSnapshot): void {
    if (snapshot.phase === 'combat') {
      if (this.lastBannerPhase !== 'combat') {
        this.overlayContainer.setVisible(false);
        this.lastBannerPhase = 'combat';
      }
      return;
    }

    if (snapshot.phase === this.lastBannerPhase) {
      return;
    }

    this.lastBannerPhase = snapshot.phase;
    this.overlayContainer.setVisible(true);

    if (snapshot.phase === 'shop') {
      this.overlayTitle
        .setText(`第 ${snapshot.night} 夜 · 平安度过`)
        .setColor(PALETTE_HEX.inkBlack);
      this.overlaySubtitle.setText('纸灯尚明，夜市开张');
      this.overlayStats.setText(
        `本夜斩墨: ${snapshot.killsThisNight}   持有墨滴: ${snapshot.inkDrops}\n` +
          `夜市利息: +${snapshot.lastInterestEarned} 墨滴`,
      );
      this.overlayHint.setText('按 Enter / Space 进入下一夜');
    } else if (snapshot.phase === 'victory') {
      this.overlayTitle
        .setText('长夜既明 · 二十夜告捷')
        .setColor(ELEMENT_HEX.thunder);
      this.overlaySubtitle.setText('墨海退散，灯火长存');
      this.overlayStats.setText(
        `累计斩墨: ${snapshot.killsThisRun}   剩余墨滴: ${snapshot.inkDrops}`,
      );
      this.overlayHint.setText('按 R / Enter 开启新一局');
    } else {
      this.overlayTitle.setText('灯火熄灭').setColor(ELEMENT_HEX.ember);
      this.overlaySubtitle.setText(`止步于第 ${snapshot.night} 夜`);
      this.overlayStats.setText(
        `本局斩墨: ${snapshot.killsThisRun}   收集墨滴: ${snapshot.inkDrops}`,
      );
      this.overlayHint.setText('按 R / Enter 重新点亮纸灯');
    }
  }
}
