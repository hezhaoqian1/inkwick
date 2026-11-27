import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_NIGHTS, type WalkerId } from '../../src/sim/contracts';
import { CombatSim } from '../../src/sim/combat';
import {
  BOT_POLICY_NAMES,
  createBotPolicy,
  type BotPolicy,
  type BotPolicyName,
} from './bot';

export interface SimRunnerConfig {
  runs: number;
  nights: number;
  policies: readonly BotPolicyName[];
  seedPrefix: string;
  walkerId: WalkerId;
  json: boolean;
}

export interface PolicySummary {
  policy: BotPolicyName;
  runs: number;
  targetNights: number;
  wins: number;
  winRatePct: number;
  avgSurvivalNight: number;
  avgKills: number;
  avgInkDrops: number;
  avgFinalHp: number;
  avgDashes: number;
  msPerRun: number;
  totalRuntimeMs: number;
  nightSurvivalPct: number[];
}

const VALID_WALKERS: ReadonlySet<WalkerId> = new Set<WalkerId>([
  'lantern_bearer',
  'book_burner',
  'frost_wanderer',
  'thunder_disciple',
  'faceless_actor',
  'gambler',
]);

const MAX_TICKS_PER_NIGHT_GUARD = 60 * 120; // safety guard: 120s per night max

/**
 * Execute `runs` deterministic headless runs for a single BotPolicy using streaming O(1)
 * aggregation (zero per-tick logs or historical snapshots retained in memory).
 */
export function runPolicySimulation(
  policy: BotPolicy,
  config: Pick<SimRunnerConfig, 'runs' | 'nights' | 'seedPrefix' | 'walkerId'>,
): PolicySummary {
  const { runs, nights, seedPrefix, walkerId } = config;
  const nightSurvivalCounts = new Uint32Array(nights);

  let wins = 0;
  let sumSurvivalNight = 0;
  let sumKills = 0;
  let sumInkDrops = 0;
  let sumFinalHp = 0;
  let sumDashes = 0;

  const tStart = performance.now();

  for (let runIdx = 0; runIdx < runs; runIdx++) {
    // Paired seeds across policies eliminate Monte Carlo variance when comparing strategies
    const seed = `${seedPrefix}-${runIdx}`;
    const sim = new CombatSim({ seed, walkerId });
    policy.reset?.();

    let dashesUsed = 0;
    sim.events.on('player_dashed', () => {
      dashesUsed += 1;
    });

    let nightsCleared = 0;
    let failedNightProgress = 0;

    while (nightsCleared < nights) {
      let nightTicks = 0;
      while (
        sim.getSnapshot().phase === 'combat' &&
        nightTicks < MAX_TICKS_PER_NIGHT_GUARD
      ) {
        const input = policy.decide(sim);
        sim.step(input);
        nightTicks += 1;

        // Periodically clear buffered events with zero allocations so frameQueue never grows
        if ((nightTicks & 127) === 0) {
          sim.events.clear();
        }
      }
      sim.events.clear();

      const snap = sim.getSnapshot();
      if (snap.phase === 'shop' || snap.phase === 'victory') {
        nightsCleared += 1;
        nightSurvivalCounts[nightsCleared - 1] += 1;

        if (nightsCleared < nights && snap.phase === 'shop') {
          sim.startNextNight();
          sim.events.clear();
        } else {
          break;
        }
      } else {
        // Player died during current night: record fractional progress within that night
        const dur = snap.nightDurationSec > 0 ? snap.nightDurationSec : 1;
        failedNightProgress = Math.max(
          0,
          Math.min(1, 1 - snap.nightTimeRemaining / dur),
        );
        break;
      }
    }

    const finalSnap = sim.getSnapshot();
    const survivedAll = nightsCleared >= nights && finalSnap.phase !== 'defeat';
    if (survivedAll) {
      wins += 1;
    }

    const survivalNight = survivedAll ? nights : nightsCleared + failedNightProgress;
    sumSurvivalNight += survivalNight;
    sumKills += finalSnap.killsThisRun;
    sumInkDrops += finalSnap.inkDrops;
    sumFinalHp += finalSnap.player.hp;
    sumDashes += dashesUsed;
  }

  const totalRuntimeMs = performance.now() - tStart;
  const denom = Math.max(1, runs);
  const nightSurvivalPct: number[] = [];
  for (let i = 0; i < nights; i++) {
    nightSurvivalPct.push((nightSurvivalCounts[i] / denom) * 100);
  }

  return {
    policy: policy.name,
    runs,
    targetNights: nights,
    wins,
    winRatePct: (wins / denom) * 100,
    avgSurvivalNight: sumSurvivalNight / denom,
    avgKills: sumKills / denom,
    avgInkDrops: sumInkDrops / denom,
    avgFinalHp: sumFinalHp / denom,
    avgDashes: sumDashes / denom,
    msPerRun: totalRuntimeMs / denom,
    totalRuntimeMs,
    nightSurvivalPct,
  };
}

export function runBatchSimulation(config: SimRunnerConfig): PolicySummary[] {
  const summaries: PolicySummary[] = [];
  for (const name of config.policies) {
    const policy = createBotPolicy(name);
    summaries.push(runPolicySimulation(policy, config));
  }
  return summaries;
}

