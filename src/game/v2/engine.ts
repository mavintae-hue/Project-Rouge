/**
 * Pure TypeScript Project-Rouge v2 Game Engine.
 * Supports: 3-hero party, Hex open-world exploration, Pokemon-style random encounters,
 * fixed standing packs with Level/Difficulty, Bonfire Rest (respawns monsters) & Study,
 * Souls-like Soul Pile corpse run, NPC side quests & recruitment, Lv 1-20 progression,
 * 28 D&D spells, and seamless on-map Hex tactics.
 */

import {
  maxSpellSlotsForClassLevel,
  profBonusForLevel,
  V2_CLASSES,
  xpForNextLevel,
} from "./classes";
import { hexDistance, hexKey, hexNeighbors } from "./hex";
import { ITEMS } from "./items";
import { MONSTERS } from "./monsters";
import { maxSpellLevelForHeroLevel, SPELLS } from "./spells";
import { createInitialFloors, QUESTS } from "./worldMaps";
import {
  ClassId,
  CombatEnemy,
  FloatingEvent,
  FloorDef,
  HeroMember,
  HexTile,
  MonsterId,
  OverworldPack,
  WorldState,
} from "./types";

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function roll(count: number, sides: number): number {
  let total = 0;
  for (let i = 0; i < count; i++) {
    total += 1 + Math.floor(Math.random() * sides);
  }
  return total;
}

function addLog(state: WorldState, msg: string): void {
  state.log = [...state.log.slice(-24), msg];
}

export function getCurrentFloor(state: WorldState): FloorDef {
  return state.floors.find((f) => f.floor === state.floorNumber) ?? state.floors[0];
}

export function getTileAt(floor: FloorDef, q: number, r: number): HexTile | undefined {
  return floor.tiles.find((t) => t.q === q && t.r === r);
}

export function getPartyAvgLevel(state: WorldState): number {
  if (state.party.length === 0) return 1;
  const sum = state.party.reduce((acc, h) => acc + h.level, 0);
  return Math.max(1, Math.round(sum / state.party.length));
}

export function createHero(classId: ClassId, q: number, r: number, id: string): HeroMember {
  const cls = V2_CLASSES[classId];
  return {
    id,
    name: cls.name,
    classId,
    spriteKey: cls.spriteKey,
    level: 1,
    xp: 0,
    hp: cls.baseHp,
    maxHp: cls.baseHp,
    tempHp: 0,
    ac: cls.baseAc,
    moveHex: cls.moveHex,
    q,
    r,
    facing: "right",
    spellSlots: maxSpellSlotsForClassLevel(cls, 1),
    maxSpellSlots: maxSpellSlotsForClassLevel(cls, 1),
    knownSpells: [...cls.startingSpells],
    preparedSpells: [...cls.startingSpells],
    statuses: [],
    alive: true,
    movesLeft: cls.moveHex,
    actionUsed: false,
    bonusUsed: false,
  };
}

export function createInitialWorld(leaderClass: ClassId): WorldState {
  const floors = createInitialFloors();
  const f1 = floors[0];
  const leader = createHero(leaderClass, f1.startCoord.q, f1.startCoord.r, "hero_1");

  const quests: WorldState["quests"] = {};
  for (const qId of Object.keys(QUESTS)) {
    quests[qId] = { questId: qId, status: "available", progress: 0 };
  }

  return {
    phase: "playing",
    floorNumber: 1,
    floors,
    party: [leader],
    partyTrail: [{ q: f1.startCoord.q, r: f1.startCoord.r }],
    gold: 40,
    inventory: [
      { itemId: "potion_healing", qty: 3 },
      { itemId: "ether_vial", qty: 1 },
    ],
    dangerGauge: 0,
    lastBonfire: { floor: 1, q: f1.bonfireCoord.q, r: f1.bonfireCoord.r },
    soulPile: null,
    bossesDefeated: [],
    quests,
    combat: null,
    modal: null,
    log: [
      "Welcome to Whispering Wilds (Lv. 1–6). Visit Captain Rowan beside the Bonfire to recruit up to 2 allies!",
    ],
    openedChests: [],
    muted: false,
  };
}

export function addItemToInventory(state: WorldState, itemId: string, qty = 1): void {
  const existing = state.inventory.find((i) => i.itemId === itemId);
  if (existing) existing.qty += qty;
  else state.inventory.push({ itemId, qty });
}

export function removeItemFromInventory(state: WorldState, itemId: string, qty = 1): boolean {
  const existing = state.inventory.find((i) => i.itemId === itemId);
  if (!existing || existing.qty < qty) return false;
  existing.qty -= qty;
  state.inventory = state.inventory.filter((i) => i.qty > 0);
  return true;
}

export function getHeroBonusStats(hero: HeroMember): { atk: number; dmg: number; ac: number; hp: number } {
  let atk = 0;
  let dmg = 0;
  let ac = 0;
  let hp = 0;
  for (const itemId of [hero.equippedWeaponId, hero.equippedArmorId, hero.equippedRelicId]) {
    if (!itemId) continue;
    const it = ITEMS[itemId];
    if (!it) continue;
    atk += it.bonusAtk ?? 0;
    dmg += it.bonusDmg ?? 0;
    ac += it.bonusAc ?? 0;
    hp += it.bonusHp ?? 0;
  }
  return { atk, dmg, ac, hp };
}

