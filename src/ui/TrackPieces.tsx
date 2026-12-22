import { Fragment, memo, useMemo } from 'react';
import {
  artBounds,
  bridgeArt,
  dirVec,
  drawLayers,
  levelColor,
  pieceArt,
  pieceShadow,
  pieceTag,
  pieceTransform,
  placeLabels,
  supportArt,
  worldPorts,
  worldSamples,
  type Catalog,
  type LabelBox,
  type PlacedPiece,
  type Shape,
  type SupportJoint,
} from '../core';

export function Shapes({ of }: { of: Shape[] }) {
  return of.map((s, i) => (
    <path
      key={i}
      d={s.d}
      fill={s.fill ?? 'none'}
      stroke={s.stroke}
      strokeWidth={s.stroke ? s.width : undefined}
      strokeDasharray={s.dash}
      strokeDashoffset={s.dashOffset}
      opacity={s.opacity}
      strokeLinecap={s.round ? 'round' : undefined}
      strokeLinejoin={s.round ? 'round' : undefined}
    />
  ));
}

const PieceArtwork = memo(function PieceArtwork({ cat, code }: { cat: Catalog; code: string }) {
  const art = pieceArt(cat, code);
  return (
    <>
      {/* a gap-free target, so taps between the sleepers still hit the piece */}
      {art.outline.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="transparent" strokeWidth={art.outlineWidth} />
      ))}
      <Shapes of={art.base} />
      <Shapes of={art.track} />
      <Shapes of={art.top} />
    </>
  );
});

const Shadow = memo(function Shadow({ cat, piece }: { cat: Catalog; piece: PlacedPiece }) {
  return <Shapes of={pieceShadow(cat, piece)} />;
});

/** Code and level of a piece, on a white tag that stays upright. */
function PieceTag({ cat, piece }: { cat: Catalog; piece: PlacedPiece }) {
  const t = pieceTag(cat, piece);
  const badge = t.level ? t.h - 3 : 0;
  return (
    <g className="piece-tag" transform={`translate(${(t.x - t.w / 2).toFixed(1)} ${t.y.toFixed(1)})`}>
      <rect y={-t.h / 2} width={t.w} height={t.h} rx={t.h / 2} />
      <text x={(t.w - badge) / 2} dy="0.35em">
        {t.code}
      </text>
      {badge > 0 && (
        <>
          <circle cx={t.w - t.h / 2} r={badge / 2} fill={levelColor(t.level)} />
          <text className="level" x={t.w - t.h / 2} dy="0.35em">
            {t.level}
          </text>
        </>
      )}
    </g>
  );
}

const NONE: SupportJoint[] = [];

/** Track, with its shadows and supports, drawn from the floor up. */
export function TrackLayers({
  cat,
  pieces,
  joints = NONE,
  labels,
  selected,
  problem,
  pointed,
  dimmed,
  onPointerDown,
}: {
  cat: Catalog;
  pieces: PlacedPiece[];
  /** Raised joints; the supports under them are drawn. */
  joints?: SupportJoint[];
  labels?: boolean;
  selected?: (uid: string) => boolean;
  problem?: (uid: string) => boolean;
  /** Pieces the check being pointed at is about. */
  pointed?: (uid: string) => boolean;
  dimmed?: (uid: string) => boolean;
  onPointerDown?: (e: React.PointerEvent, uid: string) => void;
}) {
  const layers = useMemo(() => drawLayers(cat, pieces), [cat, pieces]);
  const byUid = useMemo(() => new Map(pieces.map((p) => [p.uid, p])), [pieces]);
  return layers.map((layer, i) => {
    const from = i ? layers[i - 1].level : -Infinity;
    const here = joints.filter((j) => j.level > from && j.level <= layer.level);
    return (
      <Fragment key={layer.level}>
        <g className="track-shadow" pointerEvents="none">
          {layer.pieces.map((p) => (dimmed?.(p.uid) ? null : <Shadow key={p.uid} cat={cat} piece={p} />))}
        </g>
        {here.length > 0 && (
          <g pointerEvents="none">
            {here.map((j) => (
              <Shapes key={`${j.x},${j.y}`} of={supportArt(cat, j, byUid)} />
            ))}
            <Shapes of={bridgeArt(cat, here, layer.pieces)} />
          </g>
        )}
        {/* glows go under every piece of the layer, so neighbours don't hide them */}
        <g pointerEvents="none">
          {layer.pieces.map((p) => {
            const kind = pointed?.(p.uid) ? 'pointed' : selected?.(p.uid) ? 'selected' : problem?.(p.uid) ? 'problem' : '';
            const art = kind && pieceArt(cat, p.code);
            return (
              art && (
                <g key={p.uid} className={`glow ${kind}`} transform={pieceTransform(p)}>
                  {art.outline.map((d, n) => (
                    <path key={n} d={d} strokeWidth={art.outlineWidth + 20} />
                  ))}
                </g>
              )
            );
          })}
        </g>
        {layer.pieces.map((p) => (
          <g
            key={p.uid}
            className="piece"
            data-uid={p.uid}
            data-code={p.code}
            opacity={dimmed?.(p.uid) ? 0.28 : 1}
            transform={pieceTransform(p)}
            onPointerDown={onPointerDown ? (e) => onPointerDown(e, p.uid) : undefined}
            style={onPointerDown && { cursor: 'pointer' }}
          >
            <PieceArtwork cat={cat} code={p.code} />
          </g>
        ))}
        {labels && (
          <g pointerEvents="none">
            {layer.pieces.map((p) => (
              <PieceTag key={p.uid} cat={cat} piece={p} />
            ))}
          </g>
        )}
      </Fragment>
    );
  });
}

