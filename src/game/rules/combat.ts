/**
 * Pure deterministic D&D 5.5E (2024) combat engine for Project-Rouge.
 * Zero imports from pixi.js, react, next, or DOM APIs.
 */

import { BOONS } from "../data/boons";
import { CLASSES } from "../data/classes";
import { ENEMIES } from "../data/enemies";
import { createArenaFloor } from "./arenaGen";
import { chebyshevDist } from "./iso";
import { findPathAStar } from "./pathfinding";
import { createRng, SeededRng, subSeed } from "./rng";
import {
  AbilityDef,
  Actor,
  BoonDef,
  ClassId,
  CombatEvent,
  ConditionId,
  DamageType,
  RunState,
  TurnBudget,
} from "./types";

export const abilityMod = (score: number): number => Math.floor((score - 10) / 2);
export const profBonus = (level: number): number => Math.ceil(level / 4) + 1;

export function makeFreshBudget(speedFt: number): TurnBudget {
  return {
    movementRemainingFt: speedFt,
    actionUsed: false,
    bonusActionUsed: false,
    reactionUsed: false,
    freeObjectInteractionUsed: false,
    leveledSpellSlotCastThisTurn: false,
  };
}

export function getEffectiveSpeedFt(actor: Actor): number {
  const slowed = hasCondition(actor, "Slowed") ? 10 : 0;
  return Math.max(10, actor.speedFt - slowed);
}

export function getEffectiveAc(actor: Actor): number {
  let ac = actor.ac;
  if (hasCondition(actor, "Shielded")) ac += 2;
  return ac;
}

export function hasCondition(actor: Actor, id: ConditionId): boolean {
  return actor.conditions.some((c) => c.id === id);
}

export function addCondition(
  actor: Actor,
  id: ConditionId,
  sourceId: string,
  expiresAt: "start_of_turn" | "end_of_turn" | "on_attack" | "on_hit" | "concentration",
  remainingTurns = 1
): void {
  actor.conditions = actor.conditions.filter((c) => c.id !== id);
  actor.conditions.push({ id, sourceId, expiresAt, remainingTurns });
}

export function removeCondition(actor: Actor, id: ConditionId): void {
  actor.conditions = actor.conditions.filter((c) => c.id !== id);
}

export interface D20Result {
  rolls: number[];
  chosen: number;
  mode: "normal" | "advantage" | "disadvantage";
  isNat1: boolean;
  isNat20: boolean;
}

/**
 * Exact D&D 5.5E Advantage/Disadvantage mutual cancellation.
 * Multiple sources do not stack; >=1 adv AND >=1 disadv cancel to 1d20 straight.
 */
export function rollD20(
  rng: SeededRng,
  advantageCount: number,
  disadvantageCount: number
): D20Result {
  const hasAdv = advantageCount > 0;
  const hasDis = disadvantageCount > 0;
  if (hasAdv === hasDis) {
    const r = rng.int(1, 20);
    return { rolls: [r], chosen: r, mode: "normal", isNat1: r === 1, isNat20: r === 20 };
  }
  const r1 = rng.int(1, 20);
  const r2 = rng.int(1, 20);
  const chosen = hasAdv ? Math.max(r1, r2) : Math.min(r1, r2);
  return {
    rolls: [r1, r2],
    chosen,
    mode: hasAdv ? "advantage" : "disadvantage",
    isNat1: chosen === 1,
    isNat20: chosen === 20,
  };
}

/**
 * Exact damage pipeline order:
 * 1) Immunity -> 0
 * 2) Resistance (floor/2) / Vulnerability (*2)
 * 3) Temp HP absorption
 * 4) HP clamp >= 0
 * 5) Concentration check DC = max(10, floor(dmg/2))
 */
export function applyDamagePipeline(
  target: Actor,
  rawDamage: number,
  damageType: DamageType,
  rng: SeededRng,
  events: CombatEvent[],
  sourceLabel?: string
): number {
  if (rawDamage <= 0) return 0;

  if (target.immunities.includes(damageType)) {
    events.push({
      type: "DamageApplied",
      targetId: target.id,
      amount: 0,
      damageType,
      text: `${target.name} is immune to ${damageType}.`,
    });
    return 0;
  }

  let dmg = rawDamage;
  let tag = "";
  if (target.resistances.includes(damageType)) {
    dmg = Math.floor(dmg / 2);
    tag = " (resisted)";
  } else if (target.vulnerabilities.includes(damageType)) {
    dmg = dmg * 2;
    tag = " (vulnerable!)";
  }

  let remaining = dmg;
  if (target.tempHp > 0) {
    const absorbed = Math.min(target.tempHp, remaining);
    target.tempHp -= absorbed;
    remaining -= absorbed;
  }
  target.hp = Math.max(0, target.hp - remaining);

  events.push({
    type: "DamageApplied",
    targetId: target.id,
    amount: dmg,
    damageType,
    text: `${target.name} takes ${dmg} ${damageType}${tag}${sourceLabel ? ` from ${sourceLabel}` : ""}.`,
  });

  if (target.concentratingOn && dmg > 0) {
    const dc = Math.max(10, Math.floor(dmg / 2));
    const saveRoll = rng.int(1, 20) + abilityMod(target.stats.CON);
    const passed = saveRoll >= dc;
    events.push({
      type: "ConcentrationChecked",
      actorId: target.id,
      text: `${target.name} CON check DC ${dc}: rolled ${saveRoll} (${passed ? "held" : "broken"}).`,
    });
    if (!passed) target.concentratingOn = undefined;
  }

  if (target.hp <= 0 && target.alive) {
    target.alive = false;
    events.push({
      type: "ActorDefeated",
      targetId: target.id,
      text: `${target.name} is defeated!`,
    });
  }

  return dmg;
}

