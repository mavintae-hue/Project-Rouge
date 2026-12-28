/**
 * Deterministic endless tactical arena generator.
 * Uses dedicated sub-seeds ("floor:<n>") so combat RNG never alters future floors.
 */

import { ENEMIES } from "../data/enemies";
import { createRng, subSeed } from "./rng";
import { Actor, ArenaFloor, ArenaTile, EnemyArchetypeId } from "./types";

const BIOME_NAMES = [
  "Sunken Coliseum",
  "Ember Ossuary",
  "Cinder Vaults",
  "Obsidian Sanctum",
  "Ashen Crucible",
];

export function createArenaFloor(runSeed: string, floorNumber: number): {
  floor: ArenaFloor;
  enemies: Actor[];
  playerSpawn: { gx: number; gy: number };
} {
  const rng = createRng(subSeed(runSeed, `floor:${floorNumber}`));
  const isBossFloor = floorNumber % 5 === 0;
  const isShrineFloor = !isBossFloor && floorNumber % 3 === 0;
  const width = isBossFloor ? 12 : 10;
  const height = isBossFloor ? 12 : 10;
  const biomeName = isBossFloor
    ? "The Warden's Throne"
    : isShrineFloor
      ? "Sanctuary Vault"
      : BIOME_NAMES[(floorNumber - 1) % BIOME_NAMES.length];

  const tiles: ArenaTile[] = [];
  const getTile = (gx: number, gy: number) =>
    tiles.find((t) => t.gx === gx && t.gy === gy);

  for (let gy = 0; gy < height; gy++) {
    for (let gx = 0; gx < width; gx++) {
      const distCenter = Math.hypot(gx - (width - 1) / 2, gy - (height - 1) / 2);
      const isCenterRune = distCenter <= 1.8;
      const isCracked = !isCenterRune && rng.next() < 0.2;
      const isDifficult = !isCenterRune && !isShrineFloor && rng.next() < 0.08;
      tiles.push({
        gx,
        gy,
        z: 0,
        kind: isCenterRune ? "rune" : isDifficult ? "hazard" : isCracked ? "cracked" : "floor",
        walkable: true,
        opaque: false,
        difficult: isDifficult,
        cover: "none",
      });
    }
  }

  // Place corner braziers for warm amber lighting
  const brazierCoords = [
    { gx: 1, gy: 1 },
    { gx: width - 2, gy: 1 },
    { gx: 1, gy: height - 2 },
    { gx: width - 2, gy: height - 2 },
  ];
  for (const bc of brazierCoords) {
    const t = getTile(bc.gx, bc.gy);
    if (t) {
      t.kind = "brazier";
      t.walkable = false;
      t.opaque = false;
      t.cover = "half";
    }
  }

  // Place tactical cover pillars symmetrically
  const playerSpawn = { gx: 1, gy: height - 3 };
  const centerX = Math.floor(width / 2);
  const centerY = Math.floor(height / 2);

  if (isShrineFloor) {
    const shrine = getTile(centerX, centerY);
    if (shrine) {
      shrine.kind = "shrine";
      shrine.walkable = false;
      shrine.opaque = false;
      shrine.cover = "half";
    }
  }

  const pillarCandidates = isBossFloor
    ? [
        { gx: 3, gy: 3 },
        { gx: width - 4, gy: 3 },
        { gx: 3, gy: height - 4 },
        { gx: width - 4, gy: height - 4 },
      ]
    : [
        { gx: 3, gy: 3 },
        { gx: width - 4, gy: height - 4 },
        { gx: width - 4, gy: 3 },
        { gx: 3, gy: height - 4 },
      ];

  const pillarCount = isBossFloor ? 4 : rng.int(2, 4);
  for (let i = 0; i < pillarCount && i < pillarCandidates.length; i++) {
    const p = pillarCandidates[i];
    if (p.gx === playerSpawn.gx && p.gy === playerSpawn.gy) continue;
    const t = getTile(p.gx, p.gy);
    if (t && t.walkable) {
      t.kind = "pillar";
      t.walkable = false;
      t.opaque = true;
      t.cover = "half";
    }
  }

  // Spawn scaled enemies (far from playerSpawn)
  const spawnRng = createRng(subSeed(runSeed, `spawn:${floorNumber}`));
  const enemies: Actor[] = [];
  const scaleFactor = 1 + (floorNumber - 1) * 0.14;

  const isFree = (gx: number, gy: number) => {
    const t = getTile(gx, gy);
    if (!t || !t.walkable) return false;
    if (gx === playerSpawn.gx && gy === playerSpawn.gy) return false;
    if (enemies.some((e) => e.gx === gx && e.gy === gy)) return false;
    return true;
  };

  const makeEnemy = (
    archId: EnemyArchetypeId,
    gx: number,
    gy: number,
    idx: number
  ): Actor => {
    const arch = ENEMIES[archId];
    const scaledHp = Math.round(arch.baseHp * scaleFactor);
    const scaledDmgBonus = Math.floor((floorNumber - 1) / 3);
    return {
      id: `${archId}_${floorNumber}_${idx}`,
      name: arch.name,
      team: "enemy",
      enemyId: archId,
      spriteKey: arch.spriteKey,
      isBoss: arch.isBoss,
      gx,
      gy,
      facing: "left",
      level: Math.max(1, Math.ceil(floorNumber / 2)),
      hp: scaledHp,
      maxHp: scaledHp,
      tempHp: 0,
      ac: arch.baseAc + Math.floor((floorNumber - 1) / 6),
      speedFt: arch.speedFt,
      stats: { ...arch.stats },
      primaryAbility: arch.primaryAbility,
      initiative: 0,
      budget: {
        movementRemainingFt: arch.speedFt,
        actionUsed: false,
        bonusActionUsed: false,
        reactionUsed: false,
        freeObjectInteractionUsed: false,
        leveledSpellSlotCastThisTurn: false,
      },
      spellSlots: arch.isBoss ? 3 : 0,
      maxSpellSlots: arch.isBoss ? 3 : 0,
      hitDice: 0,
      maxHitDice: 0,
      attackBonusMod: Math.floor((floorNumber - 1) / 4),
      damageBonusMod: scaledDmgBonus,
      spellDcMod: Math.floor((floorNumber - 1) / 4),
      critThreshold: 20,
      conditions: [],
      resistances: [...(arch.resistances ?? [])],
      vulnerabilities: [...(arch.vulnerabilities ?? [])],
      immunities: [...(arch.immunities ?? [])],
      abilities: [],
      cooldowns: {},
      unlockedSkills: [],
      boons: [],
      gold: arch.goldValue + floorNumber * 4,
      xp: arch.xpValue + floorNumber * 8,
      skillPoints: 0,
      alive: true,
    };
  };

  const validSpots = tiles.filter(
    (t) =>
      t.walkable &&
      Math.max(Math.abs(t.gx - playerSpawn.gx), Math.abs(t.gy - playerSpawn.gy)) >=
        (isBossFloor ? 5 : 4)
  );
  const shuffledSpots = spawnRng.shuffle(validSpots);

  if (isBossFloor) {
    const bossSpot = getTile(width - 3, 2) && isFree(width - 3, 2)
      ? { gx: width - 3, gy: 2 }
      : shuffledSpots[0];
    if (bossSpot) {
      enemies.push(makeEnemy("boss_warden", bossSpot.gx, bossSpot.gy, 0));
    }
    const adds: EnemyArchetypeId[] = ["skeleton", "cultist"];
    let idx = 1;
    for (const addId of adds) {
      const spot = shuffledSpots.find((s) => isFree(s.gx, s.gy));
      if (spot) {
        enemies.push(makeEnemy(addId, spot.gx, spot.gy, idx++));
      }
    }
  } else {
    const count = Math.min(5, 2 + Math.floor((floorNumber + 1) / 2));
    const pool: EnemyArchetypeId[] =
      floorNumber === 1
        ? ["skeleton", "skeleton", "goblin"]
        : floorNumber === 2
          ? ["skeleton", "goblin", "cultist"]
          : ["skeleton", "goblin", "cultist", "golem"];

    for (let i = 0; i < count; i++) {
      const spot = shuffledSpots.find((s) => isFree(s.gx, s.gy));
      if (!spot) break;
      const archId = spawnRng.pick(pool);
      enemies.push(makeEnemy(archId, spot.gx, spot.gy, i));
    }
  }

  return {
    floor: {
      floorNumber,
      isBossFloor,
      isShrineFloor,
      biomeName,
      width,
      height,
      tiles,
    },
    enemies,
    playerSpawn,
  };
}
