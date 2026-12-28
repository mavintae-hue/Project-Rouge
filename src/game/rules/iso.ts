/**
 * Authoritative 2:1 Isometric Diamond Grid math contract for Project-Rouge.
 * Matches .agents/skills/isometric-diamond-grid/SKILL.md exactly.
 */

export const TILE_WIDTH = 96;
export const TILE_HEIGHT = 48;
export const HALF_W = TILE_WIDTH / 2; // 48
export const HALF_H = TILE_HEIGHT / 2; // 24
export const ELEVATION_PX = 18;

export interface GridCoord {
  gx: number;
  gy: number;
  z?: number;
}

export interface ScreenPoint {
  sx: number;
  sy: number;
}

export const LAYER_BIAS = {
  FLOOR_PROP: 0,
  ACTOR: 2,
  WALL_PILLAR: 4,
  OVERHEAD: 6,
} as const;

export function gridToScreen(gx: number, gy: number, z = 0): ScreenPoint {
  return {
    sx: (gx - gy) * HALF_W,
    sy: (gx + gy) * HALF_H - z * ELEVATION_PX,
  };
}

export function screenToGrid(
  worldX: number,
  worldY: number
): { gx: number; gy: number; fx: number; fy: number } {
  const fx = (worldX / HALF_W + worldY / HALF_H) / 2;
  const fy = (worldY / HALF_H - worldX / HALF_W) / 2;
  return {
    gx: Math.round(fx),
    gy: Math.round(fy),
    fx,
    fy,
  };
}

export function computeIsoZIndex(
  gx: number,
  gy: number,
  z = 0,
  layerBias: number = LAYER_BIAS.ACTOR
): number {
  return Math.round((gx + gy) * 100) + z * 10 + layerBias;
}

export function chebyshevDist(
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
}

export function euclideanDistSq(
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}
