"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Flame,
  Shield,
  Sword,
  Heart,
  Zap,
  Crown,
  Sparkles,
  Footprints,
  Volume2,
  VolumeX,
  Skull,
  Eye,
  Wind,
  RotateCcw,
  GitBranch,
  X,
  Crosshair,
  ChevronRight,
} from "lucide-react";
import { ArenaRenderer } from "@/game/pixi/ArenaRenderer";
import { sound } from "@/game/audio/sound";
import { CLASS_LIST, CLASSES } from "@/game/data/classes";
import {
  canCastAbility,
  createInitialRun,
  endPlayerTurnAndRunEnemies,
  getEffectiveAc,
  getPlayer,
  moveActorTo,
  selectBoon,
  unlockSkillNode,
  useAbility,
  useShrineOption,
} from "@/game/rules/combat";
import { generateRunSeed } from "@/game/rules/rng";
import {
  clearActiveRun,
  loadMetaProfile,
  recordCompletedRun,
  saveActiveRun,
  saveMetaProfile,
} from "@/game/rules/storage";
import {
  AbilityDef,
  Actor,
  ClassId,
  CombatEvent,
  MetaProfile,
  RunState,
} from "@/game/rules/types";

function AbilityIcon({ icon, className = "w-4 h-4" }: { icon: string; className?: string }) {
  switch (icon) {
    case "sword":
      return <Sword className={className} />;
    case "shield":
      return <Shield className={className} />;
    case "dagger":
      return <Crosshair className={className} />;
    case "flame":
      return <Flame className={className} />;
    case "bolt":
      return <Zap className={className} />;
    case "spark":
      return <Sparkles className={className} />;
    case "boot":
      return <Footprints className={className} />;
    case "heart":
      return <Heart className={className} />;
    case "skull":
      return <Skull className={className} />;
    case "wind":
      return <Wind className={className} />;
    case "eye":
      return <Eye className={className} />;
    case "crown":
      return <Crown className={className} />;
    default:
      return <Sword className={className} />;
  }
}

