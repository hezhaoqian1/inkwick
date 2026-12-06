import type {
  ElementType,
  FusionType,
  GamePhase,
  HandType,
  ScoreBreakdown,
  SimEvent,
  WalkerId,
  WeaponId,
  WeaponTier,
} from '../sim/contracts';
import {
  getTerrainZoneAt,
  PAPER_KITE_ELITE_MIN_NIGHT,
  SHADOW_UMBRELLA_SHIELD_HALF_RAD,
  type ArenaConfig,
  type BossAttackKind,
  type BossStateSnapshot,
  type EnemyEntity,
  type FormationDetonationEffect,
  type FormationNode,
  type PlayerState,
  type ProjectileEntity,
  type ShockwaveEffect,
} from '../sim/combat';
import { SeededRng } from '../sim/core';
import {
  getCastBurstHandTier,
  isValidFusionType,
  resolveActiveCastKeystone,
  resolveCastSynergyLevel,
  type CastKeystoneKind,
} from '../render/castImpactFeel';
import {
  ProceduralBgm,
  type BgmDebugState,
  type BgmSceneContext,
} from './ProceduralBgm';

export interface ScoreStepAudioOptions {
  readonly muted?: boolean;
  readonly isWickOrSect?: boolean;
  readonly isXMult?: boolean;
}

export interface ScoreBurstAudioOptions {
  readonly handType?: HandType;
  readonly primaryElement?: ElementType;
  readonly fusionType?: FusionType;
  readonly synergyLevel?: 0 | 1 | 2;
  readonly keystone?: CastKeystoneKind | null;
}

const MAX_CONCURRENT_VOICES = 14;
/** Subtle deterministic pitch cycle to keep rapid weapon impacts crisp and organic. */
const HIT_PITCH_CYCLE: readonly number[] = [0.95, 1.0, 1.06, 0.98, 1.04] as const;
/** Calm pentatonic jade double-chime frequencies (D5 -> A5) for spell lifesteal healing. */
const SPELL_HEAL_NOTES_HZ: readonly number[] = [587.33, 880.0] as const;
/** Rising D-major pentatonic dawn countdown chimes (5s -> 1s: D5, E5, F#5, A5, D6). */
const DAWN_COUNTDOWN_CHIME_HZ: readonly number[] = [
  1174.66, // 1s: D6
  880.0, // 2s: A5
  739.99, // 3s: F#5
  659.25, // 4s: E5
  587.33, // 5s: D5
] as const;
/** Soft double wooden-block muted knock (木鱼低哑双扣 ~220Hz -> 172Hz, ~0.06s, low gain ~0.09). */
const ACTION_UNAVAILABLE_TAPS = [
  { delay: 0, startHz: 220, endHz: 192, amp: 0.09, dur: 0.026 },
  { delay: 0.032, startHz: 184, endHz: 172, amp: 0.075, dur: 0.028 },
] as const;

/** Chinese pentatonic scale (D major pentatonic across 2 octaves) for rising chimes. */
const PENTATONIC_HZ: readonly number[] = [
  587.33, // D5
  659.25, // E5
  739.99, // F#5
  880.0, // A5
  987.77, // B5
  1174.66, // D6
  1318.51, // E6
  1479.98, // F#6
  1760.0, // A6
] as const;

/** Rising D-major pentatonic steps (D5..B5) for tactile Xuan-paper card selection clicks (1..5 cards). */
const CARD_SELECT_STEPS_HZ: readonly number[] = [
  587.33, // 1: D5
  659.25, // 2: E5
  739.99, // 3: F#5
  880.0, // 4: A5
  987.77, // 5: B5
] as const;

interface AudioWindow {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

export class SynthAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private masterVolume = 0.8;
  private sfxVolume = 0.9;
  private bgmEnabled = true;
  private unavailable = false;
  private externalScoreAudio = false;
  private readonly bgm = new ProceduralBgm();

  // Rate limiting & voice-budget tracking (in AudioContext seconds) to keep dense crowds crisp
  private readonly voiceEndTimes: number[] = [];
  private readonly seenShockwaveIds = new Set<number>();
  private readonly activeShockwaveIds = new Set<number>();
  private readonly seenFormationNodeIds = new Set<number>();
  private readonly activeFormationNodeIds = new Set<number>();
  private readonly seenFormationDetonationIds = new Set<number>();
  private readonly activeFormationDetonationIds = new Set<number>();
  private readonly seenLeapingFrogIds = new Set<number>();
  private readonly activeLeapingFrogIds = new Set<number>();
  private readonly seenFanTelegraphIds = new Set<number>();
  private readonly activeFanTelegraphIds = new Set<number>();
  private readonly trackedSplittingEliteIds = new Set<number>();
  private readonly activeSplittingEliteIds = new Set<number>();
  private readonly trackedResilientEliteIds = new Set<number>();
  private readonly activeResilientEliteIds = new Set<number>();
  private readonly activeArmorBrokenResilientIds = new Set<number>();
  private readonly prevReflectHitCountByEnemyId = new Map<number, number>();
  private readonly prevReflectCooldownByEnemyId = new Map<number, number>();
  private readonly activeReflectEnemyIds = new Set<number>();
  private readonly seenGrazedProjectileIds = new Set<number>();
  private readonly activeGrazedProjectileIds = new Set<number>();
  private readonly seenFrozenEnemyIds = new Set<number>();
  private readonly activeFrozenEnemyIds = new Set<number>();
  private readonly seenContagiousEnemyIds = new Set<number>();
  private readonly activeContagiousEnemyIds = new Set<number>();
  private readonly seenFusingGhostIds = new Set<number>();
  private readonly activeFusingGhostIds = new Set<number>();
  private readonly seenChargingCrowIds = new Set<number>();
  private readonly activeChargingCrowIds = new Set<number>();
  private readonly seenGolemWindupIds = new Set<number>();
  private readonly activeGolemWindupIds = new Set<number>();
  private readonly seenKiteTelegraphIds = new Set<number>();
  private readonly activeKiteTelegraphIds = new Set<number>();
  private readonly trackedTalismanDollIds = new Set<number>();
  private readonly activeTalismanDollIds = new Set<number>();
  private readonly seenWatchmanWindupIds = new Set<number>();
  private readonly activeWatchmanWindupIds = new Set<number>();
  private readonly firedWeapons = new Set<WeaponId>();
  private lastSlashAt = -1;
  private lastHitAt = -1;
  private lastCritHitAt = -1;
  private lastKillAt = -1;
  private lastPickupAt = -1;
  private lastDartAt = -1;
  private lastFlameAt = -1;
  private lastBoltAt = -1;
  private lastBellAt = -1;
  private lastParryAt = -1;
  private lastBeadAt = -1;
  private lastIncenseAt = -1;
  private lastGongAt = -1;
  private lastBlastAt = -1;
  private lastBossGongAt = -1;
  private lastSpellImpactAt = -1;
  private lastScoreStepAt = -1;
  private lastDashAt = -1;
  private lastDodgeAt = -1;
  private lastLowHpBeatAt = -1;
  private lastInkPulseAt = -1;
  private lastInkTideAt = -1;
  private lastHealAt = -1;
  private lastTierChimeAt = -1;
  private lastBossEntranceAt = -1;
  private lastBossFanLockAt = -1;
  private lastBossFanWhipAt = -1;
  private lastBossVerdictWindupAt = -1;
  private lastBossVerdictSlamAt = -1;
  private lastBossVerdictCrossAt = -1;
  private lastBossSummonAt = -1;
  private lastBossExposeAt = -1;
  private lastBossImpactAt = -1;
  private lastBossExposePunishAt = -1;
  private lastPaperJudgePhaseAt = -1;
  private lastPaperJudgeTabletSlamAt = -1;
  private lastPaperJudgeDefeatAt = -1;
  private lastInkSeaEntranceAt = -1;
  private lastInkSeaSwellAt = -1;
  private lastInkSeaPhaseSurgeAt = -1;
  private lastInkSeaVortexAt = -1;
  private lastInkSeaSealWindupAt = -1;
  private lastInkSeaSealCollapseAt = -1;
  private lastInkSeaVictoryAt = -1;
  private lastPavilionEntranceAt = -1;
  private lastPavilionSwellAt = -1;
  private lastPavilionPillarIgniteAt = -1;
  private lastPavilionCinderBurstAt = -1;
  private lastPavilionDefeatAt = -1;
  private lastPavilionRingAt = -1;
  private lastPavilionCarouselAt = -1;
  private lastPavilionSpinReverseAt = -1;
  private lastReflectSilenceAt = -1;
  private lastLanternCounterBlastAt = -1;
  private lastDualLanternBreakerAt = -1;
  private lastDualLanternClearerAt = -1;
  private lastFormationPlaceAt = -1;
  private lastFormationDetonateAt = -1;
  private lastPillarBlockAt = -1;
  private lastInkFrogLeapAt = -1;
  private lastFoldingFanSnapAt = -1;
  private lastShallowInkWadeAt = -1;
  private lastResilientArmorClinkAt = -1;
  private lastEliteSplitPopAt = -1;
  private lastBulletGrazeAt = -1;
  private lastDawnTickAt = -1;
  private lastDawnCountdownSec = 0;
  private lastFreezeSnapAt = -1;
  private lastContagiousBurnAt = -1;
  private lastLanternFuseAt = -1;
  private lastCrowDiveAt = -1;
  private lastGolemWindupAt = -1;
  private lastKiteDrawAt = -1;
  private lastTalismanSplitAt = -1;
  private lastUmbrellaBlockAt = -1;
  private lastWatchmanWindupAt = -1;
  private lastCardDrawAt = -1;
  private lastCardBurnoutAt = -1;
  private lastHandRevealChimeAt = -1;
  private lastLanternSpawnAt = -1;
  private lastLanternRangeAt = -1;
  private lastFrostGlideAt = -1;
  private lastBambooBlockAt = -1;
  private lastWellspringSpawnAt = -1;
  private lastDualLanternSpawnAt = -1;
  private lastReflectChargeWarnAt = -10;
  private lastReflectCounterShotAt = -10;
  private lastPlayerDefeatAt = -10;
  private lastShopBuyAt = -10;
  private lastWeaponSynthAt = -10;
  private lastShopRerollAt = -10;
  private lastShopCraftAt = -10;
  private lastShopSellAt = -10;
  private lastShopUiClickAt = -10;
  private lastCardSelectAt = -10;
  private lastNightStartAt = -10;
  private lastActionUnavailableAt = -1;
  private trackedPaperJudgeId = -1;
  private trackedPaperJudgeTransitionPhase = 0;
  private trackedPaperJudgeTabletSlammed = false;
  private trackedPaperJudgeCrossLocked = false;
  private trackedPavilionId = -1;
  private trackedPavilionPillarIgnited = false;
  private trackedPavilionSpinDir: 1 | -1 | 0 = 0;
  private trackedPavilionCarouselActive = false;
  private trackedInkSeaLordId = -1;
  private lastTrackedBossId: BossStateSnapshot['bossId'] | null = null;
  private lastTrackedBossAttack: BossAttackKind = 'none';
  private lastTrackedBossAimCount = 0;
  private trackedFanLocked = false;
  private trackedPavilionBeamLocked = false;
  private trackedPavilionTransitionPhase = 0;
  private trackedInkSeaCrossLocked = false;
  private trackedInkSeaTransitionPhase = 0;
  private trackedInkSeaBeat2Phase = 0;
  private trackedBossExposed = false;
  private suppressNextGongPulse = false;
  private hitPitchIdx = 0;
  private autoPickupStreak = 0;