export function formatSummaryTable(
  config: SimRunnerConfig,
  summaries: readonly PolicySummary[],
): string {
  const lines: string[] = [];
  lines.push('');
  lines.push('Inkwick Headless Balance Simulator');
  lines.push(
    `Config: runs=${config.runs} | nights=${config.nights} | walker=${config.walkerId} | seedPrefix=${config.seedPrefix}`,
  );
  lines.push('');
  lines.push(
    '| Policy     | Win %  | Avg Night | Avg Kills | Avg Ink | Avg Final HP | Avg Dashes | ms/run |',
  );
  lines.push(
    '|------------|-------:|----------:|----------:|--------:|-------------:|-----------:|-------:|',
  );

  for (const s of summaries) {
    lines.push(
      `| ${s.policy.padEnd(10)} | ${s.winRatePct.toFixed(1).padStart(5)}% | ${s.avgSurvivalNight
        .toFixed(2)
        .padStart(9)} | ${s.avgKills.toFixed(1).padStart(9)} | ${s.avgInkDrops
        .toFixed(1)
        .padStart(7)} | ${s.avgFinalHp.toFixed(1).padStart(12)} | ${s.avgDashes
        .toFixed(1)
        .padStart(10)} | ${s.msPerRun.toFixed(2).padStart(6)} |`,
    );
  }

  if (config.nights > 1) {
    lines.push('');
    lines.push('Night Survival Curve (% clearing each night):');
    for (const s of summaries) {
      const curve = s.nightSurvivalPct
        .map((pct, i) => `N${i + 1}:${pct.toFixed(0)}%`)
        .join(' -> ');
      lines.push(`  ${s.policy.padEnd(10)} ${curve}`);
    }
  }

  const totalMs = summaries.reduce((acc, s) => acc + s.totalRuntimeMs, 0);
  const totalRuns = summaries.reduce((acc, s) => acc + s.runs, 0);
  lines.push('');
  lines.push(
    `Total: ${totalRuns} runs in ${totalMs.toFixed(1)} ms (${(totalMs / Math.max(1, totalRuns)).toFixed(2)} ms/run avg)`,
  );
  lines.push('');
  return lines.join('\n');
}

function printHelp(): void {
  console.log(`Usage: npx.cmd tsx tools/sim/simRunner.ts [options]

Options:
  --runs <N>          Runs per policy (default: 30)
  --nights <N>        Target nights per run, 1..${MAX_NIGHTS} (default: 1)
  --policy <name>     Bot policy: kite | aggressive | cautious | all (default: all)
  --seed-prefix <s>   Seed prefix for deterministic paired runs (default: m1)
  --walker <id>       Walker ID (default: lantern_bearer)
  --json              Output JSON instead of formatted table
  --help              Show this help message
`);
}

function parseCliArgs(argv: readonly string[]): SimRunnerConfig | null {
  let runs = 30;
  let nights = 1;
  let policies: readonly BotPolicyName[] = BOT_POLICY_NAMES;
  let seedPrefix = 'm1';
  let walkerId: WalkerId = 'lantern_bearer';
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      printHelp();
      return null;
    }
    if (arg === '--json') {
      json = true;
      continue;
    }

    const next = argv[i + 1];
    if (next === undefined) {
      throw new Error(`Missing value for option "${arg}"`);
    }

    if (arg === '--runs') {
      const parsed = Number.parseInt(next, 10);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`--runs must be a positive integer, got "${next}"`);
      }
      runs = parsed;
      i += 1;
    } else if (arg === '--nights') {
      const parsed = Number.parseInt(next, 10);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_NIGHTS) {
        throw new Error(`--nights must be an integer in 1..${MAX_NIGHTS}, got "${next}"`);
      }
      nights = parsed;
      i += 1;
    } else if (arg === '--policy') {
      if (next === 'all') {
        policies = BOT_POLICY_NAMES;
      } else if (BOT_POLICY_NAMES.includes(next as BotPolicyName)) {
        policies = [next as BotPolicyName];
      } else {
        throw new Error(
          `Unknown --policy "${next}". Expected one of: ${BOT_POLICY_NAMES.join(', ')}, all`,
        );
      }
      i += 1;
    } else if (arg === '--seed-prefix') {
      if (next.length === 0) {
        throw new Error('--seed-prefix must be non-empty');
      }
      seedPrefix = next;
      i += 1;
    } else if (arg === '--walker') {
      if (!VALID_WALKERS.has(next as WalkerId)) {
        throw new Error(`Unknown --walker "${next}"`);
      }
      walkerId = next as WalkerId;
      i += 1;
    } else {
      throw new Error(`Unknown CLI argument "${arg}". Run with --help for usage.`);
    }
  }

  return { runs, nights, policies, seedPrefix, walkerId, json };
}

function isDirectEntry(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  const lhs = resolve(entry);
  const rhs = resolve(fileURLToPath(import.meta.url));
  return process.platform === 'win32'
    ? lhs.toLowerCase() === rhs.toLowerCase()
    : lhs === rhs;
}

if (isDirectEntry()) {
  try {
    const config = parseCliArgs(process.argv.slice(2));
    if (config) {
      const summaries = runBatchSimulation(config);
      if (config.json) {
        console.log(JSON.stringify({ config, summaries }, null, 2));
      } else {
        console.log(formatSummaryTable(config, summaries));
      }
    }
  } catch (err) {
    console.error(`simRunner error: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}
