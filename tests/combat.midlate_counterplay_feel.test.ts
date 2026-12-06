import { describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import { SynthAudio } from '../src/audio/SynthAudio';
import { CombatSim, DEFAULT_ARENA_CONFIG, type CombatSnapshot } from '../src/sim/combat';
import type { SimEvent } from '../src/sim/contracts';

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

function createStubGraphics() {
  const ops: Record<string, number> = {
    lineBetween: 0,
    fillTriangle: 0,
    fillPath: 0,
    strokePath: 0,
    arc: 0,
    fillCircle: 0,
    strokeCircle: 0,
    fillEllipse: 0,
    fillRoundedRect: 0,
  };
  const g: Record<string, unknown> = {
    ops,
    clear() {
      for (const k of Object.keys(ops)) ops[k] = 0;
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
    strokePath() { ops.strokePath++; return g; },
    fillPath() { ops.fillPath++; return g; },
    fillRect() { return g; },
    strokeRect() { return g; },
    fillRoundedRect() { ops.fillRoundedRect++; return g; },
    strokeRoundedRect() { return g; },
    fillCircle() { ops.fillCircle++; return g; },
    strokeCircle() { ops.strokeCircle++; return g; },
    fillEllipse() { ops.fillEllipse++; return g; },
    strokeEllipse() { return g; },
    fillPoints() { return g; },
    strokePoints() { return g; },
    fillTriangle() { ops.fillTriangle++; return g; },
    arc() { ops.arc++; return g; },
    lineBetween() { ops.lineBetween++; return g; },
    destroy() {},
  };
  return g;
}

function makeFluentProxy(base: Record<string, unknown>) {
  const proxy: Record<string, unknown> = new Proxy(base, {
    get(target, prop) {
      if (prop in target) return target[prop as string];
      if (typeof prop === 'string' && (prop.startsWith('set') || prop.startsWith('clear') || prop === 'destroy' || prop === 'add')) {
        return () => proxy;
      }
      return undefined;
    },
  });
  return proxy;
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
  const t: Record<string, unknown> = {
    x: 0,
    y: 0,
    text: initText,
    width: Math.max(40, initText.length * 10),
    height: 18,
    visible: true,
    alpha: 1,
    style,
    setOrigin() { return t; },
    setDepth() { return t; },
    setScrollFactor() { return t; },
    setPosition(x: number, y: number) { t.x = x; t.y = y; return t; },
    setText(s: string) { t.text = s; t.width = Math.max(40, s.length * 10); return t; },
    setColor(c: string) { style.color = c; return t; },
    setStroke(s: string, th?: number) {
      style.stroke = s;
      if (typeof th === 'number') style.strokeThickness = th;
      return t;
    },
    setFontSize(sz: string | number) { style.fontSize = String(sz); return t; },
    setScale() { return t; },
    setAlpha(a: number) { t.alpha = a; return t; },
    setVisible(v: boolean) { t.visible = v; return t; },
    setShadow() { return t; },
    setBackgroundColor() { return t; },
    setPadding() { return t; },
    setWordWrapWidth() { return t; },
    setAlign() { return t; },
    destroy() {},
  };
  return makeFluentProxy(t);
}

function createStubContainer() {
  return makeFluentProxy({
    x: 0,
    y: 0,
    visible: true,
    alpha: 1,
    setPosition(x: number, y: number) { this.x = x; this.y = y; return this; },
    setVisible(v: boolean) { this.visible = v; return this; },
    setAlpha(a: number) { this.alpha = a; return this; },
  });
}

function createStubScene(): Phaser.Scene {
  const texturesMap = new Set<string>();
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
        return {
          width: w,
          height: h,
          getContext() { return fakeCtx; },
          refresh() {},
        };
      },
      remove(key: string) { texturesMap.delete(key); },
    },
    add: {
      graphics() { return createStubGraphics(); },
      image(_x: number, _y: number, key?: string) { return createStubImage(key ?? ''); },
      tileSprite(_x: number, _y: number, _w: number, _h: number, key?: string) { return createStubImage(key ?? ''); },
      text(_x: number, _y: number, txt: string, st?: Record<string, unknown>) {
        return createStubText(txt, st);
      },
      container() { return createStubContainer(); },
      rectangle() { return createStubImage(); },
    },
    cameras: {
      main: {
        width: 1280,
        height: 720,
        scrollX: 0,
        scrollY: 0,
        zoom: 1,
        setBounds() {},
        setScroll(x: number, y: number) { this.scrollX = x; this.scrollY = y; },
        centerOn() {},
        setBackgroundColor() {},
        setZoom(z: number) { this.zoom = z; },
      },
    },
    scale: { width: 1280, height: 720 },
  };
  return scene as unknown as Phaser.Scene;
}

