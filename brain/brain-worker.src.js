/*
 * brain-worker: builds the brain off the main thread. Gets { meta, blob (brain_atlas.webp), budget, edgeTable, triTable },
 * answers { vol, pts, shell } (typed arrays, transferred) or { error }, then { masks } (the slice masks) or { masksError }.
 * Built to brain-worker.js as a classic IIFE worker.
 */
import { unpackAtlas, prepare, sliceMasks } from './brain-core.js';

self.onmessage = async ({ data: { meta, blob, budget, edgeTable, triTable } }) => {
  try {
    const bmp = await createImageBitmap(blob);
    const c = new OffscreenCanvas(bmp.width, bmp.height), ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    const vol = unpackAtlas(ctx.getImageData(0, 0, bmp.width, bmp.height).data, bmp.width, meta);
    const { pts, shell } = prepare(vol, budget, edgeTable, triTable), keep = vol.data.slice();
    self.postMessage({ vol, pts, shell },
      [vol.data.buffer, pts.pos.buffer, pts.val.buffer, pts.tis.buffer, pts.nrm.buffer, shell.P.buffer, shell.N.buffer]);
    try {   // after the brain is on screen: every frame's mask (the volume went to the page, so from a copy kept here)
      const masks = sliceMasks({ data: keep, dims: vol.dims });
      self.postMessage({ masks }, [masks.mask.buffer, masks.union.buffer]);
    } catch (err) { self.postMessage({ masksError: String(err && err.message || err) }); }
  } catch (err) {
    self.postMessage({ error: String(err && err.message || err) });
  }
};
