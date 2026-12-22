import {
  artBounds,
  bridgeArt,
  drawLayers,
  levelColor,
  pieceArt,
  pieceShadow,
  pieceTag,
  pieceTransform,
  supportArt,
  type Shape,
} from './art';
import type { Catalog } from './catalog';
import { layoutBounds, type PlacedPiece } from './layout';
import type { SupportJoint } from './validate';

export function shapeToSvg(s: Shape): string {
  const attrs = [
    `d="${s.d}"`,
    `fill="${s.fill ?? 'none'}"`,
    s.stroke && `stroke="${s.stroke}" stroke-width="${(s.width ?? 1).toFixed(1)}"`,
    s.dash && `stroke-dasharray="${s.dash}"`,
    s.dashOffset && `stroke-dashoffset="${s.dashOffset.toFixed(1)}"`,
    s.opacity !== undefined && `opacity="${s.opacity}"`,
    s.round && 'stroke-linecap="round" stroke-linejoin="round"',
  ];
  return `<path ${attrs.filter(Boolean).join(' ')}/>`;
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Stand-alone SVG drawing of a layout, for export and printing. Drawn with the same art as the screen. */
export function layoutToSvg(
  cat: Catalog,
  pieces: PlacedPiece[],
  opts: { labels?: boolean; margin?: number; supports?: SupportJoint[] } = {},
): string {
  const b = layoutBounds(cat, pieces);
  const a = artBounds(cat, pieces);
  const m = opts.margin ?? 40;
  const w = Math.max(1, a.w + 2 * m);
  const h = Math.max(1, a.h + 2 * m + 30);
  const byUid = new Map(pieces.map((p) => [p.uid, p]));
  const joints = opts.supports ?? [];
  const parts: string[] = [];
  const add = (shapes: Shape[]) => parts.push(...shapes.map(shapeToSvg));
  const layers = drawLayers(cat, pieces);
  layers.forEach((layer, i) => {
    parts.push('<g opacity="0.22">');
    for (const p of layer.pieces) add(pieceShadow(cat, p));
    parts.push('</g>');
    const from = i ? layers[i - 1].level : -Infinity;
    const here = joints.filter((j) => j.level > from && j.level <= layer.level);
    for (const j of here) add(supportArt(cat, j, byUid));
    add(bridgeArt(cat, here, layer.pieces));
    for (const p of layer.pieces) {
      const art = pieceArt(cat, p.code);
      parts.push(`<g transform="${pieceTransform(p)}">`);
      add([...art.base, ...art.track, ...art.top]);
      parts.push('</g>');
    }
    if (opts.labels !== false)
      for (const p of layer.pieces) {
        const t = pieceTag(cat, p);
        const badge = t.level ? t.h - 3 : 0;
        const x = t.x - t.w / 2;
        const text = (tx: number, fill: string, s: string) =>
          `<text x="${tx.toFixed(1)}" y="${(t.y + 5.5).toFixed(1)}" font-size="16" font-weight="700" font-family="Nunito, 'Segoe UI', sans-serif" text-anchor="middle" fill="${fill}">${escape(s)}</text>`;
        parts.push(
          `<rect x="${x.toFixed(1)}" y="${(t.y - t.h / 2).toFixed(1)}" width="${t.w.toFixed(1)}" height="${t.h}" rx="${t.h / 2}" fill="#fff"/>`,
          text(x + (t.w - badge) / 2, '#22303f', t.code),
        );
        if (badge)
          parts.push(
            `<circle cx="${(x + t.w - t.h / 2).toFixed(1)}" cy="${t.y.toFixed(1)}" r="${badge / 2}" fill="${levelColor(t.level)}"/>`,
            text(x + t.w - t.h / 2, '#fff', String(t.level)),
          );
      }
  });
  const caption = pieces.length
    ? `<text x="${m}" y="${(h - 16).toFixed(1)}" font-size="24" font-weight="700" font-family="Nunito, 'Segoe UI', sans-serif" fill="#22303f">Footprint: ${(b.width / 10).toFixed(0)} × ${(b.height / 10).toFixed(0)} cm (${(b.width / 25.4).toFixed(0)} × ${(b.height / 25.4).toFixed(0)} in)</text>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w.toFixed(0)} ${h.toFixed(0)}" width="${(w / 2).toFixed(0)}" height="${(h / 2).toFixed(0)}"><rect width="100%" height="100%" fill="#fff"/><g transform="translate(${(m - a.x).toFixed(1)} ${(m - a.y).toFixed(1)})">${parts.join('')}</g>${caption}</svg>`;
}
