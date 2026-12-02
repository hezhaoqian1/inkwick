import { describe, expect, it, vi } from 'vitest';
import { SynthAudio } from '../src/audio';
import type { SimEvent, WalkerId } from '../src/sim/contracts';
import { CombatSim, DEFAULT_ARENA_CONFIG } from '../src/sim/combat';

vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    BlendModes: {
      ADD: 1,
    },
  },
}));

import {
  ALL_WALKER_VISUAL_IDS,
  generateInkTextures,
  getWalkerTextureKey,
  getWalkerVisualStyle,
  TEXTURE_KEYS,
  WALKER_VISUAL_STYLES,
} from '../src/render/InkTextures';
import { ArenaRenderer } from '../src/render/ArenaRenderer';

const EXPECTED_WALKERS: readonly WalkerId[] = [
  'lantern_bearer',
  'book_burner',
  'frost_wanderer',
  'thunder_disciple',
  'faceless_actor',
  'gambler',
  'formation_master',
] as const;

function isDangerRedColor(hex: number): boolean {
  const r = (hex >> 16) & 0xff;
  const g = (hex >> 8) & 0xff;
  const b = hex & 0xff;
  // Danger vermilion/crimson band reserved for enemy bullets & telegraphs (#C8412D / #E04832)
  return r >= 180 && g <= 115 && b <= 95;
}

function createNoopCanvasContext() {
  const gradient = { addColorStop() {} };
  return {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    clearRect() {},
    fillRect() {},
    strokeRect() {},
    roundRect() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    ellipse() {},
    quadraticCurveTo() {},
    bezierCurveTo() {},
    fill() {},
    stroke() {},
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    scale() {},
    clip() {},
    fillText() {},
    setLineDash() {},
    createRadialGradient() {
      return gradient;
    },
    createLinearGradient() {
      return gradient;
    },
  };
}

