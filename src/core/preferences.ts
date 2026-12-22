import { angleDiff } from './geometry';
import { rotateLayout, type PlacedPiece } from './layout';

export const presets = ['Toddler Friendly', 'Maximum Track', 'Mountain Adventure', 'Busy Railway', 'Small Space', 'Grand Tour'] as const;
export type Preset = (typeof presets)[number];

/** Align a generated shape with an exact fixed section, preserving its original IDs and poses. */
export function alignLocked(pieces: PlacedPiece[], locked: PlacedPiece[]) {
  if (!locked.length) return pieces;
  const anchor = locked[0];
  for (const p of pieces) {
    if (p.code !== anchor.code || p.z !== anchor.z) continue;
    const aligned = rotateLayout(pieces, anchor.rot - p.rot, p).map((q) => ({ ...q, x: q.x + anchor.x - p.x, y: q.y + anchor.y - p.y }));
    const matched = new Set<number>();
    if (
      locked.every((l) => {
        const i = aligned.findIndex(
          (q, i) =>
            !matched.has(i) &&
            l.code === q.code &&
            l.z === q.z &&
            Math.abs(angleDiff(l.rot, q.rot)) < 1e-5 &&
            Math.hypot(q.x - l.x, q.y - l.y) < 1e-4,
        );
        if (i < 0) return false;
        aligned[i] = l;
        matched.add(i);
        return true;
      })
    )
      return aligned;
  }
}