  /**
   * Call from a user gesture (keydown / pointerdown) to create and resume AudioContext.
   * Safe to call repeatedly; gracefully no-ops in headless / unsupported environments.
   */
  unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(() => {
          this.bgm.onContextRunning();
        })
        .catch(() => {
          // Ignore browser autoplay policy rejection until next gesture
        });
    } else if (ctx.state === 'running') {
      this.bgm.onContextRunning();
    }
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    this.syncMasterGain();
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.syncMasterGain();
  }

  isMuted(): boolean {
    return this.muted;
  }

  /** Apply persisted master/SFX volume & BGM toggle from SettingsModalUI (clamped to [0, 1]). */
  setAudioSettings(next: Readonly<{
    masterVolume?: number;
    sfxVolume?: number;
    bgmEnabled?: boolean;
  }>): void {
    if (typeof next.masterVolume === 'number' && Number.isFinite(next.masterVolume)) {
      this.masterVolume = Math.max(0, Math.min(1, next.masterVolume));
    }
    if (typeof next.sfxVolume === 'number' && Number.isFinite(next.sfxVolume)) {
      this.sfxVolume = Math.max(0, Math.min(1, next.sfxVolume));
    }
    if (typeof next.bgmEnabled === 'boolean') {
      this.bgmEnabled = next.bgmEnabled;
    }
    this.syncMasterGain();
  }

  getAudioSettings(): {
    readonly masterVolume: number;
    readonly sfxVolume: number;
    readonly bgmEnabled: boolean;
  } {
    return {
      masterVolume: this.masterVolume,
      sfxVolume: this.sfxVolume,
      bgmEnabled: this.bgmEnabled,
    };
  }

  /** Synchronize the adaptive procedural pentatonic BGM mood & pause/climax ducking with live scene state. */
  syncBgmState(context: BgmSceneContext): void {
    this.bgm.syncContext(context);
  }

  /** Pause/resume procedural BGM cleanly when the browser tab loses or regains visibility. */
  setBgmTabHidden(hidden: boolean): void {
    this.bgm.setTabHidden(hidden);
  }

  /** Read-only snapshot of procedural BGM mood, BPM, gain, and active scheduler status. */
  getBgmState(): BgmDebugState {
    return this.bgm.getDebugState();
  }

  /**
   * When true, `handleEvents` skips auto-playing `playSpellCast` so an external
   * visual score animation (`ScoreAnimationUI`) can drive `playScoreStep` / `playScoreBurst`
   * in exact audio-visual sync without double-playing.
   */
  setExternalScoreAudio(enabled: boolean): void {
    this.externalScoreAudio = enabled;
  }

  /** Convenience helper to dispatch a batch of drained simulation events to synth cues. */
  handleEvents(
    events: readonly SimEvent[],
    weaponTiers?: Partial<Record<WeaponId, WeaponTier>>,
    activeBoss?: BossStateSnapshot | null,
    walkerId?: WalkerId,
  ): void {
    if (events.length === 0) return;

    let sawHit = false;
    let sawCrit = false;
    let bossImpactRank = 0; // 0=none, 1=normal, 2=heavy, 3=expose
    let killCount = 0;
    let spellImpactCount = 0;
    let spellImpactElement: ElementType | null = null;
    let spellImpactCrit = false;
    let sawDash = false;
    let sawDodge = false;
    let sawHurt = false;
    let sawPlayerDied = false;
    let sawClear = false;
    let sawPaperJudgeDefeat = false;
    let sawPavilionDefeat = false;
    let sawInkSeaVictory = false;
    let bossPhaseChangedTo = 0;
    let sawPickup = false;
    let sawNightStarted = false;
    let sawCardDrawn = false;
    let sawCardBurnedOut = false;
    let cardBurnedOutWasInkSeal = false;
    let spellCastBreakdown: ScoreBreakdown | null = null;
    if (this.firedWeapons.size > 0) {
      this.firedWeapons.clear();
    }

    const activeBossId = activeBoss ? activeBoss.enemyId : -1;
    const activeBossMaxHp = activeBoss && activeBoss.maxHp > 0 ? activeBoss.maxHp : 0;
    const activeBossExposed = Boolean(
      activeBoss &&
        (activeBoss.exposeTimer ?? 0) > 0 &&
        activeBoss.phaseTransitionTimer <= 0,
    );

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      switch (ev.type) {
        case 'weapon_fired':
          this.firedWeapons.add(ev.weaponId);
          break;
        case 'damage_dealt':
          if (ev.isDot === true) break;
          if (ev.isSpell === true && ev.element) {
            spellImpactCount += 1;
            spellImpactElement = ev.element;
            if (ev.crit) spellImpactCrit = true;
          } else {
            sawHit = true;
            if (ev.crit) sawCrit = true;
          }
          if (activeBossId >= 0 && ev.enemyId === activeBossId) {
            const hpFrac = activeBossMaxHp > 0 ? ev.amount / activeBossMaxHp : 0;
            if (
              activeBossExposed &&
              (ev.isSpell === true || ev.crit || hpFrac >= 0.04)
            ) {
              bossImpactRank = 3;
            } else if (
              bossImpactRank < 2 &&
              (hpFrac >= 0.12 || (ev.isSpell === true && ev.crit))
            ) {
              bossImpactRank = 2;
            } else if (bossImpactRank < 1) {
              bossImpactRank = 1;
            }
          }
          break;
        case 'enemy_killed':
          killCount += 1;
          if (ev.kind === 'paper_judge') {
            sawPaperJudgeDefeat = true;
          } else if (ev.kind === 'thousand_lantern_pavilion') {
            sawPavilionDefeat = true;
          } else if (ev.kind === 'ink_sea_lord') {
            sawInkSeaVictory = true;
          }
          break;
        case 'player_dashed':
          sawDash = true;
          break;
        case 'ink_collected':
          sawPickup = true;
          break;
        case 'night_started':
          sawNightStarted = true;
          break;
        case 'card_drawn':
          sawCardDrawn = true;
          break;
        case 'card_burned_out':
          sawCardBurnedOut = true;
          if (ev.card?.seal === 'ink_seal') {
            cardBurnedOutWasInkSeal = true;
          }
          break;
        case 'player_damaged':
          if (ev.dodged) {
            sawDodge = true;
          } else {
            sawHurt = true;
          }
          break;
        case 'player_died':
          sawPlayerDied = true;
          break;
        case 'night_cleared':
          sawClear = true;
          break;
        case 'spell_cast':
          spellCastBreakdown = ev.breakdown;
          break;
        case 'boss_phase_changed':
          if (ev.phase > bossPhaseChangedTo) {
            bossPhaseChangedTo = ev.phase;
          }
          break;
        default:
          break;
      }
    }

    if (sawDash) this.playDash(walkerId);
    if (this.firedWeapons.size > 0) {
      for (const wId of this.firedWeapons) {
        const tier: WeaponTier = weaponTiers?.[wId] ?? 1;
        switch (wId) {
          case 'brush_edge':
            this.playBrushSlash(tier);
            break;
          case 'talisman_dart':
            this.playTalismanDart(tier);
            break;
          case 'lantern_flame':
            this.playLanternFlame(tier);
            break;
          case 'ink_bolt':
            this.playInkBolt(tier);
            break;
          case 'bronze_bell':
            this.playBronzeBell(tier);
            break;
          case 'paper_umbrella':
            this.playUmbrellaParry(tier);
            break;
          case 'abacus_bead':
            this.playAbacusBead(tier);
            break;
          case 'incense_burner':
            this.playIncenseDrop(tier);
            break;
        }
      }
      this.firedWeapons.clear();
    }
    if (sawHit) this.playHit(sawCrit);
    if (spellImpactCount > 0 && spellImpactElement) {
      let intensityScale: number | undefined;
      if (spellCastBreakdown) {
        const castIsFusion = isValidFusionType(spellCastBreakdown.fusionType);
        const castTier = getCastBurstHandTier(
          spellCastBreakdown.handType,
          castIsFusion,
        );
        const castKeystone = resolveActiveCastKeystone(spellCastBreakdown);
        if (castKeystone !== null) {
          intensityScale = 1.15;
        } else if (
          castTier === 0 &&
          resolveCastSynergyLevel(spellCastBreakdown) === 0
        ) {
          intensityScale = 0.62;
        } else if (castIsFusion || castTier >= 3) {
          intensityScale = 1.12;
        }
      }
      if (intensityScale !== undefined) {
        this.playSpellImpact(
          spellImpactElement,
          spellImpactCount,
          spellImpactCrit,
          intensityScale,
        );
      } else {
        this.playSpellImpact(
          spellImpactElement,
          spellImpactCount,
          spellImpactCrit,
        );
      }
    }
    if (bossImpactRank > 0) {
      this.playBossImpact(
        bossImpactRank >= 3 ? 'expose' : bossImpactRank === 2 ? 'heavy' : 'normal',
      );
    }
    if (killCount > 0) this.playEnemyKill(killCount);
    if (sawPickup) this.playInkPickup();
    if (sawCardBurnedOut) {
      this.playCardBurnout(cardBurnedOutWasInkSeal);
    } else if (sawCardDrawn && !sawNightStarted) {
      this.playCardDraw();
    }
    if (sawDodge) this.playPlayerDodge();
    if (sawPlayerDied) {
      this.playPlayerDefeat();
    } else if (sawHurt) {
      this.playPlayerHurt();
    }
    if (bossPhaseChangedTo > 0) this.playBossPhaseGong(bossPhaseChangedTo);
    if (sawPaperJudgeDefeat || sawPavilionDefeat || sawInkSeaVictory) {
      this.bgm.setClimaxDuck(true);
    }
    if (sawPaperJudgeDefeat) this.playBossPaperJudgeDefeat();
    if (sawPavilionDefeat) this.playPavilionDefeat();
    if (sawInkSeaVictory) this.playInkSeaVictoryChime();
    if (sawClear) this.playNightClear();
    if (spellCastBreakdown && !this.externalScoreAudio) {
      this.playSpellCast(spellCastBreakdown);
    }
  }

  /**
   * Edge-triggered synth cue dispatcher for all 3 authoritative Bosses:
   * Night 7 Paper Judge, Night 14 Thousand Lantern Pavilion & Night 20 Ink Sea Lord
   * (entrances, phase swells, aim-lock clicks, Wave 1 & Wave 2 whips, windups, summon chants & expose chimes).
   */
  handleBossState(
    boss: BossStateSnapshot | null,
    phase: GamePhase = 'combat',
  ): void {
    if (
      phase !== 'combat' ||
      !boss ||
      (boss.bossId !== 'paper_judge' &&
        boss.bossId !== 'thousand_lantern_pavilion' &&
        boss.bossId !== 'ink_sea_lord') ||
      boss.hp <= 0
    ) {
      this.lastTrackedBossId = null;
      this.lastTrackedBossAttack = 'none';
      this.lastTrackedBossAimCount = 0;
      this.trackedFanLocked = false;
      this.trackedPaperJudgeCrossLocked = false;
      this.trackedPaperJudgeTransitionPhase = 0;
      this.trackedPaperJudgeTabletSlammed = false;
      this.trackedPavilionBeamLocked = false;
      this.trackedPavilionTransitionPhase = 0;
      this.trackedPavilionPillarIgnited = false;
      this.trackedPavilionSpinDir = 0;
      this.trackedPavilionCarouselActive = false;
      this.trackedInkSeaCrossLocked = false;
      this.trackedInkSeaTransitionPhase = 0;
      this.trackedInkSeaBeat2Phase = 0;
      this.trackedBossExposed = false;
      this.suppressNextGongPulse = false;
      return;
    }

    if (this.lastTrackedBossId !== boss.bossId) {
      this.lastTrackedBossId = boss.bossId;
      this.lastTrackedBossAttack = 'none';
      this.lastTrackedBossAimCount = 0;
      this.trackedFanLocked = false;
      this.trackedPaperJudgeCrossLocked = false;
      this.trackedPaperJudgeTransitionPhase = 0;
      this.trackedPaperJudgeTabletSlammed = false;
      this.trackedPavilionBeamLocked = false;
      this.trackedPavilionTransitionPhase = 0;
      this.trackedPavilionPillarIgnited = false;
      this.trackedPavilionSpinDir = 0;
      this.trackedPavilionCarouselActive = false;
      this.trackedInkSeaCrossLocked = false;
      this.trackedInkSeaTransitionPhase = 0;
      this.trackedInkSeaBeat2Phase = 0;
      this.trackedBossExposed = false;
      this.suppressNextGongPulse = false;
    }

    const inTransition = boss.phaseTransitionTimer > 0;

    if (boss.bossId === 'paper_judge') {
      // 1. Entrance gavel + paper unfurl (fires once per Paper Judge instance)
      if (this.trackedPaperJudgeId !== boss.enemyId) {
        this.trackedPaperJudgeId = boss.enemyId;
        this.trackedPaperJudgeTransitionPhase = 0;
        this.trackedPaperJudgeTabletSlammed = false;
        this.playBossPaperJudgeEntrance();
      }

      // 1b. Phase 2 「二阶 · 判官提笔」 two-beat transition audio:
      // Beat 1 (t=0): gavel crack + paper rip layered atop ceremonial gong;
      // Beat 2 (p>=0.52): heavy seal-tablet slam synced to visual downward slam!
      if (inTransition && boss.phase >= 2) {
        if (this.trackedPaperJudgeTransitionPhase !== boss.phase) {
          this.trackedPaperJudgeTransitionPhase = boss.phase;
          this.trackedPaperJudgeTabletSlammed = false;
          this.playBossPaperJudgePhaseShift();
        }
        if (
          !this.trackedPaperJudgeTabletSlammed &&
          boss.attackTelegraphProgress >= 0.52
        ) {
          this.trackedPaperJudgeTabletSlammed = true;
          this.playBossPaperJudgeTabletSlam();
        }
      }

      // 2. Fan barrage 60% aim-lock woodblock click & Lamp 7+ ink_verdict_cross 55% lock click
      if (boss.attackKind === 'fan_barrage') {
        if (!this.trackedFanLocked && boss.attackTelegraphProgress >= 0.6) {
          this.trackedFanLocked = true;
          this.playBossFanLock();
        }
      } else {
        this.trackedFanLocked = false;
      }
      if (boss.attackKind === 'ink_verdict_cross') {
        if (
          !this.trackedPaperJudgeCrossLocked &&
          boss.attackTelegraphProgress >= 0.55
        ) {
          this.trackedPaperJudgeCrossLocked = true;
          this.playBossFanLock();
        }
      } else {
        this.trackedPaperJudgeCrossLocked = false;
      }

      // 3. Wave 1 brush whip, Phase 2 Wave 2 staggered brush whip, OR Lamp 7+ ink_verdict_cross release
      if (
        this.lastTrackedBossAttack === 'ink_verdict_cross' &&
        boss.attackKind !== 'ink_verdict_cross' &&
        !inTransition
      ) {
        this.playPaperJudgeVerdictCross();
      } else if (
        this.lastTrackedBossAttack === 'fan_barrage' &&
        boss.attackKind !== 'fan_barrage' &&
        !inTransition
      ) {
        this.playBossFanWhip(false);
      } else if (
        this.lastTrackedBossAttack === 'none' &&
        this.lastTrackedBossAimCount > 0 &&
        boss.aimLines.length === 0 &&
        boss.attackKind === 'none' &&
        !inTransition
      ) {
        this.playBossFanWhip(true);
      }

      // 4. Ink Verdict Ring windup low ink-pressure hum
      if (
        this.lastTrackedBossAttack !== 'ink_verdict_ring' &&
        boss.attackKind === 'ink_verdict_ring'
      ) {
        this.playBossVerdictWindup();
      }

      // 5. Summon Minions completion eerie paper-talisman chant (independent from Watchman gong)
      if (
        this.lastTrackedBossAttack === 'summon_minions' &&
        boss.attackKind !== 'summon_minions' &&
        !inTransition
      ) {
        this.playBossSummonChant();
        this.suppressNextGongPulse = true;
      }
    } else if (boss.bossId === 'thousand_lantern_pavilion') {
      // Night 14 Thousand Lantern Pavilion (千灯阁)
      // 1. Copper temple-eave chime + lantern ignition entrance (fires once per instance)
      if (this.trackedPavilionId !== boss.enemyId) {
        this.trackedPavilionId = boss.enemyId;
        this.trackedPavilionTransitionPhase = 0;
        this.trackedPavilionPillarIgnited = false;
        this.trackedPavilionSpinDir = 0;
        this.trackedPavilionCarouselActive = false;
        this.playPavilionEntrance();
      }

      // 2. Phase 2 二重檐 two-beat awakening:
      // Beat 1 (t=0): four-pillar lantern-bell swell layered after phase gong;
      // Beat 2 (p>=0.56): synchronized four-pillar full ignition bronze bell chord + flame burst!
      if (inTransition && boss.phase >= 2) {
        if (this.trackedPavilionTransitionPhase !== boss.phase) {
          this.trackedPavilionTransitionPhase = boss.phase;
          this.trackedPavilionPillarIgnited = false;
          this.playPavilionTransitionSwell();
        }
        if (
          !this.trackedPavilionPillarIgnited &&
          boss.attackTelegraphProgress >= 0.56
        ) {
          this.trackedPavilionPillarIgnited = true;
          this.playPavilionFourPillarIgnite();
        }
      }

      // 3. Lantern Crossbeams 60% lock click
      if (boss.attackKind === 'lantern_crossbeams') {
        if (
          !this.trackedPavilionBeamLocked &&
          boss.attackTelegraphProgress >= 0.6
        ) {
          this.trackedPavilionBeamLocked = true;
          this.playBossFanLock();
        }
      } else {
        this.trackedPavilionBeamLocked = false;
      }

      // 4. Lantern Crossbeams Wave 1 OR Phase 2 Wave 2 staggered whip (skip carousel wave-end clear)
      if (
        this.lastTrackedBossAttack === 'lantern_crossbeams' &&
        boss.attackKind !== 'lantern_crossbeams' &&
        !inTransition
      ) {
        this.trackedPavilionCarouselActive = false;
        this.playBossFanWhip(false);
      } else if (
        this.lastTrackedBossAttack === 'none' &&
        this.lastTrackedBossAimCount > 0 &&
        boss.aimLines.length === 0 &&
        boss.attackKind === 'none' &&
        !inTransition
      ) {
        if (this.trackedPavilionCarouselActive) {
          this.trackedPavilionCarouselActive = false;
        } else {
          this.playBossFanWhip(true);
        }
      }

      // 4b. Lamp 7+ Lantern Carousel Sweep windup spinning wind-chime + pillar spin-reversal bronze chime
      if (
        this.lastTrackedBossAttack !== 'lantern_carousel_sweep' &&
        boss.attackKind === 'lantern_carousel_sweep'
      ) {
        this.trackedPavilionCarouselActive = true;
        this.playPavilionCarouselSweep();
      }
      if (boss.pillarSpinDir === 1 || boss.pillarSpinDir === -1) {
        if (
          this.trackedPavilionSpinDir !== 0 &&
          this.trackedPavilionSpinDir !== boss.pillarSpinDir &&
          !inTransition
        ) {
          this.playPavilionSpinReverse();
          this.suppressNextGongPulse = true;
        }
        this.trackedPavilionSpinDir = boss.pillarSpinDir;
      }

      // 5. Lantern Ring Salvo rotating chime windup
      if (
        this.lastTrackedBossAttack !== 'lantern_ring_salvo' &&
        boss.attackKind === 'lantern_ring_salvo'
      ) {
        this.playPavilionRingWindup();
      }

      // 6. Summon Minions completion chant (suppresses Pavilion's 145px gong_pulse, never Watchman's 240px gong)
      if (
        this.lastTrackedBossAttack === 'summon_minions' &&
        boss.attackKind !== 'summon_minions' &&
        !inTransition
      ) {
        this.playBossSummonChant();
        this.suppressNextGongPulse = true;
      }
    } else {
      // Night 20 Ink Sea Lord (墨海之主)
      // 1. Abyssal entrance temple bell + ink-tide swell (fires once per instance)
      if (this.trackedInkSeaLordId !== boss.enemyId) {
        this.trackedInkSeaLordId = boss.enemyId;
        this.trackedInkSeaTransitionPhase = 0;
        this.trackedInkSeaBeat2Phase = 0;
        this.playInkSeaEntrance();
      }

      // 2. Phase 2 (裂纸破墨) & Phase 3 (墨海吞天) two-beat transition audio:
      // Beat 1 (t=0): rising ink-tide surge & ocean-seal harmonic;
      // Beat 2 (p>=0.55): colossal encroaching sea-surge slam + ocean-seal clang!
      if (inTransition && boss.phase >= 2) {
        if (this.trackedInkSeaTransitionPhase !== boss.phase) {
          this.trackedInkSeaTransitionPhase = boss.phase;
          this.trackedInkSeaBeat2Phase = 0;
          this.playInkSeaTransitionSwell(boss.phase);
        }
        if (
          this.trackedInkSeaBeat2Phase !== boss.phase &&
          boss.attackTelegraphProgress >= 0.55
        ) {
          this.trackedInkSeaBeat2Phase = boss.phase;
          this.playInkSeaPhaseSurge(boss.phase);
        }
      }

      // 3. Abyss Tendril Cross 55% lock click
      if (boss.attackKind === 'abyss_tendril_cross') {
        if (
          !this.trackedInkSeaCrossLocked &&
          boss.attackTelegraphProgress >= 0.55
        ) {
          this.trackedInkSeaCrossLocked = true;
          this.playBossFanLock();
        }
      } else {
        this.trackedInkSeaCrossLocked = false;
      }

      // 4. Abyss Tendril Cross Wave 1 OR Phase 2/3 Wave 2 staggered ink whip
      if (
        this.lastTrackedBossAttack === 'abyss_tendril_cross' &&
        boss.attackKind !== 'abyss_tendril_cross' &&
        !inTransition
      ) {
        this.playBossFanWhip(false);
      } else if (
        this.lastTrackedBossAttack === 'none' &&
        this.lastTrackedBossAimCount > 0 &&
        boss.aimLines.length === 0 &&
        boss.attackKind === 'none' &&
        !inTransition
      ) {
        this.playBossFanWhip(true);
      }

      // 5. Ink Vortex Barrage spiraling windup hum & Lamp 7+ Ink Seal Collapse abyssal windup hum
      if (
        this.lastTrackedBossAttack !== 'ink_vortex_barrage' &&
        boss.attackKind === 'ink_vortex_barrage'
      ) {
        this.playInkSeaVortexWindup(boss.phase >= 3);
      }
      if (
        this.lastTrackedBossAttack !== 'ink_seal_collapse' &&
        boss.attackKind === 'ink_seal_collapse'
      ) {
        this.playInkSeaSealWindup(boss.ringSafeMode === 'outer_safe');
      }

      // 6. Summon Minions completion eerie chant (suppresses Boss's 155px gong_pulse, never Watchman's 240px gong)
      if (
        this.lastTrackedBossAttack === 'summon_minions' &&
        boss.attackKind !== 'summon_minions' &&
        !inTransition
      ) {
        this.playBossSummonChant();
        this.suppressNextGongPulse = true;
      }
    }

    // Shared Boss counter-attack opening rising-edge woodfish/jade chime (<= 0 -> > 0)
    // Covers Paper Judge 「收笔露绽」 and Ink Sea Lord 「潮汐竭力」
    const isExposedNow = (boss.exposeTimer ?? 0) > 0 && !inTransition;
    if (isExposedNow && !this.trackedBossExposed) {
      this.trackedBossExposed = true;
      this.playBossExposeChime();
    } else if (!isExposedNow) {
      this.trackedBossExposed = false;
    }

    this.lastTrackedBossAttack = boss.attackKind;
    this.lastTrackedBossAimCount = boss.aimLines.length;
  }

  /** Trigger enemy mechanism & ink-seal cues once per newly spawned shockwave. */
  handleShockwaves(
    shockwaves: readonly ShockwaveEffect[],
    arena?: ArenaConfig | null,
    player?: Readonly<PlayerState> | null,
  ): void {
    let suppressOneBossSummonGong = this.suppressNextGongPulse;
    this.suppressNextGongPulse = false;

    if (shockwaves.length === 0) {
      if (this.seenShockwaveIds.size > 0) {
        this.seenShockwaveIds.clear();
      }
      return;
    }
    this.activeShockwaveIds.clear();
    let sawGong = false;
    let sawBlast = false;
    let sawBossVerdictSlam = false;
    let sawBossVerdictCross = false;
    let sawBossSealCollapse = false;
    let sawPavilionCinderBurst = false;
    let sawInkSealPulse = false;
    let sawInkTide = false;
    let sawGuidingLantern = false;
    let sawInkWellspring = false;
    let sawReflectSilenced = false;
    let sawLanternCounterBlast = false;
    let sawDualLanternBreaker = false;
    let sawDualLanternClearer = false;
    let sawPillarBlock = false;
    let highestWeaponSwTier: WeaponTier = 1;

    for (let i = 0; i < shockwaves.length; i++) {
      const sw = shockwaves[i];
      this.activeShockwaveIds.add(sw.id);
      if (this.seenShockwaveIds.has(sw.id)) continue;
      this.seenShockwaveIds.add(sw.id);

      if (sw.kind === 'gong_pulse') {
        if (suppressOneBossSummonGong && sw.radius <= 170) {
          suppressOneBossSummonGong = false;
        } else if (
          sw.radius <= 170 ||
          this.isWithinAudibleRange(sw.x, sw.y, player)
        ) {
          sawGong = true;
        }
      } else if (sw.kind === 'ink_seal_pulse') {
        sawInkSealPulse = true;
      } else if (sw.kind === 'ink_tide_surge') {
        sawInkTide = true;
      } else if (sw.kind === 'guiding_lantern_burst') {
        sawGuidingLantern = true;
      } else if (sw.kind === 'ink_wellspring_burst') {
        sawInkWellspring = true;
      } else if (sw.kind === 'boss_verdict_ring') {
        sawBossVerdictSlam = true;
      } else if (sw.kind === 'boss_verdict_cross') {
        sawBossVerdictCross = true;
      } else if (sw.kind === 'boss_seal_collapse') {
        sawBossSealCollapse = true;
      } else if (sw.kind === 'ember_blast') {
        const t = sw.weaponTier ?? 1;
        if (t > highestWeaponSwTier) {
          highestWeaponSwTier = t;
        }
      } else if (sw.kind === 'lantern_cinder_burst') {
        sawPavilionCinderBurst = true;
      } else if (sw.kind === 'reflect_silenced') {
        sawReflectSilenced = true;
      } else if (sw.kind === 'lantern_counter_blast') {
        sawLanternCounterBlast = true;
      } else if (sw.kind === 'dual_lantern_breaker') {
        sawDualLanternBreaker = true;
      } else if (sw.kind === 'dual_lantern_clearer') {
        sawDualLanternClearer = true;
      } else if (sw.kind === 'pillar_block') {
        if (this.isWithinAudibleRange(sw.x, sw.y, player)) {
          sawPillarBlock = true;
        }
      } else if (
        sw.kind === 'lantern_blast' ||
        sw.kind === 'inkstone_slam'
      ) {
        if (this.isWithinAudibleRange(sw.x, sw.y, player)) {
          sawBlast = true;
        }
      }
    }

    for (const id of this.seenShockwaveIds) {
      if (!this.activeShockwaveIds.has(id)) {
        this.seenShockwaveIds.delete(id);
      }
    }

    if (sawGong) this.playWatchmanGong();
    if (sawInkSealPulse) this.playInkSealPulse();
    if (sawInkTide) this.playInkTideSurge();
    if (sawGuidingLantern) this.playLanternIgnite();
    if (sawInkWellspring) this.playInkWellspringIgnite();
    if (sawBossVerdictSlam) this.playBossVerdictSlam();
    if (sawBossVerdictCross) this.playPaperJudgeVerdictCross();
    if (sawBossSealCollapse) this.playInkSeaSealCollapse();
    if (sawPavilionCinderBurst) this.playPavilionCinderBurst();
    if (sawReflectSilenced) this.playReflectSilenceBreak();
    if (sawLanternCounterBlast) this.playLanternCounterBlast();
    if (sawDualLanternBreaker) this.playDualLanternBreaker();
    if (sawDualLanternClearer) this.playDualLanternClearer();
    if (sawPillarBlock) {
      if (arena?.id === 'bamboo_grove') {
        this.playBambooBlock();
      } else {
        this.playPillarBlock();
      }
    }
    if (sawBlast) this.playHeavyBlast();
    if (highestWeaponSwTier >= 3) {
      const ctx = this.getReadyContext();
      if (ctx && this.masterGain) {
        // Match lantern_flame pitch (440.0Hz) for ember_blast shockwaves; bronze_bell plays its own 587.33Hz harmonic in playBronzeBell
        this.playWeaponTierHarmonic(ctx, ctx.currentTime, highestWeaponSwTier, 440.0);
      }
    }
  }

  /** Trigger Walker #7 「阵图师」 stake-placement and array-detonation cues once per newly created id. */
  handleFormation(
    nodes?: readonly FormationNode[],
    detonations?: readonly FormationDetonationEffect[],
  ): void {
    const nodeCount = nodes ? nodes.length : 0;
    const detCount = detonations ? detonations.length : 0;
    if (nodeCount === 0 && detCount === 0) {
      if (this.seenFormationNodeIds.size > 0) {
        this.seenFormationNodeIds.clear();
      }
      if (this.seenFormationDetonationIds.size > 0) {
        this.seenFormationDetonationIds.clear();
      }
      return;
    }

    let placedCount = 0;
    if (nodes && nodeCount > 0) {
      this.activeFormationNodeIds.clear();
      for (let i = 0; i < nodeCount; i++) {
        const id = nodes[i]!.id;
        this.activeFormationNodeIds.add(id);
        if (!this.seenFormationNodeIds.has(id)) {
          this.seenFormationNodeIds.add(id);
          placedCount = nodeCount;
        }
      }
      for (const id of this.seenFormationNodeIds) {
        if (!this.activeFormationNodeIds.has(id)) {
          this.seenFormationNodeIds.delete(id);
        }
      }
    } else if (this.seenFormationNodeIds.size > 0) {
      this.seenFormationNodeIds.clear();
    }

    let detNodeCount = 0;
    let detEnemiesHit = 0;
    if (detonations && detCount > 0) {
      this.activeFormationDetonationIds.clear();
      for (let i = 0; i < detCount; i++) {
        const det = detonations[i]!;
        this.activeFormationDetonationIds.add(det.id);
        if (!this.seenFormationDetonationIds.has(det.id)) {
          this.seenFormationDetonationIds.add(det.id);
          if (det.nodes.length >= detNodeCount) {
            detNodeCount = det.nodes.length;
            detEnemiesHit = det.enemiesHit;
          }
        }
      }
      for (const id of this.seenFormationDetonationIds) {
        if (!this.activeFormationDetonationIds.has(id)) {
          this.seenFormationDetonationIds.delete(id);
        }
      }
    } else if (this.seenFormationDetonationIds.size > 0) {
      this.seenFormationDetonationIds.clear();
    }

    if (detNodeCount > 0) {
      this.playFormationDetonate(detNodeCount, detEnemiesHit);
    } else if (placedCount > 0) {
      this.playFormationNodePlace(placedCount);
    }
  }

  /**
   * Edge-triggered cues for early/mid-game Sumi-e enemies (Ink Frog leap, Folding Fan snap-open)
   * and arena terrain footsteps (Winding Pavilion shallow-ink wade, Bamboo Grove frost-glaze glide).
   * Zero per-frame allocation.
   */
  handleEarlyEnemiesAndTerrain(
    enemies?: readonly EnemyEntity[],
    player?: Readonly<PlayerState> | null,
    arena?: ArenaConfig | null,
    phase?: GamePhase,
  ): void {
    if (phase && phase !== 'combat') {
      if (this.seenLeapingFrogIds.size > 0) this.seenLeapingFrogIds.clear();
      if (this.seenFanTelegraphIds.size > 0) this.seenFanTelegraphIds.clear();
      return;
    }

    let sawFrogLeap = false;
    let sawFanSnap = false;
    const count = enemies ? enemies.length : 0;
    if (enemies && count > 0) {
      this.activeLeapingFrogIds.clear();
      this.activeFanTelegraphIds.clear();
      for (let i = 0; i < count; i++) {
        const e = enemies[i]!;
        if (e.hp <= 0) continue;
        if (e.kind === 'ink_frog' && e.aiState === 'charge') {
          this.activeLeapingFrogIds.add(e.id);
          if (!this.seenLeapingFrogIds.has(e.id)) {
            this.seenLeapingFrogIds.add(e.id);
            if (this.isWithinAudibleRange(e.x, e.y, player)) {
              sawFrogLeap = true;
            }
          }
        } else if (e.kind === 'folding_fan' && e.aiState === 'telegraph') {
          this.activeFanTelegraphIds.add(e.id);
          if (!this.seenFanTelegraphIds.has(e.id)) {
            this.seenFanTelegraphIds.add(e.id);
            if (this.isWithinAudibleRange(e.x, e.y, player)) {
              sawFanSnap = true;
            }
          }
        }
      }
      if (this.seenLeapingFrogIds.size > 0) {
        for (const id of this.seenLeapingFrogIds) {
          if (!this.activeLeapingFrogIds.has(id)) {
            this.seenLeapingFrogIds.delete(id);
          }
        }
      }
      if (this.seenFanTelegraphIds.size > 0) {
        for (const id of this.seenFanTelegraphIds) {
          if (!this.activeFanTelegraphIds.has(id)) {
            this.seenFanTelegraphIds.delete(id);
          }
        }
      }
    } else {
      if (this.seenLeapingFrogIds.size > 0) this.seenLeapingFrogIds.clear();
      if (this.seenFanTelegraphIds.size > 0) this.seenFanTelegraphIds.clear();
    }

    if (sawFrogLeap) this.playInkFrogLeap();
    if (sawFanSnap) this.playFoldingFanSnap();

    if (
      arena &&
      arena.terrainZones &&
      arena.terrainZones.length > 0 &&
      player &&
      player.hp > 0 &&
      player.dashActiveTimer <= 0
    ) {
      const speedSq = player.vx * player.vx + player.vy * player.vy;
      if (speedSq > 625) {
        const zone = getTerrainZoneAt(player.x, player.y, arena);
        if (zone?.kind === 'shallow_ink') {
          this.playShallowInkWade();
        } else if (zone?.kind === 'frost_glaze') {
          this.playFrostGlideStep();
        }
      }
    }
  }

  /**
   * Zero-alloc edge-triggered audio feedback for Resilient elite armor clinks (non-crit, non-DoT,
   * non-armor-broken hits), Splitting elite death fission pops (matching CombatSim `!isSplitChild`),
   * and Reflecting elite charge warnings & counter-shot ricochets.
   */
  handleEliteAffixFeedback(
    events?: readonly SimEvent[],
    enemies?: readonly EnemyEntity[],
    phase?: GamePhase,
    player?: Readonly<PlayerState> | null,
  ): void {
    if (phase && phase !== 'combat') {
      if (this.trackedSplittingEliteIds.size > 0) this.trackedSplittingEliteIds.clear();
      if (this.activeSplittingEliteIds.size > 0) this.activeSplittingEliteIds.clear();
      if (this.trackedResilientEliteIds.size > 0) this.trackedResilientEliteIds.clear();
      if (this.activeResilientEliteIds.size > 0) this.activeResilientEliteIds.clear();
      if (this.activeArmorBrokenResilientIds.size > 0) {
        this.activeArmorBrokenResilientIds.clear();
      }
      if (this.prevReflectHitCountByEnemyId.size > 0) {
        this.prevReflectHitCountByEnemyId.clear();
      }
      if (this.prevReflectCooldownByEnemyId.size > 0) {
        this.prevReflectCooldownByEnemyId.clear();
      }
      if (this.activeReflectEnemyIds.size > 0) {
        this.activeReflectEnemyIds.clear();
      }
      return;
    }

    this.activeSplittingEliteIds.clear();
    this.activeResilientEliteIds.clear();
    this.activeArmorBrokenResilientIds.clear();
    this.activeReflectEnemyIds.clear();

    let sawReflectChargeWarn = false;
    let sawReflectCounterShot = false;
    const enemyCount = enemies ? enemies.length : 0;
    if (enemies && enemyCount > 0) {
      for (let i = 0; i < enemyCount; i++) {
        const e = enemies[i]!;
        if (e.hp <= 0 || e.affixes.length === 0) continue;
        if (!e.isSplitChild && e.affixes.includes('splitting')) {
          this.activeSplittingEliteIds.add(e.id);
        }
        if (e.affixes.includes('resilient')) {
          if ((e.armorBreakTimer ?? 0) > 0) {
            this.activeArmorBrokenResilientIds.add(e.id);
          } else {
            this.activeResilientEliteIds.add(e.id);
          }
        }
        if (e.affixes.includes('reflecting')) {
          this.activeReflectEnemyIds.add(e.id);
          const prevHits = this.prevReflectHitCountByEnemyId.get(e.id) ?? 0;
          const curHits = e.reflectHitCount ?? 0;
          const prevCd = this.prevReflectCooldownByEnemyId.get(e.id) ?? 0;
          const curCd = e.reflectCooldown ?? 0;
          const silenced = (e.reflectSilenceTimer ?? 0) > 0;
          if (this.isWithinAudibleRange(e.x, e.y, player)) {
            if (!silenced && prevHits < 2 && curHits >= 2) {
              sawReflectChargeWarn = true;
            }
            if (prevCd <= 0 && curCd > 0) {
              sawReflectCounterShot = true;
            }
          }
          this.prevReflectHitCountByEnemyId.set(e.id, curHits);
          this.prevReflectCooldownByEnemyId.set(e.id, curCd);
        }
      }
    }

    if (this.prevReflectHitCountByEnemyId.size > this.activeReflectEnemyIds.size) {
      for (const id of this.prevReflectHitCountByEnemyId.keys()) {
        if (!this.activeReflectEnemyIds.has(id)) {
          this.prevReflectHitCountByEnemyId.delete(id);
        }
      }
    }
    if (this.prevReflectCooldownByEnemyId.size > this.activeReflectEnemyIds.size) {
      for (const id of this.prevReflectCooldownByEnemyId.keys()) {
        if (!this.activeReflectEnemyIds.has(id)) {
          this.prevReflectCooldownByEnemyId.delete(id);
        }
      }
    }

    let sawSplitPop = false;
    let sawResilientClink = false;
    const evCount = events ? events.length : 0;
    if (events && evCount > 0) {
      for (let i = 0; i < evCount; i++) {
        const ev = events[i]!;
        if (ev.type === 'enemy_killed') {
          if (
            this.trackedSplittingEliteIds.has(ev.enemyId) &&
            this.isWithinAudibleRange(ev.x, ev.y, player)
          ) {
            sawSplitPop = true;
          }
        } else if (ev.type === 'damage_dealt') {
          if (ev.isDot === true || ev.crit) continue;
          if (
            (this.activeResilientEliteIds.has(ev.enemyId) ||
              (this.trackedResilientEliteIds.has(ev.enemyId) &&
                !this.activeArmorBrokenResilientIds.has(ev.enemyId))) &&
            this.isWithinAudibleRange(ev.x, ev.y, player)
          ) {
            sawResilientClink = true;
          }
        }
      }
    }

    if (this.trackedSplittingEliteIds.size > 0) this.trackedSplittingEliteIds.clear();
    for (const id of this.activeSplittingEliteIds) {
      this.trackedSplittingEliteIds.add(id);
    }
    if (this.trackedResilientEliteIds.size > 0) this.trackedResilientEliteIds.clear();
    for (const id of this.activeResilientEliteIds) {
      this.trackedResilientEliteIds.add(id);
    }

    if (sawSplitPop) this.playEliteSplitPop();
    if (sawResilientClink) this.playResilientArmorClink();
    if (sawReflectCounterShot) {
      this.playReflectCounterShot();
    } else if (sawReflectChargeWarn) {
      this.playReflectChargeWarn();
    }
  }

  /**
   * Zero-alloc edge-triggered Near-Miss Bullet Graze ("墨影擦弹") cue when an enemy projectile
   * skims within 24px of the player perimeter (or passes through during dash i-frames) without damage.
   */
  handleBulletGraze(
    projectiles?: readonly ProjectileEntity[],
    player?: Readonly<PlayerState> | null,
    phase?: GamePhase,
  ): void {
    if (phase && phase !== 'combat') {
      if (this.seenGrazedProjectileIds.size > 0) this.seenGrazedProjectileIds.clear();
      if (this.activeGrazedProjectileIds.size > 0) this.activeGrazedProjectileIds.clear();
      return;
    }

    const count = projectiles ? projectiles.length : 0;
    if (!projectiles || count === 0 || !player || player.hp <= 0) {
      if (this.seenGrazedProjectileIds.size > 0) this.seenGrazedProjectileIds.clear();
      if (this.activeGrazedProjectileIds.size > 0) this.activeGrazedProjectileIds.clear();
      return;
    }

    const isDashing = player.dashActiveTimer > 0;
    const isHurt = player.hurtTimer > 0;
    let sawGraze = false;
    let sawDashGraze = false;
    this.activeGrazedProjectileIds.clear();

    for (let i = 0; i < count; i++) {
      const proj = projectiles[i]!;
      if (proj.owner !== 'enemy') continue;
      const contactR = player.radius + proj.radius;
      const grazeR = contactR + 24;
      const dx = proj.x - player.x;
      const dy = proj.y - player.y;
      const distSq = dx * dx + dy * dy;
      if (distSq > grazeR * grazeR) continue;
      if (!isDashing && distSq <= contactR * contactR) continue;

      this.activeGrazedProjectileIds.add(proj.id);
      if (!this.seenGrazedProjectileIds.has(proj.id)) {
        this.seenGrazedProjectileIds.add(proj.id);
        if (!isHurt) {
          sawGraze = true;
          if (isDashing) sawDashGraze = true;
        }
      }
    }

    if (this.seenGrazedProjectileIds.size > 0) {
      for (const id of this.seenGrazedProjectileIds) {
        if (!this.activeGrazedProjectileIds.has(id)) {
          this.seenGrazedProjectileIds.delete(id);
        }
      }
    }

    if (sawGraze) {
      this.playBulletGraze(sawDashGraze);
    }
  }

  /**
   * Edge-triggered final-5s dawn countdown watchman cue ("五更打更") on non-Boss combat nights.
   * Fires strictly once per whole second crossing (5 -> 4 -> 3 -> 2 -> 1).
   */
  handleDawnCountdown(
    nightTimeRemaining: number,
    phase: GamePhase,
    bossAlive: boolean,
  ): void {
    if (
      phase !== 'combat' ||
      bossAlive ||
      !Number.isFinite(nightTimeRemaining) ||
      nightTimeRemaining <= 0 ||
      nightTimeRemaining > 5
    ) {
      this.lastDawnCountdownSec = 0;
      return;
    }

    const sec = Math.ceil(nightTimeRemaining);
    if (sec >= 1 && sec <= 5 && sec !== this.lastDawnCountdownSec) {
      if (this.lastDawnCountdownSec === 0 || sec < this.lastDawnCountdownSec) {
        this.lastDawnCountdownSec = sec;
        this.playDawnCountdownTick(sec);
      }
    }
  }

  /**
   * Edge-triggered elemental status audio cues: crystalline frost-lock snap when foes freeze,
   * and eerie nether-ember whisper when contagious burn (冥烬) ignites or spreads.
   * Zero per-frame allocations (reuses instance-owned Set buffers).
   */
  handleElementalStatusFeedback(
    enemies: readonly EnemyEntity[],
    phase: GamePhase = 'combat',
  ): void {
    if (phase !== 'combat' || enemies.length === 0) {
      if (this.seenFrozenEnemyIds.size > 0) this.seenFrozenEnemyIds.clear();
      if (this.activeFrozenEnemyIds.size > 0) this.activeFrozenEnemyIds.clear();
      if (this.seenContagiousEnemyIds.size > 0) this.seenContagiousEnemyIds.clear();
      if (this.activeContagiousEnemyIds.size > 0) this.activeContagiousEnemyIds.clear();
      return;
    }

    this.activeFrozenEnemyIds.clear();
    this.activeContagiousEnemyIds.clear();
    let newFrozenCount = 0;
    let newContagiousCount = 0;

    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e.hp <= 0) continue;
      if (e.frozenTimer > 0) {
        this.activeFrozenEnemyIds.add(e.id);
        if (!this.seenFrozenEnemyIds.has(e.id)) {
          this.seenFrozenEnemyIds.add(e.id);
          newFrozenCount += 1;
        }
      }
      if (e.burnTimer > 0 && e.contagiousBurn) {
        this.activeContagiousEnemyIds.add(e.id);
        if (!this.seenContagiousEnemyIds.has(e.id)) {
          this.seenContagiousEnemyIds.add(e.id);
          newContagiousCount += 1;
        }
      }
    }

    if (this.seenFrozenEnemyIds.size > 0) {
      for (const id of this.seenFrozenEnemyIds) {
        if (!this.activeFrozenEnemyIds.has(id)) {
          this.seenFrozenEnemyIds.delete(id);
        }
      }
    }
    if (this.seenContagiousEnemyIds.size > 0) {
      for (const id of this.seenContagiousEnemyIds) {
        if (!this.activeContagiousEnemyIds.has(id)) {
          this.seenContagiousEnemyIds.delete(id);
        }
      }
    }

    if (newFrozenCount > 0) {
      this.playFrostFreezeSnap(newFrozenCount);
    }
    if (newContagiousCount > 0) {
      this.playContagiousBurnIgnite(newContagiousCount);
    }
  }

  /**
   * Edge-triggered audio tells for 7 mid/late signature tactical enemies:
   * lantern_ghost fuse ignition, crow_flock dive whoosh, inkstone_golem slam windup,
   * paper_kite aim-lock (with N4+ elite 3-way fan pitch lift), talisman_doll paper-rip split,
   * shadow_umbrella frontal 130° shield block thump, and night_watchman gong mallet windup.
   * Zero per-frame allocations (reuses instance-owned Set buffers).
   */
  handleMidLateEnemyTells(
    events: readonly SimEvent[],
    enemies: readonly EnemyEntity[],
    phase: GamePhase = 'combat',
    night = 1,
    player?: Readonly<PlayerState> | null,
  ): void {
    if (phase !== 'combat') {
      this.seenFusingGhostIds.clear();
      this.activeFusingGhostIds.clear();
      this.seenChargingCrowIds.clear();
      this.activeChargingCrowIds.clear();
      this.seenGolemWindupIds.clear();
      this.activeGolemWindupIds.clear();
      this.seenKiteTelegraphIds.clear();
      this.activeKiteTelegraphIds.clear();
      this.trackedTalismanDollIds.clear();
      this.activeTalismanDollIds.clear();
      this.seenWatchmanWindupIds.clear();
      this.activeWatchmanWindupIds.clear();
      return;
    }

    // 1. Talisman doll paper-rip split + Shadow Umbrella frontal 130° shield block deflection
    let sawDollSplit = false;
    let sawUmbrellaBlock = false;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (
        ev.type === 'enemy_killed' &&
        ev.kind === 'talisman_doll' &&
        this.trackedTalismanDollIds.has(ev.enemyId)
      ) {
        if (this.isWithinAudibleRange(ev.x, ev.y, player)) {
          sawDollSplit = true;
        }
        this.trackedTalismanDollIds.delete(ev.enemyId);
      } else if (
        !sawUmbrellaBlock &&
        player &&
        ev.type === 'damage_dealt' &&
        !ev.isDot &&
        !ev.isSpell
      ) {
        if (!this.isWithinAudibleRange(ev.x, ev.y, player)) continue;
        for (let j = 0; j < enemies.length; j++) {
          const e = enemies[j];
          if (e.id !== ev.enemyId) continue;
          if (
            e.kind === 'shadow_umbrella' &&
            e.hp > 0 &&
            !(e.armorBreakTimer !== undefined && e.armorBreakTimer > 0)
          ) {
            const incoming = Math.atan2(player.y - e.y, player.x - e.x);
            const dAngle = incoming - e.facingAngle;
            const diff = Math.abs(Math.atan2(Math.sin(dAngle), Math.cos(dAngle)));
            if (diff <= SHADOW_UMBRELLA_SHIELD_HALF_RAD) {
              sawUmbrellaBlock = true;
            }
          }
          break;
        }
      }
    }
    if (sawDollSplit) {
      this.playTalismanDollSplit();
    }
    if (sawUmbrellaBlock) {
      this.playUmbrellaShieldBlock();
    }

    this.activeFusingGhostIds.clear();
    this.activeChargingCrowIds.clear();
    this.activeGolemWindupIds.clear();
    this.activeKiteTelegraphIds.clear();
    this.activeTalismanDollIds.clear();
    this.activeWatchmanWindupIds.clear();

    let sawFuse = false;
    let sawCrowDive = false;
    let sawGolemWindup = false;
    let sawKiteDraw = false;
    let sawEliteKiteDraw = false;
    let sawWatchmanWindup = false;

    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e.hp <= 0) continue;

      if (e.kind === 'lantern_ghost' && e.aiState === 'fuse') {
        this.activeFusingGhostIds.add(e.id);
        if (!this.seenFusingGhostIds.has(e.id)) {
          this.seenFusingGhostIds.add(e.id);
          if (this.isWithinAudibleRange(e.x, e.y, player)) {
            sawFuse = true;
          }
        }
      } else if (e.kind === 'crow_flock' && e.aiState === 'charge') {
        this.activeChargingCrowIds.add(e.id);
        if (!this.seenChargingCrowIds.has(e.id)) {
          this.seenChargingCrowIds.add(e.id);
          if (this.isWithinAudibleRange(e.x, e.y, player)) {
            sawCrowDive = true;
          }
        }
      } else if (e.kind === 'inkstone_golem' && e.aiState === 'telegraph') {
        this.activeGolemWindupIds.add(e.id);
        if (!this.seenGolemWindupIds.has(e.id)) {
          this.seenGolemWindupIds.add(e.id);
          if (this.isWithinAudibleRange(e.x, e.y, player)) {
            sawGolemWindup = true;
          }
        }
      } else if (e.kind === 'paper_kite' && e.aiState === 'telegraph') {
        this.activeKiteTelegraphIds.add(e.id);
        if (!this.seenKiteTelegraphIds.has(e.id)) {
          this.seenKiteTelegraphIds.add(e.id);
          if (this.isWithinAudibleRange(e.x, e.y, player)) {
            sawKiteDraw = true;
            if (e.elite && night >= PAPER_KITE_ELITE_MIN_NIGHT) {
              sawEliteKiteDraw = true;
            }
          }
        }
      } else if (e.kind === 'night_watchman' && e.aiState === 'telegraph') {
        this.activeWatchmanWindupIds.add(e.id);
        if (!this.seenWatchmanWindupIds.has(e.id)) {
          this.seenWatchmanWindupIds.add(e.id);
          if (this.isWithinAudibleRange(e.x, e.y, player)) {
            sawWatchmanWindup = true;
          }
        }
      } else if (
        e.kind === 'talisman_doll' &&
        !e.isSplitChild &&
        !(e.affixes.length > 0 && e.affixes.includes('splitting'))
      ) {
        this.activeTalismanDollIds.add(e.id);
        this.trackedTalismanDollIds.add(e.id);
      }
    }

    if (this.seenFusingGhostIds.size > 0) {
      for (const id of this.seenFusingGhostIds) {
        if (!this.activeFusingGhostIds.has(id)) this.seenFusingGhostIds.delete(id);
      }
    }
    if (this.seenChargingCrowIds.size > 0) {
      for (const id of this.seenChargingCrowIds) {
        if (!this.activeChargingCrowIds.has(id)) this.seenChargingCrowIds.delete(id);
      }
    }
    if (this.seenGolemWindupIds.size > 0) {
      for (const id of this.seenGolemWindupIds) {
        if (!this.activeGolemWindupIds.has(id)) this.seenGolemWindupIds.delete(id);
      }
    }
    if (this.seenKiteTelegraphIds.size > 0) {
      for (const id of this.seenKiteTelegraphIds) {
        if (!this.activeKiteTelegraphIds.has(id)) this.seenKiteTelegraphIds.delete(id);
      }
    }
    if (this.trackedTalismanDollIds.size > 0) {
      for (const id of this.trackedTalismanDollIds) {
        if (!this.activeTalismanDollIds.has(id)) this.trackedTalismanDollIds.delete(id);
      }
    }
    if (this.seenWatchmanWindupIds.size > 0) {
      for (const id of this.seenWatchmanWindupIds) {
        if (!this.activeWatchmanWindupIds.has(id)) this.seenWatchmanWindupIds.delete(id);
      }
    }

    if (sawFuse) this.playLanternGhostFuse();
    if (sawCrowDive) this.playCrowDiveWhoosh();
    if (sawGolemWindup) this.playInkstoneWindup();
    if (sawKiteDraw) this.playPaperKiteDraw(sawEliteKiteDraw);
    if (sawWatchmanWindup) this.playWatchmanWindup();
  }

  resetTransient(): void {
    this.seenShockwaveIds.clear();
    this.activeShockwaveIds.clear();
    this.seenFormationNodeIds.clear();
    this.activeFormationNodeIds.clear();
    this.seenFormationDetonationIds.clear();
    this.activeFormationDetonationIds.clear();
    this.seenLeapingFrogIds.clear();
    this.activeLeapingFrogIds.clear();
    this.seenFanTelegraphIds.clear();
    this.activeFanTelegraphIds.clear();
    this.trackedSplittingEliteIds.clear();
    this.activeSplittingEliteIds.clear();
    this.trackedResilientEliteIds.clear();
    this.activeResilientEliteIds.clear();
    this.activeArmorBrokenResilientIds.clear();
    this.prevReflectHitCountByEnemyId.clear();
    this.prevReflectCooldownByEnemyId.clear();
    this.activeReflectEnemyIds.clear();
    this.seenGrazedProjectileIds.clear();
    this.activeGrazedProjectileIds.clear();
    this.seenFrozenEnemyIds.clear();
    this.activeFrozenEnemyIds.clear();
    this.seenContagiousEnemyIds.clear();
    this.activeContagiousEnemyIds.clear();
    this.seenFusingGhostIds.clear();
    this.activeFusingGhostIds.clear();
    this.seenChargingCrowIds.clear();
    this.activeChargingCrowIds.clear();
    this.seenGolemWindupIds.clear();
    this.activeGolemWindupIds.clear();
    this.seenKiteTelegraphIds.clear();
    this.activeKiteTelegraphIds.clear();
    this.trackedTalismanDollIds.clear();
    this.activeTalismanDollIds.clear();
    this.seenWatchmanWindupIds.clear();
    this.activeWatchmanWindupIds.clear();
    this.firedWeapons.clear();
    this.autoPickupStreak = 0;
    this.lastFreezeSnapAt = -1;
    this.lastContagiousBurnAt = -1;
    this.lastLanternFuseAt = -1;
    this.lastCrowDiveAt = -1;
    this.lastGolemWindupAt = -1;
    this.lastKiteDrawAt = -1;
    this.lastTalismanSplitAt = -1;
    this.lastUmbrellaBlockAt = -1;
    this.lastWatchmanWindupAt = -1;
    this.lastCardDrawAt = -1;
    this.lastCardBurnoutAt = -1;
    this.lastHandRevealChimeAt = -1;
    this.lastLanternSpawnAt = -1;
    this.lastLanternRangeAt = -1;
    this.lastFrostGlideAt = -1;
    this.lastBambooBlockAt = -1;
    this.lastWellspringSpawnAt = -1;
    this.lastDualLanternSpawnAt = -1;
    this.lastReflectChargeWarnAt = -10;
    this.lastReflectCounterShotAt = -10;
    this.lastPlayerDefeatAt = -10;
    this.lastShopBuyAt = -10;
    this.lastWeaponSynthAt = -10;
    this.lastShopRerollAt = -10;
    this.lastShopCraftAt = -10;
    this.lastShopSellAt = -10;
    this.lastShopUiClickAt = -10;
    this.lastCardSelectAt = -10;
    this.lastNightStartAt = -10;
    this.lastPickupAt = -1;
    this.lastSpellImpactAt = -1;
    this.lastScoreStepAt = -1;
    this.lastDashAt = -1;
    this.lastDodgeAt = -1;
    this.lastLowHpBeatAt = -1;
    this.lastInkPulseAt = -1;
    this.lastInkTideAt = -1;
    this.lastHealAt = -1;
    this.lastTierChimeAt = -1;
    this.lastBossEntranceAt = -1;
    this.lastBossFanLockAt = -1;
    this.lastBossFanWhipAt = -1;
    this.lastBossVerdictWindupAt = -1;
    this.lastBossVerdictSlamAt = -1;
    this.lastBossVerdictCrossAt = -1;
    this.lastBossSummonAt = -1;
    this.lastBossGongAt = -1;
    this.lastBossExposeAt = -1;
    this.lastBossImpactAt = -1;
    this.lastBossExposePunishAt = -1;
    this.lastPaperJudgePhaseAt = -1;
    this.lastPaperJudgeTabletSlamAt = -1;
    this.lastPaperJudgeDefeatAt = -1;
    this.lastInkSeaEntranceAt = -1;
    this.lastInkSeaSwellAt = -1;
    this.lastInkSeaPhaseSurgeAt = -1;
    this.lastInkSeaVortexAt = -1;
    this.lastInkSeaSealWindupAt = -1;
    this.lastInkSeaSealCollapseAt = -1;
    this.lastInkSeaVictoryAt = -1;
    this.lastPavilionEntranceAt = -1;
    this.lastPavilionSwellAt = -1;
    this.lastPavilionPillarIgniteAt = -1;
    this.lastPavilionCinderBurstAt = -1;
    this.lastPavilionDefeatAt = -1;
    this.lastPavilionRingAt = -1;
    this.lastPavilionCarouselAt = -1;
    this.lastPavilionSpinReverseAt = -1;
    this.lastReflectSilenceAt = -1;
    this.lastLanternCounterBlastAt = -1;
    this.lastDualLanternBreakerAt = -1;
    this.lastDualLanternClearerAt = -1;
    this.lastFormationPlaceAt = -1;
    this.lastFormationDetonateAt = -1;
    this.lastPillarBlockAt = -1;
    this.lastInkFrogLeapAt = -1;
    this.lastFoldingFanSnapAt = -1;
    this.lastShallowInkWadeAt = -1;
    this.lastResilientArmorClinkAt = -1;
    this.lastEliteSplitPopAt = -1;
    this.lastBulletGrazeAt = -1;
    this.lastDawnTickAt = -1;
    this.lastDawnCountdownSec = 0;
    this.lastActionUnavailableAt = -1;
    this.trackedPaperJudgeId = -1;
    this.trackedPaperJudgeTransitionPhase = 0;
    this.trackedPaperJudgeTabletSlammed = false;
    this.trackedPaperJudgeCrossLocked = false;
    this.trackedPavilionId = -1;
    this.trackedPavilionPillarIgnited = false;
    this.trackedPavilionSpinDir = 0;
    this.trackedPavilionCarouselActive = false;
    this.trackedInkSeaLordId = -1;
    this.lastTrackedBossId = null;
    this.lastTrackedBossAttack = 'none';
    this.lastTrackedBossAimCount = 0;
    this.trackedFanLocked = false;
    this.trackedPavilionBeamLocked = false;
    this.trackedPavilionTransitionPhase = 0;
    this.trackedInkSeaCrossLocked = false;
    this.trackedInkSeaTransitionPhase = 0;
    this.trackedInkSeaBeat2Phase = 0;
    this.trackedBossExposed = false;
    this.suppressNextGongPulse = false;
    this.hitPitchIdx = 0;
    this.bgm.setClimaxDuck(false);
  }

  /**
   * Subtle pentatonic fifth (T3) & crystalline octave bronze-bell shimmer (T4) layered onto
   * high-tier forged weapons. Complete no-op for T1/T2.
   */
  private playWeaponTierHarmonic(
    ctx: AudioContext,
    now: number,
    tier: WeaponTier,
    baseHz: number,
  ): void {
    if (tier < 3 || !this.masterGain) return;
    if (now - this.lastTierChimeAt < 0.085) return;
    if (!this.reserveVoice(now, tier >= 4 ? 0.19 : 0.12)) return;
    this.lastTierChimeAt = now;

    // T3/T4 soft pentatonic perfect fifth shimmer
    const fifth = ctx.createOscillator();
    fifth.type = 'sine';
    fifth.frequency.setValueAtTime(baseHz * 1.5, now);

    const gFifth = ctx.createGain();
    gFifth.gain.setValueAtTime(0.0001, now);
    gFifth.gain.linearRampToValueAtTime(tier >= 4 ? 0.044 : 0.048, now + 0.007);
    gFifth.gain.exponentialRampToValueAtTime(0.0001, now + 0.115);

    fifth.connect(gFifth);
    gFifth.connect(this.masterGain);
    fifth.start(now);
    fifth.stop(now + 0.125);

    if (tier >= 4) {
      // T4 crystalline octave bronze-bell harmonic
      const oct = ctx.createOscillator();
      oct.type = 'sine';
      oct.frequency.setValueAtTime(baseHz * 2.0, now);

      const gOct = ctx.createGain();
      gOct.gain.setValueAtTime(0.0001, now);
      gOct.gain.linearRampToValueAtTime(0.056, now + 0.006);
      gOct.gain.exponentialRampToValueAtTime(0.0001, now + 0.175);

      oct.connect(gOct);
      gOct.connect(this.masterGain);
      oct.start(now);
      oct.stop(now + 0.185);
    }
  }

  /** Bandpass-filtered white noise sweep evoking a crisp ink brush stroke (optional T3/T4 shimmer). */
  playBrushSlash(tier: WeaponTier = 1): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;

    const now = ctx.currentTime;
    if (now - this.lastSlashAt < 0.045) return;
    if (!this.reserveVoice(now, 0.16)) return;
    this.lastSlashAt = now;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(2.3, now);
    filter.frequency.setValueAtTime(1450, now);
    filter.frequency.exponentialRampToValueAtTime(360, now + 0.13);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    src.start(now, 0, 0.15);
    src.stop(now + 0.16);

    if (tier >= 3) {
      this.playWeaponTierHarmonic(ctx, now, tier, 587.33);
    }
  }

  /** Crisp ink thud + subtle calligraphy snap transient on hit, plus resonant chime on crit. */
  playHit(crit: boolean): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (crit) {
      if (now - this.lastCritHitAt < 0.055) return;
    } else if (now - this.lastHitAt < 0.032) {
      return;
    }
    if (!this.reserveVoice(now, crit ? 0.19 : 0.09, crit)) return;
    if (crit) {
      this.lastCritHitAt = now;
    }
    this.lastHitAt = now;

    const pitch = HIT_PITCH_CYCLE[this.hitPitchIdx % HIT_PITCH_CYCLE.length];
    this.hitPitchIdx = (this.hitPitchIdx + 1) % HIT_PITCH_CYCLE.length;

    // Punchy low ink-impact body with subtle organic pitch variation
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime((crit ? 265 : 200) * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(68, now + 0.075);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(crit ? 0.32 : 0.22, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.095);

    // Crisp 22ms high-frequency ink-brush snap transient for unmistakable tactile contact
    if (this.noiseBuffer) {
      const snap = ctx.createBufferSource();
      snap.buffer = this.noiseBuffer;

      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.Q.setValueAtTime(2.0, now);
      hp.frequency.setValueAtTime((crit ? 2600 : 1950) * pitch, now);

      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.0001, now);
      sGain.gain.linearRampToValueAtTime(crit ? 0.14 : 0.09, now + 0.003);
      sGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);

      snap.connect(hp);
      hp.connect(sGain);
      sGain.connect(this.masterGain);
      snap.start(now, 0.05, 0.032);
      snap.stop(now + 0.035);
    }

    if (crit) {
      // Resonant metallic/cinnabar crit accent
      const ping = ctx.createOscillator();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(880, now);
      ping.frequency.exponentialRampToValueAtTime(1318.5, now + 0.045);

      const overtone = ctx.createOscillator();
      overtone.type = 'triangle';
      overtone.frequency.setValueAtTime(1760, now);

      const pingGain = ctx.createGain();
      pingGain.gain.setValueAtTime(0.0001, now);
      pingGain.gain.linearRampToValueAtTime(0.18, now + 0.006);
      pingGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

      const overGain = ctx.createGain();
      overGain.gain.setValueAtTime(0.0001, now);
      overGain.gain.linearRampToValueAtTime(0.07, now + 0.006);
      overGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);

      ping.connect(pingGain);
      overtone.connect(overGain);
      pingGain.connect(this.masterGain);
      overGain.connect(this.masterGain);

      ping.start(now);
      overtone.start(now);
      ping.stop(now + 0.19);
      overtone.stop(now + 0.13);
    }
  }

  /** Layered elemental spell impact crunch (frost shatter, ember crackle, thunder crack, shadow slice). */
  playSpellImpact(
    element: ElementType,
    hitCount = 1,
    crit = false,
    intensityScale = 1,
  ): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const safeHitCount = Number.isFinite(hitCount) ? hitCount : 1;
    if (now - this.lastSpellImpactAt < 0.055) return;
    if (!this.reserveVoice(now, 0.18, crit || safeHitCount >= 3)) return;
    this.lastSpellImpactAt = now;

    const clampedIntensity = Number.isFinite(intensityScale)
      ? Math.max(0.2, Math.min(1.5, intensityScale))
      : 1.0;
    const scale = (safeHitCount >= 3 ? 1.18 : 1.0) * clampedIntensity;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    switch (element) {
      case 'frost':
        // Crystalline ice-crack ping
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(crit ? 1568 : 1318.5, now);
        osc.frequency.exponentialRampToValueAtTime(740, now + 0.11);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.19 * scale, now + 0.005);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
        break;
      case 'ember':
        // Warm crackling punch
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(220, now);
        osc.frequency.exponentialRampToValueAtTime(72, now + 0.13);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.16 * scale, now + 0.006);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
        break;
      case 'thunder':
        // Snappy electric arc crack
        osc.type = 'square';
        osc.frequency.setValueAtTime(crit ? 1175 : 988, now);
        osc.frequency.exponentialRampToValueAtTime(294, now + 0.09);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.14 * scale, now + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
        break;
      default:
        // Deep resonant shadow ink-slice
        osc.type = 'sine';
        osc.frequency.setValueAtTime(310, now);
        osc.frequency.exponentialRampToValueAtTime(98, now + 0.14);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.24 * scale, now + 0.006);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
        break;
    }

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.17);

    if (crit) {
      this.playHit(true);
    }
  }

  /** Deep pine-soot ink pulse when an ink_seal card overflows and detonates (180px AoE). */
  playInkSealPulse(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (now - this.lastInkPulseAt < 0.08) return;
    if (!this.reserveVoice(now, 0.22, true)) return;
    this.lastInkPulseAt = now;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(58, now + 0.18);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.28, now + 0.007);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.21);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(1.6, now);
      bp.frequency.setValueAtTime(1150, now);
      bp.frequency.exponentialRampToValueAtTime(280, now + 0.16);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.16, now + 0.008);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);

      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now, 0.15, 0.18);
      src.stop(now + 0.19);
    }
  }

  /** Soft pentatonic jade double-chime confirming spell lifesteal HP recovery. */
  playSpellHeal(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (now - this.lastHealAt < 0.15) return;
    if (!this.reserveVoice(now, 0.24)) return;
    this.lastHealAt = now;

    for (let i = 0; i < SPELL_HEAL_NOTES_HZ.length; i++) {
      const t0 = now + i * 0.045;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(SPELL_HEAL_NOTES_HZ[i], t0);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(i === 0 ? 0.12 : 0.14, t0 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.19);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.2);
    }
  }

  /** Soft wet ink-splat pop when an ink spirit disperses, with harmonic accent on multi-kills. */
  playEnemyKill(killCount = 1): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (now - this.lastKillAt < 0.035) return;
    const isMulti = killCount >= 2;
    if (!this.reserveVoice(now, isMulti ? 0.17 : 0.12, isMulti)) return;
    this.lastKillAt = now;

    // Liquid bubble pop
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isMulti ? 320 : 280, now);
    osc.frequency.exponentialRampToValueAtTime(isMulti ? 580 : 510, now + 0.028);
    osc.frequency.exponentialRampToValueAtTime(135, now + 0.1);

    const oscGain = ctx.createGain();
    oscGain.gain.setValueAtTime(0.0001, now);
    oscGain.gain.linearRampToValueAtTime(isMulti ? 0.26 : 0.22, now + 0.008);
    oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

    osc.connect(oscGain);
    oscGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.12);

    if (isMulti) {
      // Crisp pentatonic flourish rewarding multi-kills (e.g. frost_thunder splash / AoE cleave)
      const chime = ctx.createOscillator();
      chime.type = 'triangle';
      const chimeHz = killCount >= 4 ? 1174.66 : 880.0;
      chime.frequency.setValueAtTime(chimeHz, now + 0.01);
      chime.frequency.exponentialRampToValueAtTime(chimeHz * 1.12, now + 0.09);

      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(0.0001, now + 0.01);
      cGain.gain.linearRampToValueAtTime(0.11, now + 0.018);
      cGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);

      chime.connect(cGain);
      cGain.connect(this.masterGain);
      chime.start(now + 0.01);
      chime.stop(now + 0.16);
    }

    // Subtle soft splat noise tail
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(900, now);
      lp.frequency.exponentialRampToValueAtTime(240, now + 0.09);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.11, now + 0.008);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);

      src.connect(lp);
      lp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now, 0.1, 0.11);
      src.stop(now + 0.12);
    }
  }

  /**
   * Airy wind-and-cloak whoosh on dash layered with each Walker's signature Sumi-e acoustic motif.
   * Guarded by finite non-negative time, 0.09s rate limit, and voice budget.
   */
  playDash(walkerId?: WalkerId): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastDashAt >= 0 &&
      now >= this.lastDashAt &&
      now - this.lastDashAt < 0.09
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.2, true, true)) return;
    this.lastDashAt = now;

    const id: WalkerId = walkerId ?? 'lantern_bearer';

    // 1) Base airy cloak-whoosh tuned subtly per Walker (requires noiseBuffer)
    if (this.noiseBuffer) {
      let startCut = 420;
      let peakCut = 1650;
      let endCut = 520;
      let whooshGain = 0.24;
      if (id === 'book_burner') {
        startCut = 620;
        peakCut = 2300;
        endCut = 780;
        whooshGain = 0.22;
      } else if (id === 'frost_wanderer') {
        startCut = 880;
        peakCut = 2500;
        endCut = 1150;
        whooshGain = 0.2;
      } else if (id === 'thunder_disciple') {
        startCut = 1050;
        peakCut = 2750;
        endCut = 640;
        whooshGain = 0.21;
      } else if (id === 'faceless_actor') {
        startCut = 740;
        peakCut = 1900;
        endCut = 960;
        whooshGain = 0.2;
      }

      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.setValueAtTime(1.5, now);
      filter.frequency.setValueAtTime(startCut, now);
      filter.frequency.exponentialRampToValueAtTime(peakCut, now + 0.055);
      filter.frequency.exponentialRampToValueAtTime(endCut, now + 0.16);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(whooshGain, now + 0.024);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);

      src.start(now, 0.25, 0.18);
      src.stop(now + 0.19);
    }

    // 2) Walker-specific signature tonal accent (strictly consonant D-pentatonic, positive exp ramps)
    if (id === 'book_burner') {
      // Charred parchment ember-flick (D4 -> D3)
      const ember = ctx.createOscillator();
      ember.type = 'triangle';
      ember.frequency.setValueAtTime(293.66, now);
      ember.frequency.exponentialRampToValueAtTime(146.83, now + 0.1);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.068, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.115);
      ember.connect(g);
      g.connect(this.masterGain);
      ember.start(now);
      ember.stop(now + 0.125);
    } else if (id === 'frost_wanderer') {
      // Crystalline ice-petal wind shimmer (D6 -> F#6)
      const ice = ctx.createOscillator();
      ice.type = 'sine';
      ice.frequency.setValueAtTime(1174.66, now);
      ice.frequency.exponentialRampToValueAtTime(1479.98, now + 0.11);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.056, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.135);
      ice.connect(g);
      g.connect(this.masterGain);
      ice.start(now);
      ice.stop(now + 0.145);
    } else if (id === 'thunder_disciple') {
      // Crisp lightning-step snap zip
      const zip = ctx.createOscillator();
      zip.type = 'triangle';
      zip.frequency.setValueAtTime(1480, now);
      zip.frequency.exponentialRampToValueAtTime(370, now + 0.06);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.072, now + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.072);
      zip.connect(g);
      g.connect(this.masterGain);
      zip.start(now);
      zip.stop(now + 0.082);
    } else if (id === 'faceless_actor') {
      // Opera silk water-sleeve curved glide (A5 -> E5 -> B5)
      const silk = ctx.createOscillator();
      silk.type = 'sine';
      silk.frequency.setValueAtTime(880, now);
      silk.frequency.exponentialRampToValueAtTime(659.25, now + 0.055);
      silk.frequency.exponentialRampToValueAtTime(987.77, now + 0.13);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.052, now + 0.016);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.145);
      silk.connect(g);
      g.connect(this.masterGain);
      silk.start(now);
      silk.stop(now + 0.155);
    } else if (id === 'gambler') {
      // Brisk twin antique-brass coin flick (A6 -> D7-octave-safe 2349Hz)
      const c1 = ctx.createOscillator();
      c1.type = 'sine';
      c1.frequency.setValueAtTime(1760, now);
      const g1 = ctx.createGain();
      g1.gain.setValueAtTime(0.0001, now);
      g1.gain.linearRampToValueAtTime(0.052, now + 0.004);
      g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.068);
      c1.connect(g1);
      g1.connect(this.masterGain);
      c1.start(now);
      c1.stop(now + 0.076);

      const t2 = now + 0.038;
      const c2 = ctx.createOscillator();
      c2.type = 'sine';
      c2.frequency.setValueAtTime(2349.32, t2);
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.0001, t2);
      g2.gain.linearRampToValueAtTime(0.048, t2 + 0.004);
      g2.gain.exponentialRampToValueAtTime(0.0001, t2 + 0.068);
      c2.connect(g2);
      g2.connect(this.masterGain);
      c2.start(t2);
      c2.stop(t2 + 0.078);
    } else if (id === 'formation_master') {
      // Resonant pine-jade compass-glyph ping (F#5 + D6 D-pentatonic shimmer)
      const jade = ctx.createOscillator();
      jade.type = 'sine';
      jade.frequency.setValueAtTime(739.99, now);
      const jg = ctx.createGain();
      jg.gain.setValueAtTime(0.0001, now);
      jg.gain.linearRampToValueAtTime(0.056, now + 0.008);
      jg.gain.exponentialRampToValueAtTime(0.0001, now + 0.135);
      jade.connect(jg);
      jg.connect(this.masterGain);
      jade.start(now);
      jade.stop(now + 0.145);

      const over = ctx.createOscillator();
      over.type = 'triangle';
      over.frequency.setValueAtTime(1174.66, now);
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, now);
      og.gain.linearRampToValueAtTime(0.026, now + 0.008);
      og.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);
      over.connect(og);
      og.connect(this.masterGain);
      over.start(now);
      over.stop(now + 0.105);
    } else {
      // lantern_bearer: warm candle-gold wisp lift (D5 -> F#5)
      const wisp = ctx.createOscillator();
      wisp.type = 'sine';
      wisp.frequency.setValueAtTime(587.33, now);
      wisp.frequency.exponentialRampToValueAtTime(739.99, now + 0.085);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.05, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
      wisp.connect(g);
      g.connect(this.masterGain);
      wisp.start(now);
      wisp.stop(now + 0.12);
    }
  }

  /** Gentle Chinese pentatonic chime rising in pitch across pickup streaks. */
  playInkPickup(streak?: number): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (now - this.lastPickupAt < 0.042) return;

    let stepIndex: number;
    if (typeof streak === 'number' && Number.isFinite(streak)) {
      stepIndex = Math.max(0, Math.min(PENTATONIC_HZ.length - 1, Math.floor(streak)));
    } else {
      if (now - this.lastPickupAt > 0.9) {
        this.autoPickupStreak = 0;
      } else {
        this.autoPickupStreak = Math.min(
          PENTATONIC_HZ.length - 1,
          this.autoPickupStreak + 1,
        );
      }
      stepIndex = this.autoPickupStreak;
    }
    this.lastPickupAt = now;

    const freq = PENTATONIC_HZ[stepIndex];

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);

    const harmonic = ctx.createOscillator();
    harmonic.type = 'sine';
    harmonic.frequency.setValueAtTime(freq * 2, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    const harmGain = ctx.createGain();
    harmGain.gain.setValueAtTime(0.0001, now);
    harmGain.gain.linearRampToValueAtTime(0.035, now + 0.008);
    harmGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

    osc.connect(gain);
    harmonic.connect(harmGain);
    gain.connect(this.masterGain);
    harmGain.connect(this.masterGain);

    osc.start(now);
    harmonic.start(now);
    osc.stop(now + 0.19);
    harmonic.stop(now + 0.12);
  }

  /** Low muted temple war-drum thump when the Lantern Bearer takes damage. */
  playPlayerHurt(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    // Bypass voice-pool hard drop for critical player-damage cue while still tracking voice expiry
    this.reserveVoice(now, 0.25, true, true);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(125, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.21);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.42, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.25);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(320, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.18, now + 0.006);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);

      src.connect(lp);
      lp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now, 0.4, 0.14);
      src.stop(now + 0.15);
    }
  }

  /** Crisp silk-wind slipstream + pentatonic jade twin-chime ("避锋") when the player dodges an attack. */
  playPlayerDodge(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastDodgeAt >= 0 &&
      now >= this.lastDodgeAt &&
      now - this.lastDodgeAt < 0.08
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.18, true)) return;
    this.lastDodgeAt = now;

    // 1. Short high-pass silk-wind slipstream brush
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(2400, now);
      hp.frequency.exponentialRampToValueAtTime(1250, now + 0.085);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.11, now + 0.006);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

      src.connect(hp);
      hp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now, 0.06, 0.1);
      src.stop(now + 0.11);
    }

    // 2. Crisp pentatonic jade twin-bell chime (1046.5Hz -> 1318.51Hz, ~0.14s)
    const notes = [
      { freq: 1046.5, offset: 0, amp: 0.15, dur: 0.11 },
      { freq: 1318.51, offset: 0.036, amp: 0.13, dur: 0.12 },
    ];
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      const t0 = now + n.offset;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, t0);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(n.amp, t0 + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.dur);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + n.dur + 0.025);
    }
  }

  /**
   * Restrained double-thump night-watch drum heartbeat ("灯油告急") on low/critical HP crossing.
   * Built-in strict 6.0s cooldown prevents repetitive audio fatigue.
   */
  playLowHpHeartbeat(isCritical = false): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastLowHpBeatAt >= 0 &&
      now >= this.lastLowHpBeatAt &&
      now - this.lastLowHpBeatAt < 6.0
    ) {
      return;
    }
    this.reserveVoice(now, 0.38, true, true);
    this.lastLowHpBeatAt = now;

    const peakAmp = isCritical ? 0.24 : 0.19;
    const beats = [
      { offset: 0, startHz: 92, endHz: 52, amp: peakAmp, dur: 0.14 },
      { offset: 0.16, startHz: 84, endHz: 48, amp: peakAmp * 0.86, dur: 0.16 },
    ];
    for (let i = 0; i < beats.length; i++) {
      const b = beats[i];
      const t0 = now + b.offset;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(b.startHz, t0);
      osc.frequency.exponentialRampToValueAtTime(b.endHz, t0 + b.dur);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(b.amp, t0 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + b.dur);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + b.dur + 0.025);
    }
  }

  /** Warm resonant bronze temple bell harmonic signaling night survival. */
  playNightClear(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    // Slight detuning on paired fundamental gives authentic cast-bronze beating shimmer
    const partials: readonly { freq: number; gain: number; decay: number }[] = [
      { freq: 220.0, gain: 0.22, decay: 1.45 },
      { freq: 221.4, gain: 0.16, decay: 1.35 },
      { freq: 440.0, gain: 0.11, decay: 1.05 },
      { freq: 659.25, gain: 0.08, decay: 0.85 },
      { freq: 1108.73, gain: 0.045, decay: 0.55 },
    ];

    for (let i = 0; i < partials.length; i++) {
      const p = partials[i];
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(p.freq, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(p.gain, now + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + p.decay);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + p.decay + 0.04);
    }
  }

  /**
   * Single rising Chinese D-major pentatonic guzheng/bell pluck synced to each
   * scoring step in `ScoreAnimationUI.onStepTick`.
   * - `options.muted`: dry bamboo/paper tap for unbuilt high-card casts.
   * - `options.isWickOrSect` / `options.isXMult`: bright octave overtone highlight ding.
   */
  playScoreStep(stepIndex: number, options?: ScoreStepAudioOptions): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    const minGap = options?.isXMult === true ? 0.024 : 0.032;
    if (
      this.lastScoreStepAt >= 0 &&
      now >= this.lastScoreStepAt &&
      now - this.lastScoreStepAt < minGap
    ) {
      return;
    }
    this.lastScoreStepAt = now;

    if (options?.muted === true) {
      this.reserveVoice(now, 0.08, true, true);
      this.scheduleDryPaperTap(ctx, this.masterGain, now);
      return;
    }

    const safeStep = Number.isFinite(stepIndex) ? Math.floor(stepIndex) : 0;
    const clampedIdx = Math.max(
      0,
      Math.min(PENTATONIC_HZ.length - 1, safeStep),
    );
    const freq = PENTATONIC_HZ[clampedIdx];
    const amp = 0.13 + (clampedIdx / Math.max(1, PENTATONIC_HZ.length - 1)) * 0.08;
    this.reserveVoice(now, 0.22, true, true);
    this.schedulePentatonicPluck(ctx, this.masterGain, now, freq, amp);

    if (options?.isWickOrSect === true || options?.isXMult === true) {
      this.scheduleOctaveHighlightDing(
        ctx,
        this.masterGain,
        now,
        freq,
        options.isXMult === true,
      );
    }
  }

  /**
   * Resonant deep bass + cast-bronze gong climax scaled to `finalScore`, hand tier,
   * synergy level & elemental archetype, synced to `ScoreAnimationUI.onFinalBurst`.
   * Dry non-fusion high-card casts play a short dull flick instead of the bronze gong.
   */
  playScoreBurst(
    finalScore: number,
    isFusion = false,
    options?: ScoreBurstAudioOptions,
  ): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    const safeScore = Number.isFinite(finalScore) ? Math.max(0, finalScore) : 0;

    if (
      options?.handType === 'high_card' &&
      !isFusion &&
      (options.synergyLevel ?? 0) === 0
    ) {
      this.reserveVoice(now, 0.12, true, true);
      this.scheduleWeakHighCardFlick(ctx, this.masterGain, now);
      return;
    }

    const hasKeystone = Boolean(options?.keystone);
    this.reserveVoice(now, hasKeystone ? 1.05 : 0.95, true, true);
    this.scheduleScoreGongClimax(
      ctx,
      this.masterGain,
      now,
      safeScore,
      isFusion,
      options,
    );
  }

  /**
   * Rising Chinese pentatonic guzheng/bell arpeggio (one step per score step, capped at 8)
   * culminating in a resonant bass + bronze gong + archetype accent + optional 5-sect keystone flourish,
   * or a dry subdued flick for unbuilt high-card casts.
   */
  playSpellCast(breakdown: ScoreBreakdown): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    const isFusion = isValidFusionType(breakdown.fusionType);
    const handTier = getCastBurstHandTier(breakdown.handType, isFusion);
    const keystone = resolveActiveCastKeystone(breakdown);
    const synergyLevel =
      keystone !== null ? 2 : resolveCastSynergyLevel(breakdown);
    const safeScore = Number.isFinite(breakdown.finalScore)
      ? Math.max(0, breakdown.finalScore)
      : 0;

    if (handTier === 0 && synergyLevel === 0) {
      this.reserveVoice(now, 0.17, true, true);
      this.scheduleDryPaperTap(ctx, this.masterGain, now);
      this.scheduleWeakHighCardFlick(ctx, this.masterGain, now + 0.045);
      return;
    }

    const steps = Array.isArray(breakdown.steps) ? breakdown.steps : [];
    const rawSteps = steps.length > 0 ? steps.length : 3;
    const noteCount = Math.max(2, Math.min(8, rawSteps));
    const stepSpacing = 0.044;
    const impactAt = now + noteCount * stepSpacing + 0.015;
    this.reserveVoice(
      now,
      noteCount * stepSpacing + (keystone !== null ? 1.05 : 0.95),
      true,
      true,
    );

    // 1. Rising pentatonic guzheng pluck + wick/sect/xMult octave overtone shimmer
    for (let i = 0; i < noteCount; i++) {
      const t = now + i * stepSpacing;
      const freq = PENTATONIC_HZ[Math.min(PENTATONIC_HZ.length - 1, i)];
      const noteAmp = 0.12 + (i / noteCount) * 0.08;
      this.schedulePentatonicPluck(ctx, this.masterGain, t, freq, noteAmp);

      const step = steps[i];
      if (step) {
        const isXMult =
          typeof step.xMult === 'number' &&
          Number.isFinite(step.xMult) &&
          step.xMult > 1.001;
        const isWickOrSect =
          step.sourceType === 'wick' ||
          step.sourceType === 'sect' ||
          step.sourceType === 'fusion';
        if (isWickOrSect || isXMult) {
          this.scheduleOctaveHighlightDing(ctx, this.masterGain, t, freq, isXMult);
        }
      }
    }

    // 2. Climax resonant gong + bass impact + archetype accent + 5-sect keystone flourish
    this.scheduleScoreGongClimax(
      ctx,
      this.masterGain,
      impactAt,
      safeScore,
      isFusion,
      {
        handType: breakdown.handType,
        primaryElement: breakdown.primaryElement,
        fusionType: isFusion ? breakdown.fusionType! : undefined,
        synergyLevel,
        keystone,
      },
    );
  }

  private scheduleDryPaperTap(
    ctx: AudioContext,
    dest: GainNode,
    startTime: number,
  ): void {
    const t0 = Number.isFinite(startTime) ? Math.max(0, startTime) : ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, t0);
    osc.frequency.exponentialRampToValueAtTime(155, t0 + 0.065);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(0.075, t0 + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.07);

    osc.connect(gain);
    gain.connect(dest);
    osc.start(t0);
    osc.stop(t0 + 0.075);
  }

  private scheduleOctaveHighlightDing(
    ctx: AudioContext,
    dest: GainNode,
    startTime: number,
    baseFreq: number,
    isXMult: boolean,
  ): void {
    const t0 = Number.isFinite(startTime) ? Math.max(0, startTime) : ctx.currentTime;
    const safeFreq =
      Number.isFinite(baseFreq) && baseFreq > 0 ? baseFreq : PENTATONIC_HZ[0];
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(safeFreq * 2, t0);

    const gain = ctx.createGain();
    const amp = isXMult ? 0.06 : 0.042;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(amp, t0 + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.095);

    osc.connect(gain);
    gain.connect(dest);
    osc.start(t0);
    osc.stop(t0 + 0.105);
  }

  private scheduleWeakHighCardFlick(
    ctx: AudioContext,
    dest: GainNode,
    impactAt: number,
  ): void {
    const t0 = Number.isFinite(impactAt) ? Math.max(0, impactAt) : ctx.currentTime;
    // Short dry muffled flick (185 -> 110Hz, ~0.11s) without bronze gong or deep sub-bass
    const thud = ctx.createOscillator();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(185, t0);
    thud.frequency.exponentialRampToValueAtTime(110, t0 + 0.095);

    const thudGain = ctx.createGain();
    thudGain.gain.setValueAtTime(0.0001, t0);
    thudGain.gain.linearRampToValueAtTime(0.11, t0 + 0.005);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.11);

    thud.connect(thudGain);
    thudGain.connect(dest);
    thud.start(t0);
    thud.stop(t0 + 0.115);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.setValueAtTime(1.8, t0);
      filter.frequency.setValueAtTime(1400, t0);
      filter.frequency.exponentialRampToValueAtTime(700, t0 + 0.07);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, t0);
      nGain.gain.linearRampToValueAtTime(0.045, t0 + 0.004);
      nGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.075);

      src.connect(filter);
      filter.connect(nGain);
      nGain.connect(dest);
      src.start(t0, 0.02, 0.08);
      src.stop(t0 + 0.085);
    }
  }

  private scheduleArchetypeClimaxAccent(
    ctx: AudioContext,
    dest: GainNode,
    impactAt: number,
    isFusion: boolean,
    primaryElement?: ElementType,
    fusionType?: FusionType,
  ): void {
    const baseAt = Number.isFinite(impactAt) ? Math.max(0, impactAt) : ctx.currentTime;
    if (isFusion) {
      // Twin-lotus octave jade chime harmony: stagger +0.014s with slight 882Hz detune
      // to avoid in-phase summing with the 880Hz gong partial at t=impactAt while adding bell shimmer
      const chimeNotes = [
        { freq: 882.0, offset: 0.014, amp: 0.072 },
        { freq: 1174.66, offset: 0.032, amp: 0.064 },
      ];
      for (let i = 0; i < chimeNotes.length; i++) {
        const note = chimeNotes[i];
        const t0 = baseAt + note.offset;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(note.freq, t0);

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(note.amp, t0 + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.35);

        osc.connect(g);
        g.connect(dest);
        osc.start(t0);
        osc.stop(t0 + 0.38);
      }
      if (isValidFusionType(fusionType)) {
        this.scheduleFusionTypeSignature(ctx, dest, baseAt, fusionType);
      }
      return;
    }

    if (!primaryElement) return;

    switch (primaryElement) {
      case 'thunder': {
        // Amber arc crisp upper-fifth snap (880 -> 1174.66Hz)
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(880.0, baseAt);
        osc.frequency.exponentialRampToValueAtTime(1174.66, baseAt + 0.085);

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, baseAt);
        g.gain.linearRampToValueAtTime(0.075, baseAt + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0001, baseAt + 0.17);

        osc.connect(g);
        g.connect(dest);
        osc.start(baseAt);
        osc.stop(baseAt + 0.19);
        break;
      }
      case 'frost': {
        // Crystalline twin ice-chime bell (1318.51Hz + 1760Hz)
        const notes = [1318.51, 1760.0];
        for (let i = 0; i < notes.length; i++) {
          const t0 = baseAt + i * 0.024;
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(notes[i], t0);

          const g = ctx.createGain();
          const amp = i === 0 ? 0.068 : 0.054;
          const tail = i === 0 ? 0.28 : 0.32;
          g.gain.setValueAtTime(0.0001, t0);
          g.gain.linearRampToValueAtTime(amp, t0 + 0.006);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + tail);

          osc.connect(g);
          g.connect(dest);
          osc.start(t0);
          osc.stop(t0 + tail + 0.03);
        }
        break;
      }
      case 'shadow': {
        // Deep shadow ink-blade descending hum (220 -> 110Hz)
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(220.0, baseAt);
        osc.frequency.exponentialRampToValueAtTime(110.0, baseAt + 0.22);

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, baseAt);
        g.gain.linearRampToValueAtTime(0.09, baseAt + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, baseAt + 0.26);

        osc.connect(g);
        g.connect(dest);
        osc.start(baseAt);
        osc.stop(baseAt + 0.28);
        break;
      }
      case 'ember':
      default: {
        // Warm lantern drum thump (196 -> 98Hz) + warm golden fifth resonance (440Hz)
        const drum = ctx.createOscillator();
        drum.type = 'triangle';
        drum.frequency.setValueAtTime(196.0, baseAt);
        drum.frequency.exponentialRampToValueAtTime(98.0, baseAt + 0.16);

        const drumGain = ctx.createGain();
        drumGain.gain.setValueAtTime(0.0001, baseAt);
        drumGain.gain.linearRampToValueAtTime(0.092, baseAt + 0.007);
        drumGain.gain.exponentialRampToValueAtTime(0.0001, baseAt + 0.2);

        drum.connect(drumGain);
        drumGain.connect(dest);
        drum.start(baseAt);
        drum.stop(baseAt + 0.22);

        const fifth = ctx.createOscillator();
        fifth.type = 'sine';
        fifth.frequency.setValueAtTime(440.0, baseAt + 0.01);

        const fifthGain = ctx.createGain();
        fifthGain.gain.setValueAtTime(0.0001, baseAt + 0.01);
        fifthGain.gain.linearRampToValueAtTime(0.062, baseAt + 0.02);
        fifthGain.gain.exponentialRampToValueAtTime(0.0001, baseAt + 0.3);

        fifth.connect(fifthGain);
        fifthGain.connect(dest);
        fifth.start(baseAt + 0.01);
        fifth.stop(baseAt + 0.33);
        break;
      }
    }
  }

  private schedulePentatonicPluck(
    ctx: AudioContext,
    dest: GainNode,
    startTime: number,
    freq: number,
    noteAmp: number,
  ): void {
    const t0 = Number.isFinite(startTime) ? Math.max(0, startTime) : ctx.currentTime;
    const safeFreq = Number.isFinite(freq) && freq > 0 ? freq : PENTATONIC_HZ[0];
    const safeAmp = Number.isFinite(noteAmp) ? Math.max(0.0002, noteAmp) : 0.13;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(safeFreq, t0);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(safeFreq * 4.2, t0);
    filter.frequency.exponentialRampToValueAtTime(safeFreq * 1.4, t0 + 0.16);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(safeAmp, t0 + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    osc.start(t0);
    osc.stop(t0 + 0.22);
  }

  /**
   * Six bespoke D-major pentatonic acoustic stamps distinguishing each dual-element Fusion:
   * ember_frost (steam hiss), ember_thunder (arc+rumble), ember_shadow (ghost-flame beating),
   * frost_thunder (crystal shatter), frost_shadow (ice-iron lock), thunder_shadow (void crack).
   */
  private scheduleFusionTypeSignature(
    ctx: AudioContext,
    dest: GainNode,
    baseAt: number,
    fusionType: FusionType,
  ): void {
    const t0 = Number.isFinite(baseAt) ? Math.max(0, baseAt) : ctx.currentTime;
    switch (fusionType) {
      case 'ember_frost': {
        // 蒸汽爆: pressurized boiling drop (E5 -> D4) + filtered white-steam hiss
        const drop = ctx.createOscillator();
        drop.type = 'sine';
        drop.frequency.setValueAtTime(659.25, t0 + 0.01);
        drop.frequency.exponentialRampToValueAtTime(293.66, t0 + 0.22);

        const dGain = ctx.createGain();
        dGain.gain.setValueAtTime(0.0001, t0 + 0.01);
        dGain.gain.linearRampToValueAtTime(0.068, t0 + 0.024);
        dGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.24);

        drop.connect(dGain);
        dGain.connect(dest);
        drop.start(t0 + 0.01);
        drop.stop(t0 + 0.255);

        if (this.noiseBuffer) {
          const src = ctx.createBufferSource();
          src.buffer = this.noiseBuffer;

          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.Q.setValueAtTime(1.4, t0 + 0.008);
          bp.frequency.setValueAtTime(2600, t0 + 0.008);
          bp.frequency.exponentialRampToValueAtTime(720, t0 + 0.24);

          const nGain = ctx.createGain();
          nGain.gain.setValueAtTime(0.0001, t0 + 0.008);
          nGain.gain.linearRampToValueAtTime(0.11, t0 + 0.026);
          nGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.25);

          src.connect(bp);
          bp.connect(nGain);
          nGain.connect(dest);
          src.start(t0 + 0.008, 0.05, 0.25);
          src.stop(t0 + 0.265);
        }
        break;
      }

      case 'ember_thunder': {
        // 雷火劫: crisp high-voltage square crack (E6 -> D5) + scorching sawtooth rumble (D3 -> D2)
        const bolt = ctx.createOscillator();
        bolt.type = 'square';
        bolt.frequency.setValueAtTime(1318.51, t0 + 0.006);
        bolt.frequency.exponentialRampToValueAtTime(587.33, t0 + 0.12);

        const bGain = ctx.createGain();
        bGain.gain.setValueAtTime(0.0001, t0 + 0.006);
        bGain.gain.linearRampToValueAtTime(0.048, t0 + 0.012);
        bGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.135);

        bolt.connect(bGain);
        bGain.connect(dest);
        bolt.start(t0 + 0.006);
        bolt.stop(t0 + 0.148);

        const rumble = ctx.createOscillator();
        rumble.type = 'sawtooth';
        rumble.frequency.setValueAtTime(146.83, t0 + 0.01);
        rumble.frequency.exponentialRampToValueAtTime(73.42, t0 + 0.22);

        const rGain = ctx.createGain();
        rGain.gain.setValueAtTime(0.0001, t0 + 0.01);
        rGain.gain.linearRampToValueAtTime(0.056, t0 + 0.022);
        rGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.235);

        rumble.connect(rGain);
        rGain.connect(dest);
        rumble.start(t0 + 0.01);
        rumble.stop(t0 + 0.25);
        break;
      }

      case 'ember_shadow': {
        // 冥烬: detuned ghost-flame beating shimmer (A4/A4+6.5Hz -> D4) + dark soot breath
        const pairs = [
          { start: 440.0, end: 293.66 },
          { start: 446.5, end: 297.5 },
        ];
        for (let i = 0; i < pairs.length; i++) {
          const p = pairs[i];
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(p.start, t0 + 0.012);
          osc.frequency.exponentialRampToValueAtTime(p.end, t0 + 0.28);

          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, t0 + 0.012);
          g.gain.linearRampToValueAtTime(0.052, t0 + 0.032);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.3);

          osc.connect(g);
          g.connect(dest);
          osc.start(t0 + 0.012);
          osc.stop(t0 + 0.315);
        }

        if (this.noiseBuffer) {
          const src = ctx.createBufferSource();
          src.buffer = this.noiseBuffer;

          const lp = ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.setValueAtTime(520, t0 + 0.012);
          lp.frequency.exponentialRampToValueAtTime(180, t0 + 0.24);

          const nGain = ctx.createGain();
          nGain.gain.setValueAtTime(0.0001, t0 + 0.012);
          nGain.gain.linearRampToValueAtTime(0.068, t0 + 0.03);
          nGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.25);

          src.connect(lp);
          lp.connect(nGain);
          nGain.connect(dest);
          src.start(t0 + 0.012, 0.1, 0.24);
          src.stop(t0 + 0.265);
        }
        break;
      }

      case 'frost_thunder': {
        // 霜雷破: brittle 3-shard crystalline ice-shatter arpeggio (F#6 -> A6 -> D7)
        const shards = [1479.98, 1760.0, 2349.32];
        for (let i = 0; i < shards.length; i++) {
          const st = t0 + 0.01 + i * 0.026;
          const osc = ctx.createOscillator();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(shards[i], st);

          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, st);
          g.gain.linearRampToValueAtTime(0.056 - i * 0.006, st + 0.005);
          g.gain.exponentialRampToValueAtTime(0.0001, st + 0.11);

          osc.connect(g);
          g.connect(dest);
          osc.start(st);
          osc.stop(st + 0.122);
        }
        break;
      }

      case 'frost_shadow': {
        // 寒影缚: moonlit jade ring (F#5) + heavy iron-ice chain lock (B3 -> D3)
        const ring = ctx.createOscillator();
        ring.type = 'sine';
        ring.frequency.setValueAtTime(739.99, t0 + 0.012);

        const rGain = ctx.createGain();
        rGain.gain.setValueAtTime(0.0001, t0 + 0.012);
        rGain.gain.linearRampToValueAtTime(0.058, t0 + 0.022);
        rGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.27);

        ring.connect(rGain);
        rGain.connect(dest);
        ring.start(t0 + 0.012);
        ring.stop(t0 + 0.285);

        const lock = ctx.createOscillator();
        lock.type = 'triangle';
        lock.frequency.setValueAtTime(246.94, t0 + 0.018);
        lock.frequency.exponentialRampToValueAtTime(146.83, t0 + 0.18);

        const lGain = ctx.createGain();
        lGain.gain.setValueAtTime(0.0001, t0 + 0.018);
        lGain.gain.linearRampToValueAtTime(0.072, t0 + 0.026);
        lGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.195);

        lock.connect(lGain);
        lGain.connect(dest);
        lock.start(t0 + 0.018);
        lock.stop(t0 + 0.21);
        break;
      }

      case 'thunder_shadow': {
        // 暗雷: deep sub-void drop (A2 -> A1) + piercing inverted shadow-bolt snap (F#6 -> F#5)
        const subVoid = ctx.createOscillator();
        subVoid.type = 'sine';
        subVoid.frequency.setValueAtTime(110.0, t0 + 0.008);
        subVoid.frequency.exponentialRampToValueAtTime(55.0, t0 + 0.24);

        const sGain = ctx.createGain();
        sGain.gain.setValueAtTime(0.0001, t0 + 0.008);
        sGain.gain.linearRampToValueAtTime(0.095, t0 + 0.02);
        sGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.255);

        subVoid.connect(sGain);
        sGain.connect(dest);
        subVoid.start(t0 + 0.008);
        subVoid.stop(t0 + 0.27);

        const glint = ctx.createOscillator();
        glint.type = 'triangle';
        glint.frequency.setValueAtTime(1479.98, t0 + 0.014);
        glint.frequency.exponentialRampToValueAtTime(739.99, t0 + 0.125);

        const gGain = ctx.createGain();
        gGain.gain.setValueAtTime(0.0001, t0 + 0.014);
        gGain.gain.linearRampToValueAtTime(0.056, t0 + 0.02);
        gGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.138);

        glint.connect(gGain);
        gGain.connect(dest);
        glint.start(t0 + 0.014);
        glint.stop(t0 + 0.152);
        break;
      }
    }
  }

  private scheduleScoreGongClimax(
    ctx: AudioContext,
    dest: GainNode,
    impactAt: number,
    finalScore: number,
    isFusion: boolean,
    options?: ScoreBurstAudioOptions,
  ): void {
    const safeScore = Number.isFinite(finalScore) ? Math.max(0, finalScore) : 0;
    const safeImpactAt = Number.isFinite(impactAt)
      ? Math.max(0, impactAt)
      : ctx.currentTime;
    const scoreMag = Math.min(
      1,
      Math.max(0.25, (Math.log10(Math.max(10, safeScore)) - 0.8) / 2.4),
    );
    const hasHandType = options?.handType !== undefined;
    const handTier = hasHandType
      ? getCastBurstHandTier(options.handType!, isFusion)
      : isFusion
        ? 3
        : 2;
    const synergyLevel = options?.synergyLevel ?? 0;
    const tierDecayScale = !hasHandType
      ? 1.0
      : handTier >= 4
        ? 1.22
        : handTier === 3
          ? 1.1
          : handTier === 2
            ? 1.0
            : 0.82;
    const tierAmpScale = !hasHandType
      ? 1.0
      : handTier >= 4
        ? 1.12
        : handTier === 3
          ? 1.05
          : handTier === 2
            ? 0.96
            : 0.82;

    // Deep resonant strike
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(isFusion ? 165 : 146.83, safeImpactAt);
    sub.frequency.exponentialRampToValueAtTime(55, safeImpactAt + 0.34);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, safeImpactAt);
    subGain.gain.linearRampToValueAtTime(
      (0.26 + scoreMag * 0.16) * tierAmpScale,
      safeImpactAt + 0.01,
    );
    subGain.gain.exponentialRampToValueAtTime(
      0.0001,
      safeImpactAt + 0.42 * tierDecayScale,
    );

    sub.connect(subGain);
    subGain.connect(dest);
    sub.start(safeImpactAt);
    sub.stop(safeImpactAt + 0.45 * tierDecayScale);

    // Cast-bronze gong shimmering partials scaled by hand tier & fusion richness
    const gongPartials = isFusion
      ? [293.66, 295.4, 440.0, 587.33, 880.0]
      : handTier >= 4
        ? [293.66, 295.4, 440.0, 587.33]
        : hasHandType && handTier <= 1
          ? [293.66, 587.33]
          : [293.66, 295.2, 587.33];
    const decay = (0.48 + scoreMag * 0.48) * tierDecayScale;

    for (let p = 0; p < gongPartials.length; p++) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(gongPartials[p], safeImpactAt);

      const g = ctx.createGain();
      const amp = (0.14 / (p + 1)) * (0.7 + scoreMag * 0.5) * tierAmpScale;
      g.gain.setValueAtTime(0.0001, safeImpactAt);
      g.gain.linearRampToValueAtTime(amp, safeImpactAt + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, safeImpactAt + decay);

      osc.connect(g);
      g.connect(dest);
      osc.start(safeImpactAt);
      osc.stop(safeImpactAt + decay + 0.04);
    }

    // Layered archetype signature accent on tier >= 2, fusion, or synergy >= 1
    if (
      (isFusion || options?.primaryElement !== undefined) &&
      (handTier >= 2 || isFusion || synergyLevel >= 1)
    ) {
      this.scheduleArchetypeClimaxAccent(
        ctx,
        dest,
        safeImpactAt,
        isFusion,
        options?.primaryElement,
        options?.fusionType,
      );
    }

    // 5-Sect Endgame Keystone signature climax flourish
    if (options?.keystone) {
      this.scheduleKeystoneClimaxFlourish(
        ctx,
        dest,
        safeImpactAt,
        options.keystone,
      );
    }
  }

  /**
   * Procedural climax flourish for the four 5/5 Sect Keystones:
   * - `ember_detonate`: twin warm bronze-drum detonation (150->58Hz, 128->48Hz) + 587.33Hz golden bell
   * - `frost_shatter`: crystalline 3-step ice-chime cascade (1760 -> 2093 -> 2637Hz)
   * - `thunder_bounce`: 3-step ricochet arc arpeggio (1174.66 -> 880 -> 1567.98Hz)
   * - `shadow_overcrit`: razor cold-string slash (1480->440Hz) + deep shadow sub-hum (110->55Hz)
   */
  private scheduleKeystoneClimaxFlourish(
    ctx: AudioContext,
    dest: GainNode,
    impactAt: number,
    keystone: CastKeystoneKind,
  ): void {
    const baseAt = Number.isFinite(impactAt) ? impactAt : ctx.currentTime;
    if (!Number.isFinite(baseAt) || baseAt < 0) return;

    switch (keystone) {
      case 'ember_detonate': {
        // Double-thump warm bronze-drum detonation + golden 587.33Hz bell
        const drums = [
          { offset: 0.01, startHz: 150.0, endHz: 58.0, amp: 0.11, dur: 0.17 },
          { offset: 0.075, startHz: 128.0, endHz: 48.0, amp: 0.1, dur: 0.19 },
        ];
        for (let i = 0; i < drums.length; i++) {
          const d = drums[i];
          const t0 = baseAt + d.offset;
          const osc = ctx.createOscillator();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(d.startHz, t0);
          osc.frequency.exponentialRampToValueAtTime(d.endHz, t0 + d.dur);

          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, t0);
          g.gain.linearRampToValueAtTime(d.amp, t0 + 0.008);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + d.dur);

          osc.connect(g);
          g.connect(dest);
          osc.start(t0);
          osc.stop(t0 + d.dur + 0.025);
        }

        const bellAt = baseAt + 0.02;
        const bell = ctx.createOscillator();
        bell.type = 'sine';
        bell.frequency.setValueAtTime(587.33, bellAt);

        const bellGain = ctx.createGain();
        bellGain.gain.setValueAtTime(0.0001, bellAt);
        bellGain.gain.linearRampToValueAtTime(0.068, bellAt + 0.01);
        bellGain.gain.exponentialRampToValueAtTime(0.0001, bellAt + 0.36);

        bell.connect(bellGain);
        bellGain.connect(dest);
        bell.start(bellAt);
        bell.stop(bellAt + 0.385);
        break;
      }

      case 'frost_shatter': {
        // High crystalline 3-note ice-chime shatter cascade (1760 -> 2093 -> 2637Hz)
        const chimes = [
          { offset: 0.015, freq: 1760.0, amp: 0.064, dur: 0.24 },
          { offset: 0.042, freq: 2093.0, amp: 0.058, dur: 0.26 },
          { offset: 0.07, freq: 2637.0, amp: 0.05, dur: 0.28 },
        ];
        for (let i = 0; i < chimes.length; i++) {
          const c = chimes[i];
          const t0 = baseAt + c.offset;
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(c.freq, t0);

          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, t0);
          g.gain.linearRampToValueAtTime(c.amp, t0 + 0.005);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + c.dur);

          osc.connect(g);
          g.connect(dest);
          osc.start(t0);
          osc.stop(t0 + c.dur + 0.025);
        }
        break;
      }

      case 'thunder_bounce': {
        // 3-step ricochet high-arc arpeggio (1174.66 -> 880 -> 1567.98Hz)
        const hops = [
          { offset: 0.012, freq: 1174.66, amp: 0.066, dur: 0.09 },
          { offset: 0.04, freq: 880.0, amp: 0.06, dur: 0.09 },
          { offset: 0.068, freq: 1567.98, amp: 0.068, dur: 0.14 },
        ];
        for (let i = 0; i < hops.length; i++) {
          const h = hops[i];
          const t0 = baseAt + h.offset;
          const osc = ctx.createOscillator();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(h.freq, t0);

          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, t0);
          g.gain.linearRampToValueAtTime(h.amp, t0 + 0.004);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + h.dur);

          osc.connect(g);
          g.connect(dest);
          osc.start(t0);
          osc.stop(t0 + h.dur + 0.025);
        }
        break;
      }

      case 'shadow_overcrit': {
        // Razor cold-string descending slash (1480 -> 440Hz) + deep shadow sub-hum (110 -> 55Hz)
        const slashAt = baseAt + 0.01;
        const slash = ctx.createOscillator();
        slash.type = 'triangle';
        slash.frequency.setValueAtTime(1480.0, slashAt);
        slash.frequency.exponentialRampToValueAtTime(440.0, slashAt + 0.19);

        const slashGain = ctx.createGain();
        slashGain.gain.setValueAtTime(0.0001, slashAt);
        slashGain.gain.linearRampToValueAtTime(0.075, slashAt + 0.005);
        slashGain.gain.exponentialRampToValueAtTime(0.0001, slashAt + 0.19);

        slash.connect(slashGain);
        slashGain.connect(dest);
        slash.start(slashAt);
        slash.stop(slashAt + 0.215);

        const subAt = baseAt + 0.018;
        const sub = ctx.createOscillator();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(110.0, subAt);
        sub.frequency.exponentialRampToValueAtTime(55.0, subAt + 0.28);

        const subGain = ctx.createGain();
        subGain.gain.setValueAtTime(0.0001, subAt);
        subGain.gain.linearRampToValueAtTime(0.11, subAt + 0.01);
        subGain.gain.exponentialRampToValueAtTime(0.0001, subAt + 0.28);

        sub.connect(subGain);
        subGain.connect(dest);
        sub.start(subAt);
        sub.stop(subAt + 0.305);
        break;
      }

      default:
        break;
    }
  }

  /** Crisp high-pass paper-snap flick for Talisman Dart (符镖). */
  playTalismanDart(tier: WeaponTier = 1): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    if (now - this.lastDartAt < 0.055) return;
    if (!this.reserveVoice(now, 0.08)) return;
    this.lastDartAt = now;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(2200, now);
    filter.frequency.exponentialRampToValueAtTime(950, now + 0.065);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, 0.05, 0.08);
    src.stop(now + 0.085);

    if (tier >= 3) {
      this.playWeaponTierHarmonic(ctx, now, tier, 739.99);
    }
  }

  /** Warm soft ember whoosh bloom for Lantern Flame (灯火). */
  playLanternFlame(tier: WeaponTier = 1): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    if (now - this.lastFlameAt < 0.08) return;
    if (!this.reserveVoice(now, 0.18)) return;
    this.lastFlameAt = now;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(1.4, now);
    filter.frequency.setValueAtTime(520, now);
    filter.frequency.exponentialRampToValueAtTime(210, now + 0.16);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.19, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, 0.18, 0.18);
    src.stop(now + 0.19);

    if (tier >= 3) {
      this.playWeaponTierHarmonic(ctx, now, tier, 440.0);
    }
  }

  /** Piercing calligraphy ink-needle zip for Ink Bolt (墨弹). */
  playInkBolt(tier: WeaponTier = 1): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastBoltAt < 0.06) return;
    if (!this.reserveVoice(now, 0.1)) return;
    this.lastBoltAt = now;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(760, now);
    osc.frequency.exponentialRampToValueAtTime(210, now + 0.085);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.007);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.1);

    if (tier >= 3) {
      this.playWeaponTierHarmonic(ctx, now, tier, 659.25);
    }
  }

  /** Clear resonant high bronze-bell shimmer for Bronze Bell (铜铃). */
  playBronzeBell(tier: WeaponTier = 1): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastBellAt < 0.14) return;
    if (!this.reserveVoice(now, 0.55, true)) return;
    this.lastBellAt = now;

    const partials = [
      { freq: 587.33, amp: 0.17, decay: 0.52 },
      { freq: 590.8, amp: 0.12, decay: 0.46 },
      { freq: 1174.66, amp: 0.075, decay: 0.34 },
      { freq: 1760.0, amp: 0.04, decay: 0.22 },
    ];
    for (let i = 0; i < partials.length; i++) {
      const p = partials[i];
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(p.freq, now);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(p.amp, now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, now + p.decay);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + p.decay + 0.03);
    }

    if (tier >= 3) {
      this.playWeaponTierHarmonic(ctx, now, tier, 587.33);
    }
  }

  /** Bright crisp metallic/bamboo deflect "ding!" when Paper Umbrella (纸伞) parries a bullet. */
  playUmbrellaParry(tier: WeaponTier = 1): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastParryAt < 0.05) return;
    if (!this.reserveVoice(now, 0.22, true)) return;
    this.lastParryAt = now;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1046.5, now);
    osc.frequency.exponentialRampToValueAtTime(1567.98, now + 0.035);

    const overtone = ctx.createOscillator();
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(2093.0, now);

    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0001, now);
    g1.gain.linearRampToValueAtTime(0.2, now + 0.005);
    g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);

    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, now);
    g2.gain.linearRampToValueAtTime(0.07, now + 0.005);
    g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);

    osc.connect(g1);
    overtone.connect(g2);
    g1.connect(this.masterGain);
    g2.connect(this.masterGain);
    osc.start(now);
    overtone.start(now);
    osc.stop(now + 0.22);
    overtone.stop(now + 0.13);

    if (tier >= 3) {
      this.playWeaponTierHarmonic(ctx, now, tier, 880.0);
    }
  }

  /** Crisp hardwood-copper clack for Abacus Bead (算盘珠). */
  playAbacusBead(tier: WeaponTier = 1): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastBeadAt < 0.045) return;
    if (!this.reserveVoice(now, 0.065)) return;
    this.lastBeadAt = now;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.038);

    const click = ctx.createOscillator();
    click.type = 'sine';
    click.frequency.setValueAtTime(1880, now);

    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0001, now);
    g1.gain.linearRampToValueAtTime(0.18, now + 0.003);
    g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);

    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, now);
    g2.gain.linearRampToValueAtTime(0.08, now + 0.002);
    g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);

    osc.connect(g1);
    click.connect(g2);
    g1.connect(this.masterGain);
    g2.connect(this.masterGain);
    osc.start(now);
    click.start(now);
    osc.stop(now + 0.055);
    click.stop(now + 0.035);

    if (tier >= 3) {
      this.playWeaponTierHarmonic(ctx, now, tier, 739.99);
    }
  }

  /** Low muted ceramic censer drop + soft smoke hiss for Incense Burner (香炉). */
  playIncenseDrop(tier: WeaponTier = 1): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastIncenseAt < 0.14) return;
    if (!this.reserveVoice(now, 0.22)) return;
    this.lastIncenseAt = now;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(175, now);
    osc.frequency.exponentialRampToValueAtTime(72, now + 0.11);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.19, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.14);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(680, now);
      lp.frequency.exponentialRampToValueAtTime(240, now + 0.2);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(0.09, now + 0.02);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.21);
      src.connect(lp);
      lp.connect(ng);
      ng.connect(this.masterGain);
      src.start(now, 0.35, 0.22);
      src.stop(now + 0.23);
    }

    if (tier >= 3) {
      this.playWeaponTierHarmonic(ctx, now, tier, 440.0);
    }
  }

  /** Deep resonant bronze watchman gong (更夫敲锣) announcing enemy haste aura. */
  playWatchmanGong(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastGongAt < 0.3) return;
    if (!this.reserveVoice(now, 0.65, true)) return;
    this.lastGongAt = now;

    const partials = [
      { freq: 196.0, amp: 0.16, decay: 0.62 },
      { freq: 198.4, amp: 0.12, decay: 0.56 },
      { freq: 392.0, amp: 0.065, decay: 0.38 },
    ];
    for (let i = 0; i < partials.length; i++) {
      const p = partials[i];
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(p.freq, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(p.amp, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + p.decay);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + p.decay + 0.03);
    }
  }

  /** Deep muffled percussion thump for Lantern Ghost detonations, Pavilion cinder bursts & Inkstone Golem slams. */
  playHeavyBlast(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastBlastAt < 0.14) return;
    if (!this.reserveVoice(now, 0.26, true)) return;
    this.lastBlastAt = now;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.22);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.28, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  /**
   * Night 7 Paper Judge entrance: heavy courtroom gavel crack (惊堂木重拍) +
   * low sweeping Xuan-paper unfurl whoosh.
   */
  playBossPaperJudgeEntrance(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastBossEntranceAt < 0.45) return;
    if (!this.reserveVoice(now, 0.56, true)) return;
    this.lastBossEntranceAt = now;

    // 1. Sharp hardwood gavel crack
    const crack = ctx.createOscillator();
    crack.type = 'triangle';
    crack.frequency.setValueAtTime(1120, now);
    crack.frequency.exponentialRampToValueAtTime(210, now + 0.055);
    const crackGain = ctx.createGain();
    crackGain.gain.setValueAtTime(0.0001, now);
    crackGain.gain.linearRampToValueAtTime(0.24, now + 0.003);
    crackGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
    crack.connect(crackGain);
    crackGain.connect(this.masterGain);
    crack.start(now);
    crack.stop(now + 0.095);

    // 2. Deep solemn courtroom desk resonance
    const body = ctx.createOscillator();
    body.type = 'sine';
    body.frequency.setValueAtTime(124, now);
    body.frequency.exponentialRampToValueAtTime(52, now + 0.34);
    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.0001, now);
    bodyGain.gain.linearRampToValueAtTime(0.26, now + 0.008);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
    body.connect(bodyGain);
    bodyGain.connect(this.masterGain);
    body.start(now);
    body.stop(now + 0.4);

    // 3. Low sweeping Xuan-paper unfurl whoosh
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(920, now + 0.02);
      lp.frequency.exponentialRampToValueAtTime(240, now + 0.48);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now + 0.02);
      ng.gain.linearRampToValueAtTime(0.14, now + 0.08);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);
      src.connect(lp);
      lp.connect(ng);
      ng.connect(this.masterGain);
      src.start(now + 0.02, 0.1, 0.5);
      src.stop(now + 0.54);
    }
  }

  /** Crisp woodblock / brush-shaft aim-lock click (定音敲击) at fan_barrage 60% lock. */
  playBossFanLock(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastBossFanLockAt < 0.12) return;
    if (!this.reserveVoice(now, 0.11, true)) return;
    this.lastBossFanLockAt = now;

    const tap = ctx.createOscillator();
    tap.type = 'sine';
    tap.frequency.setValueAtTime(1620, now);
    tap.frequency.exponentialRampToValueAtTime(1280, now + 0.045);
    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0001, now);
    g1.gain.linearRampToValueAtTime(0.16, now + 0.003);
    g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
    tap.connect(g1);
    g1.connect(this.masterGain);
    tap.start(now);
    tap.stop(now + 0.085);

    const over = ctx.createOscillator();
    over.type = 'triangle';
    over.frequency.setValueAtTime(2430, now);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, now);
    g2.gain.linearRampToValueAtTime(0.075, now + 0.002);
    g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
    over.connect(g2);
    g2.connect(this.masterGain);
    over.start(now);
    over.stop(now + 0.055);
  }

  /** Heavy calligraphic brush-whip air slash (甩笔破空); Phase 2 Wave 2 lifts by +1 semitone. */
  playBossFanWhip(isSecondWave = false): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastBossFanWhipAt < 0.08) return;
    if (!this.reserveVoice(now, 0.24, true)) return;
    this.lastBossFanWhipAt = now;

    const pitchMult = isSecondWave ? 1.05946 : 1.0;

    // 1. Resonant brush-lash low sweep
    const lash = ctx.createOscillator();
    lash.type = 'triangle';
    lash.frequency.setValueAtTime(280 * pitchMult, now);
    lash.frequency.exponentialRampToValueAtTime(112 * pitchMult, now + 0.16);
    const lashGain = ctx.createGain();
    lashGain.gain.setValueAtTime(0.0001, now);
    lashGain.gain.linearRampToValueAtTime(isSecondWave ? 0.2 : 0.18, now + 0.01);
    lashGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
    lash.connect(lashGain);
    lashGain.connect(this.masterGain);
    lash.start(now);
    lash.stop(now + 0.21);

    // 2. Bandpass air-whip noise sweep
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(2.6, now);
      bp.frequency.setValueAtTime(460 * pitchMult, now);
      bp.frequency.exponentialRampToValueAtTime(1920 * pitchMult, now + 0.075);
      bp.frequency.exponentialRampToValueAtTime(580 * pitchMult, now + 0.2);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(isSecondWave ? 0.18 : 0.16, now + 0.015);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.21);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      src.start(now, isSecondWave ? 0.42 : 0.22, 0.22);
      src.stop(now + 0.23);
    }

    // 3. Second-wave crisp silk-snap overtone
    if (isSecondWave) {
      const snap = ctx.createOscillator();
      snap.type = 'sine';
      snap.frequency.setValueAtTime(880 * pitchMult, now);
      snap.frequency.exponentialRampToValueAtTime(520 * pitchMult, now + 0.09);
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(0.0001, now);
      sg.gain.linearRampToValueAtTime(0.085, now + 0.006);
      sg.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
      snap.connect(sg);
      sg.connect(this.masterGain);
      snap.start(now);
      snap.stop(now + 0.12);
    }
  }

  /** Low ominous ink-pressure hum (墨压嗡鸣) during Ink Verdict Ring windup. */
  playBossVerdictWindup(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastBossVerdictWindupAt < 0.35) return;
    if (!this.reserveVoice(now, 0.58, true)) return;
    this.lastBossVerdictWindupAt = now;

    const freqs = [82.41, 84.8];
    for (let i = 0; i < freqs.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freqs[i], now);
      osc.frequency.exponentialRampToValueAtTime(freqs[i] * 1.28, now + 0.52);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(i === 0 ? 0.12 : 0.055, now + 0.18);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.57);
    }
  }

  /** Heavy paperweight-stamp ink thunder (重印镇纸闷雷) for boss_verdict_ring detonation. */
  playBossVerdictSlam(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastBossVerdictSlamAt < 0.2) return;
    if (!this.reserveVoice(now, 0.42, true)) return;
    this.lastBossVerdictSlamAt = now;

    // 1. Sub-thunder drop
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(106, now);
    sub.frequency.exponentialRampToValueAtTime(32, now + 0.36);
    const subG = ctx.createGain();
    subG.gain.setValueAtTime(0.0001, now);
    subG.gain.linearRampToValueAtTime(0.32, now + 0.008);
    subG.gain.exponentialRampToValueAtTime(0.0001, now + 0.39);
    sub.connect(subG);
    subG.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.41);

    // 2. Heavy stone-seal stamp slap transient
    const slap = ctx.createOscillator();
    slap.type = 'triangle';
    slap.frequency.setValueAtTime(620, now);
    slap.frequency.exponentialRampToValueAtTime(135, now + 0.06);
    const slapG = ctx.createGain();
    slapG.gain.setValueAtTime(0.0001, now);
    slapG.gain.linearRampToValueAtTime(0.2, now + 0.004);
    slapG.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
    slap.connect(slapG);
    slapG.connect(this.masterGain);
    slap.start(now);
    slap.stop(now + 0.1);

    // 3. Muffled ink-thunder rumble
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(390, now);
      lp.frequency.exponentialRampToValueAtTime(85, now + 0.34);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(0.19, now + 0.01);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
      src.connect(lp);
      lp.connect(ng);
      ng.connect(this.masterGain);
      src.start(now, 0.05, 0.38);
      src.stop(now + 0.4);
    }
  }

  /** Eerie fluttering paper-talisman shimmer (阴冷纸符振颤音) when Paper Judge summons puppets. */
  playBossSummonChant(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastBossSummonAt < 0.28) return;
    if (!this.reserveVoice(now, 0.44, true)) return;
    this.lastBossSummonAt = now;

    // 1. Eerie minor-second shimmering talisman overtones (B4 + C5 + B5)
    const tones = [
      { hz: 493.88, amp: 0.1, end: 0.38 },
      { hz: 523.25, amp: 0.085, end: 0.34 },
      { hz: 987.77, amp: 0.045, end: 0.28 },
    ];
    for (let i = 0; i < tones.length; i++) {
      const t = tones[i];
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(t.hz, now);
      osc.frequency.exponentialRampToValueAtTime(t.hz * 0.94, now + t.end);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(t.amp, now + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, now + t.end);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + t.end + 0.02);
    }

    // 2. Fluttering paper-charm rustle
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(3.2, now);
      bp.frequency.setValueAtTime(1850, now);
      bp.frequency.exponentialRampToValueAtTime(920, now + 0.35);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(0.11, now + 0.025);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      src.start(now, 0.5, 0.4);
      src.stop(now + 0.42);
    }
  }

  /**
   * Warm woodfish knock + ascending jade chime (木鱼玉磬收笔回响) when Paper Judge
   * enters its 0.90s 「收笔露绽」 counter-attack vulnerable window.
   */
  playBossExposeChime(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastBossExposeAt < 0.22) return;
    if (!this.reserveVoice(now, 0.38, true)) return;
    this.lastBossExposeAt = now;

    // 1. Hollow warm temple woodfish (木鱼) pen-rest knock
    const wood = ctx.createOscillator();
    wood.type = 'triangle';
    wood.frequency.setValueAtTime(440.0, now);
    wood.frequency.exponentialRampToValueAtTime(368.0, now + 0.07);
    const woodGain = ctx.createGain();
    woodGain.gain.setValueAtTime(0.0001, now);
    woodGain.gain.linearRampToValueAtTime(0.16, now + 0.004);
    woodGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
    wood.connect(woodGain);
    woodGain.connect(this.masterGain);
    wood.start(now);
    wood.stop(now + 0.12);

    // 2. Crisp warm pentatonic jade double-chime (D5 -> A5) signaling +20% opening
    const notes = [587.33, 880.0];
    for (let i = 0; i < notes.length; i++) {
      const t0 = now + 0.025 + i * 0.048;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(notes[i], t0);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(i === 0 ? 0.12 : 0.095, t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.3);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.32);
    }
  }

  /**
   * Weighty Boss impact resonance layered beneath normal weapon/spell hits:
   * - 'normal': hollow parchment-wood thump giving the Boss unmistakable physical mass;
   * - 'heavy': deep ink-drum slam + crisp parchment crack on chunk (>=12% HP) or spell-crit hits;
   * - 'expose': deep ink-drum slam + bright pentatonic jade-shatter chord rewarding 「收笔露绽」 punishes.
   */
  playBossImpact(tier: 'normal' | 'heavy' | 'expose'): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (tier === 'expose') {
      if (now - this.lastBossExposePunishAt < 0.085) return;
      if (!this.reserveVoice(now, 0.34, true)) return;
      this.lastBossExposePunishAt = now;
      this.lastBossImpactAt = now;
    } else {
      const minGap = tier === 'heavy' ? 0.065 : 0.09;
      if (now - this.lastBossImpactAt < minGap) return;
      if (!this.reserveVoice(now, tier === 'heavy' ? 0.24 : 0.12, tier === 'heavy')) return;
      this.lastBossImpactAt = now;
    }

    // 1. Resonant low body thump (scales up cleanly from normal -> heavy -> expose)
    const body = ctx.createOscillator();
    body.type = 'triangle';
    const startHz = tier === 'normal' ? 155 : tier === 'heavy' ? 116 : 108;
    const endHz = tier === 'normal' ? 68 : tier === 'heavy' ? 46 : 42;
    const bodyDur = tier === 'normal' ? 0.085 : tier === 'heavy' ? 0.19 : 0.22;
    const bodyGainPeak = tier === 'normal' ? 0.11 : tier === 'heavy' ? 0.22 : 0.26;
    body.frequency.setValueAtTime(startHz, now);
    body.frequency.exponentialRampToValueAtTime(endHz, now + bodyDur);
    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.0001, now);
    bodyGain.gain.linearRampToValueAtTime(bodyGainPeak, now + 0.005);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + bodyDur);
    body.connect(bodyGain);
    bodyGain.connect(this.masterGain);
    body.start(now);
    body.stop(now + bodyDur + 0.02);

    // 2. Crisp parchment-snap burst on heavy & expose hits
    if (tier !== 'normal' && this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(tier === 'expose' ? 2500 : 2100, now);
      bp.frequency.exponentialRampToValueAtTime(760, now + 0.11);
      bp.Q.value = 1.6;
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(tier === 'expose' ? 0.15 : 0.12, now + 0.004);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now);
      src.stop(now + 0.14);
    }

    // 3. Signature luminous jade-shatter pentatonic chord on 「收笔露绽」 punish (A5 + D6 + E6)
    if (tier === 'expose') {
      const chord = [880.0, 1174.66, 1318.51];
      for (let i = 0; i < chord.length; i++) {
        const t0 = now + i * 0.018;
        const osc = ctx.createOscillator();
        osc.type = i === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(chord[i], t0);
        osc.frequency.exponentialRampToValueAtTime(chord[i] * 0.992, t0 + 0.28);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(0.11 - i * 0.022, t0 + 0.006);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.28);
        osc.connect(g);
        g.connect(this.masterGain);
        osc.start(t0);
        osc.stop(t0 + 0.3);
      }
    }
  }

  /**
   * Night 7 Paper Judge Phase 2 Beat-1 signature cue (惊堂木脆击 + 撕纸破墨):
   * crisp judge's wooden gavel crack + bright parchment-rip sweep layered cleanly with ceremonial gong.
   */
  playBossPaperJudgePhaseShift(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastPaperJudgePhaseAt < 0.35) return;
    this.reserveVoice(now, 0.55, true, true);
    this.lastPaperJudgePhaseAt = now;

    // 1. Sharp judge's gavel wooden crack (惊堂木)
    const gavel = ctx.createOscillator();
    gavel.type = 'triangle';
    gavel.frequency.setValueAtTime(1380, now);
    gavel.frequency.exponentialRampToValueAtTime(420, now + 0.065);
    const gavelGain = ctx.createGain();
    gavelGain.gain.setValueAtTime(0.0001, now);
    gavelGain.gain.linearRampToValueAtTime(0.24, now + 0.003);
    gavelGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);
    gavel.connect(gavelGain);
    gavelGain.connect(this.masterGain);
    gavel.start(now);
    gavel.stop(now + 0.11);

    // 2. Bright woodblock overtone ring
    const ring = ctx.createOscillator();
    ring.type = 'sine';
    ring.frequency.setValueAtTime(880, now + 0.008);
    ring.frequency.exponentialRampToValueAtTime(760, now + 0.16);
    const ringGain = ctx.createGain();
    ringGain.gain.setValueAtTime(0.0001, now + 0.008);
    ringGain.gain.linearRampToValueAtTime(0.14, now + 0.014);
    ringGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
    ring.connect(ringGain);
    ringGain.connect(this.masterGain);
    ring.start(now + 0.008);
    ring.stop(now + 0.19);

    // 3. Crisp parchment-rip sweep (撕纸破墨) at +0.04s
    if (this.noiseBuffer) {
      const tRip = now + 0.04;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3400, tRip);
      bp.frequency.exponentialRampToValueAtTime(920, tRip + 0.24);
      bp.Q.value = 1.4;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, tRip);
      g.gain.linearRampToValueAtTime(0.19, tRip + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, tRip + 0.26);
      src.connect(bp);
      bp.connect(g);
      g.connect(this.masterGain);
      src.start(tRip);
      src.stop(tRip + 0.28);
    }
  }

  /**
   * Night 7 Paper Judge Phase 2 Beat-2 cue (判官镇纸落印):
   * heavy ink-seal slam synced to the Judgement Tablet's downward impact at p >= 0.52.
   */
  playBossPaperJudgeTabletSlam(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastPaperJudgeTabletSlamAt < 0.35) return;
    this.reserveVoice(now, 0.42, true, true);
    this.lastPaperJudgeTabletSlamAt = now;

    // 1. Sub-bass seal impact boom
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(98, now);
    sub.frequency.exponentialRampToValueAtTime(36, now + 0.28);
    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.32, now + 0.007);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
    sub.connect(subGain);
    subGain.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.32);

    // 2. Crisp carved-stone stamp transient
    const stamp = ctx.createOscillator();
    stamp.type = 'triangle';
    stamp.frequency.setValueAtTime(480, now);
    stamp.frequency.exponentialRampToValueAtTime(135, now + 0.11);
    const stampGain = ctx.createGain();
    stampGain.gain.setValueAtTime(0.0001, now);
    stampGain.gain.linearRampToValueAtTime(0.18, now + 0.004);
    stampGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    stamp.connect(stampGain);
    stampGain.connect(this.masterGain);
    stamp.start(now);
    stamp.stop(now + 0.14);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(520, now);
      lp.frequency.exponentialRampToValueAtTime(110, now + 0.18);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.18, now + 0.006);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
      src.connect(lp);
      lp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now);
      src.stop(now + 0.22);
    }
  }

  /**
   * Night 7 Paper Judge defeat finale (判官笔断印碎):
   * crisp bamboo-brush snap + parchment scatter + triumphant pentatonic temple-bell resolution.
   */
  playBossPaperJudgeDefeat(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastPaperJudgeDefeatAt < 0.45) return;
    this.reserveVoice(now, 1.05, true, true);
    this.lastPaperJudgeDefeatAt = now;

    // 1. Deep final seal-shatter thump
    const boom = ctx.createOscillator();
    boom.type = 'triangle';
    boom.frequency.setValueAtTime(110, now);
    boom.frequency.exponentialRampToValueAtTime(38, now + 0.34);
    const boomGain = ctx.createGain();
    boomGain.gain.setValueAtTime(0.0001, now);
    boomGain.gain.linearRampToValueAtTime(0.28, now + 0.008);
    boomGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
    boom.connect(boomGain);
    boomGain.connect(this.masterGain);
    boom.start(now);
    boom.stop(now + 0.38);

    // 2. Crisp bamboo-brush snap + parchment flutter
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2800, now);
      bp.frequency.exponentialRampToValueAtTime(700, now + 0.28);
      bp.Q.value = 1.2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.18, now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
      src.connect(bp);
      bp.connect(g);
      g.connect(this.masterGain);
      src.start(now);
      src.stop(now + 0.32);
    }

    // 3. Ascending pentatonic temple-bell victory resolution (A4 -> D5 -> F#5 -> A5)
    const triad = [440.0, 587.33, 739.99, 880.0];
    for (let i = 0; i < triad.length; i++) {
      const t0 = now + 0.09 + i * 0.075;
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(triad[i], t0);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.14 - i * 0.015, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.62);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.65);
    }
  }

  /** Warm pentatonic temple-bell chime when a Night 1 Guiding Lantern ignites. */
  playLanternIgnite(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (!this.reserveVoice(now, 0.42, true)) return;

    // Ascending pentatonic harmonic chime (D5 -> A5 -> D6)
    const freqs = [587.33, 880.0, 1174.66];
    for (let i = 0; i < freqs.length; i++) {
      const t0 = now + i * 0.045;
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freqs[i], t0);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.16 - i * 0.03, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.34);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.36);
    }
  }

  /** Crisp jade-chime & resonant ink-spring swell (玉磬墨泉和鸣) when an Ink Wellspring ignites. */
  playInkWellspringIgnite(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (!this.reserveVoice(now, 0.48, true)) return;

    // 1. Resonant liquid-ink spring swell (D4 -> E4 warm glide)
    const body = ctx.createOscillator();
    body.type = 'sine';
    body.frequency.setValueAtTime(293.66, now);
    body.frequency.exponentialRampToValueAtTime(329.63, now + 0.14);

    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.0001, now);
    bodyGain.gain.linearRampToValueAtTime(0.14, now + 0.018);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.44);

    body.connect(bodyGain);
    bodyGain.connect(this.masterGain);
    body.start(now);
    body.stop(now + 0.46);

    // 2. Ascending pentatonic jade-qing chime triad (E5 -> B5 -> E6)
    const jadeFreqs = [659.25, 987.77, 1318.51];
    for (let i = 0; i < jadeFreqs.length; i++) {
      const t0 = now + i * 0.042;
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(jadeFreqs[i], t0);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.14 - i * 0.025, t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.36);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.38);
    }

    // 3. Crystalline high jade shimmer overtone on peak note
    const shimmer = ctx.createOscillator();
    shimmer.type = 'sine';
    shimmer.frequency.setValueAtTime(1975.53, now + 0.084);

    const shimmerGain = ctx.createGain();
    shimmerGain.gain.setValueAtTime(0.0001, now + 0.084);
    shimmerGain.gain.linearRampToValueAtTime(0.045, now + 0.094);
    shimmerGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);

    shimmer.connect(shimmerGain);
    shimmerGain.connect(this.masterGain);
    shimmer.start(now + 0.084);
    shimmer.stop(now + 0.4);
  }

  /**
   * Resonant bronze eave-chime + warm lantern flame bloom (千灯阁降临铜钟)
   * when Night 14 Thousand Lantern Pavilion descends into the courtyard.
   */
  playPavilionEntrance(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastPavilionEntranceAt < 0.6) return;
    this.reserveVoice(now, 0.92, true, true);
    this.lastPavilionEntranceAt = now;

    // 1. Warm bronze temple eave bell chord (A2 + E3 + A3 + C#4)
    const notes = [110.0, 164.81, 220.0, 293.66];
    for (let i = 0; i < notes.length; i++) {
      const t0 = now + i * 0.03;
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(notes[i], t0);
      osc.frequency.exponentialRampToValueAtTime(notes[i] * 0.985, t0 + 0.78);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.18 - i * 0.03, t0 + 0.016);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.8);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.84);
    }

    // 2. Warm lantern-flame whoosh igniting the 4 courtyard pillars
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(1.8, now);
      bp.frequency.setValueAtTime(240, now);
      bp.frequency.exponentialRampToValueAtTime(760, now + 0.28);
      bp.frequency.exponentialRampToValueAtTime(260, now + 0.72);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(0.15, now + 0.16);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.76);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      src.start(now, 0.12, 0.78);
      src.stop(now + 0.8);
    }
  }

  /**
   * Ascending four-pillar lantern-bell swell layered across Thousand Lantern Pavilion's
   * 1.25s Phase 2 「二重檐 · 千灯齐明」 awakening transition.
   */
  playPavilionTransitionSwell(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastPavilionSwellAt < 0.45) return;
    this.reserveVoice(now, 1.05, true, true);
    this.lastPavilionSwellAt = now;

    // 4 staggered pillar-ignition pentatonic chimes starting +0.14s after initial phase gong
    const pillarNotes = [293.66, 369.99, 440.0, 587.33];
    for (let i = 0; i < pillarNotes.length; i++) {
      const t0 = now + 0.14 + i * 0.11;
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(pillarNotes[i], t0);
      osc.frequency.exponentialRampToValueAtTime(pillarNotes[i] * 1.04, t0 + 0.42);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.13 - i * 0.015, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.56);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.58);
    }

    if (this.noiseBuffer) {
      const t0 = now + 0.14;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(2.2, t0);
      bp.frequency.setValueAtTime(220, t0);
      bp.frequency.exponentialRampToValueAtTime(920, t0 + 0.62);
      bp.frequency.exponentialRampToValueAtTime(320, t0 + 0.88);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, t0);
      ng.gain.linearRampToValueAtTime(0.16, t0 + 0.45);
      ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.88);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      src.start(t0, 0.2, 0.88);
      src.stop(t0 + 0.9);
    }
  }

  /**
   * Night 14 Thousand Lantern Pavilion Phase 2 Beat-2 cue (四柱齐燃 · 铜钟火绽):
   * resonant bronze temple-bell chord + roaring flame ignition synced to p >= 0.56.
   */
  playPavilionFourPillarIgnite(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastPavilionPillarIgniteAt < 0.4) return;
    this.reserveVoice(now, 0.72, true, true);
    this.lastPavilionPillarIgniteAt = now;

    // 1. Resonant bronze temple-bell ignition chord (D3 + A3 + D4 + F#4)
    const chord = [146.83, 220.0, 293.66, 369.99];
    for (let i = 0; i < chord.length; i++) {
      const t0 = now + i * 0.012;
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(chord[i], t0);
      osc.frequency.exponentialRampToValueAtTime(chord[i] * 0.99, t0 + 0.62);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.18 - i * 0.028, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.64);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.66);
    }

    // 2. Simultaneous 4-pillar flame roar burst
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(1.4, now);
      bp.frequency.setValueAtTime(1400, now);
      bp.frequency.exponentialRampToValueAtTime(340, now + 0.34);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(0.22, now + 0.012);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      src.start(now, 0.05, 0.38);
      src.stop(now + 0.4);
    }
  }

  /**
   * Dedicated Night 14 `lantern_cinder_burst` detonation cue (灯烬爆燃):
   * hollow brass lamp pop + crackling ember whoosh + low cinder thud (distinct from Inkstone Golem slam).
   */
  playPavilionCinderBurst(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastPavilionCinderBurstAt < 0.14) return;
    if (!this.reserveVoice(now, 0.34, true)) return;
    this.lastPavilionCinderBurstAt = now;

    // 1. Hollow brass lantern pop + cinder sub thud
    const thud = ctx.createOscillator();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(132, now);
    thud.frequency.exponentialRampToValueAtTime(48, now + 0.22);
    const thudGain = ctx.createGain();
    thudGain.gain.setValueAtTime(0.0001, now);
    thudGain.gain.linearRampToValueAtTime(0.24, now + 0.006);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    thud.connect(thudGain);
    thudGain.connect(this.masterGain);
    thud.start(now);
    thud.stop(now + 0.26);

    // 2. Warm lantern-chime ping overtone
    const ping = ctx.createOscillator();
    ping.type = 'sine';
    ping.frequency.setValueAtTime(659.25, now);
    ping.frequency.exponentialRampToValueAtTime(493.88, now + 0.14);
    const pingGain = ctx.createGain();
    pingGain.gain.setValueAtTime(0.0001, now);
    pingGain.gain.linearRampToValueAtTime(0.1, now + 0.004);
    pingGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    ping.connect(pingGain);
    pingGain.connect(this.masterGain);
    ping.start(now);
    ping.stop(now + 0.18);

    // 3. Crackling ember burst
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(1.5, now);
      bp.frequency.setValueAtTime(1850, now);
      bp.frequency.exponentialRampToValueAtTime(460, now + 0.22);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(0.18, now + 0.008);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      src.start(now, 0.08, 0.26);
      src.stop(now + 0.28);
    }
  }

  /**
   * Night 14 Thousand Lantern Pavilion defeat finale (千灯碎落 · 古阁熄明):
   * cascading glass/ceramic lantern-shatter shimmer + deep bronze bell + warm pentatonic chord.
   */
  playPavilionDefeat(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastPavilionDefeatAt < 0.45) return;
    this.reserveVoice(now, 1.15, true, true);
    this.lastPavilionDefeatAt = now;

    // 1. Deep bronze temple bell collapse boom
    const bell = ctx.createOscillator();
    bell.type = 'triangle';
    bell.frequency.setValueAtTime(98.0, now);
    bell.frequency.exponentialRampToValueAtTime(38.0, now + 0.42);
    const bellGain = ctx.createGain();
    bellGain.gain.setValueAtTime(0.0001, now);
    bellGain.gain.linearRampToValueAtTime(0.28, now + 0.009);
    bellGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
    bell.connect(bellGain);
    bellGain.connect(this.masterGain);
    bell.start(now);
    bell.stop(now + 0.48);

    // 2. Cascading porcelain/glass lantern-shatter sparkle
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(2200, now);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(0.16, now + 0.01);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
      src.connect(hp);
      hp.connect(ng);
      ng.connect(this.masterGain);
      src.start(now, 0.14, 0.36);
      src.stop(now + 0.38);
    }

    // 3. Ascending warm pentatonic victory bells (D4 -> F#4 -> A4 -> D5 -> F#5)
    const notes = [293.66, 369.99, 440.0, 587.33, 739.99];
    for (let i = 0; i < notes.length; i++) {
      const t0 = now + 0.08 + i * 0.068;
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(notes[i], t0);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.135 - i * 0.014, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.66);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.68);
    }
  }

  /** Rotating lantern-wheel chime hum during Night 14 `lantern_ring_salvo` windup. */
  playPavilionRingWindup(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastPavilionRingAt < 0.32) return;
    if (!this.reserveVoice(now, 0.54, true)) return;
    this.lastPavilionRingAt = now;

    const freqs = [220.0, 329.63];
    for (let i = 0; i < freqs.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freqs[i], now);
      osc.frequency.exponentialRampToValueAtTime(freqs[i] * 1.32, now + 0.48);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(i === 0 ? 0.11 : 0.075, now + 0.16);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.52);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.54);
    }
  }

  /**
   * Abyssal bronze temple bell + rising ink-tide surge (墨海升潮古钟)
   * when Night 20 Ink Sea Lord emerges from the paper ocean.
   */
  playInkSeaEntrance(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastInkSeaEntranceAt < 0.6) return;
    this.reserveVoice(now, 1.05, true, true);
    this.lastInkSeaEntranceAt = now;

    // 1. Deep D1/D2/A2/D3 bronze abyssal temple bell partials
    const bellPartials: readonly {
      hz: number;
      endHz: number;
      amp: number;
      dur: number;
      type: OscillatorType;
    }[] = [
      { hz: 36.71, endHz: 34.5, amp: 0.22, dur: 0.95, type: 'sine' },
      { hz: 73.42, endHz: 69.0, amp: 0.24, dur: 0.9, type: 'triangle' },
      { hz: 110.0, endHz: 107.0, amp: 0.14, dur: 0.78, type: 'sine' },
      { hz: 146.83, endHz: 143.0, amp: 0.1, dur: 0.68, type: 'sine' },
    ];
    for (let i = 0; i < bellPartials.length; i++) {
      const pt = bellPartials[i];
      const osc = ctx.createOscillator();
      osc.type = pt.type;
      osc.frequency.setValueAtTime(pt.hz, now);
      osc.frequency.exponentialRampToValueAtTime(pt.endHz, now + pt.dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(pt.amp, now + 0.024);
      g.gain.exponentialRampToValueAtTime(0.0001, now + pt.dur);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + pt.dur + 0.03);
    }

    // 2. Low-pass ink-tide wash sweeping up as the entity rises
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(140, now);
      lp.frequency.exponentialRampToValueAtTime(580, now + 0.34);
      lp.frequency.exponentialRampToValueAtTime(160, now + 0.88);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(0.18, now + 0.22);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.9);
      src.connect(lp);
      lp.connect(ng);
      ng.connect(this.masterGain);
      src.start(now, 0.06, 0.92);
      src.stop(now + 0.94);
    }
  }

  /**
   * Rising ink-tide surge & ocean-sealing pentatonic chord layered across the
   * 1.35s Phase 2 (裂纸破墨) & Phase 3 (墨海吞天) transitions after the initial gong strike.
   */
  playInkSeaTransitionSwell(phase = 2): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastInkSeaSwellAt < 0.45) return;
    const isPhase3 = phase >= 3;
    this.reserveVoice(now, isPhase3 ? 1.25 : 1.05, true, true);
    this.lastInkSeaSwellAt = now;

    // Delayed onset (+0.16s) so it breathes cleanly after playBossPhaseGong's initial attack
    const t0 = now + 0.16;
    const swellDur = isPhase3 ? 1.02 : 0.84;

    // 1. Rising ocean-sealing pentatonic harmonic chord
    const tones = isPhase3
      ? [
          { startHz: 73.42, peakHz: 110.0, amp: 0.15, type: 'triangle' as OscillatorType },
          { startHz: 146.83, peakHz: 220.0, amp: 0.12, type: 'sine' as OscillatorType },
          { startHz: 293.66, peakHz: 440.0, amp: 0.085, type: 'sine' as OscillatorType },
          { startHz: 440.0, peakHz: 587.33, amp: 0.065, type: 'sine' as OscillatorType },
        ]
      : [
          { startHz: 110.0, peakHz: 146.83, amp: 0.13, type: 'triangle' as OscillatorType },
          { startHz: 220.0, peakHz: 293.66, amp: 0.095, type: 'sine' as OscillatorType },
          { startHz: 329.63, peakHz: 440.0, amp: 0.065, type: 'sine' as OscillatorType },
        ];
    for (let i = 0; i < tones.length; i++) {
      const tn = tones[i];
      const osc = ctx.createOscillator();
      osc.type = tn.type;
      osc.frequency.setValueAtTime(tn.startHz, t0);
      osc.frequency.exponentialRampToValueAtTime(tn.peakHz, t0 + swellDur * 0.72);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(tn.amp, t0 + swellDur * 0.56);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + swellDur);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + swellDur + 0.03);
    }

    // 2. Bandpass surging ink-sea rush cresting before phase release
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(isPhase3 ? 2.0 : 2.4, t0);
      bp.frequency.setValueAtTime(160, t0);
      bp.frequency.exponentialRampToValueAtTime(isPhase3 ? 860 : 620, t0 + swellDur * 0.65);
      bp.frequency.exponentialRampToValueAtTime(210, t0 + swellDur);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, t0);
      ng.gain.linearRampToValueAtTime(isPhase3 ? 0.22 : 0.17, t0 + swellDur * 0.55);
      ng.gain.exponentialRampToValueAtTime(0.0001, t0 + swellDur);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      src.start(t0, 0.08, Math.min(0.95, swellDur));
      src.stop(t0 + swellDur + 0.02);
    }
  }

  /**
   * Beat-2 synchronized encroaching sea-surge slam & ocean-seal clang
   * (`裂纸破墨` P2 / `墨海吞天` P3) triggered at `attackTelegraphProgress >= 0.55`.
   */
  playInkSeaPhaseSurge(phase = 2): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastInkSeaPhaseSurgeAt < 0.35) return;
    const isPhase3 = phase >= 3;
    this.reserveVoice(now, isPhase3 ? 0.92 : 0.72, true, true);
    this.lastInkSeaPhaseSurgeAt = now;

    // 1. Abyssal sub-bass sea-wall slam (double impact in Phase 3)
    const subDrops = isPhase3
      ? [
          { delay: 0, startHz: 84, endHz: 26, amp: 0.32, dur: 0.52 },
          { delay: 0.14, startHz: 112, endHz: 32, amp: 0.28, dur: 0.56 },
        ]
      : [{ delay: 0, startHz: 94, endHz: 34, amp: 0.28, dur: 0.44 }];
    for (let i = 0; i < subDrops.length; i++) {
      const sd = subDrops[i];
      const t0 = now + sd.delay;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(sd.startHz, t0);
      osc.frequency.exponentialRampToValueAtTime(sd.endHz, t0 + sd.dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(sd.amp, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + sd.dur);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + sd.dur + 0.03);
    }

    // 2. Bronze ocean-seal overtone clang (crimson-gold harmonic tension)
    const partials = isPhase3
      ? [
          { hz: 146.83, endHz: 142.0, amp: 0.16, dur: 0.78, type: 'triangle' as OscillatorType },
          { hz: 329.63, endHz: 322.0, amp: 0.11, dur: 0.64, type: 'sine' as OscillatorType },
          { hz: 440.0, endHz: 432.0, amp: 0.09, dur: 0.58, type: 'sine' as OscillatorType },
          { hz: 587.33, endHz: 576.0, amp: 0.075, dur: 0.52, type: 'sine' as OscillatorType },
        ]
      : [
          { hz: 146.83, endHz: 143.5, amp: 0.14, dur: 0.6, type: 'triangle' as OscillatorType },
          { hz: 220.0, endHz: 215.0, amp: 0.1, dur: 0.52, type: 'sine' as OscillatorType },
          { hz: 440.0, endHz: 434.0, amp: 0.07, dur: 0.44, type: 'sine' as OscillatorType },
        ];
    for (let i = 0; i < partials.length; i++) {
      const pt = partials[i];
      const osc = ctx.createOscillator();
      osc.type = pt.type;
      osc.frequency.setValueAtTime(pt.hz, now);
      osc.frequency.exponentialRampToValueAtTime(pt.endHz, now + pt.dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(pt.amp, now + 0.014);
      g.gain.exponentialRampToValueAtTime(0.0001, now + pt.dur);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + pt.dur + 0.03);
    }

    // 3. Roaring paper-rip & ink-tide crash wave
    if (this.noiseBuffer) {
      const dur = isPhase3 ? 0.62 : 0.46;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(isPhase3 ? 1.5 : 1.9, now);
      bp.frequency.setValueAtTime(260, now);
      bp.frequency.exponentialRampToValueAtTime(isPhase3 ? 1380 : 1120, now + 0.12);
      bp.frequency.exponentialRampToValueAtTime(210, now + dur);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(isPhase3 ? 0.28 : 0.22, now + 0.015);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      src.start(now, 0.05, dur + 0.02);
      src.stop(now + dur + 0.04);
    }
  }

  /** Spiraling ink-whirlpool pressure hum (墨涡聚漩) during ink_vortex_barrage windup. */
  playInkSeaVortexWindup(isPhase3 = false): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastInkSeaVortexAt < 0.32) return;
    if (!this.reserveVoice(now, 0.56, true)) return;
    this.lastInkSeaVortexAt = now;

    const baseHz = isPhase3 ? 98.0 : 87.31;
    const freqs = [baseHz, baseHz * 1.498];
    for (let i = 0; i < freqs.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freqs[i], now);
      osc.frequency.exponentialRampToValueAtTime(
        freqs[i] * (isPhase3 ? 1.52 : 1.38),
        now + 0.5,
      );
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(i === 0 ? 0.13 : 0.075, now + 0.18);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.54);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.56);
    }

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(3.0, now);
      bp.frequency.setValueAtTime(280, now);
      bp.frequency.exponentialRampToValueAtTime(isPhase3 ? 1280 : 940, now + 0.46);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(0.11, now + 0.2);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      src.start(now, 0.3, 0.52);
      src.stop(now + 0.54);
    }
  }

  /**
   * Triumphant dawn temple-bell & ascending D-pentatonic chime chord (破晓长明钟磬)
   * spanning the full 1.5s receding-tide victory climax when Night 20 Ink Sea Lord falls.
   */
  playInkSeaVictoryChime(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastInkSeaVictoryAt < 0.8) return;
    this.reserveVoice(now, 1.6, true, true);
    this.lastInkSeaVictoryAt = now;

    // 0. Abyssal ink-seal shatter sub-drop + sweeping clearing crash at t=0
    const shatterSub = ctx.createOscillator();
    shatterSub.type = 'triangle';
    shatterSub.frequency.setValueAtTime(110, now);
    shatterSub.frequency.exponentialRampToValueAtTime(28, now + 0.42);
    const shatterSubG = ctx.createGain();
    shatterSubG.gain.setValueAtTime(0.0001, now);
    shatterSubG.gain.linearRampToValueAtTime(0.32, now + 0.01);
    shatterSubG.gain.exponentialRampToValueAtTime(0.0001, now + 0.44);
    shatterSub.connect(shatterSubG);
    shatterSubG.connect(this.masterGain);
    shatterSub.start(now);
    shatterSub.stop(now + 0.46);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(1.5, now);
      bp.frequency.setValueAtTime(1600, now);
      bp.frequency.exponentialRampToValueAtTime(240, now + 0.38);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(0.22, now + 0.012);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      src.start(now, 0.04, 0.42);
      src.stop(now + 0.44);
    }

    // 1. Twin ceremonial bronze dawn temple bell strikes (t=0.03s fundamental + t=0.44s radiant octave bloom)
    const bellStrikes: readonly {
      delay: number;
      freq: number;
      endFreq: number;
      gain: number;
      dur: number;
      type: OscillatorType;
    }[] = [
      { delay: 0.025, freq: 146.83, endFreq: 145.5, gain: 0.24, dur: 1.42, type: 'triangle' },
      { delay: 0.025, freq: 220.0, endFreq: 218.5, gain: 0.13, dur: 1.18, type: 'sine' },
      { delay: 0.44, freq: 293.66, endFreq: 292.0, gain: 0.17, dur: 1.08, type: 'triangle' },
      { delay: 0.44, freq: 440.0, endFreq: 438.0, gain: 0.1, dur: 0.96, type: 'sine' },
    ];
    for (let i = 0; i < bellStrikes.length; i++) {
      const bs = bellStrikes[i];
      const t0 = now + bs.delay;
      const bell = ctx.createOscillator();
      bell.type = bs.type;
      bell.frequency.setValueAtTime(bs.freq, t0);
      bell.frequency.exponentialRampToValueAtTime(bs.endFreq, t0 + bs.dur);
      const bellG = ctx.createGain();
      bellG.gain.setValueAtTime(0.0001, t0);
      bellG.gain.linearRampToValueAtTime(bs.gain, t0 + 0.022);
      bellG.gain.exponentialRampToValueAtTime(0.0001, t0 + bs.dur);
      bell.connect(bellG);
      bellG.connect(this.masterGain);
      bell.start(t0);
      bell.stop(t0 + bs.dur + 0.04);
    }

    // 2. Sweeping 7-note radiant D-pentatonic sunrise chime cascade (D5 -> E5 -> F#5 -> A5 -> D6 -> F#6 -> A6)
    const notes = [587.33, 659.25, 739.99, 880.0, 1174.66, 1479.98, 1760.0];
    for (let i = 0; i < notes.length; i++) {
      const t0 = now + 0.1 + i * 0.09;
      const osc = ctx.createOscillator();
      osc.type = i === 0 || i === 4 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(notes[i], t0);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(Math.max(0.055, 0.14 - i * 0.012), t0 + 0.014);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.82);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.86);
    }

    // 3. Warm sustained sunrise triad shimmer (D4 + F#4 + A4) swelling as the ink sea withdraws
    const triad = [293.66, 369.99, 440.0];
    for (let i = 0; i < triad.length; i++) {
      const t0 = now + 0.24;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(triad[i], t0);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.06, t0 + 0.22);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.24);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 1.28);
    }
  }

  /** Heavy abyssal tide crash for Night 20 Ink Sea Lord `ink_tide_surge` eruptions. */
  playInkTideSurge(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastInkTideAt < 0.16) return;
    if (!this.reserveVoice(now, 0.34, true)) return;
    this.lastInkTideAt = now;

    // 1. Sub-bass abyssal drop
    const sub = ctx.createOscillator();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime(112, now);
    sub.frequency.exponentialRampToValueAtTime(34, now + 0.3);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.3, now + 0.012);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);

    sub.connect(subGain);
    subGain.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.34);

    // 2. Dark resonant undertow harmonic
    const body = ctx.createOscillator();
    body.type = 'sine';
    body.frequency.setValueAtTime(218, now);
    body.frequency.exponentialRampToValueAtTime(70, now + 0.24);

    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.0001, now);
    bodyGain.gain.linearRampToValueAtTime(0.15, now + 0.01);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);

    body.connect(bodyGain);
    bodyGain.connect(this.masterGain);
    body.start(now);
    body.stop(now + 0.28);

    // 3. Filtered ink-wave splash surge
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(520, now);
      filter.frequency.exponentialRampToValueAtTime(110, now + 0.28);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.2, now + 0.015);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);

      src.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now, 0, 0.32);
      src.stop(now + 0.33);
    }
  }

  /**
   * Deep resonant Chinese pentatonic judge's ceremonial gong + low tremor on Boss phase transition.
   * Phase 3+ adds an abyssal sub-octave drone and a delayed second ceremonial strike for Night 20 climax.
   */
  playBossPhaseGong(phase = 2): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastBossGongAt < 0.3) return;
    const isPhase3Plus = phase >= 3;
    // Bypass voice-pool hard drop for critical Boss phase transition cue while still tracking voice expiry
    this.reserveVoice(now, isPhase3Plus ? 1.35 : 1.05, true, true);
    this.lastBossGongAt = now;

    // 1. Deep pentatonic brass gong fundamentals (D2 + A2 + D3 + metallic overtones F#4 / A4)
    const partials: readonly {
      freq: number;
      endFreq: number;
      gain: number;
      type: OscillatorType;
      dur: number;
      delay?: number;
    }[] = isPhase3Plus
      ? [
          { freq: 36.71, endFreq: 32.0, gain: 0.24, type: 'sine', dur: 1.25 },
          { freq: 73.42, endFreq: 66.0, gain: 0.32, type: 'triangle', dur: 1.05 },
          { freq: 110.0, endFreq: 106.0, gain: 0.22, type: 'sine', dur: 0.96 },
          { freq: 146.83, endFreq: 144.0, gain: 0.16, type: 'sine', dur: 0.88 },
          { freq: 369.99, endFreq: 362.0, gain: 0.09, type: 'sine', dur: 0.64 },
          { freq: 448.0, endFreq: 438.0, gain: 0.06, type: 'sine', dur: 0.56 },
          // Second heavy ceremonial strike 0.24s later for Phase 3 sea-sealing climax
          { freq: 73.42, endFreq: 62.0, gain: 0.28, type: 'triangle', dur: 1.05, delay: 0.24 },
          { freq: 146.83, endFreq: 138.0, gain: 0.16, type: 'sine', dur: 0.9, delay: 0.24 },
          { freq: 448.0, endFreq: 432.0, gain: 0.08, type: 'sine', dur: 0.62, delay: 0.24 },
        ]
      : [
          { freq: 73.42, endFreq: 66.0, gain: 0.32, type: 'triangle', dur: 1.0 },
          { freq: 110.0, endFreq: 106.0, gain: 0.22, type: 'sine', dur: 0.92 },
          { freq: 146.83, endFreq: 144.0, gain: 0.16, type: 'sine', dur: 0.84 },
          { freq: 369.99, endFreq: 362.0, gain: 0.09, type: 'sine', dur: 0.62 },
          { freq: 448.0, endFreq: 438.0, gain: 0.06, type: 'sine', dur: 0.54 },
        ];

    for (let i = 0; i < partials.length; i++) {
      const pt = partials[i];
      const t0 = now + (pt.delay ?? 0);
      const osc = ctx.createOscillator();
      osc.type = pt.type;
      osc.frequency.setValueAtTime(pt.freq, t0);
      osc.frequency.exponentialRampToValueAtTime(pt.endFreq, t0 + pt.dur);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(pt.gain, t0 + 0.014);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + pt.dur);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + pt.dur + 0.03);
    }

    // 2. Mallet impact rumble burst (double strike on Phase 3+)
    if (this.noiseBuffer) {
      const malletOffsets = isPhase3Plus ? [0, 0.24] : [0];
      for (let m = 0; m < malletOffsets.length; m++) {
        const t0 = now + malletOffsets[m];
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(420, t0);
        filter.frequency.exponentialRampToValueAtTime(95, t0 + 0.24);

        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.0001, t0);
        nGain.gain.linearRampToValueAtTime(0.24, t0 + 0.008);
        nGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.26);

        src.connect(filter);
        filter.connect(nGain);
        nGain.connect(this.masterGain);
        src.start(t0, 0, 0.28);
        src.stop(t0 + 0.29);
      }
    }
  }

  /**
   * Night 7 Paper Judge Lamp 7+ 「朱笔勾决」 cross-slash release:
   * twin crisp calligraphy brush slashes + deep cinnabar seal thump.
   */
  playPaperJudgeVerdictCross(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastBossVerdictCrossAt >= 0 &&
      now >= this.lastBossVerdictCrossAt &&
      now - this.lastBossVerdictCrossAt < 0.18
    ) {
      return;
    }
    this.reserveVoice(now, 0.42, true, true);
    this.lastBossVerdictCrossAt = now;

    // 1. Twin staggered crisp brush slashes (high-bandpass noise sweep)
    if (this.noiseBuffer) {
      const slashOffsets = [0, 0.048];
      for (let i = 0; i < slashOffsets.length; i++) {
        const t0 = now + slashOffsets[i];
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(i === 0 ? 2200 : 1850, t0);
        bp.frequency.exponentialRampToValueAtTime(640, t0 + 0.14);
        bp.Q.setValueAtTime(2.6, t0);

        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.0001, t0);
        nGain.gain.linearRampToValueAtTime(i === 0 ? 0.2 : 0.17, t0 + 0.01);
        nGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.15);

        src.connect(bp);
        bp.connect(nGain);
        nGain.connect(this.masterGain);
        src.start(t0, 0.02 + i * 0.05, 0.17);
        src.stop(t0 + 0.175);
      }
    }

    // 2. Heavy cinnabar paperweight seal thump + crisp bronze accent
    const thump = ctx.createOscillator();
    thump.type = 'triangle';
    thump.frequency.setValueAtTime(176, now);
    thump.frequency.exponentialRampToValueAtTime(64, now + 0.22);

    const thumpGain = ctx.createGain();
    thumpGain.gain.setValueAtTime(0.0001, now);
    thumpGain.gain.linearRampToValueAtTime(0.24, now + 0.012);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

    thump.connect(thumpGain);
    thumpGain.connect(this.masterGain);
    thump.start(now);
    thump.stop(now + 0.265);

    const accent = ctx.createOscillator();
    accent.type = 'sine';
    accent.frequency.setValueAtTime(523.25, now + 0.015);
    accent.frequency.exponentialRampToValueAtTime(392.0, now + 0.28);

    const accentGain = ctx.createGain();
    accentGain.gain.setValueAtTime(0.0001, now + 0.015);
    accentGain.gain.linearRampToValueAtTime(0.11, now + 0.028);
    accentGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);

    accent.connect(accentGain);
    accentGain.connect(this.masterGain);
    accent.start(now + 0.015);
    accent.stop(now + 0.34);
  }

  /**
   * Night 14 Thousand Lantern Pavilion Lamp 7+ 「走马轮灯」 windup:
   * 4-step ascending pentatonic wind-chime spin + light silk slipstream.
   */
  playPavilionCarouselSweep(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastPavilionCarouselAt >= 0 &&
      now >= this.lastPavilionCarouselAt &&
      now - this.lastPavilionCarouselAt < 0.22
    ) {
      return;
    }
    this.reserveVoice(now, 0.45, true, true);
    this.lastPavilionCarouselAt = now;

    const chimes = [783.99, 880.0, 1046.5, 1174.66];
    for (let i = 0; i < chimes.length; i++) {
      const t0 = now + i * 0.055;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(chimes[i], t0);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(0.095 + i * 0.012, t0 + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.225);
    }

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1100, now);
      bp.frequency.exponentialRampToValueAtTime(2200, now + 0.26);
      bp.Q.setValueAtTime(2.0, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.085, now + 0.04);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);

      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now, 0.04, 0.3);
      src.stop(now + 0.31);
    }
  }

  /**
   * Night 14 Thousand Lantern Pavilion Lamp 7+ pillar spin-direction reversal cue:
   * resonant twin-detuned bronze bell chime signaling clockwise <-> counter-clockwise flip.
   */
  playPavilionSpinReverse(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastPavilionSpinReverseAt >= 0 &&
      now >= this.lastPavilionSpinReverseAt &&
      now - this.lastPavilionSpinReverseAt < 0.2
    ) {
      return;
    }
    this.reserveVoice(now, 0.52, true, true);
    this.lastPavilionSpinReverseAt = now;

    const partials = [
      { freq: 392.0, amp: 0.15, dur: 0.44, offset: 0 },
      { freq: 393.8, amp: 0.11, dur: 0.42, offset: 0.01 },
      { freq: 587.33, amp: 0.095, dur: 0.34, offset: 0.032 },
    ];
    for (let i = 0; i < partials.length; i++) {
      const p = partials[i];
      const t0 = now + p.offset;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(p.freq, t0);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(p.amp, t0 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + p.dur);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + p.dur + 0.025);
    }
  }

  /**
   * Night 20 Ink Sea Lord Lamp 7+ 「墨印裂界」 windup hum:
   * abyssal sub-pressure swell with distinct pentatonic hue for inner_safe vs outer_safe.
   */
  playInkSeaSealWindup(isOuterSafe = false): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastInkSeaSealWindupAt >= 0 &&
      now >= this.lastInkSeaSealWindupAt &&
      now - this.lastInkSeaSealWindupAt < 0.25
    ) {
      return;
    }
    this.reserveVoice(now, 0.62, true, true);
    this.lastInkSeaSealWindupAt = now;

    // Deep resonant swell (converging up for inner_safe, pulling outward down for outer_safe)
    const sub = ctx.createOscillator();
    sub.type = 'sawtooth';
    sub.frequency.setValueAtTime(isOuterSafe ? 104 : 78, now);
    sub.frequency.exponentialRampToValueAtTime(isOuterSafe ? 62 : 126, now + 0.52);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(220, now);
    lp.frequency.exponentialRampToValueAtTime(520, now + 0.52);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.16, now + 0.14);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.56);

    sub.connect(lp);
    lp.connect(subGain);
    subGain.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.585);

    const chime = ctx.createOscillator();
    chime.type = 'sine';
    chime.frequency.setValueAtTime(isOuterSafe ? 329.63 : 293.66, now + 0.04);

    const chimeGain = ctx.createGain();
    chimeGain.gain.setValueAtTime(0.0001, now + 0.04);
    chimeGain.gain.linearRampToValueAtTime(0.08, now + 0.1);
    chimeGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);

    chime.connect(chimeGain);
    chimeGain.connect(this.masterGain);
    chime.start(now + 0.04);
    chime.stop(now + 0.505);
  }

  /**
   * Night 20 Ink Sea Lord Lamp 7+ 「墨印裂界」 detonation:
   * colossal abyssal bell toll + deep collapsing tide impact.
   */
  playInkSeaSealCollapse(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastInkSeaSealCollapseAt >= 0 &&
      now >= this.lastInkSeaSealCollapseAt &&
      now - this.lastInkSeaSealCollapseAt < 0.2
    ) {
      return;
    }
    this.reserveVoice(now, 0.72, true, true);
    this.lastInkSeaSealCollapseAt = now;

    // 1. Deep collapsing sub-impact (68Hz -> 32Hz)
    const impact = ctx.createOscillator();
    impact.type = 'triangle';
    impact.frequency.setValueAtTime(68, now);
    impact.frequency.exponentialRampToValueAtTime(32, now + 0.34);

    const impGain = ctx.createGain();
    impGain.gain.setValueAtTime(0.0001, now);
    impGain.gain.linearRampToValueAtTime(0.28, now + 0.012);
    impGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);

    impact.connect(impGain);
    impGain.connect(this.masterGain);
    impact.start(now);
    impact.stop(now + 0.405);

    // 2. Detuned abyssal temple bell (110Hz / 111.6Hz + 220Hz overtone)
    const bellPartials = [
      { freq: 110.0, amp: 0.16, dur: 0.65, offset: 0.008 },
      { freq: 111.6, amp: 0.12, dur: 0.62, offset: 0.016 },
      { freq: 220.0, amp: 0.09, dur: 0.46, offset: 0.012 },
    ];
    for (let i = 0; i < bellPartials.length; i++) {
      const p = bellPartials[i];
      const t0 = now + p.offset;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(p.freq, t0);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(p.amp, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + p.dur);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + p.dur + 0.025);
    }

    // 3. Low-pass abyssal ink surge noise
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(860, now);
      lp.frequency.exponentialRampToValueAtTime(210, now + 0.36);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.18, now + 0.014);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);

      src.connect(lp);
      lp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now, 0, 0.4);
      src.stop(now + 0.41);
    }
  }

  /**
   * N8+ Reflecting elite made-hand silence break (「成牌破反」):
   * crisp highpass jade-seal shatter transient + pentatonic jade chime glide (880Hz -> 660Hz).
   */
  playReflectSilenceBreak(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastReflectSilenceAt >= 0 &&
      now >= this.lastReflectSilenceAt &&
      now - this.lastReflectSilenceAt < 0.14
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.32, true)) return;
    this.lastReflectSilenceAt = now;

    // 1. Crisp jade-seal shatter transient (short highpass noise snap)
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(2200, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.11, now + 0.005);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);

      src.connect(hp);
      hp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now, 0, 0.07);
      src.stop(now + 0.075);
    }

    // 2. Pentatonic jade chime glide (880Hz -> 660Hz, A5 -> E5)
    const chime = ctx.createOscillator();
    chime.type = 'sine';
    chime.frequency.setValueAtTime(880, now);
    chime.frequency.exponentialRampToValueAtTime(660, now + 0.22);

    const chimeGain = ctx.createGain();
    chimeGain.gain.setValueAtTime(0.0001, now);
    chimeGain.gain.linearRampToValueAtTime(0.14, now + 0.008);
    chimeGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.27);

    chime.connect(chimeGain);
    chimeGain.connect(this.masterGain);
    chime.start(now);
    chime.stop(now + 0.29);

    // 3. Delicate upper jade harmonic ping (1320Hz -> 990Hz)
    const overtone = ctx.createOscillator();
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(1320, now + 0.004);
    overtone.frequency.exponentialRampToValueAtTime(990, now + 0.14);

    const overGain = ctx.createGain();
    overGain.gain.setValueAtTime(0.0001, now + 0.004);
    overGain.gain.linearRampToValueAtTime(0.06, now + 0.012);
    overGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);

    overtone.connect(overGain);
    overGain.connect(this.masterGain);
    overtone.start(now + 0.004);
    overtone.stop(now + 0.19);
  }

  /**
   * N8+ Fusing lantern_ghost friendly-fire counter blast (「借火清场」):
   * crisp paper lantern pop + warm low thump (140Hz -> 65Hz) + bright pentatonic spark tail (587Hz -> 880Hz).
   */
  playLanternCounterBlast(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastLanternCounterBlastAt >= 0 &&
      now >= this.lastLanternCounterBlastAt &&
      now - this.lastLanternCounterBlastAt < 0.12
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.42, true)) return;
    this.lastLanternCounterBlastAt = now;

    // 1. Crisp paper-lantern pop transient
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1650, now);
      bp.Q.setValueAtTime(2.4, now);

      const popGain = ctx.createGain();
      popGain.gain.setValueAtTime(0.0001, now);
      popGain.gain.linearRampToValueAtTime(0.13, now + 0.006);
      popGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);

      src.connect(bp);
      bp.connect(popGain);
      popGain.connect(this.masterGain);
      src.start(now, 0, 0.085);
      src.stop(now + 0.09);
    }

    // 2. Warm low-frequency muffled thump (140Hz -> 65Hz)
    const thump = ctx.createOscillator();
    thump.type = 'triangle';
    thump.frequency.setValueAtTime(140, now);
    thump.frequency.exponentialRampToValueAtTime(65, now + 0.22);

    const thumpGain = ctx.createGain();
    thumpGain.gain.setValueAtTime(0.0001, now);
    thumpGain.gain.linearRampToValueAtTime(0.22, now + 0.01);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);

    thump.connect(thumpGain);
    thumpGain.connect(this.masterGain);
    thump.start(now);
    thump.stop(now + 0.28);

    // 3. Bright pentatonic spark rising tail (587.33Hz -> 880Hz, D5 -> A5)
    const spark = ctx.createOscillator();
    spark.type = 'sine';
    spark.frequency.setValueAtTime(587.33, now + 0.025);
    spark.frequency.exponentialRampToValueAtTime(880, now + 0.25);

    const sparkGain = ctx.createGain();
    sparkGain.gain.setValueAtTime(0.0001, now + 0.025);
    sparkGain.gain.linearRampToValueAtTime(0.1, now + 0.045);
    sparkGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);

    spark.connect(sparkGain);
    sparkGain.connect(this.masterGain);
    spark.start(now + 0.025);
    spark.stop(now + 0.38);
  }

  /**
   * N8/10/11/13 Breaker Lantern (「朱砂破军灯」) ignition:
   * heavy bronze war-drum strike (196Hz -> 110Hz) + sharp metallic armor-shatter ping.
   */
  playDualLanternBreaker(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastDualLanternBreakerAt >= 0 &&
      now >= this.lastDualLanternBreakerAt &&
      now - this.lastDualLanternBreakerAt < 0.16
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.48, true)) return;
    this.lastDualLanternBreakerAt = now;

    // 1. Heavy bronze war-drum strike (196Hz -> 110Hz)
    const drum = ctx.createOscillator();
    drum.type = 'triangle';
    drum.frequency.setValueAtTime(196, now);
    drum.frequency.exponentialRampToValueAtTime(110, now + 0.24);

    const drumGain = ctx.createGain();
    drumGain.gain.setValueAtTime(0.0001, now);
    drumGain.gain.linearRampToValueAtTime(0.24, now + 0.01);
    drumGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);

    drum.connect(drumGain);
    drumGain.connect(this.masterGain);
    drum.start(now);
    drum.stop(now + 0.34);

    // 2. Sharp metallic armor-shatter ping (1174.66Hz -> 880Hz + 1760Hz -> 1320Hz)
    const metal = ctx.createOscillator();
    metal.type = 'sine';
    metal.frequency.setValueAtTime(1174.66, now + 0.008);
    metal.frequency.exponentialRampToValueAtTime(880, now + 0.18);

    const metalGain = ctx.createGain();
    metalGain.gain.setValueAtTime(0.0001, now + 0.008);
    metalGain.gain.linearRampToValueAtTime(0.11, now + 0.016);
    metalGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

    metal.connect(metalGain);
    metalGain.connect(this.masterGain);
    metal.start(now + 0.008);
    metal.stop(now + 0.26);

    const edge = ctx.createOscillator();
    edge.type = 'triangle';
    edge.frequency.setValueAtTime(1760, now + 0.012);
    edge.frequency.exponentialRampToValueAtTime(1320, now + 0.14);

    const edgeGain = ctx.createGain();
    edgeGain.gain.setValueAtTime(0.0001, now + 0.012);
    edgeGain.gain.linearRampToValueAtTime(0.06, now + 0.02);
    edgeGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    edge.connect(edgeGain);
    edgeGain.connect(this.masterGain);
    edge.start(now + 0.012);
    edge.stop(now + 0.2);

    // 3. Crisp metallic crack transient
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(2600, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.1, now + 0.005);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);

      src.connect(hp);
      hp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now, 0, 0.08);
      src.stop(now + 0.085);
    }
  }

  /**
   * N8/10/11/13 Clearer Lantern (「青玉清街灯」) ignition:
   * bright ascending jade chime arpeggio (523.25 -> 783.99 -> 1046.5Hz) + silk-wind bandpass sweep.
   */
  playDualLanternClearer(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastDualLanternClearerAt >= 0 &&
      now >= this.lastDualLanternClearerAt &&
      now - this.lastDualLanternClearerAt < 0.16
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.52, true)) return;
    this.lastDualLanternClearerAt = now;

    // 1. Ascending jade wind-chime triad (C5 -> G5 -> C6)
    const chimeNotes = [
      { freq: 523.25, offset: 0.0, amp: 0.12, dur: 0.28 },
      { freq: 783.99, offset: 0.055, amp: 0.11, dur: 0.3 },
      { freq: 1046.5, offset: 0.11, amp: 0.1, dur: 0.34 },
    ];
    for (let i = 0; i < chimeNotes.length; i++) {
      const n = chimeNotes[i];
      const t0 = now + n.offset;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, t0);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(n.amp, t0 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.dur);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + n.dur + 0.02);
    }

    // 2. Silk-wind bandpass sweep (900Hz -> 2400Hz)
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(900, now);
      bp.frequency.exponentialRampToValueAtTime(2400, now + 0.28);
      bp.Q.setValueAtTime(1.8, now);

      const wGain = ctx.createGain();
      wGain.gain.setValueAtTime(0.0001, now);
      wGain.gain.linearRampToValueAtTime(0.1, now + 0.04);
      wGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);

      src.connect(bp);
      bp.connect(wGain);
      wGain.connect(this.masterGain);
      src.start(now, 0, 0.34);
      src.stop(now + 0.35);
    }
  }

  /**
   * Restrained double wooden-clapper muted knock (木鱼低哑双扣 ~220Hz -> 172Hz, ~0.06s,
   * peak gain ~0.09) when an action such as Dash is pressed while recharging — zero harsh buzz.
   */
  playActionUnavailable(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastActionUnavailableAt >= 0 &&
      now >= this.lastActionUnavailableAt &&
      now - this.lastActionUnavailableAt < 0.14
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.08, true)) return;
    this.lastActionUnavailableAt = now;

    for (let i = 0; i < ACTION_UNAVAILABLE_TAPS.length; i++) {
      const tap = ACTION_UNAVAILABLE_TAPS[i];
      const t0 = now + tap.delay;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(tap.startHz, t0);
      osc.frequency.exponentialRampToValueAtTime(tap.endHz, t0 + tap.dur);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(680, t0);
      lp.Q.setValueAtTime(0.8, t0);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(tap.amp, t0 + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + tap.dur);

      osc.connect(lp);
      lp.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + tap.dur + 0.008);
    }
  }

  /**
   * Crisp jade Go-stone placement click + ascending pentatonic harmonic for Walker #7 「阵图师」.
   * Pitch ascends as stakes #1 (C5) -> #2 (E5) -> #3 (G5 + C6 triad shimmer) complete 「三才墨阵」.
   */
  playFormationNodePlace(nodeCount: number): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    if (!Number.isFinite(nodeCount) || Math.floor(nodeCount) <= 0) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastFormationPlaceAt >= 0 &&
      now >= this.lastFormationPlaceAt &&
      now - this.lastFormationPlaceAt < 0.075
    ) {
      return;
    }
    const clampedCount = Math.min(3, Math.max(1, Math.floor(nodeCount)));
    if (!this.reserveVoice(now, clampedCount >= 3 ? 0.24 : 0.14, true)) return;
    this.lastFormationPlaceAt = now;

    // 1) Crisp jade/wood Go-stone click transient
    const click = ctx.createOscillator();
    click.type = 'triangle';
    const baseHz = clampedCount >= 3 ? 783.99 : clampedCount === 2 ? 659.25 : 523.25;
    click.frequency.setValueAtTime(baseHz * 1.45, now);
    click.frequency.exponentialRampToValueAtTime(baseHz, now + 0.032);

    const gClick = ctx.createGain();
    gClick.gain.setValueAtTime(0.0001, now);
    gClick.gain.linearRampToValueAtTime(0.088, now + 0.005);
    gClick.gain.exponentialRampToValueAtTime(0.0001, now + 0.115);

    click.connect(gClick);
    gClick.connect(this.masterGain);
    click.start(now);
    click.stop(now + 0.125);

    // 2) Full 3-node 「三才墨阵」 closure harmonic shimmer
    if (clampedCount >= 3) {
      const shimmer = ctx.createOscillator();
      shimmer.type = 'sine';
      shimmer.frequency.setValueAtTime(1046.5, now + 0.025);
      const gShim = ctx.createGain();
      gShim.gain.setValueAtTime(0.0001, now + 0.025);
      gShim.gain.linearRampToValueAtTime(0.062, now + 0.042);
      gShim.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      shimmer.connect(gShim);
      gShim.connect(this.masterGain);
      shimmer.start(now + 0.025);
      shimmer.stop(now + 0.23);
    }
  }

  /**
   * Resonant jade-guqin detonation chord for Walker #7 「阵图师」 made-hand array release.
   * Scales cleanly from 1-node echo ping -> 2-node chord dyad -> 3-node 三才墨阵 pentatonic bloom.
   */
  playFormationDetonate(nodeCount: number, enemiesHit = 0): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;
    if (!Number.isFinite(nodeCount) || Math.floor(nodeCount) <= 0) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastFormationDetonateAt >= 0 &&
      now >= this.lastFormationDetonateAt &&
      now - this.lastFormationDetonateAt < 0.12
    ) {
      return;
    }
    const clampedCount = Math.min(3, Math.max(1, Math.floor(nodeCount)));
    const safeHits = Number.isFinite(enemiesHit) && enemiesHit > 0 ? Math.floor(enemiesHit) : 0;
    const dur = clampedCount >= 3 ? 0.44 : clampedCount === 2 ? 0.30 : 0.20;
    if (!this.reserveVoice(now, clampedCount >= 3 ? dur + 0.08 : dur + 0.03, true)) {
      return;
    }
    this.lastFormationDetonateAt = now;

    // D-pentatonic chord voicing (D4=293.66, A4=440.0, D5=587.33, F#5=739.99)
    const notes =
      clampedCount >= 3
        ? [293.66, 440.0, 587.33, 739.99]
        : clampedCount === 2
          ? [392.0, 587.33]
          : [523.25];
    const hitBoost = safeHits >= 3 ? 1.18 : safeHits >= 1 ? 1.06 : 0.9;

    for (let i = 0; i < notes.length; i++) {
      const t0 = now + i * 0.022;
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(notes[i]!, t0);

      const g = ctx.createGain();
      const peak = (i === 0 ? 0.095 : 0.068) * hitBoost;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(peak, t0 + 0.009);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur - i * 0.02);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + dur + 0.01);
    }
  }

  /** Crisp muted ink-stone thud when a carved pavilion lantern pillar blocks an enemy projectile. */
  playPillarBlock(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastPillarBlockAt >= 0 &&
      now >= this.lastPillarBlockAt &&
      now - this.lastPillarBlockAt < 0.065
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.09, false)) return;
    this.lastPillarBlockAt = now;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(255, now);
    osc.frequency.exponentialRampToValueAtTime(112, now + 0.062);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.078, now + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.072);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.082);

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(880, now);
      bp.Q.setValueAtTime(2.2, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.036, now + 0.004);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.034);

      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.masterGain);
      noise.start(now);
      noise.stop(now + 0.042);
    }
  }

  /**
   * Ink Frog (墨蛙) leap cue: hollow bamboo-reed spring pop + subtle shallow-ink splash.
   */
  playInkFrogLeap(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastInkFrogLeapAt >= 0 &&
      now >= this.lastInkFrogLeapAt &&
      now - this.lastInkFrogLeapAt < 0.14
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.16, false)) return;
    this.lastInkFrogLeapAt = now;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(310, now + 0.042);
    osc.frequency.exponentialRampToValueAtTime(195, now + 0.115);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.095, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.125);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.13);

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(680, now);
      bp.Q.setValueAtTime(2.4, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.032, now + 0.008);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.068);

      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.masterGain);
      noise.start(now);
      noise.stop(now + 0.075);
    }
  }

  /**
   * Folding Fan (折扇傀) open-fan telegraph cue: crisp bamboo-rib wood click + paper fan snap.
   */
  playFoldingFanSnap(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastFoldingFanSnapAt >= 0 &&
      now >= this.lastFoldingFanSnapAt &&
      now - this.lastFoldingFanSnapAt < 0.14
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.14, false)) return;
    this.lastFoldingFanSnapAt = now;

    const rib = ctx.createOscillator();
    rib.type = 'triangle';
    rib.frequency.setValueAtTime(1080, now);
    rib.frequency.exponentialRampToValueAtTime(420, now + 0.038);

    const ribGain = ctx.createGain();
    ribGain.gain.setValueAtTime(0.0001, now);
    ribGain.gain.linearRampToValueAtTime(0.062, now + 0.004);
    ribGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.044);

    rib.connect(ribGain);
    ribGain.connect(this.masterGain);
    rib.start(now);
    rib.stop(now + 0.048);

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2200, now);
      bp.frequency.exponentialRampToValueAtTime(1350, now + 0.06);
      bp.Q.setValueAtTime(1.9, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.088, now + 0.004);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.068);

      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.masterGain);
      noise.start(now);
      noise.stop(now + 0.076);
    }
  }

  /**
   * Winding Pavilion (曲水墨庭) shallow-ink wading footstep: soft translucent water ripple.
   */
  playShallowInkWade(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastShallowInkWadeAt >= 0 &&
      now >= this.lastShallowInkWadeAt &&
      now - this.lastShallowInkWadeAt < 0.28
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.12, false)) return;
    this.lastShallowInkWadeAt = now;

    const drop = ctx.createOscillator();
    drop.type = 'sine';
    drop.frequency.setValueAtTime(440, now + 0.008);
    drop.frequency.exponentialRampToValueAtTime(587.33, now + 0.072);

    const dropGain = ctx.createGain();
    dropGain.gain.setValueAtTime(0.0001, now + 0.008);
    dropGain.gain.linearRampToValueAtTime(0.022, now + 0.02);
    dropGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.078);

    drop.connect(dropGain);
    dropGain.connect(this.masterGain);
    drop.start(now + 0.008);
    drop.stop(now + 0.082);

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(520, now);
      bp.frequency.exponentialRampToValueAtTime(940, now + 0.078);
      bp.Q.setValueAtTime(1.8, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.034, now + 0.016);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.086);

      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.masterGain);
      noise.start(now);
      noise.stop(now + 0.094);
    }
  }

  /**
   * Resilient elite (厚甲) non-crit deflection clink: crisp brushed-iron metallic ping.
   */
  playResilientArmorClink(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastResilientArmorClinkAt >= 0 &&
      now >= this.lastResilientArmorClinkAt &&
      now - this.lastResilientArmorClinkAt < 0.16
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.11, false)) return;
    this.lastResilientArmorClinkAt = now;

    const iron = ctx.createOscillator();
    iron.type = 'triangle';
    iron.frequency.setValueAtTime(1320, now);
    iron.frequency.exponentialRampToValueAtTime(980, now + 0.055);

    const ironGain = ctx.createGain();
    ironGain.gain.setValueAtTime(0.0001, now);
    ironGain.gain.linearRampToValueAtTime(0.048, now + 0.004);
    ironGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.062);

    iron.connect(ironGain);
    ironGain.connect(this.masterGain);
    iron.start(now);
    iron.stop(now + 0.07);

    const glint = ctx.createOscillator();
    glint.type = 'sine';
    glint.frequency.setValueAtTime(2480, now);
    glint.frequency.exponentialRampToValueAtTime(2120, now + 0.048);

    const glintGain = ctx.createGain();
    glintGain.gain.setValueAtTime(0.0001, now);
    glintGain.gain.linearRampToValueAtTime(0.026, now + 0.003);
    glintGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);

    glint.connect(glintGain);
    glintGain.connect(this.masterGain);
    glint.start(now);
    glint.stop(now + 0.064);
  }

  /**
   * Splitting elite (分裂) death fission cue: twin staggered wet ink-droplet pops.
   */
  playEliteSplitPop(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastEliteSplitPopAt >= 0 &&
      now >= this.lastEliteSplitPopAt &&
      now - this.lastEliteSplitPopAt < 0.15
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.19, false)) return;
    this.lastEliteSplitPopAt = now;

    // Pop 1
    const pop1 = ctx.createOscillator();
    pop1.type = 'sine';
    pop1.frequency.setValueAtTime(230, now);
    pop1.frequency.exponentialRampToValueAtTime(440, now + 0.068);

    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0001, now);
    g1.gain.linearRampToValueAtTime(0.088, now + 0.008);
    g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.078);

    pop1.connect(g1);
    g1.connect(this.masterGain);
    pop1.start(now);
    pop1.stop(now + 0.086);

    // Pop 2 (staggered 48ms)
    const t2 = now + 0.048;
    const pop2 = ctx.createOscillator();
    pop2.type = 'sine';
    pop2.frequency.setValueAtTime(293.66, t2);
    pop2.frequency.exponentialRampToValueAtTime(587.33, t2 + 0.075);

    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, t2);
    g2.gain.linearRampToValueAtTime(0.075, t2 + 0.008);
    g2.gain.exponentialRampToValueAtTime(0.0001, t2 + 0.088);

    pop2.connect(g2);
    g2.connect(this.masterGain);
    pop2.start(t2);
    pop2.stop(t2 + 0.096);

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(960, now);
      bp.Q.setValueAtTime(2.0, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.036, now + 0.008);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.072);

      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.masterGain);
      noise.start(now);
      noise.stop(now + 0.08);
    }
  }

  /**
   * Near-Miss Bullet Graze ("墨影擦弹") cue: delicate D-pentatonic silk-glint chime + crisp wind brush.
   */
  playBulletGraze(isDashThrough = false): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastBulletGrazeAt >= 0 &&
      now >= this.lastBulletGrazeAt &&
      now - this.lastBulletGrazeAt < 0.18
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.13, false)) return;
    this.lastBulletGrazeAt = now;

    // Silky D-pentatonic high glint (A6/F#6 -> D6)
    const glint = ctx.createOscillator();
    glint.type = 'sine';
    glint.frequency.setValueAtTime(isDashThrough ? 1760 : 1479.98, now);
    glint.frequency.exponentialRampToValueAtTime(1174.66, now + 0.088);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(isDashThrough ? 0.056 : 0.044, now + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.098);

    glint.connect(g);
    g.connect(this.masterGain);
    glint.start(now);
    glint.stop(now + 0.108);

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2400, now);
      bp.frequency.exponentialRampToValueAtTime(1400, now + 0.052);
      bp.Q.setValueAtTime(2.6, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.036, now + 0.004);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.056);

      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.masterGain);
      noise.start(now);
      noise.stop(now + 0.064);
    }
  }

  /**
   * Night-watchman dawn countdown tick ("五更打更"): crisp hardwood clapper + rising D-pentatonic morning chime.
   */
  playDawnCountdownTick(secondsLeft: number): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastDawnTickAt >= 0 &&
      now >= this.lastDawnTickAt &&
      now - this.lastDawnTickAt < 0.25
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.22, false)) return;
    this.lastDawnTickAt = now;

    const clampedSec = Number.isFinite(secondsLeft)
      ? Math.max(1, Math.min(5, Math.round(secondsLeft)))
      : 5;
    const chimeHz = DAWN_COUNTDOWN_CHIME_HZ[clampedSec - 1] ?? 587.33;
    const urgency = (6 - clampedSec) / 5; // 0.2 at 5s -> 1.0 at 1s

    // 1. Crisp watchman hardwood clapper (打更梆子)
    const wood = ctx.createOscillator();
    wood.type = 'triangle';
    wood.frequency.setValueAtTime(820, now);
    wood.frequency.exponentialRampToValueAtTime(580, now + 0.036);

    const wGain = ctx.createGain();
    wGain.gain.setValueAtTime(0.0001, now);
    wGain.gain.linearRampToValueAtTime(0.05 + urgency * 0.018, now + 0.004);
    wGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.044);

    wood.connect(wGain);
    wGain.connect(this.masterGain);
    wood.start(now);
    wood.stop(now + 0.052);

    // 2. Delicate rising D-pentatonic dawn bell harmonic
    const bell = ctx.createOscillator();
    bell.type = 'sine';
    bell.frequency.setValueAtTime(chimeHz, now + 0.004);

    const bGain = ctx.createGain();
    bGain.gain.setValueAtTime(0.0001, now + 0.004);
    bGain.gain.linearRampToValueAtTime(0.044 + urgency * 0.026, now + 0.014);
    bGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.185);

    bell.connect(bGain);
    bGain.connect(this.masterGain);
    bell.start(now + 0.004);
    bell.stop(now + 0.198);
  }

  /** Crisp crystalline frost-lock snap when one or more enemies become frozen (A6 -> D6 + D7 glint). */
  playFrostFreezeSnap(count = 1): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastFreezeSnapAt >= 0 &&
      now >= this.lastFreezeSnapAt &&
      now - this.lastFreezeSnapAt < 0.2
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.16, false)) return;
    this.lastFreezeSnapAt = now;

    const safeCount = Number.isFinite(count)
      ? Math.max(1, Math.min(6, Math.round(count)))
      : 1;
    const boost = Math.min(1.25, 1 + (safeCount - 1) * 0.06);

    // 1. Crisp crystal lock snap (A6 -> D6)
    const snap = ctx.createOscillator();
    snap.type = 'triangle';
    snap.frequency.setValueAtTime(1760.0, now);
    snap.frequency.exponentialRampToValueAtTime(1174.66, now + 0.085);

    const sGain = ctx.createGain();
    sGain.gain.setValueAtTime(0.0001, now);
    sGain.gain.linearRampToValueAtTime(0.052 * boost, now + 0.004);
    sGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

    snap.connect(sGain);
    sGain.connect(this.masterGain);
    snap.start(now);
    snap.stop(now + 0.105);

    // 2. High frost shimmer overtone (D7)
    const glint = ctx.createOscillator();
    glint.type = 'sine';
    glint.frequency.setValueAtTime(2349.32, now + 0.014);

    const gGain = ctx.createGain();
    gGain.gain.setValueAtTime(0.0001, now + 0.014);
    gGain.gain.linearRampToValueAtTime(0.036 * boost, now + 0.022);
    gGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

    glint.connect(gGain);
    gGain.connect(this.masterGain);
    glint.start(now + 0.014);
    glint.stop(now + 0.152);
  }

  /** Eerie ghost-fire beating whisper when contagious Nether-Ember burn (冥烬) ignites or spreads. */
  playContagiousBurnIgnite(count = 1): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastContagiousBurnAt >= 0 &&
      now >= this.lastContagiousBurnAt &&
      now - this.lastContagiousBurnAt < 0.24
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.19, false)) return;
    this.lastContagiousBurnAt = now;

    const safeCount = Number.isFinite(count)
      ? Math.max(1, Math.min(6, Math.round(count)))
      : 1;
    const boost = Math.min(1.25, 1 + (safeCount - 1) * 0.06);

    const pairs = [
      { start: 587.33, end: 440.0 },
      { start: 593.0, end: 444.5 },
    ];
    for (let i = 0; i < pairs.length; i++) {
      const p = pairs[i];
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(p.start, now);
      osc.frequency.exponentialRampToValueAtTime(p.end, now + 0.16);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.042 * boost, now + 0.014);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.175);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.188);
    }
  }

  /** Tense rising fuse-ignition sizzle when a Lantern Ghost starts its detonation countdown. */
  playLanternGhostFuse(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastLanternFuseAt >= 0 &&
      now >= this.lastLanternFuseAt &&
      now - this.lastLanternFuseAt < 0.26
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.2, false)) return;
    this.lastLanternFuseAt = now;

    const rise = ctx.createOscillator();
    rise.type = 'triangle';
    rise.frequency.setValueAtTime(440.0, now);
    rise.frequency.exponentialRampToValueAtTime(880.0, now + 0.17);

    const rGain = ctx.createGain();
    rGain.gain.setValueAtTime(0.0001, now);
    rGain.gain.linearRampToValueAtTime(0.048, now + 0.012);
    rGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.185);

    rise.connect(rGain);
    rGain.connect(this.masterGain);
    rise.start(now);
    rise.stop(now + 0.195);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(2800, now);
      hp.frequency.exponentialRampToValueAtTime(1600, now + 0.17);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.055, now + 0.015);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

      src.connect(hp);
      hp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now, 0.12, 0.18);
      src.stop(now + 0.192);
    }
  }

  /** Sharp ink-crow swoop cry + wing-rush whoosh when Crow Flock launches a dive charge. */
  playCrowDiveWhoosh(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastCrowDiveAt >= 0 &&
      now >= this.lastCrowDiveAt &&
      now - this.lastCrowDiveAt < 0.22
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.17, false)) return;
    this.lastCrowDiveAt = now;

    const caw = ctx.createOscillator();
    caw.type = 'triangle';
    caw.frequency.setValueAtTime(739.99, now);
    caw.frequency.exponentialRampToValueAtTime(440.0, now + 0.12);

    const cGain = ctx.createGain();
    cGain.gain.setValueAtTime(0.0001, now);
    cGain.gain.linearRampToValueAtTime(0.048, now + 0.008);
    cGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.145);

    caw.connect(cGain);
    cGain.connect(this.masterGain);
    caw.start(now);
    caw.stop(now + 0.158);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(1.5, now);
      bp.frequency.setValueAtTime(1400, now);
      bp.frequency.exponentialRampToValueAtTime(520, now + 0.14);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.062, now + 0.01);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);

      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now, 0.08, 0.15);
      src.stop(now + 0.162);
    }
  }

  /** Heavy low stone-heave groan warning of an imminent Inkstone Golem slam. */
  playInkstoneWindup(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastGolemWindupAt >= 0 &&
      now >= this.lastGolemWindupAt &&
      now - this.lastGolemWindupAt < 0.3
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.24, false)) return;
    this.lastGolemWindupAt = now;

    const heave = ctx.createOscillator();
    heave.type = 'sine';
    heave.frequency.setValueAtTime(110.0, now);
    heave.frequency.exponentialRampToValueAtTime(146.83, now + 0.21);

    const hGain = ctx.createGain();
    hGain.gain.setValueAtTime(0.0001, now);
    hGain.gain.linearRampToValueAtTime(0.09, now + 0.03);
    hGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.225);

    heave.connect(hGain);
    hGain.connect(this.masterGain);
    heave.start(now);
    heave.stop(now + 0.236);
  }

  /** Taut bamboo-silk string draw cue when a Paper Kite aims (higher B5 lift for N4+ elite 3-way fan). */
  playPaperKiteDraw(isEliteFan = false): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastKiteDrawAt >= 0 &&
      now >= this.lastKiteDrawAt &&
      now - this.lastKiteDrawAt < 0.26
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.16, false)) return;
    this.lastKiteDrawAt = now;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(587.33, now);
    osc.frequency.exponentialRampToValueAtTime(isEliteFan ? 987.77 : 880.0, now + 0.125);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(isEliteFan ? 0.056 : 0.044, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.145);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.155);
  }

  /** Crisp dry paper-tear + twin wooden clack when a Talisman Doll splits on death. */
  playTalismanDollSplit(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastTalismanSplitAt >= 0 &&
      now >= this.lastTalismanSplitAt &&
      now - this.lastTalismanSplitAt < 0.2
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.16, false)) return;
    this.lastTalismanSplitAt = now;

    const clacks = [
      { freq: 659.25, offset: 0 },
      { freq: 739.99, offset: 0.036 },
    ];
    for (let i = 0; i < clacks.length; i++) {
      const t0 = now + clacks[i].offset;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(clacks[i].freq, t0);
      osc.frequency.exponentialRampToValueAtTime(clacks[i].freq * 0.72, t0 + 0.048);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.05, t0 + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.056);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.064);
    }

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(1.8, now);
      bp.frequency.setValueAtTime(1900, now);
      bp.frequency.exponentialRampToValueAtTime(950, now + 0.11);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.055, now + 0.006);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);

      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now, 0.06, 0.12);
      src.stop(now + 0.13);
    }
  }

  /** Hollow oiled-paper & bamboo-rib thump when a Shadow Umbrella blocks a frontal hit. */
  playUmbrellaShieldBlock(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastUmbrellaBlockAt >= 0 &&
      now >= this.lastUmbrellaBlockAt &&
      now - this.lastUmbrellaBlockAt < 0.14
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.14, false)) return;
    this.lastUmbrellaBlockAt = now;

    const thump = ctx.createOscillator();
    thump.type = 'triangle';
    thump.frequency.setValueAtTime(293.66, now);
    thump.frequency.exponentialRampToValueAtTime(185.0, now + 0.095);

    const tGain = ctx.createGain();
    tGain.gain.setValueAtTime(0.0001, now);
    tGain.gain.linearRampToValueAtTime(0.082, now + 0.005);
    tGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.115);

    thump.connect(tGain);
    tGain.connect(this.masterGain);
    thump.start(now);
    thump.stop(now + 0.128);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(1.6, now);
      bp.frequency.setValueAtTime(1250, now);
      bp.frequency.exponentialRampToValueAtTime(520, now + 0.08);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.065, now + 0.005);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now, 0.04, 0.09);
      src.stop(now + 0.102);
    }
  }

  /** Crisp hardwood mallet-lift warning double-tap right before a Night Watchman strikes its haste gong. */
  playWatchmanWindup(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastWatchmanWindupAt >= 0 &&
      now >= this.lastWatchmanWindupAt &&
      now - this.lastWatchmanWindupAt < 0.26
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.14, false)) return;
    this.lastWatchmanWindupAt = now;

    const taps = [
      { freq: 880.0, offset: 0 },
      { freq: 739.99, offset: 0.048 },
    ];
    for (let i = 0; i < taps.length; i++) {
      const t0 = now + taps[i].offset;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(taps[i].freq, t0);
      osc.frequency.exponentialRampToValueAtTime(taps[i].freq * 0.78, t0 + 0.042);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.048, t0 + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.052);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.062);
    }
  }

  /** Feather-light rice-paper slide & bamboo flick when a live combat card enters the hand. */
  playCardDraw(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastCardDrawAt >= 0 &&
      now >= this.lastCardDrawAt &&
      now - this.lastCardDrawAt < 0.18
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.08, false)) return;
    this.lastCardDrawAt = now;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880.0, now);
    osc.frequency.exponentialRampToValueAtTime(1174.66, now + 0.045);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.018, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.052);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.06);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(2.4, now);
      bp.frequency.setValueAtTime(2200, now);
      bp.frequency.exponentialRampToValueAtTime(3100, now + 0.04);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.026, now + 0.006);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.048);

      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now, 0.02, 0.048);
      src.stop(now + 0.056);
    }
  }

  /**
   * Distinct audio cue when a hand-overflow card burns out:
   * muted charred-parchment descending singe for normal burn-out, or ascending D-pentatonic ink-seal chime when ink_seal procs.
   */
  playCardBurnout(isInkSeal = false): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastCardBurnoutAt >= 0 &&
      now >= this.lastCardBurnoutAt &&
      now - this.lastCardBurnoutAt < 0.22
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.19, false)) return;
    this.lastCardBurnoutAt = now;

    if (isInkSeal) {
      const seal = ctx.createOscillator();
      seal.type = 'triangle';
      seal.frequency.setValueAtTime(293.66, now);
      seal.frequency.exponentialRampToValueAtTime(587.33, now + 0.14);

      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.0001, now);
      sGain.gain.linearRampToValueAtTime(0.068, now + 0.008);
      sGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.165);

      seal.connect(sGain);
      sGain.connect(this.masterGain);
      seal.start(now);
      seal.stop(now + 0.175);

      const glint = ctx.createOscillator();
      glint.type = 'sine';
      glint.frequency.setValueAtTime(880.0, now);
      glint.frequency.exponentialRampToValueAtTime(1174.66, now + 0.11);

      const gGain = ctx.createGain();
      gGain.gain.setValueAtTime(0.0001, now);
      gGain.gain.linearRampToValueAtTime(0.042, now + 0.01);
      gGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);

      glint.connect(gGain);
      gGain.connect(this.masterGain);
      glint.start(now);
      glint.stop(now + 0.14);
    } else {
      const singe = ctx.createOscillator();
      singe.type = 'triangle';
      singe.frequency.setValueAtTime(440.0, now);
      singe.frequency.exponentialRampToValueAtTime(220.0, now + 0.14);

      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.0001, now);
      sGain.gain.linearRampToValueAtTime(0.064, now + 0.008);
      sGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);

      singe.connect(sGain);
      sGain.connect(this.masterGain);
      singe.start(now);
      singe.stop(now + 0.17);
    }

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(2600, now);
      hp.frequency.exponentialRampToValueAtTime(1100, now + 0.11);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.046, now + 0.007);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.115);

      src.connect(hp);
      hp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now, 0.06, 0.11);
      src.stop(now + 0.125);
    }
  }

  /** Warm D-pentatonic rising 2-note chime when the Night 1 hand dock reveals. */
  playHandRevealChime(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastHandRevealChimeAt >= 0 &&
      now >= this.lastHandRevealChimeAt &&
      now - this.lastHandRevealChimeAt < 0.45
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.24, false)) return;
    this.lastHandRevealChimeAt = now;

    const notes = [
      { freq: 587.33, offset: 0, peak: 0.055, decay: 0.145, stop: 0.155 },
      { freq: 880.0, offset: 0.065, peak: 0.048, decay: 0.145, stop: 0.155 },
    ];
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      const t0 = now + n.offset;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, t0);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(n.peak, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + n.decay);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + n.stop);
    }
  }

  /** Warm resonant lantern brass bell when a Night 1 Guiding Lantern activates. */
  playGuidingLanternSpawn(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastLanternSpawnAt >= 0 &&
      now >= this.lastLanternSpawnAt &&
      now - this.lastLanternSpawnAt < 0.45
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.28, true)) return;
    this.lastLanternSpawnAt = now;

    const bell = ctx.createOscillator();
    bell.type = 'triangle';
    bell.frequency.setValueAtTime(739.99, now);

    const bGain = ctx.createGain();
    bGain.gain.setValueAtTime(0.0001, now);
    bGain.gain.linearRampToValueAtTime(0.058, now + 0.01);
    bGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);

    bell.connect(bGain);
    bGain.connect(this.masterGain);
    bell.start(now);
    bell.stop(now + 0.26);

    const shimmerStart = now + 0.03;
    const shimmer = ctx.createOscillator();
    shimmer.type = 'sine';
    shimmer.frequency.setValueAtTime(1174.66, shimmerStart);

    const sGain = ctx.createGain();
    sGain.gain.setValueAtTime(0.0001, shimmerStart);
    sGain.gain.linearRampToValueAtTime(0.032, shimmerStart + 0.012);
    sGain.gain.exponentialRampToValueAtTime(0.0001, shimmerStart + 0.22);

    shimmer.connect(sGain);
    sGain.connect(this.masterGain);
    shimmer.start(shimmerStart);
    shimmer.stop(shimmerStart + 0.23);
  }

  /** Subtle tactile crystal-gold ping when entering a Night 1 Guiding Lantern cast-ignition radius. */
  playLanternCastRangeCue(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastLanternRangeAt >= 0 &&
      now >= this.lastLanternRangeAt &&
      now - this.lastLanternRangeAt < 0.45
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.14, true)) return;
    this.lastLanternRangeAt = now;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880.0, now);
    osc.frequency.exponentialRampToValueAtTime(1174.66, now + 0.09);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.04, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  /**
   * Bamboo Grove (墨竹寒庭) frost-glaze speed-lane step: crisp icy bluestone-glide shimmer.
   */
  playFrostGlideStep(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastFrostGlideAt >= 0 &&
      now >= this.lastFrostGlideAt &&
      now - this.lastFrostGlideAt < 0.28
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.1, false)) return;
    this.lastFrostGlideAt = now;

    const glide = ctx.createOscillator();
    glide.type = 'sine';
    glide.frequency.setValueAtTime(1174.66, now);
    glide.frequency.exponentialRampToValueAtTime(1479.98, now + 0.06);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.022, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.072);

    glide.connect(g);
    g.connect(this.masterGain);
    glide.start(now);
    glide.stop(now + 0.08);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(3200, now);
      hp.frequency.exponentialRampToValueAtTime(4400, now + 0.055);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.024, now + 0.008);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.062);

      src.connect(hp);
      hp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now, 0.03, 0.06);
      src.stop(now + 0.07);
    }
  }

  /**
   * Bamboo Grove (墨竹寒庭) bamboo-clump deflection knock when blocking an enemy projectile.
   */
  playBambooBlock(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastBambooBlockAt >= 0 &&
      now >= this.lastBambooBlockAt &&
      now - this.lastBambooBlockAt < 0.11
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.12, false)) return;
    this.lastBambooBlockAt = now;

    const knock = ctx.createOscillator();
    knock.type = 'triangle';
    knock.frequency.setValueAtTime(587.33, now);
    knock.frequency.exponentialRampToValueAtTime(440.0, now + 0.065);

    const kGain = ctx.createGain();
    kGain.gain.setValueAtTime(0.0001, now);
    kGain.gain.linearRampToValueAtTime(0.072, now + 0.005);
    kGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.082);

    knock.connect(kGain);
    kGain.connect(this.masterGain);
    knock.start(now);
    knock.stop(now + 0.09);

    const overtone = ctx.createOscillator();
    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(1174.66, now);
    overtone.frequency.exponentialRampToValueAtTime(880.0, now + 0.05);

    const oGain = ctx.createGain();
    oGain.gain.setValueAtTime(0.0001, now);
    oGain.gain.linearRampToValueAtTime(0.036, now + 0.004);
    oGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.066);

    overtone.connect(oGain);
    oGain.connect(this.masterGain);
    overtone.start(now);
    overtone.stop(now + 0.075);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(2.0, now);
      bp.frequency.setValueAtTime(2400, now);
      bp.frequency.exponentialRampToValueAtTime(1600, now + 0.052);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.034, now + 0.005);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);

      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now, 0.05, 0.055);
      src.stop(now + 0.068);
    }
  }

  /** Cool pine-jade crystal bell when a Night 5/9/12/16/18 Ink Wellspring activates. */
  playWellspringSpawn(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastWellspringSpawnAt >= 0 &&
      now >= this.lastWellspringSpawnAt &&
      now - this.lastWellspringSpawnAt < 0.45
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.28, true)) return;
    this.lastWellspringSpawnAt = now;

    const bell = ctx.createOscillator();
    bell.type = 'sine';
    bell.frequency.setValueAtTime(659.25, now);

    const bGain = ctx.createGain();
    bGain.gain.setValueAtTime(0.0001, now);
    bGain.gain.linearRampToValueAtTime(0.052, now + 0.01);
    bGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.23);

    bell.connect(bGain);
    bGain.connect(this.masterGain);
    bell.start(now);
    bell.stop(now + 0.24);

    const shimmerStart = now + 0.035;
    const shimmer = ctx.createOscillator();
    shimmer.type = 'triangle';
    shimmer.frequency.setValueAtTime(987.77, shimmerStart);

    const sGain = ctx.createGain();
    sGain.gain.setValueAtTime(0.0001, shimmerStart);
    sGain.gain.linearRampToValueAtTime(0.032, shimmerStart + 0.012);
    sGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);

    shimmer.connect(sGain);
    sGain.connect(this.masterGain);
    shimmer.start(shimmerStart);
    shimmer.stop(now + 0.26);
  }

  /** Resonant dual-tone ritual bell when Night 8/10/11/13 Dual Talisman Lanterns activate. */
  playDualLanternSpawn(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastDualLanternSpawnAt >= 0 &&
      now >= this.lastDualLanternSpawnAt &&
      now - this.lastDualLanternSpawnAt < 0.45
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.3, true)) return;
    this.lastDualLanternSpawnAt = now;

    const bell = ctx.createOscillator();
    bell.type = 'triangle';
    bell.frequency.setValueAtTime(587.33, now);

    const bGain = ctx.createGain();
    bGain.gain.setValueAtTime(0.0001, now);
    bGain.gain.linearRampToValueAtTime(0.056, now + 0.01);
    bGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

    bell.connect(bGain);
    bGain.connect(this.masterGain);
    bell.start(now);
    bell.stop(now + 0.25);

    const harmonicStart = now + 0.05;
    const harmonic = ctx.createOscillator();
    harmonic.type = 'sine';
    harmonic.frequency.setValueAtTime(880.0, harmonicStart);

    const hGain = ctx.createGain();
    hGain.gain.setValueAtTime(0.0001, harmonicStart);
    hGain.gain.linearRampToValueAtTime(0.044, harmonicStart + 0.012);
    hGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.27);

    harmonic.connect(hGain);
    hGain.connect(this.masterGain);
    harmonic.start(harmonicStart);
    harmonic.stop(now + 0.28);
  }

  /**
   * Subtle bronze-mirror tension tick when a Reflecting elite reaches 2/3 projectile charge.
   */
  playReflectChargeWarn(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastReflectChargeWarnAt >= 0 &&
      now >= this.lastReflectChargeWarnAt &&
      now - this.lastReflectChargeWarnAt < 0.24
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.11, false)) return;
    this.lastReflectChargeWarnAt = now;

    const tick = ctx.createOscillator();
    tick.type = 'triangle';
    tick.frequency.setValueAtTime(1046.5, now);
    tick.frequency.exponentialRampToValueAtTime(1174.66, now + 0.075);

    const tGain = ctx.createGain();
    tGain.gain.setValueAtTime(0.0001, now);
    tGain.gain.linearRampToValueAtTime(0.045, now + 0.005);
    tGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

    tick.connect(tGain);
    tGain.connect(this.masterGain);
    tick.start(now);
    tick.stop(now + 0.1);

    const harmonic = ctx.createOscillator();
    harmonic.type = 'sine';
    harmonic.frequency.setValueAtTime(1567.98, now);

    const hGain = ctx.createGain();
    hGain.gain.setValueAtTime(0.0001, now);
    hGain.gain.linearRampToValueAtTime(0.025, now + 0.005);
    hGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);

    harmonic.connect(hGain);
    hGain.connect(this.masterGain);
    harmonic.start(now);
    harmonic.stop(now + 0.08);
  }

  /**
   * Crisp bronze-mirror ricochet ping + dart whip when a Reflecting elite fires a counter-shot.
   */
  playReflectCounterShot(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastReflectCounterShotAt >= 0 &&
      now >= this.lastReflectCounterShotAt &&
      now - this.lastReflectCounterShotAt < 0.18
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.18, false)) return;
    this.lastReflectCounterShotAt = now;

    const ping = ctx.createOscillator();
    ping.type = 'triangle';
    ping.frequency.setValueAtTime(1318.5, now);
    ping.frequency.exponentialRampToValueAtTime(880.0, now + 0.14);

    const pGain = ctx.createGain();
    pGain.gain.setValueAtTime(0.0001, now);
    pGain.gain.linearRampToValueAtTime(0.085, now + 0.005);
    pGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);

    ping.connect(pGain);
    pGain.connect(this.masterGain);
    ping.start(now);
    ping.stop(now + 0.17);

    const overtone = ctx.createOscillator();
    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(1975.5, now);
    overtone.frequency.exponentialRampToValueAtTime(1480.0, now + 0.095);

    const oGain = ctx.createGain();
    oGain.gain.setValueAtTime(0.0001, now);
    oGain.gain.linearRampToValueAtTime(0.045, now + 0.004);
    oGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

    overtone.connect(oGain);
    oGain.connect(this.masterGain);
    overtone.start(now);
    overtone.stop(now + 0.12);
  }

  /**
   * Solemn low bronze-bell lantern-extinguish decay when the Lantern Bearer falls.
   */
  playPlayerDefeat(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastPlayerDefeatAt >= 0 &&
      now >= this.lastPlayerDefeatAt &&
      now - this.lastPlayerDefeatAt < 0.6
    ) {
      return;
    }
    // Bypass voice-pool hard drop for critical player-defeat bell (matches playPlayerHurt / Boss defeat bells)
    if (!this.reserveVoice(now, 0.56, true, true)) return;
    this.lastPlayerDefeatAt = now;

    const bell = ctx.createOscillator();
    bell.type = 'sine';
    bell.frequency.setValueAtTime(220.0, now);
    bell.frequency.exponentialRampToValueAtTime(146.83, now + 0.46);

    const bGain = ctx.createGain();
    bGain.gain.setValueAtTime(0.0001, now);
    bGain.gain.linearRampToValueAtTime(0.11, now + 0.015);
    bGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.52);

    bell.connect(bGain);
    bGain.connect(this.masterGain);
    bell.start(now);
    bell.stop(now + 0.54);

    const fifth = ctx.createOscillator();
    fifth.type = 'triangle';
    fifth.frequency.setValueAtTime(293.66, now);
    fifth.frequency.exponentialRampToValueAtTime(220.0, now + 0.34);

    const fGain = ctx.createGain();
    fGain.gain.setValueAtTime(0.0001, now);
    fGain.gain.linearRampToValueAtTime(0.055, now + 0.014);
    fGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);

    fifth.connect(fGain);
    fGain.connect(this.masterGain);
    fifth.start(now);
    fifth.stop(now + 0.4);
  }

  /**
   * Night Market purchase cue: crisp wooden counter tap + brass-coin clink or warm fifth shimmer.
   */
  playShopBuy(
    kind: 'weapon' | 'item' | 'wick' | 'pack' | 'manual' | 'card' = 'item',
  ): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastShopBuyAt >= 0 &&
      now >= this.lastShopBuyAt &&
      now - this.lastShopBuyAt < 0.07
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.17, true)) return;
    this.lastShopBuyAt = now;

    // 1. Wooden counter tap (D5 -> F#5)
    const tap = ctx.createOscillator();
    tap.type = 'triangle';
    tap.frequency.setValueAtTime(587.33, now);
    tap.frequency.exponentialRampToValueAtTime(739.99, now + 0.08);

    const tGain = ctx.createGain();
    tGain.gain.setValueAtTime(0.0001, now);
    tGain.gain.linearRampToValueAtTime(0.065, now + 0.006);
    tGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);

    tap.connect(tGain);
    tGain.connect(this.masterGain);
    tap.start(now);
    tap.stop(now + 0.11);

    // 2. Brass-coin clink (weapon/item/card) or warm fifth shimmer (wick/manual/pack)
    const coinStart = now + 0.01;
    const isWarmShimmer = kind === 'wick' || kind === 'manual' || kind === 'pack';
    const coin = ctx.createOscillator();
    coin.type = 'sine';
    if (isWarmShimmer) {
      coin.frequency.setValueAtTime(880.0, coinStart);
      coin.frequency.exponentialRampToValueAtTime(1318.5, coinStart + 0.11);
    } else {
      coin.frequency.setValueAtTime(1174.66, coinStart);
    }

    const cGain = ctx.createGain();
    cGain.gain.setValueAtTime(0.0001, coinStart);
    cGain.gain.linearRampToValueAtTime(0.045, coinStart + 0.008);
    cGain.gain.exponentialRampToValueAtTime(0.0001, coinStart + 0.14);

    coin.connect(cGain);
    cGain.connect(this.masterGain);
    coin.start(coinStart);
    coin.stop(coinStart + 0.15);
  }

  /**
   * Resonant bronze-forge anvil chime + rising pentatonic overtone scaled for T2 / T3 / T4 weapon synthesis.
   */
  playWeaponSynthesize(tier: WeaponTier): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastWeaponSynthAt >= 0 &&
      now >= this.lastWeaponSynthAt &&
      now - this.lastWeaponSynthAt < 0.12
    ) {
      return;
    }
    const t: 2 | 3 | 4 = tier === 4 ? 4 : tier === 3 ? 3 : 2;
    const voiceDur = t === 4 ? 0.36 : 0.34;
    if (!this.reserveVoice(now, voiceDur, true)) return;
    this.lastWeaponSynthAt = now;

    const baseHz = t === 4 ? 739.99 : t === 3 ? 659.25 : 587.33;
    const shimmerHz = t === 4 ? 1760.0 : t === 3 ? 1479.98 : 1174.66;

    // 1. Fundamental bronze-forge anvil sweep rising a perfect fifth
    const anvil = ctx.createOscillator();
    anvil.type = 'triangle';
    anvil.frequency.setValueAtTime(baseHz, now);
    anvil.frequency.exponentialRampToValueAtTime(baseHz * 1.5, now + 0.16);

    const aGain = ctx.createGain();
    aGain.gain.setValueAtTime(0.0001, now);
    aGain.gain.linearRampToValueAtTime(0.09, now + 0.008);
    aGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

    anvil.connect(aGain);
    aGain.connect(this.masterGain);
    anvil.start(now);
    anvil.stop(now + 0.25);

    // 2. Shimmering upper pentatonic harmonic
    const shimmerStart = now + 0.02;
    const shimmer = ctx.createOscillator();
    shimmer.type = 'sine';
    shimmer.frequency.setValueAtTime(shimmerHz, shimmerStart);

    const sGain = ctx.createGain();
    sGain.gain.setValueAtTime(0.0001, shimmerStart);
    sGain.gain.linearRampToValueAtTime(0.055, shimmerStart + 0.012);
    sGain.gain.exponentialRampToValueAtTime(0.0001, shimmerStart + 0.3);

    shimmer.connect(sGain);
    sGain.connect(this.masterGain);
    shimmer.start(shimmerStart);
    shimmer.stop(shimmerStart + 0.31);

    // 3. T4 crystalline upper-octave sparkle
    if (t === 4) {
      const sparkleStart = now + 0.055;
      const sparkle = ctx.createOscillator();
      sparkle.type = 'sine';
      sparkle.frequency.setValueAtTime(2349.32, sparkleStart);

      const spGain = ctx.createGain();
      spGain.gain.setValueAtTime(0.0001, sparkleStart);
      spGain.gain.linearRampToValueAtTime(0.03, sparkleStart + 0.012);
      spGain.gain.exponentialRampToValueAtTime(0.0001, sparkleStart + 0.28);

      sparkle.connect(spGain);
      spGain.connect(this.masterGain);
      sparkle.start(sparkleStart);
      sparkle.stop(sparkleStart + 0.29);
    }
  }

  /**
   * Brisk bamboo-slip / parchment shuffle double-tick on Night Market reroll.
   */
  playShopReroll(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastShopRerollAt >= 0 &&
      now >= this.lastShopRerollAt &&
      now - this.lastShopRerollAt < 0.12
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.14, true)) return;
    this.lastShopRerollAt = now;

    // Tick 1 (A4 -> D5)
    const tick1 = ctx.createOscillator();
    tick1.type = 'triangle';
    tick1.frequency.setValueAtTime(440.0, now);
    tick1.frequency.exponentialRampToValueAtTime(587.33, now + 0.06);

    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0001, now);
    g1.gain.linearRampToValueAtTime(0.055, now + 0.006);
    g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);

    tick1.connect(g1);
    g1.connect(this.masterGain);
    tick1.start(now);
    tick1.stop(now + 0.085);

    // Tick 2 staggered 45ms later (C5 -> E5)
    const t2 = now + 0.045;
    const tick2 = ctx.createOscillator();
    tick2.type = 'triangle';
    tick2.frequency.setValueAtTime(523.25, t2);
    tick2.frequency.exponentialRampToValueAtTime(659.25, t2 + 0.06);

    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, t2);
    g2.gain.linearRampToValueAtTime(0.055, t2 + 0.006);
    g2.gain.exponentialRampToValueAtTime(0.0001, t2 + 0.075);

    tick2.connect(g2);
    g2.connect(this.masterGain);
    tick2.start(t2);
    tick2.stop(t2 + 0.085);
  }

  /**
   * Tactile Night Market deck-crafting & scroll-study micro-tones tailored by craft action kind.
   */
  playShopCraft(
    kind:
      | 'incinerate'
      | 'seal'
      | 'dye'
      | 'tune'
      | 'duplicate'
      | 'pack_pick'
      | 'manual_learn',
  ): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastShopCraftAt >= 0 &&
      now >= this.lastShopCraftAt &&
      now - this.lastShopCraftAt < 0.09
    ) {
      return;
    }
    const voiceDur =
      kind === 'manual_learn'
        ? 0.27
        : kind === 'duplicate'
          ? 0.24
          : kind === 'incinerate' || kind === 'seal'
            ? 0.18
            : kind === 'tune'
              ? 0.12
              : 0.16;
    if (!this.reserveVoice(now, voiceDur, true)) return;
    this.lastShopCraftAt = now;

    switch (kind) {
      case 'incinerate': {
        // Warm falling ash ember sweep (392Hz -> 196Hz)
        const ember = ctx.createOscillator();
        ember.type = 'triangle';
        ember.frequency.setValueAtTime(392.0, now);
        ember.frequency.exponentialRampToValueAtTime(196.0, now + 0.14);

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.072, now + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);

        ember.connect(g);
        g.connect(this.masterGain);
        ember.start(now);
        ember.stop(now + 0.17);
        break;
      }
      case 'seal': {
        // Crisp wax-stamp thud + seal ring
        const thud = ctx.createOscillator();
        thud.type = 'triangle';
        thud.frequency.setValueAtTime(293.66, now);
        thud.frequency.exponentialRampToValueAtTime(220.0, now + 0.075);

        const tGain = ctx.createGain();
        tGain.gain.setValueAtTime(0.0001, now);
        tGain.gain.linearRampToValueAtTime(0.075, now + 0.006);
        tGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);

        thud.connect(tGain);
        tGain.connect(this.masterGain);
        thud.start(now);
        thud.stop(now + 0.11);

        const ringStart = now + 0.012;
        const ring = ctx.createOscillator();
        ring.type = 'sine';
        ring.frequency.setValueAtTime(880.0, ringStart);

        const rGain = ctx.createGain();
        rGain.gain.setValueAtTime(0.0001, ringStart);
        rGain.gain.linearRampToValueAtTime(0.042, ringStart + 0.008);
        rGain.gain.exponentialRampToValueAtTime(0.0001, ringStart + 0.15);

        ring.connect(rGain);
        rGain.connect(this.masterGain);
        ring.start(ringStart);
        ring.stop(ringStart + 0.16);
        break;
      }
      case 'dye': {
        // Smooth wet brush dip (B4 -> E5)
        const dip = ctx.createOscillator();
        dip.type = 'sine';
        dip.frequency.setValueAtTime(493.88, now);
        dip.frequency.exponentialRampToValueAtTime(659.25, now + 0.11);

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.068, now + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

        dip.connect(g);
        g.connect(this.masterGain);
        dip.start(now);
        dip.stop(now + 0.15);
        break;
      }
      case 'tune': {
        // Crisp abacus-bead tick (F#5 -> A5)
        const bead = ctx.createOscillator();
        bead.type = 'triangle';
        bead.frequency.setValueAtTime(739.99, now);
        bead.frequency.exponentialRampToValueAtTime(880.0, now + 0.075);

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.065, now + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);

        bead.connect(g);
        g.connect(this.masterGain);
        bead.start(now);
        bead.stop(now + 0.11);
        break;
      }
      case 'duplicate': {
        // Twin-stamp echo (D5 -> A5)
        const stamp1 = ctx.createOscillator();
        stamp1.type = 'triangle';
        stamp1.frequency.setValueAtTime(587.33, now);

        const g1 = ctx.createGain();
        g1.gain.setValueAtTime(0.0001, now);
        g1.gain.linearRampToValueAtTime(0.065, now + 0.006);
        g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);

        stamp1.connect(g1);
        g1.connect(this.masterGain);
        stamp1.start(now);
        stamp1.stop(now + 0.14);

        const echoStart = now + 0.055;
        const stamp2 = ctx.createOscillator();
        stamp2.type = 'sine';
        stamp2.frequency.setValueAtTime(880.0, echoStart);

        const g2 = ctx.createGain();
        g2.gain.setValueAtTime(0.0001, echoStart);
        g2.gain.linearRampToValueAtTime(0.055, echoStart + 0.008);
        g2.gain.exponentialRampToValueAtTime(0.0001, echoStart + 0.16);

        stamp2.connect(g2);
        g2.connect(this.masterGain);
        stamp2.start(echoStart);
        stamp2.stop(echoStart + 0.17);
        break;
      }
      case 'pack_pick': {
        // Silk card draw chime (E5 -> B5)
        const pick = ctx.createOscillator();
        pick.type = 'sine';
        pick.frequency.setValueAtTime(659.25, now);
        pick.frequency.exponentialRampToValueAtTime(987.77, now + 0.11);

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.065, now + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

        pick.connect(g);
        g.connect(this.masterGain);
        pick.start(now);
        pick.stop(now + 0.15);
        break;
      }
      case 'manual_learn':
      default: {
        // Warm scroll bell (D5 + D6 octave resonance)
        const bell = ctx.createOscillator();
        bell.type = 'sine';
        bell.frequency.setValueAtTime(587.33, now);

        const bGain = ctx.createGain();
        bGain.gain.setValueAtTime(0.0001, now);
        bGain.gain.linearRampToValueAtTime(0.072, now + 0.01);
        bGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

        bell.connect(bGain);
        bGain.connect(this.masterGain);
        bell.start(now);
        bell.stop(now + 0.25);

        const octStart = now + 0.018;
        const oct = ctx.createOscillator();
        oct.type = 'sine';
        oct.frequency.setValueAtTime(1174.66, octStart);

        const oGain = ctx.createGain();
        oGain.gain.setValueAtTime(0.0001, octStart);
        oGain.gain.linearRampToValueAtTime(0.042, octStart + 0.01);
        oGain.gain.exponentialRampToValueAtTime(0.0001, octStart + 0.23);

        oct.connect(oGain);
        oGain.connect(this.masterGain);
        oct.start(octStart);
        oct.stop(octStart + 0.24);
        break;
      }
    }
  }

  /**
   * Crisp coin-refund double clink when selling a weapon or wick in the Night Market.
   */
  playShopSell(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastShopSellAt >= 0 &&
      now >= this.lastShopSellAt &&
      now - this.lastShopSellAt < 0.07
    ) {
      return;
    }
    if (!this.reserveVoice(now, 0.16, true)) return;
    this.lastShopSellAt = now;

    // Clink 1 (B5)
    const c1 = ctx.createOscillator();
    c1.type = 'sine';
    c1.frequency.setValueAtTime(987.77, now);

    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0001, now);
    g1.gain.linearRampToValueAtTime(0.05, now + 0.006);
    g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);

    c1.connect(g1);
    g1.connect(this.masterGain);
    c1.start(now);
    c1.stop(now + 0.11);

    // Clink 2 staggered 40ms later (D6)
    const t2 = now + 0.04;
    const c2 = ctx.createOscillator();
    c2.type = 'sine';
    c2.frequency.setValueAtTime(1174.66, t2);

    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, t2);
    g2.gain.linearRampToValueAtTime(0.05, t2 + 0.006);
    g2.gain.exponentialRampToValueAtTime(0.0001, t2 + 0.1);

    c2.connect(g2);
    g2.connect(this.masterGain);
    c2.start(t2);
    c2.stop(t2 + 0.11);
  }

  /**
   * Restrained tactile micro-click for Night Market UI controls (lock latch, wick reorder clack, parchment skip).
   */
  playShopUiClick(kind: 'lock' | 'reorder' | 'skip'): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastShopUiClickAt >= 0 &&
      now >= this.lastShopUiClickAt &&
      now - this.lastShopUiClickAt < 0.05
    ) {
      return;
    }
    const decaySec = kind === 'lock' ? 0.06 : kind === 'reorder' ? 0.07 : 0.08;
    if (!this.reserveVoice(now, decaySec + 0.02, true)) return;
    this.lastShopUiClickAt = now;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();

    if (kind === 'lock') {
      // Crisp brass latch (A5 -> C6)
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(880.0, now);
      osc.frequency.exponentialRampToValueAtTime(1046.5, now + 0.048);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.052, now + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
    } else if (kind === 'reorder') {
      // Wooden wick-tile clack (A4 -> D5)
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(440.0, now);
      osc.frequency.exponentialRampToValueAtTime(587.33, now + 0.055);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.052, now + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
    } else {
      // Soft parchment fold (G4 -> E4)
      osc.type = 'sine';
      osc.frequency.setValueAtTime(392.0, now);
      osc.frequency.exponentialRampToValueAtTime(329.63, now + 0.065);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.048, now + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
    }

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + decaySec + 0.01);
  }

  /**
   * Ultra-short crisp Xuan-paper card snap rising gently across D-pentatonic steps (1..5),
   * with a delicate fifth shimmer when locking in a made hand or elemental fusion.
   */
  playCardSelect(selectedCount: number, madeHandOrFusion = false, isDeselect = false): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastCardSelectAt >= 0 &&
      now >= this.lastCardSelectAt &&
      now - this.lastCardSelectAt < 0.035
    ) {
      return;
    }
    const safeCount = Number.isFinite(selectedCount) ? Math.floor(selectedCount) : 0;
    const deselect = isDeselect || safeCount <= 0;
    const hasShimmer = !deselect && madeHandOrFusion && safeCount >= 2;
    if (!this.reserveVoice(now, hasShimmer ? 0.12 : 0.08, true)) return;
    this.lastCardSelectAt = now;

    const freq =
      safeCount <= 0
        ? 493.88
        : CARD_SELECT_STEPS_HZ[Math.max(0, Math.min(4, safeCount - 1))];
    const peak = deselect ? 0.038 : 0.05;

    const snap = ctx.createOscillator();
    snap.type = deselect ? 'sine' : 'triangle';
    snap.frequency.setValueAtTime(freq, now);
    snap.frequency.exponentialRampToValueAtTime(
      deselect ? freq * 0.92 : freq * 1.06,
      now + 0.05,
    );

    const sGain = ctx.createGain();
    sGain.gain.setValueAtTime(0.0001, now);
    sGain.gain.linearRampToValueAtTime(peak, now + 0.004);
    sGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

    snap.connect(sGain);
    sGain.connect(this.masterGain);
    snap.start(now);
    snap.stop(now + 0.075);

    if (hasShimmer) {
      const shimmerStart = now + 0.008;
      const shimmer = ctx.createOscillator();
      shimmer.type = 'sine';
      shimmer.frequency.setValueAtTime(freq * 1.5, shimmerStart);

      const shGain = ctx.createGain();
      shGain.gain.setValueAtTime(0.0001, shimmerStart);
      shGain.gain.linearRampToValueAtTime(0.028, shimmerStart + 0.008);
      shGain.gain.exponentialRampToValueAtTime(0.0001, shimmerStart + 0.095);

      shimmer.connect(shGain);
      shGain.connect(this.masterGain);
      shimmer.start(shimmerStart);
      shimmer.stop(shimmerStart + 0.105);
    }
  }

  /**
   * Ceremonial watchman woodblock + warm lantern-ignition chime when entering a new combat night
   * (deepens into solemn temple resonance on Boss nights).
   */
  playNightStart(night: number, isBossNight = false): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    if (
      this.lastNightStartAt >= 0 &&
      now >= this.lastNightStartAt &&
      now - this.lastNightStartAt < 0.35
    ) {
      return;
    }
    const voiceDur = isBossNight ? 0.48 : 0.38;
    if (!this.reserveVoice(now, voiceDur, true)) return;
    this.lastNightStartAt = now;

    const safeNight = Number.isFinite(night)
      ? Math.max(1, Math.min(20, Math.floor(night)))
      : 1;
    const bellStart = now + (safeNight >= 14 ? 0.024 : 0.02);

    // 1. Watchman woodblock attack (G4 -> D4)
    const block = ctx.createOscillator();
    block.type = 'triangle';
    block.frequency.setValueAtTime(392.0, now);
    block.frequency.exponentialRampToValueAtTime(293.66, now + 0.075);

    const wGain = ctx.createGain();
    wGain.gain.setValueAtTime(0.0001, now);
    wGain.gain.linearRampToValueAtTime(0.07, now + 0.006);
    wGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

    block.connect(wGain);
    wGain.connect(this.masterGain);
    block.start(now);
    block.stop(now + 0.1);

    // 2. Lantern-ignition bell (or deeper temple resonance chord on Boss nights)
    if (isBossNight) {
      const root = ctx.createOscillator();
      root.type = 'sine';
      root.frequency.setValueAtTime(293.66, bellStart);

      const rGain = ctx.createGain();
      rGain.gain.setValueAtTime(0.0001, bellStart);
      rGain.gain.linearRampToValueAtTime(0.085, bellStart + 0.014);
      rGain.gain.exponentialRampToValueAtTime(0.0001, bellStart + 0.42);

      root.connect(rGain);
      rGain.connect(this.masterGain);
      root.start(bellStart);
      root.stop(bellStart + 0.435);

      const fifthStart = bellStart + 0.012;
      const fifth = ctx.createOscillator();
      fifth.type = 'sine';
      fifth.frequency.setValueAtTime(440.0, fifthStart);

      const fGain = ctx.createGain();
      fGain.gain.setValueAtTime(0.0001, fifthStart);
      fGain.gain.linearRampToValueAtTime(0.045, fifthStart + 0.014);
      fGain.gain.exponentialRampToValueAtTime(0.0001, fifthStart + 0.4);

      fifth.connect(fGain);
      fGain.connect(this.masterGain);
      fifth.start(fifthStart);
      fifth.stop(fifthStart + 0.415);

      const upperStart = bellStart + 0.024;
      const upper = ctx.createOscillator();
      upper.type = 'sine';
      upper.frequency.setValueAtTime(880.0, upperStart);

      const uGain = ctx.createGain();
      uGain.gain.setValueAtTime(0.0001, upperStart);
      uGain.gain.linearRampToValueAtTime(0.03, upperStart + 0.012);
      uGain.gain.exponentialRampToValueAtTime(0.0001, upperStart + 0.36);

      upper.connect(uGain);
      uGain.connect(this.masterGain);
      upper.start(upperStart);
      upper.stop(upperStart + 0.375);
    } else {
      const bell = ctx.createOscillator();
      bell.type = 'sine';
      bell.frequency.setValueAtTime(587.33, bellStart);

      const bGain = ctx.createGain();
      bGain.gain.setValueAtTime(0.0001, bellStart);
      bGain.gain.linearRampToValueAtTime(0.065, bellStart + 0.012);
      bGain.gain.exponentialRampToValueAtTime(0.0001, bellStart + 0.32);

      bell.connect(bGain);
      bGain.connect(this.masterGain);
      bell.start(bellStart);
      bell.stop(bellStart + 0.335);

      const fifthStart = bellStart + 0.014;
      const fifth = ctx.createOscillator();
      fifth.type = 'sine';
      fifth.frequency.setValueAtTime(880.0, fifthStart);

      const fGain = ctx.createGain();
      fGain.gain.setValueAtTime(0.0001, fifthStart);
      fGain.gain.linearRampToValueAtTime(0.035, fifthStart + 0.012);
      fGain.gain.exponentialRampToValueAtTime(0.0001, fifthStart + 0.3);

      fifth.connect(fGain);
      fGain.connect(this.masterGain);
      fifth.start(fifthStart);
      fifth.stop(fifthStart + 0.315);
    }
  }

  destroy(): void {
    this.bgm.destroy();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
      this.noiseBuffer = null;
    }
    this.voiceEndTimes.length = 0;
    this.seenShockwaveIds.clear();
    this.activeShockwaveIds.clear();
    this.seenFormationNodeIds.clear();
    this.activeFormationNodeIds.clear();
    this.seenFormationDetonationIds.clear();
    this.activeFormationDetonationIds.clear();
    this.seenLeapingFrogIds.clear();
    this.activeLeapingFrogIds.clear();
    this.seenFanTelegraphIds.clear();
    this.activeFanTelegraphIds.clear();
    this.trackedSplittingEliteIds.clear();
    this.activeSplittingEliteIds.clear();
    this.trackedResilientEliteIds.clear();
    this.activeResilientEliteIds.clear();
    this.activeArmorBrokenResilientIds.clear();
    this.prevReflectHitCountByEnemyId.clear();
    this.prevReflectCooldownByEnemyId.clear();
    this.activeReflectEnemyIds.clear();
    this.seenGrazedProjectileIds.clear();
    this.activeGrazedProjectileIds.clear();
    this.seenFrozenEnemyIds.clear();
    this.activeFrozenEnemyIds.clear();
    this.seenContagiousEnemyIds.clear();
    this.activeContagiousEnemyIds.clear();
    this.seenFusingGhostIds.clear();
    this.activeFusingGhostIds.clear();
    this.seenChargingCrowIds.clear();
    this.activeChargingCrowIds.clear();
    this.seenGolemWindupIds.clear();
    this.activeGolemWindupIds.clear();
    this.seenKiteTelegraphIds.clear();
    this.activeKiteTelegraphIds.clear();
    this.trackedTalismanDollIds.clear();
    this.activeTalismanDollIds.clear();
    this.seenWatchmanWindupIds.clear();
    this.activeWatchmanWindupIds.clear();
    this.firedWeapons.clear();
    this.lastSlashAt = -1;
    this.lastFreezeSnapAt = -1;
    this.lastContagiousBurnAt = -1;
    this.lastLanternFuseAt = -1;
    this.lastCrowDiveAt = -1;
    this.lastGolemWindupAt = -1;
    this.lastKiteDrawAt = -1;
    this.lastTalismanSplitAt = -1;
    this.lastUmbrellaBlockAt = -1;
    this.lastWatchmanWindupAt = -1;
    this.lastCardDrawAt = -1;
    this.lastCardBurnoutAt = -1;
    this.lastHandRevealChimeAt = -1;
    this.lastLanternSpawnAt = -1;
    this.lastLanternRangeAt = -1;
    this.lastFrostGlideAt = -1;
    this.lastBambooBlockAt = -1;
    this.lastWellspringSpawnAt = -1;
    this.lastDualLanternSpawnAt = -1;
    this.lastReflectChargeWarnAt = -10;
    this.lastReflectCounterShotAt = -10;
    this.lastPlayerDefeatAt = -10;
    this.lastShopBuyAt = -10;
    this.lastWeaponSynthAt = -10;
    this.lastShopRerollAt = -10;
    this.lastShopCraftAt = -10;
    this.lastShopSellAt = -10;
    this.lastShopUiClickAt = -10;
    this.lastCardSelectAt = -10;
    this.lastNightStartAt = -10;
    this.lastHitAt = -1;
    this.lastCritHitAt = -1;
    this.lastKillAt = -1;
    this.lastPickupAt = -1;
    this.lastDartAt = -1;
    this.lastFlameAt = -1;
    this.lastBoltAt = -1;
    this.lastBellAt = -1;
    this.lastParryAt = -1;
    this.lastBeadAt = -1;
    this.lastIncenseAt = -1;
    this.lastGongAt = -1;
    this.lastBlastAt = -1;
    this.lastBossGongAt = -1;
    this.lastSpellImpactAt = -1;
    this.lastScoreStepAt = -1;
    this.lastDashAt = -1;
    this.lastDodgeAt = -1;
    this.lastLowHpBeatAt = -1;
    this.lastInkPulseAt = -1;
    this.lastInkTideAt = -1;
    this.lastHealAt = -1;
    this.lastTierChimeAt = -1;
    this.lastBossEntranceAt = -1;
    this.lastBossFanLockAt = -1;
    this.lastBossFanWhipAt = -1;
    this.lastBossVerdictWindupAt = -1;
    this.lastBossVerdictSlamAt = -1;
    this.lastBossVerdictCrossAt = -1;
    this.lastBossSummonAt = -1;
    this.lastBossGongAt = -1;
    this.lastBossExposeAt = -1;
    this.lastBossImpactAt = -1;
    this.lastBossExposePunishAt = -1;
    this.lastPaperJudgePhaseAt = -1;
    this.lastPaperJudgeTabletSlamAt = -1;
    this.lastPaperJudgeDefeatAt = -1;
    this.lastInkSeaEntranceAt = -1;
    this.lastInkSeaSwellAt = -1;
    this.lastInkSeaPhaseSurgeAt = -1;
    this.lastInkSeaVortexAt = -1;
    this.lastInkSeaSealWindupAt = -1;
    this.lastInkSeaSealCollapseAt = -1;
    this.lastInkSeaVictoryAt = -1;
    this.lastPavilionEntranceAt = -1;
    this.lastPavilionSwellAt = -1;
    this.lastPavilionPillarIgniteAt = -1;
    this.lastPavilionCinderBurstAt = -1;
    this.lastPavilionDefeatAt = -1;
    this.lastPavilionRingAt = -1;
    this.lastPavilionCarouselAt = -1;
    this.lastPavilionSpinReverseAt = -1;
    this.lastReflectSilenceAt = -1;
    this.lastLanternCounterBlastAt = -1;
    this.lastDualLanternBreakerAt = -1;
    this.lastDualLanternClearerAt = -1;
    this.lastFormationPlaceAt = -1;
    this.lastFormationDetonateAt = -1;
    this.lastPillarBlockAt = -1;
    this.lastInkFrogLeapAt = -1;
    this.lastFoldingFanSnapAt = -1;
    this.lastShallowInkWadeAt = -1;
    this.lastResilientArmorClinkAt = -1;
    this.lastEliteSplitPopAt = -1;
    this.lastBulletGrazeAt = -1;
    this.lastDawnTickAt = -1;
    this.lastDawnCountdownSec = 0;
    this.lastActionUnavailableAt = -1;
    this.trackedPaperJudgeId = -1;
    this.trackedPaperJudgeTransitionPhase = 0;
    this.trackedPaperJudgeTabletSlammed = false;
    this.trackedPaperJudgeCrossLocked = false;
    this.trackedPavilionId = -1;
    this.trackedPavilionPillarIgnited = false;
    this.trackedPavilionSpinDir = 0;
    this.trackedPavilionCarouselActive = false;
    this.trackedInkSeaLordId = -1;
    this.lastTrackedBossId = null;
    this.lastTrackedBossAttack = 'none';
    this.lastTrackedBossAimCount = 0;
    this.trackedFanLocked = false;
    this.trackedPavilionBeamLocked = false;
    this.trackedPavilionTransitionPhase = 0;
    this.trackedInkSeaCrossLocked = false;
    this.trackedInkSeaTransitionPhase = 0;
    this.trackedInkSeaBeat2Phase = 0;
    this.trackedBossExposed = false;
    this.suppressNextGongPulse = false;
    this.hitPitchIdx = 0;
    this.autoPickupStreak = 0;
  }

  // --- Internal AudioContext lifecycle & voice budget ---

  /**
   * Returns true if enemy world position `(ex, ey)` lies within the audible viewport envelope around `player`
   * (`1280x720` viewport half-extents + modest audible margin: `|dx| <= 740 && |dy| <= 460`).
   * Falls back to `true` when `player` is omitted (preserving backwards compatibility for headless callers).
   */
  private isWithinAudibleRange(
    ex: number,
    ey: number,
    player?: Readonly<PlayerState> | null,
  ): boolean {
    if (!player) return true;
    if (
      !Number.isFinite(ex) ||
      !Number.isFinite(ey) ||
      !Number.isFinite(player.x) ||
      !Number.isFinite(player.y)
    ) {
      return false;
    }
    return Math.abs(ex - player.x) <= 740 && Math.abs(ey - player.y) <= 460;
  }

  private reserveVoice(
    now: number,
    durationSec: number,
    priority = false,
    force = false,
  ): boolean {
    let write = 0;
    for (let i = 0; i < this.voiceEndTimes.length; i++) {
      if (this.voiceEndTimes[i] > now) {
        this.voiceEndTimes[write++] = this.voiceEndTimes[i];
      }
    }
    this.voiceEndTimes.length = write;

    const limit = priority ? MAX_CONCURRENT_VOICES + 4 : MAX_CONCURRENT_VOICES;
    if (!force && this.voiceEndTimes.length >= limit) {
      return false;
    }
    this.voiceEndTimes.push(now + durationSec);
    return true;
  }

  private ensureContext(): AudioContext | null {
    if (this.unavailable) return null;
    if (this.ctx) return this.ctx;

    const win = globalThis as unknown as AudioWindow;
    const Ctor = win.AudioContext ?? win.webkitAudioContext;
    if (!Ctor) {
      this.unavailable = true;
      return null;
    }

    try {
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = this.getEffectiveMasterGain();
      master.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = master;
      this.noiseBuffer = this.buildNoiseBuffer(ctx);
      try {
        this.bgm.attachContext(ctx, this.noiseBuffer);
        this.bgm.setSettings({
          masterVolume: this.masterVolume,
          bgmEnabled: this.bgmEnabled,
          muted: this.muted,
        });
      } catch {
        // Keep SFX AudioContext healthy even if a minimal mock/host fails BGM bus setup
      }
      return ctx;
    } catch {
      this.unavailable = true;
      return null;
    }
  }

  private getEffectiveMasterGain(): number {
    if (this.muted) return 0;
    return 0.42 * this.masterVolume * this.sfxVolume;
  }

  private getReadyContext(): AudioContext | null {
    if (this.muted || this.masterVolume <= 0.0001 || this.sfxVolume <= 0.0001) return null;
    const ctx = this.ensureContext();
    if (!ctx) return null;
    if (ctx.state !== 'running') {
      void ctx
        .resume()
        .then(() => {
          this.bgm.onContextRunning();
        })
        .catch(() => {});
      return null;
    }
    return ctx;
  }

  private syncMasterGain(): void {
    this.bgm.setSettings({
      masterVolume: this.masterVolume,
      bgmEnabled: this.bgmEnabled,
      muted: this.muted,
    });
    if (!this.ctx || !this.masterGain) return;
    this.masterGain.gain.setTargetAtTime(
      this.getEffectiveMasterGain(),
      this.ctx.currentTime,
      0.015,
    );
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * 1.0));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    const rng = new SeededRng('inkwick-audio-noise-v1');
    for (let i = 0; i < length; i++) {
      data[i] = rng.next() * 2 - 1;
    }
    return buffer;
  }
}
