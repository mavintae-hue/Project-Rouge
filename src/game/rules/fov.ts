/**
 * Albert Ford's Symmetric Shadowcasting FOV with integer rational slopes.
 * Guarantees exact symmetry: A sees B iff B sees A.
 */

export type VisibilityState = "unseen" | "explored" | "visible";

interface Frac {
  n: number;
  d: number;
}

function fracLe(a: Frac, b: Frac): boolean {
  return a.n * b.d <= b.n * a.d;
}

function fracLt(a: Frac, b: Frac): boolean {
  return a.n * b.d < b.n * a.d;
}

function fracGe(a: Frac, b: Frac): boolean {
  return a.n * b.d >= b.n * a.d;
}

function slope(rowDepth: number, col: number): Frac {
  return { n: 2 * col - 1, d: 2 * rowDepth };
}

function roundTiesUp(value: Frac): number {
  // floor(value + 0.5) for positive/negative exact fractions
  const num = 2 * value.n + value.d;
  const den = 2 * value.d;
  return Math.floor(num / den);
}

function roundTiesDown(value: Frac): number {
  // ceil(value - 0.5)
  const num = 2 * value.n - value.d;
  const den = 2 * value.d;
  return Math.ceil(num / den);
}

function transformOctant(
  quadrant: number,
  ox: number,
  oy: number,
  row: number,
  col: number
): [number, number] {
  switch (quadrant) {
    case 0:
      return [ox + col, oy - row];
    case 1:
      return [ox + row, oy + col];
    case 2:
      return [ox + col, oy + row];
    default:
      return [ox - row, oy + col];
  }
}

export function computeSymmetricFov(
  width: number,
  height: number,
  originX: number,
  originY: number,
  radius: number,
  isOpaque: (x: number, y: number) => boolean
): Set<string> {
  const visible = new Set<string>();
  const rSq = radius * radius;

  const mark = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const dx = x - originX;
    const dy = y - originY;
    if (dx * dx + dy * dy <= rSq) {
      visible.add(`${x},${y}`);
    }
  };

  mark(originX, originY);

  const inBounds = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height;

  const isWall = (x: number, y: number) =>
    !inBounds(x, y) || isOpaque(x, y);

  const scan = (
    quadrant: number,
    startDepth: number,
    startSlope: Frac,
    endSlope: Frac
  ) => {
    const stack: Array<{ depth: number; start: Frac; end: Frac }> = [
      { depth: startDepth, start: startSlope, end: endSlope },
    ];

    while (stack.length > 0) {
      const frame = stack.pop()!;
      const { depth } = frame;
      let start = frame.start;
      const end = frame.end;

      if (depth > radius) continue;

      const minCol = roundTiesUp({ n: depth * start.n, d: start.d });
      const maxCol = roundTiesDown({ n: depth * end.n, d: end.d });

      let prevWall = false;
      let prevFloor = false;

      for (let col = minCol; col <= maxCol; col++) {
        const [tx, ty] = transformOctant(quadrant, originX, originY, depth, col);
        const wallHere = isWall(tx, ty);
        const tileSlope: Frac = { n: col, d: depth };
        const isSymmetric = fracGe(tileSlope, start) && fracLe(tileSlope, end);

        if (wallHere || isSymmetric) {
          mark(tx, ty);
        }

        if (prevWall && !wallHere) {
          start = slope(depth, col);
        }
        if (prevFloor && wallHere) {
          stack.push({
            depth: depth + 1,
            start,
            end: slope(depth, col),
          });
        }

        prevWall = wallHere;
        prevFloor = !wallHere;
      }

      if (prevFloor && fracLt(start, end)) {
        stack.push({
          depth: depth + 1,
          start,
          end,
        });
      }
    }
  };

  for (let q = 0; q < 4; q++) {
    scan(q, 1, { n: -1, d: 1 }, { n: 1, d: 1 });
  }

  return visible;
}