/** Small static drawing of a layout, for previews and catalogue thumbnails. */
export function LayoutPreview({
  cat,
  pieces,
  size = 200,
  labels = false,
  showPorts = false,
  labelPorts = false,
  supports,
  improvised = false,
}: {
  cat: Catalog;
  pieces: PlacedPiece[];
  size?: number;
  labels?: boolean;
  /** Raised joints to draw with their supports. */
  supports?: SupportJoint[];
  improvised?: boolean;
  showPorts?: boolean;
  labelPorts?: boolean;
}) {
  const box = useMemo(() => {
    const b = artBounds(cat, pieces);
    const pad = labelPorts ? 58 : showPorts ? 30 : 10;
    return { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad };
  }, [cat, pieces, labelPorts, showPorts]);
  return (
    <svg
      className="layout-preview"
      viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
      style={{ maxHeight: size }}
      role="img"
      aria-label="Track drawing"
    >
      <TrackLayers cat={cat} pieces={pieces} labels={labels} joints={supports} />
      {supports && (
        <SupportMarks
          cat={cat}
          pieces={pieces}
          joints={supports}
          scale={size / Math.max(1, box.w)}
          labels={false}
          improvised={improvised}
        />
      )}
      {showPorts &&
        pieces.flatMap((p) =>
          worldPorts(cat, p).map((wp) => {
            const d = dirVec(wp.dir);
            return (
              <g key={`${p.uid}${wp.port}`} className="end-mark">
                <line x1={wp.x} y1={wp.y} x2={wp.x + d.x * 27} y2={wp.y + d.y * 27} />
                <circle cx={wp.x} cy={wp.y} r={10} />
                {(wp.z !== 0 || labelPorts) && (
                  <text x={wp.x + d.x * 46} y={wp.y + d.y * 46} dy="0.35em" fontSize={24} textAnchor="middle" className="port-label">
                    {labelPorts ? wp.port : ''}
                    {wp.z !== 0 ? `${labelPorts ? ' ' : ''}L${wp.z}` : ''}
                  </text>
                )}
              </g>
            );
          }),
        )}
    </svg>
  );
}

/** What to say about a raised joint: the supports to use, or that there are none. */
export function supportText(j: SupportJoint, improvised = false): string {
  if (!j.uses) return improvised ? `L${j.level}: improvise` : `L${j.level}: no support`;
  return Object.entries(j.uses)
    .sort(([a], [b]) => (a === 'D1' ? 1 : b === 'D1' ? -1 : a.localeCompare(b)))
    .map(([c, n]) => (n > 1 ? `${c}×${n}` : c))
    .join(' + ');
}

/**
 * Notes for raised joints: which supports go there, and a warning where none do. Each note sits in clear space
 * beside its joint, with a line back to it.
 */
export function SupportMarks({
  cat,
  pieces,
  joints,
  scale,
  labels = true,
  tags = false,
  avoid,
  improvised = false,
}: {
  cat: Catalog;
  pieces: PlacedPiece[];
  joints: SupportJoint[];
  scale: number;
  /** Notes beside each joint (off for small previews, which only flag missing supports). */
  labels?: boolean;
  /** Piece codes are showing, so keep clear of them. */
  tags?: boolean;
  /** Other things drawn on top that notes must not sit under, such as open-end markers. */
  avoid?: LabelBox[];
  /** Joints without a support are to be propped up with something else: amber, not red. */
  improvised?: boolean;
}) {
  const k = 1 / Math.max(scale, 0.3);
  const font = 12.5 * k;
  const shown = useMemo(() => joints.filter((j) => !j.self), [joints]);
  const boxes = useMemo(() => {
    if (!labels || !shown.length) return [];
    return placeLabels(
      shown.map((j) => ({ x: j.x, y: j.y, w: supportText(j, improvised).length * font * 0.6 + 12 * k, h: font * 1.6 })),
      pieces.flatMap((p) => worldSamples(cat, p).flatMap((path) => path.filter((_, i) => i % 3 === 0))),
      [...(tags ? pieces.map((p) => pieceTag(cat, p)) : []), ...(avoid ?? [])],
      cat.params.trackWidth * 0.8 + 4 * k,
    );
  }, [cat, pieces, shown, labels, tags, avoid, improvised, font, k]);
  return (
    <g className="support-marks" pointerEvents="none">
      {shown.map((j, i) => {
        const kind = j.uses ? 'ok' : improvised ? 'improvise' : 'missing';
        const box = boxes[i];
        return (
          <g key={i} className={kind}>
            {box && <line x1={j.x} y1={j.y} x2={box.x} y2={box.y} strokeWidth={1.6 * k} />}
            {!j.uses && (
              <>
                <circle cx={j.x} cy={j.y} r={9 * k} strokeWidth={2 * k} />
                <text className="bang" x={j.x} y={j.y} dy="0.35em" fontSize={13 * k}>
                  !
                </text>
              </>
            )}
            {box && (
              <>
                <rect x={box.x - box.w / 2} y={box.y - box.h / 2} width={box.w} height={box.h} rx={box.h / 2} strokeWidth={1.5 * k} />
                <text x={box.x} y={box.y} dy="0.35em" fontSize={font}>
                  {supportText(j, improvised)}
                </text>
              </>
            )}
          </g>
        );
      })}
    </g>
  );
}
