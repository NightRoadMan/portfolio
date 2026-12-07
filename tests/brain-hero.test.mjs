import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../brain/brain-hero.src.js', import.meta.url), 'utf8');

function extractFunction(name) {
  const declaration = new RegExp(`^[ \\t]*function ${name}\\s*\\([^)]*\\)\\s*\\{`, 'm');
  const match = declaration.exec(source);
  assert.ok(match, `Missing function ${name} in brain/brain-hero.src.js`);

  let depth = 1;
  for (let i = match.index + match[0].length; i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}') {
      depth--;
      if (depth === 0) return source.slice(match.index, i + 1);
    }
  }
  throw new Error(`Missing closing brace for ${name} in brain/brain-hero.src.js`);
}

const smooth01Source = source.match(/^[ \t]*const smooth01 = [^\r\n]+;[ \t]*$/m)?.[0];
assert.ok(smooth01Source, 'Missing one-line declaration of smooth01 in brain/brain-hero.src.js');

const { blur3, smooth01, capFrame } = vm.runInNewContext(`
${extractFunction('blur3')}
${smooth01Source}
${extractFunction('capFrame')}
({ blur3, smooth01, capFrame });
`);

function assertBlur(input, stride, length, expected) {
  const src = Float32Array.from(input);
  const dst = new Float32Array(src.length).fill(NaN);
  blur3(src, dst, stride, length);
  for (const [i, value] of dst.entries()) {
    assert.ok(Math.abs(value - expected[i]) <= 1e-6, `Sample ${i}: expected ${expected[i]}, got ${value}`);
  }
}

test('blur3 applies [1 2 1]/4 to a 1D impulse', () => {
  assertBlur([0, 0, 4, 0, 0], 1, 5, [0, 1, 2, 1, 0]);
});

test('blur3 preserves a constant line', () => {
  const values = [3.25, 3.25, 3.25, 3.25, 3.25];
  assertBlur(values, 1, values.length, values);
});

test('blur3 follows columns and copies the first and last rows', () => {
  assertBlur([
    4, 8, 12,
    0, 4, 8,
    8, 12, 0,
    16, 0, 4,
  ], 3, 4, [
    4, 8, 12,
    3, 7, 7,
    8, 7, 3,
    16, 0, 4,
  ]);
});

test('blur3 processes consecutive blocks independently', () => {
  assertBlur([
    4, 8, 0, 0, 12, 16,
    40, 80, 8, 16, 0, 4,
  ], 2, 3, [
    4, 8, 4, 6, 12, 16,
    40, 80, 14, 29, 0, 4,
  ]);
});

test('smooth01 clamps values at and beyond both endpoints', () => {
  assert.equal(smooth01(2, 6, 1), 0);
  assert.equal(smooth01(2, 6, 2), 0);
  assert.equal(smooth01(2, 6, 6), 1);
  assert.equal(smooth01(2, 6, 7), 1);
});

test('smooth01 gives 0.5 at the midpoint and 0.15625 at one quarter', () => {
  assert.ok(Math.abs(smooth01(2, 6, 4) - 0.5) <= Number.EPSILON);
  assert.ok(Math.abs(smooth01(2, 6, 3) - 0.15625) <= Number.EPSILON);
});

test('smooth01 increases throughout the interval', () => {
  let previous = smooth01(2, 6, 2);
  for (let step = 1; step <= 32; step++) {
    const v = 2 + step / 8;
    const current = smooth01(2, 6, v);
    assert.ok(current > previous, `Expected smooth01 to increase at v=${v}`);
    previous = current;
  }
});

const width = 20;
const height = 20;

function makeSquare(value) {
  const pixels = new Uint8Array(width * height);
  for (let y = 4; y < 16; y++) {
    pixels.fill(value, y * width + 4, y * width + 16);
  }
  return pixels;
}

function assertCapFrame(src, expectedMask) {
  const original = src.slice();
  const out = new Uint8Array(src.length * 2).fill(127);
  capFrame(src, width, height, out);
  assert.deepEqual(out.filter((_, i) => i % 2 === 0), original, 'R channel');
  assert.deepEqual(out.filter((_, i) => i % 2 === 1), expectedMask, 'G channel');
}

test('capFrame produces an empty mask for an empty image', () => {
  const src = new Uint8Array(width * height);
  assertCapFrame(src, src.slice());
});

test('capFrame fills an enclosed hole and leaves the background clear', () => {
  const src = makeSquare(180);
  // A 6×6 hole survives dilation and exercises the outside flood fill.
  for (let y = 7; y < 13; y++) {
    src.fill(18, y * width + 7, y * width + 13);
  }
  assertCapFrame(src, makeSquare(255));
});

test('capFrame closes a two-pixel slit open to the edge of the square', () => {
  const src = makeSquare(180);
  for (let y = 4; y < 11; y++) {
    src.fill(0, y * width + 9, y * width + 11);
  }
  assertCapFrame(src, makeSquare(255));
});

test('capFrame excludes intensity 24 and includes an isolated pixel at 25', () => {
  const src = new Uint8Array(width * height);
  src[5 * width + 5] = 24;
  src[14 * width + 14] = 25;
  const expectedMask = new Uint8Array(src.length);
  expectedMask[14 * width + 14] = 255;
  assertCapFrame(src, expectedMask);
});
