/**
 * Split RunState vs MetaProfile persistence (localStorage)
 * plus optional Supabase leaderboard/save sync when env vars are configured.
 */

import { createClient } from "@supabase/supabase-js";
import { ClassId, MetaProfile, RunState } from "./types";

const RUN_SAVE_KEY = "project_rouge_active_run_v1";
const META_PROFILE_KEY = "project_rouge_meta_profile_v1";

export const DEFAULT_META_PROFILE: MetaProfile = {
  bestFloor: 1,
  totalRuns: 0,
  totalKills: 0,
  bossesSlain: 0,
  recentRuns: [],
  muted: false,
};

export function loadMetaProfile(): MetaProfile {
  if (typeof window === "undefined") return { ...DEFAULT_META_PROFILE };
  try {
    const raw = window.localStorage.getItem(META_PROFILE_KEY);
    if (!raw) return { ...DEFAULT_META_PROFILE };
    return { ...DEFAULT_META_PROFILE, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_META_PROFILE };
  }
}

export function saveMetaProfile(profile: MetaProfile): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(META_PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage quota errors
  }
}

export function recordCompletedRun(
  classId: ClassId,
  seed: string,
  floor: number,
  kills: number,
  bossesSlainDelta = 0
): MetaProfile {
  const prev = loadMetaProfile();
  const next: MetaProfile = {
    ...prev,
    bestFloor: Math.max(prev.bestFloor, floor),
    totalRuns: prev.totalRuns + 1,
    totalKills: prev.totalKills + kills,
    bossesSlain: prev.bossesSlain + bossesSlainDelta,
    recentRuns: [
      {
        seed,
        classId,
        floor,
        kills,
        dateIso: new Date().toISOString(),
      },
      ...prev.recentRuns,
    ].slice(0, 8),
  };
  saveMetaProfile(next);
  void syncRunToSupabase({ seed, classId, floor, kills });
  return next;
}

export function saveActiveRun(state: RunState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(RUN_SAVE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors
  }
}

export function loadActiveRun(): RunState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(RUN_SAVE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as RunState;
  } catch {
    return null;
  }
}

export function clearActiveRun(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(RUN_SAVE_KEY);
  } catch {
    // Ignore errors
  }
}

function getSupabaseClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return null;
  return createClient(url, anon);
}

export async function syncRunToSupabase(payload: {
  seed: string;
  classId: ClassId;
  floor: number;
  kills: number;
}): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  try {
    await client.from("arena_runs").insert({
      run_seed: payload.seed,
      class_id: payload.classId,
      highest_floor: payload.floor,
      enemies_defeated: payload.kills,
    });
  } catch {
    // Non-blocking optional cloud sync
  }
}
