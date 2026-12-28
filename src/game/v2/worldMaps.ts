import { hexDisk, hexKey } from "./hex";
import { FloorDef, HexTerrain, HexTile, QuestDef } from "./types";

export const QUESTS: Record<string, QuestDef> = {
  q_goblin_scourge: {
    id: "q_goblin_scourge",
    floor: 1,
    title: "Clear the Road",
    giverNpcId: "npc_scout_f1",
    description: "Defeat 2 Goblin raiders threatening the Whispering Wilds road.",
    targetMonsterFamily: "Goblin",
    targetCount: 2,
    rewardGold: 85,
    rewardXp: 150,
    rewardItemId: "iron_sword",
  },
  q_ooze_samples: {
    id: "q_ooze_samples",
    floor: 1,
    title: "Alchemist's Gel",
    giverNpcId: "npc_alchemist_f1",
    description: "Slay 1 Acidic Ooze lurking in the wild brush.",
    targetMonsterFamily: "Ooze",
    targetCount: 1,
    rewardGold: 70,
    rewardXp: 120,
    rewardItemId: "scroll_fireball",
  },
  q_undead_purge: {
    id: "q_undead_purge",
    floor: 2,
    title: "Quiet the Crypts",
    giverNpcId: "npc_scholar_f2",
    description: "Destroy 2 Undead horrors haunting the Bone Crypts.",
    targetMonsterFamily: "Undead",
    targetCount: 2,
    rewardGold: 220,
    rewardXp: 420,
    rewardItemId: "scroll_lightning",
  },
  q_golem_core: {
    id: "q_golem_core",
    floor: 3,
    title: "Heart of Basalt",
    giverNpcId: "npc_slayer_f3",
    description: "Shatter 1 Runic Golem before challenging Ignivar the Red Dragon.",
    targetMonsterFamily: "Construct",
    targetCount: 1,
    rewardGold: 450,
    rewardXp: 850,
    rewardItemId: "scroll_chain_lightning",
  },
};

function buildHexFloorTiles(
  radius: number,
  biome: "wilds" | "crypt" | "caldera",
  overrides: Record<string, Partial<HexTile>>
): HexTile[] {
  const base = hexDisk({ q: 0, r: 0 }, radius);
  const tiles: HexTile[] = [];

  for (const c of base) {
    const k = hexKey(c.q, c.r);
    const hash = Math.abs(c.q * 37 + c.r * 91 + c.q * c.r * 13);
    let terrain: HexTerrain =
      biome === "wilds" ? "grass" : biome === "crypt" ? "crypt_floor" : "ash";
    let elev = 0;
    let walkable = true;
    let encounterZone = false;

    if (biome === "wilds") {
      if (Math.abs(c.q) === radius || Math.abs(c.r) === radius || Math.abs(c.q + c.r) === radius) {
        if (hash % 3 === 0) {
          terrain = "forest";
          walkable = false;
          elev = 1;
        } else if (hash % 5 === 0) {
          terrain = "stone";
          elev = 1;
        }
      } else if (c.r === 0 || (c.q === 0 && c.r >= -2 && c.r <= 2)) {
        terrain = "road";
      } else if (hash % 4 === 0 && Math.abs(c.q) + Math.abs(c.r) >= 2) {
        terrain = "tall_grass";
        encounterZone = true;
      } else if (hash % 11 === 0) {
        terrain = "forest";
        walkable = false;
        elev = 1;
      }
    } else if (biome === "crypt") {
      if (c.r === 0 || c.q === 0) {
        terrain = "stone";
      } else if (hash % 3 === 0 && Math.abs(c.q) >= 2) {
        terrain = "crypt_mist";
        encounterZone = true;
      } else if (hash % 9 === 0) {
        terrain = "pillar";
        walkable = false;
        elev = 1;
      }
    } else {
      if (c.r === 0) {
        terrain = "stone";
      } else if (hash % 7 === 0 && Math.abs(c.r) >= 2) {
        terrain = "lava";
        walkable = false;
      } else if (hash % 3 === 0 && Math.abs(c.q) + Math.abs(c.r) >= 2) {
        terrain = "ash_wild";
        encounterZone = true;
      } else if (hash % 11 === 0) {
        terrain = "pillar";
        walkable = false;
        elev = 1;
      }
    }

    const ov = overrides[k];
    tiles.push({
      q: c.q,
      r: c.r,
      terrain: ov?.terrain ?? terrain,
      elev: ov?.elev ?? elev,
      walkable: ov?.walkable ?? walkable,
      encounterZone: ov?.encounterZone ?? encounterZone,
      label: ov?.label,
    });
  }

  return tiles;
}

