"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Flame,
  Users,
  BookOpen,
  Backpack,
  ScrollText,
  Volume2,
  VolumeX,
  Skull,
  Crown,
  ChevronRight,
  Sword,
  Footprints,
  Sparkles,
  X,
  Shield,
  RotateCcw,
} from "lucide-react";
import { sound } from "@/game/audio/sound";
import { V2_CLASS_LIST, V2_CLASSES, xpForNextLevel } from "@/game/v2/classes";
import {
  acceptOrCompleteQuest,
  combatHeroAct,
  combatHeroMove,
  createInitialWorld,
  endCombatTurn,
  getCurrentFloor,
  getHeroEffectiveAc,
  getHeroEffectiveMaxHp,
  isOverworldWalkable,
  learnSpellAtBonfire,
  recruitAlly,
  respawnAtBonfire,
  restAtBonfire,
  stepPartyTo,
  togglePreparedSpell,
  useItemOnHero,
} from "@/game/v2/engine";
import { findHexPath, hexDistance } from "@/game/v2/hex";
import { HexWorldRenderer } from "@/game/v2/HexWorldRenderer";
import { ITEMS } from "@/game/v2/items";
import { maxSpellLevelForHeroLevel, SPELL_LIST, SPELLS } from "@/game/v2/spells";
import { ClassId, FloatingEvent, WorldState } from "@/game/v2/types";
import { QUESTS } from "@/game/v2/worldMaps";

