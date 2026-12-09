/*
 * brain-worker: builds the brain off the main thread. Gets { meta, blob (brain_atlas.webp), budget, edgeTable, triTable },
 * answers { vol, pts, shell } (typed arrays, transferred) or { error }. Built to brain-worker.js as a classic IIFE worker.
 */
import { unpackAtlas, prepare } from './brain-core.js';

self.onmessage = async ({ data: { meta, blob, budget, edgeTable, triTable } }) => {
  try {
    const bmp = await createImageBitmap(blob);
    const c = new OffscreenCanvas(bmp.width, bmp.height), ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    const vol = unpackAtlas(ctx.getImageData(0, 0, bmp.width, bmp.height).data, bmp.width, meta);
    const { pts, shell } = prepare(vol, budget, edgeTable, triTable);
    self.postMessage({ vol, pts, shell },
      [vol.data.buffer, pts.pos.buffer, pts.val.buffer, pts.tis.buffer, pts.nrm.buffer, shell.P.buffer, shell.N.buffer]);
  } catch (err) {
    self.postMessage({ error: String(err && err.message || err) });
  }
};
