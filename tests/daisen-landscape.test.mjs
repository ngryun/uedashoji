import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from '../lib/three.module.js';
import { terrainHeight, DAISEN_VIEW, createBowlerHatDecal, createGrassTuftGeometry, createDaisenLandscape } from '../daisen-landscape.js';

test('bank joins the pond edge gently without tall terrain obscuring the mountain', () => {
  assert.ok(terrainHeight(27, 5) <= 0.04);
  assert.ok(Math.abs(terrainHeight(27.001, 5) - terrainHeight(27, 5)) < 0.001);
  for (let x = 27; x <= 500; x += 2) for (let z = -250; z <= 50; z += 10) {
    const height = terrainHeight(x, z);
    assert.ok(Number.isFinite(height) && height >= 0 && height < 1.3);
  }
});

test('remastered wide panorama covers over 180 degrees with upright high-resolution pixels', () => {
  assert.ok(DAISEN_VIEW.horizontalAngle >= Math.PI, 'covers the full eastern hemisphere without edge clamping');
  assert.equal(DAISEN_VIEW.cropBottom, 0);
  assert.equal(DAISEN_VIEW.cropHeight, 1);
  assert.ok(DAISEN_VIEW.imageAspect > 3.2);
  // 1F·2F에서 산 정상이 자연스러운 고각(12~18°)에 놓이고 수반에도 거꾸로 비친다.
  const verticalScale = DAISEN_VIEW.horizontalAngle * DAISEN_VIEW.cropHeight / DAISEN_VIEW.imageAspect;
  const summitElevation = DAISEN_VIEW.horizon + 0.37 * verticalScale;
  assert.ok(summitElevation > 0.21 && summitElevation < 0.32, `summit elevation=${summitElevation}`);

  // 실제 backdrop.jpg가 3840px급 정방향(EXIF 회전 없음) 와이드 이미지인지 검증한다.
  const buf = readFileSync(new URL('../assets/backdrop.jpg', import.meta.url));
  assert.equal(buf[0], 0xff); assert.equal(buf[1], 0xd8);
  let i = 2, w = 0, h = 0;
  while (i < buf.length - 1) {
    if (buf[i] !== 0xff) { i++; continue; }
    let m = buf[i + 1];
    while (m === 0xff && i + 2 < buf.length) { i++; m = buf[i + 1]; }
    i += 2;
    if (m === 0xd8 || m === 0xd9 || (m >= 0xd0 && m <= 0xd7) || m === 0x01 || m === 0xda) {
      if (m === 0xda) break;
      continue;
    }
    const len = buf.readUInt16BE(i);
    if (m === 0xc0 || m === 0xc1 || m === 0xc2) {
      h = buf.readUInt16BE(i + 3); w = buf.readUInt16BE(i + 5); break;
    }
    i += len;
  }
  assert.ok(w >= 3200 && w / h > 3.2, `expected wide high-res backdrop.jpg, got ${w}x${h}`);
});

test('observatory bowler hat decal renders after window glass as a transparent silhouette', () => {
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: () => ({
      width: 0, height: 0,
      getContext: () => ({
        clearRect() {}, beginPath() {}, moveTo() {}, bezierCurveTo() {}, closePath() {}, fill() {},
      }),
    }),
  };
  try {
    const hat = createBowlerHatDecal();
    assert.equal(hat.name, 'ueda-bowler-hat');
    assert.ok(hat.renderOrder > 0, 'must draw after the window glass pane');
    assert.equal(hat.material.transparent, true);
    assert.equal(hat.material.depthWrite, false);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('curved multi-blade grass tuft keeps roots at ground level and normals pointing skyward', () => {
  const geo = createGrassTuftGeometry();
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const tipAttr = geo.getAttribute('bladeTip');
  assert.equal(pos.count, 7 * 7, '7 curved multi-segment blades per tuft');
  assert.equal(geo.index.count, 7 * 5 * 3, '5 triangles per curved blade');
  let roots = 0, tips = 0;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i), ny = norm.getY(i), t = tipAttr.getX(i);
    assert.ok(y >= -1e-6 && y < 0.45, `unexpected blade height y=${y}`);
    assert.ok(ny > 0.85, `blade normal must stay skyward to avoid dark backfaces, got ny=${ny}`);
    if (t === 0) { assert.equal(y, 0); roots++; }
    if (t === 1) { assert.ok(y > 0.18); tips++; }
  }
  assert.equal(roots, 14);
  assert.equal(tips, 7);
});

test('landscape weather sync toggles rain and snow particles and compiles seasonal shaders', () => {
  const prevDoc = globalThis.document, prevWin = globalThis.window;
  globalThis.document = {
    hidden: false,
    createElementNS: () => ({ addEventListener() {}, removeEventListener() {} }),
    createElement: () => ({
      width: 0, height: 0,
      getContext: () => ({
        fillRect() {}, beginPath() {}, arc() {}, fill() {}, moveTo() {}, lineTo() {}, stroke() {},
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData() {},
      }),
    }),
  };
  globalThis.window = { matchMedia: () => ({ matches: false }) };
  try {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const level = { value: 2 };
    const landscape = createDaisenLandscape({ scene, camera, zEnd: -97, mobile: false, graphicsLevel: level });
    landscape.update(0.016, true);
    assert.equal(landscape.precipitation.visible, false, 'clear weather draws zero precipitation particles');

    landscape.setWeather({ snowLine: 0.9, frostMix: 0.8, snowIntensity: 0.75, rainIntensity: 0, windFactor: 1.3, daylight: 0.85 });
    landscape.update(0.016, true);
    assert.equal(landscape.precipitation.visible, true);

    level.value = 0;
    landscape.update(0.016, true);
    assert.equal(landscape.precipitation.visible, false, 'low graphics disables precipitation particles');

    const bank = landscape.group.children.find(m => m.name === 'daisen-low-bank');
    const grass = landscape.group.children.find(m => m.name === 'daisen-wind-grass');
    const s1 = { ...THREE.ShaderLib.standard, uniforms: {} };
    bank.material.onBeforeCompile(s1);
    assert.ok(s1.fragmentShader.includes('uAutumnMix') && s1.fragmentShader.includes('uFrostMix'));
    const s2 = { ...THREE.ShaderLib.standard, uniforms: {} };
    grass.material.onBeforeCompile(s2);
    assert.ok(s2.fragmentShader.includes('autumnReed') && s2.fragmentShader.includes('winterReed'));
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});
