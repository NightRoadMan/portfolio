/*
 * brain-core: the pure, DOM-free part of brain-hero: atlas -> volume -> envelope -> dot cloud + glass shell.
 * Used by the Web Worker (brain-worker.src.js) and, as a fallback, on the main thread (brain-hero.src.js).
 * No three.js here: the marching-cubes tables come in as arguments, so the worker bundle stays small.
 */

/* atlas pixels (RGBA, tiles of axial slices) -> Uint8 volume; values under 7 are noise and become 0 */
export function unpackAtlas(px, width, meta) {
  const [X, Y, Z] = meta.dims, [cols] = meta.tiles;
  const data = new Uint8Array(X * Y * Z);
  for (let z = 0; z < Z; z++) {
    const tr = Math.floor(z / cols), tc = z % cols;
    for (let row = 0; row < Y; row++) {
      const src = ((tr * Y + row) * width + tc * X) * 4, dst = z * X * Y + (Y - 1 - row) * X;
      for (let x = 0; x < X; x++) { const v = px[src + x * 4]; data[dst + x] = v < 7 ? 0 : v; }
    }
  }
  return { data, dims: [X, Y, Z], mm: meta.voxelMm || 1.4, landmarks: meta.landmarks };
}

/* everything the hero needs from a volume, for a dot budget: points, shell arrays and the box size */
export function prepare(vol, budget, edgeTable, triTable) {
  const { data, dims, mm } = vol, longest = Math.max(...dims);
  const size = { x: dims[0] / longest, y: dims[1] / longest, z: dims[2] / longest };
  const env = envelope(data, dims, mm), pts = buildPoints(data, dims, size, budget, mm, env);
  const open = openness(data, dims, pts, mm);
  return { pts: packPoints(pts, open, size), shell: shellArrays(env, dims, size, edgeTable, triTable) };
}

/* more dots for the same brain, for when it is shown large (setDense): drawn on top of the first ones, so together they are
   simply a finer cloud. Another seed, or they would land on the same places. */
export function prepareMore({ data, dims, mm }, budget) {
  const longest = Math.max(...dims), size = { x: dims[0] / longest, y: dims[1] / longest, z: dims[2] / longest };
  const pts = buildPoints(data, dims, size, budget, mm, envelope(data, dims, mm), 7331);
  return packPoints(pts, openness(data, dims, pts, mm), size);
}

/* how open each dot lies, 1 on the crown of a fold .. 0 at the bottom of a sulcus: from the dot, look outwards along its
   normal and at four leaning directions, and count the tissue met 4, 7 and 11 mm away. This is what makes the folds readable:
   without it the crowns and the sulci are equally bright and only the brain's outline shows. */