export function createInitialFloors(): FloorDef[] {
  // === FLOOR 1: WHISPERING WILDS (Lv 1-6) ===
  const floor1: FloorDef = {
    floor: 1,
    name: "Whispering Wilds",
    subtitle: "Sun-dappled hex valley & goblin camp",
    levelRange: "Lv. 1–6",
    biome: "wilds",
    bossPackId: "f1_boss",
    bonfireCoord: { q: -3, r: 1 },
    startCoord: { q: -3, r: 0 },
    gateCoord: { q: 5, r: -1 },
    randomPool: ["goblin", "goblin_archer", "ooze"],
    randomLevelMin: 1,
    randomLevelMax: 3,
    tiles: buildHexFloorTiles(5, "wilds", {
      "-3,1": { terrain: "bonfire", walkable: true, encounterZone: false, elev: 0, label: "Wilds Bonfire" },
      "-3,0": { terrain: "road", walkable: true, encounterZone: false },
      "-2,0": { terrain: "road", walkable: true, encounterZone: false },
      "-4,0": { terrain: "road", walkable: true, encounterZone: false },
      "5,-1": { terrain: "gate_sealed", walkable: true, encounterZone: false, elev: 1, label: "To Bone Crypts" },
      "4,-1": { terrain: "road", walkable: true, encounterZone: false },
      "-1,-3": { terrain: "chest", walkable: true, encounterZone: false, label: "Supply Chest" },
      "2,3": { terrain: "chest", walkable: true, encounterZone: false, label: "Ogre Hoard" },
    }),
    packs: [
      {
        id: "f1_goblins_1",
        floor: 1,
        name: "Goblin Scouts",
        leadMonsterId: "goblin",
        members: ["goblin", "goblin_archer"],
        level: 1,
        q: -1,
        r: 0,
        aggroRadius: 1,
        defeated: false,
      },
      {
        id: "f1_ooze_1",
        floor: 1,
        name: "Acidic Ooze",
        leadMonsterId: "ooze",
        members: ["ooze"],
        level: 2,
        q: 0,
        r: -2,
        aggroRadius: 1,
        defeated: false,
      },
      {
        id: "f1_skel_1",
        floor: 1,
        name: "Ruin Skeletons",
        leadMonsterId: "skeleton",
        members: ["skeleton", "goblin"],
        level: 3,
        q: 1,
        r: 1,
        aggroRadius: 1,
        defeated: false,
      },
      {
        id: "f1_ogre_1",
        floor: 1,
        name: "Crag Ogre Brute",
        leadMonsterId: "ogre",
        members: ["ogre", "goblin"],
        level: 5,
        q: 2,
        r: 2,
        aggroRadius: 1,
        defeated: false,
      },
      {
        id: "f1_boss",
        floor: 1,
        name: "Grimjaw's Guard",
        leadMonsterId: "boss_goblin_warlord",
        members: ["boss_goblin_warlord", "goblin_archer"],
        level: 6,
        q: 4,
        r: -1,
        aggroRadius: 1,
        isBoss: true,
        defeated: false,
      },
    ],
    npcs: [
      {
        id: "npc_recruiter_f1",
        floor: 1,
        name: "Captain Rowan",
        role: "recruiter",
        spriteKey: "npc_recruiter",
        q: -4,
        r: 1,
        greeting: "A lone hero won't survive Grimjaw. Recruit up to 2 allies to form a 3-hero party!",
        recruitClasses: ["cleric", "ranger", "paladin", "wizard", "rogue", "fighter"],
      },
      {
        id: "npc_scout_f1",
        floor: 1,
        name: "Scout Lyra",
        role: "quest",
        spriteKey: "npc_quest",
        q: -2,
        r: -1,
        greeting: "Goblin raiders are choking the road east. Clear 2 Goblin packs and I'll arm you well.",
        questId: "q_goblin_scourge",
      },
      {
        id: "npc_alchemist_f1",
        floor: 1,
        name: "Maren the Brewer",
        role: "quest",
        spriteKey: "npc_quest",
        q: -3,
        r: 2,
        greeting: "Need fresh acid gel from an Ooze up north. Bring proof and this Fireball Scroll is yours!",
        questId: "q_ooze_samples",
      },
    ],
  };

  // === FLOOR 2: BONE CRYPTS (Lv 7-13) ===
  const floor2: FloorDef = {
    floor: 2,
    name: "Bone Crypts",
    subtitle: "Mist-choked catacombs of the Undead",
    levelRange: "Lv. 7–13",
    biome: "crypt",
    bossPackId: "f2_boss",
    bonfireCoord: { q: -3, r: 0 },
    startCoord: { q: -2, r: 0 },
    gateCoord: { q: 5, r: 0 },
    randomPool: ["skeleton", "blood_cultist", "ooze"],
    randomLevelMin: 7,
    randomLevelMax: 10,
    tiles: buildHexFloorTiles(5, "crypt", {
      "-3,0": { terrain: "bonfire", walkable: true, encounterZone: false, label: "Crypt Bonfire" },
      "-2,0": { terrain: "stone", walkable: true, encounterZone: false },
      "5,0": { terrain: "gate_sealed", walkable: true, encounterZone: false, elev: 1, label: "To Wyrm's Caldera" },
      "4,0": { terrain: "stone", walkable: true, encounterZone: false },
      "0,-4": { terrain: "chest", walkable: true, encounterZone: false, label: "Relic Coffer" },
    }),
    packs: [
      {
        id: "f2_skel",
        floor: 2,
        name: "Bone Phalanx",
        leadMonsterId: "skeleton",
        members: ["skeleton", "skeleton", "blood_cultist"],
        level: 8,
        q: 0,
        r: 0,
        aggroRadius: 1,
        defeated: false,
      },
      {
        id: "f2_wight",
        floor: 2,
        name: "Barrow Wight",
        leadMonsterId: "undead_wight",
        members: ["undead_wight", "blood_cultist"],
        level: 10,
        q: 1,
        r: -2,
        aggroRadius: 1,
        defeated: false,
      },
      {
        id: "f2_ogre",
        floor: 2,
        name: "Crypt Ogre",
        leadMonsterId: "ogre",
        members: ["ogre", "ooze"],
        level: 11,
        q: 2,
        r: 2,
        aggroRadius: 1,
        defeated: false,
      },
      {
        id: "f2_boss",
        floor: 2,
        name: "Ashen Crypt Warden",
        leadMonsterId: "boss_crypt_warden",
        members: ["boss_crypt_warden", "undead_wight"],
        level: 13,
        q: 4,
        r: 0,
        aggroRadius: 1,
        isBoss: true,
        defeated: false,
      },
    ],
    npcs: [
      {
        id: "npc_scholar_f2",
        floor: 2,
        name: "Brother Aldous",
        role: "quest",
        spriteKey: "npc_quest",
        q: -2,
        r: 1,
        greeting: "The Undead stir endlessly. Purge 2 Undead foes and claim my Lightning Bolt Scroll.",
        questId: "q_undead_purge",
      },
    ],
  };

  // === FLOOR 3: WYRM'S CALDERA (Lv 14-20) ===
  const floor3: FloorDef = {
    floor: 3,
    name: "Wyrm's Caldera",
    subtitle: "Molten throne of Ignivar, Elder Red Dragon",
    levelRange: "Lv. 14–20",
    biome: "caldera",
    bossPackId: "f3_boss",
    bonfireCoord: { q: -3, r: 0 },
    startCoord: { q: -2, r: 0 },
    gateCoord: { q: 5, r: 0 },
    randomPool: ["undead_wight", "blood_cultist", "stone_golem"],
    randomLevelMin: 14,
    randomLevelMax: 17,
    tiles: buildHexFloorTiles(5, "caldera", {
      "-3,0": { terrain: "bonfire", walkable: true, encounterZone: false, label: "Caldera Bonfire" },
      "-2,0": { terrain: "stone", walkable: true, encounterZone: false },
      "4,0": { terrain: "stone", walkable: true, encounterZone: false, elev: 1 },
      "5,0": { terrain: "gate_sealed", walkable: true, encounterZone: false, elev: 1, label: "Victory Shrine" },
      "-1,3": { terrain: "chest", walkable: true, encounterZone: false, label: "Dragon's Tribute" },
    }),
    packs: [
      {
        id: "f3_golem",
        floor: 3,
        name: "Obsidian Sentinel",
        leadMonsterId: "stone_golem",
        members: ["stone_golem", "blood_cultist"],
        level: 15,
        q: 0,
        r: 0,
        aggroRadius: 1,
        defeated: false,
      },
      {
        id: "f3_wights",
        floor: 3,
        name: "Ashen Legion",
        leadMonsterId: "undead_wight",
        members: ["undead_wight", "undead_wight", "stone_golem"],
        level: 17,
        q: 2,
        r: -1,
        aggroRadius: 1,
        defeated: false,
      },
      {
        id: "f3_boss",
        floor: 3,
        name: "Ignivar, Elder Dragon",
        leadMonsterId: "boss_elder_dragon",
        members: ["boss_elder_dragon"],
        level: 20,
        q: 4,
        r: 0,
        aggroRadius: 2,
        isBoss: true,
        defeated: false,
      },
    ],
    npcs: [
      {
        id: "npc_slayer_f3",
        floor: 3,
        name: "Dragonslayer Kael",
        role: "quest",
        spriteKey: "npc_recruiter",
        q: -2,
        r: -1,
        greeting: "Shatter the Runic Golem guarding the caldera bridge. I'll trade you Chain Lightning!",
        questId: "q_golem_core",
      },
    ],
  };

  return [floor1, floor2, floor3];
}