function createStubSceneWithTextures() {
  const createdTextures = new Map<string, { w: number; h: number }>();

  const makeImage = (x: number, y: number, key: string) => {
    const img = {
      x,
      y,
      depth: 0,
      visible: true,
      alpha: 1,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      tint: 0xffffff,
      isTinted: false,
      tintFill: false,
      texture: { key },
      setOrigin() {
        return img;
      },
      setDepth(d?: number) {
        if (typeof d === 'number') img.depth = d;
        return img;
      },
      setBlendMode() {
        return img;
      },
      setScale(sx: number, sy?: number) {
        img.scaleX = sx;
        img.scaleY = sy ?? sx;
        return img;
      },
      setAlpha(a: number) {
        img.alpha = a;
        return img;
      },
      setVisible(v: boolean) {
        img.visible = v;
        return img;
      },
      setDisplaySize() {
        return img;
      },
      setScrollFactor() {
        return img;
      },
      setPosition(nx: number, ny: number) {
        img.x = nx;
        img.y = ny;
        return img;
      },
      setRotation(r: number) {
        img.rotation = r;
        return img;
      },
      setTint(t: number) {
        img.tint = t;
        img.isTinted = true;
        img.tintFill = false;
        return img;
      },
      setTintFill(t: number) {
        img.tint = t;
        img.isTinted = true;
        img.tintFill = true;
        return img;
      },
      clearTint() {
        img.tint = 0xffffff;
        img.isTinted = false;
        img.tintFill = false;
        return img;
      },
      setTexture(k: string) {
        img.texture = { key: k };
        return img;
      },
      destroy() {},
    };
    return img;
  };

  const makeGraphics = () => {
    const ops = {
      fillRect: 0,
      fillCircle: 0,
      strokeCircle: 0,
      fillTriangle: 0,
      lineBetween: 0,
      arc: 0,
      strokePath: 0,
    };
    const g = {
      ops,
      depth: 0,
      visible: true,
      clear() {
        for (const k of Object.keys(ops) as Array<keyof typeof ops>) ops[k] = 0;
        return g;
      },
      setDepth(d?: number) {
        if (typeof d === 'number') g.depth = d;
        return g;
      },
      setScrollFactor() {
        return g;
      },
      setVisible(v: boolean) {
        g.visible = v;
        return g;
      },
      fillStyle() {
        return g;
      },
      fillRect() {
        ops.fillRect += 1;
        return g;
      },
      fillRoundedRect() {
        ops.fillRect += 1;
        return g;
      },
      fillCircle() {
        ops.fillCircle += 1;
        return g;
      },
      fillEllipse() {
        return g;
      },
      fillTriangle() {
        ops.fillTriangle += 1;
        return g;
      },
      lineStyle() {
        return g;
      },
      strokeRect() {
        return g;
      },
      strokeRoundedRect() {
        return g;
      },
      strokeCircle() {
        ops.strokeCircle += 1;
        return g;
      },
      lineBetween() {
        ops.lineBetween += 1;
        return g;
      },
      beginPath() {
        return g;
      },
      moveTo() {
        return g;
      },
      lineTo() {
        return g;
      },
      arc() {
        ops.arc += 1;
        return g;
      },
      closePath() {
        return g;
      },
      strokePath() {
        ops.strokePath += 1;
        return g;
      },
      fillPath() {
        return g;
      },
      destroy() {},
    };
    return g;
  };

  const makeText = (x: number, y: number, text: string) => {
    const t = {
      x,
      y,
      text,
      visible: true,
      alpha: 1,
      width: text.length * 10,
      setText(v: string) {
        t.text = v;
        return t;
      },
      setColor() {
        return t;
      },
      setStroke() {
        return t;
      },
      setFontFamily() {
        return t;
      },
      setFontSize() {
        return t;
      },
      setOrigin() {
        return t;
      },
      setDepth() {
        return t;
      },
      setScrollFactor() {
        return t;
      },
      setVisible(v: boolean) {
        t.visible = v;
        return t;
      },
      setPosition(nx: number, ny: number) {
        t.x = nx;
        t.y = ny;
        return t;
      },
      setScale() {
        return t;
      },
      setAlpha(a: number) {
        t.alpha = a;
        return t;
      },
      setResolution() {
        return t;
      },
      destroy() {},
    };
    return t;
  };

  const makeContainer = (x: number, y: number) => {
    const c = {
      x,
      y,
      visible: true,
      setScrollFactor() {
        return c;
      },
      setDepth() {
        return c;
      },
      setVisible(v: boolean) {
        c.visible = v;
        return c;
      },
      setPosition(nx: number, ny: number) {
        c.x = nx;
        c.y = ny;
        return c;
      },
      setRotation() {
        return c;
      },
      setY(ny: number) {
        c.y = ny;
        return c;
      },
      setAlpha() {
        return c;
      },
      setScale() {
        return c;
      },
      add() {
        return c;
      },
      destroy() {},
    };
    return c;
  };

  const scene = {
    scale: { width: 1280, height: 720 },
    cameras: {
      main: {
        width: 1280,
        height: 720,
        scrollX: 0,
        scrollY: 0,
        setBounds() {},
      },
    },
    textures: {
      exists(key: string) {
        return createdTextures.has(key);
      },
      createCanvas(key: string, width: number, height: number) {
        createdTextures.set(key, { w: width, h: height });
        const ctx = createNoopCanvasContext();
        return {
          getContext: () => ctx,
          refresh() {},
        };
      },
    },
    add: {
      rectangle: () => ({
        setDepth() {
          return this;
        },
        destroy() {},
      }),
      tileSprite: () => ({
        setDepth() {
          return this;
        },
        destroy() {},
      }),
      graphics: () => makeGraphics(),
      image: (x: number, y: number, key: string) => makeImage(x, y, key),
      text: (x: number, y: number, txt: string) => makeText(x, y, txt),
      container: (x: number, y: number) => makeContainer(x, y),
    },
  };

  return { scene, createdTextures };
}

