import { HAND_TYPE_ORDER, SECT_IDS } from '../sim/cards/types';
import type { ElementType, FusionType, SectType, WalkerId } from '../sim/contracts';
import { HAND_BASE_STATS } from './hands';
import { WAX_SEALS, WAX_SEAL_ORDER } from './seals';
import { SECTS } from './sects';
import {
  CARD_PACK_CATALOG,
  CARD_PACKS_BY_ID,
  MANUAL_PACK_CATALOG,
  MANUAL_PACKS_BY_ID,
  SHOP_ITEMS,
  SHOP_ITEMS_BY_ID,
  SHOP_WEAPON_SPECS,
  SHOP_WEAPON_SPECS_BY_ID,
  WEAPON_SHOP_AFFINITY_CONFIG,
  WICK_SHOP_AFFINITY_CONFIG,
  deriveWickSynergyTag,
} from './shop';
import { ELEMENT_META, ELEMENT_ORDER, FUSION_META, FUSION_ORDER, resolveFusionType } from './spells';
import { WALKERS, WALKERS_BY_ID } from './walkers';
import {
  DUAL_SECT_WICKS,
  EXCLUSIVE_WICKS,
  M1_WICKS,
  UNIVERSAL_WICKS,
  WICKS,
  WICKS_BY_ID,
} from './wicks';

export * from './hands';
export * from './spells';
export * from './seals';
export * from './sects';
export * from './wicks';
export * from './walkers';
export * from './decks';
export * from './shop';

export interface CatalogValidationReport {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly stats: {
    readonly wickCount: number;
    readonly m1WickCount: number;
    readonly dualSectWickCount: number;
    readonly wicksPerSect: Readonly<Record<SectType, number>>;
    readonly walkerCount: number;
    readonly handCount: number;
    readonly fusionCount: number;
    readonly sealCount: number;
    readonly shopItemCount: number;
    readonly cardPackCount: number;
    readonly manualPackCount: number;
    readonly weaponSpecCount: number;
  };
}

const EXPECTED_WALKER_IDS: readonly WalkerId[] = [
  'lantern_bearer',
  'book_burner',
  'frost_wanderer',
  'thunder_disciple',
  'faceless_actor',
  'gambler',
  'formation_master',
];

const ELEMENT_SET = new Set<string>(ELEMENT_ORDER);

/**
 * 纯函数数据完整性校验器：
 * 校验 40 通用灯芯（每主门派严格 8 个）+ 3 阵图师专属灯芯 = 43 灯芯唯一性、M1 首批 10 个、
 * 6 个互异双元素「并蒂」灯芯（严禁杂家/同门并蒂）、7 行者完整覆盖 `contracts.WalkerId`、
 * 10 牌型、6 融合、4 蜡封、5 门派 2/3/5 档位与 32 属性道具。
 */
