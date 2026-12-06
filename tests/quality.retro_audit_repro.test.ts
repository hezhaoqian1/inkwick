import { describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import { SynthAudio } from '../src/audio/SynthAudio';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  getArenaMapConfig,
  type CombatSnapshot,
  type InkWellspringState,
} from '../src/sim/combat';
import { OnboardingGuideController } from '../src/scenes/OnboardingGuide';

vi.mock('phaser', () => ({
  default: {
    Scene: class MockScene {},
    BlendModes: { NORMAL: 0, ADD: 1, MULTIPLY: 2, SCREEN: 3 },
    Input: { Keyboard: { KeyCodes: {} } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Scale: { FIT: 3, CENTER_BOTH: 1 },
    AUTO: 0,
  },
}));

import { ArenaRenderer } from '../src/render/ArenaRenderer';
import { ArenaScene } from '../src/scenes/ArenaScene';

function makeFluentProxy(base: Record<string, unknown>) {
  const proxy: Record<string, unknown> = new Proxy(base, {
    get(target, prop) {
      if (prop in target) return target[prop as string];
      if (
        typeof prop === 'string' &&
        (prop.startsWith('set') || prop.startsWith('clear') || prop === 'destroy' || prop === 'add')
      ) {
        return () => proxy;
      }
      return undefined;
    },
  });
  return proxy;
}

function createStubGraphics() {
  const lineSegments: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  const g: Record<string, unknown> = {
    lineSegments,
    clear() {
      lineSegments.length = 0;
      return g;
    },
    setDepth() { return g; },
    setScrollFactor() { return g; },
    setVisible() { return g; },
    setBlendMode() { return g; },
    setAlpha() { return g; },
    lineStyle() { return g; },
    fillStyle() { return g; },
    beginPath() { return g; },
    moveTo() { return g; },
    lineTo() { return g; },
    closePath() { return g; },
    strokePath() { return g; },
    fillPath() { return g; },
    fillRect() { return g; },
    strokeRect() { return g; },
    fillRoundedRect() { return g; },
    strokeRoundedRect() { return g; },
    fillCircle() { return g; },
    strokeCircle() { return g; },
    fillEllipse() { return g; },
    strokeEllipse() { return g; },
    fillPoints() { return g; },
    strokePoints() { return g; },
    fillTriangle() { return g; },
    arc() { return g; },
    lineBetween(x1: number, y1: number, x2: number, y2: number) {
      lineSegments.push({ x1, y1, x2, y2 });
      return g;
    },
    destroy() {},
  };
  return g;
}

function createStubImage(texKey = '') {
  return makeFluentProxy({
    x: 0,
    y: 0,
    visible: true,
    alpha: 1,
    texture: { key: texKey },
    setTexture(k: string) { this.texture = { key: k }; return this; },
    setPosition(x: number, y: number) { this.x = x; this.y = y; return this; },
    setAlpha(a: number) { this.alpha = a; return this; },
    setVisible(v: boolean) { this.visible = v; return this; },
  });
}

function createStubText(initText = '', initStyle?: Record<string, unknown>) {
  const style: Record<string, unknown> = {
    color: typeof initStyle?.color === 'string' ? initStyle.color : '#222222',
    stroke: typeof initStyle?.stroke === 'string' ? initStyle.stroke : '#000000',
    strokeThickness: typeof initStyle?.strokeThickness === 'number' ? initStyle.strokeThickness : 2,
    fontSize: typeof initStyle?.fontSize === 'string' ? initStyle.fontSize : '14px',
  };
  return makeFluentProxy({
    x: 0,
    y: 0,
    text: initText,
    width: Math.max(40, initText.length * 10),
    height: 18,
    visible: true,
    alpha: 1,
    style,
    setPosition(x: number, y: number) { this.x = x; this.y = y; return this; },
    setText(s: string) { this.text = s; this.width = Math.max(40, s.length * 10); return this; },
    setColor(c: string) { style.color = c; return this; },
    setStroke(s: string, th?: number) {
      style.stroke = s;
      if (typeof th === 'number') style.strokeThickness = th;
      return this;
    },
    setFontSize(sz: string | number) { style.fontSize = String(sz); return this; },
    setAlpha(a: number) { this.alpha = a; return this; },
    setVisible(v: boolean) { this.visible = v; return this; },
  });
}

function createStubScene(scrollX = 0, scrollY = 0) {
  const texturesMap = new Set<string>();
  const cam = {
    width: 1280,
    height: 720,
    scrollX,
    scrollY,
    zoom: 1,
    worldView: { x: scrollX, y: scrollY, width: 1280, height: 720, left: scrollX, right: scrollX + 1280, top: scrollY, bottom: scrollY + 720 },
    setBounds() {},
    setScroll(x: number, y: number) {
      this.scrollX = x;
      this.scrollY = y;
      this.worldView.x = x;
      this.worldView.y = y;
      this.worldView.left = x;
      this.worldView.right = x + this.width;
      this.worldView.top = y;
      this.worldView.bottom = y + this.height;
    },
    centerOn() {},
    setBackgroundColor() {},
    setZoom(z: number) { this.zoom = z; },
  };
  const scene = {
    textures: {
      exists(key: string) { return texturesMap.has(key); },
      createCanvas(key: string, w: number, h: number) {
        texturesMap.add(key);
        const fakeCtx = new Proxy<Record<string, unknown>>(
          {
            createRadialGradient() { return { addColorStop() {} }; },
            createLinearGradient() { return { addColorStop() {} }; },
            getImageData() { return { data: new Uint8ClampedArray(w * h * 4) }; },
          },
          {
            get(target, prop) {
              if (prop in target) return target[prop as string];
              return () => {};
            },
          },
        );
        return { width: w, height: h, getContext() { return fakeCtx; }, refresh() {} };
      },
      remove(key: string) { texturesMap.delete(key); },
    },
    add: {
      graphics() { return createStubGraphics(); },
      image(_x: number, _y: number, key?: string) { return createStubImage(key ?? ''); },
      tileSprite(_x: number, _y: number, _w: number, _h: number, key?: string) { return createStubImage(key ?? ''); },
      text(_x: number, _y: number, txt: string, st?: Record<string, unknown>) { return createStubText(txt, st); },
      container() { return makeFluentProxy({ x: 0, y: 0, visible: true, alpha: 1 }); },
      rectangle() { return createStubImage(); },
    },
    cameras: { main: cam },
    scale: { width: 1280, height: 720 },
  };
  return { scene: scene as unknown as Phaser.Scene, cam };
}

function createFakeAudioEnv() {
  let currentTime = 7.0;
  const oscillators: Array<{ freqSets: Array<{ value: number; time: number }>; startAt: number | null; stopAt: number | null }> = [];
  const makeParam = (arr?: Array<{ value: number; time: number }>) => ({
    value: 0,
    setValueAtTime(v: number, t: number) { arr?.push({ value: v, time: t }); },
    exponentialRampToValueAtTime(v: number, t: number) { arr?.push({ value: v, time: t }); },
    linearRampToValueAtTime(v: number, t: number) { arr?.push({ value: v, time: t }); },
  });
  const ctx = {
    get currentTime() { return currentTime; },
    state: 'running',
    sampleRate: 44100,
    destination: {},
    resume() { return Promise.resolve(); },
    close() { return Promise.resolve(); },
    createGain() { return { gain: makeParam(), connect() {}, disconnect() {} }; },
    createBiquadFilter() { return { type: 'lowpass', frequency: makeParam(), Q: makeParam(), connect() {}, disconnect() {} }; },
    createBuffer(_ch: number, len: number) { return { getChannelData() { return new Float32Array(len); } }; },
    createBufferSource() { return { buffer: null, connect() {}, disconnect() {}, start() {}, stop() {} }; },
    createOscillator() {
      const rec = { freqSets: [] as Array<{ value: number; time: number }>, startAt: null as number | null, stopAt: null as number | null };
      oscillators.push(rec);
      return {
        type: 'sine',
        frequency: makeParam(rec.freqSets),
        connect() {},
        disconnect() {},
        start(t: number) { rec.startAt = t; },
        stop(t: number) { rec.stopAt = t; },
      };
    },
  };
  const audio = new SynthAudio();
  const internal = audio as unknown as Record<string, unknown>;
  internal.ctx = ctx;
  internal.masterGain = { gain: makeParam(), connect() {}, disconnect() {} };
  internal.unlocked = true;
  internal.muted = false;
  return { audio, oscillators, setTime(t: number) { currentTime = t; }, clear() { oscillators.length = 0; } };
}

describe('Quality Retro Audit Reproduction Tests ([Q-01] .. [Q-08])', () => {
  it('[Q-01 P0] player_died defeat bell bypasses 14-voice cap so chaotic swarm deaths are never silent', () => {
    const env = createFakeAudioEnv();
    try {
      const audioInternal = env.audio as unknown as { voiceEndTimes: number[] };
      audioInternal.voiceEndTimes = Array.from({ length: 14 }, () => 7.04);
      env.audio.handleEvents([
        { type: 'player_damaged', tick: 10, amount: 25, dodged: false, hpAfter: 0 },
        { type: 'player_died', tick: 10, night: 14 },
      ]);
      expect(env.oscillators.length).toBeGreaterThanOrEqual(2);
      expect(env.oscillators[0]!.freqSets[0]?.value).toBeCloseTo(220.0, 1);
    } finally {
      env.audio.destroy();
    }
  });

  it('[Q-02 P1] Path B cast-igniting Dual Breaker Lantern caps combined spell_cast + shockwave trauma instead of spiking to Boss-kill shake', () => {
    const { scene } = createStubScene();
    const sim = new CombatSim({ seed: 'q02-trauma-cap', night: 8, startingWeapons: [] });
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    try {
      const baseSnap = sim.getSnapshot();
      renderer.onSimEvents([
        {
          type: 'spell_cast',
          tick: 100,
          breakdown: {
            handType: 'straight_flush',
            playedCardIds: [],
            scoringCardIds: [],
            baseChips: 120,
            baseMult: 8,
            finalChips: 120,
            finalMult: 8,
            finalScore: 960,
            primaryElement: 'ember',
            fusionType: null,
            steps: [],
            retriggerCount: 0,
            shatteredCardIds: [],
            returnedCardIds: [],
            bonusDrawCount: 0,
            inkDropDelta: 0,
          },
        },
      ]);
      const snapWithBreaker: CombatSnapshot = {
        ...baseSnap,
        night: 8,
        enemies: [],
        hazards: [],
        shockwaves: [
          { id: 9201, kind: 'dual_lantern_breaker', x: baseSnap.player.x, y: baseSnap.player.y, radius: 300, timer: 0.46, duration: 0.48, element: 'ember' },
        ],
      };
      renderer.render(snapWithBreaker, 0.016, [], null);
      const trauma = (renderer as unknown as { trauma: number }).trauma;
      expect(trauma).toBeLessThanOrEqual(0.48);
    } finally {
      renderer.destroy();
    }
  });

  it('[Q-03 P1] off-screen reflecting elite bounce does not steal global cooldown from an on-screen reflecting elite', () => {
    const { scene } = createStubScene(0, 0);
    const sim = new CombatSim({ seed: 'q03-offscreen-reflect', night: 8, startingWeapons: [] });
    const renderer = new ArenaRenderer(scene, getArenaMapConfig('bamboo_grove'));
    try {
      const offscreenElite = sim.spawnEnemy('ink_spirit', 1650, 1150, { elite: true, affixes: ['reflecting'], hpMult: 20 });
      const onscreenElite = sim.spawnEnemy('ink_spirit', 500, 360, { elite: true, affixes: ['reflecting'], hpMult: 20 });
      offscreenElite.reflectCooldown = 0;
      onscreenElite.reflectCooldown = 0;

      const baseSnap = sim.getSnapshot();
      const playerAtOrigin = { ...baseSnap.player, x: 500, y: 360 };
      renderer.render({ ...baseSnap, night: 8, player: playerAtOrigin, enemies: [offscreenElite, onscreenElite], hazards: [], shockwaves: [] }, 0.016, [], null);

      offscreenElite.reflectCooldown = 1.5;
      onscreenElite.reflectCooldown = 1.5;
      renderer.render({ ...baseSnap, night: 8, player: playerAtOrigin, enemies: [offscreenElite, onscreenElite], hazards: [], shockwaves: [] }, 0.016, [], null);

      const floating = (renderer as unknown as { floatingNumbers: Array<{ active: boolean; x: number; y: number; text: { text: string } }> }).floatingNumbers;
      const visibleBounce = floating.find((f) => f.active && f.text.text === '反弹' && f.x < 1280 && f.y < 720);
      expect(visibleBounce).toBeDefined();
    } finally {
      renderer.destroy();
    }
  });

  it('[Q-04 P1] syncFirstEncounterCues does not burn one-shot N8 reflecting cue while the elite is off-screen', () => {
    const { scene } = createStubScene(0, 0);
    const arena = getArenaMapConfig('bamboo_grove');
    const sim = new CombatSim({ seed: 'q04-offscreen-cue', night: 8, arenaMapId: 'bamboo_grove', startingWeapons: [] });
    const renderer = new ArenaRenderer(scene, arena);
    try {
      const baseSnap = sim.getSnapshot();
      const playerNearOrigin = { ...baseSnap.player, x: 350, y: 360 };
      const elite = sim.spawnEnemy('ink_spirit', 1580, 1120, { elite: true, affixes: ['reflecting'], hpMult: 20 });
      renderer.render({ ...baseSnap, night: 8, player: playerNearOrigin, enemies: [elite], hazards: [], shockwaves: [] }, 0.016, [], null);

      const fakeScene = Object.create(ArenaScene.prototype) as Record<string, unknown>;
      fakeScene.arenaRenderer = renderer;
      fakeScene.replayPlayer = null;
      fakeScene.firstEncounterCuesEnabledForRun = false;
      fakeScene.shownN8ReflectCueThisRun = false;
      fakeScene.shownN8LanternCounterCueThisRun = false;

      const callSync = ArenaScene.prototype['syncFirstEncounterCues'] as (
        this: Record<string, unknown>,
        snap: CombatSnapshot,
        modalOpen: boolean,
      ) => void;

      // Frame 1: off-screen at (1580, 1120) -> MUST NOT burn one-shot cue
      callSync.call(fakeScene, { ...baseSnap, night: 8, player: playerNearOrigin, enemies: [elite] }, false);
      const floating = (renderer as unknown as { floatingNumbers: Array<{ active: boolean; text: { text: string } }> }).floatingNumbers;
      expect(floating.some((f) => f.active && f.text.text === '「反」精英 · 成牌可破反')).toBe(false);

      // Frame 2: moves on-screen to (520, 360) -> MUST fire visibly now!
      elite.x = 520;
      elite.y = 360;
      callSync.call(fakeScene, { ...baseSnap, night: 8, player: playerNearOrigin, enemies: [elite] }, false);
      expect(floating.some((f) => f.active && f.text.text === '「反」精英 · 成牌可破反')).toBe(true);
    } finally {
      renderer.destroy();
    }
  });

  it('[Q-05 P1] discovery & shockwave floating callouts clamp inside camera HUD-safe viewport (never behind WickBar or HandDock)', () => {
    const { scene, cam } = createStubScene(0, 0);
    const sim = new CombatSim({ seed: 'q05-hud-clamp', night: 8, startingWeapons: [] });
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    try {
      const baseSnap = sim.getSnapshot();
      // Snap camera cleanly near top-left
      renderer.resetTransientVfx(300, 260);
      const snapTopLeft: CombatSnapshot = {
        ...baseSnap,
        night: 8,
        player: { ...baseSnap.player, x: 300, y: 260 },
        enemies: [],
        hazards: [],
        shockwaves: [
          { id: 9501, kind: 'dual_lantern_breaker', x: 60, y: 660, radius: 300, timer: 0.46, duration: 0.48, element: 'ember' },
        ],
      };
      renderer.render(snapTopLeft, 0.016, [], null);
      renderer.showCardBurnoutDiscoveryCue(80, 120, false);

      const floating = (renderer as unknown as { floatingNumbers: Array<{ active: boolean; x: number; y: number; text: { text: string } }> }).floatingNumbers;
      const burnoutCue = floating.find((f) => f.active && f.text.text === '满手 8 张 · 最左牌燃尽');
      const breakerCue = floating.find((f) => f.active && f.text.text === '破军点亮 · 破盾破反');
      expect(burnoutCue).toBeDefined();
      expect(breakerCue).toBeDefined();
      // Screen coordinates must clear top WickBar (>= 120px), bottom HandDock (<= 528px), and left edge (>= 110px)
      expect(burnoutCue!.x - cam.scrollX).toBeGreaterThanOrEqual(110);
      expect(burnoutCue!.y - cam.scrollY).toBeGreaterThanOrEqual(120);
      expect(breakerCue!.x - cam.scrollX).toBeGreaterThanOrEqual(110);
      expect(breakerCue!.y - cam.scrollY).toBeLessThanOrEqual(528);
    } finally {
      renderer.destroy();
    }
  });

  it('[Q-06 P1] bamboo_grove frost_glaze enemy wake budget culls off-screen enemies so visible enemies on frost_east keep their wake', () => {
    const arena = getArenaMapConfig('bamboo_grove');
    const { scene } = createStubScene(440, 280);
    const sim = new CombatSim({ seed: 'q06-frost-cull', night: 5, arenaMapId: 'bamboo_grove', startingWeapons: [] });
    const renderer = new ArenaRenderer(scene, arena);
    try {
      const enemies = [];
      // 8 off-screen enemies on frost_west (x = 180)
      for (let i = 0; i < 8; i++) {
        const e = sim.spawnEnemy('ink_spirit', 180, 320 + i * 70, { hpMult: 5 });
        e.vx = 0;
        e.vy = 100;
        enemies.push(e);
      }
      // 1 visible enemy on frost_east (x = 1540, y = 640)
      const visibleEnemy = sim.spawnEnemy('ink_spirit', 1540, 640, { hpMult: 5 });
      visibleEnemy.vx = 0;
      visibleEnemy.vy = 100;
      enemies.push(visibleEnemy);

      const baseSnap = sim.getSnapshot();
      // Place player near frost_east so camera scrolls to right edge (scrollX = 440, view x in [440, 1720])
      const snapRight: CombatSnapshot = {
        ...baseSnap,
        night: 5,
        player: { ...baseSnap.player, x: 1380, y: 640 },
        enemies,
        hazards: [],
        shockwaves: [],
      };
      // Settle camera anchor on player
      for (let f = 0; f < 30; f++) {
        renderer.render(snapRight, 0.05, [], null);
      }
      const hazardG = (renderer as unknown as { hazardGraphics: { lineSegments: Array<{ x1: number; y1: number; x2: number; y2: number }> } }).hazardGraphics;
      const hasVisibleEnemyWake = hazardG.lineSegments.some(
        (seg) => Math.abs(seg.x1 - 1540) < 24 && Math.abs(seg.y1 - 640) < 40,
      );
      expect(hasVisibleEnemyWake).toBe(true);
    } finally {
      renderer.destroy();
    }
  });

  it('[Q-07 P1] inactive OnboardingGuide.update() returns a cached frozen view (zero per-frame Object.freeze GC)', () => {
    const guide = new OnboardingGuideController({ enabled: false });
    const ctx = {
      phase: 'combat' as const,
      night: 8,
      nightElapsedSec: 15,
      dt: 0.016,
      playerMovedDist: 200,
      dashedCount: 2,
      castsThisNight: 3,
      castsTotalRun: 20,
      activeSectResonanceCount: 1,
      lastCastHandType: null,
      hasWicks: true,
      modalOpen: false,
      slipSuppressed: false,
      replaying: false,
      night1LanternActive: false,
      night1LanternLitCount: 0,
    };
    const v1 = guide.update(ctx);
    const v2 = guide.update(ctx);
    expect(v1).toBe(v2);
  });

  it('[Q-08 P2] exiting Ink Wellspring inner charge circle while still inside 195px cast range does not re-trigger playLanternCastRangeCue', () => {
    const sim = new CombatSim({ seed: 'q08-wellspring-ping', night: 5, startingWeapons: [] });
    const baseSnap = sim.getSnapshot();
    const wellspring: InkWellspringState = {
      x: 780,
      y: 540,
      radius: 108,
      timeRemaining: 10.0,
      maxDuration: 14.0,
      chargeSec: 0.5,
      chargeRequired: 1.35,
      playerInside: true,
      bonusInkDrops: 12,
      litCount: 0,
    };
    const playLanternCastRangeCue = vi.fn();
    const playWellspringSpawn = vi.fn();
    const fakeScene = Object.create(ArenaScene.prototype) as Record<string, unknown>;
    fakeScene.onboardingGuide = new OnboardingGuideController({ enabled: false });
    fakeScene.sim = sim;
    fakeScene.replayPlayer = null;
    fakeScene.walkerSelectUI = null;
    fakeScene.runResultUI = null;
    fakeScene.shopState = null;
    fakeScene.shopPlayer = null;
    fakeScene.activeFirstShopGuide = false;
    fakeScene.isSettingsModalOpen = () => false;
    fakeScene.isCodexModalOpen = () => false;
    fakeScene.isBuildDrawerOpen = () => false;
    fakeScene.hasOpenModal = () => false;
    fakeScene.syncBuildPausePill = () => {};
    fakeScene.syncFirstEncounterCues = () => {};
    fakeScene.resolveShopBackdropEl = () => null;
    fakeScene.resolveHandDockEl = () => null;
    fakeScene.resolveWickZoneEl = () => null;
    fakeScene.onboardingSlipUI = null;
    fakeScene.arenaRenderer = null;
    fakeScene.audio = { playLanternCastRangeCue, playWellspringSpawn, playDualLanternSpawn: vi.fn() };
    fakeScene.lastWellspringActive = true;
    fakeScene.lastWellspringInCastRange = false;
    fakeScene.lastDualLanternActive = false;
    fakeScene.lastDualBreakerInCastRange = false;
    fakeScene.onboardingLastLanternActive = false;
    fakeScene.onboardingLastLanternInCastRange = false;
    fakeScene.onboardingMovedDist = 0;
    fakeScene.onboardingDashedCount = 0;
    fakeScene.onboardingLastCastHandType = null;
    fakeScene.onboardingHandHidden = false;
    fakeScene.onboardingWickBarHidden = false;
    fakeScene.dockRevealSettleTimer = 0;
    fakeScene.isNight1TutorialDeckRun = false;
    fakeScene.night1TutorialGuidanceDismissed = false;
    fakeScene.onboardingN2ShopWicksReordered = false;

    const callSync = ArenaScene.prototype['syncOnboarding'] as (
      this: Record<string, unknown>,
      snap: CombatSnapshot,
      dt: number,
    ) => void;

    // Frame 1: player stands INSIDE Wellspring inner charge circle (dist = 0, playerInside = true)
    callSync.call(fakeScene, { ...baseSnap, night: 5, player: { ...baseSnap.player, x: 780, y: 540 }, inkWellspring: wellspring }, 0.016);
    playLanternCastRangeCue.mockClear();

    // Frame 2: player steps just outside inner circle (dist = 115 <= 195, playerInside = false) -> MUST NOT re-ping!
    callSync.call(
      fakeScene,
      { ...baseSnap, night: 5, player: { ...baseSnap.player, x: 780 + 115, y: 540 }, inkWellspring: { ...wellspring, playerInside: false } },
      0.016,
    );
    expect(playLanternCastRangeCue).not.toHaveBeenCalled();
  });
});
