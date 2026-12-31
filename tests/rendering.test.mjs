// 그리는 양을 줄이는 장치들(구조물 병합, 그리는 순서, 액자 묶음, 사진 올리기)이 화면을 바꾸지 않는지 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../lib/three.module.js';

const main = readFileSync(new URL('../main.js', import.meta.url), 'utf8');
const between = (from, to) => {
  const start = main.indexOf(from), end = main.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `main.js에서 구간을 찾지 못함: ${from}`);
  return main.slice(start, end);
};

test('fixed structure is merged by material in place, and marked or lone meshes are left as they are', () => {
  const kept = new THREE.PlaneGeometry(1, 1);
  const context = vm.createContext({ THREE, sharedGeometries: new Set([kept]) });
  vm.runInContext(between('function mergeStaticMeshes(parent)', '/* ═══════════════════ 작품(액자)'), context);
  const wall = new THREE.MeshStandardMaterial(), wood = new THREE.MeshStandardMaterial();
  const sign = new THREE.MeshBasicMaterial();
  const parent = new THREE.Group();
  const add = (mesh, x, change = () => {}) => {
    mesh.position.set(x, 1, -2); mesh.rotation.y = Math.PI / 2; change(mesh); parent.add(mesh); return mesh;
  };
  const disposed = [];
  const box = () => {
    const geometry = new THREE.BoxGeometry(1, 2, 3);
    geometry.addEventListener('dispose', () => disposed.push(geometry));
    return geometry;
  };
  kept.addEventListener('dispose', () => disposed.push(kept));
  const walls = [add(new THREE.Mesh(box(), wall), 0), add(new THREE.Mesh(box(), wall), 5),
    add(new THREE.Mesh(kept, wall), 9)];
  const expected = new THREE.Box3();
  for (const mesh of walls) expected.union(new THREE.Box3().setFromObject(mesh));
  const triangles = walls.reduce((sum, mesh) => sum + mesh.geometry.index.count / 3, 0);
  const later = add(new THREE.Mesh(box(), wall), 20, mesh => { mesh.renderOrder = 5; });
  const moving = add(new THREE.Mesh(box(), wall), 30, mesh => { mesh.userData.dynamic = true; });
  const lone = add(new THREE.Mesh(box(), wood), 40);
  const instanced = add(new THREE.InstancedMesh(box(), sign, 4), 50);
  const group = add(new THREE.Group(), 60);

  context.mergeStaticMeshes(parent);

  const merged = parent.children.filter(child => child.name === 'merged-static');
  assert.equal(merged.length, 1);
  assert.equal(merged[0].material, wall);
  assert.equal(merged[0].geometry.index.count / 3, triangles);
  // 합친 메시는 원점에 놓이고, 꼭짓점이 원래 놓여 있던 자리(회전 포함)를 그대로 갖는다.
  const box3 = new THREE.Box3().setFromObject(merged[0]);
  for (const axis of ['x', 'y', 'z']) {
    assert.ok(Math.abs(box3.min[axis] - expected.min[axis]) < 1e-5 && Math.abs(box3.max[axis] - expected.max[axis]) < 1e-5, axis);
  }
  // 면의 방향도 함께 돌린다: y축으로 90° 돌린 상자의 +x 면은 -z를 향한다.
  const normal = merged[0].geometry.attributes.normal;
  assert.deepEqual([normal.getX(0), normal.getY(0), normal.getZ(0)].map(v => Math.round(v) + 0), [0, 0, -1]);
  for (const mesh of walls) assert.equal(mesh.parent, null);
  // 그리는 순서가 다른 면, 따로 움직일 면, 혼자인 재질, 인스턴스 묶음, 그룹은 그대로 남는다.
  for (const mesh of [later, moving, lone, instanced, group]) assert.equal(mesh.parent, parent);
  assert.equal(moving.matrixAutoUpdate, true, 'a mesh marked dynamic can still be moved');
  assert.equal(lone.matrixAutoUpdate, false, 'a fixed mesh no longer recomputes its matrix every frame');
  assert.ok(Math.abs(lone.matrix.elements[12] - 40) < 1e-9);
  // 다른 곳에서도 쓰는 지오메트리는 지우지 않는다.
  assert.equal(disposed.length, 2);
  assert.ok(!disposed.includes(kept));
});