export function canCastAbility(actor: Actor, ability: AbilityDef): { ok: boolean; reason?: string } {
  if (!actor.alive) return { ok: false, reason: "Actor defeated" };
  if ((actor.cooldowns[ability.id] ?? 0) > 0) {
    return { ok: false, reason: `On cooldown (${actor.cooldowns[ability.id]}t)` };
  }
  if (ability.cost === "action" && actor.budget.actionUsed) {
    return { ok: false, reason: "Action already used" };
  }
  if (ability.cost === "bonus" && actor.budget.bonusActionUsed) {
    return { ok: false, reason: "Bonus Action already used" };
  }
  if (ability.usesSpellSlot) {
    if (actor.spellSlots <= 0) return { ok: false, reason: "No spell slots left" };
    // Strict 2024 rule: at most ONE leveled spell slot per turn
    if (actor.budget.leveledSpellSlotCastThisTurn) {
      return { ok: false, reason: "2024 rule: 1 spell slot per turn" };
    }
  }
  return { ok: true };
}

export function getPlayer(state: RunState): Actor {
  const p = state.actors.find((a) => a.team === "player");
  if (!p) throw new Error("Player actor missing");
  return p;
}

export function getActor(state: RunState, id: string): Actor | undefined {
  return state.actors.find((a) => a.id === id);
}

export function getActiveActor(state: RunState): Actor | undefined {
  const id = state.turnOrder[state.activeActorIndex];
  return state.actors.find((a) => a.id === id && a.alive);
}

export function isTileWalkable(state: RunState, gx: number, gy: number, ignoreActorId?: string): boolean {
  const tile = state.floor.tiles.find((t) => t.gx === gx && t.gy === gy);
  if (!tile || !tile.walkable) return false;
  return !state.actors.some(
    (a) => a.alive && a.id !== ignoreActorId && a.gx === gx && a.gy === gy
  );
}

function getCombatRng(state: RunState): SeededRng {
  state.rngStep += 1;
  return createRng(subSeed(state.runSeed, `combat:${state.floorNumber}:${state.rngStep}`));
}

export function createInitialRun(classId: ClassId, runSeed: string): RunState {
  const cls = CLASSES[classId];
  const { floor, enemies, playerSpawn } = createArenaFloor(runSeed, 1);

  const player: Actor = {
    id: "player",
    name: cls.name,
    team: "player",
    classId: cls.id,
    spriteKey: cls.spriteKey,
    gx: playerSpawn.gx,
    gy: playerSpawn.gy,
    facing: "right",
    level: 1,
    hp: cls.baseHp,
    maxHp: cls.baseHp,
    tempHp: 0,
    ac: cls.baseAc,
    speedFt: cls.speedFt,
    stats: { ...cls.baseStats },
    primaryAbility: cls.primaryAbility,
    initiative: 0,
    budget: makeFreshBudget(cls.speedFt),
    spellSlots: cls.maxSpellSlots,
    maxSpellSlots: cls.maxSpellSlots,
    hitDice: 2,
    maxHitDice: 2,
    attackBonusMod: 0,
    damageBonusMod: 0,
    spellDcMod: 0,
    critThreshold: 20,
    conditions: [],
    resistances: [],
    vulnerabilities: [],
    immunities: [],
    abilities: cls.startingAbilities.map((a) => ({ ...a })),
    cooldowns: {},
    unlockedSkills: [],
    boons: [],
    gold: 25,
    xp: 0,
    skillPoints: 1, // Start with 1 skill point so players can taste the skill tree right away!
    alive: true,
  };

  const state: RunState = {
    runSeed,
    floorNumber: 1,
    round: 1,
    phase: "playing",
    floor,
    actors: [player, ...enemies],
    turnOrder: [],
    activeActorIndex: 0,
    selectedAbilityId: player.abilities[0].id,
    combatLog: [
      {
        type: "LogMessage",
        text: `Entered Floor 1 · ${floor.biomeName} (Seed ${runSeed}).`,
      },
    ],
    enemiesDefeated: 0,
    damageDealt: 0,
    boonChoices: [],
    rngStep: 0,
  };

  rollInitiatives(state);
  computeAllEnemyIntents(state);
  return state;
}

