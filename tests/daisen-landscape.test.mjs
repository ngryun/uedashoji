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

function withLandscape(check, { mobile = false, zEnd = -97 } = {}) {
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
  const reducedMotion = { matches: false };
  globalThis.window = { matchMedia: () => reducedMotion };
  try {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const level = { value: 2 };
    const landscape = createDaisenLandscape({ scene, camera, zEnd, mobile, graphicsLevel: level });
    check(landscape, level, reducedMotion);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
}

test('rain and snow render before glass, overlap during transitions and stop at lower quality or reduced motion', () => {
  withLandscape((landscape, level, reducedMotion) => {
    const { precipitation } = landscape;
    const rain = precipitation.getObjectByName('daisen-rain');
    const snow = precipitation.getObjectByName('daisen-snow');
    for (const layer of [rain, snow]) {
      assert.ok(layer.renderOrder < 0, 'transparent drops must precede the window pane at renderOrder 0');
      assert.ok(layer.material.transparent && !layer.material.depthWrite);
    }
    landscape.update(0.016);
    assert.equal(precipitation.visible, false);
    landscape.setWeather({ snowIntensity: 0.75 });
    landscape.update(0.016);
    assert.ok(precipitation.visible && snow.visible && !rain.visible);
    landscape.setWeather({ rainIntensity: 0.45, snowIntensity: 0.3 });
    landscape.update(0.016);
    assert.ok(snow.visible && rain.visible);
    assert.equal(rain.material.uniforms.intensity.value, 0.45);
    assert.equal(snow.material.uniforms.intensity.value, 0.3);
    const fullCount = rain.count;
    landscape.setWeather({ rainIntensity: 0.8 });
    level.value = 1;
    landscape.update(0.016);
    assert.ok(!snow.visible && rain.visible && rain.count > 0 && rain.count < fullCount);
    level.value = 0;
    landscape.update(0.016);
    assert.equal(precipitation.visible, false);
    level.value = 2;
    reducedMotion.matches = true;
    landscape.update(0.016);
    assert.equal(precipitation.visible, false);
    reducedMotion.matches = false;
    landscape.update(0.016);
    assert.equal(rain.count, fullCount);
  });
});

test('rain impacts follow the pool extent and clock while snow follows the changing wind', () => {
  withLandscape(({ precipitation, sky, water, setWeather, update }) => {
    const rain = precipitation.getObjectByName('daisen-rain').material.uniforms;
    const snow = precipitation.getObjectByName('daisen-snow').material.uniforms;
    const pool = water.material.uniforms;
    const bounds = new THREE.Box3().setFromObject(water);
    assert.ok(Math.abs(rain.poolBounds.value.x - bounds.min.z) < 1e-5);
    assert.ok(Math.abs(rain.poolBounds.value.y - bounds.max.z) < 1e-5);
    assert.equal(rain.time, pool.time);
    assert.equal(rain.intensity, pool.uRain);
    assert.equal(snow.time, pool.time);
    assert.equal(snow.windTime, sky.material.uniforms.windTime);
    assert.equal(snow.uWind, sky.material.uniforms.uWind);
    assert.equal(snow.uWind, rain.uWind);

    setWeather({ rainIntensity: 0.7, snowIntensity: 0.2, windFactor: 2 });
    update(1);
    setWeather({ rainIntensity: 0.3, snowIntensity: 0.6, windFactor: 0.5 });
    update(0.5);
    assert.equal(rain.time.value, 1.5);
    assert.equal(rain.intensity.value, 0.3);
    assert.equal(snow.intensity.value, 0.6);
    assert.equal(snow.uWind.value, 0.5);
    assert.equal(snow.windTime.value, 2.25);
  }, { zEnd: -137 });
});

function checkCoverage(layer, attrName) {
  const attr = layer.geometry.getAttribute(attrName);
  const points = Array.from({ length: attr.count }, (_, i) =>
    new THREE.Vector2(attr.getX(i), attrName === 'gridCell' ? attr.getY(i) : attr.getZ(i)));
  if (attrName === 'gridCell') {
    const cells = new Set(points.slice(0, layer.count).map(p => `${p.x},${p.y}`));
    assert.equal(cells.size, layer.count, 'each active rain cell must have a distinct impact point');
  }
  // 전체 분포의 범위를 기준으로 실제 그리는 부분이 한쪽에 몰리지 않는지 확인한다.
  const bounds = new THREE.Box2().setFromPoints(points);
  const bins = Array(16).fill(0);
  const bin = v => Math.min(3, Math.floor(v * 4));
  const uv = new THREE.Vector2();
  for (let i = 0; i < layer.count; i++) {
    bounds.getParameter(points[i], uv);
    bins[bin(uv.x) + 4 * bin(uv.y)]++;
  }
  const mean = layer.count / bins.length;
  assert.ok(bins.every(n => n > mean * 0.45 && n < mean * 1.6), `${layer.name} distribution: ${bins}`);
}

test('quality changes preserve rain cells and snow seeds across the full view on desktop and mobile', () => {
  for (const mobile of [false, true]) {
    withLandscape(({ precipitation, setWeather, update }, level) => {
      setWeather({ rainIntensity: 0.8, snowIntensity: 0.6 });
      update(0);
      for (const [name, attrName] of [['daisen-rain', 'gridCell'], ['daisen-snow', 'seed']]) {
        const layer = precipitation.getObjectByName(name);
        const initial = layer.geometry.getAttribute(attrName).array.slice();
        const fullCount = layer.count;
        checkCoverage(layer, attrName);
        level.value = 1;
        update(0);
        assert.ok(layer.visible && layer.count > 0 && layer.count < fullCount);
        assert.deepEqual(layer.geometry.getAttribute(attrName).array, initial);
        checkCoverage(layer, attrName);
        level.value = 2;
        update(0);
        assert.equal(layer.count, fullCount);
        assert.deepEqual(layer.geometry.getAttribute(attrName).array, initial);
      }
    }, { mobile });
  }
});

test('wind changes do not move the clouds retroactively and the reflection uses the same sky and fog', () => {
  withLandscape((landscape, level, reducedMotion) => {
    const sky = landscape.sky.material.uniforms;
    const pool = landscape.water.material.uniforms;
    assert.equal(pool.windTime, sky.windTime);
    assert.equal(pool.uFog, sky.uFog);
    landscape.update(120);
    landscape.setWeather({ windFactor: 2, fogIntensity: 0.65 });
    landscape.update(0.25);
    assert.equal(sky.windTime.value, 120.5);
    assert.equal(pool.time.value, 120.25);
    assert.equal(pool.uFog.value, 0.65);
    landscape.update(3, false);
    document.hidden = true;
    landscape.update(3);
    document.hidden = false;
    reducedMotion.matches = true;
    landscape.update(3);
    assert.equal(sky.windTime.value, 120.5);
    assert.equal(pool.time.value, 120.25);
  });
});

test('the field and grass share the seasonal lighting and shader uniforms', () => {
  withLandscape(landscape => {
    const bank = landscape.group.children.find(m => m.name === 'daisen-low-bank');
    const grass = landscape.group.children.find(m => m.name === 'daisen-wind-grass');
    const s1 = { ...THREE.ShaderLib.standard, uniforms: {} };
    bank.material.onBeforeCompile(s1);
    assert.ok(s1.fragmentShader.includes('uAutumnMix') && s1.fragmentShader.includes('uFrostMix'));
    const s2 = { ...THREE.ShaderLib.standard, uniforms: {} };
    grass.material.onBeforeCompile(s2);
    assert.ok(s2.fragmentShader.includes('autumnReed') && s2.fragmentShader.includes('winterReed'));
    assert.equal(s1.uniforms.fieldLight, s2.uniforms.fieldLight);
    assert.equal(s1.uniforms.windTime, s2.uniforms.windTime);
    landscape.setWeather({ daylight: 0 });
    assert.ok(s1.uniforms.fieldLight.value.g < 0.1);
  });
});