test('surfaces that hide others are drawn first, and surfaces that end up hidden are drawn last', () => {
  const order = vm.runInNewContext(`${between('const DRAW_FLOOR_DIVIDE', 'const NEAR_VIDEO')}
    ({ DRAW_FLOOR_DIVIDE, DRAW_OCCLUDERS, DRAW_AFTER_INTERIOR, DRAW_FLOORS, DRAW_HIDDEN_SLAB, DRAW_OUTDOORS })`);
  // 층을 가르는 면 → 칸막이 → 실내(0)·바닥 그림자(1~3) → 외벽·액자 → 바닥 → 슬래브 → 창밖 풍경
  const sequence = [order.DRAW_FLOOR_DIVIDE, order.DRAW_OCCLUDERS, 0, 3, order.DRAW_AFTER_INTERIOR,
    order.DRAW_FLOORS, order.DRAW_HIDDEN_SLAB, order.DRAW_OUTDOORS];
  for (let i = 1; i < sequence.length; i++) assert.ok(sequence[i - 1] < sequence[i], JSON.stringify(sequence));
  // 창밖 풍경 모듈은 같은 값을 따로 적어 두고 있다.
  const landscape = readFileSync(new URL('../daisen-landscape.js', import.meta.url), 'utf8');
  assert.ok(landscape.includes(`mesh.renderOrder = ${order.DRAW_OUTDOORS};`));
});

test('each room draws all its frames and wall shadows as two instanced meshes that follow the photos', () => {
  const frameGeo = new THREE.BoxGeometry(1, 1, 1), shadowGeo = new THREE.PlaneGeometry(1, 1);
  const context = vm.createContext({ THREE, frameGeo, shadowGeo, DRAW_AFTER_INTERIOR: 5,
    frameMat: new THREE.MeshStandardMaterial(), shadowMat: new THREE.MeshBasicMaterial() });
  vm.runInContext(between('function createFrameSet(count)', 'function fitArtworkToAspect'), context);
  const set = context.createFrameSet(3);
  assert.equal(set.frames.count, 0);
  assert.ok(set.frames.userData.dynamic && set.shadows.userData.dynamic, 'never merged into the fixed structure');
  const art = { frameSet: set, frameIndex: 1, w: 1.2, h: 0.8, border: 0.05, group: new THREE.Group() };
  set.frames.count = set.shadows.count = 3;
  art.group.position.set(-7.9, 1.6, -20); art.group.rotation.y = Math.PI / 2;   // 서쪽 벽에 걸려 동쪽을 본다
  context.syncFrame(art);
  const matrix = new THREE.Matrix4(), corner = new THREE.Vector3();
  const size = mesh => {
    mesh.getMatrixAt(1, matrix);
    const box = new THREE.Box3();
    for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) {
      box.expandByPoint(corner.set(x, y, mesh === set.shadows ? 0 : z).applyMatrix4(matrix));
    }
    return { box, size: box.getSize(new THREE.Vector3()) };
  };
  const frame = size(set.frames);
  // 액자는 사진보다 테두리만큼 크고, 벽에서 5.5cm 튀어나온다.
  assert.ok(Math.abs(frame.size.z - 1.3) < 1e-6 && Math.abs(frame.size.y - 0.9) < 1e-6 && Math.abs(frame.size.x - 0.055) < 1e-6);
  assert.ok(Math.abs(frame.box.min.x - (-7.9 + 0.0005)) < 1e-6);
  const shadow = size(set.shadows);
  assert.ok(Math.abs(shadow.size.z - 1.3 * 1.45) < 1e-6 && Math.abs(shadow.box.min.x - (-7.9 + 0.004)) < 1e-6);
  // 멀어져 숨긴 작품은 액자와 그림자도 사라진다.
  const version = set.frames.instanceMatrix.version;
  context.setArtVisible(art, false);
  assert.equal(size(set.frames).size.length(), 0);
  assert.equal(size(set.shadows).size.length(), 0);
  assert.ok(set.frames.instanceMatrix.version > version);
  context.setArtVisible(art, false);
  assert.equal(set.frames.instanceMatrix.version, version + 1, 'an unchanged photo is not uploaded again');
  context.setArtVisible(art, true);
  assert.ok(Math.abs(size(set.frames).size.z - 1.3) < 1e-6);
});