export function getHeroEffectiveMaxHp(hero: HeroMember): number {
  return hero.maxHp + getHeroBonusStats(hero).hp;
}

export function getHeroEffectiveAc(hero: HeroMember): number {
  const shielded = hero.statuses.some((s) => s.id === "Shielded") ? 4 : 0;
  return hero.ac + getHeroBonusStats(hero).ac + shielded;
}

function grantHeroXp(state: WorldState, hero: HeroMember, amount: number, events: FloatingEvent[]): void {
  if (hero.level >= 20) return;
  hero.xp += amount;
  const cls = V2_CLASSES[hero.classId];
  while (hero.level < 20 && hero.xp >= xpForNextLevel(hero.level)) {
    hero.xp -= xpForNextLevel(hero.level);
    hero.level += 1;
    hero.maxHp += cls.hpPerLevel;
    hero.hp = getHeroEffectiveMaxHp(hero);
    hero.maxSpellSlots = maxSpellSlotsForClassLevel(cls, hero.level);
    hero.spellSlots = hero.maxSpellSlots;

    // Auto-unlock tradition spells appropriate for new level
    const maxSL = maxSpellLevelForHeroLevel(hero.level);
    for (const sp of Object.values(SPELLS)) {
      if (
        sp.level <= maxSL &&
        cls.traditions.includes(sp.tradition) &&
        !hero.knownSpells.includes(sp.id)
      ) {
        hero.knownSpells.push(sp.id);
        if (hero.preparedSpells.length < 6) hero.preparedSpells.push(sp.id);
        break;
      }
    }

    events.push({
      type: "levelup",
      q: hero.q,
      r: hero.r,
      text: `LV.${hero.level}!`,
      color: 0xfde047,
    });
    addLog(state, `${hero.name} reached Level ${hero.level}! (+${cls.hpPerLevel} HP, Spell Slots ${hero.maxSpellSlots})`);
  }
}

export function recruitAlly(prev: WorldState, classId: ClassId): WorldState {
  const state = clone(prev);
  if (state.party.length >= 3) {
    addLog(state, "Party is full (max 3 heroes).");
    return state;
  }
  const leader = state.party[0];
  const newHero = createHero(classId, leader.q, leader.r, `hero_${Date.now()}_${state.party.length + 1}`);
  // Match leader level slightly so recruits feel instantly impactful
  const targetLv = Math.max(1, leader.level - 1);
  if (targetLv > 1) {
    const cls = V2_CLASSES[classId];
    newHero.level = targetLv;
    newHero.maxHp = cls.baseHp + (targetLv - 1) * cls.hpPerLevel;
    newHero.hp = newHero.maxHp;
    newHero.maxSpellSlots = maxSpellSlotsForClassLevel(cls, targetLv);
    newHero.spellSlots = newHero.maxSpellSlots;
  }
  state.party.push(newHero);
  addLog(state, `${newHero.name} joined your party! (${state.party.length}/3)`);
  return state;
}

export function isOverworldWalkable(state: WorldState, q: number, r: number): boolean {
  const floor = getCurrentFloor(state);
  const t = getTileAt(floor, q, r);
  if (!t || !t.walkable) return false;
  return true;
}

/**
 * Step the 3-hero party chain onto an adjacent (or path-stepped) hex while roaming.
 * Triggers Soul Pile reclaim, chests, NPC talk, Bonfire, Boss Gate, Fixed & Random Encounters!
 */