export function rollInitiatives(state: RunState): void {
  const rng = getCombatRng(state);
  for (const a of state.actors) {
    if (!a.alive) continue;
    a.initiative = rng.int(1, 20) + abilityMod(a.stats.DEX);
  }
  state.turnOrder = state.actors
    .filter((a) => a.alive)
    .sort((a, b) => {
      if (b.initiative !== a.initiative) return b.initiative - a.initiative;
      if (b.stats.DEX !== a.stats.DEX) return b.stats.DEX - a.stats.DEX;
      return a.id.localeCompare(b.id);
    })
    .map((a) => a.id);
  state.activeActorIndex = 0;

  const first = getActiveActor(state);
  if (first) {
    first.budget = makeFreshBudget(getEffectiveSpeedFt(first));
  }
}

export function computeEnemyIntent(state: RunState, enemy: Actor): void {
  if (!enemy.alive || !enemy.enemyId) return;
  const player = getPlayer(state);
  const arch = ENEMIES[enemy.enemyId];
  const dist = chebyshevDist(enemy.gx, enemy.gy, player.gx, player.gy);
  const dmgHint = `${arch.damageDice.count}d${arch.damageDice.sides}+${Math.max(0, abilityMod(arch.stats[arch.primaryAbility]) + enemy.damageBonusMod)}`;

  if (dist <= arch.attackRange) {
    if (enemy.isBoss && state.round % 3 === 0) {
      enemy.intent = {
        kind: "aoe_windup",
        targetId: player.id,
        targetTile: { gx: player.gx, gy: player.gy },
        aoeRadius: 1,
        label: arch.specialName ?? "Cinder Slam",
        damageHint: "AoE 3d6",
      };
    } else {
      enemy.intent = {
        kind: "attack",
        targetId: player.id,
        label: arch.attackName,
        damageHint: dmgHint,
      };
    }
  } else {
    enemy.intent = {
      kind: "move_attack",
      targetId: player.id,
      label: `Close in · ${arch.attackName}`,
      damageHint: dmgHint,
    };
  }
}

export function computeAllEnemyIntents(state: RunState): void {
  for (const a of state.actors) {
    if (a.team === "enemy" && a.alive) {
      computeEnemyIntent(state, a);
    }
  }
}

function tickStartOfTurn(actor: Actor): void {
  actor.budget = makeFreshBudget(getEffectiveSpeedFt(actor));
  // Decrement cooldowns
  for (const k of Object.keys(actor.cooldowns)) {
    if (actor.cooldowns[k] > 0) actor.cooldowns[k] -= 1;
  }
  // Remove start_of_turn conditions
  actor.conditions = actor.conditions.filter((c) => c.expiresAt !== "start_of_turn");
  if (hasCondition(actor, "Prone")) {
    actor.budget.movementRemainingFt = Math.floor(actor.budget.movementRemainingFt / 2);
    removeCondition(actor, "Prone");
  }
}

export function cloneState(state: RunState): RunState {
  return JSON.parse(JSON.stringify(state)) as RunState;
}

/**
 * Resolve Opportunity Attacks when moving out of hostile melee reach.
 */
function resolveOpportunityAttacks(
  state: RunState,
  mover: Actor,
  fromGx: number,
  fromGy: number,
  toGx: number,
  toGy: number,
  rng: SeededRng,
  events: CombatEvent[]
): boolean {
  if (hasCondition(mover, "Disengaged")) return false;
  for (const foe of state.actors) {
    if (!foe.alive || foe.team === mover.team) continue;
    if (foe.budget.reactionUsed) continue;
    const reach = 1;
    const wasInReach = chebyshevDist(fromGx, fromGy, foe.gx, foe.gy) <= reach;
    const stillInReach = chebyshevDist(toGx, toGy, foe.gx, foe.gy) <= reach;
    if (wasInReach && !stillInReach) {
      foe.budget.reactionUsed = true;
      const adv = hasCondition(mover, "Prone") ? 1 : 0;
      const dis = hasCondition(mover, "Dodging") || hasCondition(foe, "Sapped") ? 1 : 0;
      const roll = rollD20(rng, adv, dis);
      const atkBonus = profBonus(foe.level) + abilityMod(foe.stats[foe.primaryAbility]) + foe.attackBonusMod;
      const targetAc = getEffectiveAc(mover);
      const hit = !roll.isNat1 && (roll.isNat20 || roll.chosen + atkBonus >= targetAc);

      events.push({
        type: "OpportunityAttackTriggered",
        actorId: foe.id,
        targetId: mover.id,
        isCrit: roll.isNat20,
        isMiss: !hit,
        text: `${foe.name} takes an Opportunity Attack (${roll.chosen}+${atkBonus} vs AC ${targetAc})!`,
      });

      if (hit) {
        const dice = foe.enemyId ? ENEMIES[foe.enemyId].damageDice : { count: 1, sides: 6 };
        const dmgType = foe.enemyId ? ENEMIES[foe.enemyId].damageType : "slashing";
        const rolled = rng.rollDice(roll.isNat20 ? dice.count * 2 : dice.count, dice.sides).total;
        const flat = Math.max(1, abilityMod(foe.stats[foe.primaryAbility]) + foe.damageBonusMod);
        applyDamagePipeline(mover, rolled + flat, dmgType, rng, events, "Opportunity Attack");
        if (!mover.alive) return true;
      }
    }
  }
  return false;
}

