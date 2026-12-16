// Turns the voxel grid into as few /fill boxes as possible.
// Each layer is merged into rectangles (runs along X, stacked along Z),
// then identical rectangles on consecutive layers are merged along Y.
// Only cells whose material passes `include(m)` are emitted.
// Yields { x1, y1, z1, x2, y2, z2, m } or null (one null per layer, for progress).
import { Y0, YTOP } from "./generator.js";

export const MAX_VOLUME = 32768; // Bedrock /fill limit

export function* boxes(G, x1, z1, x2, z2, include, topDown = false) {
  let active = new Map(); // "xs,xe,zs,ze,m" -> {x1,x2,z1,z2,m,y1}
  const yStart = topDown ? YTOP : Y0, yEnd = topDown ? Y0 - 1 : YTOP + 1, step = topDown ? -1 : 1;
  for (let y = yStart; y !== yEnd + step; y += step) {
    const rects = [];
    if (y !== yEnd) {
      let open = new Map(); // "xs,xe,m" -> {xs,xe,m,zs}
      for (let z = z1; z <= z2 + 1; z++) {
        const row = new Map();
        if (z <= z2) {
          let xs = x1, cur = -1;
          for (let x = x1; x <= x2 + 1; x++) {
            let m = x <= x2 ? G.get(x, y, z) : -1;
            if (m !== -1 && !include(m)) m = -1;
            if (m !== cur) {
              if (cur !== -1) row.set(`${xs},${x - 1},${cur}`, { xs, xe: x - 1, m: cur });
              xs = x; cur = m;
            }
          }
        }
        for (const [k, o] of open) {
          const cont = row.has(k) && (o.xe - o.xs + 1) * (z - o.zs + 1) <= MAX_VOLUME;
          if (!cont) { rects.push({ x1: o.xs, x2: o.xe, z1: o.zs, z2: z - 1, m: o.m }); open.delete(k); }
        }
        for (const [k, r] of row) if (!open.has(k)) open.set(k, { ...r, zs: z });
      }
    }
    // merge along Y
    const next = new Map();
    for (const r of rects) {
      const k = `${r.x1},${r.x2},${r.z1},${r.z2},${r.m}`;
      const a = active.get(k);
      const vol = (r.x2 - r.x1 + 1) * (r.z2 - r.z1 + 1);
      if (a && vol * (Math.abs(y - a.y1) + 1) <= MAX_VOLUME) { next.set(k, a); active.delete(k); }
      else next.set(k, { ...r, y1: y });
    }
    for (const a of active.values()) {
      const yb = y - step;
      yield { x1: a.x1, y1: Math.min(a.y1, yb), z1: a.z1, x2: a.x2, y2: Math.max(a.y1, yb), z2: a.z2, m: a.m };
    }
    active = next;
    yield null;
  }
}
