import type { Point } from "../../../shared/chemical-library/types.ts";
import type { FigureRect } from "../../../shared/chemical-library/geometry.ts";
/** Boundary contact, without treating a closed path's interior as ink. */
export function polylinesTouch(a: Point[], b: Point[], gap: number) {
  return a
    .slice(1)
    .some((q, i) =>
      b
        .slice(1)
        .some(
          (s, j) =>
            crosses(a[i], q, b[j], s) ||
            Math.min(
              segmentDistance(a[i], b[j], s),
              segmentDistance(q, b[j], s),
              segmentDistance(b[j], a[i], q),
              segmentDistance(s, a[i], q),
            ) <= gap,
        ),
    );
}
export function insidePolygon(p: Point, polygon: Point[]) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i],
      b = polygon[j];
    if (
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
    )
      inside = !inside;
  }
  return inside;
}
export function polygonHitsSegment(
  polygon: Point[],
  a: Point,
  b: Point,
  pad = 0,
) {
  return (
    insidePolygon(a, polygon) ||
    insidePolygon(b, polygon) ||
    polygon.some((p, i) => {
      const q = polygon[(i + 1) % polygon.length];
      return (
        crosses(a, b, p, q) ||
        Math.min(
          segmentDistance(a, p, q),
          segmentDistance(b, p, q),
          segmentDistance(p, a, b),
          segmentDistance(q, a, b),
        ) <= pad
      );
    })
  );
}
export function polygonsOverlap(a: Point[], b: Point[], pad = 0) {
  return (
    insidePolygon(a[0], b) ||
    b.some((p, i) => polygonHitsSegment(a, p, b[(i + 1) % b.length], pad))
  );
}

/** Fishhooks can meet at their tips while their heads remain distinct. */
export function arrowheadsOverlap(
  a: Point[],
  b: Point[],
  sharedBond: boolean,
  pad = 0,
) {
  if (
    sharedBond &&
    a.length === 3 &&
    b.length === 3 &&
    Math.hypot(a[0].x - b[0].x, a[0].y - b[0].y) < 0.001
  ) {
    const withoutTip = ([tip, barb, back]: Point[]) => {
      const near = (point: Point) => ({
        x: tip.x + (point.x - tip.x) * 0.02,
        y: tip.y + (point.y - tip.y) * 0.02,
      });
      return [near(barb), barb, back, near(back)];
    };
    return polygonsOverlap(withoutTip(a), withoutTip(b));
  }
  return polygonsOverlap(a, b, pad);
}

export function boxOverlapsPolygon(box: FigureRect, polygon: Point[]) {
  return polygonsOverlap(
    [
      { x: box.left, y: box.top },
      { x: box.right, y: box.top },
      { x: box.right, y: box.bottom },
      { x: box.left, y: box.bottom },
    ],
    polygon,
  );
}

export function angleBetween(a: Point, b: Point) {
  return (
    (Math.acos(
      Math.max(
        -1,
        Math.min(
          1,
          (a.x * b.x + a.y * b.y) /
            (Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y)),
        ),
      ),
    ) *
      180) /
    Math.PI
  );
}
export function segmentDistance(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    t = Math.max(
      0,
      Math.min(
        1,
        ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1),
      ),
    );
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
export function crosses(a: Point, b: Point, c: Point, d: Point) {
  const s = (p: Point, q: Point, r: Point) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return s(a, b, c) * s(a, b, d) < 0 && s(c, d, a) * s(c, d, b) < 0;
}
