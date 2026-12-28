# Project-Rouge

A hand-painted **D&D 5.5E-inspired isometric diamond-grid roguelike arena** built with **Next.js 15**, **PixiJS v8**, **Tailwind CSS v4**, and **Supabase**.

All visual assets (3 playable hero classes, 4 enemy archetypes, Ashen Crypt Warden Boss, gothic pillar, fire brazier, sanctuary shrine, and title key art) are **100% custom-generated original artwork** created with Nano Banana and processed cleanly into transparent RGBA PNGs for commercial-ready distribution. Audio is **100% procedural Web Audio** (zero external licensing restrictions).

## Features
- **Hand-Painted Isometric Arena:** 2:1 diamond grid (`gridToScreen` / `screenToGrid`), painter's algorithm depth sorting (`computeIsoZIndex`), beveled stone slabs, flickering amber braziers, grounded contact shadows, drifting ember motes, floating damage numbers, hit-flashes, and screen shake.
- **Deterministic D&D 5.5E Combat Engine (`src/game/rules/`):**
  - Pure TypeScript simulation with zero DOM/PixiJS/React imports.
  - Seeded Mulberry32 PRNG with isolated sub-seeds (`floor:*`, `spawn:*`, `combat:*`).
  - Albert Ford's Symmetric Shadowcasting FOV & 8-way A* pathfinding without diagonal corner cutting.
  - Action / Bonus Action / Reaction / Movement `TurnBudget` + strict **2024 one-leveled-spell-slot-per-turn** rule.
  - Advantage/Disadvantage mutual cancellation, Nat 1 / Nat 20 Crits, exact Resistance `floor/2` → TempHP → HP → Concentration check pipeline.
  - Weapon Masteries (`Cleave`, `Push`, `Slow`, `Topple`, `Vex`, `Nick`), Opportunity Attacks, and telegraphed Enemy Intents.
- **Endless Tactical Arena Loop:**
  - **3 Deep Playable Classes:** Vanguard (Fighter), Shadowblade (Rogue), Arcanist (Wizard) — each with a **branching 3-tier Skill Tree**.
  - **Boon Drafts:** Pick 1 of 3 Relic, Mastery, or Arcana boons after every floor clear.
  - **Sanctuary Shrines:** Every 3rd floor offers a Long Rest, Amber Ward blessing, or Ancient Relic (+1 Skill Point).
  - **Boss Arenas:** Every 5th floor spawns the colossal **Ashen Crypt Warden** with a dedicated boss bar and AoE windups.
- **Instant Play + Optional Cloud Leaderboard:** Plays immediately with `localStorage` meta-progression. Ready-to-wire Supabase migration in `supabase/migrations/0001_arena_runs.sql`.

## Quick Start
```bash
npm install
npm run dev
```

## Scripts
- `npm run dev` — Start local Next.js dev server (`--turbopack`).
- `npm run build` — Build production bundle.
- `npm run typecheck` — Run strict TypeScript check (`tsc --noEmit`).
- `npm test` — Run Vitest unit tests (grid math, depth sorting, A*, FOV symmetry, D&D combat rules).
- `npm run assets:process` — Re-run Python chroma-key background removal & trimming (`scripts/process_assets.py`).

## Optional Supabase Leaderboard Setup
1. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in Vercel (or `.env.local`).
2. Push migration: `supabase db push` (creates `public.arena_runs` with RLS policies).
