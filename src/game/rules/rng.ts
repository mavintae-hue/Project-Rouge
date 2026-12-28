/**
 * Deterministic seeded PRNG (Mulberry32) with FNV-1a sub-seed derivation.
 * Pure TypeScript — zero DOM, React, or PixiJS imports.
 */

export interface SeededRng {
  next(): number;
  int(minInclusive: number, maxInclusive: number): number;
  pick<T>(items: readonly T[]): T;
  shuffle<T>(items: readonly T[]): T[];
  rollDice(count: number, sides: number): { rolls: number[]; total: number };
}

export function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function subSeed(runSeed: string, namespace: string): number {
  return hashString(`${runSeed}::${namespace}`);
}

export function createRng(seed: number | string): SeededRng {
  let state = typeof seed === "string" ? hashString(seed) : seed >>> 0;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const int = (minInclusive: number, maxInclusive: number): number => {
    if (maxInclusive <= minInclusive) return minInclusive;
    return minInclusive + Math.floor(next() * (maxInclusive - minInclusive + 1));
  };

  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) {
      throw new Error("Cannot pick from an empty array");
    }
    return items[Math.floor(next() * items.length)];
  };

  const shuffle = <T>(items: readonly T[]): T[] => {
    const out = items.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  };

  const rollDice = (count: number, sides: number): { rolls: number[]; total: number } => {
    const rolls: number[] = [];
    let total = 0;
    for (let i = 0; i < count; i++) {
      const r = int(1, sides);
      rolls.push(r);
      total += r;
    }
    return { rolls, total };
  };

  return { next, int, pick, shuffle, rollDice };
}

export function generateRunSeed(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const timePart = Date.now().toString(36).toUpperCase().slice(-4);
  let randPart = "";
  for (let i = 0; i < 4; i++) {
    randPart += chars[Math.floor(Math.random() * chars.length)];
  }
  return `RG-${timePart}-${randPart}`;
}
