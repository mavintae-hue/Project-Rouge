/**
 * Core typed schemas for Project-Rouge's deterministic D&D 5.5E (2024) combat engine.
 * Zero DOM, React, or PixiJS imports.
 */

export type ClassId = "fighter" | "rogue" | "wizard";
export type EnemyArchetypeId = "skeleton" | "goblin" | "cultist" | "golem" | "boss_warden";

export type DamageType =
  | "slashing"
  | "piercing"
  | "bludgeoning"
  | "fire"
  | "cold"
  | "lightning"
  | "poison"
  | "necrotic"
  | "radiant"
  | "force";

export type WeaponMastery =
  | "Cleave"
  | "Graze"
  | "Nick"
  | "Push"
  | "Sap"
  | "Slow"
  | "Topple"
  | "Vex";

export type ConditionId =
  | "Blinded"
  | "Charmed"
  | "Frightened"
  | "Grappled"
  | "Incapacitated"
  | "Invisible"
  | "Paralyzed"
  | "Poisoned"
  | "Prone"
  | "Restrained"
  | "Stunned"
  | "Unconscious"
  | "Sapped"
  | "Slowed"
  | "Vexed"
  | "Dodging"
  | "Disengaged"
  | "Shielded";

export type ConditionExpiry =
  | "start_of_turn"
  | "end_of_turn"
  | "on_attack"
  | "on_hit"
  | "concentration";

export interface Condition {
  id: ConditionId;
  sourceId: string;
  targetId?: string;
  expiresAt: ConditionExpiry;
  remainingTurns?: number;
  dc?: number;
}

export interface AbilityScores {
  STR: number;
  DEX: number;
  CON: number;
  INT: number;
  WIS: number;
  CHA: number;
}

export type AbilityKey = keyof AbilityScores;

export interface TurnBudget {
  movementRemainingFt: number;
  actionUsed: boolean;
  bonusActionUsed: boolean;
  reactionUsed: boolean;
  freeObjectInteractionUsed: boolean;
  leveledSpellSlotCastThisTurn: boolean;
}

export type ActionCostType = "action" | "bonus" | "reaction" | "free";

export type AbilityTargetType = "enemy" | "self" | "tile_aoe" | "ally";

export interface AbilityDef {
  id: string;
  name: string;
  shortTag: string;
  description: string;
  cost: ActionCostType;
  targetType: AbilityTargetType;
  rangeTiles: number;
  aoeRadius?: number;
  damageDice?: { count: number; sides: number };
  bonusDamageDice?: { count: number; sides: number };
  damageType?: DamageType;
  attackAbility?: AbilityKey;
  saveAbility?: AbilityKey;
  mastery?: WeaponMastery;
  usesSpellSlot?: boolean;
  isCantrip?: boolean;
  cooldown?: number;
  healDice?: { count: number; sides: number };
  healFlat?: number;
  tempHp?: number;
  applyCondition?: ConditionId;
  conditionTurns?: number;
  grantSelfCondition?: ConditionId;
  pushTiles?: number;
  teleport?: boolean;
  icon: "sword" | "shield" | "dagger" | "flame" | "bolt" | "spark" | "boot" | "heart" | "skull" | "wind" | "eye" | "crown";
}

export interface SkillTreeNode {
  id: string;
  classId: ClassId;
  tier: 1 | 2 | 3;
  branch: "A" | "B";
  name: string;
  summary: string;
  requires?: string;
  bonusStats?: {
    maxHp?: number;
    ac?: number;
    speedFt?: number;
    attackBonus?: number;
    damageBonus?: number;
    spellDcBonus?: number;
    critRange?: number;
  };
  unlocksAbility?: AbilityDef;
}

export interface ClassDef {
  id: ClassId;
  name: string;
  title: string;
  tagline: string;
  spriteKey: string;
  hitDie: number;
  baseHp: number;
  baseAc: number;
  speedFt: number;
  baseStats: AbilityScores;
  primaryAbility: AbilityKey;
  accentColor: string;
  startingAbilities: AbilityDef[];
  skillTree: SkillTreeNode[];
  maxSpellSlots: number;
}

export interface EnemyArchetype {
  id: EnemyArchetypeId;
  name: string;
  spriteKey: string;
  isBoss?: boolean;
  baseHp: number;
  baseAc: number;
  speedFt: number;
  stats: AbilityScores;
  primaryAbility: AbilityKey;
  attackName: string;
  attackRange: number;
  damageDice: { count: number; sides: number };
  damageType: DamageType;
  mastery?: WeaponMastery;
  specialName?: string;
  specialAoe?: number;
  xpValue: number;
  goldValue: number;
  resistances?: DamageType[];
  vulnerabilities?: DamageType[];
  immunities?: DamageType[];
}