export function openness(d, [X, Y, Z], { pos, nrm }, mm) {
  const n = pos.length / 3, L = Math.max(X, Y, Z), hx = X / 2, hy = Y / 2, hz = Z / 2, out = new Float32Array(n), XY = X * Y;
  const steps = [4 / mm, 7 / mm, 11 / mm], lean = 0.9, k = 1 / Math.hypot(1, lean);
  for (let i = 0, j = 0; i < n; i++, j += 3) {
    const px = pos[j] * L + hx, py = pos[j + 1] * L + hy, pz = pos[j + 2] * L + hz;
    const nx = nrm[j] / 127, ny = nrm[j + 1] / 127, nz = nrm[j + 2] / 127;
    // two directions across the normal: t = n × (the axis it leans on least), b = n × t
    let tx, ty, tz;
    if (Math.abs(nx) < 0.8) { tx = 0; ty = nz; tz = -ny; } else { tx = -nz; ty = 0; tz = nx; }
    const l = Math.hypot(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l;
    const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx;
    let hits = 0;
    for (let q = 0; q < 5; q++) {
      const a = q === 1 ? lean : q === 2 ? -lean : 0, b = q === 3 ? lean : q === 4 ? -lean : 0, m = q ? k : 1;
      const dx = (nx + a * tx + b * bx) * m, dy = (ny + a * ty + b * by) * m, dz = (nz + a * tz + b * bz) * m;
      for (let s = 0; s < 3; s++) {
        const x = Math.floor(px + dx * steps[s]), y = Math.floor(py + dy * steps[s]), z = Math.floor(pz + dz * steps[s]);
        if (x >= 0 && y >= 0 && z >= 0 && x < X && y < Y && z < Z && d[z * XY + y * X + x] > 60) hits++;
      }
    }
    out[i] = 1 - hits / 15;
  }
  return out;
}

/* how many dots of the share [from, from + count) can lie at or below height z (0..1 of the box): the dots are sorted only
   to a voxel layer (thick, in box units), so that much more is kept, and the shader hides the few that are above the cut */
export function dotsBelow(xyz, from, count, z, thick) {
  const lim = (z + thick) * 65535; let a = 0, b = count;
  while (a < b) { const m = (a + b) >> 1; if (xyz[(from + m) * 4 + 2] <= lim) a = m + 1; else b = m; }
  return a;
}

export const LODS = 4;   // the cloud is stored as this many equal random shares, each sorted from the bottom of the brain up

/* the dots as the GPU reads them, 12 bytes each instead of 23:
   xyz: Uint16 ×4, the place in the brain's box (0..1; the 4th is padding, GPUs like 4-byte steps);
   att: Uint8 ×4, the normal (octahedral, 2 bytes), openness, tissue (1 cortex .. 0 deep, sulci darker).
   Any share alone is the whole brain, only sparser, so a slow device draws fewer shares; and inside a share the dots go
   bottom to top, so everything above the cut is simply not drawn (dotsBelow finds where it ends). */
export function packPoints({ pos, tis, nrm }, open, size) {
  const n = tis.length, xyz = new Uint16Array(n * 4), att = new Uint8Array(n * 4), share = new Uint8Array(n), count = new Array(LODS).fill(0);
  let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < n; i++) count[share[i] = Math.floor(rnd() * LODS)]++;
  const start = count.map((_, k) => count.slice(0, k).reduce((a, b) => a + b, 0)), next = start.slice();
  const u16 = v => Math.min(65535, Math.max(0, Math.round(v * 65535))), u8 = v => Math.min(255, Math.max(0, Math.round(v * 255)));
  for (let i = 0; i < n; i++) {   // buildPoints goes up layer by layer, so every share comes out sorted by itself
    const o = next[share[i]]++ * 4, j = i * 3;
    xyz[o] = u16(pos[j] / size.x + 0.5); xyz[o + 1] = u16(pos[j + 1] / size.y + 0.5); xyz[o + 2] = u16(pos[j + 2] / size.z + 0.5);
    let x = nrm[j], y = nrm[j + 1]; const z = nrm[j + 2], l = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
    x /= l; y /= l;
    if (z < 0) { const a = (1 - Math.abs(y)) * (x < 0 ? -1 : 1), b = (1 - Math.abs(x)) * (y < 0 ? -1 : 1); x = a; y = b; }
    att[o] = u8(x * 0.5 + 0.5); att[o + 1] = u8(y * 0.5 + 0.5); att[o + 2] = u8(open[i]); att[o + 3] = u8(tis[i] * (0.35 + 0.65 * open[i]));
  }
  return { xyz, att, start, count };
}

// 3-tap [1 2 1]/4 blur along one axis (stride st, length len); the two end samples are copied
export function blur3(src, dst, st, len) {
  const span = st * len;
  for (let a = 0; a < src.length; a += span) {
    for (let b = 0; b < st; b++) { dst[a + b] = src[a + b]; dst[a + span - st + b] = src[a + span - st + b]; }
    for (let i = a + st, e = a + span - st; i < e; i++) dst[i] = 0.5 * src[i] + 0.25 * (src[i - st] + src[i + st]);
  }
}
export const smooth01 = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/* volume -> dots. Probability follows the intensity gradient where the dark side is fluid (the cortex surface, the walls
   of the sulci, the ventricles), strongest in the outer ~14 mm, so the folds of the cortex carry the picture.
   Per dot: aVal = edge strength, aNormal = outward normal (towards darker), aTissue = 1 cortex .. 0 deep.
   Gradients come from a 3-tap blurred copy. */