export function stepPartyTo(
  prev: WorldState,
  targetQ: number,
  targetR: number
): { state: WorldState; events: FloatingEvent[] } {
  const state = clone(prev);
  const events: FloatingEvent[] = [];
  if (state.combat || state.modal) return { state, events };

  const floor = getCurrentFloor(state);
  const tile = getTileAt(floor, targetQ, targetR);
  if (!tile || !tile.walkable) return { state, events };

  const leader = state.party[0];
  if (leader.q === targetQ && leader.r === targetR) {
    // Clicking own tile or Bonfire directly opens Bonfire
    if (tile.terrain === "bonfire") {
      state.modal = { type: "bonfire", tab: "rest" };
    }
    return { state, events };
  }

  // Push leader's old position into trail so allies follow like Octopath Traveler
  const oldLead = { q: leader.q, r: leader.r };
  if (targetQ > leader.q) leader.facing = "right";
  else if (targetQ < leader.q) leader.facing = "left";

  leader.q = targetQ;
  leader.r = targetR;
  state.partyTrail = [oldLead, ...state.partyTrail].slice(0, 6);

  // Move trailing companions smoothly behind leader
  for (let i = 1; i < state.party.length; i++) {
    const slot = state.partyTrail[i - 1] ?? oldLead;
    if (slot.q > state.party[i].q) state.party[i].facing = "right";
    else if (slot.q < state.party[i].q) state.party[i].facing = "left";
    state.party[i].q = slot.q;
    state.party[i].r = slot.r;
  }

  // Reclaim Soul Pile if standing on it!
  if (
    state.soulPile &&
    state.soulPile.floor === floor.floor &&
    state.soulPile.q === targetQ &&
    state.soulPile.r === targetR
  ) {
    state.gold += state.soulPile.gold;
    for (const entry of state.soulPile.inventory) {
      addItemToInventory(state, entry.itemId, entry.qty);
    }
    events.push({ type: "loot", q: targetQ, r: targetR, text: "SOUL RECLAIMED!", color: 0xfde047 });
    addLog(state, `Reclaimed Soul Pile: +${state.soulPile.gold}g and all dropped items!`);
    state.soulPile = null;
  }

  // Open treasure chest
  const chestKey = `${floor.floor}:${targetQ},${targetR}`;
  if (tile.terrain === "chest" && !state.openedChests.includes(chestKey)) {
    state.openedChests.push(chestKey);
    const goldFound = 45 + floor.floor * 40;
    state.gold += goldFound;
    const rewardId =
      floor.floor === 1 ? "potion_greater" : floor.floor === 2 ? "crypt_blade" : "titan_plate";
    addItemToInventory(state, rewardId, 1);
    events.push({ type: "loot", q: targetQ, r: targetR, text: `+${goldFound}g`, color: 0xfbbf24 });
    addLog(state, `Opened ${tile.label ?? "Chest"}: +${goldFound}g & ${ITEMS[rewardId].name}!`);
    return { state, events };
  }

  // Bonfire interaction
  if (tile.terrain === "bonfire") {
    state.lastBonfire = { floor: floor.floor, q: targetQ, r: targetR };
    state.modal = { type: "bonfire", tab: "rest" };
    return { state, events };
  }

  // NPC interaction
  const npc = floor.npcs.find((n) => n.q === targetQ && n.r === targetR);
  if (npc) {
    state.modal = { type: "npc", npcId: npc.id };
    return { state, events };
  }

  // Floor Gate transition (requires Floor Boss defeated!)
  if (tile.terrain === "gate_sealed" || tile.terrain === "gate_open") {
    if (!state.bossesDefeated.includes(floor.floor)) {
      addLog(state, "The gate is sealed! Defeat this floor's Boss to proceed.");
      events.push({ type: "info", q: targetQ, r: targetR, text: "BOSS SEALED", color: 0xd946ef });
      return { state, events };
    }
    if (floor.floor >= 3) {
      state.modal = { type: "victory" };
      return { state, events };
    }
    const nextFloor = state.floors.find((f) => f.floor === floor.floor + 1);
    if (nextFloor) {
      state.floorNumber = nextFloor.floor;
      state.dangerGauge = 0;
      state.lastBonfire = {
        floor: nextFloor.floor,
        q: nextFloor.bonfireCoord.q,
        r: nextFloor.bonfireCoord.r,
      };
      for (const h of state.party) {
        h.q = nextFloor.startCoord.q;
        h.r = nextFloor.startCoord.r;
      }
      state.partyTrail = [{ ...nextFloor.startCoord }];
      addLog(state, `Entered Floor ${nextFloor.floor}: ${nextFloor.name} (${nextFloor.levelRange})!`);
      return { state, events };
    }
  }

  // Check fixed standing monster packs
  const pack = floor.packs.find(
    (p) => !p.defeated && hexDistance({ q: targetQ, r: targetR }, { q: p.q, r: p.r }) <= p.aggroRadius
  );
  if (pack) {
    startFixedEncounter(state, pack, events);
    return { state, events };
  }

  // Pokemon-style random encounter Danger Gauge on wild hexes
  if (tile.encounterZone) {
    state.dangerGauge = Math.min(100, state.dangerGauge + 18 + Math.floor(Math.random() * 14));
    if (state.dangerGauge >= 100) {
      state.dangerGauge = 0;
      startRandomEncounter(state, floor, events);
    }
  } else if (tile.terrain === "road" || tile.terrain === "stone") {
    state.dangerGauge = Math.max(0, state.dangerGauge - 8);
  }

  return { state, events };
}

function buildCombatEnemies(
  floor: FloorDef,
  centerQ: number,
  centerR: number,
  memberIds: MonsterId[],
  packLevel: number
): CombatEnemy[] {
  const spots = [
    { q: centerQ, r: centerR },
    ...hexNeighbors({ q: centerQ, r: centerR }).filter((c) => {
      const t = getTileAt(floor, c.q, c.r);
      return t && t.walkable;
    }),
  ];

  return memberIds.map((mId, i) => {
    const arch = MONSTERS[mId];
    const scale = Math.max(0.85, packLevel / Math.max(1, arch.baseLevel));
    const maxHp = Math.round(arch.baseHp * scale);
    const spot = spots[i % spots.length];
    return {
      id: `${mId}_${Date.now()}_${i}`,
      monsterId: mId,
      name: arch.name,
      spriteKey: arch.spriteKey,
      level: arch.isBoss ? arch.baseLevel : packLevel,
      hp: maxHp,
      maxHp,
      ac: arch.baseAc + Math.floor((packLevel - arch.baseLevel) / 4),
      moveHex: arch.moveHex,
      q: spot.q,
      r: spot.r,
      facing: "left",
      isBoss: arch.isBoss,
      statuses: [],
      alive: true,
    };
  });
}

