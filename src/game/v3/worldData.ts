import { ClassId, MonsterId } from "../v2/types";

export const WORLD_W = 1600;
export const WORLD_H = 920;

export interface WorldRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WorldObstacle {
  x: number;
  y: number;
  r: number;
  kind: "pine" | "pillar" | "rock" | "lava_pool";
  scale?: number;
}

export interface WorldPack {
  id: string;
  floor: number;
  name: string;
  leadMonsterId: MonsterId;
  members: MonsterId[];
  level: number;
  x: number;
  y: number;
  aggroRadius: number;
  isBoss?: boolean;
  defeated: boolean;
}

export interface WorldNpc {
  id: string;
  floor: number;
  name: string;
  role: "recruiter" | "quest";
  spriteKey: string;
  x: number;
  y: number;
  greeting: string;
  questId?: string;
  recruitClasses?: ClassId[];
}

export interface WorldChest {
  id: string;
  x: number;
  y: number;
  gold: number;
  itemId: string;
  label: string;
}

export interface OpenWorldFloor {
  floor: number;
  name: string;
  subtitle: string;
  levelRange: string;
  biome: "wilds" | "crypt" | "caldera";
  spawn: { x: number; y: number };
  bonfire: { x: number; y: number; label: string };
  gate: { x: number; y: number; label: string };
  roadPoints: Array<{ x: number; y: number }>;
  encounterZones: WorldRect[];
  obstacles: WorldObstacle[];
  packs: WorldPack[];
  npcs: WorldNpc[];
  chests: WorldChest[];
  randomPool: MonsterId[];
  randomLevelMin: number;
  randomLevelMax: number;
}

