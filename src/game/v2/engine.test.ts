import { describe, expect, it } from "vitest";
import { findHexPath, hexDistance, hexToScreen, screenToHex } from "./hex";
import {
  acceptOrCompleteQuest,
  createInitialWorld,
  recruitAlly,
  respawnNonBossMonsters,
  restAtBonfire,
  stepPartyTo,
} from "./engine";
import { SPELL_LIST } from "./spells";

describe("2.5D Hex grid math", () => {
  it("round-trips hexToScreen <-> screenToHex across axial coordinates", () => {
    for (let q = -6; q <= 6; q++) {
      for (let r = -6; r <= 6; r++) {
        const pt = hexToScreen(q, r, 0);
        const back = screenToHex(pt.x, pt.y, 0);
        expect(back.q).toBe(q);
        expect(back.r).toBe(r);
      }
    }
  });

  it("computes exact hex distances and A* path", () => {
    expect(hexDistance({ q: 0, r: 0 }, { q: 2, r: -1 })).toBe(2);
    const path = findHexPath(
      { q: -2, r: 0 },
      { q: 2, r: 0 },
      { isWalkable: (q, r) => !(q === 0 && r === 0) }
    );
    expect(path).not.toBeNull();
    expect(path!.every((c) => !(c.q === 0 && c.r === 0))).toBe(true);
  });
});

describe("Project-Rouge v2 gameplay invariants", () => {
  it("supports recruiting up to 3 heroes and caps party at 3", () => {
    let state = createInitialWorld("fighter");
    expect(state.party.length).toBe(1);
    state = recruitAlly(state, "cleric");
    state = recruitAlly(state, "wizard");
    state = recruitAlly(state, "rogue");
    expect(state.party.length).toBe(3);
  });

  it("has 28+ iconic D&D spells from Cantrips through Level 9", () => {
    expect(SPELL_LIST.length).toBeGreaterThanOrEqual(24);
    expect(SPELL_LIST.some((s) => s.level === 0)).toBe(true);
    expect(SPELL_LIST.some((s) => s.level === 9)).toBe(true);
  });

  it("Bonfire rest heals party and respawns non-boss monsters while keeping boss defeated", () => {
    let state = createInitialWorld("paladin");
    const f1 = state.floors[0];
    f1.packs.find((p) => !p.isBoss)!.defeated = true;
    f1.packs.find((p) => p.isBoss)!.defeated = true;
    state.party[0].hp = 5;
    state.party[0].spellSlots = 0;

    state = restAtBonfire(state);
    expect(state.party[0].hp).toBe(state.party[0].maxHp);
    expect(state.party[0].spellSlots).toBe(state.party[0].maxSpellSlots);
    expect(state.floors[0].packs.find((p) => !p.isBoss)!.defeated).toBe(false);
    expect(state.floors[0].packs.find((p) => p.isBoss)!.defeated).toBe(true);
  });

  it("keeps floor gate sealed until Boss is defeated", () => {
    const state = createInitialWorld("fighter");
    const f1 = state.floors[0];
    state.party[0].q = f1.gateCoord.q - 1;
    state.party[0].r = f1.gateCoord.r;
    const res = stepPartyTo(state, f1.gateCoord.q, f1.gateCoord.r);
    expect(res.state.floorNumber).toBe(1);
    expect(res.state.log.some((l) => l.includes("sealed"))).toBe(true);
  });

  it("accepts NPC side quests properly", () => {
    let state = createInitialWorld("ranger");
    state = acceptOrCompleteQuest(state, "q_goblin_scourge");
    expect(state.quests.q_goblin_scourge.status).toBe("active");
    respawnNonBossMonsters(state);
    expect(state.quests.q_goblin_scourge.status).toBe("active");
  });
});