export function buildPoints(d, [X, Y, Z], size, budget, mm, env, seed = 1337) {
  const XY = X * Y, N = XY * Z, gs = 1.55 / mm;   // gradient per ~1.5 mm, so the thresholds hold for any voxel size
  let A = new Float32Array(N), B = new Float32Array(N);
  for (let i = 0; i < N; i++) A[i] = d[i] / 255;
  blur3(A, B, 1, X); blur3(B, A, X, Y); blur3(A, B, XY, Z);
  const W = A; W.fill(0);                         // reuse the buffer for the weights
  let wsum = 0;
  for (let z = 1; z < Z - 1; z++) for (let y = 1; y < Y - 1; y++) {
    let i = z * XY + y * X;
    for (let x = 1; x < X - 1; x++) {
      i++;
      const v = B[i]; if (v < 0.02) continue;
      const gx = B[i + 1] - B[i - 1], gy = B[i + X] - B[i - X], gz = B[i + XY] - B[i - XY];
      const gl = Math.sqrt(gx * gx + gy * gy + gz * gz), g = gl * 0.5 * gs;
      if (g < 0.05) continue;
      const e = Math.min((g - 0.05) / 0.28, 1);
      // 2 voxels towards the darker side: fluid there (CSF) marks a real fold, not white-matter noise
      const dx = Math.round(x - 2 * gx / gl), dy = Math.round(y - 2 * gy / gl), dz = Math.round(z - 2 * gz / gl);
      const dark = dx < 0 || dy < 0 || dz < 0 || dx >= X || dy >= Y || dz >= Z ? 0 : B[dz * XY + dy * X + dx];
      const w = e * e * (1 - smooth01(0.25, 0.5, dark)) * Math.min(1, Math.max(0.25, 1.4 - env.depthAt(x, y, z) / 14));
      if (w > 0) { W[i] = w; wsum += w; }
    }
  }
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const k = budget / wsum, cap = Math.ceil(budget * 1.05);
  const pos = new Float32Array(cap * 3), val = new Float32Array(cap), tis = new Float32Array(cap), nrm = new Int8Array(cap * 3);
  let n = 0;
  for (let z = 1; z < Z - 1; z++) for (let y = 1; y < Y - 1; y++) for (let x = 1; x < X - 1; x++) {
    const i = z * XY + y * X + x, w = W[i]; if (!w) continue;
    let m = w * k; if (m <= 0) continue;
    const gx = B[i + 1] - B[i - 1], gy = B[i + X] - B[i - X], gz = B[i + XY] - B[i - XY];
    const gl = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
    const e = Math.min(Math.max((gl * 0.5 * gs - 0.05) / 0.28, 0), 1);
    // tissue by depth below the outer surface: the cortex ribbon light, the floors of the sulci and the deep
    // structures darker (MRI intensity alone can't tell grey from white matter here: the scan is brighter at the bottom)
    const t = 1 - smooth01(3, 15, env.depthAt(x, y, z));
    for (; m > 0 && n < cap; m -= 1) if (rnd() < m) {
      pos[n * 3] = ((x + rnd()) / X - 0.5) * size.x; pos[n * 3 + 1] = ((y + rnd()) / Y - 0.5) * size.y; pos[n * 3 + 2] = ((z + rnd()) / Z - 0.5) * size.z;
      nrm[n * 3] = -127 * gx / gl; nrm[n * 3 + 1] = -127 * gy / gl; nrm[n * 3 + 2] = -127 * gz / gl;
      val[n] = e; tis[n] = t; n++;
    }
  }
  return { pos: pos.subarray(0, n * 3), val: val.subarray(0, n), tis: tis.subarray(0, n), nrm: nrm.subarray(0, n * 3) };
}

/* the brain's envelope on a 2 mm grid: filled occupancy (ventricles and other closed holes solid), the depth of each cell
   below the outer surface in mm (chamfer distance), and a smoothed copy of the occupancy for the glass shell */
