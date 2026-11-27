import Phaser from 'phaser';
import { MAX_NIGHTS, PALETTE, PALETTE_HEX, type GamePhase } from '../sim/contracts';

const FONT_MONO = 'ui-monospace, "Cascadia Mono", "Consolas", "SFMono-Regular", monospace';
const REFRESH_INTERVAL_SEC = 0.1;

export interface DebugSnapshot {
  fps: number;
  tick: number;
  phase: GamePhase;
  night: number;
  seed: string;
  enemies: number;
  projectiles: number;
  drops: number;
  stateHash: number;
  mode: 'LIVE' | 'REPLAY';
  replayTotalTicks: number;
  replayStatus?: string;
}

/** Back-compat alias */
export type DebugOverlayState = DebugSnapshot;

function formatHex32(value: number): string {
  return `0x${(value >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

/**
 * Lightweight Night-Ink debug telemetry panel (toggled by F3 or ?debug=1).
 * Refreshes at ~10Hz and dirty-checks text to guarantee negligible frame cost.
 */
export class DebugOverlay {
  private readonly container: Phaser.GameObjects.Container;
  private readonly bodyText: Phaser.GameObjects.Text;
  private visible: boolean;
  private refreshAccum = REFRESH_INTERVAL_SEC;
  private lastRenderedText = '';

  constructor(scene: Phaser.Scene, initiallyVisible = false) {
    this.visible = initiallyVisible;

    const panelX = 16;
    const panelY = 112;
    const panelW = 280;
    const panelH = 168;

    const bg = scene.add.graphics();
    bg.fillStyle(PALETTE.nightInk, 0.85);
    bg.fillRoundedRect(panelX, panelY, panelW, panelH, 6);
    bg.lineStyle(1.4, PALETTE.ricePaper, 0.35);
    bg.strokeRoundedRect(panelX, panelY, panelW, panelH, 6);

    // Warm lantern accent bar along top edge of debug card
    bg.fillStyle(PALETTE.lanternWarm, 0.9);
    bg.fillRect(panelX + 10, panelY + 8, 4, 14);

    const header = scene.add
      .text(panelX + 20, panelY + 8, 'INKWICK DEBUG', {
        fontFamily: FONT_MONO,
        fontSize: '12px',
        fontStyle: 'bold',
        color: PALETTE_HEX.lanternWarm,
      })
      .setOrigin(0, 0);

    this.bodyText = scene.add
      .text(panelX + 12, panelY + 28, '', {
        fontFamily: FONT_MONO,
        fontSize: '11.5px',
        color: PALETTE_HEX.ricePaper,
        lineSpacing: 4,
      })
      .setOrigin(0, 0);

    this.container = scene.add
      .container(0, 0, [bg, header, this.bodyText])
      .setScrollFactor(0)
      .setDepth(38)
      .setVisible(this.visible);
  }

  toggle(): boolean {
    this.setVisible(!this.visible);
    return this.visible;
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.container.setVisible(visible);
    if (visible) {
      // Force immediate refresh on next update
      this.refreshAccum = REFRESH_INTERVAL_SEC;
    }
  }

  isVisible(): boolean {
    return this.visible;
  }

  /**
   * Lazy 10Hz refresh: `getSnapshot` (including `sim.getStateHash()`) is ONLY invoked
   * when the panel is visible AND the 10Hz refresh interval elapses.
   */
  update(dt: number, getSnapshot: () => DebugSnapshot): void {
    if (!this.visible) return;

    this.refreshAccum += dt;
    if (this.refreshAccum < REFRESH_INTERVAL_SEC) return;
    this.refreshAccum = 0;

    const state = getSnapshot();

    const modeLine =
      state.mode === 'REPLAY'
        ? `Mode:  REPLAY ${state.tick}/${state.replayTotalTicks}`
        : state.replayStatus
          ? `Mode:  LIVE (${state.replayStatus})`
          : 'Mode:  LIVE';

    const seedLabel =
      state.seed.length > 20 ? `${state.seed.slice(0, 19)}…` : state.seed;

    const text =
      `FPS:   ${String(state.fps).padStart(3, ' ')}  | Tick: ${state.tick}\n` +
      `Phase: ${state.phase.padEnd(7, ' ')} | Night: ${state.night}/${MAX_NIGHTS}\n` +
      `Seed:  ${seedLabel}\n` +
      `Ent:   E:${state.enemies}  P:${state.projectiles}  D:${state.drops}\n` +
      `Hash:  ${formatHex32(state.stateHash)}\n` +
      `${modeLine}\n` +
      `[F3] 隐藏 · [F9] 种子重放`;

    if (text !== this.lastRenderedText) {
      this.lastRenderedText = text;
      this.bodyText.setText(text);
    }
  }

  destroy(): void {
    this.container.destroy(true);
  }
}