export default function HexGameShell() {
  const [selectedLeader, setSelectedLeader] = useState<ClassId>("fighter");
  const [world, setWorld] = useState<WorldState | null>(null);
  const [muted, setMuted] = useState(false);
  const [studyHeroIdx, setStudyHeroIdx] = useState(0);

  const hostRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<HexWorldRenderer | null>(null);
  const stateRef = useRef<WorldState | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  stateRef.current = world;

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [world?.log.length]);

  const commit = useCallback((next: WorldState, events: FloatingEvent[] = []) => {
    setWorld(next);
    rendererRef.current?.syncState(next);
    if (events.length > 0) {
      rendererRef.current?.playEvents(events);
      for (const ev of events) {
        if (ev.type === "damage") sound.hit(Boolean(ev.isCrit));
        else if (ev.type === "heal" || ev.type === "levelup") sound.heal();
        else if (ev.type === "miss") sound.miss();
        else if (ev.type === "aoe") sound.spell();
        else if (ev.type === "loot") sound.boonChime();
      }
    }
  }, []);

  const handleHexClick = useCallback(
    (q: number, r: number) => {
      const cur = stateRef.current;
      if (!cur || cur.modal) return;

      // Seamless on-map Hex combat
      if (cur.combat) {
        const heroId = cur.combat.activeHeroId;
        const act = cur.combat.selectedAction;
        if (act === "move") {
          const res = combatHeroMove(cur, heroId, q, r);
          if (res.state !== cur) sound.step();
          commit(res.state, res.events);
          return;
        }
        const res = combatHeroAct(cur, heroId, q, r);
        commit(res.state, res.events);
        return;
      }

      // Free Octopath-style overworld roaming (auto-path along hexes!)
      const lead = cur.party[0];
      const path = findHexPath(
        { q: lead.q, r: lead.r },
        { q, r },
        { isWalkable: (tq, tr) => isOverworldWalkable(cur, tq, tr) }
      );
      if (!path || path.length === 0) {
        const res = stepPartyTo(cur, q, r);
        commit(res.state, res.events);
        return;
      }
      // Step 1 hex per click toward destination (or instant short step)
      const stepTarget = path[0];
      sound.step();
      const res = stepPartyTo(cur, stepTarget.q, stepTarget.r);
      commit(res.state, res.events);
    },
    [commit]
  );

  // Mount PixiJS v8 Painted 2.5D Hex Diorama renderer
  useEffect(() => {
    if (!world || !hostRef.current) return;
    const renderer = new HexWorldRenderer({
      onHexClick: (q, r) => handleHexClick(q, r),
    });
    rendererRef.current = renderer;
    void renderer.init(hostRef.current).then(() => {
      if (stateRef.current) renderer.syncState(stateRef.current);
    });
    return () => {
      renderer.destroy();
      rendererRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(world)]);

  // Dual Octopath controls: WASD / Arrow Keys smoothly move leader on Hexes!
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const cur = stateRef.current;
      if (!cur || cur.modal) return;
      if (e.key === "Escape") {
        setWorld({ ...cur, modal: null });
        return;
      }
      if (cur.combat) {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          const res = endCombatTurn(cur);
          commit(res.state, res.events);
        }
        return;
      }

      const lead = cur.party[0];
      let dq = 0;
      let dr = 0;
      if (e.key === "ArrowRight" || e.key === "d" || e.key === "D") dq = 1;
      else if (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") dq = -1;
      else if (e.key === "ArrowUp" || e.key === "w" || e.key === "W") dr = -1;
      else if (e.key === "ArrowDown" || e.key === "s" || e.key === "S") dr = 1;
      else if (e.key === "e" || e.key === "E") {
        const fl = getCurrentFloor(cur);
        if (hexDistance(lead, fl.bonfireCoord) <= 1) {
          commit({ ...cur, modal: { type: "bonfire", tab: "rest" } });
        }
        return;
      } else {
        return;
      }

      e.preventDefault();
      sound.step();
      const res = stepPartyTo(cur, lead.q + dq, lead.r + dr);
      commit(res.state, res.events);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commit]);

  const startGame = (cls: ClassId) => {
    sound.startAmbient();
    sound.uiClick();
    setWorld(createInitialWorld(cls));
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    sound.setMuted(next);
  };

  // ==================== TITLE SCREEN ====================
  if (!world) {
    return (
      <div className="relative w-screen h-screen overflow-hidden bg-[#0c0b10]">
        <img
          src="/assets/art/hex_world_key_art.jpg"
          alt="Painted 2.5D Hex Diorama Overworld"
          className="absolute inset-0 w-full h-full object-cover object-center"
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(95deg, rgba(9,8,13,0.95) 0%, rgba(11,10,15,0.82) 48%, rgba(11,10,15,0.22) 100%)",
          }}
        />
        <div className="relative z-10 h-full max-w-6xl mx-auto px-8 py-9 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="w-2.5 h-2.5 rotate-45 bg-[#f5b942]" />
              <span className="font-display tracking-[0.22em] text-sm text-[#e8c67e]">
                Project-Rouge v2 · Hex Open-World RPG
              </span>
            </div>
            <button
              onClick={toggleMute}
              className="panel-obsidian p-2 rounded-lg cursor-pointer"
              aria-label="Toggle audio"
            >
              {muted ? <VolumeX className="w-4 h-4 text-[#9e9381]" /> : <Volume2 className="w-4 h-4 text-[#f5c76b]" />}
            </button>
          </div>

          <div className="max-w-2xl space-y-5">
            <div>
              <h1 className="font-display text-6xl font-black tracking-wide text-[#f6ebd7] drop-shadow-[0_6px_28px_rgba(0,0,0,0.9)]">
                PROJECT ROUGE
              </h1>
              <p className="mt-2.5 text-[#cec1ac] text-sm max-w-xl leading-relaxed">
                Roam a 3-floor <strong>2.5D Hexagon world</strong> (Levels 1–20). Build a{" "}
                <strong>3-hero D&amp;D party</strong>, rest &amp; study <strong>28 spells</strong>{" "}
                at Bonfires, clear NPC side quests, brave random &amp; fixed encounters, and slay{" "}
                <strong>Ignivar the Elder Red Dragon</strong>.
              </p>
            </div>

            {/* 6 Leader Classes */}
            <div className="grid grid-cols-3 gap-2.5">
              {V2_CLASS_LIST.map((cls) => {
                const active = selectedLeader === cls.id;
                return (
                  <button
                    key={cls.id}
                    onClick={() => {
                      sound.uiClick();
                      setSelectedLeader(cls.id);
                    }}
                    className={`rounded-xl p-2.5 text-left transition-all cursor-pointer panel-obsidian ${
                      active
                        ? "ring-2 ring-[#f5b942] bg-[#211c29]/95"
                        : "opacity-85 hover:opacity-100"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-display font-bold text-sm text-[#f6ebd7]">
                        {cls.name}
                      </span>
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: cls.accent }}
                      />
                    </div>
                    <div className="text-[10px] text-[#c7b9a2] mt-0.5">{cls.role}</div>
                    <div className="text-[10px] text-[#9e9381] mt-1">
                      HP {cls.baseHp} · AC {cls.baseAc} · {cls.primaryStat}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-4 pt-1">
              <button
                onClick={() => startGame(selectedLeader)}
                className="btn-brass px-8 py-3.5 rounded-xl font-display font-bold tracking-wider text-base flex items-center gap-2 cursor-pointer"
              >
                Begin Journey
                <ChevronRight className="w-5 h-5" />
              </button>
              <span className="text-xs text-[#c7baa3] max-w-xs leading-snug">
                {V2_CLASSES[selectedLeader].description}
              </span>
            </div>
          </div>

          <div className="text-[11px] text-[#a39680] flex flex-wrap gap-5">
            <span>WASD / Click Hex to roam</span>
            <span>Bonfire: Rest (respawns foes) &amp; Study 28 spells</span>
            <span>Death drops items in a Soul Pile</span>
          </div>
        </div>
      </div>
    );
  }

  // ==================== ACTIVE GAME ====================
  const floor = getCurrentFloor(world);
  const bossDefeated = world.bossesDefeated.includes(floor.floor);
  const activeQuests = Object.values(world.quests)
    .filter((q) => q.status === "active" || q.status === "ready")
    .map((q) => ({ prog: q, def: QUESTS[q.questId] }));
  const combat = world.combat;
  const activeHero = combat
    ? world.party.find((h) => h.id === combat.activeHeroId && h.alive) ?? world.party.find((h) => h.alive)
    : undefined;

  return (
    <div
      className="relative w-screen h-screen overflow-hidden"
      style={{
        background:
          floor.biome === "wilds"
            ? "radial-gradient(circle at 50% 42%, #233022 0%, #121712 58%, #070a08 100%)"
            : floor.biome === "crypt"
              ? "radial-gradient(circle at 50% 42%, #211c30 0%, #110f1a 58%, #06060b 100%)"
              : "radial-gradient(circle at 50% 42%, #331c17 0%, #170e0d 58%, #090606 100%)",
      }}
    >
      {/* PixiJS v8 2.5D Hex Diorama Canvas */}
      <div ref={hostRef} className="absolute inset-0 w-full h-full" />

      {/* Non-blocking HUD */}
      <div className="relative z-10 pointer-events-none w-full h-full flex flex-col justify-between p-3.5">
        {/* TOP BAR */}
        <div className="flex items-start justify-between gap-3">
          {/* 3-Hero Party Strip */}
          <div className="pointer-events-auto flex gap-2 flex-wrap">
            {world.party.map((h) => {
              const effMax = getHeroEffectiveMaxHp(h);
              const pct = Math.max(0, Math.min(100, (h.hp / Math.max(1, effMax)) * 100));
              const isAct = combat?.activeHeroId === h.id;
              return (
                <button
                  key={h.id}
                  onClick={() => {
                    if (combat && h.alive) {
                      commit({ ...world, combat: { ...combat, activeHeroId: h.id } });
                    }
                  }}
                  className={`panel-obsidian rounded-xl px-3 py-2 min-w-[155px] text-left cursor-pointer transition-all ${
                    isAct ? "ring-2 ring-[#fde047]" : !h.alive ? "opacity-50" : ""
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-display font-bold text-[#f6ebd7]">
                      {h.name} <span className="text-[#f5c76b]">Lv.{h.level}</span>
                    </span>
                    <span className="text-[10px] text-[#cbd5e1]">AC {getHeroEffectiveAc(h)}</span>
                  </div>
                  <div className="mt-1 h-2 rounded-full bg-black/70 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#15803d] to-[#4ade80] transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] text-[#c7baa3]">
                    <span>
                      {h.hp}/{effMax} HP
                    </span>
                    <span className="text-[#fbbf24]">◆ {h.spellSlots}/{h.maxSpellSlots}</span>
                  </div>
                  <div className="text-[9px] text-[#9e9381]">
                    XP {h.xp}/{xpForNextLevel(h.level)}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Center Floor / Boss / Wild Danger Pill */}
          <div className="flex flex-col items-center gap-1.5">
            <div className="panel-obsidian rounded-full px-5 py-1.5 flex items-center gap-3 text-xs">
              <span className="font-display font-bold text-[#f5c76b]">
                Floor {floor.floor}: {floor.name}
              </span>
              <span className="text-[#786e5f]">•</span>
              <span className="text-[#e8decb]">{floor.levelRange}</span>
              <span className="text-[#786e5f]">•</span>
              <span className={bossDefeated ? "text-[#4ade80]" : "text-[#d946ef]"}>
                {bossDefeated ? "Gate Open" : "Boss Sealed"}
              </span>
            </div>

            {!combat && (
              <div className="panel-obsidian rounded-full px-3.5 py-1 flex items-center gap-2 text-[10px]">
                <span className="text-[#c7baa3]">Wild Danger</span>
                <div className="w-24 h-1.5 rounded-full bg-black/70 overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      world.dangerGauge > 65 ? "bg-[#ef4444]" : "bg-[#f59e0b]"
                    }`}
                    style={{ width: `${world.dangerGauge}%` }}
                  />
                </div>
                <span className="text-[#f5c76b] font-semibold">{world.dangerGauge}%</span>
              </div>
            )}

            {combat && (
              <div className="panel-obsidian rounded-full px-4 py-1 text-xs font-display font-bold text-[#fca5a5] border-[#ef4444]/60">
                ⚔ {combat.label} · Round {combat.round}
              </div>
            )}
          </div>

          {/* Right Controls */}
          <div className="pointer-events-auto flex items-center gap-2">
            <div className="panel-obsidian px-3 py-1.5 rounded-xl text-xs font-semibold text-[#f5c76b]">
              {world.gold}g
            </div>
            <button
              onClick={() => setWorld({ ...world, modal: { type: "bonfire", tab: "rest" } })}
              className="panel-obsidian px-3 py-1.5 rounded-xl text-xs flex items-center gap-1.5 hover:border-[#f59e0b] cursor-pointer"
              title="Open Camp / Bonfire"
            >
              <Flame className="w-3.5 h-3.5 text-[#f59e0b]" />
              Camp
            </button>
            <button
              onClick={() => setWorld({ ...world, modal: { type: "bonfire", tab: "items" } })}
              className="panel-obsidian px-3 py-1.5 rounded-xl text-xs flex items-center gap-1.5 hover:border-[#38bdf8] cursor-pointer"
            >
              <Backpack className="w-3.5 h-3.5 text-[#38bdf8]" />
              Items
            </button>
            <button onClick={toggleMute} className="panel-obsidian p-2 rounded-xl cursor-pointer">
              {muted ? <VolumeX className="w-4 h-4 text-[#9e9381]" /> : <Volume2 className="w-4 h-4 text-[#f5c76b]" />}
            </button>
            <button
              onClick={() => setWorld(null)}
              className="panel-obsidian px-3 py-1.5 rounded-xl text-xs text-[#cbbda4] hover:text-white cursor-pointer"
            >
              Menu
            </button>
          </div>
        </div>

        {/* MIDDLE SIDE: Quest Tracker & Compact Log */}
        <div className="flex-1 flex items-end justify-between my-2">
          <div className="space-y-2 max-w-[230px]">
            {world.soulPile && (
              <div className="panel-obsidian rounded-xl px-3 py-2 text-[11px] border-[#38bdf8]/60 text-[#7dd3fc]">
                ★ Soul Pile dropped on Floor {world.soulPile.floor} ({world.soulPile.gold}g + items)
              </div>
            )}
            {activeQuests.length > 0 && (
              <div className="panel-obsidian rounded-xl p-2.5 space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] font-display font-bold text-[#f5c76b]">
                  <ScrollText className="w-3.5 h-3.5" /> Quests
                </div>
                {activeQuests.map(({ prog, def }) => (
                  <div key={def.id} className="text-[11px] text-[#e8decb]">
                    {def.title}:{" "}
                    <span className={prog.status === "ready" ? "text-[#4ade80] font-bold" : "text-[#f5c76b]"}>
                      {prog.progress}/{def.targetCount} {prog.status === "ready" ? "(Return!)" : ""}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div
            ref={logRef}
            className="pointer-events-auto w-72 panel-obsidian rounded-xl px-3 py-2 max-h-32 overflow-y-auto text-[11px] space-y-1 text-[#d1c5b0]"
          >
            {world.log.slice(-6).map((l, i) => (
              <div key={i}>{l}</div>
            ))}
          </div>
        </div>

        {/* BOTTOM DOCK: Seamless Combat Controls OR Overworld Hint */}
        <div className="flex justify-center">
          {combat && activeHero ? (
            <div className="pointer-events-auto panel-obsidian rounded-2xl p-2.5 flex flex-wrap items-center gap-2.5 max-w-full">
              <div className="px-2.5 border-r border-white/10 text-xs">
                <div className="font-display font-bold text-[#fde047]">{activeHero.name}</div>
                <div className="text-[10px] text-[#c7baa3]">
                  Move {activeHero.movesLeft} hex · {activeHero.actionUsed ? "Acted" : "Action Ready"}
                </div>
              </div>

              <button
                onClick={() => commit({ ...world, combat: { ...combat, selectedAction: "move" } })}
                className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 border cursor-pointer ${
                  combat.selectedAction === "move"
                    ? "bg-[#1e3a5f] border-[#60a5fa] text-white"
                    : "bg-black/35 border-white/10 text-[#cbd5e1]"
                }`}
              >
                <Footprints className="w-3.5 h-3.5" /> Move
              </button>

              <button
                disabled={activeHero.actionUsed}
                onClick={() => commit({ ...world, combat: { ...combat, selectedAction: "attack" } })}
                className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 border ${
                  combat.selectedAction === "attack"
                    ? "bg-[#451a1a] border-[#f87171] text-white"
                    : "bg-black/35 border-white/10 text-[#fca5a5]"
                } ${activeHero.actionUsed ? "opacity-45 cursor-not-allowed" : "cursor-pointer"}`}
              >
                <Sword className="w-3.5 h-3.5" /> Attack
              </button>

              {activeHero.preparedSpells.map((sId) => {
                const sp = SPELLS[sId];
                if (!sp) return null;
                const sel = typeof combat.selectedAction === "object" && combat.selectedAction.spellId === sId;
                const ok = !activeHero.actionUsed && activeHero.spellSlots >= sp.slotCost;
                return (
                  <button
                    key={sId}
                    disabled={!ok}
                    title={`${sp.description} (Slot: ${sp.slotCost})`}
                    onClick={() => commit({ ...world, combat: { ...combat, selectedAction: { spellId: sId } } })}
                    className={`px-2.5 py-2 rounded-xl text-left text-[11px] border ${
                      sel
                        ? "bg-[#382714] border-[#f59e0b] text-[#fde68a]"
                        : "bg-black/35 border-white/10 text-[#e8decb]"
                    } ${ok ? "cursor-pointer" : "opacity-40 cursor-not-allowed"}`}
                  >
                    <div className="font-semibold flex items-center gap-1">
                      <Sparkles className="w-3 h-3 text-[#f59e0b]" /> {sp.name}
                    </div>
                    <div className="text-[9px] text-[#b4a790]">
                      {sp.level === 0 ? "Cantrip" : `Lv.${sp.level} · ◆${sp.slotCost}`}
                    </div>
                  </button>
                );
              })}

              <button
                onClick={() => {
                  const res = endCombatTurn(world);
                  commit(res.state, res.events);
                }}
                className="btn-brass px-4 py-2.5 rounded-xl font-display font-bold text-xs cursor-pointer"
              >
                End Turn
              </button>
            </div>
          ) : (
            <div className="panel-obsidian rounded-full px-5 py-1.5 text-[11px] text-[#cbbda4] flex items-center gap-4">
              <span>WASD / Click Hex to roam</span>
              <span>•</span>
              <span>Click NPCs &amp; Bonfire to interact</span>
              <span>•</span>
              <span>Party {world.party.length}/3</span>
            </div>
          )}
        </div>
      </div>

      {/* ==================== BONFIRE MODAL (REST / STUDY / ITEMS) ==================== */}
      {world.modal?.type === "bonfire" && (
        <div className="absolute inset-0 z-30 bg-black/75 backdrop-blur-sm flex items-center justify-center p-5">
          <div className="panel-obsidian rounded-2xl max-w-3xl w-full max-h-[86vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div className="flex items-center gap-2.5">
                <Flame className="w-6 h-6 text-[#f59e0b]" />
                <h2 className="font-display text-2xl font-bold text-[#f5c76b]">
                  Bonfire Sanctuary
                </h2>
              </div>
              <button
                onClick={() => setWorld({ ...world, modal: null })}
                className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex gap-2">
              {(["rest", "study", "items"] as const).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setWorld({ ...world, modal: { type: "bonfire", tab } })}
                  className={`px-4 py-2 rounded-xl text-xs font-display font-bold uppercase tracking-wider cursor-pointer ${
                    world.modal?.type === "bonfire" && world.modal.tab === tab
                      ? "btn-brass"
                      : "bg-black/40 border border-white/10 text-[#cbbda4]"
                  }`}
                >
                  {tab === "rest" ? "Rest & Respawn" : tab === "study" ? "Study 28 Spells" : "Items & Gear"}
                </button>
              ))}
            </div>

            {world.modal.tab === "rest" && (
              <div className="space-y-4">
                <p className="text-sm text-[#c7baa3] leading-relaxed">
                  Resting by the ember restores <strong>100% HP, all Spell Slots, and revives fallen allies</strong> —
                  but just like dark legends tell, <strong>all non-boss monsters will respawn across every floor.</strong>
                </p>
                <button
                  onClick={() => {
                    sound.heal();
                    commit(restAtBonfire(world));
                  }}
                  className="btn-brass px-6 py-3 rounded-xl font-display font-bold text-sm cursor-pointer flex items-center gap-2"
                >
                  <Flame className="w-4 h-4" /> Rest at Bonfire
                </button>
              </div>
            )}

            {world.modal.tab === "study" && (
              <div className="space-y-4">
                <div className="flex gap-2 flex-wrap">
                  {world.party.map((h, i) => (
                    <button
                      key={h.id}
                      onClick={() => setStudyHeroIdx(i)}
                      className={`px-3 py-1.5 rounded-lg text-xs cursor-pointer border ${
                        studyHeroIdx === i
                          ? "border-[#f5c76b] bg-[#292216] text-[#fde68a]"
                          : "border-white/10 bg-black/30 text-[#cbbda4]"
                      }`}
                    >
                      {h.name} Lv.{h.level} (Max Spell Lv.{maxSpellLevelForHeroLevel(h.level)})
                    </button>
                  ))}
                </div>
                {(() => {
                  const hero = world.party[studyHeroIdx] ?? world.party[0];
                  const maxSL = maxSpellLevelForHeroLevel(hero.level);
                  return (
                    <div className="grid sm:grid-cols-2 gap-2.5 max-h-80 overflow-y-auto pr-1">
                      {SPELL_LIST.map((sp) => {
                        const known = hero.knownSpells.includes(sp.id);
                        const prepared = hero.preparedSpells.includes(sp.id);
                        const locked = sp.level > maxSL;
                        return (
                          <div
                            key={sp.id}
                            className={`rounded-xl p-3 border text-xs ${
                              prepared
                                ? "bg-[#2a2114] border-[#f5c76b]"
                                : known
                                  ? "bg-[#151822] border-[#38bdf8]/40"
                                  : "bg-black/35 border-white/10 opacity-75"
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-display font-bold text-[#f6ebd7]">{sp.name}</span>
                              <span className="text-[10px] text-[#d9a13b]">
                                {sp.level === 0 ? "Cantrip" : `Lv.${sp.level}`} · {sp.tradition}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#b8aa93] mt-1">{sp.description}</p>
                            <div className="mt-2">
                              {known ? (
                                <button
                                  onClick={() => commit(togglePreparedSpell(world, hero.id, sp.id))}
                                  className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-[10px] cursor-pointer"
                                >
                                  {prepared ? "Prepared (Click to unequip)" : "Equip to Combat Bar"}
                                </button>
                              ) : locked ? (
                                <span className="text-[10px] text-[#9e9381]">
                                  Requires Hero Lv.{sp.level * 2 - 1}
                                </span>
                              ) : (
                                <button
                                  onClick={() => {
                                    sound.boonChime();
                                    commit(learnSpellAtBonfire(world, hero.id, sp.id));
                                  }}
                                  className="px-2.5 py-1 rounded bg-[#f59e0b]/25 border border-[#f59e0b] text-[#fde68a] text-[10px] cursor-pointer flex items-center gap-1"
                                >
                                  <BookOpen className="w-3 h-3" /> Study &amp; Learn
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>
            )}

            {world.modal.tab === "items" && (
              <div className="space-y-3">
                {world.inventory.length === 0 ? (
                  <p className="text-sm text-[#9e9381]">Your satchel is empty.</p>
                ) : (
                  <div className="grid sm:grid-cols-2 gap-2.5">
                    {world.inventory.map((entry) => {
                      const it = ITEMS[entry.itemId];
                      if (!it) return null;
                      return (
                        <div key={entry.itemId} className="rounded-xl p-3 bg-black/40 border border-white/10 space-y-2">
                          <div className="flex justify-between text-xs font-bold text-[#f6ebd7]">
                            <span>{it.name}</span>
                            <span className="text-[#f5c76b]">x{entry.qty}</span>
                          </div>
                          <p className="text-[11px] text-[#b8aa93]">{it.description}</p>
                          <div className="flex gap-1.5 flex-wrap">
                            {world.party.map((h) => (
                              <button
                                key={h.id}
                                onClick={() => {
                                  sound.uiClick();
                                  commit(useItemOnHero(world, it.id, h.id));
                                }}
                                className="px-2 py-1 rounded bg-[#292216] border border-[#d9a13b]/50 text-[10px] text-[#fde68a] cursor-pointer"
                              >
                                {it.kind === "consumable" ? `Use on ${h.name}` : it.kind === "scroll" ? `Teach ${h.name}` : `Equip ${h.name}`}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== NPC RECRUIT & QUEST MODAL ==================== */}
      {world.modal?.type === "npc" && (() => {
        const modalNpcId = world.modal.npcId;
        const npc = floor.npcs.find((n) => n.id === modalNpcId);
        if (!npc) return null;
        const qDef = npc.questId ? QUESTS[npc.questId] : undefined;
        const qProg = qDef ? world.quests[qDef.id] : undefined;
        return (
          <div className="absolute inset-0 z-30 bg-black/75 backdrop-blur-sm flex items-center justify-center p-5">
            <div className="panel-obsidian rounded-2xl max-w-xl w-full p-6 space-y-5">
              <div className="flex items-center justify-between border-b border-white/10 pb-3">
                <h2 className="font-display text-2xl font-bold text-[#f5c76b] flex items-center gap-2">
                  <Users className="w-5 h-5" /> {npc.name}
                </h2>
                <button onClick={() => setWorld({ ...world, modal: null })} className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <p className="text-sm text-[#e8decb] leading-relaxed">{npc.greeting}</p>

              {npc.role === "recruiter" && npc.recruitClasses && (
                <div className="space-y-2">
                  <div className="text-xs text-[#c7baa3]">Party slots: {world.party.length} / 3</div>
                  <div className="grid grid-cols-2 gap-2">
                    {npc.recruitClasses.map((cid) => {
                      const cls = V2_CLASSES[cid];
                      const full = world.party.length >= 3;
                      return (
                        <button
                          key={cid}
                          disabled={full}
                          onClick={() => {
                            sound.boonChime();
                            commit({ ...recruitAlly(world, cid), modal: null });
                          }}
                          className={`rounded-xl p-2.5 text-left border ${
                            full
                              ? "opacity-45 border-white/10 cursor-not-allowed"
                              : "bg-black/40 border-[#4ade80]/50 hover:bg-[#19291e] cursor-pointer"
                          }`}
                        >
                          <div className="font-display font-bold text-xs text-[#f6ebd7]">Recruit {cls.name}</div>
                          <div className="text-[10px] text-[#b4a790]">{cls.role}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {qDef && qProg && (
                <div className="rounded-xl p-4 bg-black/40 border border-[#f5c76b]/40 space-y-2">
                  <div className="font-display font-bold text-sm text-[#fde68a]">{qDef.title}</div>
                  <p className="text-xs text-[#c7baa3]">{qDef.description}</p>
                  <div className="text-[11px] text-[#4ade80]">
                    Reward: {qDef.rewardGold}g · {qDef.rewardXp} XP {qDef.rewardItemId ? `· ${ITEMS[qDef.rewardItemId].name}` : ""}
                  </div>
                  {qProg.status !== "completed" && (
                    <button
                      onClick={() => {
                        sound.boonChime();
                        commit({ ...acceptOrCompleteQuest(world, qDef.id), modal: null });
                      }}
                      className="btn-brass px-4 py-2 rounded-xl text-xs font-display font-bold cursor-pointer"
                    >
                      {qProg.status === "ready" ? "Turn In Quest" : qProg.status === "active" ? `In Progress (${qProg.progress}/${qDef.targetCount})` : "Accept Quest"}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* ==================== DEFEAT / SOUL PILE MODAL ==================== */}
      {world.modal?.type === "defeat" && (
        <div className="absolute inset-0 z-40 bg-black/80 backdrop-blur-sm flex items-center justify-center p-5">
          <div className="panel-obsidian rounded-2xl max-w-md w-full p-7 text-center space-y-5 border-[#ef4444]/50">
            <Skull className="w-12 h-12 text-[#ef4444] mx-auto" />
            <h2 className="font-display text-3xl font-bold text-[#fca5a5]">Party Fallen</h2>
            <p className="text-xs text-[#c7baa3] leading-relaxed">
              Your <strong>Levels &amp; Spells</strong> are preserved! All carried items and gold
              dropped into a glowing <strong>Soul Pile</strong> on Floor {world.soulPile?.floor}.
              Awaken at the last Bonfire and reclaim what was lost.
            </p>
            <button
              onClick={() => {
                sound.heal();
                commit(respawnAtBonfire(world));
              }}
              className="btn-brass px-6 py-3 rounded-xl font-display font-bold text-sm cursor-pointer inline-flex items-center gap-2"
            >
              <RotateCcw className="w-4 h-4" /> Awaken at Bonfire
            </button>
          </div>
        </div>
      )}

      {/* ==================== VICTORY MODAL ==================== */}
      {world.modal?.type === "victory" && (
        <div className="absolute inset-0 z-40 bg-black/80 backdrop-blur-sm flex items-center justify-center p-5">
          <div className="panel-obsidian rounded-2xl max-w-md w-full p-7 text-center space-y-5 border-[#fde047]/60">
            <Crown className="w-14 h-14 text-[#fde047] mx-auto" />
            <h2 className="font-display text-3xl font-bold text-[#fde047]">Dragon Slain!</h2>
            <p className="text-sm text-[#e8decb]">
              Your party conquered Whispering Wilds, Bone Crypts, and slew{" "}
              <strong>Ignivar, Elder Red Dragon</strong>!
            </p>
            <div className="flex gap-3 justify-center">
              <button
                onClick={() => startGame(selectedLeader)}
                className="btn-brass px-6 py-2.5 rounded-xl font-display font-bold text-sm cursor-pointer"
              >
                New Journey
              </button>
              <button
                onClick={() => setWorld({ ...world, modal: null })}
                className="panel-obsidian px-5 py-2.5 rounded-xl text-sm cursor-pointer flex items-center gap-1"
              >
                <Shield className="w-4 h-4" /> Keep Exploring
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