function spreadPartyForCombat(state: WorldState, floor: FloorDef, enemyCenter: { q: number; r: number }): void {
  const leader = state.party[0];
  const candidates = [
    { q: leader.q, r: leader.r },
    ...hexNeighbors({ q: leader.q, r: leader.r }).filter((c) => {
      const t = getTileAt(floor, c.q, c.r);
      return t && t.walkable && hexDistance(c, enemyCenter) >= 1;
    }),
  ];

  for (let i = 0; i < state.party.length; i++) {
    const h = state.party[i];
    const c = candidates[i] ?? { q: leader.q, r: leader.r };
    h.q = c.q;
    h.r = c.r;
    h.facing = enemyCenter.q >= h.q ? "right" : "left";
    h.movesLeft = h.moveHex;
    h.actionUsed = false;
    h.bonusUsed = false;
  }
}

function startFixedEncounter(state: WorldState, pack: OverworldPack, events: FloatingEvent[]): void {
  const floor = getCurrentFloor(state);
  spreadPartyForCombat(state, floor, { q: pack.q, r: pack.r });
  const enemies = buildCombatEnemies(floor, pack.q, pack.r, pack.members, pack.level);
  state.combat = {
    active: true,
    packId: pack.id,
    isBoss: pack.isBoss,
    label: pack.isBoss ? `BOSS: ${pack.name}` : `${pack.name} (Lv.${pack.level})`,
    enemies,
    turnPhase: "player",
    round: 1,
    activeHeroId: state.party.find((h) => h.alive)?.id ?? state.party[0].id,
    selectedAction: "attack",
  };
  events.push({
    type: "info",
    q: pack.q,
    r: pack.r,
    text: pack.isBoss ? "BOSS FIGHT!" : "ENGAGED!",
    color: pack.isBoss ? 0xd946ef : 0xf87171,
  });
  addLog(state, `Combat started: ${state.combat.label}!`);
}

function startRandomEncounter(state: WorldState, floor: FloorDef, events: FloatingEvent[]): void {
  const leader = state.party[0];
  const nbs = hexNeighbors({ q: leader.q, r: leader.r }).filter((c) => {
    const t = getTileAt(floor, c.q, c.r);
    return t && t.walkable;
  });
  const spawnHex = nbs[0] ?? { q: leader.q + 1, r: leader.r };
  const lv =
    floor.randomLevelMin +
    Math.floor(Math.random() * (floor.randomLevelMax - floor.randomLevelMin + 1));
  const count = state.party.length >= 2 ? 2 : 1;
  const members: MonsterId[] = [];
  for (let i = 0; i < count; i++) {
    members.push(floor.randomPool[Math.floor(Math.random() * floor.randomPool.length)]);
  }
  spreadPartyForCombat(state, floor, spawnHex);
  const enemies = buildCombatEnemies(floor, spawnHex.q, spawnHex.r, members, lv);
  state.combat = {
    active: true,
    label: `Wild Ambush (Lv.${lv})`,
    enemies,
    turnPhase: "player",
    round: 1,
    activeHeroId: state.party.find((h) => h.alive)?.id ?? state.party[0].id,
    selectedAction: "attack",
  };
  events.push({ type: "info", q: leader.q, r: leader.r, text: "AMBUSH!", color: 0xf59e0b });
  addLog(state, `Wild ambush! ${enemies.map((e) => e.name).join(" & ")} appeared!`);
}

export function combatHeroMove(
  prev: WorldState,
  heroId: string,
  q: number,
  r: number
): { state: WorldState; events: FloatingEvent[] } {
  const state = clone(prev);
  const events: FloatingEvent[] = [];
  if (!state.combat || state.combat.turnPhase !== "player") return { state, events };
  const hero = state.party.find((h) => h.id === heroId && h.alive);
  if (!hero) return { state, events };
  const floor = getCurrentFloor(state);
  const tile = getTileAt(floor, q, r);
  if (!tile || !tile.walkable) return { state, events };

  const occupied =
    state.party.some((h) => h.alive && h.id !== hero.id && h.q === q && h.r === r) ||
    state.combat.enemies.some((e) => e.alive && e.q === q && e.r === r);
  if (occupied) return { state, events };

  const dist = hexDistance({ q: hero.q, r: hero.r }, { q, r });
  if (dist === 0 || dist > hero.movesLeft) return { state, events };

  hero.facing = q >= hero.q ? "right" : "left";
  hero.q = q;
  hero.r = r;
  hero.movesLeft -= dist;
  return { state, events };
}

