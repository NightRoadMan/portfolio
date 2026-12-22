/*
 * brain-hero — a real MRI volume as a mint hologram point cloud with procedural vasculature
 * and a vertical axial-slice scale. Self-contained: injects its own markup and CSS.
 *
 *   import { mountBrainHero } from './dist/brain-hero.js';
 *   const hero = mountBrainHero(document.querySelector('#brain'), { dataUrl: '/data/' });
 *   hero.setSlice(20); hero.reset(); hero.setPaused(true); hero.getView(); hero.setView(v); hero.resetZoom(); hero.setGhost(n|null); hero.destroy();
 *
 * CSS vars on the container: --brain-fit, --brain-offset-x/-y, --brain-glow, --brain-dot (dot size ×), --brain-dpr (pixel-ratio cap),
 *   --brain-zoom (max pinch zoom, >1 enables pinch + double tap), --brain-follow (0..1 turn to look at the mouse), --brain-drag, --brain-spin
 *
 * Options
 *   dataUrl       folder with brain_atlas.webp|png, brain_meta.json, poster.png   (default 'data/')
 *   points        number of dots                                                  (default 400000)
 *   intro         false skips the opening animation (dots flying in, vessels growing)  (default true)
 *   features      turn single touches off, e.g. { breathe: false }: beat (heartbeat), flow (pulses up the arteries), sharp / grey
 *                 (slice frame), perf (DPR 1.25, 30 fps when calm, fewer dots while dragging, pause off screen), grab (zoom while
 *                 held), breathe (idle camera drift), dock / ghost / step (the built-in scale), spin
 *   scrollDriver  element whose scroll progress drives the slice (optional);
 *                 the container emits 'brainhero:scroll' with { progress } as it moves
 *
 * Layout: the container is filled by the canvas; the scale sits at its left edge. The brain is centred,
 * shift it with CSS custom properties on the container: --brain-offset-x / --brain-offset-y (world units,
 * roughly -1..1), e.g. inside a media query.
 */
import * as THREE from 'three';
import { edgeTable, triTable } from 'three/examples/jsm/objects/MarchingCubes.js';
import { unpackAtlas, prepare, capFrame, sliceMasks, waveGrid, waveMap, WAVE_CELL } from './brain-core.js';

/* ------------------------------------------------------------------ look */
const C = {   // mint theme, base #3DF5B8
  gm: '#a6f7d6', wm: '#1c9f78', dust: '#a8f7dc',   // grey matter (cortex) light, white matter deeper
  vessel: 0xdafff2, vesselEmis: 0x3df5b8, vein: 0x8fe0d6, veinEmis: 0x1fb39a, shell: '#bff8e4',
  cap: '#c4f2e0', capDark: [0.004, 0.02, 0.016], hemi: [0xe6fff6, 0x062a1e], fill: 0x3df5b8, clear: 0x050807,
  dotsOpacity: 0.3, sliceOpacity: 0.9, dotSize: 3.2, exposure: 2.6, artOpacity: 0.16, veinOpacity: 0.12, capOpacity: 0.75, shellOpacity: 1,
  key: [-0.45, 0.62, 0.64], fillDir: [0.7, -0.35, 0.3],   // view-space light directions for the dots and the glass
};

const CSS = /* css */`
.bh{position:relative;width:100%;height:100%;overflow:hidden;--bh-fg:#f2f2f0;--bh-fg-2:rgba(242,242,240,.62);--bh-fg-3:rgba(242,242,240,.34);--bh-line:rgba(255,255,255,.10);--bh-pill:rgba(20,20,24,.72);--bh-mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;--bh-gutter:clamp(16px,3vw,40px)}
.bh-stage{position:absolute;inset:0;touch-action:none;cursor:grab;outline:none}
.bh-stage.dragging{cursor:grabbing}
.bh-stage canvas{display:block;width:100%;height:100%;opacity:0;transition:opacity 1.4s cubic-bezier(.3,0,.2,1)}
.bh-stage.bh-in canvas{opacity:1}
.bh-stage img{width:100%;height:100%;object-fit:contain;opacity:.9}
.bh-scale{position:absolute;z-index:2;left:var(--bh-gutter);top:50%;transform:translateY(-50%);display:flex;flex-direction:column;align-items:flex-start;gap:12px;user-select:none;-webkit-user-select:none}
.bh-label{font-family:var(--bh-mono);font-size:10.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--bh-fg-3)}
.bh-ticks{position:relative;height:min(300px,44vh);width:64px;touch-action:none;cursor:ns-resize;outline:none}
.bh-tick{position:absolute;left:0;height:1px;width:12px;background:var(--bh-fg-3);transition:width .35s cubic-bezier(.2,.7,.2,1),background .35s,opacity .35s}
.bh-ticks.bh-dock .bh-tick{transition:width .12s cubic-bezier(.2,.7,.2,1),background .35s,opacity .35s}
.bh-tick.major{width:18px}.bh-tick.near{width:26px;background:var(--bh-fg-2)}.bh-tick.above{opacity:.35}
.bh-handle{position:absolute;left:0;width:40px;height:2px;background:var(--bh-fg);border-radius:2px;transform:translateY(-50%);box-shadow:0 0 12px rgba(255,255,255,.25);pointer-events:none}
.bh-readout{position:absolute;left:50px;transform:translateY(-50%);font-family:var(--bh-mono);font-size:11.5px;letter-spacing:.02em;color:var(--bh-fg);padding:5px 8px;border-radius:8px;background:var(--bh-pill);border:1px solid var(--bh-line);backdrop-filter:blur(10px);white-space:nowrap;pointer-events:none}
.bh-readout small{color:var(--bh-fg-3)}
.bh-reset{appearance:none;border:1px solid var(--bh-line);background:var(--bh-pill);color:var(--bh-fg-2);font:500 11.5px var(--bh-mono);letter-spacing:.06em;text-transform:uppercase;padding:8px 12px;border-radius:999px;backdrop-filter:blur(10px);cursor:pointer;display:inline-flex;gap:8px;align-items:center;transition:color .2s,border-color .2s}
.bh-reset:hover{color:var(--bh-fg);border-color:rgba(255,255,255,.22)}
.bh-reset svg{width:12px;height:12px}
.bh-loader{position:absolute;inset:0;z-index:3;display:grid;place-items:center;background:#050807;transition:opacity .6s ease;pointer-events:none;font-family:var(--bh-mono);font-size:12px;color:var(--bh-fg-3);letter-spacing:.08em;text-align:center;padding:24px}
.bh-loader.hide{opacity:0}
@media (max-width:720px){.bh{--bh-gutter:16px}.bh-scale{top:13%;transform:none;gap:8px}.bh-label{display:none}.bh-ticks{height:27vh;width:48px}.bh-tick{width:9px}.bh-tick.major{width:14px}.bh-tick.near{width:18px}.bh-tick:nth-child(odd of .bh-tick){display:none}.bh-handle{width:28px}.bh-readout{left:36px;font-size:10.5px;padding:4px 7px}.bh-reset{font-size:10.5px;padding:6px 10px}}
@media (max-width:720px) and (max-height:640px){.bh-ticks{height:22vh}}
`;

const HTML = /* html */`
<div class="bh-stage" data-stage aria-label="3D-модель мозга по МРТ. Потяните, чтобы повернуть." role="img" tabindex="0"></div>
<aside class="bh-scale" aria-label="Глубина аксиального среза">
  <span class="bh-label">Срез</span>
  <div class="bh-ticks" data-ticks role="slider" aria-valuemin="1" aria-valuenow="1" tabindex="0">
    <div class="bh-handle" data-handle></div>
    <div class="bh-readout" data-readout>—</div>
  </div>
  <button class="bh-reset" data-reset type="button">
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8a5 5 0 1 0 1.5-3.6"/><path d="M3 3v3h3"/></svg>Сброс
  </button>
</aside>
<div class="bh-loader" data-loader>Загружаем МРТ</div>`;

/* ------------------------------------------------------------------ shaders */
// Tap wave, shared by the cloud and the slice dots: t = when the front gets here (see waveMap). x = the bright front,
// y = the dimmer wake right behind it, which makes the front read as a line on an already bright slice. Both fade as it runs out.
const waveGlsl = /* glsl */`
  uniform float uFront, uWaveMax, uWaveOn;
  vec2 waveAt(float t) {
    float d = uFront - t, k = 1.0 - 0.4 * clamp(t / uWaveMax, 0.0, 1.0);
    return vec2(exp(-d * d / (d < 0.0 ? 10.0 : 45.0)), smoothstep(3.0, 14.0, d) * exp(-max(d, 0.0) / 28.0)) * k;
  }`;
