import test from 'node:test';
import assert from 'node:assert/strict';
import {
  jstComponents,
  solarElevationAtDaisen,
  classifyWmoWeather,
  computeDaisenEnvironment,
  createDaisenWeatherController,
} from '../daisen-weather.js';

test('JST date and Daisen solar elevation reflect Japan time regardless of viewer timezone', () => {
  // 2026-07-15 03:00 UTC === 2026-07-15 12:00 JST (한여름 정오)
  const noonJst = jstComponents(Date.UTC(2026, 6, 15, 3, 0, 0));
  assert.equal(noonJst.month, 7);
  assert.equal(noonJst.day, 15);
  assert.equal(noonJst.hour, 12);
  const noonEl = solarElevationAtDaisen(noonJst);
  assert.ok(noonEl > 70, `expected high summer noon sun > 70 deg, got ${noonEl}`);

  // 2027-01-01 15:00 UTC === 2027-01-02 00:00 JST (한겨울 자정)
  const midnightJst = jstComponents(Date.UTC(2027, 0, 1, 15, 0, 0));
  assert.equal(midnightJst.month, 1);
  assert.equal(midnightJst.day, 2);
  assert.equal(midnightJst.hour, 0);
  const nightEl = solarElevationAtDaisen(midnightJst);
  assert.ok(nightEl < -40, `expected deep night sun < -40 deg, got ${nightEl}`);
});

test('seasons, snowcap, autumn foliage and sunset derive cleanly offline and merge with live WMO data', () => {
  // 1월 한겨울 낮 (오프라인 폴백만으로도 설산과 겨울 계절이 활성화된다)
  const jan = computeDaisenEnvironment({ nowMs: Date.UTC(2027, 0, 15, 3, 0, 0) });
  assert.equal(jan.season, 'winter');
  assert.ok(jan.snowLine > 0.7 && jan.daylight > 0.9);

  // 11월 초 가을 낮 → 단풍·황금 들판 가중치 활성화
  const nov = computeDaisenEnvironment({ nowMs: Date.UTC(2026, 10, 3, 3, 0, 0) });
  assert.equal(nov.season, 'autumn');
  assert.ok(nov.autumnMix > 0.9 && nov.snowLine < 0.25);

  // 7월 한여름 비 기상 실측치 결합 → 빗방울 수반 강수량 상승 및 바닥 직사광 감쇠
  const rainy = computeDaisenEnvironment({
    nowMs: Date.UTC(2026, 6, 15, 3, 0, 0),
    liveData: { weatherCode: 63, cloudCover: 95, precipitation: 3.8, temperatureC: 23.4, windSpeedKmh: 22 },
  });
  assert.equal(rainy.hasLiveMeteo, true);
  assert.ok(rainy.rainIntensity >= 0.68);
  assert.equal(rainy.snowIntensity, 0);
  assert.ok(rainy.windFactor > 1.3);
  assert.ok(rainy.floorSunOpacity < 0.25);
  assert.ok(rainy.hudSummary.includes('23°C'));

  // WMO 강설 코드 검증
  assert.equal(classifyWmoWeather(73).kind, 'snow');
  assert.ok(classifyWmoWeather(75).snow > 0.9);
});

test('precipitation and snowfall can update the visible condition ahead of the weather code', () => {
  const nowMs = Date.UTC(2026, 6, 15, 3);
  const live = liveData => computeDaisenEnvironment({ nowMs, liveData });
  const rain = live({ weatherCode: 0, cloudCover: 0, precipitation: 1.5 });
  assert.equal(rain.conditionKo, '비');
  assert.equal(rain.conditionJa, '雨');
  assert.ok(rain.rainIntensity > 0 && rain.snowIntensity === 0);
  assert.ok(rain.cloudiness > 0.6 && rain.floorSunOpacity < 0.05);

  const snow = live({ weatherCode: 3, precipitation: 0, snowfall: 0.2 });
  assert.equal(snow.conditionKo, '눈');
  assert.equal(snow.conditionJa, '雪');
  assert.ok(snow.snowIntensity > 0 && snow.rainIntensity === 0);
  assert.equal(live({ weatherCode: 66, precipitation: 0.2, temperatureC: -1 }).conditionKo, '비');
  assert.equal(live({ weatherCode: 95, precipitation: 5 }).conditionKo, '뇌우');
});

test('overcast, fog and precipitation suppress sharp sunlight while retaining daytime ambient light', () => {
  const nowMs = Date.UTC(2026, 6, 15, 3);
  const clear = computeDaisenEnvironment({ nowMs, liveData: { weatherCode: 0 } });
  assert.ok(clear.floorSunOpacity > 0.7);
  assert.equal(clear.fogIntensity, 0);
  for (const weatherCode of [3, 45, 48, 51, 63, 75]) {
    const env = computeDaisenEnvironment({ nowMs, liveData: { weatherCode } });
    assert.equal(env.fogIntensity, weatherCode === 45 || weatherCode === 48 ? 1 : 0);
    assert.ok(env.floorSunOpacity < 0.08);
    assert.ok(env.sunIntensity < clear.sunIntensity * 0.5);
    assert.ok(env.hemiSky.every(c => c > 0.9));
  }
});

const response = current => ({ ok: true, json: async () => ({ current }) });