function handleEnemyKilled(state: WorldState, enemy: CombatEnemy, events: FloatingEvent[]): void {
  const arch = MONSTERS[enemy.monsterId];
  state.gold += arch.goldValue + enemy.level * 6;
  const xpShare = Math.round((arch.xpValue + enemy.level * 12) / Math.max(1, state.party.filter((h) => h.alive).length));
  for (const h of state.party) {
    if (h.alive) grantHeroXp(state, h, xpShare, events);
  }
  // Loot drop chance
  if (arch.drops && arch.drops.length > 0 && (arch.isBoss || Math.random() < 0.45)) {
    const dropId = arch.drops[Math.floor(Math.random() * arch.drops.length)];
    addItemToInventory(state, dropId, 1);
    events.push({ type: "loot", q: enemy.q, r: enemy.r, text: ITEMS[dropId].name, color: 0x38bdf8 });
    addLog(state, `${enemy.name} dropped ${ITEMS[dropId].name}!`);
  }
  // Side quest tracking
  for (const qProg of Object.values(state.quests)) {
    if (qProg.status !== "active") continue;
    const qDef = QUESTS[qProg.questId];
    if (qDef?.targetMonsterFamily === arch.family) {
      qProg.progress += 1;
      if (qProg.progress >= qDef.targetCount) {
        qProg.status = "ready";
        addLog(state, `Quest ready to turn in: ${qDef.title}!`);
      }
    }
  }
}

function checkCombatVictory(state: WorldState, events: FloatingEvent[]): void {
  if (!state.combat) return;
  const remaining = state.combat.enemies.filter((e) => e.alive);
  if (remaining.length > 0) return;

  const floor = getCurrentFloor(state);
  if (state.combat.packId) {
    const pack = floor.packs.find((p) => p.id === state.combat!.packId);
    if (pack) {
      pack.defeated = true;
      if (pack.isBoss) {
        if (!state.bossesDefeated.includes(floor.floor)) {
          state.bossesDefeated.push(floor.floor);
        }
        const gateTile = floor.tiles.find((t) => t.q === floor.gateCoord.q && t.r === floor.gateCoord.r);
        if (gateTile) gateTile.terrain = "gate_open";
        if (floor.floor === 3) {
          state.combat = null;
          state.modal = { type: "victory" };
          return;
        }
        addLog(state, `BOSS DEFEATED! The gate to Floor ${floor.floor + 1} is now OPEN!`);
      }
    }
  }

  addLog(state, `Victory! Cleared ${state.combat.label}.`);
  state.combat = null;
  events.push({ type: "info", q: state.party[0].q, r: state.party[0].r, text: "VICTORY!", color: 0x4ade80 });
}

