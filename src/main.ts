import Phaser from 'phaser';
import { ArenaScene } from './scenes/ArenaScene';

export const GAME_WIDTH = 1280;
export const GAME_HEIGHT = 720;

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

export const game = new Phaser.Game(config);