// Dots: small soft sprites, coloured by tissue (grey/white matter) and lit by a key light + rim on the surface normal taken
// from the volume gradient (uLit 0 = the background dust, unlit). They add up in a float buffer, and a tone-map pass turns
// that sum into colour with a soft shoulder: dense folds read brighter without burning out to white.
const ptVert = waveGlsl + /* glsl */`
  uniform sampler3D uWaveVol; uniform vec3 uBox, uSpan;
  attribute float aVal, aTissue;
  attribute vec3 aNormal;
  uniform float uSize, uClipZ, uPixelRatio, uTime, uSpin, uSpinEnergy, uSliceEnergy, uSliceVel, uSizeZ;
  uniform float uAssemble, uFocusDepth, uPointerStrength, uAspect, uLit, uOpacity, uBeat, uKeep;
  uniform vec2 uPointer;
  uniform vec3 uColor, uColorDeep, uKey, uFill;
  varying vec3 vColor;
  varying float vAlpha;
  float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  void main() {
    vec3 p = position;
    float h = hash(position);
    float clipped = step(uClipZ, p.z);
    // intro: fly in from a random direction
    vec3 scatter = normalize(vec3(hash(position.yzx), hash(position.zxy), h) - 0.5 + 1e-4);
    p += scatter * (0.18 + 0.45 * h) * uAssemble * uAssemble;
    // rotation: tangential smear + shimmer
    p += normalize(vec3(-p.y, p.x, 0.0) + 1e-4) * (0.25 + 0.75 * h) * uSpin * 0.06;
    vec3 n = vec3(sin(p.x * 27.3 + p.z * 15.9 + uTime * 2.1 + h), sin(p.y * 24.9 + p.x * 14.1 - uTime * 1.7 + h), sin(p.z * 23.7 + p.y * 18.3 + uTime * 2.6 + h));
    p += n * (0.004 + 0.008 * h) * uSpinEnergy;
    // slice: band near the cut lights up, points just below it scatter with the motion
    float dz = (uClipZ - p.z) / (0.035 * uSizeZ);
    float band = exp(-dz * dz) * (1.0 - clipped) * step(uClipZ, 9.0);
    float kick = band * uSliceEnergy;
    p.xy += n.xy * 0.02 * kick;
    p.z  -= (0.012 + 0.02 * h) * kick * sign(uSliceVel + 1e-4);
    // tap wave: crowns of the folds first, the floors of the sulci a little later; the surface swells along its own normal
    float wv = 0.0, wake = 0.0;
    if (uWaveOn * uLit > 0.5) {
      vec2 w = waveAt(texture(uWaveVol, (position + 0.5 * uSpan) / uBox).r * uWaveMax + 14.0 * (1.0 - aTissue));
      wv = w.x; wake = w.y;
      p += aNormal * wv * (0.01 + 0.016 * h);
    }

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    // pointer ripple in screen space
    vec2 dp = (gl_Position.xy / gl_Position.w - uPointer) * vec2(uAspect, 1.0);
    float rip = smoothstep(0.24, 0.0, length(dp)) * uPointerStrength;
    gl_Position.xy += normalize(dp + 1e-5) * rip * 0.03 * gl_Position.w * (0.4 + h);
    // depth: the far half darkens and shrinks
    float depth = -mv.z - uFocusDepth;
    float far = clamp(depth / 0.55, 0.0, 1.0), near = clamp(-depth / 0.55, 0.0, 1.0);
    float fog = 1.0 - 0.72 * far + 0.08 * near;
    // relief: Lambert key + soft fill + rim, on the normal from the volume gradient (aVal = how sure that normal is)
    vec3 nv = normalize(normalMatrix * aNormal + 1e-5), vd = normalize(-mv.xyz);
    float facing = dot(nv, vd);
    float shade = 0.2 + 0.95 * max(dot(nv, uKey), 0.0) + 0.18 * max(dot(nv, uFill), 0.0) + 0.25 * pow(1.0 - abs(facing), 2.5);
    shade *= mix(0.5, 1.0, smoothstep(-0.4, 0.2, facing));   // the inner side of a fold, seen through a gap, stays dim
    float lit = mix(1.0, mix(0.72, shade, aVal), uLit);

    float flicker = 0.75 + 0.25 * sin(uTime * (6.0 + 8.0 * h) + h * 6.283);
    float excite = 1.0 + uSpinEnergy * (0.12 + 0.25 * flicker) + kick * 0.9 + band * 0.35 + rip * 0.4 + wv * 3.2 - wake * 0.35;
    excite *= 1.0 + 0.22 * uBeat * uLit * (0.6 + 0.4 * aTissue);   // heartbeat, the cortex a touch more
    vColor = mix(uColorDeep, uColor, aTissue) * lit * fog * excite;
    // uKeep < 1 drops a random share of the dots (while dragging) and lifts the rest so the brightness holds
    float keep = step(fract(h * 7.31), uKeep);
    vAlpha = (0.45 + 0.55 * aVal) * uOpacity * (1.0 - clipped) * (1.0 - 0.92 * uAssemble) * min(1.0 / max(uKeep, 0.05), 2.0);
    gl_PointSize = max(1.0, uSize * uPixelRatio * (0.8 + 0.4 * aVal) * (1.0 + 0.15 * uSpinEnergy + 0.5 * kick + 0.25 * rip + 0.55 * wv) * (1.0 + 0.06 * uBeat * uLit) * (1.0 - 0.25 * far) / -mv.z) * (1.0 - clipped);
    if (keep < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }`;
const ptFrag = /* glsl */`
  precision mediump float;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 q = gl_PointCoord - 0.5;
    float r = dot(q, q) * 4.0;
    if (r > 1.0) discard;
    gl_FragColor = vec4(vColor, (1.0 - smoothstep(0.15, 1.0, r)) * vAlpha);
  }`;
// Glass shell: the isosurface of the smoothed brain mask, only its near side, lit by fresnel + a specular glint.
// Cut by the slice like the dots; the cut edge glows.
const shellVert = /* glsl */`
  varying vec3 vN, vV;
  varying float vZ;
  void main() {
    vZ = position.z;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vN = normalMatrix * normal; vV = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }`;
const shellFrag = /* glsl */`
  precision mediump float;
  uniform vec3 uColor, uKey;
  uniform float uOpacity, uClipZ, uSizeZ;
  varying vec3 vN, vV;
  varying float vZ;
  void main() {
    if (vZ > uClipZ) discard;
    vec3 n = normalize(vN), v = normalize(vV);
    float nv = dot(n, v);
    if (nv < 0.0) discard;                                   // far side: the dots are in front of it anyway
    float fr = pow(1.0 - nv, 3.0);
    float spec = pow(max(dot(n, normalize(uKey + v)), 0.0), 48.0);
    float cz = (uClipZ - vZ) / (0.01 * uSizeZ);
    float cut = exp(-cz * cz) * step(uClipZ, 9.0);
    float a = (0.12 * fr + 0.12 * spec + 0.5 * cut) * uOpacity;
    gl_FragColor = vec4(uColor, a);
  }`;
const capVert = /* glsl */`
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
// Slice cap: the axial MRI frame. R = intensity, G = filled brain mask (so the ventricles read black, not see-through).
const capFrag = /* glsl */`
  precision mediump float;
  uniform sampler2D uSlice; uniform vec3 uTint, uDark; uniform float uOpacity, uSharp, uGrey;
  uniform vec2 uTexel; uniform float uBacking;
  varying vec2 vUv;
  void main() {
    vec2 s = texture2D(uSlice, vUv).rg;
    if (uBacking > 0.5) { float k = smoothstep(0.6, 0.95, s.g); if (k < 0.01) discard; gl_FragColor = vec4(uDark, k * 0.94); return; }
    float a = smoothstep(0.3, 0.7, s.g) * uOpacity;
    if (a < 0.01) discard;
    // unsharp mask on 4 neighbours, the native frame reads crisp instead of soft
    float nb = 0.25 * (texture2D(uSlice, vUv + vec2(uTexel.x, 0.0)).r + texture2D(uSlice, vUv - vec2(uTexel.x, 0.0)).r
                     + texture2D(uSlice, vUv + vec2(0.0, uTexel.y)).r + texture2D(uSlice, vUv - vec2(0.0, uTexel.y)).r);
    float r = clamp(s.r + uSharp * (s.r - nb), 0.0, 1.0);
    float g = smoothstep(mix(0.2, 0.1, step(0.01, uSharp)), 0.94, r);
    float rim = 1.0 - smoothstep(0.0, 0.3, abs(s.g - 0.5));   // thin bright outline along the brain edge
    vec3 col = mix(uDark, uTint, g * g * (3.0 - 2.0 * g)) + uTint * rim * 0.35;
    float gr = smoothstep(0.06, 0.92, r);
    col = mix(col, vec3(gr * gr * (3.0 - 2.0 * gr)) * 0.95 + vec3(0.02, 0.05, 0.04) * (1.0 - gr) + uTint * rim * 0.12, uGrey);   // plain grey, like the film
    gl_FragColor = vec4(col, a);
  }`;

// Slice dots: the MRI frame drawn as dots like the cloud, laid out once on a jittered grid over the union of all frames'
// masks. Each dot reads the frame (two neighbouring frames mixed, drifting slowly) where it sits: outside this frame's mask
// it is dropped, inside it takes size and brightness from the intensity, and near the mask's edge it glows like the cut.
// They go into the same float buffer as the cloud, so the tone map treats both alike. The mouse parts them like water;
// a tap (touch) sends a wave through them that follows the frame's anatomy.
const spVert = waveGlsl + /* glsl */`
  uniform sampler2D uWaveTex; uniform vec2 uTexel;
  attribute vec2 aUv; attribute float aH;
  uniform sampler2D uSlice, uSlice2;
  uniform float uMix, uTime, uSize, uPixelRatio, uOpacity, uAspect, uPtr, uKeep; uniform vec2 uPlane, uPointer;
  uniform vec3 uColor, uColorDeep;
  varying vec3 vColor; varying float vAlpha;
  void main() {
    vec2 uv = aUv + 0.0018 * vec2(sin(uTime * 0.7 + aH * 40.0), cos(uTime * 0.6 + aH * 25.0));
    vec2 s = mix(texture2D(uSlice, uv).rg, texture2D(uSlice2, uv).rg, uMix);
    float m = smoothstep(0.3, 0.7, s.g), b = smoothstep(0.08, 0.9, s.r);
    float rim = 1.0 - smoothstep(0.0, 0.3, abs(s.g - 0.5));
    // tap wave: the front pushes the dots the way it runs (up the slope of its arrival times) and lifts them off the cut
    float ring = 0.0, wake = 0.0; vec3 q = vec3((uv - 0.5) * uPlane, 0.0);
    if (uWaveOn > 0.5) {
      vec2 w = waveAt(texture2D(uWaveTex, uv).r * uWaveMax); ring = w.x; wake = w.y;
      vec2 ex = vec2(uTexel.x * 2.0, 0.0), ey = vec2(0.0, uTexel.y * 2.0);
      vec2 g = vec2(texture2D(uWaveTex, uv + ex).r - texture2D(uWaveTex, uv - ex).r, texture2D(uWaveTex, uv + ey).r - texture2D(uWaveTex, uv - ey).r);
      q += vec3(g / max(length(g), 0.004) * 0.012, 0.02 * (0.5 + aH)) * ring;
    }
    vec4 mv = modelViewMatrix * vec4(q, 1.0);
    gl_Position = projectionMatrix * mv;
    vec2 dp = (gl_Position.xy / gl_Position.w - uPointer) * vec2(uAspect, 1.0);
    float dl = length(dp), rip = smoothstep(0.26, 0.0, dl) * uPtr;
    vec2 dir = dp / max(dl, 1e-4);
    // mostly a swirl (dots circle round the cursor), a little outward push: the slice stirs, no hole opens under the mouse
    gl_Position.xy += (vec2(-dir.y, dir.x) * (0.8 + 0.4 * sin(uTime * 2.0 + aH * 12.0)) + dir * 0.25) * vec2(1.0 / uAspect, 1.0) * rip * smoothstep(0.0, 0.08, dl) * (0.02 + 0.02 * aH) * gl_Position.w;
    float tw = 0.75 + 0.25 * sin(uTime * (2.0 + 5.0 * aH) + aH * 6.283);
    float lift = 1.0 + 1.1 * rip + 1.2 * ring;
    vColor = mix(uColorDeep, uColor, b) * (0.8 + 0.6 * b) * tw * lift;
    float keep = step(fract(aH * 7.31), uKeep);
    vAlpha = m * (0.03 + 0.97 * pow(b, 2.6) + 0.5 * rim * (1.0 + 1.6 * ring) + (0.35 * rip + 0.5 * ring) * b) * (1.0 - 0.7 * wake) * uOpacity * min(1.0 / max(uKeep, 0.05), 2.0);
    gl_PointSize = max(1.0, uSize * uPixelRatio * (0.55 + 0.7 * b) * (1.0 + 0.6 * rip + 0.5 * ring) / -mv.z);
    if (m < 0.05 || keep < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }`;
const spFrag = /* glsl */`
  precision mediump float;
  varying vec3 vColor; varying float vAlpha;
  void main() {
    vec2 q = gl_PointCoord - 0.5; float r = dot(q, q) * 4.0;
    if (r > 1.0) discard;
    gl_FragColor = vec4(vColor, (1.0 - smoothstep(0.15, 1.0, r)) * vAlpha);
  }`;
// The cap in the float buffer: depth only, inside this frame's mask, so the cloud's dots behind the cut stay hidden.
const occFrag = /* glsl */`
  precision mediump float;
  uniform sampler2D uSlice; varying vec2 vUv;
  void main() { if (texture2D(uSlice, vUv).g < 0.5) discard; gl_FragColor = vec4(0.0); }`;

// Tone map of the summed dots: hue kept, brightness 1 - exp(-k * sum), the hottest spots lean to white. Premultiplied out.
const toneVert = /* glsl */`
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const toneFrag = /* glsl */`
  precision mediump float;
  uniform sampler2D uDots; uniform float uExposure;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D(uDots, vUv).rgb;
    float l = max(max(c.r, c.g), c.b);
    if (l < 1e-4) discard;
    float t = 1.0 - exp(-uExposure * l);
    gl_FragColor = vec4(mix(c / l * t, vec3(t), 0.35 * t * t * t), t);
  }`;

/* ------------------------------------------------------------------ data */
/* ------------------------------------------------------------------ data
   The heavy part (decode the atlas, build the dot cloud and the glass shell: ~0.5 s on a laptop, ~2 s on a slow phone)
   runs in a Web Worker, so the page keeps scrolling and answering taps meanwhile. The main thread only fetches the two
   files (the page preloads them) and gets typed arrays back. Without Worker/OffscreenCanvas, or if the worker fails,
   the same code (brain-core.js) runs here, as it always did. */
const WORKER_URL = new URL('./brain-worker.js?v=3', import.meta.url);   // bump ?v= when brain-worker.js is rebuilt
const cache = new Map();   // dataUrl|budget -> Promise<{ vol, pts, shell }>: a second mount (the phone bubble) reuses it

function inWorker(meta, blob, budget) {
  return new Promise((resolve, reject) => {
    const w = new Worker(WORKER_URL);
    // first answer: the brain (shown at once); second: the slice masks, worked out after it (built.masks is a promise)
    // the worker then stays, asleep, to work out tap waves: built.wave(tap) -> { vol, flat, max } or null
    let gotMasks; const masks = new Promise(r => { gotMasks = r; });
    const waves = []; const wave = tap => new Promise(r => { waves.push(r); w.postMessage({ tap }); });
    w.onmessage = e => {
      if ('wave' in e.data) { waves.shift()?.(e.data.wave); return; }
      if (e.data.masks || e.data.masksError) { if (!e.data.masks) w.terminate(); gotMasks(e.data.masks || null); return; }
      if (e.data.error) { w.terminate(); gotMasks(null); reject(new Error(e.data.error)); return; }
      resolve({ ...e.data, masks, wave });
    };
    w.onerror = e => { e.preventDefault?.(); w.terminate(); reject(new Error(e.message || 'brain worker failed to start')); };
    w.postMessage({ meta, blob, budget, edgeTable, triTable });
  });
}
async function onMainThread(dataUrl, meta, budget) {
  const img = new Image();
  img.src = dataUrl + 'brain_atlas.webp';
  try { await img.decode(); } catch { img.src = dataUrl + 'brain_atlas.png'; await img.decode(); }
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const vol = unpackAtlas(ctx.getImageData(0, 0, c.width, c.height).data, c.width, meta);
  // slice masks a beat later, so the brain shows up first (no worker here, so this one blocks for a moment)
  let grid;
  return { vol, ...prepare(vol, budget, edgeTable, triTable), wave: async tap => waveMap(vol, grid, tap),
    masks: new Promise(r => setTimeout(() => { grid = waveGrid(vol.data, vol.dims, WAVE_CELL); r({ ...sliceMasks(vol), grid }); }, 300)) };
}
function loadBrain(dataUrl, budget) {
  const key = dataUrl + '|' + budget;
  if (!cache.has(key)) cache.set(key, (async () => {
    const meta = await (await fetch(dataUrl + 'brain_meta.json')).json();
    if (typeof Worker === 'function' && typeof OffscreenCanvas === 'function' && typeof createImageBitmap === 'function') {
      try {
        const res = await fetch(dataUrl + 'brain_atlas.webp');
        if (!res.ok) throw new Error(`brain_atlas.webp: HTTP ${res.status}`);
        return await inWorker(meta, await res.blob(), budget);
      } catch (err) { console.warn('brain-hero: building the brain on the main thread:', err.message); }
    }
    return onMainThread(dataUrl, meta, budget);
  })());
  return cache.get(key);
}


function buildDust(n, r) {
  const pos = new Float32Array(n * 3), val = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    pos.set([(Math.random() - 0.5) * r * 2.6, (Math.random() - 0.5) * r * 2, (Math.random() - 0.5) * r * 2.6], i * 3);
    val[i] = Math.random();
  }
  return { pos, val, tis: new Float32Array(n).fill(1), nrm: new Int8Array(n * 3) };
}