export function moveActorTo(
  prevState: RunState,
  actorId: string,
  targetGx: number,
  targetGy: number
): { state: RunState; events: CombatEvent[] } {
  const state = cloneState(prevState);
  const events: CombatEvent[] = [];
  const actor = getActor(state, actorId);
  if (!actor || !actor.alive) return { state, events };

  const path = findPathAStar(
    { gx: actor.gx, gy: actor.gy },
    { gx: targetGx, gy: targetGy },
    {
      width: state.floor.width,
      height: state.floor.height,
      isWalkable: (x, y) => isTileWalkable(state, x, y, actor.id),
      getMoveCost: (x, y) => {
        const t = state.floor.tiles.find((tt) => tt.gx === x && tt.gy === y);
        return t?.difficult ? 10 : 5;
      },
    }
  );

  if (!path || path.length === 0) return { state, events };

  const rng = getCombatRng(state);
  let budgetLeft = actor.budget.movementRemainingFt;
  let moved = false;

  for (const step of path) {
    const t = state.floor.tiles.find((tt) => tt.gx === step.gx && tt.gy === step.gy);
    const stepCost = t?.difficult ? 10 : 5;
    if (stepCost > budgetLeft) break;

    const stopped = resolveOpportunityAttacks(state, actor, actor.gx, actor.gy, step.gx, step.gy, rng, events);
    if (stopped) {
      if (actor.team === "player" && !actor.alive) {
        state.phase = "defeat";
        state.deathCause = "Cut down by an Opportunity Attack";
      }
      break;
    }

    const from = { gx: actor.gx, gy: actor.gy };
    if (step.gx > actor.gx) actor.facing = "right";
    else if (step.gx < actor.gx) actor.facing = "left";

    actor.gx = step.gx;
    actor.gy = step.gy;
    budgetLeft -= stepCost;
    moved = true;

    events.push({
      type: "ActorMoved",
      actorId: actor.id,
      from,
      to: { gx: step.gx, gy: step.gy },
      text: `${actor.name} moves to (${step.gx}, ${step.gy}).`,
    });
  }

  actor.budget.movementRemainingFt = budgetLeft;
  if (moved) {
    computeAllEnemyIntents(state);
  }
  state.combatLog = [...state.combatLog.slice(-28), ...events];
  return { state, events };
}

function pushActorAway(
  state: RunState,
  source: Actor,
  target: Actor,
  tiles: number,
  events: CombatEvent[]
): void {
  const dx = Math.sign(target.gx - source.gx);
  const dy = Math.sign(target.gy - source.gy);
  if (dx === 0 && dy === 0) return;

  let curX = target.gx;
  let curY = target.gy;
  for (let i = 0; i < tiles; i++) {
    const nx = curX + dx;
    const ny = curY + dy;
    if (isTileWalkable(state, nx, ny, target.id)) {
      curX = nx;
      curY = ny;
    } else {
      break;
    }
  }
  if (curX !== target.gx || curY !== target.gy) {
    const from = { gx: target.gx, gy: target.gy };
    target.gx = curX;
    target.gy = curY;
    events.push({
      type: "MasteryTriggered",
      actorId: source.id,
      targetId: target.id,
      from,
      to: { gx: curX, gy: curY },
      text: `Push knocks ${target.name} back to (${curX}, ${curY}).`,
    });
  }
}

