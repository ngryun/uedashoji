import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Vector3 } from '../lib/three.module.js';
import { createWindowAmbience, windowProximity } from '../window-ambience.js';
import { computeDaisenEnvironment } from '../daisen-weather.js';

const panes = [
  new Box3(new Vector3(8.2, 0.6, 0), new Vector3(8.2, 5, 14)),
  new Box3(new Vector3(8.2, 5.8, 0), new Vector3(8.2, 10.2, 14)),
  new Box3(new Vector3(6.2, 0.75, -68), new Vector3(6.2, 3.4, -32)),
];

function localWeather(month, time, liveData = { weatherCode: 0 }) {
  const nowMs = Date.parse(`2027-${month}-15T${time}:00+09:00`);
  return computeDaisenEnvironment({ nowMs, liveData });
}

test('window sounds reach both lobby floors and the Day 2 window, but not the room above it', () => {
  const at = (x, y, z) => windowProximity(new Vector3(x, y, z), panes);
  assert.equal(at(7.6, 1.7, 12), 1);
  assert.equal(at(7.6, 6.9, 12), 1);
  assert.equal(at(5.6, 1.7, -50), 1);
  assert.equal(at(5.6, 6.9, -50), 0);
  assert.equal(at(5.6, 1.7, -30), 0);
  assert.ok(at(5.6, 1.7, -31) < at(5.6, 1.7, -32));
  assert.equal(at(0, 1.7, 12), 0);
  assert.equal(windowProximity(new Vector3(), []), 0);
  let previous = 0;
  for (let i = 0; i <= 40; i++) {
    const current = at(3.6 + i / 10, 1.7, 12);
    assert.ok(current >= previous && current - previous < 0.05);
    previous = current;
  }
});

function soundFixture() {
  const requests = [], sources = new Map();
  const param = () => ({
    value: 0, cancelScheduledValues() {},
    setTargetAtTime(value, time, fade) { assert.ok(fade > 0); this.value = value; },
    setValueAtTime(value) { this.value = value; },
  });
  const frequency = param(), pan = param();
  class AudioContext {
    currentTime = 0;
    async resume() { this.state = 'running'; }
    async suspend() { this.state = 'suspended'; }
    createGain() { return { gain: param(), connect() {} }; }
    createBiquadFilter() { return { frequency, Q: {}, connect() {} }; }
    createStereoPanner() { return { pan, connect() {} }; }
    async decodeAudioData(bytes) { return bytes; }
    createBufferSource() {
      return {
        connect(node) { this.next = node; },
        start() {
          assert.ok(this.loop);
          assert.ok(!sources.has(this.buffer), 'only one loop per track');
          sources.set(this.buffer, this.next.gain);
        },
      };
    }
  }
  const sound = createWindowAmbience({ AudioContext, fetchImpl: async url => {
    requests.push(url);
    return { ok: true, arrayBuffer: async () => url };
  } });
  const player = { pos: new Vector3(7.6, 1.7, 10), yaw: 0 };
  return { sound, player, requests, sources, frequency, pan };
}

test('one rain loop fades with weather, distance and visibility independently of music', async () => {
  const { sound, player, requests, sources, frequency, pan } = soundFixture();
  const update = rainIntensity => sound.update(player, panes, { rainIntensity });
  update(1);
  sound.unlock();
  update(0);
  player.pos.x = 0;
  update(1);
  assert.equal(requests.length, 0);
  player.pos.x = 7.6;
  update(1);
  update(1);
  assert.equal(sources.size, 0, 'silent while loading');
  await new Promise(resolve => setImmediate(resolve));
  const gain = sources.get('assets/window-rain.mp3');
  assert.equal(gain.value, 0);
  update(1);
  const close = gain.value, bright = frequency.value;
  assert.ok(close > 0 && close < 1 && pan.value > 0);
  player.pos.x = 5;
  player.yaw = Math.PI;
  update(1);
  const far = gain.value;
  assert.ok(far > 0 && far < close && frequency.value < bright && pan.value < 0);
  update(0.2);
  assert.ok(gain.value > 0 && gain.value < far);
  update(0);
  assert.equal(gain.value, 0);
  update(1);
  assert.equal(gain.value, far);
  sound.sleep(true);
  assert.equal(gain.value, 0);
  sound.unlock();
  update(1);
  assert.equal(gain.value, far);
  assert.deepEqual(requests, ['assets/window-rain.mp3']);
  assert.equal(sources.size, 1);
});