export function envelope(d, [X, Y, Z], mm) {
  const f = Math.max(1, Math.round(2 / mm)), p = 2;                       // block size, padding cells
  const nx = Math.ceil(X / f) + 2 * p, ny = Math.ceil(Y / f) + 2 * p, nz = Math.ceil(Z / f) + 2 * p, nxy = nx * ny, n = nxy * nz;
  let F = new Float32Array(n);
  const cx = new Int32Array(X), inv = 1 / (f * f * f);
  for (let x = 0; x < X; x++) cx[x] = Math.floor(x / f);
  for (let z = 0; z < Z; z++) for (let y = 0; y < Y; y++) {
    const o = z * X * Y + y * X, c = ((Math.floor(z / f) + p) * ny + Math.floor(y / f) + p) * nx + p;
    for (let x = 0; x < X; x++) if (d[o + x] > 30) F[c + cx[x]] += inv;
  }
  // fill: everything the outside can't reach through empty cells becomes solid. The padding keeps the brain off the
  // grid's border, so the border cells are all outside and the walks below never step off the grid.
  const out = new Uint8Array(n), stack = new Int32Array(n), step = [1, -1, nx, -nx, nxy, -nxy];
  let sp = 0;
  for (let i = 0; i < n; i++) {
    const x = i % nx, y = Math.floor(i / nx) % ny, z = Math.floor(i / nxy);
    if (x === 0 || y === 0 || z === 0 || x === nx - 1 || y === ny - 1 || z === nz - 1) { out[i] = 1; stack[sp++] = i; }
  }
  while (sp) {
    const i = stack[--sp];
    for (let k = 0; k < 6; k++) { const j = i + step[k]; if (j >= 0 && j < n && !out[j] && F[j] < 0.5) { out[j] = 1; stack[sp++] = j; } }
  }
  for (let i = 0; i < n; i++) if (!out[i]) F[i] = Math.max(F[i], 1);
  // depth below the surface: 3D chamfer (1, √2, √3), forward + backward pass
  const D = new Float32Array(n);
  for (let i = 0; i < n; i++) D[i] = out[i] ? 0 : 1e6;
  const no = [], nw = [];
  for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const o = dz * nxy + dy * nx + dx; if (o < 0) { no.push(o); nw.push(Math.hypot(dx, dy, dz)); }
  }
  for (let i = 0; i < n; i++) if (D[i]) { let m = D[i]; for (let k = 0; k < 13; k++) { const v = D[i + no[k]] + nw[k]; if (v < m) m = v; } D[i] = m; }
  for (let i = n - 1; i >= 0; i--) if (D[i]) { let m = D[i]; for (let k = 0; k < 13; k++) { const v = D[i - no[k]] + nw[k]; if (v < m) m = v; } D[i] = m; }
  for (let i = 0; i < n; i++) D[i] *= f * mm;
  let G = new Float32Array(n);
  for (let pass = 0; pass < 4; pass++) for (const [st, len] of [[1, nx], [nx, ny], [nxy, nz]]) { blur3(F, G, st, len); [F, G] = [G, F]; }
  return { F, D, f, p, nx, ny, nz, depthAt: (x, y, z) => D[((Math.floor(z / f) + p) * ny + Math.floor(y / f) + p) * nx + Math.floor(x / f) + p] };
}

