/**
 * 8-way A* pathfinding with strict no-diagonal-corner-cutting rule.
 * Uses Chebyshev distance heuristic matching D&D 5.5E 5-ft diagonal movement.
 */

import { chebyshevDist } from "./iso";

export interface PathNode {
  gx: number;
  gy: number;
}

const DIRS_8: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

export function keyOf(gx: number, gy: number): string {
  return `${gx},${gy}`;
}

export interface PathfinderOptions {
  width: number;
  height: number;
  isWalkable: (gx: number, gy: number) => boolean;
  getMoveCost?: (gx: number, gy: number) => number;
  allowGoalBlocked?: boolean;
}

export function findPathAStar(
  start: PathNode,
  goal: PathNode,
  opts: PathfinderOptions
): PathNode[] | null {
  if (start.gx === goal.gx && start.gy === goal.gy) return [];
  const { width, height, isWalkable, getMoveCost = () => 1, allowGoalBlocked = false } = opts;

  const inBounds = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height;

  if (!inBounds(goal.gx, goal.gy)) return null;
  if (!allowGoalBlocked && !isWalkable(goal.gx, goal.gy)) return null;

  const startKey = keyOf(start.gx, start.gy);
  const goalKey = keyOf(goal.gx, goal.gy);

  const openSet = new Map<string, PathNode>([[startKey, start]]);
  const cameFrom = new Map<string, string>();
  const gScore = new Map<string, number>([[startKey, 0]]);
  const fScore = new Map<string, number>([
    [startKey, chebyshevDist(start.gx, start.gy, goal.gx, goal.gy)],
  ]);

  while (openSet.size > 0) {
    // Pick lowest fScore node deterministically
    let currentKey = "";
    let currentNode: PathNode | null = null;
    let bestF = Infinity;
    for (const [k, node] of openSet) {
      const f = fScore.get(k) ?? Infinity;
      if (f < bestF || (f === bestF && k < currentKey)) {
        bestF = f;
        currentKey = k;
        currentNode = node;
      }
    }

    if (!currentNode) break;
    if (currentKey === goalKey) {
      const path: PathNode[] = [];
      let cur = currentKey;
      while (cur !== startKey) {
        const [sx, sy] = cur.split(",").map(Number);
        path.push({ gx: sx, gy: sy });
        const prev = cameFrom.get(cur);
        if (!prev) break;
        cur = prev;
      }
      path.reverse();
      return path;
    }

    openSet.delete(currentKey);
    const curG = gScore.get(currentKey) ?? Infinity;

    for (const [dx, dy] of DIRS_8) {
      const nx = currentNode.gx + dx;
      const ny = currentNode.gy + dy;
      if (!inBounds(nx, ny)) continue;

      const isGoal = nx === goal.gx && ny === goal.gy;
      if (!isGoal && !isWalkable(nx, ny)) continue;
      if (isGoal && !allowGoalBlocked && !isWalkable(nx, ny)) continue;

      // Strict no diagonal corner cutting: both orthogonal neighbors must be walkable
      if (dx !== 0 && dy !== 0) {
        if (
          !isWalkable(currentNode.gx + dx, currentNode.gy) ||
          !isWalkable(currentNode.gx, currentNode.gy + dy)
        ) {
          continue;
        }
      }

      const stepCost = getMoveCost(nx, ny);
      const tentativeG = curG + stepCost;
      const nk = keyOf(nx, ny);

      if (tentativeG < (gScore.get(nk) ?? Infinity)) {
        cameFrom.set(nk, currentKey);
        gScore.set(nk, tentativeG);
        fScore.set(nk, tentativeG + chebyshevDist(nx, ny, goal.gx, goal.gy));
        openSet.set(nk, { gx: nx, gy: ny });
      }
    }
  }

  return null;
}

export function computeReachableTiles(
  start: PathNode,
  maxCost: number,
  opts: PathfinderOptions
): Map<string, number> {
  const { width, height, isWalkable, getMoveCost = () => 1 } = opts;
  const dist = new Map<string, number>();
  const startKey = keyOf(start.gx, start.gy);
  dist.set(startKey, 0);

  const queue: Array<{ gx: number; gy: number; cost: number }> = [
    { gx: start.gx, gy: start.gy, cost: 0 },
  ];

  while (queue.length > 0) {
    queue.sort((a, b) => a.cost - b.cost);
    const cur = queue.shift()!;

    for (const [dx, dy] of DIRS_8) {
      const nx = cur.gx + dx;
      const ny = cur.gy + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      if (!isWalkable(nx, ny)) continue;

      if (dx !== 0 && dy !== 0) {
        if (
          !isWalkable(cur.gx + dx, cur.gy) ||
          !isWalkable(cur.gx, cur.gy + dy)
        ) {
          continue;
        }
      }

      const nextCost = cur.cost + getMoveCost(nx, ny);
      if (nextCost > maxCost) continue;
      const nk = keyOf(nx, ny);
      if (nextCost < (dist.get(nk) ?? Infinity)) {
        dist.set(nk, nextCost);
        queue.push({ gx: nx, gy: ny, cost: nextCost });
      }
    }
  }

  dist.delete(startKey);
  return dist;
}