export function useAbility(
  prevState: RunState,
  abilityId: string,
  targetTile?: { gx: number; gy: number },
  targetActorId?: string
): { state: RunState; events: CombatEvent[] } {
  const state = cloneState(prevState);
  const events: CombatEvent[] = [];
  const player = getPlayer(state);
  const ability = player.abilities.find((a) => a.id === abilityId);
  if (!ability) return { state, events };

  const check = canCastAbility(player, ability);
  if (!check.ok) {
    events.push({ type: "LogMessage", text: check.reason ?? "Cannot use ability." });
    state.combatLog = [...state.combatLog.slice(-28), ...events];
    return { state, events };
  }

  const rng = getCombatRng(state);

  // Spend TurnBudget
  if (ability.cost === "action") player.budget.actionUsed = true;
  if (ability.cost === "bonus") player.budget.bonusActionUsed = true;
  if (ability.usesSpellSlot) {
    player.spellSlots -= 1;
    player.budget.leveledSpellSlotCastThisTurn = true;
  }
  if (ability.cooldown) {
    player.cooldowns[ability.id] = ability.cooldown;
  }

  // Self-target ability
  if (ability.targetType === "self") {
    if (ability.healDice || ability.healFlat) {
      const diceHeal = ability.healDice ? rng.rollDice(ability.healDice.count, ability.healDice.sides).total : 0;
      const totalHeal = diceHeal + (ability.healFlat ?? 0) + player.level;
      player.hp = Math.min(player.maxHp, player.hp + totalHeal);
      events.push({
        type: "HealApplied",
        targetId: player.id,
        amount: totalHeal,
        text: `${player.name} uses ${ability.name} and heals ${totalHeal} HP.`,
      });
    }
    if (ability.tempHp) {
      player.tempHp = Math.max(player.tempHp, ability.tempHp);
      events.push({
        type: "ConditionChanged",
        targetId: player.id,
        text: `${player.name} gains ${ability.tempHp} Temp HP.`,
      });
    }
    if (ability.grantSelfCondition) {
      addCondition(player, ability.grantSelfCondition, player.id, "start_of_turn", 1);
      events.push({
        type: "ConditionChanged",
        targetId: player.id,
        text: `${player.name} gains ${ability.grantSelfCondition}.`,
      });
    }
    state.combatLog = [...state.combatLog.slice(-28), ...events];
    return { state, events };
  }

  // Teleport ability
  if (ability.teleport && targetTile) {
    const dist = chebyshevDist(player.gx, player.gy, targetTile.gx, targetTile.gy);
    if (dist <= ability.rangeTiles && isTileWalkable(state, targetTile.gx, targetTile.gy)) {
      const from = { gx: player.gx, gy: player.gy };
      player.gx = targetTile.gx;
      player.gy = targetTile.gy;
      events.push({
        type: "ActorMoved",
        actorId: player.id,
        from,
        to: targetTile,
        text: `${player.name} blinks to (${targetTile.gx}, ${targetTile.gy})!`,
      });
      computeAllEnemyIntents(state);
    }
    state.combatLog = [...state.combatLog.slice(-28), ...events];
    return { state, events };
  }

  // AoE tile spell
  if (ability.targetType === "tile_aoe" && targetTile && ability.damageDice) {
    const dist = chebyshevDist(player.gx, player.gy, targetTile.gx, targetTile.gy);
    if (dist > ability.rangeTiles) return { state, events };

    const radius = ability.aoeRadius ?? 1;
    const dc = 8 + profBonus(player.level) + abilityMod(player.stats[player.primaryAbility]) + player.spellDcMod;
    events.push({
      type: "LogMessage",
      actorId: player.id,
      aoeTile: targetTile,
      aoeRadius: radius,
      text: `${player.name} casts ${ability.name} (Save DC ${dc})!`,
    });

    const baseRoll = rng.rollDice(ability.damageDice.count, ability.damageDice.sides).total;
    const fullDmg = baseRoll + abilityMod(player.stats[player.primaryAbility]) + player.damageBonusMod;
    const dmgType = ability.damageType ?? "fire";

    for (const foe of state.actors) {
      if (!foe.alive || foe.team !== "enemy") continue;
      if (chebyshevDist(foe.gx, foe.gy, targetTile.gx, targetTile.gy) <= radius) {
        const saveStat = ability.saveAbility ?? "DEX";
        const saveRoll = rng.int(1, 20) + abilityMod(foe.stats[saveStat]);
        const saved = saveRoll >= dc;
        const dmg = saved ? Math.floor(fullDmg / 2) : fullDmg;
        events.push({
          type: "D20Tested",
          actorId: foe.id,
          text: `${foe.name} ${saveStat} save ${saveRoll} vs DC ${dc} (${saved ? "HALF" : "FAIL"}).`,
        });
        const dealt = applyDamagePipeline(foe, dmg, dmgType, rng, events, ability.name);
        state.damageDealt += dealt;
        if (!foe.alive) handleEnemyKill(state, player, foe, events);
        else if (ability.pushTiles) pushActorAway(state, player, foe, ability.pushTiles, events);
      }
    }
    checkFloorClear(state, events);
    state.combatLog = [...state.combatLog.slice(-28), ...events];
    return { state, events };
  }

  // Single-target enemy attack
  if (ability.targetType === "enemy" && targetActorId) {
    const target = getActor(state, targetActorId);
    if (!target || !target.alive) return { state, events };
    const dist = chebyshevDist(player.gx, player.gy, target.gx, target.gy);
    if (dist > ability.rangeTiles) {
      events.push({ type: "LogMessage", text: `${target.name} is out of range (${ability.rangeTiles} tiles).` });
      state.combatLog = [...state.combatLog.slice(-28), ...events];
      return { state, events };
    }

    if (target.gx > player.gx) player.facing = "right";
    else if (target.gx < player.gx) player.facing = "left";

    const adv =
      (hasCondition(player, "Invisible") ? 1 : 0) +
      (hasCondition(target, "Vexed") ? 1 : 0) +
      (hasCondition(target, "Prone") && dist <= 1 ? 1 : 0);
    const dis = hasCondition(player, "Sapped") || (hasCondition(target, "Prone") && dist > 1) ? 1 : 0;

    // Break invisibility & consume Vexed/Sapped on attack
    removeCondition(player, "Invisible");
    removeCondition(player, "Sapped");
    removeCondition(target, "Vexed");

    const atkStat = ability.attackAbility ?? player.primaryAbility;
    const atkBonus = profBonus(player.level) + abilityMod(player.stats[atkStat]) + player.attackBonusMod;
    const roll = rollD20(rng, adv, dis);
    const isCrit = !roll.isNat1 && roll.chosen >= player.critThreshold;
    const hit = !roll.isNat1 && (isCrit || roll.chosen + atkBonus >= getEffectiveAc(target));

    events.push({
      type: "D20Tested",
      actorId: player.id,
      targetId: target.id,
      isCrit,
      isMiss: !hit,
      text: `${player.name} attacks with ${ability.name}: ${roll.chosen}+${atkBonus} vs AC ${getEffectiveAc(target)}${roll.mode !== "normal" ? ` [${roll.mode}]` : ""}${isCrit ? " CRIT!" : hit ? " HIT" : " MISS"}.`,
    });

    if (hit && ability.damageDice) {
      const count = isCrit ? ability.damageDice.count * 2 : ability.damageDice.count;
      let total = rng.rollDice(count, ability.damageDice.sides).total;
      if (ability.bonusDamageDice) {
        const bCount = isCrit ? ability.bonusDamageDice.count * 2 : ability.bonusDamageDice.count;
        total += rng.rollDice(bCount, ability.bonusDamageDice.sides).total;
      }
      total += abilityMod(player.stats[atkStat]) + player.damageBonusMod;
      const dmgType = ability.damageType ?? "slashing";
      const dealt = applyDamagePipeline(target, Math.max(1, total), dmgType, rng, events, ability.name);
      state.damageDealt += dealt;

      if (!target.alive) {
        handleEnemyKill(state, player, target, events);
      } else {
        if (ability.applyCondition) {
          addCondition(target, ability.applyCondition, player.id, "end_of_turn", ability.conditionTurns ?? 2);
          events.push({ type: "ConditionChanged", targetId: target.id, text: `${target.name} is ${ability.applyCondition}!` });
        }
        // Weapon Masteries
        if (ability.mastery === "Vex" || ability.mastery === "Nick") {
          addCondition(target, "Vexed", player.id, "on_attack", 1);
          events.push({ type: "MasteryTriggered", targetId: target.id, text: `Vex: Advantage on your next attack vs ${target.name}.` });
        } else if (ability.mastery === "Slow") {
          addCondition(target, "Slowed", player.id, "start_of_turn", 1);
          events.push({ type: "MasteryTriggered", targetId: target.id, text: `Slow: ${target.name} loses 10 ft speed.` });
        } else if (ability.mastery === "Push" || ability.pushTiles) {
          pushActorAway(state, player, target, ability.pushTiles ?? 2, events);
        } else if (ability.mastery === "Topple") {
          const dc = 8 + profBonus(player.level) + abilityMod(player.stats[atkStat]);
          const save = rng.int(1, 20) + abilityMod(target.stats.CON);
          if (save < dc) {
            addCondition(target, "Prone", player.id, "start_of_turn", 1);
            events.push({ type: "MasteryTriggered", targetId: target.id, text: `Topple! ${target.name} knocked Prone.` });
          }
        }
      }

      // Cleave Mastery hits an adjacent enemy
      if (ability.mastery === "Cleave") {
        const second = state.actors.find(
          (f) =>
            f.alive &&
            f.team === "enemy" &&
            f.id !== target.id &&
            chebyshevDist(f.gx, f.gy, target.gx, target.gy) <= 1 &&
            chebyshevDist(f.gx, f.gy, player.gx, player.gy) <= ability.rangeTiles
        );
        if (second) {
          const cDmg = rng.rollDice(1, ability.damageDice.sides).total;
          const dealt2 = applyDamagePipeline(second, cDmg, dmgType, rng, events, "Cleave");
          state.damageDealt += dealt2;
          if (!second.alive) handleEnemyKill(state, player, second, events);
        }
      }
    }

    checkFloorClear(state, events);
    state.combatLog = [...state.combatLog.slice(-28), ...events];
    return { state, events };
  }

  return { state, events };
}

