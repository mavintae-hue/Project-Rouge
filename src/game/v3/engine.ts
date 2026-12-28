/**
 * Project-Rouge v3 Engine:
 * - FREE-ROAMING Open World (continuous x,y — ZERO hexagons!) with Pokémon/Octopath trailing 3-hero chain
 * - Dedicated 8x6 Tactical Battlefield Map when combat starts (fixed packs or wild grass/mist/ash ambushes)
 * - Bonfire Rest (respawns non-boss monsters), Study (28 D&D spells Lv 0–9), Items/Gear/Scrolls
 * - Souls-like Corpse Run (Soul Pile drops at exact x,y on defeat)
 * - 6 Classes, up to 3-hero party, NPC Side Quests, Lv 1–20 scaling, Boss-gated 3-floor progression
 */

import {
  maxSpellSlotsForClassLevel,
  profBonusForLevel,
  V2_CLASSES,
  xpForNextLevel,
} from "../v2/classes";
import { ITEMS } from "../v2/items";
import { MONSTERS } from "../v2/monsters";
import { maxSpellLevelForHeroLevel, SPELLS } from "../v2/spells";
import {
  ClassId,
  HeroMember,
  InventoryEntry,
  MonsterId,
  QuestProgress,
} from "../v2/types";
import { QUESTS } from "../v2/worldMaps";
import { createOpenWorldFloors, OpenWorldFloor, WORLD_H, WORLD_W, WorldPack } from "./worldData";

export const BATTLE_COLS = 8;
export const BATTLE_ROWS = 6;

export interface BattleEnemy {
  id: string;
  monsterId: MonsterId;
  name: string;
  spriteKey: string;
  level: number;
  hp: number;
  maxHp: number;
  ac: number;
  moveTiles: number;
  gx: number;
  gy: number;
  facing: "left" | "right";
  isBoss?: boolean;
  statuses: Array<{ id: string; turns: number }>;
  alive: boolean;
}

export interface BattleHero extends HeroMember {
  gx: number;
  gy: number;
}

export interface BattleState {
  packId?: string;
  isBoss?: boolean;
  label: string;
  biome: "wilds" | "crypt" | "caldera";
  round: number;
  heroes: BattleHero[];
  enemies: BattleEnemy[];
  activeHeroId: string;
  selectedAction: "move" | "attack" | { spellId: string };
  pillars: Array<{ gx: number; gy: number }>;
}

export interface BattleFxEvent {
  type: "damage" | "heal" | "miss" | "aoe" | "loot" | "levelup" | "info";
  gx?: number;
  gy?: number;
  text: string;
  color: number;
  isCrit?: boolean;
}

export interface SoulPileV3 {
  floor: number;
  x: number;
  y: number;
  gold: number;
  inventory: InventoryEntry[];
}

export type V3Modal =
  | null
  | { type: "bonfire"; tab: "rest" | "study" | "items" }
  | { type: "npc"; npcId: string }
  | { type: "victory" }
  | { type: "defeat" };