test('wind follows falling snow, live wind speed and gusts, and fades out as rain takes over', async () => {
  const { sound, player, requests, sources } = soundFixture();
  const update = (env, gust) => sound.update(player, panes, env, gust);
  const winter = windSpeedKmh => localWeather('01', '12:00', { weatherCode: 73, windSpeedKmh, snowDepth: 0.1 });
  const snow = winter(14);
  const rain = localWeather('07', '12:00', { weatherCode: 63 });
  sound.unlock();
  update(localWeather('01', '12:00', { weatherCode: 0, windSpeedKmh: 25, snowDepth: 0.1 }));
  assert.equal(requests.length, 0, 'snow on the ground alone is silent');
  update(snow);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests, ['assets/window-wind.mp3']);
  const wind = sources.get('assets/window-wind.mp3');
  update(winter(0));
  const calm = wind.value;
  update(winter(30));
  assert.ok(calm > 0 && wind.value > calm);
  update(snow, -1);
  const lull = wind.value;
  update(snow, 1);
  assert.ok(wind.value > lull && wind.value < 1);
  const mixed = { snowIntensity: 0.25, rainIntensity: 0.5 };
  update(mixed);
  await new Promise(resolve => setImmediate(resolve));
  update(mixed);
  const drops = sources.get('assets/window-rain.mp3');
  assert.ok(drops.value > 0 && wind.value > 0 && wind.value < lull);
  update(rain);
  assert.ok(drops.value > 0 && wind.value === 0);
  update(snow);
  assert.ok(drops.value === 0 && wind.value > 0);
  player.pos.x = 0;
  update(snow);
  assert.equal(wind.value, 0);
  sound.sleep(true);
  assert.deepEqual(requests, ['assets/window-wind.mp3', 'assets/window-rain.mp3']);
});

for (const [month, duskTime, name] of [['04', '18:20', 'birds'], ['07', '19:00', 'cicadas'], ['10', '17:15', 'crickets']]) {
  test(`${name} follow daylight and window distance, yielding to rain and snow`, async () => {
    const url = `assets/window-${name}.mp3`;
    const { sound, player, requests, sources } = soundFixture();
    const update = env => sound.update(player, panes, env);
    const noon = localWeather(month, '12:00'), midnight = localWeather(month, '00:00');
    sound.unlock();
    player.pos.x = 0;
    update(midnight);
    update(noon);
    assert.deepEqual(requests, [], 'only load the seasonal sound by a window');
    player.pos.x = 7.6;
    update(noon);
    await new Promise(resolve => setImmediate(resolve));
    update(noon);
    const gain = sources.get(url);
    const near = gain.value;
    assert.ok(near > 0 && near < 1);
    player.pos.x = 5;
    update(noon);
    assert.ok(gain.value > 0 && gain.value < near);
    player.pos.x = 7.6;
    update(localWeather(month, duskTime));
    const dusk = gain.value;
    update(midnight);
    if (name === 'crickets') {
      assert.ok(near < dusk && dusk < gain.value && gain.value < 1);
    } else {
      assert.ok(dusk > 0 && dusk < near);
      assert.equal(gain.value, 0);
    }
    for (const [weatherCode, track] of [[63, 'rain'], [73, 'wind']]) {
      update(noon);
      assert.equal(gain.value, near);
      const wet = localWeather(month, '12:00', { weatherCode });
      update(wet);
      await new Promise(resolve => setImmediate(resolve));
      update(wet);
      assert.equal(gain.value, 0);
      assert.ok(sources.get(`assets/window-${track}.mp3`).value > 0);
    }
    update(noon);
    assert.equal(gain.value, near);
    sound.sleep(true);
    assert.equal(gain.value, 0);
    assert.deepEqual(requests, [url, 'assets/window-rain.mp3', 'assets/window-wind.mp3']);
  });
}

test('a dry autumn night plays only crickets, even after a change of season', async () => {
  const { sound, player, requests, sources } = soundFixture();
  const night = month => sound.update(player, panes, localWeather(month, '00:00'));
  sound.unlock();
  night('04');
  night('07');
  night('01');
  assert.deepEqual(requests, []);
  night('10');
  await new Promise(resolve => setImmediate(resolve));
  night('10');
  const crickets = sources.get('assets/window-crickets.mp3');
  assert.ok(crickets.value > 0);
  night('07');
  assert.equal(crickets.value, 0);
  night('10');
  assert.ok(crickets.value > 0);
  assert.deepEqual(requests, ['assets/window-crickets.mp3']);
  sound.sleep(true);
});
