import Phaser from 'phaser';
import { ArenaScene } from './scenes/ArenaScene';
import { mountCardsPreviewStage, type PreviewStageMode } from './ui';

export const GAME_WIDTH = 1280;
export const GAME_HEIGHT = 720;

interface PreviewRoute {
  readonly mode: PreviewStageMode;
  readonly seed?: number;
}

function detectPreviewRoute(): PreviewRoute | null {
  if (typeof window === 'undefined' || !window.location) return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const rawSandbox = params.get('sandbox')?.trim().toLowerCase();
    const rawPreview = params.get('cards-preview')?.trim().toLowerCase();

    let mode: PreviewStageMode | null = null;
    if (rawSandbox === '1' || rawSandbox === 'true') {
      mode = 'sandbox';
    } else if (rawPreview) {
      if (rawPreview === 'shop') {
        mode = 'shop';
      } else if (rawPreview === 'sandbox') {
        mode = 'sandbox';
      } else if (rawPreview === '1' || rawPreview === 'true' || rawPreview === 'combat') {
        mode = 'combat';
      }
    }

    if (!mode) return null;

    const rawSeed = params.get('seed')?.trim();
    const parsedSeed = rawSeed && rawSeed.length > 0 ? Number(rawSeed) : NaN;
    return {
      mode,
      ...(Number.isFinite(parsedSeed) ? { seed: parsedSeed } : {}),
    };
  } catch {
    return null;
  }
}

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'game-root',
  width: GAME_WIDTH,
  height: GAME_HEIGHT,
  backgroundColor: '#141210',
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  scene: [ArenaScene],
  render: {
    antialias: true,
    pixelArt: false,
  },
};

function boot(): Phaser.Game | null {
  const previewRoute = detectPreviewRoute();
  if (previewRoute && typeof document !== 'undefined') {
    const uiRoot = document.getElementById('ui-root');
    const gameRoot = document.getElementById('game-root');
    if (uiRoot) {
      if (gameRoot) {
        gameRoot.style.display = 'none';
      }
      uiRoot.style.pointerEvents = 'auto';
      mountCardsPreviewStage(uiRoot, {
        initialMode: previewRoute.mode,
        ...(previewRoute.seed !== undefined ? { seed: previewRoute.seed } : {}),
      });
      return null;
    }
  }

  return new Phaser.Game(config);
}

export const game: Phaser.Game | null = boot();
