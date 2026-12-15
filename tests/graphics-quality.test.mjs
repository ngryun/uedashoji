import test from 'node:test';
import assert from 'node:assert/strict';
import { createGraphicsQuality } from '../graphics-quality.js';

function simulate(mode = 'auto', mobile = false) {
  const graphics = createGraphicsQuality(mode, mobile);
  const changes = [];
  let now = 0, probes = 0;
  function run(ms, duration, cost = 28) {
    const end = now + duration;
    while (now < end) {
      now += ms;
      if (graphics.sample(now, () => { probes++; return cost; })) changes.push(graphics.name);
    }
  }
  return { graphics, run, changes, probes: () => probes };
}

test('pressure reduces effects even on a 1x screen and sustained recovery restores them gradually', () => {
  const { run, graphics, changes } = simulate();
  run(33, 2200);
  assert.equal(graphics.name, 'medium');
  assert.equal(graphics.pixelRatio(1), 1);
  run(33, 2200);
  assert.equal(graphics.name, 'low');
  assert.equal(graphics.pixelRatio(1), 0.75);
  run(17, 7200);
  assert.equal(graphics.name, 'low');
  run(17, 3400);
  assert.equal(graphics.name, 'medium');
  run(17, 9000);
  assert.deepEqual(changes, ['medium', 'low', 'medium', 'high']);
  assert.equal(graphics.mode,'auto');
});

test('the neutral range, pauses and a failed promotion prevent rapid oscillations', () => {
  const { run, graphics, changes } = simulate();
  run(33, 2100);
  run(20, 12000);
  run(17, 6400);
  graphics.pause();
  run(17, 6200);
  assert.deepEqual(changes, ['medium']);
  run(17, 2300);
  run(34, 2300);
  run(17, 18000);
  assert.deepEqual(changes, ['medium','high','medium']);
  run(17, 45000);
  assert.equal(graphics.name,'high');
});

test('manual modes stay fixed, have separate mobile caps and never probe the GPU', () => {
  for (const [mode, pc, mobile] of [['high',1.5,1.7],['medium',1,1.25],['low',0.75,1]]) {
    for (const touch of [false,true]) {
      const { run, graphics, probes } = simulate(mode,touch);
      run(33,20000); run(16,20000);
      assert.equal(graphics.name,mode);
      assert.equal(graphics.pixelRatio(3), touch ? mobile : pc);
      assert.equal(probes(),0);
      graphics.select('auto');
      run(33,2300);
      assert.equal(graphics.name,'medium');
    }
  }
  assert.equal(createGraphicsQuality('corrupt').mode,'auto');
});

test('brief loading stalls and suspended tabs cannot accumulate into a downgrade', () => {
  const { run, graphics, probes } = simulate();
  run(33,1400); graphics.pause();
  run(33,1300); run(2000,2000);
  run(17,5000);
  assert.equal(graphics.name,'high');
  assert.equal(probes(),0);
  run(300,6500);
  assert.equal(graphics.name,'low');
});
