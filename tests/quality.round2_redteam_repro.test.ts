import { describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import { SynthAudio } from '../src/audio/SynthAudio';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  getArenaMapConfig,
  PAPER_JUDGE_ID,
  PAPER_JUDGE_NIGHT,
  THOUSAND_LANTERNS_ID,
  THOUSAND_LANTERNS_NIGHT,
  type CombatSnapshot,
} from '../src/sim/combat';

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

function createStubScene(options?: {
  scrollX?: number;
  scrollY?: number;
  onEarcutCall?: (fn: string) => void;
}) {
  const scrollX = options?.scrollX ?? 0;
  const scrollY = options?.scrollY ?? 0;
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
  const makeGraphics = () => {
    const g: Record<string, unknown> = {
      clear() { return g; },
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
      fillPath() { options?.onEarcutCall?.('fillPath'); return g; },
      fillRect() { return g; },
      strokeRect() { return g; },
      fillRoundedRect() { options?.onEarcutCall?.('fillRoundedRect'); return g; },
      strokeRoundedRect() { return g; },
      fillCircle() { options?.onEarcutCall?.('fillCircle'); return g; },
      strokeCircle() { return g; },
      fillEllipse() { options?.onEarcutCall?.('fillEllipse'); return g; },
      strokeEllipse() { return g; },
      fillPoints() { return g; },
      strokePoints() { return g; },
      fillTriangle() { return g; },
      arc() { options?.onEarcutCall?.('arc'); return g; },
      lineBetween() { return g; },
      destroy() {},
    };
    return g;
  };
  const makeImage = (texKey = '') =>
    makeFluentProxy({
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
  const makeText = (initText = '', initStyle?: Record<string, unknown>) => {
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
      width: Math.max(40, initText.length * 14),
      height: 24,
      visible: true,
      alpha: 1,
      style,
      setPosition(x: number, y: number) { this.x = x; this.y = y; return this; },
      setText(s: string) { this.text = s; this.width = Math.max(40, s.length * 14); return this; },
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
      graphics: makeGraphics,
      image: (_x: number, _y: number, key?: string) => makeImage(key ?? ''),
      tileSprite: (_x: number, _y: number, _w: number, _h: number, key?: string) => makeImage(key ?? ''),
      text: (_x: number, _y: number, txt: string, st?: Record<string, unknown>) => makeText(txt, st),
      container: () => makeFluentProxy({ x: 0, y: 0, visible: true, alpha: 1 }),
      rectangle: () => makeImage(),
    },
    cameras: { main: cam },
    scale: { width: 1280, height: 720 },
  };
  return { scene: scene as unknown as Phaser.Scene, cam };
}

function createFakeAudioEnv() {
  let currentTime = 8.0;
  let createdOscCount = 0;
  const makeParam = () => ({
    value: 0,
    setValueAtTime() {},
    exponentialRampToValueAtTime() {},
    linearRampToValueAtTime() {},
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
      createdOscCount++;
      return {
        type: 'sine',
        frequency: makeParam(),
        connect() {},
        disconnect() {},
        start() {},
        stop() {},
      };
    },
  };
  const audio = new SynthAudio();
  const internal = audio as unknown as Record<string, unknown>;
  internal.ctx = ctx;
  internal.masterGain = { gain: makeParam(), connect() {}, disconnect() {} };
  internal.unlocked = true;
  internal.muted = false;
  return {
    audio,
    get oscCount() { return createdOscCount; },
    advanceTime(dt: number) { currentTime += dt; },
    resetCount() { createdOscCount = 0; },
  };
}

describe('Round 2 Red-Team Quality Audit Reproduction Tests ([R2-01] .. [R2-05])', () => {
  it('[R2-01 P1] N14 Pavilion, N7 Paper Judge telegraphs, N1 Guiding Lantern, Dual Lanterns, and Boss HUD emit ZERO Earcut/g.arc primitives per frame', () => {
    const earcutCalls: string[] = [];
    const { scene } = createStubScene({ onEarcutCall: (fn) => earcutCalls.push(fn) });
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    try {
      // Match live production DOM-HUD mode (legacy canvas corner/hand/wick HUDs disabled)
      renderer.setCornerHudVisible(false);
      renderer.setHandHudVisible(false);
      renderer.setWickHudVisible(false);
      // Clear constructor calls; strictly measure live per-frame render calls!
      earcutCalls.length = 0;

      // 1. N14 Thousand Lantern Pavilion + lantern_ring_salvo (p = 0.8) + phaseBreakFlare
      const sim14 = new CombatSim({ seed: 'r201-n14', night: THOUSAND_LANTERNS_NIGHT, startingWeapons: [] });
      sim14.spawnBoss(THOUSAND_LANTERNS_ID, 800, 480);
      const snap14 = sim14.getSnapshot();
      (renderer as unknown as { bossHudPhaseBreakFlashTimer: number }).bossHudPhaseBreakFlashTimer = 0.25;
      renderer.render(
        {
          ...snap14,
          night: THOUSAND_LANTERNS_NIGHT,
          boss: {
            ...snap14.boss!,
            phase: 2,
            attackKind: 'lantern_ring_salvo',
            attackTelegraphProgress: 0.8,
          },
        },
        1 / 60,
        [],
        null,
      );

      // 2. N7 Paper Judge + fan_barrage (p = 0.8, 9 aimLines)
      const sim7 = new CombatSim({ seed: 'r201-n7', night: PAPER_JUDGE_NIGHT, startingWeapons: [] });
      sim7.spawnBoss(PAPER_JUDGE_ID, 800, 480);
      const snap7 = sim7.getSnapshot();
      renderer.render(
        {
          ...snap7,
          night: PAPER_JUDGE_NIGHT,
          boss: {
            ...snap7.boss!,
            attackKind: 'fan_barrage',
            attackTelegraphProgress: 0.8,
            aimLines: Array.from({ length: 9 }, (_, i) => ({
              x1: 800,
              y1: 480,
              x2: 800 + Math.cos(i * 0.35) * 420,
              y2: 480 + Math.sin(i * 0.35) * 420,
              progress: 0.8,
            })),
          },
        },
        1 / 60,
        [],
        null,
      );

      // 3. Night 1 Guiding Lantern + Night 8 Dual Talisman Lanterns
      const sim1 = new CombatSim({ seed: 'r201-n1', night: 1, startingWeapons: [] });
      const snap1 = sim1.getSnapshot();
      renderer.render(
        {
          ...snap1,
          night: 1,
          night1Lantern: {
            index: 1,
            x: 860,
            y: 540,
            radius: 108,
            timeRemaining: 10,
            maxDuration: 14,
            chargeSec: 0.4,
            chargeRequired: 1.2,
            playerInside: false,
            litCount: 0,
          },
        },
        1 / 60,
        [],
        null,
      );
      renderer.render(
        {
          ...snap1,
          night: 8,
          midgameDualLanterns: {
            active: [
              { kind: 'breaker', x: 640, y: 540, radius: 96, timeRemaining: 11, maxDuration: 14, chargeSec: 0.4, chargeRequired: 1.25, playerInside: false },
              { kind: 'clearer', x: 980, y: 540, radius: 96, timeRemaining: 11, maxDuration: 14, chargeSec: 0.4, chargeRequired: 1.25, playerInside: false },
            ],
            litKind: null,
            clearerBuffRemaining: 0,
          },
        },
        1 / 60,
        [],
        null,
      );

      expect(earcutCalls).toEqual([]);
    } finally {
      renderer.destroy();
    }
  });

  it('[R2-02 P1] callouts clear measured DOM WickBar, onboarding slip, Ink Wellspring burst, and Boss phase banner', () => {
    const { scene, cam } = createStubScene({ scrollX: 0, scrollY: 0 });
    const sim = new CombatSim({ seed: 'r202-hud-top', night: 5, startingWeapons: [] });
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    try {
      renderer.resetTransientVfx(300, 260);
      renderer.setBossHudTopY(152); // measured DOM WickBar + sect strip bottom
      renderer.setOnboardingSlipVisible(true); // opaque slip sits below 152px (~[152, 204])

      const floating = (renderer as unknown as {
        floatingNumbers: Array<{ active: boolean; x: number; y: number; text: { text: string } }>;
      }).floatingNumbers;

      // 1. Night 2 discovery cue near top of viewport must clear opaque onboarding slip (>= 204px screen Y)
      renderer.showFirstEncounterCue('paper_kite', 640, cam.scrollY + 40);
      const kiteCue = floating.find((f) => f.active && f.text.text === '纸鸢狙击 · 走位避弹');
      expect(kiteCue).toBeDefined();
      expect(kiteCue!.y - cam.scrollY).toBeGreaterThanOrEqual(204);

      // 2. Ink Wellspring burst near top of viewport must clear measured DOM WickBar (>= 164px screen Y)
      renderer.setOnboardingSlipVisible(false);
      const baseSnap = sim.getSnapshot();
      renderer.render(
        {
          ...baseSnap,
          night: 5,
          player: { ...baseSnap.player, x: 300, y: 260 },
          shockwaves: [
            { id: 9301, kind: 'ink_wellspring_burst', x: 640, y: cam.scrollY + 50, radius: 240, timer: 0.45, duration: 0.48, element: 'frost' },
          ],
        },
        1 / 60,
        [],
        null,
      );
      const wellBurst = floating.find((f) => f.active && f.text.text.includes('聚墨奔涌'));
      expect(wellBurst).toBeDefined();
      expect(wellBurst!.y - cam.scrollY).toBeGreaterThanOrEqual(162);

      // 3. Boss phase banner visible -> callout clears the phase banner ([152+54, 152+104] = [206, 256])
      const sim7 = new CombatSim({ seed: 'r202-boss-banner', night: PAPER_JUDGE_NIGHT, startingWeapons: [] });
      sim7.spawnBoss(PAPER_JUDGE_ID, 640, 420);
      const snap7 = sim7.getSnapshot();
      renderer.render(
        {
          ...snap7,
          night: PAPER_JUDGE_NIGHT,
          player: { ...snap7.player, x: 300, y: 260 },
          boss: { ...snap7.boss!, phase: 2, phaseTransitionTimer: 0.9 },
        },
        1 / 60,
        [],
        null,
      );
      renderer.showFirstEncounterCue('first_elite', 640, cam.scrollY + 40);
      const bossCue = floating.find((f) => f.active && f.text.text === '精英现身 · 留心词缀机制');
      expect(bossCue).toBeDefined();
      expect(bossCue!.y - cam.scrollY).toBeGreaterThanOrEqual(262);
    } finally {
      renderer.destroy();
    }
  });

  it('[R2-03 P1] Dual Talisman Lantern off-screen/clamped labels never overlap each other on the same edge', () => {
    const arena = getArenaMapConfig('bamboo_grove');
    const { scene } = createStubScene({ scrollX: 0, scrollY: 180 });
    const sim = new CombatSim({ seed: 'r203-dual-overlap', night: 8, arenaMapId: 'bamboo_grove', startingWeapons: [] });
    const renderer = new ArenaRenderer(scene, arena);
    try {
      renderer.resetTransientVfx(240, 540);
      const baseSnap = sim.getSnapshot();
      const snap: CombatSnapshot = {
        ...baseSnap,
        night: 8,
        player: { ...baseSnap.player, x: 240, y: 540 },
        enemies: [],
        hazards: [],
        midgameDualLanterns: {
          active: [
            { kind: 'breaker', x: 1560, y: 490, radius: 96, timeRemaining: 11, maxDuration: 14, chargeSec: 0, chargeRequired: 1.25, playerInside: false },
            { kind: 'clearer', x: 1580, y: 505, radius: 96, timeRemaining: 11, maxDuration: 14, chargeSec: 0, chargeRequired: 1.25, playerInside: false },
          ],
          litKind: null,
          clearerBuffRemaining: 0,
        },
      };
      renderer.render(snap, 1 / 60, [], null);

      const internal = renderer as unknown as {
        dualLanternBreakerLabel: { x: number; y: number; width: number; height: number; visible: boolean };
        dualLanternClearerLabel: { x: number; y: number; width: number; height: number; visible: boolean };
      };
      const b = internal.dualLanternBreakerLabel;
      const c = internal.dualLanternClearerLabel;
      expect(b.visible).toBe(true);
      expect(c.visible).toBe(true);
      const overlapX = Math.abs(b.x - c.x) < (b.width + c.width) * 0.5;
      const overlapY = Math.abs(b.y - c.y) < (b.height + c.height) * 0.5;
      expect(overlapX && overlapY).toBe(false);
    } finally {
      renderer.destroy();
    }
  });

  it('[R2-04 P1] direct player input & beacon SFX (playDash, playActionUnavailable, playFormationNodePlace, playWellspringSpawn) are not dropped when 14 regular voices are busy', () => {
    const env = createFakeAudioEnv();
    try {
      const voiceEndTimes = (env.audio as unknown as { voiceEndTimes: number[] }).voiceEndTimes;
      for (let i = 0; i < 14; i++) voiceEndTimes.push(8.5);

      env.resetCount();
      env.audio.playDash('lantern_bearer');
      expect(env.oscCount).toBeGreaterThan(0);

      env.resetCount();
      env.audio.playActionUnavailable();
      expect(env.oscCount).toBeGreaterThan(0);

      env.resetCount();
      env.audio.playFormationNodePlace(3);
      expect(env.oscCount).toBeGreaterThan(0);

      env.resetCount();
      env.audio.playWellspringSpawn();
      expect(env.oscCount).toBeGreaterThan(0);
    } finally {
      env.audio.destroy();
    }
  });

  it('[R2-05 P1] off-screen night_watchman & reflecting elites do not fire phantom tells or steal cooldowns from on-screen threats', () => {
    const env = createFakeAudioEnv();
    const sim = new CombatSim({ seed: 'r205-offscreen-audio', night: 10, arenaMapId: 'bamboo_grove', startingWeapons: [] });
    try {
      const snap = sim.getSnapshot();
      const player = { ...snap.player, x: 920, y: 540 };
      const offscreenWatchman = sim.spawnEnemy('night_watchman', 80, 80, { hpMult: 5 });
      const onscreenWatchman = sim.spawnEnemy('night_watchman', 1060, 540, { hpMult: 5 });
      offscreenWatchman.aiState = 'telegraph';
      onscreenWatchman.aiState = 'chase';

      // Frame 1: off-screen watchman enters telegraph (~950px away) -> MUST NOT fire phantom sound or burn 0.26s cooldown!
      env.resetCount();
      env.audio.handleMidLateEnemyTells([], [offscreenWatchman, onscreenWatchman], 'combat', 10, player);
      expect(env.oscCount).toBe(0);

      // Frame 2 (50ms later): on-screen watchman 140px from player enters telegraph -> MUST fire cleanly!
      env.advanceTime(0.05);
      onscreenWatchman.aiState = 'telegraph';
      env.resetCount();
      env.audio.handleMidLateEnemyTells([], [offscreenWatchman, onscreenWatchman], 'combat', 10, player);
      expect(env.oscCount).toBeGreaterThan(0);

      // Same for off-screen reflecting elite vs on-screen reflecting elite
      const offRef = sim.spawnEnemy('ink_spirit', 80, 80, { elite: true, affixes: ['reflecting'], hpMult: 10 });
      const onRef = sim.spawnEnemy('ink_spirit', 1050, 540, { elite: true, affixes: ['reflecting'], hpMult: 10 });
      offRef.reflectCooldown = 0;
      onRef.reflectCooldown = 0;
      (env.audio as unknown as {
        handleEliteAffixFeedback(e?: unknown, en?: unknown, p?: unknown, pl?: unknown): void;
      }).handleEliteAffixFeedback([], [offRef, onRef], 'combat', player);

      env.advanceTime(0.4);
      offRef.reflectCooldown = 1.5;
      env.resetCount();
      (env.audio as unknown as {
        handleEliteAffixFeedback(e?: unknown, en?: unknown, p?: unknown, pl?: unknown): void;
      }).handleEliteAffixFeedback([], [offRef, onRef], 'combat', player);
      expect(env.oscCount).toBe(0);

      env.advanceTime(0.05);
      onRef.reflectCooldown = 1.5;
      env.resetCount();
      (env.audio as unknown as {
        handleEliteAffixFeedback(e?: unknown, en?: unknown, p?: unknown, pl?: unknown): void;
      }).handleEliteAffixFeedback([], [offRef, onRef], 'combat', player);
      expect(env.oscCount).toBeGreaterThan(0);
    } finally {
      env.audio.destroy();
    }
  });
});
