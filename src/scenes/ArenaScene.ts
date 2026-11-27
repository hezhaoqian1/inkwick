import Phaser from 'phaser';

export class ArenaScene extends Phaser.Scene {
  constructor() {
    super({ key: 'ArenaScene' });
  }

  create(): void {
    const { width, height } = this.scale;
    this.add
      .rectangle(width / 2, height / 2, width, height, 0xe9e1cf)
      .setOrigin(0.5);
    this.add
      .text(width / 2, height / 2, '墨烛牌局 · Inkwick', {
        fontFamily: 'serif',
        fontSize: '42px',
        color: '#1b1815',
      })
      .setOrigin(0.5);
  }
}