export interface V3WorldState {
  mode: "overworld" | "battle";
  floorNumber: number;
  floors: OpenWorldFloor[];
  party: HeroMember[];
  leaderPos: { x: number; y: number; facing: "left" | "right" };
  trailHistory: Array<{ x: number; y: number; facing: "left" | "right" }>;
  gold: number;
  inventory: InventoryEntry[];
  dangerGauge: number; // 0..100 inside tall grass / mist / ash
  lastBonfire: { floor: number; x: number; y: number };
  soulPile: SoulPileV3 | null;
  bossesDefeated: number[];
  quests: Record<string, QuestProgress>;
  openedChests: string[];
  battle: BattleState | null;
  modal: V3Modal;
  log: string[];
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function roll(count: number, sides: number): number {
  let total = 0;
  for (let i = 0; i < count; i++) total += 1 + Math.floor(Math.random() * sides);
  return total;
}

function logMsg(state: V3WorldState, msg: string): void {
  state.log = [...state.log.slice(-24), msg];
}

export function getFloor(state: V3WorldState): OpenWorldFloor {
  return state.floors.find((f) => f.floor === state.floorNumber) ?? state.floors[0];
}

export function getPartyAvgLv(state: V3WorldState): number {
  if (state.party.length === 0) return 1;
  return Math.max(1, Math.round(state.party.reduce((s, h) => s + h.level, 0) / state.party.length));
}

export function heroBonus(hero: HeroMember): { atk: number; dmg: number; ac: number; hp: number } {
  let atk = 0, dmg = 0, ac = 0, hp = 0;
  for (const id of [hero.equippedWeaponId, hero.equippedArmorId, hero.equippedRelicId]) {
    if (!id || !ITEMS[id]) continue;
    const it = ITEMS[id];
    atk += it.bonusAtk ?? 0;
    dmg += it.bonusDmg ?? 0;
    ac += it.bonusAc ?? 0;
    hp += it.bonusHp ?? 0;
  }
  return { atk, dmg, ac, hp };
}

export function heroMaxHp(hero: HeroMember): number {
  return hero.maxHp + heroBonus(hero).hp;
}

export function heroAc(hero: HeroMember): number {
  const shield = hero.statuses.some((s) => s.id === "Shielded") ? 4 : 0;
  return hero.ac + heroBonus(hero).ac + shield;
}

function makeHero(classId: ClassId, id: string): HeroMember {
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
    q: 0,
    r: 0,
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

export function createV3World(leaderClass: ClassId): V3WorldState {
  const floors = createOpenWorldFloors();
  const f1 = floors[0];
  const leader = makeHero(leaderClass, "hero_1");
  const quests: Record<string, QuestProgress> = {};
  for (const k of Object.keys(QUESTS)) {
    quests[k] = { questId: k, status: "available", progress: 0 };
  }
  const trail = Array.from({ length: 48 }, () => ({
    x: f1.spawn.x,
    y: f1.spawn.y,
    facing: "right" as const,
  }));

  return {
    mode: "overworld",
    floorNumber: 1,
    floors,
    party: [leader],
    leaderPos: { x: f1.spawn.x, y: f1.spawn.y, facing: "right" },
    trailHistory: trail,
    gold: 45,
    inventory: [
      { itemId: "potion_healing", qty: 3 },
      { itemId: "ether_vial", qty: 1 },
    ],
    dangerGauge: 0,
    lastBonfire: { floor: 1, x: f1.spawn.x, y: f1.spawn.y },
    soulPile: null,
    bossesDefeated: [],
    quests,
    openedChests: [],
    battle: null,
    modal: null,
    log: [
      "Welcome to Whispering Wilds! Run freely with WASD/Arrows or click anywhere. Talk to Captain Rowan to recruit up to 3 heroes!",
    ],
  };
}

function addItem(state: V3WorldState, itemId: string, qty = 1): void {
  const ex = state.inventory.find((i) => i.itemId === itemId);
  if (ex) ex.qty += qty;
  else state.inventory.push({ itemId, qty });
}

function removeItem(state: V3WorldState, itemId: string, qty = 1): boolean {
  const ex = state.inventory.find((i) => i.itemId === itemId);
  if (!ex || ex.qty < qty) return false;
  ex.qty -= qty;
  state.inventory = state.inventory.filter((i) => i.qty > 0);
  return true;
}

export function startBattle(
  prev: V3WorldState,
  label: string,
  memberIds: MonsterId[],
  level: number,
  opts?: { packId?: string; isBoss?: boolean }
): V3WorldState {
  const state = clone(prev);
  const floor = getFloor(state);

  const heroes: BattleHero[] = state.party.map((h, i) => ({
    ...h,
    gx: i === 1 ? 1 : 2,
    gy: i === 0 ? 2 : i === 1 ? 1 : 4,
    facing: "right",
    movesLeft: h.moveHex,
    actionUsed: false,
    bonusUsed: false,
  }));

  const enemies: BattleEnemy[] = memberIds.map((mId, i) => {
    const arch = MONSTERS[mId];
    const scale = Math.max(0.9, level / Math.max(1, arch.baseLevel));
    const maxHp = Math.round(arch.baseHp * scale);
    return {
      id: `${mId}_${Date.now()}_${i}`,
      monsterId: mId,
      name: arch.name,
      spriteKey: arch.spriteKey,
      level: arch.isBoss ? arch.baseLevel : level,
      hp: maxHp,
      maxHp,
      ac: arch.baseAc + Math.floor((level - arch.baseLevel) / 4),
      moveTiles: arch.moveHex,
      gx: i % 2 === 0 ? 5 : 6,
      gy: i === 0 ? 2 : i === 1 ? 4 : i === 2 ? 1 : 3,
      facing: "left",
      isBoss: arch.isBoss,
      statuses: [],
      alive: true,
    };
  });

  const pillars =
    floor.biome === "crypt"
      ? [{ gx: 3, gy: 1 }, { gx: 4, gy: 4 }]
      : floor.biome === "caldera"
        ? [{ gx: 3, gy: 4 }, { gx: 4, gy: 1 }]
        : [{ gx: 3, gy: 2 }];

  state.mode = "battle";
  state.battle = {
    packId: opts?.packId,
    isBoss: opts?.isBoss,
    label,
    biome: floor.biome,
    round: 1,
    heroes,
    enemies,
    activeHeroId: heroes.find((h) => h.alive)?.id ?? heroes[0].id,
    selectedAction: "attack",
    pillars,
  };
  logMsg(state, `Entered battlefield: ${label}!`);
  return state;
}

export function startPackBattle(prev: V3WorldState, pack: WorldPack): V3WorldState {
  return startBattle(
    prev,
    pack.isBoss ? `BOSS: ${pack.name}` : `${pack.name} (Lv.${pack.level})`,
    pack.members,
    pack.level,
    { packId: pack.id, isBoss: pack.isBoss }
  );
}

export function startRandomBattle(prev: V3WorldState): V3WorldState {
  const floor = getFloor(prev);
  const lv =
    floor.randomLevelMin +
    Math.floor(Math.random() * (floor.randomLevelMax - floor.randomLevelMin + 1));
  const count = prev.party.length >= 2 ? 2 : 1;
  const members: MonsterId[] = [];
  for (let i = 0; i < count; i++) {
    members.push(floor.randomPool[Math.floor(Math.random() * floor.randomPool.length)]);
  }
  return startBattle(prev, `Wild Ambush (Lv.${lv})`, members, lv);
}

function grantXp(state: V3WorldState, hero: HeroMember, amt: number, events: BattleFxEvent[], gx?: number, gy?: number): void {
  if (hero.level >= 20) return;
  hero.xp += amt;
  const cls = V2_CLASSES[hero.classId];
  while (hero.level < 20 && hero.xp >= xpForNextLevel(hero.level)) {
    hero.xp -= xpForNextLevel(hero.level);
    hero.level += 1;
    hero.maxHp += cls.hpPerLevel;
    hero.hp = heroMaxHp(hero);
    hero.maxSpellSlots = maxSpellSlotsForClassLevel(cls, hero.level);
    hero.spellSlots = hero.maxSpellSlots;

    const maxSL = maxSpellLevelForHeroLevel(hero.level);
    for (const sp of Object.values(SPELLS)) {
      if (sp.level <= maxSL && cls.traditions.includes(sp.tradition) && !hero.knownSpells.includes(sp.id)) {
        hero.knownSpells.push(sp.id);
        if (hero.preparedSpells.length < 6) hero.preparedSpells.push(sp.id);
        break;
      }
    }
    events.push({ type: "levelup", gx, gy, text: `LV.${hero.level}!`, color: 0xfde047 });
    logMsg(state, `${hero.name} reached Level ${hero.level}!`);
  }
}

function syncHeroesBackToParty(state: V3WorldState): void {
  if (!state.battle) return;
  state.party = state.battle.heroes.map((bh) => {
    const { gx: _gx, gy: _gy, ...rest } = bh;
    void _gx; void _gy;
    return rest;
  });
}

function handleKill(state: V3WorldState, e: BattleEnemy, events: BattleFxEvent[]): void {
  if (!state.battle) return;
  const arch = MONSTERS[e.monsterId];
  state.gold += arch.goldValue + e.level * 7;
  const alive = state.battle.heroes.filter((h) => h.alive);
  const xpShare = Math.round((arch.xpValue + e.level * 12) / Math.max(1, alive.length));
  for (const h of alive) grantXp(state, h, xpShare, events, h.gx, h.gy);

  if (arch.drops && arch.drops.length > 0 && (arch.isBoss || Math.random() < 0.45)) {
    const dId = arch.drops[Math.floor(Math.random() * arch.drops.length)];
    addItem(state, dId, 1);
    events.push({ type: "loot", gx: e.gx, gy: e.gy, text: ITEMS[dId].name, color: 0x38bdf8 });
    logMsg(state, `${e.name} dropped ${ITEMS[dId].name}!`);
  }

  for (const qp of Object.values(state.quests)) {
    if (qp.status !== "active") continue;
    const qDef = QUESTS[qp.questId];
    if (qDef?.targetMonsterFamily === arch.family) {
      qp.progress += 1;
      if (qp.progress >= qDef.targetCount) {
        qp.status = "ready";
        logMsg(state, `Quest ready to turn in: ${qDef.title}!`);
      }
    }
  }
}

function checkBattleEnd(state: V3WorldState, events: BattleFxEvent[]): void {
  if (!state.battle) return;
  const aliveEnemies = state.battle.enemies.filter((e) => e.alive);
  if (aliveEnemies.length > 0) return;

  const floor = getFloor(state);
  syncHeroesBackToParty(state);

  if (state.battle.packId) {
    const pack = floor.packs.find((p) => p.id === state.battle!.packId);
    if (pack) {
      pack.defeated = true;
      if (pack.isBoss) {
        if (!state.bossesDefeated.includes(floor.floor)) state.bossesDefeated.push(floor.floor);
        if (floor.floor === 3) {
          state.battle = null;
          state.mode = "overworld";
          state.modal = { type: "victory" };
          return;
        }
        logMsg(state, `BOSS DEFEATED! The gate to Floor ${floor.floor + 1} is now OPEN!`);
      }
    }
  }
  logMsg(state, `Victory! Returning to ${floor.name}.`);
  events.push({ type: "info", gx: 3, gy: 2, text: "VICTORY!", color: 0x4ade80 });
  state.battle = null;
  state.mode = "overworld";
}

function cheb(ax: number, ay: number, bx: number, by: number): number {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
}

export function battleMoveHero(
  prev: V3WorldState,
  heroId: string,
  gx: number,
  gy: number
): V3WorldState {
  const state = clone(prev);
  if (!state.battle) return state;
  const h = state.battle.heroes.find((hh) => hh.id === heroId && hh.alive);
  if (!h) return state;
  if (gx < 0 || gy < 0 || gx >= BATTLE_COLS || gy >= BATTLE_ROWS) return state;
  if (state.battle.pillars.some((p) => p.gx === gx && p.gy === gy)) return state;
  if (state.battle.heroes.some((o) => o.alive && o.id !== h.id && o.gx === gx && o.gy === gy)) return state;
  if (state.battle.enemies.some((e) => e.alive && e.gx === gx && e.gy === gy)) return state;
  const dist = cheb(h.gx, h.gy, gx, gy);
  if (dist === 0 || dist > h.movesLeft) return state;
  h.facing = gx >= h.gx ? "right" : "left";
  h.gx = gx;
  h.gy = gy;
  h.movesLeft -= dist;
  return state;
}

export function battleActHero(
  prev: V3WorldState,
  heroId: string,
  gx: number,
  gy: number
): { state: V3WorldState; events: BattleFxEvent[] } {
  const state = clone(prev);
  const events: BattleFxEvent[] = [];
  if (!state.battle) return { state, events };
  const h = state.battle.heroes.find((hh) => hh.id === heroId && hh.alive);
  if (!h || h.actionUsed) return { state, events };
  const cls = V2_CLASSES[h.classId];
  const bonus = heroBonus(h);
  const act = state.battle.selectedAction;

  if (act === "attack") {
    const foe = state.battle.enemies.find((e) => e.alive && e.gx === gx && e.gy === gy);
    if (!foe) return { state, events };
    if (cheb(h.gx, h.gy, foe.gx, foe.gy) > cls.basicAttackRange) {
      logMsg(state, `Target out of range (${cls.basicAttackRange} tiles). Move closer!`);
      return { state, events };
    }
    h.actionUsed = true;
    h.facing = foe.gx >= h.gx ? "right" : "left";
    const d20 = roll(1, 20);
    const atk = profBonusForLevel(h.level) + Math.floor(h.level / 3) + bonus.atk;
    const isCrit = d20 === 20;
    const hit = d20 !== 1 && (isCrit || d20 + atk >= foe.ac);
    if (!hit) {
      events.push({ type: "miss", gx: foe.gx, gy: foe.gy, text: "MISS", color: 0xcbd5e1 });
    } else {
      const dmg = roll(cls.basicDamageDice.count * (isCrit ? 2 : 1), cls.basicDamageDice.sides) + Math.floor(h.level * 1.1) + bonus.dmg;
      foe.hp = Math.max(0, foe.hp - dmg);
      events.push({ type: "damage", gx: foe.gx, gy: foe.gy, text: isCrit ? `CRIT -${dmg}!` : `-${dmg}`, color: isCrit ? 0xfde047 : 0xf87171, isCrit });
      logMsg(state, `${h.name} hits ${foe.name} for ${dmg}.`);
      if (foe.hp <= 0) {
        foe.alive = false;
        handleKill(state, foe, events);
      }
    }
    checkBattleEnd(state, events);
    return { state, events };
  }

  if (typeof act === "object" && "spellId" in act) {
    const sp = SPELLS[act.spellId];
    if (!sp || h.spellSlots < sp.slotCost) return { state, events };
    if (sp.targetType !== "self" && cheb(h.gx, h.gy, gx, gy) > sp.rangeHex) {
      logMsg(state, `${sp.name} out of range (${sp.rangeHex} tiles).`);
      return { state, events };
    }
    h.actionUsed = true;
    h.spellSlots -= sp.slotCost;

    if (sp.teleport) {
      if (!state.battle.pillars.some((p) => p.gx === gx && p.gy === gy)) {
        h.gx = gx;
        h.gy = gy;
        events.push({ type: "info", gx, gy, text: "BLINK!", color: 0x38bdf8 });
      }
      return { state, events };
    }

    if (sp.targetType === "self" || sp.targetType === "ally") {
      const ally =
        sp.targetType === "self"
          ? h
          : state.battle.heroes.find((hh) => hh.gx === gx && hh.gy === gy) ?? h;
      if (sp.revive && !ally.alive) {
        ally.alive = true;
        ally.hp = 1;
      }
      if (sp.healDice) {
        const heal = roll(sp.healDice.count, sp.healDice.sides) + h.level * 2;
        ally.hp = Math.min(heroMaxHp(ally), ally.hp + heal);
        events.push({ type: "heal", gx: ally.gx, gy: ally.gy, text: `+${heal}`, color: 0x4ade80 });
      }
      if (sp.tempHp) {
        ally.tempHp = Math.max(ally.tempHp, sp.tempHp + h.level);
        events.push({ type: "heal", gx: ally.gx, gy: ally.gy, text: `+${sp.tempHp} TMP`, color: 0x38bdf8 });
      }
      if (sp.status) {
        ally.statuses = [...ally.statuses.filter((s) => s.id !== sp.status), { id: sp.status, turns: sp.statusTurns ?? 2 }];
      }
      return { state, events };
    }

    events.push({ type: "aoe", gx, gy, text: sp.name.toUpperCase(), color: 0xf59e0b });
    const dmg = sp.damageDice
      ? roll(sp.damageDice.count, sp.damageDice.sides) + Math.floor(h.level * 1.4) + bonus.dmg
      : 0;
    const foes = state.battle.enemies.filter((e) => e.alive && cheb(e.gx, e.gy, gx, gy) <= sp.aoeRadius);
    for (const foe of foes) {
      foe.hp = Math.max(0, foe.hp - dmg);
      events.push({ type: "damage", gx: foe.gx, gy: foe.gy, text: `-${dmg}`, color: 0xf59e0b });
      if (sp.status) {
        foe.statuses = [...foe.statuses.filter((s) => s.id !== sp.status), { id: sp.status, turns: sp.statusTurns ?? 2 }];
      }
      if (foe.hp <= 0) {
        foe.alive = false;
        handleKill(state, foe, events);
      }
    }
    logMsg(state, `${h.name} casts ${sp.name} on ${foes.length} foe(s) for ${dmg}!`);
    checkBattleEnd(state, events);
    return { state, events };
  }
  return { state, events };
}

export function battleEndTurn(prev: V3WorldState): { state: V3WorldState; events: BattleFxEvent[] } {
  const state = clone(prev);
  const events: BattleFxEvent[] = [];
  if (!state.battle) return { state, events };

  for (const e of state.battle.enemies) {
    if (!e.alive) continue;
    const aliveH = state.battle.heroes.filter((h) => h.alive);
    if (aliveH.length === 0) break;

    if (e.statuses.some((s) => s.id === "Burning" || s.id === "Poisoned")) {
      const dot = 4 + Math.floor(e.level * 0.8);
      e.hp = Math.max(0, e.hp - dot);
      events.push({ type: "damage", gx: e.gx, gy: e.gy, text: `-${dot}`, color: 0xf97316 });
      if (e.hp <= 0) {
        e.alive = false;
        handleKill(state, e, events);
        continue;
      }
    }

    if (e.statuses.some((s) => s.id === "Stunned" || s.id === "Paralyzed")) {
      e.statuses = e.statuses.map((s) => ({ ...s, turns: s.turns - 1 })).filter((s) => s.turns > 0);
      events.push({ type: "info", gx: e.gx, gy: e.gy, text: "STUNNED", color: 0xfde047 });
      continue;
    }

    e.statuses = e.statuses.map((s) => ({ ...s, turns: s.turns - 1 })).filter((s) => s.turns > 0);

    let target = aliveH[0];
    let bestD = cheb(e.gx, e.gy, target.gx, target.gy);
    for (const hh of aliveH) {
      const d = cheb(e.gx, e.gy, hh.gx, hh.gy);
      if (d < bestD) { bestD = d; target = hh; }
    }

    const arch = MONSTERS[e.monsterId];
    for (let s = 0; s < e.moveTiles && bestD > arch.attackRange; s++) {
      const dx = Math.sign(target.gx - e.gx);
      const dy = Math.sign(target.gy - e.gy);
      const nx = e.gx + dx;
      const ny = e.gy + dy;
      const blocked =
        nx < 0 || ny < 0 || nx >= BATTLE_COLS || ny >= BATTLE_ROWS ||
        state.battle.pillars.some((p) => p.gx === nx && p.gy === ny) ||
        state.battle.heroes.some((h) => h.alive && h.gx === nx && h.gy === ny) ||
        state.battle.enemies.some((o) => o.alive && o.id !== e.id && o.gx === nx && o.gy === ny);
      if (!blocked) {
        e.gx = nx;
        e.gy = ny;
        bestD = cheb(e.gx, e.gy, target.gx, target.gy);
      } else {
        break;
      }
    }

    if (bestD <= arch.attackRange) {
      const d20 = roll(1, 20);
      const atk = profBonusForLevel(e.level) + Math.floor(e.level / 3);
      const hit = d20 !== 1 && (d20 === 20 || d20 + atk >= heroAc(target));
      if (!hit) {
        events.push({ type: "miss", gx: target.gx, gy: target.gy, text: "MISS", color: 0xcbd5e1 });
      } else {
        const dmg = Math.max(1, roll(arch.damageDice.count, arch.damageDice.sides) + Math.floor(e.level * 0.9));
        let rem = dmg;
        if (target.tempHp > 0) {
          const ab = Math.min(target.tempHp, rem);
          target.tempHp -= ab;
          rem -= ab;
        }
        target.hp = Math.max(0, target.hp - rem);
        events.push({ type: "damage", gx: target.gx, gy: target.gy, text: `-${dmg}`, color: 0xef4444 });
        logMsg(state, `${e.name} hits ${target.name} for ${dmg}.`);
        if (target.hp <= 0) target.alive = false;
      }
    }
  }

  checkBattleEnd(state, events);
  if (!state.battle) return { state, events };

  if (state.battle.heroes.filter((h) => h.alive).length === 0) {
    state.soulPile = {
      floor: state.floorNumber,
      x: state.leaderPos.x,
      y: state.leaderPos.y,
      gold: state.gold,
      inventory: clone(state.inventory),
    };
    state.gold = 0;
    state.inventory = [];
    state.battle = null;
    state.mode = "overworld";
    state.modal = { type: "defeat" };
    logMsg(state, "Party fallen! All carried items & gold dropped into a glowing Soul Pile.");
    return { state, events };
  }

  state.battle.round += 1;
  for (const h of state.battle.heroes) {
    h.movesLeft = h.moveHex;
    h.actionUsed = false;
    h.bonusUsed = false;
    h.statuses = h.statuses.map((s) => ({ ...s, turns: s.turns - 1 })).filter((s) => s.turns > 0);
  }
  state.battle.activeHeroId = state.battle.heroes.find((h) => h.alive)!.id;
  syncHeroesBackToParty(state);
  return { state, events };
}

export function v3RecruitAlly(prev: V3WorldState, classId: ClassId): V3WorldState {
  const state = clone(prev);
  if (state.party.length >= 3) return state;
  const h = makeHero(classId, `hero_${Date.now()}_${state.party.length + 1}`);
  const targetLv = Math.max(1, state.party[0].level - 1);
  if (targetLv > 1) {
    const cls = V2_CLASSES[classId];
    h.level = targetLv;
    h.maxHp = cls.baseHp + (targetLv - 1) * cls.hpPerLevel;
    h.hp = h.maxHp;
    h.maxSpellSlots = maxSpellSlotsForClassLevel(cls, targetLv);
    h.spellSlots = h.maxSpellSlots;
  }
  state.party.push(h);
  logMsg(state, `${h.name} joined your party! (${state.party.length}/3)`);
  return state;
}

export function v3RespawnBonfire(prev: V3WorldState): V3WorldState {
  const state = clone(prev);
  state.floorNumber = state.lastBonfire.floor;
  state.leaderPos = { x: state.lastBonfire.x, y: state.lastBonfire.y, facing: "right" };
  state.trailHistory = Array.from({ length: 48 }, () => ({ ...state.leaderPos }));
  state.modal = null;
  state.battle = null;
  state.mode = "overworld";
  state.dangerGauge = 0;
  for (const h of state.party) {
    h.alive = true;
    h.hp = heroMaxHp(h);
    h.tempHp = 0;
    h.spellSlots = h.maxSpellSlots;
    h.statuses = [];
  }
  for (const fl of state.floors) {
    for (const p of fl.packs) {
      if (!p.isBoss) p.defeated = false;
    }
  }
  logMsg(state, "Awakened at the Bonfire. Non-boss monsters respawned — reclaim your Soul Pile!");
  return state;
}

export function v3RestBonfire(prev: V3WorldState): V3WorldState {
  const state = clone(prev);
  for (const h of state.party) {
    h.alive = true;
    h.hp = heroMaxHp(h);
    h.tempHp = 0;
    h.spellSlots = h.maxSpellSlots;
    h.statuses = [];
  }
  state.dangerGauge = 0;
  for (const fl of state.floors) {
    for (const p of fl.packs) {
      if (!p.isBoss) p.defeated = false;
    }
  }
  logMsg(state, "Bonfire Rest: Party restored! All non-boss monsters respawned.");
  return state;
}

export function v3UseItem(prev: V3WorldState, itemId: string, heroId: string): V3WorldState {
  const state = clone(prev);
  const it = ITEMS[itemId];
  const h = state.party.find((hh) => hh.id === heroId);
  if (!it || !h) return state;
  if (it.kind === "consumable") {
    if (!removeItem(state, itemId, 1)) return state;
    if (it.healHp) { h.alive = true; h.hp = Math.min(heroMaxHp(h), h.hp + it.healHp); }
    if (it.restoreSlots) h.spellSlots = Math.min(h.maxSpellSlots, h.spellSlots + it.restoreSlots);
    logMsg(state, `${h.name} used ${it.name}.`);
  } else if (it.kind === "scroll" && it.teachesSpellId) {
    if (!h.knownSpells.includes(it.teachesSpellId) && removeItem(state, itemId, 1)) {
      h.knownSpells.push(it.teachesSpellId);
      if (h.preparedSpells.length < 6) h.preparedSpells.push(it.teachesSpellId);
      logMsg(state, `${h.name} learned ${SPELLS[it.teachesSpellId].name}!`);
    }
  } else if (it.kind === "weapon") { h.equippedWeaponId = itemId; logMsg(state, `${h.name} equipped ${it.name}.`); }
  else if (it.kind === "armor") { h.equippedArmorId = itemId; logMsg(state, `${h.name} equipped ${it.name}.`); }
  else if (it.kind === "relic") { h.equippedRelicId = itemId; logMsg(state, `${h.name} attuned ${it.name}.`); }
  return state;
}

export function v3LearnSpell(prev: V3WorldState, heroId: string, spellId: string): V3WorldState {
  const state = clone(prev);
  const h = state.party.find((hh) => hh.id === heroId);
  const sp = SPELLS[spellId];
  if (!h || !sp || h.knownSpells.includes(spellId)) return state;
  if (sp.level > maxSpellLevelForHeroLevel(h.level)) return state;
  h.knownSpells.push(spellId);
  if (h.preparedSpells.length < 6) h.preparedSpells.push(spellId);
  logMsg(state, `${h.name} studied ${sp.name}!`);
  return state;
}

export function v3ToggleSpell(prev: V3WorldState, heroId: string, spellId: string): V3WorldState {
  const state = clone(prev);
  const h = state.party.find((hh) => hh.id === heroId);
  if (!h || !h.knownSpells.includes(spellId)) return state;
  if (h.preparedSpells.includes(spellId)) {
    if (h.preparedSpells.length > 1) h.preparedSpells = h.preparedSpells.filter((s) => s !== spellId);
  } else if (h.preparedSpells.length < 6) {
    h.preparedSpells.push(spellId);
  }
  return state;
}

export function v3QuestAction(prev: V3WorldState, questId: string): V3WorldState {
  const state = clone(prev);
  const qp = state.quests[questId];
  const qd = QUESTS[questId];
  if (!qp || !qd) return state;
  if (qp.status === "available") {
    qp.status = "active";
    logMsg(state, `Quest accepted: ${qd.title}!`);
  } else if (qp.status === "ready") {
    qp.status = "completed";
    state.gold += qd.rewardGold;
    const fx: BattleFxEvent[] = [];
    for (const h of state.party) grantXp(state, h, Math.round(qd.rewardXp / state.party.length), fx);
    if (qd.rewardItemId) addItem(state, qd.rewardItemId, 1);
    logMsg(state, `Quest completed: ${qd.title}! (+${qd.rewardGold}g, +${qd.rewardXp} XP)`);
  }
  return state;
}

export function clampWorldPos(x: number, y: number): { x: number; y: number } {
  return {
    x: Math.max(70, Math.min(WORLD_W - 70, x)),
    y: Math.max(100, Math.min(WORLD_H - 70, y)),
  };
}
