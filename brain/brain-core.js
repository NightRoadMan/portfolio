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
  const env = envelope(data, dims, mm);
  return { pts: buildPoints(data, dims, size, budget, mm, env), shell: shellArrays(env, dims, size, edgeTable, triTable) };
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
export function buildPoints(d, [X, Y, Z], size, budget, mm, env) {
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
  let seed = 1337; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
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
