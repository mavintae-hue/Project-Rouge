/**
 * Authoritative 2.5D Tilted Pointy-Top Hexagon Grid Math (Axial Coordinates q, r).
 * Pure TypeScript — zero DOM, React, or PixiJS imports.
 */

export interface HexCoord {
  q: number;
  r: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export const HEX_RADIUS = 50; // horizontal radius in world px
export const HEX_TILT_Y = 0.62; // Octopath-style 2.5D diorama vertical squash
export const HEX_ELEV_PX = 14; // vertical lift per elevation step

export const HEX_DIRS: ReadonlyArray<HexCoord> = [
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
];

export function hexKey(q: number, r: number): string {
  return `${q},${r}`;
}

export function hexEquals(a: HexCoord, b: HexCoord): boolean {
  return a.q === b.q && a.r === b.r;
}

export function hexDistance(a: HexCoord, b: HexCoord): number {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  const ds = -a.q - a.r - (-b.q - b.r);
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(ds));
}

export function hexNeighbors(c: HexCoord): HexCoord[] {
  return HEX_DIRS.map((d) => ({ q: c.q + d.q, r: c.r + d.r }));
}

/**
 * Exact pointy-top hex axial -> 2.5D tilted screen point (center of top hex face).
 */
export function hexToScreen(q: number, r: number, elev = 0): Point2D {
  const sqrt3 = Math.sqrt(3);
  const x = HEX_RADIUS * (sqrt3 * q + (sqrt3 / 2) * r);
  const y = HEX_RADIUS * (1.5 * r) * HEX_TILT_Y - elev * HEX_ELEV_PX;
  return { x, y };
}

/**
 * Exact 2.5D tilted screen point -> nearest pointy-top axial hex using cube rounding.
 */
export function screenToHex(wx: number, wy: number, elev = 0): HexCoord {
  const sqrt3 = Math.sqrt(3);
  const uy = (wy + elev * HEX_ELEV_PX) / HEX_TILT_Y;
  const fq = ((sqrt3 / 3) * wx - (1 / 3) * uy) / HEX_RADIUS;
  const fr = ((2 / 3) * uy) / HEX_RADIUS;
  return cubeRound(fq, fr, -fq - fr);
}

function cubeRound(fq: number, fr: number, fs: number): HexCoord {
  let q = Math.round(fq);
  let r = Math.round(fr);
  const s = Math.round(fs);
  const dq = Math.abs(q - fq);
  const dr = Math.abs(r - fr);
  const ds = Math.abs(s - fs);

  if (dq > dr && dq > ds) {
    q = -r - s;
  } else if (dr > ds) {
    r = -q - s;
  }
  return { q: q === 0 ? 0 : q, r: r === 0 ? 0 : r };
}

export function hexPolygonPoints(radius = HEX_RADIUS, tilt = HEX_TILT_Y): number[] {
  const pts: number[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    pts.push(Math.cos(angle) * radius, Math.sin(angle) * radius * tilt);
  }
  return pts;
}

export function hexDisk(center: HexCoord, radius: number): HexCoord[] {
  const out: HexCoord[] = [];
  for (let q = -radius; q <= radius; q++) {
    const r1 = Math.max(-radius, -q - radius);
    const r2 = Math.min(radius, -q + radius);
    for (let r = r1; r <= r2; r++) {
      out.push({ q: center.q + q, r: center.r + r });
    }
  }
  return out;
}

export interface HexPathOptions {
  isWalkable: (q: number, r: number) => boolean;
  getCost?: (q: number, r: number) => number;
  allowGoalBlocked?: boolean;
  maxNodes?: number;
}

export function findHexPath(
  start: HexCoord,
  goal: HexCoord,
  opts: HexPathOptions
): HexCoord[] | null {
  if (hexEquals(start, goal)) return [];
  if (!opts.allowGoalBlocked && !opts.isWalkable(goal.q, goal.r)) return null;

  const getCost = opts.getCost ?? (() => 1);
  const maxNodes = opts.maxNodes ?? 400;
  const startK = hexKey(start.q, start.r);
  const goalK = hexKey(goal.q, goal.r);

  const open = new Map<string, HexCoord>([[startK, start]]);
  const cameFrom = new Map<string, string>();
  const gScore = new Map<string, number>([[startK, 0]]);
  const fScore = new Map<string, number>([[startK, hexDistance(start, goal)]]);
  let expanded = 0;

  while (open.size > 0 && expanded < maxNodes) {
    let bestK = "";
    let bestNode: HexCoord | null = null;
    let bestF = Infinity;
    for (const [k, n] of open) {
      const f = fScore.get(k) ?? Infinity;
      if (f < bestF || (f === bestF && k < bestK)) {
        bestF = f;
        bestK = k;
        bestNode = n;
      }
    }
    if (!bestNode) break;
    if (bestK === goalK) {
      const path: HexCoord[] = [];
      let cur = goalK;
      while (cur !== startK) {
        const [cq, cr] = cur.split(",").map(Number);
        path.push({ q: cq, r: cr });
        const prev = cameFrom.get(cur);
        if (!prev) break;
        cur = prev;
      }
      path.reverse();
      return path;
    }

    open.delete(bestK);
    expanded++;
    const curG = gScore.get(bestK) ?? Infinity;

    for (const nb of hexNeighbors(bestNode)) {
      const nk = hexKey(nb.q, nb.r);
      const isGoal = nk === goalK;
      if (!isGoal && !opts.isWalkable(nb.q, nb.r)) continue;
      if (isGoal && !opts.allowGoalBlocked && !opts.isWalkable(nb.q, nb.r)) continue;

      const tentativeG = curG + getCost(nb.q, nb.r);
      if (tentativeG < (gScore.get(nk) ?? Infinity)) {
        cameFrom.set(nk, bestK);
        gScore.set(nk, tentativeG);
        fScore.set(nk, tentativeG + hexDistance(nb, goal));
        open.set(nk, nb);
      }
    }
  }

  return null;
}

export function hexReachable(
  start: HexCoord,
  maxSteps: number,
  isWalkable: (q: number, r: number) => boolean
): Map<string, number> {
  const dist = new Map<string, number>([[hexKey(start.q, start.r), 0]]);
  const queue: Array<{ c: HexCoord; d: number }> = [{ c: start, d: 0 }];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.d >= maxSteps) continue;
    for (const nb of hexNeighbors(cur.c)) {
      if (!isWalkable(nb.q, nb.r)) continue;
      const nk = hexKey(nb.q, nb.r);
      const nd = cur.d + 1;
      if (nd < (dist.get(nk) ?? Infinity)) {
        dist.set(nk, nd);
        queue.push({ c: nb, d: nd });
      }
    }
  }

  dist.delete(hexKey(start.q, start.r));
  return dist;
}
