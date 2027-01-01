import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WEATHER_MODES,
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
  const jan = computeDaisenEnvironment({ mode: 'live', nowMs: Date.UTC(2027, 0, 15, 3, 0, 0) });
  assert.equal(jan.season, 'winter');
  assert.ok(jan.snowLine > 0.7 && jan.daylight > 0.9);

  // 11월 초 가을 낮 → 단풍·황금 들판 가중치 활성화
  const nov = computeDaisenEnvironment({ mode: 'live', nowMs: Date.UTC(2026, 10, 3, 3, 0, 0) });
  assert.equal(nov.season, 'autumn');
  assert.ok(nov.autumnMix > 0.9 && nov.snowLine < 0.25);

  // 7월 한여름 비 기상 실측치 결합 → 빗방울 수반 강수량 상승 및 바닥 직사광 감쇠
  const rainy = computeDaisenEnvironment({
    mode: 'live',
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

test('controller smoothly interpolates presets, caches live fetches and survives offline failures', async () => {
  let calls = 0;
  let shouldFail = false;
  const store = new Map();
  const ctl = createDaisenWeatherController({
    now: () => Date.UTC(2026, 6, 15, 3, 0, 0),
    storage: {
      getItem: k => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
    },
    fetchImpl: async () => {
      calls++;
      if (shouldFail) throw new Error('offline');
      return {
        ok: true,
        json: async () => ({
          current: {
            temperature_2m: 1.4,
            weather_code: 71,
            cloud_cover: 88,
            precipitation: 1.2,
            snowfall: 0.9,
            snow_depth: 0.25,
            wind_speed_10m: 19,
          },
        }),
      };
    },
  });

  assert.equal(ctl.mode, 'live');
  await ctl.refreshLive();
  assert.equal(calls, 1);
  assert.equal(ctl.target.hasLiveMeteo, true);
  assert.ok(ctl.target.snowIntensity >= 0.68);
  // 15분 안에는 중복 네트워크 호출을 하지 않는다.
  await ctl.refreshLive();
  assert.equal(calls, 1);

  // 프리셋 전환 시 값이 급변하지 않고 프레임마다 부드럽게 수렴한다.
  ctl.select('sunset');
  assert.equal(store.get('museum.weather.v1'), 'sunset');
  assert.ok(ctl.state.sunsetMix < 0.5);
  for (let i = 0; i < 40; i++) ctl.update(0.1);
  assert.ok(ctl.state.sunsetMix > 0.95);

  // 순환 동작과 오프라인 실패 안전성 검증
  const seen = new Set([ctl.mode]);
  for (let i = 0; i < WEATHER_MODES.length; i++) seen.add(ctl.cycle().mode);
  assert.equal(seen.size, WEATHER_MODES.length);
  shouldFail = true;
  ctl.select('live');
  await ctl.refreshLive(true);
  assert.equal(ctl.mode, 'live');
});
