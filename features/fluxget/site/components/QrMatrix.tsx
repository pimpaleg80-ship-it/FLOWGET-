import { useMemo } from 'react';

interface Cell {
  x: number;
  y: number;
}

export function QrMatrix() {
  const cells = useMemo<Cell[]>(() => {
    const n = 25;
    const s = 7;
    let seed = 42;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const isFinder = (x: number, y: number): boolean =>
      (x < s && y < s) || (x >= n - s && y < s) || (x < s && y >= n - s);

    const out: Cell[] = [];
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        let on: boolean;
        if (isFinder(x, y)) {
          const fx = x < s ? x : x - (n - s);
          const fy = y < s ? y : y - (n - s);
          on = fx === 0 || fx === 6 || fy === 0 || fy === 6 || (fx >= 2 && fx <= 4 && fy >= 2 && fy <= 4);
        } else {
          on = rand() > 0.52;
        }
        if (on) out.push({ x, y });
      }
    }
    return out;
  }, []);

  return (
    <svg viewBox="0 0 25 25" width="100%" height="100%" shapeRendering="crispEdges" aria-hidden="true">
      <g fill="currentColor">
        {cells.map((c) => (
          <rect key={`${c.x}-${c.y}`} x={c.x} y={c.y} width={1} height={1} />
        ))}
      </g>
    </svg>
  );
}