/* ------------------------------------------------------------------ vasculature
   Template in fractions of a typical brain bbox (x left-/right+, y post-/ant+, z inf-/sup+), warped piecewise-
   linearly so its circle of Willis, width, top/bottom and front/back land on the landmarks of this scan. */
const T = { cow: [0, 0.07, -0.115], half: 0.4, top: 0.45, bottom: -0.5, front: 0.45, back: -0.46 };
function makeWarp(lm) {
  if (!lm) return (x, y, z) => [x, y, z];
  const [cx, cy, cz] = lm.cow;
  const sx = THREE.MathUtils.clamp(lm.halfWidthAtCow / T.half, 0.8, 1.25);
  const zUp = (lm.top - cz) / (T.top - T.cow[2]), zDn = (cz - lm.bottom) / (T.cow[2] - T.bottom);
  const yFw = (lm.front - cy) / (T.front - T.cow[1]), yBk = (cy - lm.back) / (T.cow[1] - T.back);
  return (x, y, z) => [cx + x * sx, cy + (y - T.cow[1]) * (y >= T.cow[1] ? yFw : yBk), cz + (z - T.cow[2]) * (z >= T.cow[2] ? zUp : zDn)];
}
function buildVasculature(size, planes, lm, pulse, flow) {
  const g = new THREE.Group(), warp = makeWarp(lm);
  const N = (x, y, z) => { const [a, b, c] = warp(x, y, z); return new THREE.Vector3(a * size.x, b * size.y, c * size.z); };
  const mk = (color, emissive, opacity) => {
    const m = new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: 0.3, roughness: 0.42, transparent: true, opacity, depthWrite: false, clippingPlanes: planes, blending: THREE.AdditiveBlending });  // additive: a vessel never darkens the dots under it
    m.onBeforeCompile = sh => {   // blood-flow pulse travelling up the tree
      sh.uniforms.uPulse = pulse; sh.uniforms.uFlow = flow;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aPath; varying vec3 vObjPos; varying float vPath;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjPos = position; vPath = aPath;');
      // (uFlow 1): each heartbeat sends a gaussian flash from the neck up the tree, along the path length from the root (aPath)
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vObjPos; varying float vPath; uniform float uPulse, uFlow;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
float wv = 0.5 + 0.5 * sin(uPulse * 2.4 - (vObjPos.z + 0.5) * 11.0 - length(vObjPos.xy) * 4.0);
float bc = fract(uPulse * 0.72), front = bc * 1.5 - 0.06;
float fl = exp(-pow((vPath - front) / 0.07, 2.0)) * (1.0 - 0.55 * bc) + 0.6 * exp(-pow((vPath - front + 0.16) / 0.16, 2.0)) * (1.0 - bc);
totalEmissiveRadiance *= mix(0.7 + 0.7 * wv * wv, 0.5 + 3.2 * fl, uFlow);`)
        .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor *= 1.0 + uFlow * fl * 2.2;');
    };
    return m;
  };
  const art = mk(C.vessel, C.vesselEmis, C.artOpacity), vein = mk(C.vein, C.veinEmis, C.veinOpacity);
  // path length from the root: a tube starts where it leaves an earlier one (the nearest sample), the trunks start at 0
  const samples = [];
  const tube = (pts, r, mat, seg = 48) => {
    const curve = new THREE.CatmullRomCurve3(pts.map(p => N(...p)), false, 'centripetal', 0.6), len = curve.getLength(), p0 = curve.getPointAt(0);
    let s0 = 0, best = 0.03;
    for (const q of samples) { const d = q.p.distanceTo(p0); if (d < best) { best = d; s0 = q.s; } }
    for (let i = 0; i <= 24; i++) samples.push({ p: curve.getPointAt(i / 24), s: s0 + len * i / 24 });
    const geo = new THREE.TubeGeometry(curve, seg, r, 7, false), uv = geo.attributes.uv, path = new Float32Array(uv.count);
    for (let i = 0; i < uv.count; i++) path[i] = s0 + uv.getX(i) * len;
    geo.setAttribute('aPath', new THREE.BufferAttribute(path, 1));
    g.add(new THREE.Mesh(geo, mat));
  };
  const both = (pts, r, mat, seg) => { tube(pts, r, mat, seg); tube(pts.map(([x, y, z]) => [-x, y, z]), r, mat, seg); };
  const R = Object.fromEntries(Object.entries({ ica: 0.0068, mca: 0.0052, br: 0.0032, aca: 0.0044, pca: 0.0044, bas: 0.0062, vert: 0.0048, tr: 0.0062, ss: 0.0052, com: 0.0024 })
    .map(([k, r]) => [k, r * 0.7]));   // thin: the vessels are an accent, the dots carry the anatomy
  // posterior circulation
  both([[0.05, -0.08, -0.5], [0.045, -0.07, -0.42], [0.03, -0.06, -0.34], [0.012, -0.05, -0.27]], R.vert, art);
  tube([[0, -0.05, -0.27], [0, -0.04, -0.2], [0, -0.03, -0.14], [0, -0.02, -0.105]], R.bas, art, 24);
  both([[0, -0.02, -0.105], [0.05, -0.03, -0.1], [0.11, -0.07, -0.095], [0.15, -0.14, -0.085], [0.17, -0.24, -0.07], [0.17, -0.34, -0.05], [0.14, -0.43, -0.02]], R.pca, art);
  both([[0.15, -0.14, -0.085], [0.22, -0.18, -0.11], [0.27, -0.26, -0.12]], R.br, art, 24);
  // anterior circulation
  both([[0.11, 0.07, -0.5], [0.11, 0.06, -0.38], [0.10, 0.10, -0.28], [0.095, 0.16, -0.22], [0.10, 0.12, -0.16], [0.11, 0.07, -0.115]], R.ica, art);
  both([[0.11, 0.07, -0.115], [0.18, 0.06, -0.11], [0.25, 0.05, -0.1], [0.31, 0.05, -0.085], [0.35, 0.02, -0.07]], R.mca, art, 32);
  for (const b of [
    [[0.31, 0.05, -0.085], [0.35, 0.10, 0.0], [0.35, 0.13, 0.10], [0.31, 0.11, 0.2], [0.24, 0.08, 0.29]],
    [[0.33, 0.03, -0.08], [0.37, -0.03, 0.02], [0.36, -0.09, 0.12], [0.31, -0.15, 0.22], [0.24, -0.2, 0.29]],
    [[0.35, 0.02, -0.07], [0.38, -0.08, -0.05], [0.37, -0.18, -0.02], [0.33, -0.28, 0.02], [0.27, -0.36, 0.06]],
    [[0.30, 0.05, -0.085], [0.32, 0.16, -0.06], [0.30, 0.26, -0.02], [0.25, 0.34, 0.04]],
  ]) both(b, R.br, art, 32);
  both([[0.11, 0.07, -0.115], [0.06, 0.12, -0.11], [0.02, 0.17, -0.1], [0.012, 0.28, -0.07], [0.012, 0.38, -0.01], [0.012, 0.42, 0.08], [0.012, 0.38, 0.17], [0.012, 0.25, 0.23], [0.012, 0.05, 0.25], [0.012, -0.15, 0.23]], R.aca, art, 64);
  both([[0.012, 0.38, 0.17], [0.03, 0.34, 0.28], [0.05, 0.25, 0.36]], R.br, art, 20);
  both([[0.012, 0.05, 0.25], [0.03, -0.02, 0.34], [0.05, -0.12, 0.38]], R.br, art, 20);
  tube([[0.02, 0.17, -0.1], [0, 0.175, -0.1], [-0.02, 0.17, -0.1]], R.com, art, 8);
  both([[0.11, 0.07, -0.115], [0.10, 0.0, -0.11], [0.08, -0.05, -0.1]], R.com, art, 12);
  // deep / posterior venous sinuses
  tube([[0, 0.02, 0.05], [0, -0.12, 0.06], [0, -0.28, 0.03], [0, -0.46, -0.03]], R.ss, vein, 24);
  both([[0, -0.46, -0.03], [0.14, -0.44, -0.05], [0.27, -0.38, -0.08], [0.34, -0.28, -0.12], [0.33, -0.18, -0.2], [0.27, -0.1, -0.3], [0.2, -0.05, -0.42]], R.tr, vein, 40);
  return g;
}

/* ------------------------------------------------------------------ mount */
const WAVE_SPEED = 170;   // tap wave: mm of tissue per second
export function mountBrainHero(root, opts = {}) {
  const dataUrl = opts.dataUrl ?? 'data/';
  if (!document.querySelector('style[data-brain-hero]')) {
    const st = document.createElement('style'); st.dataset.brainHero = ''; st.textContent = CSS; document.head.appendChild(st);
  }
  root.classList.add('bh'); root.innerHTML = HTML;
  const q = s => root.querySelector(s);
  const el = { stage: q('[data-stage]'), loader: q('[data-loader]'), ticks: q('[data-ticks]'), handle: q('[data-handle]'), readout: q('[data-readout]'), reset: q('[data-reset]') };
  const prefersReduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // touches borrowed from brain.jonny.design, all on; opts.features turns single ones off ({ beat: false, ... })
  const L = { beat: true, flow: true, sharp: true, grey: false, perf: true, grab: true, breathe: true, dock: true, ghost: true, step: true, spin: true, dotSlice: true, tilt: true, ...(opts.features || {}) };

  if (!document.createElement('canvas').getContext('webgl2')) {
    el.loader.remove();
    el.stage.innerHTML = `<img src="${dataUrl}poster.png" alt="Голограмма мозга по МРТ">`;
    // the same API as the real hero (the page calls all of it), doing nothing: the poster just sits there
    const noop = () => {};
    return { setSlice: noop, reset: noop, getView: () => ({ yaw: 0, pitch: 0.21, targetPitch: 0.21, vel: 0, zoom: 1 }), setView: noop, resetZoom: noop,
             setDot: noop, getLook: () => ({ k: 1, fit: 1 }), setPaused: noop, setGhost: noop, destroy() { root.innerHTML = ''; root.classList.remove('bh'); } };
  }

  /* scene */
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });  // transparent: the page shows through (translucent brain card on phones)
  renderer.setPixelRatio(Math.min(devicePixelRatio, L.perf ? 1.25 : 2));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.localClippingEnabled = true;
  el.stage.appendChild(renderer.domElement);
  // the dots add up in a half-float buffer that is tone-mapped onto the canvas (without float buffers: straight additive, dimmer)
  const hdr = renderer.extensions.has('EXT_color_buffer_half_float') || renderer.extensions.has('EXT_color_buffer_float');
  const dotsRT = hdr ? new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: true }) : null;
  const _buf = new THREE.Vector2();

  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
  const rig = new THREE.Group(), tilt = new THREE.Group();
  scene.add(tilt); tilt.add(rig);
  if (hdr) {
    const tone = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ vertexShader: toneVert, fragmentShader: toneFrag,
      uniforms: { uDots: { value: dotsRT.texture }, uExposure: { value: C.exposure } }, transparent: true, premultipliedAlpha: true, depthTest: false, depthWrite: false }));
    tone.frustumCulled = false; tone.renderOrder = -1; scene.add(tone);
  }
  const draw = () => {
    if (hdr) { renderer.setRenderTarget(dotsRT); camera.layers.set(1); renderer.render(scene, camera); renderer.setRenderTarget(null); camera.layers.set(0); }
    renderer.render(scene, camera);
  };
  scene.add(new THREE.HemisphereLight(C.hemi[0], C.hemi[1], 0.9));
  const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(-1.2, 1.6, 2.2); scene.add(key);
  const fill = new THREE.DirectionalLight(C.fill, 0.5); fill.position.set(1.5, -0.4, -1); scene.add(fill);

  const cutPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 10), growPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 10);
  const fx = { uTime: { value: 0 }, uSpin: { value: 0 }, uSpinEnergy: { value: 0 }, uSliceEnergy: { value: 0 }, uSliceVel: { value: 0 }, uSizeZ: { value: 1 },
               uAssemble: { value: 1 }, uFocusDepth: { value: 3.3 }, uPointerStrength: { value: 0 }, uAspect: { value: 1 }, uPointer: { value: new THREE.Vector2() },
               uBeat: { value: 0 }, uKeep: { value: 1 },
               uFront: { value: 0 }, uWaveMax: { value: 1 }, uWaveOn: { value: 0 }, uWaveVol: { value: null }, uBox: { value: new THREE.Vector3(1, 1, 1) }, uSpan: { value: new THREE.Vector3(1, 1, 1) } };
  const pulse = { value: 0 }, flow = { value: L.flow ? 1 : 0 };
  let ghost = [], capU, masks = null, capTex2, capData2, capZ2 = -1, spU = null, occ = null;
  const capTime = { value: 0 }, capPtr = { value: 0 };   // the slice dots' own clock (still with reduced motion), mouse stir   // two ghost frames (current + fading trail) for the slice under the mouse
  const layers = [];          // point-layer uniforms that follow the slice clip
  let wGrid = null, waveTex = null, runWave = null, waveId = 0;   // tap wave: the coarse volume it runs through, and its arrival times on the cut
  let dims, size, cap, capTex, capData, volData, capZ = -1, dust, shellU, raf = 0, destroyed = false;

  const S = {
    yaw: 0, pitch: 0.21, targetPitch: 0.21, vel: 0, dragging: false, lastX: 0, lastY: 0, lastT: 0, auto: prefersReduced ? 0 : 0.14, idle: 0, prevYaw: 0, spinEnergy: 0,
    slice: 1, sliceTarget: 1, sliceFloat: 1, count: 1, navVel: 0, navDrag: false, navLastT: 0, prevSlice: 1, sliceEnergy: 0,
    intro: 0, pointerOn: 0, pointerIdle: 9,
    zoom: 1, zoomTarget: 1, follow: 0,
    grab: 1, calm: 0, mt: 0, wNext: 3, wT: 9, wN: 1, wDir: [0, 0], hover: -1, ghostIdx: -1, stepTarget: null, stepAcc: 0, stepFast: false, pend: null, lastInput: 0,
    look: 0, lookIdle: 99, lookBlock: 0, px: 0, py: 0, lp: 0,   // look at the mouse: weight, time since the mouse moved, pause after a drag, pointer, pitch offset
  };
  let baseZ = 3.3, dotMul = 1;   // dotMul: live dot-size factor for transitions (setDot)
  if (opts.intro === false) { S.intro = 3; fx.uAssemble.value = 0; }   // no assembly: the brain is simply there

  async function init() {
    const built = await loadBrain(dataUrl, opts.points ?? 400000), vol = built.vol;
    if (destroyed) return;
    dims = vol.dims; volData = vol.data;
    const longest = Math.max(...dims);
    size = new THREE.Vector3(dims[0] / longest, dims[1] / longest, dims[2] / longest);
    fx.uSizeZ.value = size.z;
    const wd = dims.map(v => Math.ceil(v / WAVE_CELL)), wv = new THREE.Data3DTexture(new Uint8Array(wd[0] * wd[1] * wd[2]), ...wd);
    wv.format = THREE.RedFormat; wv.minFilter = wv.magFilter = THREE.LinearFilter; wv.unpackAlignment = 1; wv.needsUpdate = true;
    fx.uWaveVol.value = wv; fx.uSpan.value.copy(size); fx.uBox.value.set(...wd.map(v => v * WAVE_CELL / longest));

    const frame = new THREE.Group();
    frame.rotation.set(-Math.PI / 2, Math.PI, 0, 'YXZ');   // superior -> +y, anterior -> +z
    rig.add(frame);

    const points = (pts, { gm, wm, size: sz, opacity, order, lit }) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pts.pos, 3));
      g.setAttribute('aVal', new THREE.BufferAttribute(pts.val, 1));
      g.setAttribute('aTissue', new THREE.BufferAttribute(pts.tis, 1));
      g.setAttribute('aNormal', new THREE.BufferAttribute(pts.nrm, 3, true));
      const u = { ...fx, uSize: { value: sz }, uClipZ: { value: 10 }, uPixelRatio: { value: renderer.getPixelRatio() * (renderer._bhK || 1) }, uLit: { value: lit ? 1 : 0 },
                  uColor: { value: new THREE.Color(gm) }, uColorDeep: { value: new THREE.Color(wm) }, uOpacity: { value: opacity * (renderer._bhG ?? 1) }, _o: opacity,
                  uKey: { value: new THREE.Vector3(...C.key).normalize() }, uFill: { value: new THREE.Vector3(...C.fillDir).normalize() } };
      const m = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: ptVert, fragmentShader: ptFrag, uniforms: u, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending }));
      m.renderOrder = order; if (lit) layers.push(u); return m;
    };
    if (!built.geom) {   // the glass shell's geometry, built once and shared by both mounts
      built.geom = new THREE.BufferGeometry();
      built.geom.setAttribute('position', new THREE.BufferAttribute(built.shell.P, 3));
      built.geom.setAttribute('normal', new THREE.BufferAttribute(built.shell.N, 3));
    }
    const dots = points(built.pts, { gm: C.gm, wm: C.wm, size: C.dotSize, opacity: C.dotsOpacity * (hdr ? 1 : 0.6), order: 2, lit: true });
    if (hdr) { dots.layers.set(1); dots.material.depthTest = true; }   // drawn into the float buffer, then tone-mapped onto the canvas; the cap's depth hides what is under the cut
    frame.add(dots);
    dust = points(buildDust(140, 1.6), { gm: C.dust, wm: C.dust, size: 4, opacity: 0.22, order: 1, lit: false });
    scene.add(dust);

    frame.add(buildVasculature(size, [cutPlane, growPlane], vol.landmarks, pulse, flow));

    shellU = { uColor: { value: new THREE.Color(C.shell) }, uKey: { value: new THREE.Vector3(...C.key).normalize() }, uOpacity: { value: 0 }, uClipZ: { value: 10 }, uSizeZ: fx.uSizeZ };
    const shell = new THREE.Mesh(built.geom, new THREE.ShaderMaterial({ vertexShader: shellVert, fragmentShader: shellFrag, uniforms: shellU,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    shell.renderOrder = 5; frame.add(shell);

    capData = new Uint8Array(dims[0] * dims[1] * 2);
    capTex = new THREE.DataTexture(capData, dims[0], dims[1], THREE.RGFormat, THREE.UnsignedByteType);
    capTex.minFilter = capTex.magFilter = THREE.LinearFilter; capTex.unpackAlignment = 1;
    const capMat = tex => new THREE.ShaderMaterial({
      vertexShader: capVert, fragmentShader: capFrag, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uSlice: { value: tex }, uTint: { value: new THREE.Color(C.cap) }, uDark: { value: new THREE.Vector3(...C.capDark) }, uOpacity: { value: C.capOpacity },
                  uSharp: { value: L.sharp ? 1.1 : 0 }, uGrey: { value: L.grey ? 1 : 0 }, uTexel: { value: new THREE.Vector2(1 / dims[0], 1 / dims[1]) }, uBacking: { value: 0 } },
    });
    cap = new THREE.Mesh(new THREE.PlaneGeometry(size.x, size.y), capMat(capTex)); capU = cap.material.uniforms;
    cap.renderOrder = 4; cap.visible = false; frame.add(cap);
    if (L.dotSlice) {
      capData2 = new Uint8Array(capData.length); capTex2 = new THREE.DataTexture(capData2, dims[0], dims[1], THREE.RGFormat, THREE.UnsignedByteType);
      capTex2.minFilter = capTex2.magFilter = THREE.LinearFilter; capTex2.unpackAlignment = 1;
      capU.uBacking.value = 1; cap.material.depthWrite = true;   // the glass behind the backing stays hidden
      // the backing goes under the tone-mapped dots (before the tone pass); in the float buffer the cap is a depth-only occluder
      if (hdr) {
        cap.renderOrder = -2;
        occ = new THREE.Mesh(cap.geometry, new THREE.ShaderMaterial({ vertexShader: capVert, fragmentShader: occFrag, uniforms: { uSlice: capU.uSlice }, colorWrite: false, side: THREE.DoubleSide }));
        occ.layers.set(1); occ.renderOrder = 0; cap.add(occ);
      }
      Promise.resolve(built.masks).then(mk => { if (!destroyed && mk) { masks = mk; wGrid = mk.grid; runWave = built.wave; buildSliceDots(); capZ = capZ2 = -1; } });
    }
    for (let k = 0; k < 2; k++) {   // ghost frames: no depth test so they read through the dots, additive so they never darken them
      const data = new Uint8Array(dims[0] * dims[1] * 2), tex = new THREE.DataTexture(data, dims[0], dims[1], THREE.RGFormat, THREE.UnsignedByteType);
      tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.unpackAlignment = 1;
      const m = new THREE.Mesh(cap.geometry, capMat(tex)); m.material.blending = THREE.AdditiveBlending; m.material.depthTest = false;
      m.renderOrder = 6; m.visible = false; frame.add(m);
      ghost.push({ m, data, tex, idx: -1, a: 0, target: 0 });
    }

    S.count = Math.round(dims[2] * vol.mm / 2.8);   // one tick per 2.8 mm, whatever the voxel size
    S.slice = S.sliceTarget = S.sliceFloat = S.prevSlice = S.count;
    buildTicks(); updateNav(); resize();
    el.loader.classList.add('hide');
    raf = requestAnimationFrame(tick);
    requestAnimationFrame(() => el.stage.classList.add('bh-in'));  // the dots fade in instead of popping up
  }

  // a frame into an RG texture: R = intensity, G = this frame's filled mask (from the worker; until it arrives, worked out here)
  function fillFrame(z, out) {
    const [X, Y] = dims, n = X * Y, src = volData.subarray(z * n, (z + 1) * n);
    if (!masks) { capFrame(src, X, Y, out); return; }
    const mk = masks.mask.subarray(z * n, (z + 1) * n);
    for (let i = 0; i < n; i++) { out[i * 2] = src[i]; out[i * 2 + 1] = mk[i] ? 255 : 0; }
  }
  // slice dots on a jittered grid over the union of the masks: no dot is wasted outside the brain, no clumps or gaps
  function buildSliceDots() {
    const [X, Y] = dims, U = masks.union;
    let area = 0; for (let i = 0; i < U.length; i++) area += U[i];
    const want = Math.round((opts.points ?? 400000) * 0.15), step = Math.sqrt(area / want);
    const uv = [], hh = [];
    let seed = 0x9e3779b9;   // a fixed seed: the same layout on every visit (and in the tests)
    const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    for (let gy = step / 2; gy < Y; gy += step) for (let gx = step / 2; gx < X; gx += step) {
      const x = gx + (rnd() - 0.5) * step * 0.8, y = gy + (rnd() - 0.5) * step * 0.8;
      const xi = Math.min(X - 1, Math.max(0, x | 0)), yi = Math.min(Y - 1, Math.max(0, y | 0));
      if (!U[yi * X + xi]) continue;
      uv.push(x / X, y / Y); hh.push(rnd());
    }
    const g = new THREE.BufferGeometry(), n = hh.length;
    g.setAttribute('aUv', new THREE.BufferAttribute(new Float32Array(uv), 2)); g.setAttribute('aH', new THREE.BufferAttribute(new Float32Array(hh), 1));
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    waveTex = new THREE.DataTexture(new Uint8Array(X * Y), X, Y, THREE.RedFormat, THREE.UnsignedByteType);
    waveTex.minFilter = waveTex.magFilter = THREE.LinearFilter; waveTex.unpackAlignment = 1; waveTex.needsUpdate = true;
    spU = { uSlice: capU.uSlice, uSlice2: { value: capTex2 }, uMix: { value: 0 }, uTime: capTime, uSize: { value: C.dotSize * 1.15 }, uPixelRatio: { value: 1 },
            uOpacity: { value: 1 }, uPointer: fx.uPointer, uAspect: fx.uAspect, uPtr: capPtr, uFront: fx.uFront, uWaveMax: fx.uWaveMax, uWaveOn: fx.uWaveOn, uWaveTex: { value: waveTex }, uTexel: capU.uTexel, uKeep: fx.uKeep,
            uPlane: { value: new THREE.Vector2(size.x, size.y) }, uColor: { value: new THREE.Color(C.gm) }, uColorDeep: { value: new THREE.Color(C.wm) } };
    const sp = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: spVert, fragmentShader: spFrag, uniforms: spU,
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending }));   // no depth test: nothing sits above the cut, and a pushed dot must not sink behind the tilted cap
    sp.frustumCulled = false; sp.position.z = 0.002;
    if (hdr) sp.layers.set(1); else sp.renderOrder = 4.5;
    cap.add(sp); fitSliceDots();
    root.dataset.sliceDots = n;   // how many: the tests tell these buffers from the cloud's
  }
  // as bright as the cloud: the same opacity in the float buffer; without it (straight additive) dimmer, like the cloud
  function fitSliceDots() {
    if (!spU) return;
    spU.uPixelRatio.value = renderer.getPixelRatio() * (renderer._bhK || 1) * dotMul;
    spU.uOpacity.value = C.sliceOpacity * (hdr ? 1 : 0.6) * (renderer._bhG ?? 1);
  }

  /* layout: brain centred, CSS vars --brain-offset-x/-y shift it */
  function resize() {
    const w = el.stage.clientWidth, h = el.stage.clientHeight;
    if (!w || !h) return;
    const dprCap = Math.min(parseFloat(getComputedStyle(root).getPropertyValue('--brain-dpr')) || 2, L.perf ? 1.25 : 9);  // a small canvas needs fewer pixels; perf caps it at 1.25
    renderer.setPixelRatio(Math.min(devicePixelRatio, dprCap));
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix(); fx.uAspect.value = w / h;
    const cs = getComputedStyle(root);
    // --brain-fit (0..1): fit the brain's bounding sphere to that share of the container's shorter side
    const fit = parseFloat(cs.getPropertyValue('--brain-fit'));
    baseZ = fit > 0 ? 0.75 / (Math.tan(Math.PI / 12) * Math.min(1, w / h)) / fit : (h > w ? 5.2 : 3.3);
    camera.position.set(0, 0, baseZ / S.zoom); camera.lookAt(0, 0, 0);
    S.follow = prefersReduced ? 0 : parseFloat(cs.getPropertyValue('--brain-follow')) || 0;  // tilt towards the mouse, 0 = off
    if (!(parseFloat(cs.getPropertyValue('--brain-zoom')) > 1)) S.zoom = S.zoomTarget = 1;
    tilt.position.set(parseFloat(cs.getPropertyValue('--brain-offset-x')) || 0, parseFloat(cs.getPropertyValue('--brain-offset-y')) || 0, 0);
    // dots have a fixed pixel size, so a small canvas packs them densely: shrink them with the canvas (reference 720px),
    // and let --brain-glow (0..1) dim the dots and the glass
    renderer._bhK = Math.min(1, Math.max(0.15, Math.min(w, h) / 720)) * (parseFloat(cs.getPropertyValue('--brain-dot')) || 1);  // floor 0.15: the page's small bubble brain; --brain-dot multiplies the dot size
    const glow = parseFloat(cs.getPropertyValue('--brain-glow')); renderer._bhG = glow >= 0 ? glow : 1;
    const spin = parseFloat(cs.getPropertyValue('--brain-spin'));
    S.auto = prefersReduced ? 0 : 0.14 * (spin >= 0 ? spin : 1);  // idle spin speed, --brain-spin multiplies it (0 = no idle spin)
    for (const u of layers) { u.uPixelRatio.value = renderer.getPixelRatio() * renderer._bhK * dotMul; if (u._o != null) u.uOpacity.value = u._o * renderer._bhG; }
    fitSliceDots();
    if (hdr) { renderer.getDrawingBufferSize(_buf); dotsRT.setSize(_buf.x, _buf.y); }
    if (dims && !paused) draw();  // redraw now: setSize cleared the canvas, a blank frame would flash
  }
  const ro = new ResizeObserver(resize); ro.observe(el.stage);

  /* tap wave: find the spot of the brain under the finger, work out when the wave reaches every other part, let it run */
  const ray = new THREE.Raycaster(), inv = new THREE.Matrix4(), hitP = new THREE.Vector3(), ndc = new THREE.Vector2();
  // the tapped spot in the volume's voxels and whether it is on the cut; a near miss lands on the closest edge, a far one is null
  function hitBrain(cx, cy) {
    const r = el.stage.getBoundingClientRect(), [X, Y, Z] = dims, L1 = Math.max(X, Y, Z), { mean, f, dims: [nx, ny, nz] } = wGrid;
    camera.updateMatrixWorld(); cap.parent.updateWorldMatrix(true, false);
    ray.setFromCamera(ndc.set(((cx - r.left) / r.width) * 2 - 1, 1 - ((cy - r.top) / r.height) * 2), camera);
    ray.ray.applyMatrix4(inv.copy(cap.parent.matrixWorld).invert());
    const { origin: o, direction: d } = ray.ray, clip = layers[0].uClipZ.value, mid = -o.dot(d) / d.lengthSq();
    const vox = p => [(p.x + size.x / 2) * L1, (p.y + size.y / 2) * L1, (p.z + size.z / 2) * L1];
    let above = false;
    for (let t = mid - 0.9; t < mid + 0.9; t += 0.004) {
      hitP.copy(o).addScaledVector(d, t);
      if (hitP.z > clip) { above = true; continue; }
      const [x, y, z] = vox(hitP), inside = x >= 0 && y >= 0 && z >= 0 && x < X && y < Y && z < Z;
      if (above && inside && capZ >= 0 && masks.mask[capZ * X * Y + (y | 0) * X + (x | 0)]) return { at: [x, y, z], cut: true };
      above = false;
      if (inside && mean[Math.floor(z / f) * nx * ny + Math.floor(y / f) * nx + Math.floor(x / f)] > 45) return { at: [x, y, z], cut: false };
    }
    let best = 0.12 ** 2, at = null;   // a fingertip beside the brain
    for (let k = 0, i = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let l = 0; l < nx; l++, i++) {
      if (mean[i] <= 45) continue;
      hitP.set((l + 0.5) * f / L1 - size.x / 2, (j + 0.5) * f / L1 - size.y / 2, (k + 0.5) * f / L1 - size.z / 2);
      if (hitP.z > clip) continue;
      const dd = ray.ray.distanceSqToPoint(hitP); if (dd < best) { best = dd; at = vox(hitP); }
    }
    return at && { at, cut: false };
  }
  async function startWave(cx, cy) {
    if (!runWave) return;   // the brain is still loading
    const hit = hitBrain(cx, cy), clip = layers[0].uClipZ.value, id = ++waveId; if (!hit) return;
    const w = await runWave({ ...hit, frame: cap.visible && spU ? capZ : -1, top: clip > 9 ? dims[2] : (clip + size.z / 2) * Math.max(...dims) });
    if (!w || destroyed || id !== waveId) return;   // a newer tap won
    for (const [src, tex] of [[w.vol, fx.uWaveVol.value], [w.flat, waveTex]]) if (tex) { if (src) tex.image.data.set(src); else tex.image.data.fill(255); tex.needsUpdate = true; }
    fx.uWaveMax.value = w.max; fx.uFront.value = 0; fx.uWaveOn.value = 1; S.lastInput = performance.now();
  }

  /* drag to rotate + pointer ripple */
  let K = 0.0075;  // drag sensitivity; --brain-drag on the container multiplies it (read on each press)
  const setPointer = e => {
    const r = el.stage.getBoundingClientRect();
    fx.uPointer.value.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
    S.pointerOn = 1; S.pointerIdle = 0; S.mouse = e.pointerType === 'mouse';
  };
  const pts2 = new Map();   // active touches, for pinch zoom
  let pinch = null, lastTap = null;
  const zoomMax = () => parseFloat(getComputedStyle(root).getPropertyValue('--brain-zoom')) || 1;
  const pinchDist = () => { const [a, b] = [...pts2.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; };
  const zoomDown = e => {
    pts2.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now() });
    if (zoomMax() <= 1) return false;
    if (pts2.size === 2) { try { el.stage.setPointerCapture(e.pointerId); } catch {} pinch = { d: pinchDist(), z: S.zoomTarget }; S.dragging = false; S.vel = 0; lastTap = null; return true; }
    const now = performance.now();   // double tap: zoom in, or back to the whole brain
    if (lastTap && now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
      S.zoomTarget = S.zoomTarget > 1.05 ? 1 : Math.min(2, zoomMax()); if (S.zoomTarget === 1) S.targetPitch = 0.21; lastTap = null; return true;
    }
    lastTap = { t: now, x: e.clientX, y: e.clientY };
    return pts2.size > 2;
  };
  const onDown = e => { S.tap = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId }; S.lastInput = performance.now(); if (zoomDown(e)) { S.tap = null; return; } K = 0.0075 * (parseFloat(getComputedStyle(root).getPropertyValue('--brain-drag')) || 1); S.dragging = true; el.stage.classList.add('dragging'); el.stage.setPointerCapture(e.pointerId); S.lastX = e.clientX; S.lastY = e.clientY; S.lastT = performance.now(); S.vel = 0; S.idle = 0; setPointer(e); };
  const onMove = e => {
    if (pts2.has(e.pointerId)) { const p = pts2.get(e.pointerId); p.x = e.clientX; p.y = e.clientY; if (lastTap && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) > 10) lastTap = null; }
    if (pinch) { if (pts2.size === 2) S.zoomTarget = THREE.MathUtils.clamp(pinch.z * pinchDist() / pinch.d, 1, zoomMax()); return; }
    setPointer(e);
    if (!S.dragging) return;
    S.lastInput = performance.now();
    const dx = e.clientX - S.lastX, dy = e.clientY - S.lastY, now = performance.now(), dt = Math.max(now - S.lastT, 1) / 1000;
    S.yaw += dx * K; S.targetPitch = THREE.MathUtils.clamp(S.targetPitch + dy * K * 0.6, -1.2, 1.2); S.vel = THREE.MathUtils.clamp(S.vel * 0.55 + dx * K / dt * 0.45, -14, 14);  // smoothed fling, not the last event's raw dx/dt
    S.lastX = e.clientX; S.lastY = e.clientY; S.lastT = now;
  };
  const onUp = e => {
    pts2.delete(e.pointerId);
    // a tap (touch or pen) sends a wave through the brain; a swipe only turns the brain
    const tp = S.tap; S.tap = null;
    if (tp && e.pointerType !== 'mouse' && tp.id === e.pointerId && !pinch && performance.now() - tp.t < 320 && Math.hypot(e.clientX - tp.x, e.clientY - tp.y) < 10 && !prefersReduced) {
      startWave(e.clientX, e.clientY);
    }
    if (pinch) { if (pts2.size < 2) { pinch = null; S.dragging = false; S.vel = 0; } return; }
    onUp0();
  };
  const onUp0 = () => { if (S.dragging) { S.dragging = false; el.stage.classList.remove('dragging'); S.idle = 0; S.lookBlock = 1.2; if (performance.now() - S.lastT > 90) S.vel = 0; } };  // let a fling play out before the brain looks back at the mouse  // a pause before release stops the fling
  const onLeave = () => { S.pointerOn = 0; };
  const onKey = e => { if (e.key === 'ArrowLeft') S.yaw -= 0.15; if (e.key === 'ArrowRight') S.yaw += 0.15; };
  el.stage.addEventListener('pointerdown', onDown); el.stage.addEventListener('pointermove', onMove);
  el.stage.addEventListener('pointerup', onUp); el.stage.addEventListener('pointercancel', onUp);
  el.stage.addEventListener('pointerleave', onLeave); el.stage.addEventListener('keydown', onKey);
  // desktop: the brain turns its face to the mouse; when the mouse rests for LOOK_HOLD s or leaves the window, the idle spin comes back
  const LOOK_HOLD = 4, TAU = Math.PI * 2, _c = new THREE.Vector3();
  const onFollow = e => { if (e.pointerType !== 'mouse' || !S.follow) return; S.px = e.clientX; S.py = e.clientY; S.lookIdle = 0; S.lastInput = performance.now(); };
  const onFollowOut = e => { if (!e.relatedTarget) S.lookIdle = LOOK_HOLD; };
  addEventListener('pointermove', onFollow, { passive: true }); document.addEventListener('mouseout', onFollowOut);

  /* slice scale: drag with inertia, snap to major ticks, wheel, keys, optional scroll-link */
  function buildTicks() {
    for (let i = 0; i < S.count; i++) {
      const t = document.createElement('div');
      t.className = 'bh-tick' + (i % 5 === 0 ? ' major' : ''); t.style.top = `${(1 - i / (S.count - 1)) * 100}%`; t.dataset.i = i;
      el.ticks.appendChild(t);
    }
    el.ticks.setAttribute('aria-valuemax', S.count);
  }
  let tickEls = null;
  const setSliceFloat = v => { S.sliceFloat = THREE.MathUtils.clamp(v, 1, S.count); S.sliceTarget = Math.round(S.sliceFloat); };
  const sliceFromY = y => { const r = el.ticks.getBoundingClientRect(); return 1 + THREE.MathUtils.clamp(1 - (y - r.top) / r.height, 0, 1) * (S.count - 1); };
  const navDown = e => {
    S.navDrag = true; el.ticks.setPointerCapture(e.pointerId); S.navVel = 0; S.navLastT = performance.now(); S.lastInput = S.navLastT;
    S.stepTarget = null;
    if (L.step) S.pend = { y: e.clientY, target: Math.round(sliceFromY(e.clientY)) };   // a click steps there; a drag (> 4 px) scrubs as before
    else setSliceFloat(sliceFromY(e.clientY));
  };
  // hover over the scale. Dock: ticks swell around the mouse. Ghost: the slice under the mouse shows through the brain
  const onHover = e => {
    if (e.pointerType !== 'mouse') return;
    const hi = sliceFromY(e.clientY) - 1;
    S.hover = S.navDrag ? -1 : Math.round(hi);
    if (L.dock) {
      el.ticks.classList.add('bh-dock');
      tickEls ??= Array.from(el.ticks.querySelectorAll('.bh-tick'));
      for (const t of tickEls) { const k = +t.dataset.i, d = Math.abs(k - hi), w = THREE.MathUtils.smoothstep(1 - d / 4, 0, 1); t.style.width = `${(k % 5 === 0 ? 18 : 12) + 30 * w}px`; }
    }
  };
  const onHoverOut = () => { S.hover = -1; el.ticks.classList.remove('bh-dock'); tickEls?.forEach(t => (t.style.width = '')); };
  el.ticks.addEventListener('pointermove', onHover); el.ticks.addEventListener('pointerleave', onHoverOut);
  const navMove = e => {
    if (S.pend) { if (Math.abs(e.clientY - S.pend.y) < 4) return; S.pend = null; }
    if (!S.navDrag) return;
    S.lastInput = performance.now();
    const now = performance.now(), dt = Math.max(now - S.navLastT, 1) / 1000, prev = S.sliceFloat;
    setSliceFloat(sliceFromY(e.clientY));
    S.navVel = THREE.MathUtils.clamp(S.navVel * 0.5 + (S.sliceFloat - prev) / dt * 0.5, -40, 40); S.navLastT = now;
  };
  const navUp = () => {
    S.navDrag = false; if (performance.now() - S.navLastT > 120) S.navVel = 0;
    if (S.pend) { S.stepTarget = THREE.MathUtils.clamp(S.pend.target, 1, S.count); S.stepFast = false; S.stepAcc = 0.046; S.pend = null; S.navVel = 0; }
  };
  const navWheel = e => { e.preventDefault(); S.navVel = 0; S.stepTarget = null; S.lastInput = performance.now(); setSliceFloat(S.sliceTarget - Math.sign(e.deltaY)); };
  const navKey = e => { S.stepTarget = null; if (e.key === 'ArrowUp') setSliceFloat(S.sliceTarget + 1); if (e.key === 'ArrowDown') setSliceFloat(S.sliceTarget - 1); };
  const reset = () => {
    S.navVel = 0; S.targetPitch = 0.21; S.lastInput = performance.now();
    if (L.step) { S.stepTarget = S.count; S.stepFast = true; S.stepAcc = 0; } else setSliceFloat(S.count);   // reset runs up the slices fast (8 ms a step)
  };
  el.ticks.addEventListener('pointerdown', navDown); el.ticks.addEventListener('pointermove', navMove);
  el.ticks.addEventListener('pointerup', navUp); el.ticks.addEventListener('pointercancel', navUp);
  el.ticks.addEventListener('wheel', navWheel, { passive: false }); el.ticks.addEventListener('keydown', navKey);
  el.reset.addEventListener('click', reset);

  let scrollP = 0;
  const onScroll = () => {
    const drv = opts.scrollDriver; if (!drv || !dims) return;
    const range = drv.offsetHeight - root.offsetHeight; if (range <= 0) return;
    const p = THREE.MathUtils.clamp(-drv.getBoundingClientRect().top / range, 0, 1);
    if (Math.abs(p - scrollP) < 1e-4) return;
    scrollP = p; S.navVel = 0; S.stepTarget = null; S.lastInput = performance.now(); setSliceFloat(S.count - p * (S.count - 1));
    root.dispatchEvent(new CustomEvent('brainhero:scroll', { detail: { progress: p } }));
  };
  if (opts.scrollDriver) addEventListener('scroll', onScroll, { passive: true });

  let lastIdx = -1;
  function updateNav() {
    const i = Math.round(S.slice) - 1; if (i === lastIdx) return; lastIdx = i;
    tickEls ??= Array.from(el.ticks.querySelectorAll('.bh-tick'));
    const pct = `${(1 - i / (S.count - 1)) * 100}%`;
    el.handle.style.top = pct; el.readout.style.top = pct;
    el.readout.innerHTML = `${i + 1}<small>/${S.count}</small>`; el.ticks.setAttribute('aria-valuenow', i + 1);
    for (const t of tickEls) { const k = +t.dataset.i; t.classList.toggle('near', Math.abs(k - i) <= 1 && k !== i); t.classList.toggle('above', k > i); }
  }
  const up = new THREE.Vector3(), pt = new THREE.Vector3();
  function updateCap(f) {
    if (f >= 0.999) { cap.visible = false; capZ = -1; cutPlane.constant = 10; return; }
    const [X, Y, Z] = dims, zf = 0.03 + f * 0.97, z = Math.min(Z - 1, Math.max(0, Math.round(zf * Z - 0.5)));
    cap.visible = true; cap.position.z = (zf - 0.5) * size.z - 0.0015;
    cap.updateWorldMatrix(true, false);
    cutPlane.setFromNormalAndCoplanarPoint(up.set(0, 0, 1).transformDirection(cap.matrixWorld).negate(), pt.setFromMatrixPosition(cap.matrixWorld));
    if (!spU) { if (z !== capZ) { fillFrame(z, capData); capTex.needsUpdate = true; capZ = z; } return; }
    // slice dots: between two neighbouring frames, drifting ±0.7 of a frame, so the anatomy slowly shifts (still with reduced motion)
    const zc = THREE.MathUtils.clamp(zf * Z - 0.5 + 0.7 * Math.sin(capTime.value * 0.9), 0, Z - 1.001), z0 = Math.floor(zc);
    spU.uMix.value = zc - z0;
    if (z0 !== capZ) { fillFrame(z0, capData); capTex.needsUpdate = true; capZ = z0; }
    if (z0 + 1 !== capZ2) { fillFrame(z0 + 1, capData2); capTex2.needsUpdate = true; capZ2 = z0 + 1; }
  }
  // ghost: the slice under the mouse on the scale, translucent; when the mouse moves on, the old one fades out (~110 ms)
  function updateGhost(dt) {
    const want = L.ghost && S.hover >= 0 && S.hover < S.count - 1 && S.hover + 1 !== Math.round(S.sliceTarget) ? S.hover : -1;
    if (want !== S.ghostIdx) {
      const [a, b] = ghost;
      if (a.idx >= 0) { b.idx = a.idx; b.a = a.a; [b.data, a.data] = [a.data, b.data]; [b.tex, a.tex] = [a.tex, b.tex]; a.m.material.uniforms.uSlice.value = a.tex; b.m.material.uniforms.uSlice.value = b.tex; b.m.position.z = a.m.position.z; b.target = 0; }
      a.idx = want; a.a = want >= 0 ? Math.max(a.a * 0.5, 0) : 0; a.target = want >= 0 ? 1 : 0;
      if (want >= 0) {
        const [X, Y, Z] = dims, f = want / (S.count - 1), zf = 0.03 + f * 0.97, z = Math.min(Z - 1, Math.max(0, Math.round(zf * Z - 0.5)));
        fillFrame(z, a.data); a.tex.needsUpdate = true; a.m.position.z = (zf - 0.5) * size.z;
      }
      S.ghostIdx = want;
    }
    for (const g of ghost) {
      g.a += (g.target - g.a) * Math.min(1, dt / (g.target ? 0.055 : 0.11));
      g.m.visible = g.idx >= 0 && g.a > 0.01;
      const u = g.m.material.uniforms; u.uOpacity.value = 0.42 * g.a; u.uSharp.value = capU.uSharp.value; u.uGrey.value = capU.uGrey.value;
    }
  }

  /* loop */
  let last = performance.now();
  const easeOut = t => 1 - (1 - t) ** 3;
  const ease = (cur, target, dt, upK, downK) => cur + (target - cur) * Math.min(1, dt * (target > cur ? upK : downK));
  let paused = false, ticked = false;   // setPaused(true) stops rendering (an off-screen copy costs nothing)
  // perf: pause when the canvas is off screen or the tab is hidden; 30 fps while nothing is touched; half the dots while dragging
  let offscreen = false;
  const stopped = () => paused || (L.perf && (offscreen || document.hidden));
  const wake = () => { if (!stopped() && ticked && !raf && !destroyed) { last = performance.now(); raf = requestAnimationFrame(tick); } };
  const io = new IntersectionObserver(es => { offscreen = !es[es.length - 1].isIntersecting; wake(); });
  io.observe(root);
  const onVis = () => wake(); document.addEventListener('visibilitychange', onVis);
  let lastDraw = 0;
  const beatAt = t => { const c = t * 0.72 - Math.floor(t * 0.72); return Math.exp(-(((c - 0.12) / 0.055) ** 2)) + 0.42 * Math.exp(-(((c - 0.28) / 0.075) ** 2)); };
  function tick(now) {
    if (destroyed) return;
    ticked = true;
    if (stopped()) { raf = 0; return; }
    const busy = S.dragging || S.navDrag || pinch || S.stepTarget != null || Math.abs(S.navVel) > 0.01 || Math.abs(S.sliceTarget - S.slice) > 0.002 || now - S.lastInput < 800 || S.intro < 3 || fx.uWaveOn.value > 0;
    if (L.perf && !busy && now - lastDraw < 32) { raf = requestAnimationFrame(tick); return; }   // 30 fps when calm
    lastDraw = now;
    // rAF's timestamp is the frame's start, so after wake() (last = performance.now() in a scroll/IO/visibility callback) it can
    // come out equal to or even before last. dt = 0 made the per-second rates below 0/0 = NaN, and NaN sticks in the eased values:
    // the dots' uniforms went NaN and only the vessels and the glass were left until a reload. Never let dt reach 0 or go negative.
    const dt = Math.min(Math.max((now - last) / 1000, 1 / 240), 0.05); last = now;

    if (S.intro < 3) {                                            // intro: points assemble, vessels grow
      S.intro += dt;
      fx.uAssemble.value = prefersReduced ? 0 : 1 - easeOut(THREE.MathUtils.clamp(S.intro / 1.6, 0, 1));
      growPlane.constant = -0.7 + (prefersReduced ? 1 : easeOut(THREE.MathUtils.clamp((S.intro - 0.35) / 2, 0, 1))) * 1.5;
    }
    S.lookIdle += dt; S.lookBlock = Math.max(0, S.lookBlock - dt);   // look at the mouse: fade in fast, hand back to the spin slowly
    const want = S.follow && !S.dragging && !S.lookBlock && S.lookIdle < LOOK_HOLD ? 1 : 0;
    S.look += (want - S.look) * Math.min(1, dt * (want ? 2.2 : 0.8));
    let lyT = 0, lpT = 0, lookW = 0;
    if (S.look > 0.001) {                                         // angles from the brain's centre on screen to the pointer
      const r = el.stage.getBoundingClientRect();
      _c.copy(tilt.position).project(camera);
      const cx = r.left + (_c.x + 1) / 2 * r.width, cy = r.top + (1 - _c.y) / 2 * r.height, D = Math.max(innerWidth, innerHeight) * 0.65;
      lyT = THREE.MathUtils.clamp(Math.atan2(S.px - cx, D), -0.8, 0.8) * S.follow;
      lpT = THREE.MathUtils.clamp(Math.atan2(S.py - cy, D) * 0.8, -0.4, 0.4) * S.follow;
    }
    if (!S.dragging) {                                            // inertia -> slow auto rotation (or turning to the mouse)
      S.idle += dt; S.vel *= Math.exp(-dt * 3.2);
      let w = S.vel + THREE.MathUtils.smoothstep(S.idle, 0.4, 2) * S.auto * (L.spin ? 1 : 0) * (1 - S.look);
      if (S.look > 0.001) {                                       // face front (yaw 0) + the look angle, the short way round
        const tgt = lyT + TAU * Math.round((S.yaw - lyT) / TAU);
        lookW = THREE.MathUtils.clamp((tgt - S.yaw) * 4, -5, 5) * S.look; w += lookW;
      }
      S.yaw += w * dt;
    }
    S.pitch += (S.targetPitch - S.pitch) * Math.min(1, dt * 6);
    S.lp += (lpT * S.look - S.lp) * Math.min(1, dt * 4);
    // breathing: when calm, slow sines (9.5-31 s) plus now and then 1-3 small twitches; never touches S.yaw, so no spin smear
    S.calm = !L.breathe || prefersReduced || S.dragging || S.look > 0.05 ? 0 : S.calm + dt;
    const bw = THREE.MathUtils.smoothstep(S.calm, 0.3, 2.1);
    S.mt += dt;
    const T2 = Math.PI * 2, t = S.mt;
    let by = 0.065 * (0.55 * Math.sin(T2 * t / 9.5) + 0.3 * Math.sin(T2 * t / 17.3 + 1.1) + 0.15 * Math.sin(T2 * t / 31 + 2.3));
    let bp = 0.05 * (0.5 * Math.sin(T2 * t / 12.7 + 0.4) + 0.35 * Math.sin(T2 * t / 23.1 + 2) + 0.15 * Math.sin(T2 * t / 29));
    S.wT += dt;
    if (bw > 0.5 && S.wT > S.wNext) { S.wT = 0; S.wNext = 3.6 + Math.random() * 5.4; S.wN = 1 + Math.floor(Math.random() * 3); const a = Math.random() * T2; S.wDir = [Math.cos(a), Math.sin(a)]; }
    const wd = 0.42 * S.wN;
    if (S.wT < wd) { const k = 0.014 * Math.sin(T2 * S.wN * S.wT / wd) * (1 - S.wT / wd) ** 2; by += k * S.wDir[0]; bp += k * S.wDir[1]; }
    rig.rotation.y = S.yaw + by * bw; tilt.rotation.x = S.pitch + S.lp + bp * bw;
    // grab zoom: while the brain is held it comes 4% closer
    S.grab += ((L.grab && S.dragging ? 1.04 : 1) - S.grab) * (1 - Math.exp(-dt / 0.14));
    if (Math.abs(S.zoomTarget - S.zoom) > 1e-4) S.zoom += (S.zoomTarget - S.zoom) * Math.min(1, dt * 12);
    camera.position.z = baseZ / (S.zoom * S.grab);
    fx.uKeep.value = L.perf && (S.dragging || pinch) ? 0.55 : 1;
    fx.uBeat.value = L.beat && !prefersReduced ? beatAt(pulse.value) * Math.min(1, S.intro / 2) : 0;

    const extra = (S.yaw - S.prevYaw) / dt - (S.dragging ? 0 : S.auto * (L.spin ? 1 : 0) * (1 - S.look)) - lookW;  // turning to the mouse is calm: no spin smear
    S.prevYaw = S.yaw;
    S.spinEnergy = ease(S.spinEnergy, Math.min(1, Math.abs(extra) / 2.2), dt, 9, 1.1);
    if (!Number.isFinite(S.spinEnergy + S.sliceEnergy + fx.uSpin.value)) { S.spinEnergy = S.sliceEnergy = fx.uSpin.value = 0; S.prevYaw = S.yaw; S.prevSlice = S.slice; }  // heal, never stay broken
    fx.uSpinEnergy.value = THREE.MathUtils.smoothstep(S.spinEnergy, 0, 1);
    fx.uSpin.value = ease(fx.uSpin.value, THREE.MathUtils.clamp(extra / 3, -1, 1), dt, 8, 2.5);
    fx.uTime.value += dt; pulse.value += dt;
    S.pointerIdle += dt;
    if (!prefersReduced) capTime.value += dt;
    if (fx.uWaveOn.value) { fx.uFront.value += dt * WAVE_SPEED; if (fx.uFront.value > fx.uWaveMax.value + 90) fx.uWaveOn.value = 0; }
    // slice dots part under the mouse only (a finger on the brain turns it; a tap sends the wave instead)
    capPtr.value = ease(capPtr.value, prefersReduced || !S.mouse ? 0 : S.pointerOn * (S.pointerIdle < 0.6 ? 1 : 0), dt, 7, 0.9);
    fx.uPointerStrength.value = ease(fx.uPointerStrength.value, !S.mouse ? 0 : S.pointerOn * (S.pointerIdle < 0.5 ? 1 : 0), dt, 10, 1.6);
    fx.uFocusDepth.value = camera.position.distanceTo(tilt.position) * Math.cos(S.pitch * 0.3);

    if (!S.navDrag && Math.abs(S.navVel) > 0.01) {                // scale inertia + snap to major ticks
      S.sliceFloat = THREE.MathUtils.clamp(S.sliceFloat + S.navVel * dt, 1, S.count);
      S.navVel *= Math.exp(-dt * 5);
      if (Math.abs(S.navVel) < 2.5) {
        S.navVel = 0;
        const i = S.sliceFloat - 1, major = Math.round(i / 5) * 5;
        S.sliceFloat = Math.abs(major - i) < 1.2 && major < S.count ? major + 1 : Math.round(S.sliceFloat);
      }
      S.sliceTarget = Math.round(S.sliceFloat);
    }
    if (S.stepTarget != null) {                                    // a click on the scale walks there a slice at a time
      const per = S.stepFast ? 0.008 : 0.046;
      S.stepAcc += dt;
      while (S.stepAcc >= per && S.sliceTarget !== S.stepTarget) { S.sliceTarget += Math.sign(S.stepTarget - S.sliceTarget); S.stepAcc -= per; }
      S.sliceFloat = S.sliceTarget;
      if (S.sliceTarget === S.stepTarget) S.stepTarget = null;
    }
    S.slice += (S.sliceTarget - S.slice) * Math.min(1, dt * (S.stepTarget != null ? 28 : 10));
    if (Math.abs(S.sliceTarget - S.slice) < 0.002) S.slice = S.sliceTarget;
    const sv = (S.slice - S.prevSlice) / dt; S.prevSlice = S.slice;
    S.sliceEnergy = ease(S.sliceEnergy, Math.min(1, Math.abs(sv) / 25), dt, 10, 1.3);
    // the old scroll kick (dots by the cut flare and jump across it for ~1 s) made the cut's outline grow or vanish a second
    // after scrolling stopped; with the slice drawn as dots it stays off, so the outline holds still
    fx.uSliceEnergy.value = L.dotSlice ? 0 : THREE.MathUtils.smoothstep(S.sliceEnergy, 0, 1); fx.uSliceVel.value = sv;
    const f = (S.slice - 1) / (S.count - 1), clipZ = f >= 0.999 ? 10 : (-0.47 + f * 0.97) * size.z;
    for (const u of layers) u.uClipZ.value = clipZ;
    shellU.uClipZ.value = clipZ; shellU.uOpacity.value = C.shellOpacity * (renderer._bhG ?? 1) * (1 - fx.uAssemble.value);
    if (L.tilt) {   // lean the brain towards the viewer while it is cut, so the slice faces you instead of lying edge-on
      const tgt = f < 0.999 ? 0.36 * THREE.MathUtils.smoothstep((S.count - S.slice) / 4, 0, 1) : 0;
      S.cutTilt = (S.cutTilt || 0) + (tgt - (S.cutTilt || 0)) * (prefersReduced ? 1 : Math.min(1, dt * 2.2));   // reduced motion: no easing, it just is
      tilt.rotation.x += S.cutTilt;
    }
    updateCap(f); updateNav(); updateGhost(dt);

    dust.rotation.y += dt * 0.02; dust.position.copy(tilt.position);
    draw();
    raf = requestAnimationFrame(tick);
  }

  init().catch(err => { console.error(err); el.loader.textContent = 'Не удалось загрузить МРТ'; });

  return {
    setSlice: n => setSliceFloat(n),
    reset,
    // hand the view over to another copy, so two mounts read as one brain
    getView: () => ({ yaw: S.yaw, pitch: S.pitch, targetPitch: S.targetPitch, vel: S.vel, zoom: S.zoomTarget }),
    setView(v) { if (!v) return; S.yaw = S.prevYaw = v.yaw; S.pitch = v.pitch; S.targetPitch = v.targetPitch; S.vel = v.vel || 0; S.idle = 2; },
    resetZoom(smooth) { S.zoomTarget = 1; if (!smooth) { S.zoom = 1; camera.position.z = baseZ; } },
    // scale the dots live (a page transition that resizes the brain keeps them in step); 1 = normal
    setDot(k) { dotMul = k > 0 ? k : 1; for (const u of layers) u.uPixelRatio.value = renderer.getPixelRatio() * (renderer._bhK || 1) * dotMul; fitSliceDots(); },
    // the numbers resize() uses, so a page transition can match two layouts exactly
    getLook() { return { k: renderer._bhK || 1, fit: parseFloat(getComputedStyle(root).getPropertyValue('--brain-fit')) || 1 }; },
    setPaused(v) { paused = !!v; wake(); },
    // a page's own slice scale: show slice n (1..count) as a ghost through the brain while the mouse is over it; null hides it
    setGhost(n) { S.hover = n == null || !dims ? -1 : Math.round(THREE.MathUtils.clamp(n, 1, S.count)) - 1; },
    destroy() {
      destroyed = true; cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); document.removeEventListener('visibilitychange', onVis); removeEventListener('scroll', onScroll);
      removeEventListener('pointermove', onFollow); document.removeEventListener('mouseout', onFollowOut);
      dotsRT?.dispose(); fx.uWaveVol.value?.dispose(); waveTex?.dispose(); renderer.dispose(); root.innerHTML = ''; root.classList.remove('bh');
    },
  };
}
