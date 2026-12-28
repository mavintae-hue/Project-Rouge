/**
 * Complete Project-Rouge v2 schemas:
 * 3-hero party, Hex open-world, Lv 1-20 D&D 5.5E scaling, Bonfires,
 * Soul Pile corpse run, NPC side quests, fixed & random encounters,
 * 28-spell Spellbook, and seamless on-map tactics.
 */

import { HexCoord } from "./hex";

export type ClassId = "fighter" | "rogue" | "wizard" | "cleric" | "ranger" | "paladin";
export type AbilityKey = "STR" | "DEX" | "CON" | "INT" | "WIS" | "CHA";
export type DamageType =
  | "slashing"
  | "piercing"
  | "bludgeoning"
  | "fire"
  | "cold"
  | "lightning"
  | "radiant"
  | "necrotic"
  | "force"
  | "poison"
  | "acid";

export type SpellSchool =
  | "Evocation"
  | "Abjuration"
  | "Conjuration"
  | "Enchantment"
  | "Necromancy"
  | "Transmutation";

export type SpellTradition = "Arcane" | "Divine" | "Primal";

export type DifficultyLabel = "Easy" | "Normal" | "Hard" | "Deadly" | "Boss";

export type MonsterId =
  | "goblin"
  | "goblin_archer"
  | "ooze"
  | "skeleton"
  | "undead_wight"
  | "blood_cultist"
  | "ogre"
  | "stone_golem"
  | "boss_goblin_warlord"
  | "boss_crypt_warden"
  | "boss_elder_dragon";

export type HexTerrain =
  | "grass"
  | "tall_grass"
  | "road"
  | "forest"
  | "stone"
  | "crypt_floor"
  | "crypt_mist"
  | "pillar"
  | "ash"
  | "ash_wild"
  | "lava"
  | "water"
  | "bonfire"
  | "gate_sealed"
  | "gate_open"
  | "chest";

export interface HexTile extends HexCoord {
  terrain: HexTerrain;
  elev: number;
  walkable: boolean;
  encounterZone?: boolean;
  label?: string;
}

export interface SpellDef {
  id: string;
  name: string;
  level: number; // 0 = Cantrip, 1..9
  tradition: SpellTradition;
  school: SpellSchool;
  rangeHex: number;
  aoeRadius: number;
  targetType: "enemy" | "ally" | "self" | "hex_aoe";
  damageDice?: { count: number; sides: number };
  damageType?: DamageType;
  healDice?: { count: number; sides: number };
  tempHp?: number;
  status?: "Stunned" | "Hasted" | "Shielded" | "Burning" | "Poisoned" | "Paralyzed" | "Slowed";
  statusTurns?: number;
  revive?: boolean;
  teleport?: boolean;
  slotCost: number;
  description: string;
}

export interface ItemDef {
  id: string;
  name: string;
  kind: "consumable" | "weapon" | "armor" | "relic" | "scroll";
  rarity: "common" | "rare" | "epic" | "legendary";
  description: string;
  valueGold: number;
  healHp?: number;
  restoreSlots?: number;
  bonusAtk?: number;
  bonusDmg?: number;
  bonusAc?: number;
  bonusHp?: number;
  teachesSpellId?: string;
}

export interface InventoryEntry {
  itemId: string;
  qty: number;
}

export interface ClassDef {
  id: ClassId;
  name: string;
  role: string;
  spriteKey: string;
  accent: string;
  primaryStat: AbilityKey;
  hitDie: number;
  baseHp: number;
  hpPerLevel: number;
  baseAc: number;
  moveHex: number;
  isCaster: boolean;
  traditions: SpellTradition[];
  startingSpells: string[];
  basicAttackName: string;
  basicAttackRange: number;
  basicDamageDice: { count: number; sides: number };
  basicDamageType: DamageType;
  description: string;
}

export interface HeroMember {
  id: string;
  name: string;
  classId: ClassId;
  spriteKey: string;
  level: number;
  xp: number;
  hp: number;
  maxHp: number;
  tempHp: number;
  ac: number;
  moveHex: number;
  q: number;
  r: number;
  facing: "left" | "right";
  spellSlots: number;
  maxSpellSlots: number;
  knownSpells: string[];
  preparedSpells: string[];
  equippedWeaponId?: string;
  equippedArmorId?: string;
  equippedRelicId?: string;
  statuses: Array<{ id: string; turns: number }>;
  alive: boolean;
  // Combat turn budget
  movesLeft: number;
  actionUsed: boolean;
  bonusUsed: boolean;
}