function handleEnemyKill(state: RunState, player: Actor, foe: Actor, events: CombatEvent[]): void {
  state.enemiesDefeated += 1;
  player.gold += foe.gold;
  player.xp += foe.xp;
  // Level up every 100 * level XP
  const threshold = player.level * 100;
  if (player.xp >= threshold) {
    player.xp -= threshold;
    player.level += 1;
    player.skillPoints += 1;
    player.maxHp += 8;
    player.hp = Math.min(player.maxHp, player.hp + 8);
    player.maxHitDice += 1;
    player.hitDice += 1;
    events.push({
      type: "HealApplied",
      targetId: player.id,
      text: `Level Up! Now Level ${player.level} (+8 Max HP, +1 Skill Point).`,
    });
  }
}

function checkFloorClear(state: RunState, events: CombatEvent[]): void {
  const remaining = state.actors.filter((a) => a.team === "enemy" && a.alive);
  if (remaining.length > 0) return;

  events.push({
    type: "FloorCleared",
    text: `Floor ${state.floorNumber} cleared! Choose a Boon.`,
  });

  const rng = getCombatRng(state);
  const shuffled = rng.shuffle(BOONS);
  state.boonChoices = shuffled.slice(0, 3);
  state.phase = state.floor.isShrineFloor ? "shrine" : "boon_draft";
}