/* glass shell: marching cubes over the smoothed envelope; positions in frame units */
export function shellArrays(env, [X, Y, Z], size, edgeTable, triTable) {
  const { F, f, p, nx, ny, nz } = env;
  const iso = 0.36, P = [], Nn = [];
  const corner = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
  const edge = [[0, 1], [1, 2], [3, 2], [0, 3], [4, 5], [5, 6], [7, 6], [4, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const nxy = nx * ny, co = corner.map(([a, b, c]) => c * nxy + b * nx + a);
  const toW = (g, ext, len) => (((g - p) * f + f / 2) / len - 0.5) * ext;  // grid coordinate -> frame units
  const gr = (i, k) => k === 0 ? F[i + 1] - F[i - 1] : k === 1 ? F[i + nx] - F[i - nx] : F[i + nxy] - F[i - nxy];
  const ev = new Array(12), v = new Float32Array(8);
  for (let z = 1; z < nz - 2; z++) for (let y = 1; y < ny - 2; y++) for (let x = 1; x < nx - 2; x++) {
    const i0 = z * nxy + y * nx + x;
    let idx = 0;
    for (let c = 0; c < 8; c++) { v[c] = F[i0 + co[c]]; if (v[c] < iso) idx |= 1 << c; }
    const bits = edgeTable[idx]; if (!bits) continue;
    for (let e = 0; e < 12; e++) if (bits & (1 << e)) {
      const [a, b] = edge[e], ca = corner[a], cb = corner[b], t = (iso - v[a]) / (v[b] - v[a] || 1e-6), ia = i0 + co[a], ib = i0 + co[b];
      ev[e] = [x + ca[0] + t * (cb[0] - ca[0]), y + ca[1] + t * (cb[1] - ca[1]), z + ca[2] + t * (cb[2] - ca[2]),
               -(gr(ia, 0) + t * (gr(ib, 0) - gr(ia, 0))), -(gr(ia, 1) + t * (gr(ib, 1) - gr(ia, 1))), -(gr(ia, 2) + t * (gr(ib, 2) - gr(ia, 2)))];
    }
    for (let i = idx * 16; triTable[i] !== -1; i++) {
      const q = ev[triTable[i]];
      P.push(toW(q[0], size.x, X), toW(q[1], size.y, Y), toW(q[2], size.z, Z));
      const l = Math.hypot(q[3], q[4], q[5]) || 1; Nn.push(q[3] / l, q[4] / l, q[5] / l);
    }
  }
  return { P: new Float32Array(P), N: new Float32Array(Nn) };
}

/* one axial frame's brain mask: 1 inside, sulci closed and holes filled (dilate 2, flood the outside, erode 2) */
export function capFrame(src, X, Y, out) {
  const n = X * Y, m = new Uint8Array(n), dil = new Uint8Array(n), outside = new Uint8Array(n);
  for (let i = 0; i < n; i++) m[i] = src[i] > 24 ? 1 : 0;
  const R = 2;
  for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++) {
    let on = 0;
    for (let dy = -R; dy <= R && !on; dy++) for (let dx = -R; dx <= R; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < X && yy < Y && m[yy * X + xx]) { on = 1; break; }
    }
    dil[y * X + x] = on;
  }
  const st = [];
  for (let x = 0; x < X; x++) { st.push(x, (Y - 1) * X + x); }
  for (let y = 0; y < Y; y++) { st.push(y * X, y * X + X - 1); }
  while (st.length) {
    const i = st.pop(); if (outside[i] || dil[i]) continue; outside[i] = 1;
    const x = i % X, y = (i / X) | 0;
    if (x > 0) st.push(i - 1); if (x < X - 1) st.push(i + 1); if (y > 0) st.push(i - X); if (y < Y - 1) st.push(i + X);
  }
  for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++) {   // erode the filled mask back by R
    let inside = 1;
    for (let dy = -R; dy <= R && inside; dy++) for (let dx = -R; dx <= R; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= X || yy >= Y || outside[yy * X + xx]) { inside = 0; break; }
    }
    out[(y * X + x) * 2] = src[y * X + x]; out[(y * X + x) * 2 + 1] = inside || m[y * X + x] ? 255 : 0;
  }
}

/* the masks of every axial frame (Z*X*Y, 0/1) and their union (X*Y): the cap draws a frame's dots only inside its mask,
   and the slice dots are laid out once over the union. ~0.3 s on a laptop, so it runs in the worker with the rest. */
export function sliceMasks({ data, dims: [X, Y, Z] }) {
  const n = X * Y, mask = new Uint8Array(n * Z), union = new Uint8Array(n), tmp = new Uint8Array(n * 2);
  for (let z = 0; z < Z; z++) {
    capFrame(data.subarray(z * n, (z + 1) * n), X, Y, tmp);
    for (let i = 0; i < n; i++) { const v = tmp[i * 2 + 1] ? 1 : 0; mask[z * n + i] = v; union[i] |= v; }
  }
  return { mask, union };
}

/* ------------------------------------------------------------------ tap wave
   A tap sends a wave through the brain itself, not a circle over the picture. Each cell gets the time the wave reaches it
   (the eikonal equation, solved with fast sweeping): tissue lets it run, fluid (sulci, fissure, ventricles) holds it back,
   so the front bends round the folds. Times are in mm of free run through tissue. */

export const WAVE_CELL = 5;   // the cloud's grid: voxels per cell