export interface MonsterArchetype {
  id: MonsterId;
  name: string;
  family: "Goblin" | "Ogre" | "Ooze" | "Skeleton" | "Undead" | "Construct" | "Dragon";
  spriteKey: string;
  baseLevel: number;
  baseHp: number;
  baseAc: number;
  moveHex: number;
  attackName: string;
  attackRange: number;
  damageDice: { count: number; sides: number };
  damageType: DamageType;
  xpValue: number;
  goldValue: number;
  isBoss?: boolean;
  specialName?: string;
  specialAoe?: number;
  drops?: string[];
}

export interface CombatEnemy {
  id: string;
  monsterId: MonsterId;
  name: string;
  spriteKey: string;
  level: number;
  hp: number;
  maxHp: number;
  ac: number;
  moveHex: number;
  q: number;
  r: number;
  facing: "left" | "right";
  isBoss?: boolean;
  statuses: Array<{ id: string; turns: number }>;
  alive: boolean;
}

export interface OverworldPack {
  id: string;
  floor: number;
  name: string;
  leadMonsterId: MonsterId;
  members: MonsterId[];
  level: number;
  q: number;
  r: number;
  aggroRadius: number;
  isBoss?: boolean;
  defeated: boolean;
}

export interface NpcDef {
  id: string;
  floor: number;
  name: string;
  role: "recruiter" | "quest" | "scholar";
  spriteKey: string;
  q: number;
  r: number;
  greeting: string;
  questId?: string;
  recruitClasses?: ClassId[];
}

export interface QuestDef {
  id: string;
  floor: number;
  title: string;
  giverNpcId: string;
  description: string;
  targetMonsterFamily?: MonsterArchetype["family"];
  targetCount: number;
  rewardGold: number;
  rewardXp: number;
  rewardItemId?: string;
}

export interface QuestProgress {
  questId: string;
  status: "available" | "active" | "ready" | "completed";
  progress: number;
}

export interface SoulPile {
  floor: number;
  q: number;
  r: number;
  gold: number;
  inventory: InventoryEntry[];
}

export interface FloorDef {
  floor: number;
  name: string;
  subtitle: string;
  levelRange: string;
  biome: "wilds" | "crypt" | "caldera";
  bossPackId: string;
  bonfireCoord: HexCoord;
  startCoord: HexCoord;
  gateCoord: HexCoord;
  randomPool: MonsterId[];
  randomLevelMin: number;
  randomLevelMax: number;
  tiles: HexTile[];
  packs: OverworldPack[];
  npcs: NpcDef[];
}

export interface FloatingEvent {
  type: "damage" | "heal" | "miss" | "aoe" | "loot" | "levelup" | "info";
  q?: number;
  r?: number;
  text: string;
  color?: number;
  isCrit?: boolean;
}

export interface CombatState {
  active: boolean;
  packId?: string; // undefined = random encounter
  isBoss?: boolean;
  label: string;
  enemies: CombatEnemy[];
  turnPhase: "player" | "enemy";
  round: number;
  activeHeroId: string;
  selectedAction: "move" | "attack" | { spellId: string };
}

export type ActiveModal =
  | null
  | { type: "bonfire"; tab: "rest" | "study" | "items" }
  | { type: "npc"; npcId: string }
  | { type: "party" }
  | { type: "victory" }
  | { type: "defeat" };

export interface WorldState {
  phase: "title" | "playing";
  floorNumber: number;
  floors: FloorDef[];
  party: HeroMember[];
  partyTrail: HexCoord[];
  gold: number;
  inventory: InventoryEntry[];
  dangerGauge: number; // 0..100 random encounter meter
  lastBonfire: { floor: number; q: number; r: number };
  soulPile: SoulPile | null;
  bossesDefeated: number[]; // floor numbers
  quests: Record<string, QuestProgress>;
  combat: CombatState | null;
  modal: ActiveModal;
  log: string[];
  openedChests: string[];
  muted: boolean;
}