export function endPlayerTurnAndRunEnemies(prevState: RunState): { state: RunState; events: CombatEvent[] } {
  const state = cloneState(prevState);
  const events: CombatEvent[] = [];
  if (state.phase !== "playing") return { state, events };

  const player = getPlayer(state);
  const rng = getCombatRng(state);

  // Run every alive enemy turn smoothly in sequence
  const enemies = state.actors.filter((a) => a.team === "enemy" && a.alive);
  for (const enemy of enemies) {
    if (!player.alive) break;
    tickStartOfTurn(enemy);

    // Poison damage tick
    if (hasCondition(enemy, "Poisoned")) {
      applyDamagePipeline(enemy, 3, "poison", rng, events, "Poison");
      if (!enemy.alive) {
        handleEnemyKill(state, player, enemy, events);
        continue;
      }
    }

    const arch = enemy.enemyId ? ENEMIES[enemy.enemyId] : ENEMIES.skeleton;
    let dist = chebyshevDist(enemy.gx, enemy.gy, player.gx, player.gy);

    // Move closer if out of range
    if (dist > arch.attackRange) {
      const path = findPathAStar(
        { gx: enemy.gx, gy: enemy.gy },
        { gx: player.gx, gy: player.gy },
        {
          width: state.floor.width,
          height: state.floor.height,
          isWalkable: (x, y) => isTileWalkable(state, x, y, enemy.id),
          allowGoalBlocked: true,
        }
      );
      if (path && path.length > 1) {
        let budget = enemy.budget.movementRemainingFt;
        for (let i = 0; i < path.length - 1; i++) {
          const step = path[i];
          if (budget < 5) break;
          if (!isTileWalkable(state, step.gx, step.gy, enemy.id)) break;
          const from = { gx: enemy.gx, gy: enemy.gy };
          if (step.gx > enemy.gx) enemy.facing = "right";
          else if (step.gx < enemy.gx) enemy.facing = "left";
          enemy.gx = step.gx;
          enemy.gy = step.gy;
          budget -= 5;
          events.push({
            type: "ActorMoved",
            actorId: enemy.id,
            from,
            to: { gx: step.gx, gy: step.gy },
            text: `${enemy.name} advances.`,
          });
          if (chebyshevDist(enemy.gx, enemy.gy, player.gx, player.gy) <= arch.attackRange) break;
        }
      }
    }

    dist = chebyshevDist(enemy.gx, enemy.gy, player.gx, player.gy);
    if (dist <= arch.attackRange && player.alive) {
      const adv = hasCondition(player, "Prone") && dist <= 1 ? 1 : 0;
      const dis = hasCondition(player, "Dodging") || hasCondition(player, "Invisible") || hasCondition(enemy, "Sapped") ? 1 : 0;
      const roll = rollD20(rng, adv, dis);
      const atkBonus = profBonus(enemy.level) + abilityMod(enemy.stats[arch.primaryAbility]) + enemy.attackBonusMod;
      const targetAc = getEffectiveAc(player);
      const hit = !roll.isNat1 && (roll.isNat20 || roll.chosen + atkBonus >= targetAc);

      if (enemy.gx > player.gx) enemy.facing = "left";
      else if (enemy.gx < player.gx) enemy.facing = "right";

      events.push({
        type: "D20Tested",
        actorId: enemy.id,
        targetId: player.id,
        isCrit: roll.isNat20,
        isMiss: !hit,
        text: `${enemy.name} uses ${arch.attackName}: ${roll.chosen}+${atkBonus} vs AC ${targetAc}${hit ? (roll.isNat20 ? " CRIT!" : " HIT") : " MISS"}.`,
      });

      if (hit) {
        const count = roll.isNat20 ? arch.damageDice.count * 2 : arch.damageDice.count;
        const dmg =
          rng.rollDice(count, arch.damageDice.sides).total +
          Math.max(0, abilityMod(arch.stats[arch.primaryAbility]) + enemy.damageBonusMod);
        applyDamagePipeline(player, Math.max(1, dmg), arch.damageType, rng, events, enemy.name);
        if (!player.alive) {
          state.phase = "defeat";
          state.deathCause = `Slain by ${enemy.name} (${arch.attackName}) on Floor ${state.floorNumber}`;
        }
      }
    }
  }

  // Advance to next round & player turn
  checkFloorClear(state, events);
  if (state.phase === "playing" && player.alive) {
    state.round += 1;
    tickStartOfTurn(player);
    computeAllEnemyIntents(state);
    events.push({
      type: "TurnStarted",
      actorId: player.id,
      text: `Round ${state.round} · Your turn.`,
    });
  }

  state.combatLog = [...state.combatLog.slice(-28), ...events];
  return { state, events };
}