function photoLoader() {
  const images = [], canvases = [];
  class Image {
    constructor() { this.width = this.naturalWidth = 1024; this.height = this.naturalHeight = 768; images.push(this); }
    set src(value) { this.source = value; if (!value) this.failDecode?.(new Error('cleared')); }
    decode() { return new Promise((resolve, reject) => { this.finishDecode = resolve; this.failDecode = reject; }); }
  }
  const canvas = () => {
    const c = { width: 0, height: 0, drawn: 0,
      getContext: () => ({ fillRect() {}, strokeRect() {}, fillText() {}, drawImage() { c.drawn++; } }) };
    canvases.push(c);
    return c;
  };
  const context = vm.createContext({ Image, document: { createElement: canvas }, MAX_TEX: 768, IS_TOUCH: false, Math, Promise, String,
    performance: { now: () => 0 }, setTimeout: () => 1, clearTimeout() {},
    THREE: { SRGBColorSpace: 'srgb', CanvasTexture: class { constructor(image) { this.image = image; } dispose() { this.disposed = true; } } },
    fitArtworkToAspect(art, aspect) { art.pw = 1.2; art.ph = 1.2 / aspect; } });
  vm.runInContext(`${between('const loadQueue = [];', '// 영상 재생 리소스만 해제')}
    var loader = { setDetailTarget, loadQueue, finishQueue, pumpLoads, finishLoads, active: () => activeLoads };`, context);
  const art = name => ({ name, item: { thumb: `${name}.jpg` }, wanted: true, loaded: false, loading: false, queued: true,
    isVideo: false, matPad: 0.1, dayLabel: 'Day 1', idxInDay: 1, tex: null,
    plane: { material: { map: null, needsUpdate: false } } });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  return { ...context.loader, images, canvases, art, settle };
}

test('wall photos are decoded before they are composed, then go to the GPU one per frame', async () => {
  const loader = photoLoader();
  const arts = ['a', 'b', 'c'].map(loader.art);
  loader.loadQueue.push(...arts); loader.pumpLoads();
  assert.equal(loader.images.length, 3);
  for (const image of loader.images) image.onload();
  await loader.settle();
  assert.equal(loader.canvases.length, 0, 'nothing is drawn while the browser is still decoding');
  for (const image of loader.images) image.finishDecode();
  await loader.settle();
  assert.equal(loader.canvases.length, 0, 'decoded photos wait for a frame');
  assert.equal(loader.active(), 3);
  loader.finishLoads(1);
  assert.deepEqual(arts.map(art => art.loaded), [true, false, false]);
  assert.equal(loader.active(), 2);
  loader.finishLoads(Infinity);
  assert.deepEqual(arts.map(art => art.loaded), [true, true, true]);
  assert.equal(loader.active(), 0);
  // 합성 캔버스는 GPU에 올라간 뒤 비운다.
  const { tex } = arts[0];
  assert.equal(arts[0].plane.material.map, tex);
  assert.ok(tex.image.width > 0 && tex.image.drawn === 1);
  tex.onUpdate();
  assert.deepEqual([tex.image.width, tex.image.height, tex.onUpdate], [0, 0, null]);
});

test('a photo walked away from while decoding frees its slot and is never composed', async () => {
  const loader = photoLoader();
  const [gone, next] = ['gone', 'next'].map(loader.art);
  loader.loadQueue.push(gone); loader.pumpLoads();
  loader.images[0].onload();
  gone.cancelLoad();
  assert.equal(loader.active(), 0);
  await loader.settle();
  loader.finishLoads(Infinity);
  assert.equal(gone.loaded, false); assert.equal(loader.canvases.length, 0);
  // 브라우저가 decode()를 지원하지 않거나 실패해도 예전처럼 그 자리에서 합성한다.
  loader.loadQueue.push(next); loader.pumpLoads();
  loader.images[1].onload(); loader.images[1].failDecode(new Error('unsupported'));
  await loader.settle();
  loader.finishLoads(1);
  assert.equal(next.loaded, true);
});

test('a sustained close view upgrades only one photo and restores its thumbnail on departure or failure', async () => {
  const loader = photoLoader();
  const art = loader.art('thumb');
  art.item.file = 'large.jpg';
  loader.loadQueue.push(art); loader.pumpLoads();
  const finish = async image => {
    image.onload(); image.finishDecode(); await loader.settle(); loader.finishLoads(1);
  };
  await finish(loader.images[0]);
  const thumb = art.tex;
  loader.setDetailTarget(art, 0);
  assert.equal(loader.loadQueue.length, 0);
  loader.setDetailTarget(art, 400); loader.pumpLoads();
  assert.equal(loader.images[1].source, 'large.jpg');
  assert.equal(art.plane.material.map, thumb);
  await finish(loader.images[1]);
  const detail = art.detailTex;
  assert.equal(art.plane.material.map, detail);
  assert.ok(detail.image.width > thumb.image.width);
  loader.setDetailTarget(null, 800);
  assert.equal(detail.disposed, true);
  assert.equal(art.plane.material.map, thumb);
  loader.setDetailTarget(art, 1200);
  loader.setDetailTarget(art, 1600); loader.pumpLoads();
  loader.images[2].onerror();
  assert.equal(art.plane.material.map, thumb);
  assert.ok(art.loaded);
  loader.setDetailTarget(art, 2000);
  assert.equal(loader.loadQueue.length, 0, 'failed detail request backs off');
  loader.setDetailTarget(art, 12000); loader.pumpLoads();
  loader.images[3].onload();
  loader.setDetailTarget(null, 12400);
  await loader.settle();
  loader.finishLoads(Infinity);
  assert.equal(loader.active(), 0);
  assert.equal(art.plane.material.map, thumb);
});

