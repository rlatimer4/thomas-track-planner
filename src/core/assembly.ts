import type { Catalog } from './catalog';
import type { Counts } from './inventory';
import { computeConnectivity, drawOrder, portKey, worldPorts, type PlacedPiece } from './layout';
import { planSupports, type SupportJoint } from './validate';

export interface AssemblyStep {
  piece: PlacedPiece;
  connections: { step: number; end: string; mate: string }[];
  supports: (SupportJoint & { /** Held by a support an earlier joint already asked for (the bridge's other end). */ inPlace?: boolean })[];
}

/** Grow one connected section at a time, preferring lower track at forks. */
export function assemblyPlan(cat: Catalog, pieces: PlacedPiece[], owned: Counts) {
  const conn = computeConnectivity(cat, pieces);
  const supports = planSupports(cat, pieces, conn, owned);
  const pending = drawOrder(cat, pieces);
  const placed = new Map<string, number>();
  const steps: AssemblyStep[] = [];
  const neighbors = new Map(
    pending.map((p) => [
      p.uid,
      worldPorts(cat, p).flatMap((port) => {
        const mate = conn.links.get(portKey(port));
        return mate ? [{ end: port.port, mate }] : [];
      }),
    ]),
  );
  while (pending.length) {
    const index = pending.findIndex((p) => neighbors.get(p.uid)!.some((n) => placed.has(n.mate.uid)));
    const [piece] = pending.splice(Math.max(0, index), 1);
    const connections = neighbors.get(piece.uid)!.flatMap(({ end, mate }) => {
      const step = placed.get(mate.uid);
      return step ? [{ step, end, mate: mate.port }] : [];
    });
    steps.push({ piece, connections, supports: [] });
    placed.set(piece.uid, steps.length);
  }
  // Prepare each raised joint before the first track resting on it.
  for (const joint of supports.joints) {
    const first = Math.min(...joint.pieceIds.map((uid) => placed.get(uid)!));
    steps[first - 1].supports.push(joint);
  }
  const carried = new Set<string>();
  for (const step of steps)
    step.supports = step.supports.map((j) => {
      if (!j.carries) return j;
      const inPlace = carried.has(j.carries[0]);
      carried.add(j.carries[0]);
      return { ...j, inPlace };
    });
  return { steps, supports };
}