export function combatHeroAct(
  prev: WorldState,
  heroId: string,
  targetQ: number,
  targetR: number
): { state: WorldState; events: FloatingEvent[] } {
  const state = clone(prev);
  const events: FloatingEvent[] = [];
  if (!state.combat || state.combat.turnPhase !== "player") return { state, events };
  const hero = state.party.find((h) => h.id === heroId && h.alive);
  if (!hero || hero.actionUsed) return { state, events };

  const cls = V2_CLASSES[hero.classId];
  const bonus = getHeroBonusStats(hero);
  const action = state.combat.selectedAction;

  // BASIC ATTACK
  if (action === "attack") {
    const target = state.combat.enemies.find((e) => e.alive && e.q === targetQ && e.r === targetR);
    if (!target) return { state, events };
    const dist = hexDistance({ q: hero.q, r: hero.r }, { q: target.q, r: target.r });
    if (dist > cls.basicAttackRange) {
      addLog(state, `Target out of range (${cls.basicAttackRange} hex). Move closer!`);
      return { state, events };
    }
    hero.actionUsed = true;
    hero.facing = target.q >= hero.q ? "right" : "left";

    const d20 = roll(1, 20);
    const atkBonus = profBonusForLevel(hero.level) + Math.floor(hero.level / 3) + bonus.atk;
    const isCrit = d20 === 20;
    const hit = d20 !== 1 && (isCrit || d20 + atkBonus >= target.ac);

    if (!hit) {
      events.push({ type: "miss", q: target.q, r: target.r, text: "MISS", color: 0xcbd5e1 });
      addLog(state, `${hero.name} misses ${target.name} (${d20}+${atkBonus} vs AC ${target.ac}).`);
    } else {
      const diceMult = isCrit ? 2 : 1;
      const dmg =
        roll(cls.basicDamageDice.count * diceMult, cls.basicDamageDice.sides) +
        Math.floor(hero.level * 1.1) +
        bonus.dmg;
      target.hp = Math.max(0, target.hp - dmg);
      events.push({
        type: "damage",
        q: target.q,
        r: target.r,
        text: isCrit ? `CRIT -${dmg}!` : `-${dmg}`,
        color: isCrit ? 0xfde047 : 0xf87171,
        isCrit,
      });
      addLog(state, `${hero.name} hits ${target.name} for ${dmg} ${cls.basicDamageType}${isCrit ? " (CRIT!)" : ""}.`);
      if (target.hp <= 0) {
        target.alive = false;
        handleEnemyKilled(state, target, events);
      }
    }
    checkCombatVictory(state, events);
    return { state, events };
  }

  // SPELL CAST
  if (typeof action === "object" && "spellId" in action) {
    const sp = SPELLS[action.spellId];
    if (!sp) return { state, events };
    if (hero.spellSlots < sp.slotCost) {
      addLog(state, `Not enough Spell Slots for ${sp.name}.`);
      return { state, events };
    }
    const dist = hexDistance({ q: hero.q, r: hero.r }, { q: targetQ, r: targetR });
    if (sp.targetType !== "self" && dist > sp.rangeHex) {
      addLog(state, `${sp.name} out of range (${sp.rangeHex} hex).`);
      return { state, events };
    }

    hero.actionUsed = true;
    hero.spellSlots -= sp.slotCost;

    if (sp.teleport) {
      const floor = getCurrentFloor(state);
      const t = getTileAt(floor, targetQ, targetR);
      if (t && t.walkable) {
        hero.q = targetQ;
        hero.r = targetR;
        events.push({ type: "info", q: targetQ, r: targetR, text: "BLINK!", color: 0x38bdf8 });
        addLog(state, `${hero.name} casts Misty Step.`);
      }
      return { state, events };
    }

    if (sp.targetType === "self" || sp.targetType === "ally") {
      const ally =
        sp.targetType === "self"
          ? hero
          : state.party.find((h) => h.q === targetQ && h.r === targetR) ?? hero;
      if (sp.revive && !ally.alive) {
        ally.alive = true;
        ally.hp = 1;
      }
      if (sp.healDice) {
        const heal = roll(sp.healDice.count, sp.healDice.sides) + hero.level * 2;
        ally.hp = Math.min(getHeroEffectiveMaxHp(ally), ally.hp + heal);
        events.push({ type: "heal", q: ally.q, r: ally.r, text: `+${heal}`, color: 0x4ade80 });
        addLog(state, `${hero.name} casts ${sp.name} on ${ally.name} (+${heal} HP).`);
      }
      if (sp.tempHp) {
        ally.tempHp = Math.max(ally.tempHp, sp.tempHp + hero.level);
        events.push({ type: "heal", q: ally.q, r: ally.r, text: `+${sp.tempHp} TMP`, color: 0x38bdf8 });
      }
      if (sp.status) {
        ally.statuses = [...ally.statuses.filter((s) => s.id !== sp.status), { id: sp.status, turns: sp.statusTurns ?? 2 }];
      }
      return { state, events };
    }

    // Offensive single-target or AoE spell
    events.push({ type: "aoe", q: targetQ, r: targetR, text: sp.name.toUpperCase(), color: 0xf59e0b });
    const targets = state.combat.enemies.filter(
      (e) => e.alive && hexDistance({ q: e.q, r: e.r }, { q: targetQ, r: targetR }) <= sp.aoeRadius
    );
    const dmgBase = sp.damageDice
      ? roll(sp.damageDice.count, sp.damageDice.sides) + Math.floor(hero.level * 1.4) + bonus.dmg
      : 0;
    for (const foe of targets) {
      foe.hp = Math.max(0, foe.hp - dmgBase);
      events.push({ type: "damage", q: foe.q, r: foe.r, text: `-${dmgBase}`, color: 0xf59e0b });
      if (sp.status) {
        foe.statuses = [...foe.statuses.filter((s) => s.id !== sp.status), { id: sp.status, turns: sp.statusTurns ?? 2 }];
      }
      if (foe.hp <= 0) {
        foe.alive = false;
        handleEnemyKilled(state, foe, events);
      }
    }
    addLog(state, `${hero.name} casts ${sp.name} hitting ${targets.length} foe(s) for ${dmgBase} ${sp.damageType ?? "magic"}!`);
    checkCombatVictory(state, events);
    return { state, events };
  }

  return { state, events };
}