export default function GameShell() {
  const [selectedClass, setSelectedClass] = useState<ClassId>("fighter");
  const [runState, setRunState] = useState<RunState | null>(null);
  const [meta, setMeta] = useState<MetaProfile>({
    bestFloor: 1,
    totalRuns: 0,
    totalKills: 0,
    bossesSlain: 0,
    recentRuns: [],
    muted: false,
  });
  const [hoveredActor, setHoveredActor] = useState<Actor | null>(null);
  const [showSkillTree, setShowSkillTree] = useState(false);

  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<ArenaRenderer | null>(null);
  const stateRef = useRef<RunState | null>(null);
  const combatLogRef = useRef<HTMLDivElement | null>(null);
  stateRef.current = runState;

  useEffect(() => {
    const loaded = loadMetaProfile();
    setMeta(loaded);
    sound.setMuted(loaded.muted);
  }, []);

  useEffect(() => {
    if (combatLogRef.current) {
      combatLogRef.current.scrollTop = combatLogRef.current.scrollHeight;
    }
  }, [runState?.combatLog.length]);

  const triggerSoundFromEvents = useCallback((events: CombatEvent[]) => {
    for (const ev of events) {
      if (ev.type === "ActorMoved") sound.step();
      else if (ev.type === "DamageApplied") sound.hit(Boolean(ev.isCrit));
      else if (ev.type === "D20Tested" && ev.isMiss) sound.miss();
      else if (ev.type === "HealApplied") sound.heal();
      else if (ev.type === "FloorCleared") sound.boonChime();
      else if (ev.type === "LogMessage" && ev.aoeTile) sound.spell();
    }
  }, []);

  const commitTransition = useCallback(
    (next: RunState, events: CombatEvent[] = []) => {
      const prevPhase = stateRef.current?.phase;
      setRunState(next);
      rendererRef.current?.syncState(next);
      if (events.length > 0) {
        rendererRef.current?.playEvents(events);
        triggerSoundFromEvents(events);
      }
      if (next.phase === "defeat" && prevPhase !== "defeat") {
        clearActiveRun();
        const player = getPlayer(next);
        const updated = recordCompletedRun(
          player.classId ?? "fighter",
          next.runSeed,
          next.floorNumber,
          next.enemiesDefeated,
          next.floor.isBossFloor ? 1 : 0
        );
        setMeta(updated);
      } else if (next.phase === "playing") {
        saveActiveRun(next);
      }
    },
    [triggerSoundFromEvents]
  );

  const handleTileClick = useCallback(
    (gx: number, gy: number) => {
      const cur = stateRef.current;
      if (!cur || cur.phase !== "playing" || showSkillTree) return;
      const player = getPlayer(cur);
      const selectedAbility = player.abilities.find((a) => a.id === cur.selectedAbilityId);
      const targetActor = cur.actors.find((a) => a.alive && a.gx === gx && a.gy === gy);

      // 1) Teleport or AoE tile cast
      if (
        selectedAbility &&
        selectedAbility.targetType === "tile_aoe" &&
        canCastAbility(player, selectedAbility).ok
      ) {
        const dist = Math.max(Math.abs(gx - player.gx), Math.abs(gy - player.gy));
        if (dist <= selectedAbility.rangeTiles && (selectedAbility.teleport ? !targetActor : true)) {
          const res = useAbility(cur, selectedAbility.id, { gx, gy });
          commitTransition(res.state, res.events);
          return;
        }
      }

      // 2) Attack clicked enemy
      if (targetActor && targetActor.team === "enemy") {
        const attackAbility =
          selectedAbility && selectedAbility.targetType === "enemy"
            ? selectedAbility
            : player.abilities.find((a) => a.targetType === "enemy");
        if (attackAbility && canCastAbility(player, attackAbility).ok) {
          const res = useAbility(cur, attackAbility.id, undefined, targetActor.id);
          commitTransition(res.state, res.events);
        }
        return;
      }

      // 3) Move to open stone tile
      if (!targetActor && player.budget.movementRemainingFt >= 5) {
        const res = moveActorTo(cur, player.id, gx, gy);
        if (res.events.length > 0) {
          commitTransition(res.state, res.events);
        }
      }
    },
    [commitTransition, showSkillTree]
  );

  // Mount / tear down PixiJS renderer cleanly while a run is active
  useEffect(() => {
    if (!runState || !canvasHostRef.current) return;
    const renderer = new ArenaRenderer({
      onTileClick: (gx, gy) => handleTileClick(gx, gy),
      onTileHover: (_gx, _gy, actor) => setHoveredActor(actor),
    });
    rendererRef.current = renderer;
    void renderer.init(canvasHostRef.current).then(() => {
      if (stateRef.current) renderer.syncState(stateRef.current);
    });

    return () => {
      renderer.destroy();
      rendererRef.current = null;
    };
    // Only create/destroy renderer when entering or leaving a run
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(runState)]);

  const handleStartRun = (classId: ClassId) => {
    sound.startAmbient();
    sound.uiClick();
    const seed = generateRunSeed();
    const initial = createInitialRun(classId, seed);
    setShowSkillTree(false);
    setRunState(initial);
    saveActiveRun(initial);
    if (initial.floor.isBossFloor) sound.bossGong();
  };

  const handleSelectAbility = (ability: AbilityDef) => {
    const cur = stateRef.current;
    if (!cur || cur.phase !== "playing") return;
    sound.uiClick();
    if (ability.targetType === "self") {
      const res = useAbility(cur, ability.id);
      commitTransition(res.state, res.events);
      return;
    }
    const next = { ...cur, selectedAbilityId: ability.id };
    setRunState(next);
    rendererRef.current?.syncState(next);
  };

  const handleEndTurn = () => {
    const cur = stateRef.current;
    if (!cur || cur.phase !== "playing") return;
    sound.uiClick();
    const res = endPlayerTurnAndRunEnemies(cur);
    commitTransition(res.state, res.events);
  };

  const handleToggleMute = () => {
    const nextMuted = !meta.muted;
    sound.setMuted(nextMuted);
    const updated = { ...meta, muted: nextMuted };
    setMeta(updated);
    saveMetaProfile(updated);
  };

  // Keyboard shortcuts: 1-6 abilities, Space/Enter End Turn, K Skill Tree
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const cur = stateRef.current;
      if (!cur || cur.phase !== "playing") return;
      if (e.key === "k" || e.key === "K") {
        setShowSkillTree((v) => !v);
        return;
      }
      if (e.key === "Escape") {
        setShowSkillTree(false);
        return;
      }
      if (showSkillTree) return;
      const num = parseInt(e.key, 10);
      if (!Number.isNaN(num) && num >= 1 && num <= 6) {
        const player = getPlayer(cur);
        const ab = player.abilities[num - 1];
        if (ab) handleSelectAbility(ab);
      } else if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        handleEndTurn();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showSkillTree]);

  // ========== TITLE SCREEN ==========
  if (!runState) {
    return (
      <div className="relative w-screen h-screen overflow-hidden bg-[#0c0b10]">
        <img
          src="/assets/art/title_key_art.jpg"
          alt="Sunken obsidian coliseum arena"
          className="absolute inset-0 w-full h-full object-cover object-center scale-[1.01]"
        />
        {/* Dramatic vignette preserving bright rune arena on right */}
        <div
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(95deg, rgba(10,9,14,0.96) 0%, rgba(12,10,16,0.86) 44%, rgba(12,10,16,0.28) 100%)",
          }}
        />
        <div className="relative z-10 h-full max-w-6xl mx-auto px-8 py-10 flex flex-col justify-between">
          {/* Header bar */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-2.5 h-2.5 rotate-45 bg-[#d9a13b]" />
              <span className="font-display tracking-[0.22em] text-sm text-[#e5c17b]">
                D&amp;D 5.5E Isometric Arena
              </span>
            </div>
            <div className="flex items-center gap-4 text-xs text-[#cbbda4]">
              <span>Best Floor: <strong className="text-[#f5c76b]">{meta.bestFloor}</strong></span>
              <span>Slain: <strong className="text-[#ede4d3]">{meta.totalKills}</strong></span>
              <button
                onClick={handleToggleMute}
                className="p-2 rounded-lg panel-obsidian hover:border-[#f5c76b]/60 cursor-pointer"
                aria-label="Toggle audio"
              >
                {meta.muted ? <VolumeX className="w-4 h-4 text-[#9e9381]" /> : <Volume2 className="w-4 h-4 text-[#f5c76b]" />}
              </button>
            </div>
          </div>

          {/* Main hero + class selection */}
          <div className="max-w-2xl space-y-6">
            <div className="space-y-3">
              <h1 className="font-display text-6xl md:text-7xl font-black tracking-wide text-[#f6ebd7] leading-none drop-shadow-[0_6px_28px_rgba(0,0,0,0.85)]">
                PROJECT ROUGE
              </h1>
              <p className="text-[#c9bda8] text-base max-w-xl leading-relaxed">
                Descend the sunken obsidian pit. Master D&amp;D 5.5E Turn Budgets, Weapon Masteries,
                and branching class skill trees across escalating isometric arenas.
              </p>
            </div>

            {/* 3 Playable Hero Cards with Nano Banana painted sprites */}
            <div className="grid grid-cols-3 gap-3.5">
              {CLASS_LIST.map((cls) => {
                const active = selectedClass === cls.id;
                return (
                  <button
                    key={cls.id}
                    onClick={() => {
                      sound.uiClick();
                      setSelectedClass(cls.id);
                    }}
                    className={`group relative rounded-xl p-3 text-left transition-all cursor-pointer panel-obsidian ${
                      active
                        ? "ring-2 ring-[#e5b34e] bg-[#1e1a26]/95 -translate-y-0.5"
                        : "opacity-80 hover:opacity-100 hover:border-[#d9a13b]/60"
                    }`}
                  >
                    <div className="relative h-28 pt-1.5 flex items-end justify-center overflow-hidden rounded-lg bg-gradient-to-b from-black/20 to-black/55 mb-2.5">
                      <img
                        src={`/assets/sprites/${cls.spriteKey}.png`}
                        alt={cls.name}
                        className="max-h-[96%] max-w-[96%] w-auto object-contain transition-transform duration-200 group-hover:scale-105 drop-shadow-[0_8px_12px_rgba(0,0,0,0.75)]"
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="font-display font-bold text-sm text-[#f6ebd7]">
                        {cls.name}
                      </span>
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: cls.accentColor }}
                      />
                    </div>
                    <div className="text-[11px] text-[#b4a790] mt-0.5 leading-snug">
                      {cls.baseHp} HP · AC {cls.baseAc} · {cls.primaryAbility}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Selected Class Detail & CTA */}
            <div className="flex flex-wrap items-center gap-4 pt-1">
              <button
                onClick={() => handleStartRun(selectedClass)}
                className="btn-brass px-8 py-3.5 rounded-xl font-display font-bold tracking-wider text-base flex items-center gap-2 cursor-pointer"
              >
                Enter the Arena
                <ChevronRight className="w-5 h-5" />
              </button>
              <div className="text-xs text-[#b8ab95] max-w-xs leading-relaxed">
                {CLASSES[selectedClass].tagline}
              </div>
            </div>
          </div>

          <div className="text-[11px] text-[#8f8370] flex items-center gap-5">
            <span>Left-click tile to move or attack</span>
            <span>Right-drag to pan · Scroll to zoom</span>
            <span>Keys 1–6 abilities · Space end turn · K skill tree</span>
          </div>
        </div>
      </div>
    );
  }

  // ========== ACTIVE ARENA RUN ==========
  const player = getPlayer(runState);
  const classDef = player.classId ? CLASSES[player.classId] : CLASSES.fighter;
  const aliveEnemies = runState.actors.filter((a) => a.team === "enemy" && a.alive);
  const boss = aliveEnemies.find((a) => a.isBoss);
  const playerHpPct = Math.max(0, Math.min(100, (player.hp / Math.max(1, player.maxHp)) * 100));

  return (
    <div
      className="relative w-screen h-screen overflow-hidden"
      style={{
        background:
          "radial-gradient(circle at 50% 42%, #1d1a26 0%, #0f0e15 58%, #07060a 100%)",
      }}
    >
      {/* PixiJS v8 Full-Viewport Isometric Canvas */}
      <div ref={canvasHostRef} className="absolute inset-0 w-full h-full" />

      {/* Non-blocking React HUD Overlay */}
      <div className="relative z-10 pointer-events-none w-full h-full flex flex-col justify-between p-4">
        {/* TOP BAR */}
        <div className="flex items-start justify-between gap-4">
          {/* Player Vital Card */}
          <div className="pointer-events-auto panel-obsidian rounded-xl px-3.5 py-2.5 flex items-center gap-3.5 min-w-[270px]">
            <div className="w-12 h-12 rounded-lg bg-black/50 border border-[#d9a13b]/40 overflow-hidden flex items-end justify-center shrink-0">
              <img
                src={`/assets/sprites/${player.spriteKey}.png`}
                alt={player.name}
                className="h-12 w-auto object-contain"
              />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-display font-bold text-sm text-[#f6ebd7] truncate">
                  {player.name} <span className="text-[#d9a13b] text-xs">Lv.{player.level}</span>
                </span>
                <span className="text-[11px] font-semibold text-[#cbd5e1]">
                  AC {getEffectiveAc(player)}
                </span>
              </div>
              <div className="mt-1 h-2.5 rounded-full bg-black/70 overflow-hidden border border-white/10 relative">
                <div
                  className="h-full bg-gradient-to-r from-[#9e2424] to-[#e0483e] transition-all duration-200"
                  style={{ width: `${playerHpPct}%` }}
                />
              </div>
              <div className="mt-1 flex items-center justify-between text-[11px] text-[#c7baa3]">
                <span>
                  {player.hp}/{player.maxHp} HP
                  {player.tempHp > 0 && (
                    <span className="text-[#38bdf8] ml-1.5">+{player.tempHp} tmp</span>
                  )}
                </span>
                <span className="text-[#f5c76b] font-medium">{player.gold}g</span>
              </div>
            </div>
          </div>

          {/* Center Floor & Boss Banner */}
          <div className="flex flex-col items-center gap-2">
            <div className="pointer-events-auto panel-obsidian rounded-full px-5 py-1.5 flex items-center gap-3 text-xs">
              <span className="font-display font-bold text-[#f5c76b] tracking-wider">
                Floor {runState.floorNumber}
              </span>
              <span className="text-[#786e5f]">•</span>
              <span className="text-[#e8decb]">{runState.floor.biomeName}</span>
              <span className="text-[#786e5f]">•</span>
              <span className="text-[#b5a78f]">Round {runState.round}</span>
              <span className="text-[#786e5f]">•</span>
              <span className="text-[#998d79]">{aliveEnemies.length} left</span>
            </div>

            {boss && (
              <div className="panel-obsidian rounded-lg px-4 py-1.5 min-w-[280px] border-[#ef4444]/50">
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="font-display font-bold text-[#fca5a5] tracking-wider flex items-center gap-1.5">
                    <Crown className="w-3.5 h-3.5 text-[#f59e0b]" /> {boss.name}
                  </span>
                  <span className="text-[#ede4d3]">
                    {boss.hp}/{boss.maxHp}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-black/75 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-[#b91c1c] to-[#f59e0b] transition-all duration-200"
                    style={{ width: `${Math.max(0, (boss.hp / boss.maxHp) * 100)}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Top-right Controls */}
          <div className="pointer-events-auto flex items-center gap-2">
            <button
              onClick={() => {
                sound.uiClick();
                setShowSkillTree(true);
              }}
              className={`panel-obsidian px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer hover:border-[#f5c76b] ${
                player.skillPoints > 0 ? "ring-1 ring-[#f5c76b] text-[#f5c76b]" : "text-[#e5d9c3]"
              }`}
            >
              <GitBranch className="w-3.5 h-3.5" />
              Skills
              {player.skillPoints > 0 && (
                <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-[#f5c76b] text-[#120f08] font-bold text-[10px]">
                  {player.skillPoints}
                </span>
              )}
            </button>
            <button
              onClick={handleToggleMute}
              className="panel-obsidian p-2 rounded-xl cursor-pointer hover:border-[#f5c76b]"
              aria-label="Toggle audio"
            >
              {meta.muted ? (
                <VolumeX className="w-4 h-4 text-[#9e9381]" />
              ) : (
                <Volume2 className="w-4 h-4 text-[#f5c76b]" />
              )}
            </button>
            <button
              onClick={() => {
                sound.uiClick();
                setRunState(null);
              }}
              className="panel-obsidian px-3 py-2 rounded-xl text-xs text-[#cbbda4] hover:text-white cursor-pointer"
            >
              Menu
            </button>
          </div>
        </div>

        {/* MIDDLE SIDE: Hovered Enemy Inspector + Compact Combat Log */}
        <div className="flex-1 flex items-center justify-between my-2">
          <div className="w-56">
            {hoveredActor && hoveredActor.team === "enemy" && (
              <div className="panel-obsidian rounded-xl p-3 space-y-1.5 border-[#ef4444]/40">
                <div className="flex items-center justify-between">
                  <span className="font-display font-bold text-sm text-[#fde8e8]">
                    {hoveredActor.name}
                  </span>
                  <span className="text-[11px] text-[#fca5a5]">AC {hoveredActor.ac}</span>
                </div>
                <div className="text-xs text-[#d6c8b2]">
                  HP: <strong>{hoveredActor.hp}</strong> / {hoveredActor.maxHp}
                </div>
                {hoveredActor.intent && (
                  <div className="text-[11px] text-[#f5c76b] pt-1 border-t border-white/10">
                    Intent: {hoveredActor.intent.label} ({hoveredActor.intent.damageHint})
                  </div>
                )}
                {hoveredActor.conditions.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {hoveredActor.conditions.map((c) => (
                      <span
                        key={c.id}
                        className="px-1.5 py-0.5 rounded bg-[#2dd4bf]/20 text-[#5eead4] text-[10px] font-medium"
                      >
                        {c.id}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div
            ref={combatLogRef}
            className="w-64 self-end panel-obsidian rounded-xl px-3 py-2.5 max-h-40 overflow-y-auto pointer-events-auto"
          >
            <div className="space-y-1 text-[11px] leading-snug">
              {runState.combatLog.slice(-6).map((entry, idx) => (
                <div
                  key={idx}
                  className={
                    entry.type === "DamageApplied"
                      ? "text-[#fca5a5]"
                      : entry.type === "HealApplied"
                        ? "text-[#6ee7b7]"
                        : entry.type === "MasteryTriggered"
                          ? "text-[#5eead4]"
                          : "text-[#c4b69f]"
                  }
                >
                  {entry.text}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* BOTTOM TACTICAL DOCK */}
        <div className="flex items-end justify-center">
          <div className="pointer-events-auto panel-obsidian rounded-2xl p-2.5 flex flex-wrap items-center gap-3 max-w-full">
            {/* TurnBudget Pips */}
            <div className="flex flex-col gap-1 px-2.5 border-r border-white/10 min-w-[108px]">
              <div className="flex items-center gap-2 text-[11px]">
                <span
                  className={`w-2.5 h-2.5 rounded-full ${
                    !player.budget.actionUsed ? "bg-[#f5c76b] shadow-[0_0_8px_#f5c76b]" : "bg-white/15"
                  }`}
                />
                <span className={!player.budget.actionUsed ? "text-[#f6ebd7]" : "text-[#786e5f]"}>
                  Action
                </span>
              </div>
              <div className="flex items-center gap-2 text-[11px]">
                <span
                  className={`w-2.5 h-2.5 rounded-full ${
                    !player.budget.bonusActionUsed ? "bg-[#2dd4bf] shadow-[0_0_8px_#2dd4bf]" : "bg-white/15"
                  }`}
                />
                <span className={!player.budget.bonusActionUsed ? "text-[#f6ebd7]" : "text-[#786e5f]"}>
                  Bonus
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-[#cbd5e1] mt-0.5">
                <span>Move {player.budget.movementRemainingFt}ft</span>
                {player.maxSpellSlots > 0 && (
                  <span className="text-[#fbbf24]">◆ {player.spellSlots}/{player.maxSpellSlots}</span>
                )}
              </div>
            </div>

            {/* Ability Buttons */}
            <div className="flex items-center gap-2 flex-wrap">
              {player.abilities.map((ab, idx) => {
                const check = canCastAbility(player, ab);
                const selected = runState.selectedAbilityId === ab.id;
                const cd = player.cooldowns[ab.id] ?? 0;
                return (
                  <button
                    key={ab.id}
                    onClick={() => handleSelectAbility(ab)}
                    disabled={!check.ok}
                    title={ab.description}
                    className={`relative rounded-xl px-3 py-2 text-left transition-all border min-w-[122px] ${
                      selected
                        ? "bg-[#2c2419] border-[#f5c76b] shadow-[0_0_16px_rgba(245,199,107,0.28)]"
                        : "bg-black/35 border-white/10 hover:border-[#d9a13b]/55"
                    } ${check.ok ? "cursor-pointer" : "opacity-45 cursor-not-allowed"}`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="flex items-center gap-1.5 text-xs font-semibold text-[#f6ebd7]">
                        <AbilityIcon icon={ab.icon} className="w-3.5 h-3.5 text-[#f5c76b]" />
                        {ab.name}
                      </span>
                      <span className="text-[10px] text-[#8f8370]">{idx + 1}</span>
                    </div>
                    <div className="text-[10px] text-[#b8aa93] mt-0.5 truncate">
                      {cd > 0 ? `Cooldown ${cd}t` : ab.shortTag}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* End Turn CTA */}
            <button
              onClick={handleEndTurn}
              className="btn-brass px-5 py-3 rounded-xl font-display font-bold text-sm tracking-wide cursor-pointer shrink-0"
            >
              End Turn
            </button>
          </div>
        </div>
      </div>

      {/* ========== BOON DRAFT MODAL ========== */}
      {runState.phase === "boon_draft" && (
        <div className="absolute inset-0 z-30 bg-black/75 backdrop-blur-sm flex items-center justify-center p-6">
          <div className="panel-obsidian rounded-2xl max-w-3xl w-full p-7 space-y-6">
            <div className="text-center space-y-1.5">
              <h2 className="font-display text-3xl font-bold text-[#f5c76b]">
                Floor {runState.floorNumber} Cleared
              </h2>
              <p className="text-sm text-[#c7baa3]">
                Claim one Relic, Mastery, or Arcana Boon before descending deeper.
              </p>
            </div>
            <div className="grid md:grid-cols-3 gap-4">
              {runState.boonChoices.map((boon) => {
                const rarityBorder =
                  boon.rarity === "legendary"
                    ? "border-[#f59e0b]"
                    : boon.rarity === "rare"
                      ? "border-[#2dd4bf]"
                      : "border-white/20";
                return (
                  <button
                    key={boon.id}
                    onClick={() => {
                      sound.boonChime();
                      const next = selectBoon(runState, boon.id);
                      commitTransition(next);
                      if (next.floor.isBossFloor) sound.bossGong();
                    }}
                    className={`rounded-xl p-4 bg-[#14111c] hover:bg-[#1e1929] border ${rarityBorder} text-left transition-all hover:-translate-y-1 cursor-pointer flex flex-col justify-between gap-4`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] uppercase tracking-wider text-[#d9a13b]">
                          {boon.rarity} {boon.category}
                        </span>
                        <AbilityIcon icon={boon.icon} className="w-4 h-4 text-[#f5c76b]" />
                      </div>
                      <div className="font-display font-bold text-lg text-[#f6ebd7]">
                        {boon.name}
                      </div>
                      <p className="text-xs text-[#c7baa3] leading-relaxed">{boon.description}</p>
                    </div>
                    <span className="text-xs font-semibold text-[#f5c76b]">Claim Boon →</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ========== SANCTUARY SHRINE MODAL (every 3rd floor) ========== */}
      {runState.phase === "shrine" && (
        <div className="absolute inset-0 z-30 bg-black/75 backdrop-blur-sm flex items-center justify-center p-6">
          <div className="panel-obsidian rounded-2xl max-w-2xl w-full p-7 space-y-6">
            <div className="text-center space-y-2">
              <img
                src="/assets/props/prop_shrine.png"
                alt="Sanctuary Shrine"
                className="h-24 w-auto mx-auto drop-shadow-[0_0_24px_rgba(245,199,107,0.5)]"
              />
              <h2 className="font-display text-3xl font-bold text-[#f5c76b]">
                Sanctuary Vault
              </h2>
              <p className="text-sm text-[#c7baa3]">
                The ancient altar hums with amber warmth. Choose your blessing before Floor{" "}
                {runState.floorNumber + 1}.
              </p>
            </div>
            <div className="grid md:grid-cols-3 gap-3.5">
              {[
                {
                  id: "rest" as const,
                  title: "Long Rest",
                  desc: "Restore 100% HP, all Spell Slots, and Hit Dice.",
                },
                {
                  id: "blessing" as const,
                  title: "Amber Ward",
                  desc: "+10 Max HP, +10 Temp HP, and +1 Damage.",
                },
                {
                  id: "tome" as const,
                  title: "Ancient Relic",
                  desc: "Gain +1 Skill Point immediately and heal 12 HP.",
                },
              ].map((opt) => (
                <button
                  key={opt.id}
                  onClick={() => {
                    sound.heal();
                    const next = useShrineOption(runState, opt.id);
                    commitTransition(next);
                    if (next.floor.isBossFloor) sound.bossGong();
                  }}
                  className="rounded-xl p-4 bg-[#14111c] hover:bg-[#1e1929] border border-[#d9a13b]/40 hover:border-[#f5c76b] text-left cursor-pointer transition-all"
                >
                  <div className="font-display font-bold text-base text-[#f6ebd7] mb-1">
                    {opt.title}
                  </div>
                  <p className="text-xs text-[#c7baa3] leading-relaxed">{opt.desc}</p>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ========== BRANCHING 3-TIER SKILL TREE MODAL ========== */}
      {showSkillTree && (
        <div className="absolute inset-0 z-40 bg-black/75 backdrop-blur-sm flex items-center justify-center p-6">
          <div className="panel-obsidian rounded-2xl max-w-2xl w-full p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <h2 className="font-display text-2xl font-bold text-[#f5c76b]">
                  {classDef.name} Skill Tree
                </h2>
                <p className="text-xs text-[#c7baa3]">
                  Available Skill Points:{" "}
                  <strong className="text-[#f5c76b]">{player.skillPoints}</strong>
                </p>
              </div>
              <button
                onClick={() => setShowSkillTree(false)}
                className="p-2 rounded-lg hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3.5">
              {classDef.skillTree.map((node) => {
                const unlocked = player.unlockedSkills.includes(node.id);
                const reqMet = !node.requires || player.unlockedSkills.includes(node.requires);
                const canBuy = !unlocked && reqMet && player.skillPoints > 0;
                return (
                  <button
                    key={node.id}
                    disabled={!canBuy}
                    onClick={() => {
                      sound.boonChime();
                      const next = unlockSkillNode(runState, node.id);
                      commitTransition(next);
                    }}
                    className={`rounded-xl p-3.5 text-left border transition-all ${
                      unlocked
                        ? "bg-[#262015] border-[#f5c76b]"
                        : canBuy
                          ? "bg-[#15121d] border-[#2dd4bf]/70 hover:bg-[#1e192a] cursor-pointer"
                          : "bg-black/30 border-white/10 opacity-50 cursor-not-allowed"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[10px] uppercase tracking-wider text-[#d9a13b]">
                        Tier {node.tier} · Branch {node.branch}
                      </span>
                      {unlocked && (
                        <span className="text-[10px] font-bold text-[#f5c76b]">UNLOCKED</span>
                      )}
                    </div>
                    <div className="font-display font-bold text-sm text-[#f6ebd7]">
                      {node.name}
                    </div>
                    <p className="text-[11px] text-[#c4b69f] mt-1 leading-snug">{node.summary}</p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ========== DEFEAT SUMMARY MODAL ========== */}
      {runState.phase === "defeat" && (
        <div className="absolute inset-0 z-40 bg-black/80 backdrop-blur-sm flex items-center justify-center p-6">
          <div className="panel-obsidian rounded-2xl max-w-md w-full p-7 text-center space-y-5 border-[#ef4444]/50">
            <Skull className="w-12 h-12 text-[#ef4444] mx-auto" />
            <div className="space-y-1">
              <h2 className="font-display text-3xl font-bold text-[#fca5a5]">Fallen in the Pit</h2>
              <p className="text-xs text-[#c7baa3]">{runState.deathCause}</p>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center bg-black/40 rounded-xl p-3 border border-white/10">
              <div>
                <div className="text-lg font-bold text-[#f5c76b]">{runState.floorNumber}</div>
                <div className="text-[10px] text-[#9e9381]">Floor</div>
              </div>
              <div>
                <div className="text-lg font-bold text-[#ede4d3]">{runState.enemiesDefeated}</div>
                <div className="text-[10px] text-[#9e9381]">Slain</div>
              </div>
              <div>
                <div className="text-lg font-bold text-[#2dd4bf]">{runState.damageDealt}</div>
                <div className="text-[10px] text-[#9e9381]">Damage</div>
              </div>
            </div>
            <div className="text-[11px] text-[#8f8370]">Run Seed: {runState.runSeed}</div>
            <div className="flex gap-3 justify-center">
              <button
                onClick={() => handleStartRun(player.classId ?? "fighter")}
                className="btn-brass px-6 py-2.5 rounded-xl font-display font-bold text-sm flex items-center gap-2 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                Play Again
              </button>
              <button
                onClick={() => setRunState(null)}
                className="panel-obsidian px-5 py-2.5 rounded-xl text-sm text-[#e5d9c3] cursor-pointer"
              >
                Change Hero
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
