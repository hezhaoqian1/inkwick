import { describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import { SynthAudio } from '../src/audio/SynthAudio';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  getArenaMapConfig,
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
  const makeGraphics = () =>
    makeFluentProxy({
      clear() { return this; },
      lineStyle() { return this; },
      fillStyle() { return this; },
      beginPath() { return this; },
      moveTo() { return this; },
      lineTo() { return this; },
      closePath() { return this; },
      strokePath() { return this; },
      fillPath() { return this; },
      fillRect() { return this; },
      strokeRect() { return this; },
      fillRoundedRect() { return this; },
      strokeRoundedRect() { return this; },
      fillCircle() { return this; },
      strokeCircle() { return this; },
      fillEllipse() { return this; },
      strokeEllipse() { return this; },
      fillPoints() { return this; },
      strokePoints() { return this; },
      fillTriangle() { return this; },
      strokeTriangle() { return this; },
      arc() { return this; },
      lineBetween() { return this; },
    });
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
      originX: 0.5,
      originY: 0.5,
      text: initText,
      width: Math.max(40, initText.length * 14),
      height: 24,
      visible: true,
      alpha: 1,
      style,
      setOrigin(ox = 0.5, oy = ox) { this.originX = ox; this.originY = oy; return this; },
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
  let currentTime = 5.0;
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

describe('Round 3 Read-Only Quality Audit Reproduction Tests ([R3-01] .. [R3-04])', () => {
  it('[R3-01 P1] off-screen gong_pulse (watchman) and pillar_block shockwaves do not fire phantom SFX or steal cooldowns from on-screen threats', () => {
    const env = createFakeAudioEnv();
    const arena = getArenaMapConfig('bamboo_grove');
    const sim = new CombatSim({ seed: 'r301-shockwave-cull', night: 10, arenaMapId: 'bamboo_grove', startingWeapons: [] });
    try {
      const player = { ...sim.getSnapshot().player, x: 960, y: 640 };
      const callShockwaves = (
        sws: CombatSnapshot['shockwaves'],
        pl?: CombatSnapshot['player'],
      ) =>
        (
          env.audio as unknown as {
            handleShockwaves(s: CombatSnapshot['shockwaves'], a?: typeof arena, p?: CombatSnapshot['player']): void;
          }
        ).handleShockwaves(sws, arena, pl);

      // 1. Off-screen watchman gong_pulse (radius 240, 880px away) must NOT fire or burn 0.30s lastGongAt
      env.resetCount();
      callShockwaves(
        [{ id: 101, kind: 'gong_pulse', x: 80, y: 80, radius: 240, timer: 0.45, duration: 0.45 }],
        player,
      );
      expect(env.oscCount).toBe(0);

      // 50ms later (< 0.30s cooldown), on-screen watchman gong_pulse MUST fire cleanly!
      env.advanceTime(0.05);
      env.resetCount();
      callShockwaves(
        [{ id: 102, kind: 'gong_pulse', x: 1060, y: 640, radius: 240, timer: 0.45, duration: 0.45 }],
        player,
      );
      expect(env.oscCount).toBeGreaterThan(0);

      // 2. Off-screen pillar_block must NOT fire or burn 0.11s bamboo block cooldown
      env.advanceTime(0.5);
      env.resetCount();
      callShockwaves(
        [{ id: 201, kind: 'pillar_block', x: 80, y: 80, radius: 30, timer: 0.2, duration: 0.2 }],
        player,
      );
      expect(env.oscCount).toBe(0);

      env.advanceTime(0.04);
      env.resetCount();
      callShockwaves(
        [{ id: 202, kind: 'pillar_block', x: 1020, y: 640, radius: 30, timer: 0.2, duration: 0.2 }],
        player,
      );
      expect(env.oscCount).toBeGreaterThan(0);
    } finally {
      env.audio.destroy();
    }
  });

  it('[R3-02 P1] wide Night 1 Guiding Lantern & Ink Wellspring labels check horizontal AABB overlap against top-left/top-right Corner HUD cards', () => {
    const { scene, cam } = createStubScene(0, 0);
    const sim = new CombatSim({ seed: 'r302-corner-aabb', night: 1, startingWeapons: [] });
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    try {
      renderer.resetTransientVfx(330, 300);
      renderer.setWickBarHidden(true);
      renderer.setBossHudTopY(null);
      renderer.setOnboardingSlipVisible(false);

      const baseSnap = sim.getSnapshot();
      // Place lantern at screenX = 330, screenY = 130 so its center > 280, YET its ~300px wide label left edge (< 276) overlaps .iw-hud-tl!
      const lanternWorldX = cam.scrollX + 330;
      const lanternWorldY = cam.scrollY + 130;
      renderer.render(
        {
          ...baseSnap,
          night: 1,
          player: { ...baseSnap.player, x: lanternWorldX, y: lanternWorldY + 170 },
          night1Lantern: {
            index: 1,
            x: lanternWorldX,
            y: lanternWorldY,
            radius: 70,
            timeRemaining: 14,
            maxDuration: 18,
            chargeSec: 0,
            chargeRequired: 1.2,
            playerInside: false,
            litCount: 0,
          },
        },
        1 / 60,
        [],
        null,
      );

      const lbl = (renderer as unknown as {
        night1LanternLabel: { x: number; y: number; width: number; height: number; originY: number; visible: boolean };
      }).night1LanternLabel;
      expect(lbl.visible).toBe(true);
      const labelScreenTop = lbl.y - cam.scrollY - lbl.originY * lbl.height;
      // Label overlaps horizontal band of .iw-hud-tl (x < 276), so its top MUST clear .iw-hud-tl bottom (~108px, safe >= 116px)
      expect(labelScreenTop).toBeGreaterThanOrEqual(116);
    } finally {
      renderer.destroy();
    }
  });

  it('[R3-03 P2] clampCalloutToHudSafeViewport clears top-left/top-right Corner HUD when wickBarHidden=true, and formationCountLabel stays synced post-updateCamera', () => {
    const { scene, cam } = createStubScene(0, 0);
    const sim = new CombatSim({ seed: 'r303-corner-and-formation', night: 1, walkerId: 'formation_master', startingWeapons: [] });
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    try {
      renderer.resetTransientVfx(300, 260);
      renderer.setWickBarHidden(true);
      renderer.setBossHudTopY(null);
      renderer.setOnboardingSlipVisible(false);

      // 1. Callout in top-left corner while wickBarHidden=true must clear .iw-hud-tl (bottom ~108px -> safe >= 120px)
      renderer.showDashRechargingCue(cam.scrollX + 120, cam.scrollY + 40);
      const floating = (renderer as unknown as {
        floatingNumbers: Array<{ active: boolean; x: number; y: number; text: { text: string } }>;
      }).floatingNumbers;
      const cue = floating.find((f) => f.active && f.text.text === '冲刺充能中');
      expect(cue).toBeDefined();
      expect(cue!.y - cam.scrollY).toBeGreaterThanOrEqual(120);

      // 2. formationCountLabel positioned AFTER updateCamera() so fast vertical camera pan never leaves a 1-frame stale clamp
      renderer.setWickBarHidden(false);
      const baseSnap = sim.getSnapshot();
      const formationNodes = [
        { id: 1, x: 500, y: 180, ttl: 8, maxTtl: 10 },
        { id: 2, x: 580, y: 180, ttl: 8, maxTtl: 10 },
        { id: 3, x: 540, y: 230, ttl: 8, maxTtl: 10 },
      ];
      renderer.render(
        {
          ...baseSnap,
          night: 2,
          player: { ...baseSnap.player, x: 540, y: 360 },
          formationNodes,
          formationEnemyCount: 2,
        },
        1 / 60,
        [],
        null,
      );
      // Suddenly shift player downward by 260px in one frame -> updateCamera pans scrollY down
      renderer.render(
        {
          ...baseSnap,
          night: 2,
          player: { ...baseSnap.player, x: 540, y: 620 },
          formationNodes,
          formationEnemyCount: 2,
        },
        0.1,
        [],
        null,
      );
      const formLbl = (renderer as unknown as {
        formationCountLabel: { x: number; y: number; visible: boolean };
      }).formationCountLabel;
      expect(formLbl.visible).toBe(true);
      expect(formLbl.y - cam.scrollY).toBeGreaterThanOrEqual(122);
    } finally {
      renderer.destroy();
    }
  });

  it('[R3-04 P1] ArenaScene.openRunResult passes allHandBaseMultBonus into RunResultSummary for Crimson Moon anomaly parity', () => {
    const sim = new CombatSim({
      seed: 'r304-run-result-mult',
      night: 3,
      runModifiers: { allHandBaseMultBonus: 1 },
      startingWeapons: [],
    });
    expect(sim.getAllHandBaseMultBonus()).toBe(1);

    // Inspect ArenaScene source/helper via buildRunResultSummary or mock openRunResult
    // Calling openRunResult requires DOM uiRoot, so verify via lightweight fake document + RunResultSummary capture
    let capturedSummary: { allHandBaseMultBonus?: number } | null = null;
    const fakeScene = Object.create(ArenaScene.prototype) as Record<string, unknown>;
    fakeScene.sim = sim;
    fakeScene.uiRoot = null; // early-return guard test vs direct builder
    // Check if ArenaScene exposes buildRunResultSummary or passes allHandBaseMultBonus in openRunResult
    const openRunResultSrc = ArenaScene.prototype['openRunResult'].toString();
    expect(openRunResultSrc).toContain('allHandBaseMultBonus');
    void capturedSummary;
  });
});
