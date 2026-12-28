import { describe, expect, it } from "vitest";
import { computeSymmetricFov } from "./fov";
import { computeIsoZIndex, gridToScreen, screenToGrid } from "./iso";
import { findPathAStar } from "./pathfinding";
import {
  applyDamagePipeline,
  canCastAbility,
  createInitialRun,
  rollD20,
} from "./combat";
import { createRng } from "./rng";
import { CombatEvent } from "./types";

describe("isometric diamond grid math", () => {
  it("round-trips gridToScreen <-> screenToGrid across 30x30 grid and quadrant offsets", () => {
    for (let gx = 0; gx < 30; gx++) {
      for (let gy = 0; gy < 30; gy++) {
        const { sx, sy } = gridToScreen(gx, gy);
        const back = screenToGrid(sx, sy);
        expect(back.gx).toBe(gx);
        expect(back.gy).toBe(gy);
      }
    }
    const center = gridToScreen(5, 7);
    expect(screenToGrid(center.sx + 6, center.sy + 3).gx).toBe(5);
    expect(screenToGrid(center.sx - 6, center.sy - 3).gy).toBe(7);
  });

  it("maintains strict painter's depth monotonicity toward the camera", () => {
    for (let gx = 0; gx < 10; gx++) {
      for (let gy = 0; gy < 10; gy++) {
        const z0 = computeIsoZIndex(gx, gy);
        expect(computeIsoZIndex(gx + 1, gy)).toBeGreaterThan(z0);
        expect(computeIsoZIndex(gx, gy + 1)).toBeGreaterThan(z0);
      }
    }
  });
});

describe("pathfinding and FOV", () => {
  it("refuses diagonal corner cutting around solid pillars", () => {
    const walls = new Set(["1,0", "0,1"]);
    const path = findPathAStar(
      { gx: 0, gy: 0 },
      { gx: 1, gy: 1 },
      {
        width: 4,
        height: 4,
        isWalkable: (x, y) => !walls.has(`${x},${y}`),
      }
    );
    expect(path).toBeNull();
  });

  it("enforces FOV symmetry on open rooms with pillars", () => {
    const w = 10;
    const h = 10;
    const pillars = new Set(["4,4", "5,4", "2,6"]);
    const isOpaque = (x: number, y: number) => pillars.has(`${x},${y}`);

    for (let ax = 0; ax < w; ax++) {
      for (let ay = 0; ay < h; ay++) {
        if (isOpaque(ax, ay)) continue;
        const fovA = computeSymmetricFov(w, h, ax, ay, 7, isOpaque);
        for (const key of fovA) {
          const [bx, by] = key.split(",").map(Number);
          if (isOpaque(bx, by)) continue;
          const fovB = computeSymmetricFov(w, h, bx, by, 7, isOpaque);
          expect(fovB.has(`${ax},${ay}`)).toBe(true);
        }
      }
    }
  });
});

describe("D&D 5.5E combat invariants", () => {
  it("cancels multiple Advantage with a single Disadvantage to straight 1d20", () => {
    const rng = createRng("adv-cancel-test");
    const res = rollD20(rng, 2, 1);
    expect(res.mode).toBe("normal");
    expect(res.rolls.length).toBe(1);
  });

  it("applies Resistance floor/2 then TempHP before HP", () => {
    const state = createInitialRun("fighter", "RG-TEST-0001");
    const player = state.actors[0];
    player.resistances = ["fire"];
    player.tempHp = 4;
    player.hp = 40;
    const events: CombatEvent[] = [];
    const rng = createRng("dmg-test");
    applyDamagePipeline(player, 11, "fire", rng, events);
    // floor(11/2) = 5; tempHp absorbs 4 -> 1 overflow hits HP
    expect(player.tempHp).toBe(0);
    expect(player.hp).toBe(39);
  });

  it("enforces strict 2024 one-leveled-spell-slot-per-turn rule while allowing cantrips", () => {
    const state = createInitialRun("wizard", "RG-SLOT-0001");
    const wizard = state.actors[0];
    const fireball = wizard.abilities.find((a) => a.id === "fireball")!;
    const emberBolt = wizard.abilities.find((a) => a.id === "fire_bolt")!;
    wizard.budget.leveledSpellSlotCastThisTurn = true;
    expect(canCastAbility(wizard, fireball).ok).toBe(false);
    expect(canCastAbility(wizard, emberBolt).ok).toBe(true);
  });

  it("generates deterministic runs for identical seeds", () => {
    const runA = createInitialRun("rogue", "RG-DET-9999");
    const runB = createInitialRun("rogue", "RG-DET-9999");
    expect(runA.actors.map((a) => ({ id: a.id, gx: a.gx, gy: a.gy, hp: a.hp }))).toEqual(
      runB.actors.map((a) => ({ id: a.id, gx: a.gx, gy: a.gy, hp: a.hp }))
    );
  });
});