describe('7-Walker arena visual identity (InkTextures + ArenaRenderer)', () => {
  it('defines unique texture keys, unique visual palettes, and zero danger-red halos for all 7 WalkerIds', () => {
    expect(ALL_WALKER_VISUAL_IDS).toEqual(EXPECTED_WALKERS);

    const textureKeys = new Set<string>();
    const glowTints = new Set<number>();
    const afterimageTints = new Set<number>();
    const ambientColors = new Set<number>();
    const motifs = new Set<string>();

    for (const id of EXPECTED_WALKERS) {
      const key = getWalkerTextureKey(id);
      const style = getWalkerVisualStyle(id);

      expect(key).toBe(style.textureKey);
      expect(WALKER_VISUAL_STYLES[id]).toBe(style);
      expect(key.length).toBeGreaterThan(0);

      textureKeys.add(key);
      glowTints.add(style.glowTint);
      afterimageTints.add(style.afterimageTint);
      ambientColors.add(style.ambientColor);
      motifs.add(style.ambientMotif);

      // ART_UI_DIRECTION.md §7: zero danger red/crimson outer glows or halos on player walkers
      expect(isDangerRedColor(style.glowTint)).toBe(false);
      expect(isDangerRedColor(style.afterimageTint)).toBe(false);
      expect(isDangerRedColor(style.ambientColor)).toBe(false);
    }

    expect(textureKeys.size).toBe(7);
    expect(glowTints.size).toBe(7);
    expect(afterimageTints.size).toBe(7);
    expect(ambientColors.size).toBe(7);
    expect(motifs.size).toBe(7);

    // Lantern Bearer preserves PLAYER_LANTERN key; Book Burner uses §7-safe warm amber gold glow
    expect(getWalkerTextureKey('lantern_bearer')).toBe(TEXTURE_KEYS.PLAYER_LANTERN);
    expect(getWalkerVisualStyle('book_burner').glowTint).toBe(0xe8a656);

    // Safe runtime fallback on unexpected walker id
    expect(getWalkerTextureKey('unknown_walker' as WalkerId)).toBe(
      TEXTURE_KEYS.PLAYER_LANTERN,
    );
    expect(getWalkerVisualStyle('unknown_walker' as WalkerId).walkerId).toBe(
      'lantern_bearer',
    );
  });

  it('procedurally generates all 6 walker textures and neutral player glow idempotently', () => {
    const { scene, createdTextures } = createStubSceneWithTextures();
    generateInkTextures(scene as unknown as import('phaser').Scene);

    for (const id of EXPECTED_WALKERS) {
      const key = getWalkerTextureKey(id);
      expect(createdTextures.has(key)).toBe(true);
      expect(createdTextures.get(key)).toEqual({ w: 64, h: 64 });
    }
    expect(createdTextures.has(TEXTURE_KEYS.PLAYER_WALKER_GLOW)).toBe(true);
    expect(createdTextures.get(TEXTURE_KEYS.PLAYER_WALKER_GLOW)).toEqual({
      w: 192,
      h: 192,
    });

    const countBefore = createdTextures.size;
    generateInkTextures(scene as unknown as import('phaser').Scene);
    expect(createdTextures.size).toBe(countBefore);
  });

  it('switches ArenaRenderer player texture, glow tint, and dash afterimage style cleanly across all 6 walkers', () => {
    const { scene } = createStubSceneWithTextures();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );

    const internal = renderer as unknown as {
      playerSprite: { texture: { key: string } };
      playerLanternGlow: { texture: { key: string }; tint: number };
      afterimagePool: Array<{
        active: boolean;
        sprite: { texture: { key: string }; tint: number; visible: boolean };
      }>;
    };

    expect(internal.playerLanternGlow.texture.key).toBe(
      TEXTURE_KEYS.PLAYER_WALKER_GLOW,
    );

    for (const walkerId of EXPECTED_WALKERS) {
      const sim = new CombatSim({
        seed: `walker-vis-${walkerId}`,
        walkerId,
      });
      // Step with dash so an afterimage spawns using the walker's silhouette & tint
      sim.step({ moveX: 1, moveY: 0, dash: true });
      const snap = sim.getSnapshot();

      renderer.resetTransientVfx(snap.player.x, snap.player.y);
      renderer.render(snap, 1 / 60, [], null);

      const expectedStyle = getWalkerVisualStyle(walkerId);
      expect(internal.playerSprite.texture.key).toBe(expectedStyle.textureKey);
      expect(internal.playerLanternGlow.tint).toBe(expectedStyle.glowTint);

      const activeAfterimages = internal.afterimagePool.filter((a) => a.active);
      expect(activeAfterimages.length).toBeGreaterThanOrEqual(1);
      expect(activeAfterimages[0].sprite.texture.key).toBe(
        expectedStyle.textureKey,
      );
      expect(activeAfterimages[0].sprite.tint).toBe(
        expectedStyle.afterimageTint,
      );
    }

    renderer.destroy();
  });

  it('renders distinct zero-earcut dash launch sigils & directional wakes for all 7 walkers and resets cleanly', () => {
    const { scene } = createStubSceneWithTextures();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    try {
      const internal = renderer as unknown as {
        diegeticGraphics: { ops: Record<string, number> };
        walkerDashBurstTimer: number;
      };

      for (const walkerId of EXPECTED_WALKERS) {
        const sim = new CombatSim({ seed: `walker-dash-vfx-${walkerId}`, walkerId });
        const snapInit = sim.getSnapshot();
        renderer.resetTransientVfx(snapInit.player.x, snapInit.player.y);
        renderer.render(snapInit, 1 / 60, [], null);

        // Trigger real dash event & advance 2 ticks so player displaces from dash origin
        sim.step({ moveX: 1, moveY: 0, dash: true });
        const events = sim.events.drain();
        sim.step({ moveX: 1, moveY: 0, dash: false });
        const snapDash = sim.getSnapshot();

        // 1) Render WITH active walker dash burst
        renderer.onSimEvents(events, snapDash.boss);
        expect(internal.walkerDashBurstTimer).toBeGreaterThan(0);
        renderer.render(snapDash, 1 / 60, [], null);
        const burstOps = { ...internal.diegeticGraphics.ops };
        const burstTotal = burstOps.lineBetween + burstOps.strokePath + burstOps.fillRect;

        // 2) Reset transient VFX and re-render the EXACT SAME snapDash so the recharging dash pip
        // cancels out identically — proving non-vacuously that drawWalkerDashSignature() drew primitives!
        renderer.resetTransientVfx(snapDash.player.x, snapDash.player.y);
        expect(internal.walkerDashBurstTimer).toBe(0);
        renderer.render(snapDash, 1 / 60, [], null);
        const postResetOps = { ...internal.diegeticGraphics.ops };
        const postResetTotal =
          postResetOps.lineBetween + postResetOps.strokePath + postResetOps.fillRect;

        expect(burstTotal).toBeGreaterThan(postResetTotal + 1);
        // Zero new earcut circles or arcs added by drawWalkerDashSignature (exact parity!)
        expect(burstOps.fillCircle + burstOps.strokeCircle).toBe(
          postResetOps.fillCircle + postResetOps.strokeCircle,
        );
        expect(burstOps.arc).toBe(postResetOps.arc);

        // 3) Low quality & reduced motion also render cleanly with zero earcut (compare against same low-quality post-reset baseline!)
        renderer.setGraphicsQuality('low');
        renderer.setReduceScreenMotion(true);
        renderer.resetTransientVfx(snapDash.player.x, snapDash.player.y);
        renderer.render(snapDash, 1 / 60, [], null);
        const lowBaseTotal =
          internal.diegeticGraphics.ops.lineBetween +
          internal.diegeticGraphics.ops.strokePath +
          internal.diegeticGraphics.ops.fillRect;
        renderer.onSimEvents(events, snapDash.boss);
        renderer.render(snapDash, 1 / 60, [], null);
        const lowBurstTotal =
          internal.diegeticGraphics.ops.lineBetween +
          internal.diegeticGraphics.ops.strokePath +
          internal.diegeticGraphics.ops.fillRect;
        expect(lowBurstTotal).toBeGreaterThan(lowBaseTotal);
        expect(internal.diegeticGraphics.ops.arc).toBe(postResetOps.arc);
        renderer.setGraphicsQuality('high');
        renderer.setReduceScreenMotion(false);
      }
    } finally {
      renderer.destroy();
    }
  });

  it('plays distinct rate-limited dash audio fingerprints for all 7 walkers with finite time guards & resetTransient()', () => {
    let mockNow = 1.5;
    let oscCount = 0;
    let noiseCount = 0;
    const starts: number[] = [];
    const stops: number[] = [];
    const oscStartHz: number[] = [];
    const expValues: number[] = [];

    const makeParam = (recordFreq = false) => ({
      value: 0,
      setValueAtTime(v: number) {
        if (recordFreq) oscStartHz.push(v);
      },
      linearRampToValueAtTime() {},
      exponentialRampToValueAtTime(v: number) {
        expValues.push(v);
      },
      setTargetAtTime() {},
    });

    class MockAudioContext {
      state: AudioContextState = 'running';
      sampleRate = 44100;
      destination = {};
      get currentTime() {
        return mockNow;
      }
      resume() { return Promise.resolve(); }
      close() { return Promise.resolve(); }
      createBuffer(_c: number, len: number) {
        return { getChannelData: () => new Float32Array(len) };
      }
      createGain() {
        return { gain: makeParam(), connect() {}, disconnect() {} };
      }
      createBiquadFilter() {
        return { type: 'bandpass', frequency: makeParam(), Q: makeParam(), connect() {}, disconnect() {} };
      }
      createOscillator() {
        oscCount += 1;
        return {
          type: 'sine',
          frequency: makeParam(true),
          connect() {},
          start(t = 0) { starts.push(t); },
          stop(t = 0) { stops.push(t); },
        };
      }
      createBufferSource() {
        noiseCount += 1;
        return {
          buffer: null,
          connect() {},
          start(t = 0) { starts.push(t); },
          stop(t = 0) { stops.push(t); },
        };
      }
    }

    const gObj = globalThis as unknown as { AudioContext?: unknown };
    const prevCtx = gObj.AudioContext;
    gObj.AudioContext = MockAudioContext;
    let audio: SynthAudio | null = null;

    try {
      audio = new SynthAudio();
      audio.unlock();

      const expectedFingerprints: Record<WalkerId, number> = {
        lantern_bearer: 587.33,
        book_burner: 293.66,
        frost_wanderer: 1174.66,
        thunder_disciple: 1480,
        faceless_actor: 880,
        gambler: 1760,
        formation_master: 739.99,
      };

      const dashEvent: SimEvent = {
        type: 'player_dashed',
        tick: 1,
        x: 400,
        y: 400,
        dirX: 1,
        dirY: 0,
      };
      for (const walkerId of EXPECTED_WALKERS) {
        const beforeOsc = oscCount;
        const beforeNoise = noiseCount;
        const hzStartIdx = oscStartHz.length;
        mockNow += 0.2;
        audio.handleEvents([dashEvent], undefined, null, walkerId);
        expect(oscCount).toBeGreaterThan(beforeOsc);
        expect(noiseCount).toBe(beforeNoise + 1);
        const emittedHz = oscStartHz.slice(hzStartIdx);
        expect(
          emittedHz.some((hz) => Math.abs(hz - expectedFingerprints[walkerId]) < 0.2),
        ).toBe(true);
      }

      // Rate limit blocks immediate dash within 0.09s
      const beforeRate = oscCount;
      mockNow += 0.03;
      audio.playDash('thunder_disciple');
      expect(oscCount).toBe(beforeRate);

      // Non-vacuous resetTransient(): clears lastDashAt so a dash only +0.02s later fires immediately
      audio.resetTransient();
      mockNow += 0.02;
      audio.playDash('thunder_disciple');
      expect(oscCount).toBe(beforeRate + 1);

      // Omitted walkerId defaults cleanly to lantern_bearer (587.33 Hz)
      const defaultHzIdx = oscStartHz.length;
      mockNow += 0.2;
      audio.playDash();
      expect(
        oscStartHz.slice(defaultHzIdx).some((hz) => Math.abs(hz - 587.33) < 0.2),
      ).toBe(true);

      // Missing noiseBuffer still plays the Walker's tonal signature without throwing
      const beforeNoNoiseOsc = oscCount;
      const beforeNoNoiseBuf = noiseCount;
      (audio as unknown as { noiseBuffer: AudioBuffer | null }).noiseBuffer = null;
      mockNow += 0.2;
      audio.playDash('formation_master');
      expect(oscCount).toBe(beforeNoNoiseOsc + 2);
      expect(noiseCount).toBe(beforeNoNoiseBuf);

      // Guards NaN & negative currentTime cleanly
      const beforeInvalid = oscCount;
      mockNow = Number.NaN;
      audio.playDash('frost_wanderer');
      mockNow = -1;
      audio.playDash('frost_wanderer');
      expect(oscCount).toBe(beforeInvalid);

      // All audio nodes cleanly paired & strictly positive exponential targets
      expect(starts.length).toBe(stops.length);
      for (let i = 0; i < starts.length; i++) {
        expect(stops[i]!).toBeGreaterThan(starts[i]!);
        expect(stops[i]! - starts[i]!).toBeLessThanOrEqual(0.2 + 1e-6);
      }
      expect(expValues.length).toBeGreaterThan(0);
      for (const v of expValues) {
        expect(Number.isFinite(v) && v > 0).toBe(true);
      }
    } finally {
      audio?.destroy();
      gObj.AudioContext = prevCtx;
    }
  });
});