interface RecordedOsc {
  type: OscillatorType;
  freqSets: Array<{ value: number; time: number }>;
  startAt: number | null;
  stopAt: number | null;
}

function createFakeAudioEnv() {
  let currentTime = 3.0;
  const oscillators: RecordedOsc[] = [];
  const makeParam = (arr?: Array<{ value: number; time: number }>) => ({
    value: 0,
    setValueAtTime(v: number, t: number) {
      if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) {
        throw new Error(`Invalid AudioParam setValueAtTime(${v}, ${t})`);
      }
      arr?.push({ value: v, time: t });
    },
    exponentialRampToValueAtTime(v: number, t: number) {
      if (!Number.isFinite(v) || v <= 0 || !Number.isFinite(t) || t < 0) {
        throw new Error(`Invalid AudioParam exponentialRamp(${v}, ${t})`);
      }
      arr?.push({ value: v, time: t });
    },
    linearRampToValueAtTime(v: number, t: number) {
      if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) {
        throw new Error(`Invalid AudioParam linearRamp(${v}, ${t})`);
      }
      arr?.push({ value: v, time: t });
    },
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
    createBufferSource() {
      return {
        buffer: null,
        connect() {},
        disconnect() {},
        start(t: number) { if (!Number.isFinite(t) || t < 0) throw new Error(`Invalid buffer start ${t}`); },
        stop(t: number) { if (!Number.isFinite(t) || t < 0) throw new Error(`Invalid buffer stop ${t}`); },
      };
    },
    createOscillator() {
      const rec: RecordedOsc = { type: 'sine', freqSets: [], startAt: null, stopAt: null };
      oscillators.push(rec);
      return {
        get type() { return rec.type; },
        set type(v: OscillatorType) { rec.type = v; },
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
  return {
    audio,
    oscillators,
    setTime(t: number) { currentTime = t; },
    clear() { oscillators.length = 0; },
  };
}

describe('Mid/Late Counterplay Tactile Payoffs & Reflecting-Elite Readability', () => {
  it('renders N4-N7 reflecting 3-segment charge ring with zero earcut and fires rising-edge 反弹 bounce cue on reflectCooldown', () => {
    const scene = createStubScene();
    const sim = new CombatSim({ seed: 'n5-reflect-ring-v1', night: 5, startingWeapons: [] });
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    try {
      const internal = renderer as unknown as {
        hazardGraphics: { ops: Record<string, number> };
        floatingNumbers: Array<{ active: boolean; text: { text: string; style: { color?: string; stroke?: string } } }>;
      };

      const plainElite = sim.spawnEnemy('ink_spirit', 780, 540, { elite: true, affixes: ['swift'], hpMult: 20 });
      const baseSnap = sim.getSnapshot();
      renderer.render({ ...baseSnap, night: 5, enemies: [plainElite], hazards: [], shockwaves: [] }, 0.016, [], null);
      const plainStroke = internal.hazardGraphics.ops.strokePath;

      const reflectElite = sim.spawnEnemy('ink_spirit', 780, 540, { elite: true, affixes: ['reflecting'], hpMult: 20 });
      reflectElite.reflectHitCount = 2;
      reflectElite.reflectCooldown = 0;
      reflectElite.reflectSilenceTimer = 2.0; // must NOT draw jade silence before N8
      renderer.render({ ...baseSnap, night: 5, enemies: [reflectElite], hazards: [], shockwaves: [] }, 0.016, [], null);
      // 3-segment charge ring + outer warn ring drawn on N5 with ZERO earcut
      expect(internal.hazardGraphics.ops.strokePath).toBeGreaterThan(plainStroke);
      expect(internal.hazardGraphics.ops.fillPath).toBe(0);
      expect(internal.hazardGraphics.ops.fillCircle).toBe(0);
      expect(internal.hazardGraphics.ops.arc).toBe(0);

      // Rising edge reflectCooldown 0 -> 1.5 triggers '反弹' micro-callout (bypasses showDamageNumbers)
      renderer.setShowDamageNumbers(false);
      reflectElite.reflectHitCount = 0;
      reflectElite.reflectCooldown = 1.5;
      renderer.render({ ...baseSnap, night: 5, enemies: [reflectElite], hazards: [], shockwaves: [] }, 0.016, [], null);
      const bounceCallouts = internal.floatingNumbers.filter((f) => f.active && f.text.text === '反弹');
      expect(bounceCallouts).toHaveLength(1);
      expect(bounceCallouts[0]!.text.style.color).toBe('#5E2C12');
      expect(bounceCallouts[0]!.text.style.stroke).toBe('#F8F4EA');

      // Decaying cooldown (1.5 -> 1.1) must NOT re-trigger
      reflectElite.reflectCooldown = 1.1;
      renderer.render({ ...baseSnap, night: 5, enemies: [reflectElite], hazards: [], shockwaves: [] }, 0.4, [], null);
      expect(internal.floatingNumbers.filter((f) => f.active && f.text.text === '反弹')).toHaveLength(1);

      // Returning to 0 then rising again after >= 0.35s triggers cleanly
      reflectElite.reflectCooldown = 0;
      renderer.render({ ...baseSnap, night: 5, enemies: [reflectElite], hazards: [], shockwaves: [] }, 0.4, [], null);
      reflectElite.reflectCooldown = 1.5;
      renderer.render({ ...baseSnap, night: 5, enemies: [reflectElite], hazards: [], shockwaves: [] }, 0.016, [], null);
      expect(internal.floatingNumbers.filter((f) => f.active && f.text.text === '反弹').length).toBeGreaterThanOrEqual(1);
    } finally {
      renderer.destroy();
    }
  });

  it('triggers one-shot counterplay shockwave callouts, preserves zero trauma for counter_blast/reflect_silenced, fires dual-lantern/formation payoffs, and deduplicates N8+ cues', () => {
    const scene = createStubScene();
    const sim = new CombatSim({ seed: 'n8-counterplay-payoffs-v1', night: 8, startingWeapons: [] });
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    try {
      const internal = renderer as unknown as {
        fxGraphics: { ops: Record<string, number> };
        trauma: number;
        floatingNumbers: Array<{ active: boolean; text: { text: string; style: { color?: string; stroke?: string } } }>;
      };
      const baseSnap = sim.getSnapshot();
      renderer.setShowDamageNumbers(false);

      // 1) lantern_counter_blast & reflect_silenced -> callouts WITH ZERO trauma & zero earcut
      const snapSw1: CombatSnapshot = {
        ...baseSnap,
        night: 8,
        enemies: [],
        hazards: [],
        shockwaves: [
          { id: 8101, kind: 'lantern_counter_blast', x: 640, y: 520, radius: 135, timer: 0.36, duration: 0.42, element: 'ember' },
          { id: 8102, kind: 'reflect_silenced', x: 880, y: 520, radius: 56, timer: 0.30, duration: 0.34, element: 'frost' },
        ],
      };
      renderer.render(snapSw1, 0.016, [], null);
      expect(internal.trauma).toBe(0);
      expect(internal.fxGraphics.ops.fillPath).toBe(0);
      expect(internal.fxGraphics.ops.arc).toBe(0);
      const activeTexts1 = internal.floatingNumbers.filter((f) => f.active).map((f) => f.text.text);
      expect(activeTexts1).toContain('借火清场');
      expect(activeTexts1).toContain('成牌破反');

      // Re-rendering same shockwave IDs next frame must NOT duplicate callouts
      renderer.render(snapSw1, 0.5, [], null);
      expect(internal.floatingNumbers.filter((f) => f.active && f.text.text === '借火清场')).toHaveLength(1);
      expect(internal.floatingNumbers.filter((f) => f.active && f.text.text === '成牌破反')).toHaveLength(1);

      // 2) dual_lantern_breaker & dual_lantern_clearer -> callouts + trauma > 0 + #F8F4EA stroke
      const snapSw2: CombatSnapshot = {
        ...baseSnap,
        night: 8,
        enemies: [],
        hazards: [],
        shockwaves: [
          { id: 8201, kind: 'dual_lantern_breaker', x: 620, y: 500, radius: 300, timer: 0.45, duration: 0.48, element: 'ember' },
          { id: 8202, kind: 'dual_lantern_clearer', x: 960, y: 500, radius: 340, timer: 0.45, duration: 0.48, element: 'frost' },
        ],
      };
      renderer.render(snapSw2, 0.016, [], null);
      expect(internal.trauma).toBeGreaterThan(0);
      const activeTexts2 = internal.floatingNumbers.filter((f) => f.active).map((f) => f.text.text);
      expect(activeTexts2).toContain('破军点亮 · 破盾破反');
      expect(activeTexts2).toContain('清街点亮 · 清弹回闪');

      // 3) formation_detonated SimEvent parity -> 三才阵爆 + trauma
      renderer.resetTransientVfx(baseSnap.player.x, baseSnap.player.y);
      const detEvents: SimEvent[] = [
        { type: 'formation_detonated', tick: 120, nodeCount: 3, enemiesHit: 4, x: 760, y: 540, element: 'frost' },
      ];
      renderer.onSimEvents(detEvents);
      expect(internal.trauma).toBeGreaterThan(0);
      const formLabels = internal.floatingNumbers.filter((f) => f.active && f.text.text === '三才阵爆');
      expect(formLabels).toHaveLength(1);
      expect(formLabels[0]!.text.style.color).toBe('#1B5E53');
      expect(formLabels[0]!.text.style.stroke).toBe('#F8F4EA');

      // 4) N8+ FirstEncounterCueKind bitmask deduplication, resetTransientVfx persistence, resetFirstEncounterCues re-arm
      expect(renderer.showFirstEncounterCue('reflecting_elite_n8', 650, 520)).toBe(true);
      expect(renderer.showFirstEncounterCue('reflecting_elite_n8', 650, 520)).toBe(false);
      expect(renderer.showFirstEncounterCue('lantern_ghost_counter_n8', 850, 520)).toBe(true);
      expect(renderer.showFirstEncounterCue('lantern_ghost_counter_n8', 850, 520)).toBe(false);
      for (const fn of internal.floatingNumbers.filter((f) => f.active)) {
        expect((fn.text.style.color ?? '').toLowerCase()).not.toBe('#c8412d');
        expect(fn.text.style.stroke).toBe('#F8F4EA');
      }

      renderer.resetTransientVfx(baseSnap.player.x, baseSnap.player.y);
      expect(renderer.showFirstEncounterCue('reflecting_elite_n8', 650, 520)).toBe(false);
      expect(renderer.showFirstEncounterCue('lantern_ghost_counter_n8', 850, 520)).toBe(false);

      renderer.resetFirstEncounterCues();
      expect(renderer.showFirstEncounterCue('reflecting_elite_n8', 650, 520)).toBe(true);
      expect(renderer.showFirstEncounterCue('lantern_ghost_counter_n8', 850, 520)).toBe(true);
    } finally {
      renderer.destroy();
    }
  });

  it('SynthAudio plays reflecting charge/counter-shot cues, player_died defeat bell, honors rate limits, 14-voice cap without burning cooldown, and NaN guards', () => {
    const env = createFakeAudioEnv();
    const sim = new CombatSim({ seed: 'audio-reflect-defeat-v1', night: 8, startingWeapons: [] });
    try {
      const elite = sim.spawnEnemy('ink_spirit', 780, 540, { elite: true, affixes: ['reflecting'], hpMult: 20 });
      elite.reflectHitCount = 1;
      elite.reflectCooldown = 0;
      elite.reflectSilenceTimer = 0;

      // Baseline frame (hits = 1 -> no cue)
      env.audio.handleEliteAffixFeedback([], [elite], 'combat');
      expect(env.oscillators.length).toBe(0);

      // Rising edge hits 1 -> 2 (unsilenced) plays playReflectChargeWarn
      elite.reflectHitCount = 2;
      env.audio.handleEliteAffixFeedback([], [elite], 'combat');
      expect(env.oscillators.length).toBe(2);
      expect(env.oscillators[0]!.freqSets[0]?.value).toBeCloseTo(1046.5, 1);
      for (const o of env.oscillators) expect(o.startAt!).toBeLessThan(o.stopAt!);

      // Suppressed when silenced
      env.clear();
      env.setTime(4.0);
      elite.reflectHitCount = 1;
      env.audio.handleEliteAffixFeedback([], [elite], 'combat');
      elite.reflectHitCount = 2;
      elite.reflectSilenceTimer = 2.0;
      env.audio.handleEliteAffixFeedback([], [elite], 'combat');
      expect(env.oscillators.length).toBe(0);

      // Rising edge reflectCooldown 0 -> 1.5 plays playReflectCounterShot (priority over charge warn)
      env.clear();
      env.setTime(4.5);
      elite.reflectSilenceTimer = 0;
      elite.reflectHitCount = 0;
      elite.reflectCooldown = 1.5;
      env.audio.handleEliteAffixFeedback([], [elite], 'combat');
      expect(env.oscillators.length).toBe(2);
      expect(env.oscillators[0]!.freqSets[0]?.value).toBeCloseTo(1318.5, 1);
      for (const o of env.oscillators) expect(o.startAt!).toBeLessThan(o.stopAt!);

      // player_died event plays playPlayerDefeat and suppresses same-tick player_damaged hurt
      env.clear();
      env.setTime(5.5);
      env.audio.handleEvents([
        { type: 'player_damaged', tick: 10, amount: 25, dodged: false, hpAfter: 0 },
        { type: 'player_died', tick: 10, night: 8 },
      ]);
      expect(env.oscillators.length).toBe(2);
      expect(env.oscillators[0]!.freqSets[0]?.value).toBeCloseTo(220.0, 1);
      for (const o of env.oscillators) expect(o.startAt!).toBeLessThan(o.stopAt!);

      // Rate-limited within 0.60s
      env.clear();
      env.setTime(5.8);
      env.audio.playPlayerDefeat();
      expect(env.oscillators.length).toBe(0);

      // 14-voice cap: non-priority reflect cues suppress WITHOUT burning cooldown, while critical playPlayerDefeat bypasses cap
      env.audio.resetTransient();
      env.clear();
      env.setTime(7.0);
      const audioInternal = env.audio as unknown as { voiceEndTimes: number[] };
      audioInternal.voiceEndTimes = Array.from({ length: 14 }, () => 7.04);
      env.audio.playReflectChargeWarn();
      env.audio.playReflectCounterShot();
      expect(env.oscillators.length).toBe(0);
      env.audio.playPlayerDefeat();
      expect(env.oscillators.length).toBe(2);
      env.clear();
      env.setTime(7.05); // 0.05s later (< 0.18s / 0.24s) -> both capped reflect cues fire immediately because cap did not burn cooldown
      env.audio.playReflectChargeWarn();
      env.audio.playReflectCounterShot();
      expect(env.oscillators.length).toBe(4);

      // Non-finite / negative clock safely no-ops
      env.clear();
      env.setTime(Number.NaN);
      env.audio.playReflectChargeWarn();
      env.audio.playReflectCounterShot();
      env.audio.playPlayerDefeat();
      env.setTime(-1);
      env.audio.playPlayerDefeat();
      expect(env.oscillators.length).toBe(0);
    } finally {
      env.audio.destroy();
    }
  });
});