/* slow: cost per cell (0 = leave the cell out), h: cell size, seeds: [[cell, time], ...]; Z = 1 solves a flat frame */
export function waveTimes(slow, [X, Y, Z], h, seeds) {
  const XY = X * Y, FAR = 1e6, T = new Float32Array(slow.length).fill(FAR);
  for (const [i, t] of seeds) T[i] = Math.min(T[i], t);
  const few = slow.length / 400;   // stop when a round hardly changes anything: the eye can't tell the last half millimetre
  for (let round = 0; round < 4; round++) {
    let moved = 0;
    for (let dir = 0; dir < (Z > 1 ? 8 : 4); dir++) {
      const rx = dir & 1, ry = dir & 2, rz = dir & 4;
      for (let kz = 0; kz < Z; kz++) for (let ky = 0; ky < Y; ky++) {
        const z = rz ? Z - 1 - kz : kz, y = ry ? Y - 1 - ky : ky, row = z * XY + y * X;
        for (let kx = 0; kx < X; kx++) {
          const x = rx ? X - 1 - kx : kx, i = row + x, s = slow[i]; if (!s) continue;
          let a = Math.min(x ? T[i - 1] : FAR, x < X - 1 ? T[i + 1] : FAR), b = Math.min(y ? T[i - X] : FAR, y < Y - 1 ? T[i + X] : FAR);
          let c = Z > 1 ? Math.min(z ? T[i - XY] : FAR, z < Z - 1 ? T[i + XY] : FAR) : FAR, q;
          if (a > b) { q = a; a = b; b = q; } if (b > c) { q = b; b = c; c = q; } if (a > b) { q = a; a = b; b = q; }
          const f = s * h; let t = a + f;
          if (t > b) { t = (a + b + Math.sqrt(Math.max(0, 2 * f * f - (a - b) * (a - b)))) / 2;
            if (t > c) { const m = a + b + c; t = (m + Math.sqrt(Math.max(0, m * m - 3 * (a * a + b * b + c * c - f * f)))) / 3; } }
          if (t < T[i]) { if (t < T[i] - 0.5) moved++; T[i] = t; }
        }
      }
    }
    if (moved < few) break;
  }
  return T;
}

// how much a voxel holds the wave back: 1 in tissue, up to 5 in fluid
export const waveSlow = v => 1 + 4 * (1 - smooth01(0.12, 0.42, v / 255));

/* the volume on a coarse grid of f-voxel blocks, for the wave through the cloud: mean intensity per block, and the blocks
   worth solving (tissue plus one block around it, so reading between blocks is safe at the surface) */
export function waveGrid(d, [X, Y, Z], f) {
  const nx = Math.ceil(X / f), ny = Math.ceil(Y / f), nz = Math.ceil(Z / f), nxy = nx * ny, n = nxy * nz;
  const mean = new Float32Array(n), inv = 1 / (f * f * f), near = new Uint8Array(n);
  for (let z = 0, i = 0; z < Z; z++) for (let y = 0; y < Y; y++) {
    let c = Math.floor(z / f) * nxy + Math.floor(y / f) * nx;
    for (let x = 0; x < X; x += f, c++) { let sum = 0; for (const e = i + Math.min(f, X - x); i < e; i++) sum += d[i]; mean[c] += sum * inv; }
  }
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    if (mean[z * nxy + y * nx + x] <= 20) continue;
    for (let c = Math.max(0, z - 1); c <= Math.min(nz - 1, z + 1); c++) for (let b = Math.max(0, y - 1); b <= Math.min(ny - 1, y + 1); b++)
      for (let a = Math.max(0, x - 1); a <= Math.min(nx - 1, x + 1); a++) near[c * nxy + b * nx + a] = 1;
  }
  return { mean, near, f, dims: [nx, ny, nz] };
}

/* one tap -> when the wave gets everywhere, as bytes (255 = max): vol for the cloud's grid, flat for the cut (null when the
   brain is whole). at: the tapped voxel, cut: it lies on the cut, frame: the frame shown on the cut (-1 = none),
   top: the cut's height in voxels, nothing runs above it. */