export function validateCatalogIntegrity(): CatalogValidationReport {
  const errors: string[] = [];

  // 1. 40 通用 + 3 专属 = 43 个灯芯 & ID 唯一性 & 通用门派分布
  if (UNIVERSAL_WICKS.length !== 40) {
    errors.push(`Expected 40 universal wicks, got ${UNIVERSAL_WICKS.length}`);
  }
  if (EXCLUSIVE_WICKS.length !== 3) {
    errors.push(`Expected 3 walker-exclusive wicks, got ${EXCLUSIVE_WICKS.length}`);
  }
  if (WICKS.length !== 43) {
    errors.push(`Expected 43 total wicks (40 universal + 3 exclusive), got ${WICKS.length}`);
  }

  const wickIds = new Set<string>();
  const wickNames = new Set<string>();
  const wicksPerSect: Record<SectType, number> = {
    ember: 0,
    frost: 0,
    thunder: 0,
    shadow: 0,
    misc: 0,
  };
  const universalWicksPerSect: Record<SectType, number> = {
    ember: 0,
    frost: 0,
    thunder: 0,
    shadow: 0,
    misc: 0,
  };
  const expectedWalkerIdSet = new Set<WalkerId>(EXPECTED_WALKER_IDS);

  for (const wick of WICKS) {
    if (wickIds.has(wick.id)) {
      errors.push(`Duplicate wick id: ${wick.id}`);
    }
    wickIds.add(wick.id);

    if (wickNames.has(wick.name)) {
      errors.push(`Duplicate wick name: ${wick.name}`);
    }
    wickNames.add(wick.name);

    if (!WICKS_BY_ID[wick.id]) {
      errors.push(`WICKS_BY_ID missing wick: ${wick.id}`);
    }

    if (wick.shortEffect.length > 16) {
      errors.push(`Wick "${wick.name}" shortEffect exceeds 16 chars (${wick.shortEffect.length}): "${wick.shortEffect}"`);
    }

    if (wick.price <= 0) {
      errors.push(`Wick "${wick.id}" must have positive price`);
    }

    if ((wick.ruleModifiers?.extraWickSlots ?? 0) !== 0) {
      errors.push(`Wick "${wick.id}" violates 5-slot invariant via extraWickSlots`);
    }

    const synergyTag = deriveWickSynergyTag(wick);
    if (synergyTag.trim().length === 0) {
      errors.push(`Wick "${wick.id}" derived empty synergyTag`);
    } else if (/[a-zA-Z]{2,}/.test(synergyTag)) {
      errors.push(`Wick "${wick.id}" synergyTag contains ASCII token: "${synergyTag}"`);
    }

    if (wick.exclusiveWalkerIds && wick.exclusiveWalkerIds.length > 0) {
      for (const wid of wick.exclusiveWalkerIds) {
        if (!expectedWalkerIdSet.has(wid)) {
          errors.push(`Wick "${wick.id}" references unknown exclusiveWalkerId "${wid}"`);
        }
      }
      if (wick.secondarySect !== undefined) {
        errors.push(`Exclusive wick "${wick.id}" must not be dual-sect`);
      }
    } else {
      universalWicksPerSect[wick.sect] += 1;
    }

    wicksPerSect[wick.sect] += 1;
  }

  if (
    !Number.isFinite(WICK_SHOP_AFFINITY_CONFIG.singleMatchMult) ||
    WICK_SHOP_AFFINITY_CONFIG.singleMatchMult < 1
  ) {
    errors.push(
      `WICK_SHOP_AFFINITY_CONFIG.singleMatchMult must be >= 1, got ${WICK_SHOP_AFFINITY_CONFIG.singleMatchMult}`,
    );
  }
  if (
    !Number.isFinite(WICK_SHOP_AFFINITY_CONFIG.multiMatchMult) ||
    WICK_SHOP_AFFINITY_CONFIG.multiMatchMult < WICK_SHOP_AFFINITY_CONFIG.singleMatchMult
  ) {
    errors.push(
      `WICK_SHOP_AFFINITY_CONFIG.multiMatchMult (${WICK_SHOP_AFFINITY_CONFIG.multiMatchMult}) must be >= singleMatchMult (${WICK_SHOP_AFFINITY_CONFIG.singleMatchMult})`,
    );
  }
  if (
    !Number.isFinite(WICK_SHOP_AFFINITY_CONFIG.walkerSignatureMult) ||
    WICK_SHOP_AFFINITY_CONFIG.walkerSignatureMult < 1
  ) {
    errors.push(
      `WICK_SHOP_AFFINITY_CONFIG.walkerSignatureMult must be >= 1, got ${WICK_SHOP_AFFINITY_CONFIG.walkerSignatureMult}`,
    );
  }

  for (const sect of SECT_IDS) {
    if (universalWicksPerSect[sect] !== 8) {
      errors.push(
        `Sect "${sect}" expected 8 universal primary wicks, got ${universalWicksPerSect[sect]}`,
      );
    }
  }

  // 2. M1 数量 = 10
  if (M1_WICKS.length !== 10) {
    errors.push(`Expected 10 M1 wicks, got ${M1_WICKS.length}`);
  }

  // 3. 6 个互异双元素「并蒂」灯芯校验
  if (DUAL_SECT_WICKS.length !== 6) {
    errors.push(`Expected 6 exclusive dual-sect wicks, got ${DUAL_SECT_WICKS.length}`);
  }

  const dualPairs = new Set<FusionType>();
  for (const wick of DUAL_SECT_WICKS) {
    const secondary = wick.secondarySect;
    if (!secondary) continue;

    if (wick.sect === secondary) {
      errors.push(`Dual-sect wick "${wick.id}" cannot repeat same sect "${wick.sect}"`);
    }
    if (wick.sect === 'misc' || secondary === 'misc') {
      errors.push(`Dual-sect wick "${wick.id}" must not involve "misc" sect`);
    }
    if (!ELEMENT_SET.has(wick.sect) || !ELEMENT_SET.has(secondary)) {
      errors.push(`Dual-sect wick "${wick.id}" must pair two elements`);
      continue;
    }

    const pairKey = resolveFusionType(wick.sect as ElementType, secondary as ElementType);
    if (!pairKey) {
      errors.push(`Dual-sect wick "${wick.id}" could not resolve fusion pair`);
    } else if (dualPairs.has(pairKey)) {
      errors.push(`Duplicate dual-sect element pair "${pairKey}" on wick "${wick.id}"`);
    } else {
      dualPairs.add(pairKey);
    }

    if (wick.rarity !== 'rare' && wick.rarity !== 'legendary') {
      errors.push(`Dual-sect wick "${wick.id}" should be rare or legendary, got "${wick.rarity}"`);
    }

    const boundFusions = wick.scoringRules?.[0]?.condition?.fusionTypes;
    if (!pairKey || !boundFusions || boundFusions.length !== 1 || boundFusions[0] !== pairKey) {
      errors.push(
        `Dual-sect wick "${wick.id}" must strictly bind single fusionType "${pairKey ?? 'unknown'}"`,
      );
    }
  }

  if (dualPairs.size !== 6) {
    errors.push(`Dual-sect wicks must cover all 6 unique element pairs, got ${dualPairs.size}`);
  }

  // 4. 5 门派 & 2/3/5 档位
  for (const sectId of SECT_IDS) {
    const sect = SECTS[sectId];
    if (!sect) {
      errors.push(`Missing sect definition: ${sectId}`);
      continue;
    }
    const counts = sect.tiers.map((t) => t.requiredCount);
    if (counts.join('/') !== '2/3/5') {
      errors.push(`Sect "${sectId}" expected tier thresholds 2/3/5, got ${counts.join('/')}`);
    }
  }

  // 5. 7 行者覆盖 contracts.WalkerId
  if (WALKERS.length !== 7) {
    errors.push(`Expected 7 walkers, got ${WALKERS.length}`);
  }
  const walkerIdSet = new Set(WALKERS.map((w) => w.id));
  for (const expectedId of EXPECTED_WALKER_IDS) {
    if (!walkerIdSet.has(expectedId) || !WALKERS_BY_ID[expectedId]) {
      errors.push(`Missing walker definition for WalkerId "${expectedId}"`);
    }
  }

  // 6. 10 牌型
  const handKeys = Object.keys(HAND_BASE_STATS);
  if (handKeys.length !== 10) {
    errors.push(`Expected 10 hand types, got ${handKeys.length}`);
  }
  for (const handType of HAND_TYPE_ORDER) {
    const entry = HAND_BASE_STATS[handType];
    if (!entry || entry.handType !== handType) {
      errors.push(`Missing or mismatched hand entry for "${handType}"`);
    }
  }

  // 7. 4 元素 & 6 融合
  if (Object.keys(ELEMENT_META).length !== 4) {
    errors.push(`Expected 4 elements, got ${Object.keys(ELEMENT_META).length}`);
  }
  if (Object.keys(FUSION_META).length !== 6) {
    errors.push(`Expected 6 fusions, got ${Object.keys(FUSION_META).length}`);
  }
  for (const fusionId of FUSION_ORDER) {
    if (!FUSION_META[fusionId]) {
      errors.push(`Missing fusion meta for "${fusionId}"`);
    }
  }

  // 8. 4 蜡封
  if (WAX_SEAL_ORDER.length !== 4 || Object.keys(WAX_SEALS).length !== 4) {
    errors.push(`Expected 4 active wax seals, got ${Object.keys(WAX_SEALS).length}`);
  }

  // 9. 32 夜市道具完整性（唯一 ID/名称、4 档稀有度齐全、价格/解锁夜数/持有上限/词条合法）
  const itemIds = new Set<string>();
  const itemNames = new Set<string>();
  const itemRarities = new Set<string>();
  for (const item of SHOP_ITEMS) {
    if (itemIds.has(item.id)) {
      errors.push(`Duplicate shop item id: ${item.id}`);
    }
    itemIds.add(item.id);

    if (itemNames.has(item.name)) {
      errors.push(`Duplicate shop item name: ${item.name}`);
    }
    itemNames.add(item.name);

    if (!SHOP_ITEMS_BY_ID[item.id]) {
      errors.push(`SHOP_ITEMS_BY_ID missing item: ${item.id}`);
    }

    itemRarities.add(item.rarity);

    if (!Number.isInteger(item.price) || item.price <= 0) {
      errors.push(`Shop item "${item.id}" must have positive integer price, got ${item.price}`);
    }

    if (
      item.minNight !== undefined &&
      (!Number.isInteger(item.minNight) || item.minNight < 1 || item.minNight > 20)
    ) {
      errors.push(`Shop item "${item.id}" has invalid minNight: ${item.minNight}`);
    }

    if (
      item.maxOwned !== undefined &&
      (!Number.isInteger(item.maxOwned) || item.maxOwned < 1)
    ) {
      errors.push(`Shop item "${item.id}" has invalid maxOwned: ${item.maxOwned}`);
    }

    if (item.pros.length === 0) {
      errors.push(`Shop item "${item.id}" must have at least one pro entry`);
    }
  }
  if (SHOP_ITEMS.length !== 32) {
    errors.push(`Expected 32 shop items, got ${SHOP_ITEMS.length}`);
  }
  for (const rarity of ['common', 'uncommon', 'rare', 'legendary'] as const) {
    if (!itemRarities.has(rarity)) {
      errors.push(`Missing shop item rarity tier: ${rarity}`);
    }
  }

  // 10. 6 夜市符牌包完整性（唯一 ID/名称、4 档稀有度齐全、价格/解锁夜数/选牌参数合法）
  const packIds = new Set<string>();
  const packNames = new Set<string>();
  const packRarities = new Set<string>();
  for (const pack of CARD_PACK_CATALOG) {
    if (packIds.has(pack.id)) {
      errors.push(`Duplicate card pack id: ${pack.id}`);
    }
    packIds.add(pack.id);

    if (packNames.has(pack.name)) {
      errors.push(`Duplicate card pack name: ${pack.name}`);
    }
    packNames.add(pack.name);

    if (!CARD_PACKS_BY_ID[pack.id]) {
      errors.push(`CARD_PACKS_BY_ID missing card pack: ${pack.id}`);
    }

    packRarities.add(pack.rarity);

    if (!Number.isInteger(pack.price) || pack.price <= 0) {
      errors.push(`Card pack "${pack.id}" must have positive integer price, got ${pack.price}`);
    }

    if (!Number.isInteger(pack.minNight) || pack.minNight < 1 || pack.minNight > 20) {
      errors.push(`Card pack "${pack.id}" has invalid minNight: ${pack.minNight}`);
    }

    if (
      !Number.isInteger(pack.offerCount) ||
      !Number.isInteger(pack.pickCount) ||
      pack.pickCount < 1 ||
      pack.pickCount > pack.offerCount
    ) {
      errors.push(
        `Card pack "${pack.id}" has invalid offer/pick counts: ${pack.offerCount}/${pack.pickCount}`,
      );
    }

    if (pack.synergyTag.trim().length === 0 || pack.shortEffect.trim().length === 0 || pack.flavor.trim().length === 0) {
      errors.push(`Card pack "${pack.id}" must have non-empty synergyTag, shortEffect, and flavor`);
    }
  }
  if (CARD_PACK_CATALOG.length !== 6) {
    errors.push(`Expected 6 card packs, got ${CARD_PACK_CATALOG.length}`);
  }
  for (const rarity of ['common', 'uncommon', 'rare', 'legendary'] as const) {
    if (!packRarities.has(rarity)) {
      errors.push(`Missing card pack rarity tier: ${rarity}`);
    }
  }

  // 11. 5 夜市秘籍卷轴完整性（唯一 ID/名称、4 档稀有度齐全、价格/解锁夜数/选谱与升级参数合法）
  const manualPackIds = new Set<string>();
  const manualPackNames = new Set<string>();
  const manualPackRarities = new Set<string>();
  for (const pack of MANUAL_PACK_CATALOG) {
    if (manualPackIds.has(pack.id)) {
      errors.push(`Duplicate manual pack id: ${pack.id}`);
    }
    manualPackIds.add(pack.id);

    if (manualPackNames.has(pack.name)) {
      errors.push(`Duplicate manual pack name: ${pack.name}`);
    }
    manualPackNames.add(pack.name);

    if (!MANUAL_PACKS_BY_ID[pack.id]) {
      errors.push(`MANUAL_PACKS_BY_ID missing manual pack: ${pack.id}`);
    }

    manualPackRarities.add(pack.rarity);

    if (!Number.isInteger(pack.price) || pack.price <= 0) {
      errors.push(`Manual pack "${pack.id}" must have positive integer price, got ${pack.price}`);
    }

    if (!Number.isInteger(pack.minNight) || pack.minNight < 1 || pack.minNight > 20) {
      errors.push(`Manual pack "${pack.id}" has invalid minNight: ${pack.minNight}`);
    }

    if (
      !Number.isInteger(pack.offerCount) ||
      !Number.isInteger(pack.pickCount) ||
      pack.pickCount < 1 ||
      pack.pickCount > pack.offerCount
    ) {
      errors.push(
        `Manual pack "${pack.id}" has invalid offer/pick counts: ${pack.offerCount}/${pack.pickCount}`,
      );
    }

    if (!Number.isInteger(pack.levelsPerPick) || pack.levelsPerPick < 1) {
      errors.push(`Manual pack "${pack.id}" has invalid levelsPerPick: ${pack.levelsPerPick}`);
    }

    if (
      !Number.isInteger(pack.guaranteedAffinityCount) ||
      pack.guaranteedAffinityCount < 0 ||
      pack.guaranteedAffinityCount > pack.offerCount
    ) {
      errors.push(
        `Manual pack "${pack.id}" has invalid guaranteedAffinityCount: ${pack.guaranteedAffinityCount}`,
      );
    }

    if (
      pack.synergyTag.trim().length === 0 ||
      pack.shortEffect.trim().length === 0 ||
      pack.flavor.trim().length === 0
    ) {
      errors.push(
        `Manual pack "${pack.id}" must have non-empty synergyTag, shortEffect, and flavor`,
      );
    }
  }
  if (MANUAL_PACK_CATALOG.length !== 5) {
    errors.push(`Expected 5 manual packs, got ${MANUAL_PACK_CATALOG.length}`);
  }
  for (const rarity of ['common', 'uncommon', 'rare', 'legendary'] as const) {
    if (!manualPackRarities.has(rarity)) {
      errors.push(`Missing manual pack rarity tier: ${rarity}`);
    }
  }

  // 12. 8 件夜市兵刃规格完整性（唯一 ID/名称、基础数值与 T1→T4 严格递增倍率、纯中文词条与亲和配置）
  const weaponIds = new Set<string>();
  const weaponNames = new Set<string>();
  const weaponTiers = [1, 2, 3, 4] as const;
  for (const spec of SHOP_WEAPON_SPECS) {
    if (weaponIds.has(spec.id)) {
      errors.push(`Duplicate weapon spec id: ${spec.id}`);
    }
    weaponIds.add(spec.id);

    if (weaponNames.has(spec.name)) {
      errors.push(`Duplicate weapon spec name: ${spec.name}`);
    }
    weaponNames.add(spec.name);

    if (SHOP_WEAPON_SPECS_BY_ID[spec.id] !== spec) {
      errors.push(`SHOP_WEAPON_SPECS_BY_ID missing or mismatched weapon: ${spec.id}`);
    }

    if (!Number.isInteger(spec.basePrice) || spec.basePrice <= 0) {
      errors.push(`Weapon "${spec.id}" must have positive integer basePrice, got ${spec.basePrice}`);
    }

    if (!Number.isFinite(spec.baseDamage) || spec.baseDamage <= 0) {
      errors.push(`Weapon "${spec.id}" must have positive baseDamage, got ${spec.baseDamage}`);
    }

    if (!Number.isFinite(spec.cooldownSec) || spec.cooldownSec <= 0) {
      errors.push(`Weapon "${spec.id}" must have positive cooldownSec, got ${spec.cooldownSec}`);
    }

    if (!Number.isFinite(spec.rangePx) || spec.rangePx <= 0) {
      errors.push(`Weapon "${spec.id}" must have positive rangePx, got ${spec.rangePx}`);
    }

    const s1 = spec.tierDamageScale[1];
    const s2 = spec.tierDamageScale[2];
    const s3 = spec.tierDamageScale[3];
    const s4 = spec.tierDamageScale[4];
    if (
      !Number.isFinite(s1) ||
      !Number.isFinite(s2) ||
      !Number.isFinite(s3) ||
      !Number.isFinite(s4) ||
      s1 <= 0 ||
      !(s1 < s2 && s2 < s3 && s3 < s4)
    ) {
      errors.push(
        `Weapon "${spec.id}" tierDamageScale must be strictly increasing positive numbers, got [${s1}, ${s2}, ${s3}, ${s4}]`,
      );
    }

    const textFields: readonly (readonly [string, string])[] = [
      ['roleTag', spec.roleTag],
      ['shortEffect', spec.shortEffect],
      ['flavor', spec.flavor],
      ...weaponTiers.map((t) => [`tierPerkByTier[${t}]`, spec.tierPerkByTier[t]] as const),
    ];
    for (const [fieldName, value] of textFields) {
      if (value.trim().length === 0) {
        errors.push(`Weapon "${spec.id}" field "${fieldName}" must be non-empty`);
      } else if (/[a-zA-Z]{2,}/.test(value)) {
        errors.push(`Weapon "${spec.id}" field "${fieldName}" contains ASCII token: "${value}"`);
      }
    }
  }
  if (SHOP_WEAPON_SPECS.length !== 8) {
    errors.push(`Expected 8 weapon specs, got ${SHOP_WEAPON_SPECS.length}`);
  }
  if (
    !Number.isFinite(WEAPON_SHOP_AFFINITY_CONFIG.ownedMergeAffinityMult) ||
    WEAPON_SHOP_AFFINITY_CONFIG.ownedMergeAffinityMult < 1
  ) {
    errors.push(
      `WEAPON_SHOP_AFFINITY_CONFIG.ownedMergeAffinityMult must be >= 1, got ${WEAPON_SHOP_AFFINITY_CONFIG.ownedMergeAffinityMult}`,
    );
  }
  if (
    !Number.isFinite(WEAPON_SHOP_AFFINITY_CONFIG.sectAffinityMult) ||
    WEAPON_SHOP_AFFINITY_CONFIG.sectAffinityMult < 1
  ) {
    errors.push(
      `WEAPON_SHOP_AFFINITY_CONFIG.sectAffinityMult must be >= 1, got ${WEAPON_SHOP_AFFINITY_CONFIG.sectAffinityMult}`,
    );
  }
  if (
    !Number.isFinite(WEAPON_SHOP_AFFINITY_CONFIG.matchOwnedTierBoost) ||
    WEAPON_SHOP_AFFINITY_CONFIG.matchOwnedTierBoost < 0 ||
    WEAPON_SHOP_AFFINITY_CONFIG.matchOwnedTierBoost > 1
  ) {
    errors.push(
      `WEAPON_SHOP_AFFINITY_CONFIG.matchOwnedTierBoost must be in [0, 1], got ${WEAPON_SHOP_AFFINITY_CONFIG.matchOwnedTierBoost}`,
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    stats: {
      wickCount: WICKS.length,
      m1WickCount: M1_WICKS.length,
      dualSectWickCount: DUAL_SECT_WICKS.length,
      wicksPerSect,
      walkerCount: WALKERS.length,
      handCount: handKeys.length,
      fusionCount: Object.keys(FUSION_META).length,
      sealCount: Object.keys(WAX_SEALS).length,
      shopItemCount: SHOP_ITEMS.length,
      cardPackCount: CARD_PACK_CATALOG.length,
      manualPackCount: MANUAL_PACK_CATALOG.length,
      weaponSpecCount: SHOP_WEAPON_SPECS.length,
    },
  };
}