export function endCombatTurn(prev: WorldState): { state: WorldState; events: FloatingEvent[] } {
  const state = clone(prev);
  const events: FloatingEvent[] = [];
  if (!state.combat) return { state, events };

  const floor = getCurrentFloor(state);
  const aliveHeroes = () => state.party.filter((h) => h.alive);

  // Run every alive enemy turn
  for (const enemy of state.combat.enemies) {
    if (!enemy.alive) continue;
    const targets = aliveHeroes();
    if (targets.length === 0) break;

    // Burning/Poison tick
    if (enemy.statuses.some((s) => s.id === "Burning" || s.id === "Poisoned")) {
      const dot = 4 + Math.floor(enemy.level * 0.8);
      enemy.hp = Math.max(0, enemy.hp - dot);
      events.push({ type: "damage", q: enemy.q, r: enemy.r, text: `-${dot}`, color: 0xf97316 });
      if (enemy.hp <= 0) {
        enemy.alive = false;
        handleEnemyKilled(state, enemy, events);
        continue;
      }
    }

    // Stunned / Paralyzed skip turn
    if (enemy.statuses.some((s) => s.id === "Stunned" || s.id === "Paralyzed")) {
      events.push({ type: "info", q: enemy.q, r: enemy.r, text: "STUNNED", color: 0xfde047 });
      enemy.statuses = enemy.statuses
        .map((s) => ({ ...s, turns: s.turns - 1 }))
        .filter((s) => s.turns > 0);
      continue;
    }

    enemy.statuses = enemy.statuses
      .map((s) => ({ ...s, turns: s.turns - 1 }))
      .filter((s) => s.turns > 0);

    // Closest hero
    let target = targets[0];
    let bestD = hexDistance({ q: enemy.q, r: enemy.r }, { q: target.q, r: target.r });
    for (const h of targets) {
      const d = hexDistance({ q: enemy.q, r: enemy.r }, { q: h.q, r: h.r });
      if (d < bestD) {
        bestD = d;
        target = h;
      }
    }

    const arch = MONSTERS[enemy.monsterId];
    // Move closer if needed
    if (bestD > arch.attackRange) {
      for (let step = 0; step < enemy.moveHex; step++) {
        const nbs = hexNeighbors({ q: enemy.q, r: enemy.r }).filter((c) => {
          const t = getTileAt(floor, c.q, c.r);
          if (!t || !t.walkable) return false;
          if (state.party.some((h) => h.alive && h.q === c.q && h.r === c.r)) return false;
          if (state.combat!.enemies.some((e) => e.alive && e.id !== enemy.id && e.q === c.q && e.r === c.r)) return false;
          return true;
        });
        nbs.sort((a, b) => hexDistance(a, target) - hexDistance(b, target));
        if (nbs.length > 0 && hexDistance(nbs[0], target) < bestD) {
          enemy.facing = nbs[0].q >= enemy.q ? "right" : "left";
          enemy.q = nbs[0].q;
          enemy.r = nbs[0].r;
          bestD = hexDistance({ q: enemy.q, r: enemy.r }, { q: target.q, r: target.r });
          if (bestD <= arch.attackRange) break;
        } else {
          break;
        }
      }
    }

    if (bestD <= arch.attackRange) {
      const d20 = roll(1, 20);
      const atkBonus = profBonusForLevel(enemy.level) + Math.floor(enemy.level / 3);
      const heroAc = getHeroEffectiveAc(target);
      const hit = d20 !== 1 && (d20 === 20 || d20 + atkBonus >= heroAc);
      if (!hit) {
        events.push({ type: "miss", q: target.q, r: target.r, text: "MISS", color: 0xcbd5e1 });
      } else {
        const raw = roll(arch.damageDice.count, arch.damageDice.sides) + Math.floor(enemy.level * 0.9);
        const dmg = Math.max(1, raw);
        let rem = dmg;
        if (target.tempHp > 0) {
          const ab = Math.min(target.tempHp, rem);
          target.tempHp -= ab;
          rem -= ab;
        }
        target.hp = Math.max(0, target.hp - rem);
        events.push({ type: "damage", q: target.q, r: target.r, text: `-${dmg}`, color: 0xef4444 });
        addLog(state, `${enemy.name} hits ${target.name} for ${dmg} ${arch.damageType}.`);
        if (target.hp <= 0) {
          target.alive = false;
          addLog(state, `${target.name} has fallen!`);
        }
      }
    }
  }

  checkCombatVictory(state, events);
  if (!state.combat) return { state, events };

  // Check full party wipe -> Souls-like Corpse Run!
  if (aliveHeroes().length === 0) {
    const fallenAt = { floor: state.floorNumber, q: state.party[0].q, r: state.party[0].r };
    state.soulPile = {
      ...fallenAt,
      gold: state.gold,
      inventory: clone(state.inventory),
    };
    state.gold = 0;
    state.inventory = [];
    state.combat = null;
    state.modal = { type: "defeat" };
    addLog(state, "Your party fell! All carried items & gold dropped into a glowing Soul Pile.");
    return { state, events };
  }

  // Next player round
  state.combat.round += 1;
  state.combat.turnPhase = "player";
  for (const h of state.party) {
    h.movesLeft = h.moveHex;
    h.actionUsed = false;
    h.bonusUsed = false;
    h.statuses = h.statuses.map((s) => ({ ...s, turns: s.turns - 1 })).filter((s) => s.turns > 0);
  }
  state.combat.activeHeroId = aliveHeroes()[0].id;
  return { state, events };
}

export function respawnAtBonfire(prev: WorldState): WorldState {
  const state = clone(prev);
  state.floorNumber = state.lastBonfire.floor;
  state.modal = null;
  state.combat = null;
  state.dangerGauge = 0;
  for (const h of state.party) {
    h.alive = true;
    h.hp = getHeroEffectiveMaxHp(h);
    h.tempHp = 0;
    h.spellSlots = h.maxSpellSlots;
    h.q = state.lastBonfire.q;
    h.r = state.lastBonfire.r;
    h.statuses = [];
  }
  state.partyTrail = [{ q: state.lastBonfire.q, r: state.lastBonfire.r }];
  // Bonfire rest respawns non-boss monsters!
  respawnNonBossMonsters(state);
  addLog(state, "Awakened at the Bonfire. Levels & spells preserved — reclaim your Soul Pile!");
  return state;
}