export function waveMap({ data, dims: [X, Y, Z] }, { mean, near, f, dims: g }, { at, cut, frame, top }) {
  const [nx, ny] = g, nxy = nx * ny, n = X * Y, layer = Math.floor(top / f), slow = new Float32Array(mean.length);
  for (let i = 0; i < slow.length; i++) if (near[i] && i < (layer + 2) * nxy) slow[i] = i >= (layer + 1) * nxy ? 5 : waveSlow(mean[i]);
  // seeds: the cells round the spot, each with its own distance, so the front starts from the exact point
  const seedsAt = (p, dim, h) => {
    const out = [], c = p.map((v, k) => Math.min(dim[k] - 1, Math.max(0, Math.floor(v / h)))), flat = dim[2] === 1;
    for (let z = Math.max(0, c[2] - 1); z <= Math.min(dim[2] - 1, c[2] + 1); z++) for (let y = Math.max(0, c[1] - 1); y <= Math.min(dim[1] - 1, c[1] + 1); y++)
      for (let x = Math.max(0, c[0] - 1); x <= Math.min(dim[0] - 1, c[0] + 1); x++)
        out.push([(z * dim[1] + y) * dim[0] + x, Math.hypot((x + 0.5) * h - p[0], (y + 0.5) * h - p[1], flat ? 0 : (z + 0.5) * h - p[2])]);
    return out;
  };
  const mk = new Uint8Array(n), cost = new Float32Array(n), edge = [];
  if (frame >= 0) {
    const src = data.subarray(frame * n, (frame + 1) * n), rg = new Uint8Array(n * 2);
    capFrame(src, X, Y, rg);
    for (let i = 0; i < n; i++) { mk[i] = rg[i * 2 + 1] ? 1 : 0; cost[i] = mk[i] ? waveSlow(src[i]) : 5; }
    for (let y = 1; y < Y - 1; y++) for (let x = 1; x < X - 1; x++) { const i = y * X + x; if (mk[i] && !(mk[i - 1] && mk[i + 1] && mk[i - X] && mk[i + X])) edge.push(i); }
  }
  const zc = Math.min(g[2] - 1, Math.floor(Math.max(0, frame) / f)) * nxy;
  const under = i => zc + Math.floor(Math.floor(i / X) / f) * nx + Math.floor((i % X) / f);   // frame pixel -> the cloud's cell there
  let vol, flat = null;
  if (cut && edge.length) {
    // tapped on the cut: the front starts at the finger and grows into the outline of this very slice, so it lands on the
    // whole edge at once: time = T / (T + D), T from the finger, D to the edge. Then it runs down the sides of the brain.
    flat = waveTimes(cost, [X, Y, 1], 1, seedsAt([at[0], at[1], 0], [X, Y, 1], 1));
    const D = waveTimes(new Float32Array(n).fill(1), [X, Y, 1], 1, edge.map(i => [i, 0]));
    let far = 1; for (const i of edge) far = Math.max(far, flat[i]);
    const own = smooth01(3, 18, D[Math.floor(at[1]) * X + Math.floor(at[0])]);   // right at the edge there is no room to grow: plain times
    for (let i = 0; i < n; i++) flat[i] += own * (far * flat[i] / (flat[i] + (mk[i] ? D[i] : 0) + 1e-3) - flat[i]);
    vol = waveTimes(slow, g, f, edge.map(i => [under(i), flat[i]]));
  } else {
    vol = waveTimes(slow, g, f, seedsAt(at, g, f));
    if (edge.length) flat = waveTimes(cost, [X, Y, 1], 1, edge.map(i => [i, vol[under(i)]]));   // tapped on the side: it comes onto the cut over the edge
  }
  let max = 1;
  for (let i = 0; i < vol.length; i++) if (mean[i] > 45 && i < (layer + 1) * nxy && vol[i] < 1e5) max = Math.max(max, vol[i]);
  if (flat) for (let i = 0; i < n; i++) if (mk[i] && flat[i] < 1e5) max = Math.max(max, flat[i]);
  const bytes = T => { const out = new Uint8Array(T.length), k = 255 / max; for (let i = 0; i < T.length; i++) out[i] = Math.min(255, T[i] * k); return out; };
  return { vol: bytes(vol), flat: flat && bytes(flat), max };
}