export function selectBoon(prevState: RunState, boonId: string): RunState {
  const state = cloneState(prevState);
  const player = getPlayer(state);
  const boon: BoonDef | undefined = BOONS.find((b) => b.id === boonId);
  if (!boon) return state;

  player.boons.push(boon.id);
  const e = boon.effect;
  if (e.maxHp) player.maxHp += e.maxHp;
  if (e.heal) player.hp = Math.min(player.maxHp, player.hp + e.heal);
  if (e.tempHp) player.tempHp += e.tempHp;
  if (e.ac) player.ac += e.ac;
  if (e.speedFt) player.speedFt += e.speedFt;
  if (e.attackBonus) player.attackBonusMod += e.attackBonus;
  if (e.damageBonus) player.damageBonusMod += e.damageBonus;
  if (e.spellDcBonus) player.spellDcMod += e.spellDcBonus;
  if (e.maxSpellSlots) {
    player.maxSpellSlots += e.maxSpellSlots;
    player.spellSlots = player.maxSpellSlots;
  }
  if (e.critThreshold) player.critThreshold = Math.max(17, player.critThreshold - e.critThreshold);
  if (e.resistance && !player.resistances.includes(e.resistance)) {
    player.resistances.push(e.resistance);
  }
  if (e.gold) player.gold += e.gold;
  if (e.skillPoint) player.skillPoints += e.skillPoint;

  return advanceToNextFloor(state, `Claimed ${boon.name}!`);
}

export function useShrineOption(
  prevState: RunState,
  option: "rest" | "blessing" | "tome"
): RunState {
  const state = cloneState(prevState);
  const player = getPlayer(state);

  if (option === "rest") {
    player.hp = player.maxHp;
    player.spellSlots = player.maxSpellSlots;
    player.hitDice = player.maxHitDice;
    return advanceToNextFloor(state, "Sanctuary Rest: HP & Spell Slots fully restored.");
  }
  if (option === "blessing") {
    player.maxHp += 10;
    player.hp = Math.min(player.maxHp, player.hp + 15);
    player.damageBonusMod += 1;
    player.tempHp = 10;
    return advanceToNextFloor(state, "Sanctuary Blessing: +10 Max HP, +10 Temp HP, +1 Damage.");
  }
  player.skillPoints += 1;
  player.gold = Math.max(0, player.gold - 0);
  player.hp = Math.min(player.maxHp, player.hp + 12);
  return advanceToNextFloor(state, "Arcane Relic: +1 Skill Point and +12 HP.");
}

export function unlockSkillNode(prevState: RunState, nodeId: string): RunState {
  const state = cloneState(prevState);
  const player = getPlayer(state);
  if (!player.classId || player.skillPoints <= 0) return state;
  if (player.unlockedSkills.includes(nodeId)) return state;

  const cls = CLASSES[player.classId];
  const node = cls.skillTree.find((n) => n.id === nodeId);
  if (!node) return state;
  if (node.requires && !player.unlockedSkills.includes(node.requires)) return state;

  player.skillPoints -= 1;
  player.unlockedSkills.push(node.id);

  if (node.bonusStats) {
    const b = node.bonusStats;
    if (b.maxHp) {
      player.maxHp += b.maxHp;
      player.hp += b.maxHp;
    }
    if (b.ac) player.ac += b.ac;
    if (b.speedFt) player.speedFt += b.speedFt;
    if (b.attackBonus) player.attackBonusMod += b.attackBonus;
    if (b.damageBonus) player.damageBonusMod += b.damageBonus;
    if (b.spellDcBonus) player.spellDcMod += b.spellDcBonus;
    if (b.critRange) player.critThreshold = Math.max(17, player.critThreshold - b.critRange);
  }
  if (node.id === "w_t1_b") {
    player.maxSpellSlots += 1;
    player.spellSlots += 1;
  }
  if (node.unlocksAbility && !player.abilities.some((a) => a.id === node.unlocksAbility!.id)) {
    player.abilities.push({ ...node.unlocksAbility });
  }

  state.combatLog = [
    ...state.combatLog.slice(-28),
    { type: "LogMessage", text: `Unlocked Skill: ${node.name}!` },
  ];
  return state;
}

export function advanceToNextFloor(prevState: RunState, note?: string): RunState {
  const state = cloneState(prevState);
  const player = getPlayer(state);
  const nextFloorNum = state.floorNumber + 1;
  const { floor, enemies, playerSpawn } = createArenaFloor(state.runSeed, nextFloorNum);

  player.gx = playerSpawn.gx;
  player.gy = playerSpawn.gy;
  player.budget = makeFreshBudget(player.speedFt);
  player.conditions = [];
  player.cooldowns = {};
  // Short-rest recharge between floors: recover 1 spell slot & small heal
  player.spellSlots = Math.min(player.maxSpellSlots, player.spellSlots + 1);
  player.hp = Math.min(player.maxHp, player.hp + Math.round(player.maxHp * 0.2));

  state.floorNumber = nextFloorNum;
  state.round = 1;
  state.phase = "playing";
  state.floor = floor;
  state.actors = [player, ...enemies];
  state.boonChoices = [];

  rollInitiatives(state);
  computeAllEnemyIntents(state);

  state.combatLog = [
    ...state.combatLog.slice(-24),
    {
      type: "LogMessage",
      text: `${note ? note + " · " : ""}Descended to Floor ${nextFloorNum} · ${floor.biomeName}.`,
    },
  ];
  return state;
}
