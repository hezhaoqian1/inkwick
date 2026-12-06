import { describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  type CombatSnapshot,
} from '../src/sim/combat';
import {
  OnboardingSlipUI,
  type OnboardingViewState,
} from '../src/scenes/OnboardingGuide';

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

function createStubScene(scrollX = 0, scrollY = 0) {
  const texturesMap = new Set<string>();
  const cam = {
    width: 1280,
    height: 720,
    scrollX,
    scrollY,
    zoom: 1,
    worldView: {
      x: scrollX,
      y: scrollY,
      width: 1280,
      height: 720,
      left: scrollX,
      right: scrollX + 1280,
      top: scrollY,
      bottom: scrollY + 720,
    },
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

  const makeText = (initText = '', initStyle?: Record<string, unknown>) =>
    makeFluentProxy({
      x: 0,
      y: 0,
      originX: 0.5,
      originY: 0.5,
      text: initText,
      width: Math.max(40, initText.length * 14),
      height: 24,
      visible: true,
      alpha: 1,
      style: {
        color: typeof initStyle?.color === 'string' ? initStyle.color : '#222222',
        stroke: typeof initStyle?.stroke === 'string' ? initStyle.stroke : '#000000',
        strokeThickness: typeof initStyle?.strokeThickness === 'number' ? initStyle.strokeThickness : 2,
        fontSize: typeof initStyle?.fontSize === 'string' ? initStyle.fontSize : '14px',
      },
      setOrigin(ox = 0.5, oy = ox) { this.originX = ox; this.originY = oy; return this; },
      setPosition(x: number, y: number) { this.x = x; this.y = y; return this; },
      setText(s: string) { this.text = s; this.width = Math.max(40, s.length * 14); return this; },
      setColor(c: string) { (this.style as Record<string, unknown>).color = c; return this; },
      setAlpha(a: number) { this.alpha = a; return this; },
      setVisible(v: boolean) { this.visible = v; return this; },
    });

  const makeContainer = () =>
    makeFluentProxy({
      x: 0,
      y: 0,
      visible: true,
      alpha: 1,
      list: [],
      setPosition(x: number, y: number) { this.x = x; this.y = y; return this; },
      setVisible(v: boolean) { this.visible = v; return this; },
      setAlpha(a: number) { this.alpha = a; return this; },
    });

  const scene = {
    cameras: { main: cam },
    scale: { width: 1280, height: 720 },
    textures: {
      exists: (k: string) => texturesMap.has(k),
      createCanvas: () => null,
      remove: (k: string) => { texturesMap.delete(k); },
      addCanvas: (k: string) => { texturesMap.add(k); },
      generate: (k: string) => { texturesMap.add(k); },
    },
    add: {
      graphics: makeGraphics,
      image: (_x: number, _y: number, k?: string) => makeImage(k ?? ''),
      tileSprite: (_x: number, _y: number, _w: number, _h: number, k?: string) => makeImage(k ?? ''),
      rectangle: () => makeImage(''),
      text: (_x: number, _y: number, t: string, s?: Record<string, unknown>) => makeText(t, s),
      container: makeContainer,
    },
  };

  return { scene: scene as unknown as Phaser.Scene, cam };
}

describe('Round 6 Independent Read-Only Quality Audit Reproduction Tests ([R6-01] .. [R6-04])', () => {
  it('[R6-01 P1] bossExposeLabel and bossSealZoneLabel never overlap bossPointerLabel on north or south HUD occlusion', () => {
    const { scene, cam } = createStubScene(0, 0);
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    renderer.setCornerHudVisible(false);
    renderer.setHandHudVisible(false);
    renderer.setWickHudVisible(false);

    const sim = new CombatSim({ seed: 'r601-boss-pointer', night: 7, startingWeapons: [] });
    const boss = sim.spawnBoss('paper_judge', 800, 640);
    const baseSnap = sim.getSnapshot();
    const fakeWicks = [
      { id: 'w1', defId: 'wick_ember_echo', slotIndex: 0 },
      { id: 'w2', defId: 'wick_ember_core', slotIndex: 1 },
    ] as unknown as CombatSnapshot['wicks'];

    // Prime camera around player (800, 640) past 2.4s night banner
    const primeSnap: CombatSnapshot = {
      ...baseSnap,
      night: 7,
      phase: 'combat',
      nightTimeRemaining: baseSnap.nightDurationSec - 12,
      wicks: fakeWicks,
      player: { ...baseSnap.player, x: 800, y: 640 },
      enemies: [{ ...boss, x: 800, y: 640 }],
      boss: baseSnap.boss ? { ...baseSnap.boss, exposeTimer: 0.7, exposeDuration: 0.9 } : null,
    };
    for (let i = 0; i < 6; i++) {
      renderer.render(primeSnap, 1 / 60, [], null);
    }

    const internal = renderer as unknown as {
      bossExposeLabel: { visible: boolean; x: number; y: number; originY: number };
      bossPointerLabel: { visible: boolean; x: number; y: number };
      bossSealZoneLabel: { visible: boolean; x: number; y: number };
    };

    // 1) North HUD occlusion: Boss at screen (640, 140)
    const northSnap: CombatSnapshot = {
      ...primeSnap,
      enemies: [{ ...boss, x: cam.scrollX + 640, y: cam.scrollY + 140, radius: 56 }],
    };
    renderer.render(northSnap, 1 / 60, [], null);
    expect(internal.bossExposeLabel.visible).toBe(true);
    expect(internal.bossPointerLabel.visible).toBe(true);
    const nExposeScreenY = internal.bossExposeLabel.y - cam.scrollY;
    const nExposeTop = internal.bossExposeLabel.originY === 0 ? nExposeScreenY : nExposeScreenY - 22;
    const nExposeBottom = nExposeTop + 22;
    const nPointerTop = internal.bossPointerLabel.y - 9;
    const nPointerBottom = internal.bossPointerLabel.y + 9;
    expect(nExposeBottom <= nPointerTop || nExposeTop >= nPointerBottom).toBe(true);

    // 2) South HandDock occlusion: Boss at screen (640, 580)
    const southSnap: CombatSnapshot = {
      ...primeSnap,
      enemies: [{ ...boss, x: cam.scrollX + 640, y: cam.scrollY + 580, radius: 56 }],
    };
    renderer.render(southSnap, 1 / 60, [], null);
    expect(internal.bossExposeLabel.visible).toBe(true);
    expect(internal.bossPointerLabel.visible).toBe(true);
    const sExposeScreenY = internal.bossExposeLabel.y - cam.scrollY;
    const sExposeBottom = internal.bossExposeLabel.originY === 1 ? sExposeScreenY : sExposeScreenY + 22;
    const sExposeTop = sExposeBottom - 22;
    const sPointerTop = internal.bossPointerLabel.y - 9;
    const sPointerBottom = internal.bossPointerLabel.y + 9;
    expect(sExposeBottom <= sPointerTop || sExposeTop >= sPointerBottom).toBe(true);

    // 3) N20 Lamp 7+ outer_safe seal zone label vs north bossPointer
    const sealSnap: CombatSnapshot = {
      ...primeSnap,
      night: 20,
      enemies: [{ ...boss, x: cam.scrollX + 640, y: cam.scrollY + 140, radius: 62 }],
      boss: baseSnap.boss
        ? {
            ...baseSnap.boss,
            bossId: 'ink_sea_lord',
            exposeTimer: 0,
            exposeDuration: 0,
            attackKind: 'ink_seal_collapse',
            attackTelegraphProgress: 0.45,
            ringSafeMode: 'outer_safe',
            ringSafeBoundaryRadius: 148,
            isHighLampVariant: true,
          }
        : null,
    };
    renderer.render(sealSnap, 1 / 60, [], null);
    expect(internal.bossSealZoneLabel.visible).toBe(true);
    expect(internal.bossPointerLabel.visible).toBe(true);
    const sealScreenTop = internal.bossSealZoneLabel.y - cam.scrollY - 11;
    expect(sealScreenTop).toBeGreaterThanOrEqual(internal.bossPointerLabel.y + 9);

    renderer.destroy();
  });

  it('[R6-02 P2] OnboardingSlipUI.syncShopDock does not re-query .iw-shop-columns at 60Hz once docked', () => {
    const makeEl = (tag: string) => {
      const classes = new Set<string>();
      const el: Record<string, unknown> = {
        tagName: tag.toUpperCase(),
        parentNode: null,
        children: [] as unknown[],
        className: '',
        textContent: '',
        attributes: {} as Record<string, string>,
        classList: {
          add(c: string) { classes.add(c); },
          remove(c: string) { classes.delete(c); },
          toggle(c: string, f?: boolean) {
            if (f ?? !classes.has(c)) classes.add(c);
            else classes.delete(c);
          },
        },
        setAttribute(k: string, v: string) { (this.attributes as Record<string, string>)[k] = v; },
        addEventListener() {},
        append(...nodes: Array<Record<string, unknown>>) {
          for (const n of nodes) {
            n.parentNode = el;
            (el.children as unknown[]).push(n);
          }
        },
        appendChild(n: Record<string, unknown>) {
          n.parentNode = el;
          (el.children as unknown[]).push(n);
          return n;
        },
        insertBefore(n: Record<string, unknown>) {
          n.parentNode = el;
          (el.children as unknown[]).unshift(n);
          return n;
        },
        replaceChildren(...nodes: unknown[]) {
          el.children = nodes;
        },
        remove() {
          el.parentNode = null;
        },
      };
      return el;
    };

    const doc: Record<string, unknown> = {
      head: makeEl('head'),
      getElementById: () => null,
      createElement: (tag: string) => {
        const e = makeEl(tag);
        e.ownerDocument = doc;
        return e;
      },
      createTextNode: (t: string) => ({ textContent: t }),
    };

    const container = makeEl('div');
    container.ownerDocument = doc;
    const colsEl = makeEl('div');
    const shopBackdropEl = makeEl('div');
    const querySelectorSpy = vi.fn((sel: string) => (sel === '.iw-shop-columns' ? colsEl : null));
    shopBackdropEl.querySelector = querySelectorSpy;

    const ui = new OnboardingSlipUI();
    ui.mount(container as unknown as HTMLElement);

    const shopView: OnboardingViewState = {
      active: true,
      visible: true,
      stage: 'n2_shop_wicks',
      tag: '二夜夜市',
      text: '购入同门派灯芯',
      placement: 'shop-bottom',
      offsetForWicks: false,
      hideHandDock: false,
      hideWickBar: false,
      handJustRevealed: false,
      completed: false,
    };

    for (let i = 0; i < 60; i++) {
      ui.update(shopView, shopBackdropEl as unknown as HTMLElement);
    }

    expect(querySelectorSpy).toHaveBeenCalledTimes(1);
    ui.destroy();
  });
});