test('old modes, stored preferences and URL overrides can never replace live weather', async () => {
  const nowMs = Date.UTC(2026, 6, 15, 3);
  const ctl = createDaisenWeatherController({
    initialMode: 'winter',
    urlMode: 'autumn',
    storage: { getItem: () => 'sunset' },
    now: () => nowMs,
    fetchImpl: async () => response({ time: '2026-07-15T12:00', weather_code: 63 }),
  });
  assert.equal(ctl.mode, 'live');
  assert.equal(ctl.state.status, 'loading');
  assert.equal(ctl.select, undefined);
  assert.equal(ctl.cycle, undefined);
  assert.equal(computeDaisenEnvironment({ mode: 'rain', nowMs }).rainIntensity, 0);
  await ctl.refreshLive();
  assert.equal(ctl.state.mode, 'live');
  assert.equal(ctl.state.season, 'summer');
  assert.equal(ctl.state.conditionKo, '비');
  assert.equal(ctl.state.status, 'ready');
  assert.ok(ctl.target.rainIntensity > 0);
  assert.equal(ctl.target.snowIntensity, 0);
});

test('fog fades as weather changes and a long pause invalidates old conditions on return', async () => {
  let nowMs = Date.UTC(2026, 6, 15, 3);
  let code = 45;
  const ctl = createDaisenWeatherController({
    now: () => nowMs,
    fetchImpl: async () => response({ time: '2026-07-15T12:00', weather_code: code }),
  });
  await ctl.refreshLive();
  assert.equal(ctl.target.fogIntensity, 1);
  ctl.update(0.2);
  const fog = ctl.state.fogIntensity;
  assert.ok(fog > 0 && fog < 1);
  code = 0;
  await ctl.refreshLive(true);
  ctl.update(0.2);
  assert.ok(ctl.state.fogIntensity > 0 && ctl.state.fogIntensity < fog);
  assert.equal(ctl.target.daylight, 1);
  nowMs = Date.UTC(2027, 0, 1, 15);
  ctl.update(0.016, true);
  assert.equal(ctl.target.season, 'summer');
  ctl.update(0.016, false);
  assert.equal(ctl.state.hasLiveMeteo, false);
  assert.equal(ctl.target.season, 'winter');
  assert.equal(ctl.target.daylight, 0);
  assert.ok(ctl.state.daylight > 0 && ctl.state.daylight < 1);
  await ctl.refreshLive();
  assert.equal(ctl.state.status, 'unavailable');
});

test('live refresh follows the source timestamp, deduplicates requests and recovers after one minute', async () => {
  let nowMs = Date.UTC(2027, 0, 1, 3, 14, 50);
  const requests = [];
  const ctl = createDaisenWeatherController({
    now: () => nowMs,
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      if (requests.length === 1) return response({
        time: '2027-01-01T12:00', weather_code: 71, temperature_2m: 1.4,
        cloud_cover: 88, precipitation: 1.2, snowfall: 0.9, snow_depth: 0.25, wind_speed_10m: 19,
      });
      if (requests.length === 2) throw new Error('offline');
      return response({ time: '2027-01-01T12:15', weather_code: 63 });
    },
  });
  await Promise.all([ctl.refreshLive(), ctl.refreshLive(true)]);
  assert.equal(requests.length, 1);
  assert.equal(new URL(requests[0].url).searchParams.get('timezone'), 'Asia/Tokyo');
  assert.equal(requests[0].options.cache, 'no-store');
  assert.equal(ctl.state.hasLiveMeteo, true);
  assert.ok(ctl.target.snowIntensity >= 0.68);
  nowMs += 9_999;
  await ctl.refreshLive();
  assert.equal(requests.length, 1);
  nowMs++;
  ctl.update(0.016);
  await ctl.refreshLive();
  assert.equal(requests.length, 2);
  assert.equal(ctl.state.hasLiveMeteo, false);
  assert.equal(ctl.state.status, 'unavailable');
  assert.equal(ctl.state.temperatureC, null);
  assert.equal(ctl.target.snowIntensity, 0);
  nowMs += 59_999;
  await ctl.refreshLive();
  assert.equal(requests.length, 2);
  nowMs++;
  ctl.update(0.016);
  await ctl.refreshLive();
  assert.equal(requests.length, 3);
  assert.equal(ctl.state.status, 'ready');
  assert.equal(ctl.state.conditionKo, '비');
  assert.equal(ctl.state.weatherTime, '2027-01-01T12:15');
});

test('incomplete, stale and future API responses never become live conditions', async () => {
  for (const current of [
    null, {}, { weather_code: 0 }, { time: '2027-01-01T12:00', weather_code: null },
    { time: '2027-01-01T11:30', weather_code: 63 }, { time: '2027-01-01T12:15', weather_code: 71 },
  ]) {
    const ctl = createDaisenWeatherController({
      now: () => Date.UTC(2027, 0, 1, 3),
      fetchImpl: async () => response(current),
    });
    assert.equal(await ctl.refreshLive(), null);
    assert.equal(ctl.state.status, 'unavailable');
    assert.equal(ctl.state.hasLiveMeteo, false);
    assert.equal(ctl.target.rainIntensity + ctl.target.snowIntensity, 0);
  }
});