export type TileKind = "floor" | "cracked" | "rune" | "hazard" | "pillar" | "brazier" | "shrine";

export interface ArenaTile {
  gx: number;
  gy: number;
  z: number;
  kind: TileKind;
  walkable: boolean;
  opaque: boolean;
  difficult?: boolean;
  cover?: "none" | "half" | "three_quarters";
}

export interface EnemyIntent {
  kind: "attack" | "move_attack" | "aoe_windup" | "advance" | "guard";
  targetId?: string;
  targetTile?: { gx: number; gy: number };
  aoeRadius?: number;
  label: string;
  damageHint: string;
}

export interface Actor {
  id: string;
  name: string;
  team: "player" | "enemy";
  classId?: ClassId;
  enemyId?: EnemyArchetypeId;
  spriteKey: string;
  isBoss?: boolean;
  gx: number;
  gy: number;
  facing: "left" | "right";
  level: number;
  hp: number;
  maxHp: number;
  tempHp: number;
  ac: number;
  speedFt: number;
  stats: AbilityScores;
  primaryAbility: AbilityKey;
  initiative: number;
  budget: TurnBudget;
  spellSlots: number;
  maxSpellSlots: number;
  hitDice: number;
  maxHitDice: number;
  attackBonusMod: number;
  damageBonusMod: number;
  spellDcMod: number;
  critThreshold: number;
  conditions: Condition[];
  concentratingOn?: string;
  resistances: DamageType[];
  vulnerabilities: DamageType[];
  immunities: DamageType[];
  abilities: AbilityDef[];
  cooldowns: Record<string, number>;
  unlockedSkills: string[];
  boons: string[];
  gold: number;
  xp: number;
  skillPoints: number;
  alive: boolean;
  intent?: EnemyIntent;
}

export type BoonRarity = "common" | "rare" | "legendary";

export interface BoonDef {
  id: string;
  name: string;
  rarity: BoonRarity;
  category: "Relic" | "Mastery" | "Arcana";
  description: string;
  icon: "flame" | "sword" | "shield" | "heart" | "bolt" | "crown" | "spark" | "boot";
  effect: {
    maxHp?: number;
    heal?: number;
    tempHp?: number;
    ac?: number;
    speedFt?: number;
    attackBonus?: number;
    damageBonus?: number;
    spellDcBonus?: number;
    maxSpellSlots?: number;
    critThreshold?: number;
    resistance?: DamageType;
    gold?: number;
    skillPoint?: number;
  };
}

export interface CombatEvent {
  type:
    | "TurnStarted"
    | "ActorMoved"
    | "OpportunityAttackTriggered"
    | "D20Tested"
    | "DamageApplied"
    | "HealApplied"
    | "ConditionChanged"
    | "ConcentrationChecked"
    | "ActorDefeated"
    | "MasteryTriggered"
    | "FloorCleared"
    | "LogMessage";
  actorId?: string;
  targetId?: string;
  text: string;
  amount?: number;
  isCrit?: boolean;
  isMiss?: boolean;
  damageType?: DamageType;
  from?: { gx: number; gy: number };
  to?: { gx: number; gy: number };
  aoeTile?: { gx: number; gy: number };
  aoeRadius?: number;
}

export type RunPhase =
  | "title"
  | "playing"
  | "boon_draft"
  | "shrine"
  | "skill_tree"
  | "defeat";

export interface ArenaFloor {
  floorNumber: number;
  isBossFloor: boolean;
  isShrineFloor: boolean;
  biomeName: string;
  width: number;
  height: number;
  tiles: ArenaTile[];
}

export interface RunState {
  runSeed: string;
  floorNumber: number;
  round: number;
  phase: RunPhase;
  floor: ArenaFloor;
  actors: Actor[];
  turnOrder: string[];
  activeActorIndex: number;
  selectedAbilityId: string;
  combatLog: CombatEvent[];
  enemiesDefeated: number;
  damageDealt: number;
  boonChoices: BoonDef[];
  deathCause?: string;
  rngStep: number;
}

export interface MetaProfile {
  bestFloor: number;
  totalRuns: number;
  totalKills: number;
  bossesSlain: number;
  recentRuns: Array<{
    seed: string;
    classId: ClassId;
    floor: number;
    kills: number;
    dateIso: string;
  }>;
  muted: boolean;
}
