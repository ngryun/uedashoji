import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../lib/three.module.js';
import { createGalleryLighting, lampDistances } from '../gallery-lighting.js';

const photo = (x, z, day = 1) => ({ pos: { x, z }, item: { day } });

test('the light map separates both walls and both sides of a partition at irregular intervals', () => {
  const x = [-5.97, -0.19, 0.19, 5.97];
  const photos = x.map((v, i) => photo(v, -5 - i * 4));
  photos.push(photo(x[0], -6.7));
  const { image } = lampDistances(photos, 24);
  const row = z => 4 * Math.floor(-z * image.width / 24);
  for (let i = 0; i < 4; i++) {
    const offset = row(photos[i].pos.z);
    for (let channel = 0; channel < 4; channel++) {
      const value = image.data[offset + channel];
      if (channel === i) assert.ok(value <= 3);
      else if (channel !== 0) assert.equal(value, 255);
    }
  }
  assert.ok(image.data[row(-6.7)] <= 3);
  assert.equal(image.data[row(-22)], 255);
});

test('fixtures face the correct wall and leave projectors, stair openings and other floors unlit', () => {
  const halls = [1,2].map((day,i) => ({
    day, zFrom: -20*i, zTo: -20*(i+1), elevation: 0, W: 12, usePartition: true, group: new THREE.Group(),
  }));
  const floor = new THREE.MeshStandardMaterial();
  const level = { value: 2 };
  const lighting = createGalleryLighting(halls, floor, 5, true, level);
  lighting.install([
    photo(-5.97,-4), photo(-0.19,-8), photo(5.97,-12),
    { ...photo(5.97,-16), isVideo: true }, photo(5.97,-32,3),
  ], [{ xMin: 4, xMax: 5, zMin: -13, zMax: -11 }]);
  assert.equal(halls[1].group.children.length, 0);
  const [body,lens] = halls[0].group.children;
  assert.equal(body.count, 2);
  assert.equal(lens.count, 2);
  const matrix = new THREE.Matrix4();
  for (const i of [0,1]) {
    body.getMatrixAt(i, matrix);
    const base = new THREE.Vector3().setFromMatrixPosition(matrix);
    lens.getMatrixAt(i, matrix);
    const dir = new THREE.Vector3().setFromMatrixPosition(matrix).sub(base);
    assert.ok(dir.y < 0);
    assert.equal(Math.sign(dir.x), i ? 1 : -1);
  }
  const shader = { ...THREE.ShaderLib.basic, uniforms: {} };
  lighting.wall.onBeforeCompile(shader);
  const data = shader.uniforms.lamps.value.image.data;
  for (const z of [12,16,32]) assert.equal(data[z*16*4+3],255);
  const stone = { ...THREE.ShaderLib.standard, uniforms: {} };
  floor.onBeforeCompile(stone);
  level.value = 0;
  assert.equal(shader.uniforms.graphicsLevel.value, 0);
  assert.equal(stone.uniforms.graphicsLevel.value, 0);
});