export function respawnNonBossMonsters(state: WorldState): void {
  for (const fl of state.floors) {
    for (const p of fl.packs) {
      if (!p.isBoss) p.defeated = false;
    }
  }
}

export function restAtBonfire(prev: WorldState): WorldState {
  const state = clone(prev);
  for (const h of state.party) {
    h.alive = true;
    h.hp = getHeroEffectiveMaxHp(h);
    h.tempHp = 0;
    h.spellSlots = h.maxSpellSlots;
    h.statuses = [];
  }
  state.dangerGauge = 0;
  respawnNonBossMonsters(state);
  addLog(state, "Bonfire Rest: Party restored. Non-boss monsters have respawned across the realm.");
  return state;
}

export function useItemOnHero(prev: WorldState, itemId: string, heroId: string): WorldState {
  const state = clone(prev);
  const item = ITEMS[itemId];
  const hero = state.party.find((h) => h.id === heroId);
  if (!item || !hero) return state;

  if (item.kind === "consumable") {
    if (!removeItemFromInventory(state, itemId, 1)) return state;
    if (item.healHp) {
      hero.alive = true;
      hero.hp = Math.min(getHeroEffectiveMaxHp(hero), hero.hp + item.healHp);
      addLog(state, `${hero.name} drinks ${item.name} (+${item.healHp} HP).`);
    }
    if (item.restoreSlots) {
      hero.spellSlots = Math.min(hero.maxSpellSlots, hero.spellSlots + item.restoreSlots);
      addLog(state, `${hero.name} drinks ${item.name} (+${item.restoreSlots} Spell Slots).`);
    }
  } else if (item.kind === "scroll" && item.teachesSpellId) {
    if (!hero.knownSpells.includes(item.teachesSpellId)) {
      if (!removeItemFromInventory(state, itemId, 1)) return state;
      hero.knownSpells.push(item.teachesSpellId);
      if (hero.preparedSpells.length < 6) hero.preparedSpells.push(item.teachesSpellId);
      addLog(state, `${hero.name} studied ${item.name} and learned ${SPELLS[item.teachesSpellId].name}!`);
    }
  } else if (item.kind === "weapon") {
    hero.equippedWeaponId = itemId;
    addLog(state, `${hero.name} equipped ${item.name}.`);
  } else if (item.kind === "armor") {
    hero.equippedArmorId = itemId;
    addLog(state, `${hero.name} equipped ${item.name}.`);
  } else if (item.kind === "relic") {
    hero.equippedRelicId = itemId;
    addLog(state, `${hero.name} attuned ${item.name}.`);
  }
  return state;
}

export function togglePreparedSpell(prev: WorldState, heroId: string, spellId: string): WorldState {
  const state = clone(prev);
  const hero = state.party.find((h) => h.id === heroId);
  if (!hero) return state;
  if (!hero.knownSpells.includes(spellId)) return state;
  if (hero.preparedSpells.includes(spellId)) {
    if (hero.preparedSpells.length > 1) {
      hero.preparedSpells = hero.preparedSpells.filter((s) => s !== spellId);
    }
  } else if (hero.preparedSpells.length < 6) {
    hero.preparedSpells.push(spellId);
  }
  return state;
}

export function learnSpellAtBonfire(prev: WorldState, heroId: string, spellId: string): WorldState {
  const state = clone(prev);
  const hero = state.party.find((h) => h.id === heroId);
  const sp = SPELLS[spellId];
  if (!hero || !sp) return state;
  if (hero.knownSpells.includes(spellId)) return state;
  const maxSL = maxSpellLevelForHeroLevel(hero.level);
  if (sp.level > maxSL) return state;
  hero.knownSpells.push(spellId);
  if (hero.preparedSpells.length < 6) hero.preparedSpells.push(spellId);
  addLog(state, `${hero.name} studied ${sp.name} (Lv.${sp.level}) at the Bonfire!`);
  return state;
}

export function acceptOrCompleteQuest(prev: WorldState, questId: string): WorldState {
  const state = clone(prev);
  const qp = state.quests[questId];
  const qDef = QUESTS[questId];
  if (!qp || !qDef) return state;

  if (qp.status === "available") {
    qp.status = "active";
    addLog(state, `Quest accepted: ${qDef.title}!`);
  } else if (qp.status === "ready") {
    qp.status = "completed";
    state.gold += qDef.rewardGold;
    const events: FloatingEvent[] = [];
    for (const h of state.party) {
      grantHeroXp(state, h, Math.round(qDef.rewardXp / state.party.length), events);
    }
    if (qDef.rewardItemId) {
      addItemToInventory(state, qDef.rewardItemId, 1);
    }
    addLog(
      state,
      `Quest complete: ${qDef.title}! (+${qDef.rewardGold}g, +${qDef.rewardXp} XP${qDef.rewardItemId ? `, ${ITEMS[qDef.rewardItemId].name}` : ""})`
    );
  }
  return state;
}