function jpegDisplayDims(buffer) {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  let i = 2, sofW = 0, sofH = 0, orient = 1;
  while (i < buffer.length - 1) {
    if (buffer[i] !== 0xff) { i++; continue; }
    let marker = buffer[i + 1];
    while (marker === 0xff && i + 2 < buffer.length) { i++; marker = buffer[i + 1]; }
    i += 2;
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;
    if (marker === 0xda) break;
    const len = buffer.readUInt16BE(i);
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      sofH = buffer.readUInt16BE(i + 3);
      sofW = buffer.readUInt16BE(i + 5);
    } else if (marker === 0xe1 && buffer.toString('ascii', i + 2, i + 8) === 'Exif\0\0') {
      const tiff = i + 8;
      const le = buffer.toString('ascii', tiff, tiff + 2) === 'II';
      const u16 = off => le ? buffer.readUInt16LE(off) : buffer.readUInt16BE(off);
      const u32 = off => le ? buffer.readUInt32LE(off) : buffer.readUInt32BE(off);
      const ifd = tiff + u32(tiff + 4);
      if (ifd + 2 <= i + len) {
        const count = u16(ifd);
        for (let k = 0; k < count; k++) {
          const ent = ifd + 2 + k * 12;
          if (ent + 12 > i + len) break;
          if (u16(ent) === 0x0112) { orient = u16(ent + 8); break; }
        }
      }
    }
    i += len;
  }
  return orient >= 5 && orient <= 8 ? [sofH, sofW] : [sofW, sofH];
}

test('manifest photo dimensions honor EXIF orientation so portrait frames never pop from landscape', () => {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  let photos = 0, portraits = 0;
  for (const item of manifest.items) {
    if (item.type !== 'photo') continue;
    photos++;
    if (item.w < item.h) portraits++;
    const rel = item.file.split('?')[0];
    const [w, h] = jpegDisplayDims(readFileSync(new URL(`../${rel}`, import.meta.url)));
    assert.deepEqual([item.w, item.h], [w, h], `${rel} manifest (${item.w}x${item.h}) != EXIF display (${w}x${h})`);
  }
  assert.ok(photos > 200 && portraits >= 50, `expected EXIF portrait photos to be recorded, got ${portraits}/${photos}`);
});

test('museum-proportioned frames balance across walls without last-wall crushing and sit flush on walls', () => {
  const sizing = vm.runInNewContext(`${between('const PHOTO_MAX_DIM', 'const MAX_TEX')}
    ({ PHOTO_MAX_DIM, PHOTO_MAT_PAD, PHOTO_BORDER, PHOTO_GAP, photoOuterWidth, widthNeedOf, partitionItemsByWall })`);
  // 4:3 가로 액자 외곽은 ~1.18m, 세로 사진은 가로보다 좁은 슬롯 폭을 배정받는다.
  const landOuter = sizing.photoOuterWidth(4 / 3);
  const portOuter = sizing.photoOuterWidth(3 / 4);
  assert.ok(landOuter > 1.1 && landOuter < 1.25, `unexpected landscape outer width: ${landOuter}`);
  assert.ok(portOuter < landOuter);
  assert.ok(sizing.widthNeedOf({ type: 'photo', w: 1200, h: 1600 }) < sizing.widthNeedOf({ type: 'photo', w: 1600, h: 1200 }));

  // Day 2처럼 마지막 동쪽 벽이 짧은 방에서도 순서 유지 + 모든 벽 압축 없음(scale >= 1)을 만족한다.
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  const day2 = manifest.items.filter(it => it.day === 2);
  const lens = [63.2, 60.4, 60.4, 13.4];
  const groups = sizing.partitionItemsByWall(day2, lens);
  assert.deepEqual([...groups.flat()], day2, 'chronological order must be preserved across walls');
  for (let i = 0; i < lens.length; i++) {
    const need = groups[i].reduce((s, it) => s + sizing.widthNeedOf(it), 0);
    assert.ok(need <= lens[i], `wall ${i} overflowed: need ${need} > len ${lens[i]}`);
  }

  // 외벽(±(W/2 - 0.02))과 가벽(±0.17) 모두 슬롯 기준점이 벽면 위에 놓여 액자 뒷면이 0.5mm로 밀착된다.
  assert.ok(main.includes('x: -W / 2 + 0.02, y: yBase + 1.6'));
  assert.ok(main.includes('x: W / 2 - 0.02, y: yBase + 1.6'));
  assert.ok(main.includes('x: -0.17, y: yBase + 1.6'));
  assert.ok(main.includes('x: 0.17, y: yBase + 1.6'));
});
