/*
 * brain-worker: builds the brain off the main thread. Gets { meta, blob (brain_atlas.webp), budget, edgeTable, triTable },
 * answers { vol, pts, shell } (typed arrays, transferred) or { error }, then { masks } (the slice masks and the tap wave's
 * grid) or { masksError }. After that it sleeps and answers, in order: { tap } with { wave } (waveMap, or null if it failed),
 * { more: budget } with { more } (extra dots for the brain shown large, or null).
 * Built to brain-worker.js as a classic IIFE worker.
 */
import { unpackAtlas, prepare, prepareMore, sliceMasks, waveGrid, waveMap, WAVE_CELL } from './brain-core.js';

let volume = null, grid = null;   // kept for the taps and the extra dots
self.onmessage = async ({ data: { meta, blob, budget, edgeTable, triTable, tap, more } }) => {
  if (tap) {
    let wave = null;
    try { wave = waveMap(volume, grid, tap); } catch (err) { console.warn('brain-worker: no wave for this tap:', err); }
    self.postMessage({ wave }, wave ? [wave.vol.buffer, wave.flat && wave.flat.buffer].filter(Boolean) : []);
    return;
  }
  if (more) {
    let pts = null;
    try { pts = prepareMore(volume, more); } catch (err) { console.warn('brain-worker: no extra dots:', err); }
    self.postMessage({ more: pts }, pts ? [pts.xyz.buffer, pts.att.buffer] : []);
    return;
  }
  try {
    const bmp = await createImageBitmap(blob);
    const c = new OffscreenCanvas(bmp.width, bmp.height), ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    const vol = unpackAtlas(ctx.getImageData(0, 0, bmp.width, bmp.height).data, bmp.width, meta);
    const { pts, shell } = prepare(vol, budget, edgeTable, triTable), keep = vol.data.slice();
    self.postMessage({ vol, pts, shell },
      [vol.data.buffer, pts.xyz.buffer, pts.att.buffer, shell.P.buffer, shell.N.buffer]);
    try {   // after the brain is on screen: every frame's mask (the volume went to the page, so from a copy kept here)
      volume = { ...vol, data: keep }; grid = waveGrid(keep, vol.dims, WAVE_CELL);
      const masks = { ...sliceMasks(volume), grid };
      self.postMessage({ masks }, [masks.mask.buffer, masks.union.buffer]);
    } catch (err) { self.postMessage({ masksError: String(err && err.message || err) }); }
  } catch (err) {
    self.postMessage({ error: String(err && err.message || err) });
  }
};