export function createOpenWorldFloors(): OpenWorldFloor[] {
  // === FLOOR 1: WHISPERING WILDS (Lv 1-6) ===
  const floor1: OpenWorldFloor = {
    floor: 1,
    name: "Whispering Wilds",
    subtitle: "Sunlit forest road, tall grass & goblin camp",
    levelRange: "Lv. 1–6",
    biome: "wilds",
    spawn: { x: 240, y: 470 },
    bonfire: { x: 240, y: 370, label: "Wilds Bonfire" },
    gate: { x: 1450, y: 460, label: "To Bone Crypts" },
    roadPoints: [
      { x: 140, y: 470 },
      { x: 340, y: 465 },
      { x: 560, y: 495 },
      { x: 820, y: 430 },
      { x: 1080, y: 475 },
      { x: 1320, y: 460 },
      { x: 1470, y: 460 },
    ],
    encounterZones: [
      { x: 430, y: 170, w: 320, h: 200 },
      { x: 640, y: 560, w: 360, h: 210 },
      { x: 960, y: 165, w: 280, h: 195 },
    ],
    obstacles: [
      // Lush pine border trees & scenic groves
      { x: 90, y: 140, r: 34, kind: "pine", scale: 1.2 },
      { x: 200, y: 110, r: 34, kind: "pine", scale: 1.1 },
      { x: 330, y: 130, r: 34, kind: "pine", scale: 1.25 },
      { x: 860, y: 110, r: 34, kind: "pine", scale: 1.3 },
      { x: 1350, y: 150, r: 36, kind: "pine", scale: 1.2 },
      { x: 1480, y: 200, r: 36, kind: "pine", scale: 1.1 },
      { x: 120, y: 740, r: 36, kind: "pine", scale: 1.3 },
      { x: 280, y: 780, r: 36, kind: "pine", scale: 1.15 },
      { x: 480, y: 760, r: 34, kind: "pine", scale: 1.2 },
      { x: 1180, y: 740, r: 36, kind: "pine", scale: 1.25 },
      { x: 1410, y: 730, r: 36, kind: "pine", scale: 1.2 },
      { x: 610, y: 400, r: 24, kind: "pillar", scale: 0.9 },
      { x: 1020, y: 560, r: 24, kind: "rock", scale: 1.0 },
    ],
    packs: [
      {
        id: "f1_goblins_1",
        floor: 1,
        name: "Goblin Scouts",
        leadMonsterId: "goblin",
        members: ["goblin", "goblin_archer"],
        level: 1,
        x: 560,
        y: 480,
        aggroRadius: 68,
        defeated: false,
      },
      {
        id: "f1_ooze_1",
        floor: 1,
        name: "Acidic Ooze",
        leadMonsterId: "ooze",
        members: ["ooze"],
        level: 2,
        x: 580,
        y: 260,
        aggroRadius: 68,
        defeated: false,
      },
      {
        id: "f1_skel_1",
        floor: 1,
        name: "Ruin Skeletons",
        leadMonsterId: "skeleton",
        members: ["skeleton", "goblin"],
        level: 3,
        x: 880,
        y: 425,
        aggroRadius: 68,
        defeated: false,
      },
      {
        id: "f1_ogre_1",
        floor: 1,
        name: "Crag Ogre Brute",
        leadMonsterId: "ogre",
        members: ["ogre", "goblin"],
        level: 5,
        x: 830,
        y: 670,
        aggroRadius: 72,
        defeated: false,
      },
      {
        id: "f1_boss",
        floor: 1,
        name: "Grimjaw, Goblin Warlord",
        leadMonsterId: "boss_goblin_warlord",
        members: ["boss_goblin_warlord", "goblin_archer"],
        level: 6,
        x: 1300,
        y: 460,
        aggroRadius: 82,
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
        x: 165,
        y: 395,
        greeting: "A lone hero won't survive Grimjaw. Recruit up to 2 allies to form a 3-hero party!",
        recruitClasses: ["cleric", "ranger", "paladin", "wizard", "rogue", "fighter"],
      },
      {
        id: "npc_scout_f1",
        floor: 1,
        name: "Scout Lyra",
        role: "quest",
        spriteKey: "npc_quest",
        x: 345,
        y: 340,
        greeting: "Goblin raiders are choking the road east. Clear 2 Goblin packs and I'll arm you well.",
        questId: "q_goblin_scourge",
      },
      {
        id: "npc_alchemist_f1",
        floor: 1,
        name: "Maren the Brewer",
        role: "quest",
        spriteKey: "npc_quest",
        x: 310,
        y: 615,
        greeting: "Need fresh acid gel from an Ooze up north. Bring proof and this Fireball Scroll is yours!",
        questId: "q_ooze_samples",
      },
    ],
    chests: [
      { id: "f1_chest_1", x: 1110, y: 230, gold: 85, itemId: "potion_greater", label: "Ranger Cache" },
      { id: "f1_chest_2", x: 960, y: 710, gold: 120, itemId: "iron_sword", label: "Ogre Hoard" },
    ],
    randomPool: ["goblin", "goblin_archer", "ooze"],
    randomLevelMin: 1,
    randomLevelMax: 3,
  };

  // === FLOOR 2: BONE CRYPTS (Lv 7-13) ===
  const floor2: OpenWorldFloor = {
    floor: 2,
    name: "Bone Crypts",
    subtitle: "Moonlit catacomb halls & drifting mist",
    levelRange: "Lv. 7–13",
    biome: "crypt",
    spawn: { x: 240, y: 470 },
    bonfire: { x: 240, y: 365, label: "Crypt Bonfire" },
    gate: { x: 1450, y: 460, label: "To Wyrm's Caldera" },
    roadPoints: [
      { x: 140, y: 470 },
      { x: 420, y: 470 },
      { x: 760, y: 470 },
      { x: 1100, y: 470 },
      { x: 1460, y: 460 },
    ],
    encounterZones: [
      { x: 440, y: 180, w: 380, h: 190 },
      { x: 640, y: 570, w: 420, h: 190 },
    ],
    obstacles: [
      { x: 420, y: 330, r: 24, kind: "pillar", scale: 1.0 },
      { x: 760, y: 330, r: 24, kind: "pillar", scale: 1.0 },
      { x: 1080, y: 330, r: 24, kind: "pillar", scale: 1.0 },
      { x: 420, y: 600, r: 24, kind: "pillar", scale: 1.0 },
      { x: 760, y: 600, r: 24, kind: "pillar", scale: 1.0 },
      { x: 1080, y: 600, r: 24, kind: "pillar", scale: 1.0 },
    ],
    packs: [
      {
        id: "f2_skel",
        floor: 2,
        name: "Bone Phalanx",
        leadMonsterId: "skeleton",
        members: ["skeleton", "skeleton", "blood_cultist"],
        level: 8,
        x: 620,
        y: 470,
        aggroRadius: 72,
        defeated: false,
      },
      {
        id: "f2_wight",
        floor: 2,
        name: "Barrow Wight",
        leadMonsterId: "undead_wight",
        members: ["undead_wight", "blood_cultist"],
        level: 10,
        x: 780,
        y: 250,
        aggroRadius: 72,
        defeated: false,
      },
      {
        id: "f2_ogre",
        floor: 2,
        name: "Crypt Ogre",
        leadMonsterId: "ogre",
        members: ["ogre", "ooze"],
        level: 11,
        x: 920,
        y: 670,
        aggroRadius: 72,
        defeated: false,
      },
      {
        id: "f2_boss",
        floor: 2,
        name: "Ashen Crypt Warden",
        leadMonsterId: "boss_crypt_warden",
        members: ["boss_crypt_warden", "undead_wight"],
        level: 13,
        x: 1300,
        y: 460,
        aggroRadius: 85,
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
        x: 310,
        y: 350,
        greeting: "The Undead stir endlessly. Purge 2 Undead foes and claim my Lightning Bolt Scroll.",
        questId: "q_undead_purge",
      },
    ],
    chests: [
      { id: "f2_chest_1", x: 1020, y: 210, gold: 180, itemId: "crypt_blade", label: "Relic Coffer" },
    ],
    randomPool: ["skeleton", "blood_cultist", "ooze"],
    randomLevelMin: 7,
    randomLevelMax: 10,
  };

  // === FLOOR 3: WYRM'S CALDERA (Lv 14-20) ===
  const floor3: OpenWorldFloor = {
    floor: 3,
    name: "Wyrm's Caldera",
    subtitle: "Molten ridge & throne of Ignivar the Red Dragon",
    levelRange: "Lv. 14–20",
    biome: "caldera",
    spawn: { x: 240, y: 470 },
    bonfire: { x: 240, y: 365, label: "Caldera Bonfire" },
    gate: { x: 1460, y: 460, label: "Victory Shrine" },
    roadPoints: [
      { x: 140, y: 470 },
      { x: 460, y: 470 },
      { x: 820, y: 460 },
      { x: 1180, y: 460 },
      { x: 1460, y: 460 },
    ],
    encounterZones: [
      { x: 440, y: 180, w: 360, h: 180 },
      { x: 640, y: 580, w: 400, h: 180 },
    ],
    obstacles: [
      { x: 520, y: 220, r: 58, kind: "lava_pool" },
      { x: 1020, y: 710, r: 64, kind: "lava_pool" },
      { x: 660, y: 340, r: 24, kind: "rock" },
      { x: 960, y: 580, r: 24, kind: "rock" },
    ],
    packs: [
      {
        id: "f3_golem",
        floor: 3,
        name: "Obsidian Sentinel",
        leadMonsterId: "stone_golem",
        members: ["stone_golem", "blood_cultist"],
        level: 15,
        x: 680,
        y: 465,
        aggroRadius: 74,
        defeated: false,
      },
      {
        id: "f3_wights",
        floor: 3,
        name: "Ashen Legion",
        leadMonsterId: "undead_wight",
        members: ["undead_wight", "undead_wight", "stone_golem"],
        level: 17,
        x: 960,
        y: 350,
        aggroRadius: 74,
        defeated: false,
      },
      {
        id: "f3_boss",
        floor: 3,
        name: "Ignivar, Elder Red Dragon",
        leadMonsterId: "boss_elder_dragon",
        members: ["boss_elder_dragon"],
        level: 20,
        x: 1300,
        y: 460,
        aggroRadius: 96,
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
        x: 315,
        y: 350,
        greeting: "Shatter the Runic Golem guarding the caldera bridge. I'll trade you Chain Lightning!",
        questId: "q_golem_core",
      },
    ],
    chests: [
      { id: "f3_chest_1", x: 520, y: 690, gold: 320, itemId: "titan_plate", label: "Dragon's Tribute" },
    ],
    randomPool: ["undead_wight", "blood_cultist", "stone_golem"],
    randomLevelMin: 14,
    randomLevelMax: 17,
  };

  return [floor1, floor2, floor3];
}
