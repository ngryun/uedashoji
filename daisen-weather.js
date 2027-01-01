// 우에다 쇼지 사진미술관(돗토리현 호키초, 35.3742°N 133.4353°E)의 실제 계절·일조·날씨를 계산하고 동기화한다.
// 외부 API 키 없이 Open-Meteo 현지 기상을 읽으며, 오프라인이거나 응답 전에도 일본 현지 시각(JST)으로 즉시 동작한다.

export const DAISEN_COORDS = Object.freeze({
  latitude: 35.3742,
  longitude: 133.4353,
  timezone: 'Asia/Tokyo',
});

export const WEATHER_STORAGE_KEY = 'museum.weather.v1';

export const WEATHER_MODES = Object.freeze([
  'live',      // 다이센 현지 실시간 계절·날씨·시간대
  'exchange',  // 2026년 7월 답사 당시 (맑은 여름 아침)
  'spring',    // 봄 신록과 정상 잔설
  'autumn',    // 가을 단풍과 황금 들판
  'sunset',    // 석양에 물든 역다이센(逆さ大山)
  'winter',    // 겨울 호키후지 설산과 눈송이
  'rain',      // 비 내리는 현무암 수반과 운무
]);

const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const bell = (x, center, width) => Math.exp(-(((x - center) / width) ** 2));
const lerp = (a, b, t) => a + (b - a) * t;
const lerpRgb = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

// 접속자의 기기 시간대와 무관하게 항상 일본 표준시(UTC+9, 서머타임 없음) 기준으로 현지 날짜·시각을 구한다.
export function jstComponents(nowMs = Date.now()) {
  const jst = new Date(nowMs + 9 * 3600_000);
  const year = jst.getUTCFullYear();
  const month = jst.getUTCMonth() + 1;
  const day = jst.getUTCDate();
  const hour = jst.getUTCHours();
  const minute = jst.getUTCMinutes();
  const second = jst.getUTCSeconds();
  const yearStart = Date.UTC(year, 0, 1);
  const dayOfYear = Math.floor((Date.UTC(year, month - 1, day) - yearStart) / 86400_000) + 1;
  const decimalHour = hour + minute / 60 + second / 3600;
  return { year, month, day, hour, minute, dayOfYear, decimalHour };
}

// 호키초 위·경도에서의 태양 고도각(°)을 구한다. 일출·일몰 API 응답이 없어도 낮·노을·밤을 정확히 판정한다.
export function solarElevationAtDaisen({ dayOfYear, decimalHour }) {
  const rad = Math.PI / 180;
  const gamma = (2 * Math.PI / 365) * (dayOfYear - 1 + (decimalHour - 12) / 24);
  const eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma)
    - 0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma));
  const decl = 0.006918 - 0.399912 * Math.cos(gamma) + 0.070257 * Math.sin(gamma)
    - 0.006758 * Math.cos(2 * gamma) + 0.000907 * Math.sin(2 * gamma)
    - 0.002697 * Math.cos(3 * gamma) + 0.00148 * Math.sin(3 * gamma);
  // JST 기준 자오선은 동경 135°이다.
  const timeOffsetMin = eqTime + 4 * (DAISEN_COORDS.longitude - 135);
  const trueSolarMin = decimalHour * 60 + timeOffsetMin;
  const hourAngle = (trueSolarMin / 4 - 180) * rad;
  const lat = DAISEN_COORDS.latitude * rad;
  const sinEl = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(hourAngle);
  return Math.asin(clamp(sinEl, -1, 1)) / rad;
}

// Open-Meteo WMO 기상 코드를 한국어·일본어 상태와 강수·구름 가중치로 변환한다.
export function classifyWmoWeather(code) {
  const c = Number(code);
  if (!Number.isFinite(c) || c <= 0) {
    return { kind: 'clear', ko: '맑음', ja: '快晴', cloudMin: 0.08, rain: 0, snow: 0 };
  }
  if (c <= 2) return { kind: 'fair', ko: '구름 조금', ja: '晴れ', cloudMin: 0.28, rain: 0, snow: 0 };
  if (c === 3) return { kind: 'cloudy', ko: '흐림', ja: '曇り', cloudMin: 0.78, rain: 0, snow: 0 };
  if (c === 45 || c === 48) return { kind: 'fog', ko: '안개', ja: '霧', cloudMin: 0.88, rain: 0, snow: 0 };
  if (c >= 51 && c <= 57) return { kind: 'drizzle', ko: '이슬비', ja: '霧雨', cloudMin: 0.82, rain: 0.42, snow: 0 };
  if ((c >= 61 && c <= 67) || (c >= 80 && c <= 82)) {
    const heavy = c === 65 || c === 67 || c === 82;
    return { kind: 'rain', ko: '비', ja: '雨', cloudMin: 0.88, rain: heavy ? 0.95 : 0.68, snow: 0 };
  }
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) {
    const heavy = c === 75 || c === 86;
    return { kind: 'snow', ko: '눈', ja: '雪', cloudMin: 0.84, rain: 0, snow: heavy ? 0.95 : 0.68 };
  }
  if (c >= 95) return { kind: 'storm', ko: '뇌우', ja: '雷雨', cloudMin: 0.94, rain: 0.92, snow: 0 };
  return { kind: 'fair', ko: '구름 조금', ja: '晴れ', cloudMin: 0.30, rain: 0, snow: 0 };
}

// 연중 일수(1~366)를 원형 거리로 비교해 연말·연초 경계(12월 31일 → 1월 1일)에서도 끊기지 않게 한다.
function yearDistance(doy, center) {
  let d = Math.abs(doy - center);
  if (d > 182.5) d = 365 - d;
  return d;
}

function seasonalWeightsFromDayOfYear(doy) {
  // 다이센 관설: 11월 초 첫눈 → 1~2월 절정 → 4월 중순 정상 잔설 소멸
  const winterDist = yearDistance(doy, 28); // 1월 말 절정
  const snowLine = clamp(0.86 * smoothstep(98, 22, winterDist));
  const frostMix = clamp(0.76 * smoothstep(68, 16, winterDist));
  // 봄 신록: 3월 하순 ~ 5월 하순 (4월 중하순 절정)
  const springMix = clamp(bell(yearDistance(doy, 112), 0, 28) * 1.08);
  // 다이센 너도밤나무 단풍과 기시모토 황금 들판: 9월 말 ~ 11월 하순 (11월 초 절정)
  const autumnMix = clamp(bell(yearDistance(doy, 306), 0, 26) * 1.12);
  let season = 'summer', seasonKo = '여름', seasonJa = '夏';
  if (doy < 68 || doy >= 338) { season = 'winter'; seasonKo = '겨울'; seasonJa = '冬'; }
  else if (doy < 152) { season = 'spring'; seasonKo = '봄'; seasonJa = '春'; }
  else if (doy >= 268) { season = 'autumn'; seasonKo = '가을'; seasonJa = '秋'; }
  return { season, seasonKo, seasonJa, snowLine, frostMix, springMix, autumnMix };
}

function buildLightingFromState(s) {
  const clearSun = 1 - 0.62 * s.cloudiness - 0.25 * Math.max(s.rainIntensity, s.snowIntensity);
  const sunIntensity = clamp(0.08 + 0.72 * s.daylight * Math.max(0.18, clearSun) + 0.16 * s.sunsetMix, 0.08, 0.88);
  let sunRgb = [1.0, 0.976, 0.94];
  sunRgb = lerpRgb(sunRgb, [1.0, 0.64, 0.42], s.sunsetMix * 0.88);
  sunRgb = lerpRgb([0.56, 0.66, 0.84], sunRgb, smoothstep(0.0, 0.42, s.daylight));

  let hemiSky = [1.0, 1.0, 1.0];
  hemiSky = lerpRgb(hemiSky, [0.98, 0.84, 0.78], s.sunsetMix * 0.55);
  hemiSky = lerpRgb([0.58, 0.65, 0.78], hemiSky, smoothstep(0.0, 0.45, s.daylight));

  const floorSunOpacity = clamp(
    s.daylight * (1 - 0.78 * s.cloudiness) * (1 - 0.85 * Math.max(s.rainIntensity, s.snowIntensity))
    + 0.32 * s.sunsetMix * (1 - 0.5 * s.cloudiness),
    0, 1
  );
  const floorSunRgb = lerpRgb([1.0, 1.0, 1.0], [1.0, 0.78, 0.60], s.sunsetMix * 0.85);
  return { sunIntensity, sunRgb, hemiSky, floorSunOpacity, floorSunRgb };
}

export function computeDaisenEnvironment({ mode = 'live', nowMs = Date.now(), liveData = null } = {}) {
  const cleanMode = WEATHER_MODES.includes(mode) ? mode : 'live';

  if (cleanMode !== 'live') {
    const presets = {
      exchange: {
        season: 'summer', seasonKo: '7월 답사', seasonJa: '7月交流',
        conditionKo: '맑음', conditionJa: '晴れ',
        snowLine: 0, autumnMix: 0, springMix: 0, frostMix: 0,
        daylight: 1.0, sunsetMix: 0, cloudiness: 0.28, rainIntensity: 0, snowIntensity: 0, windFactor: 1.0,
      },
      spring: {
        season: 'spring', seasonKo: '봄', seasonJa: '春',
        conditionKo: '신록·잔설', conditionJa: '新緑・残雪',
        snowLine: 0.34, autumnMix: 0, springMix: 1.0, frostMix: 0,
        daylight: 0.98, sunsetMix: 0.04, cloudiness: 0.24, rainIntensity: 0, snowIntensity: 0, windFactor: 0.9,
      },
      autumn: {
        season: 'autumn', seasonKo: '가을', seasonJa: '秋',
        conditionKo: '단풍·황금들판', conditionJa: '紅葉・黄金野',
        snowLine: 0.06, autumnMix: 1.0, springMix: 0, frostMix: 0.05,
        daylight: 0.94, sunsetMix: 0.22, cloudiness: 0.26, rainIntensity: 0, snowIntensity: 0, windFactor: 1.05,
      },
      sunset: {
        season: 'summer', seasonKo: '석양', seasonJa: '夕暮れ',
        conditionKo: '노을', conditionJa: '夕焼け',
        snowLine: 0.0, autumnMix: 0.22, springMix: 0, frostMix: 0,
        daylight: 0.52, sunsetMix: 1.0, cloudiness: 0.34, rainIntensity: 0, snowIntensity: 0, windFactor: 0.78,
      },
      winter: {
        season: 'winter', seasonKo: '겨울', seasonJa: '冬',
        conditionKo: '설산·강설', conditionJa: '雪化粧',
        snowLine: 0.92, autumnMix: 0, springMix: 0, frostMix: 0.85,
        daylight: 0.88, sunsetMix: 0, cloudiness: 0.62, rainIntensity: 0, snowIntensity: 0.72, windFactor: 1.28,
      },
      rain: {
        season: 'summer', seasonKo: '비', seasonJa: '雨',
        conditionKo: '빗방울 수반', conditionJa: '雨の水盤',
        snowLine: 0, autumnMix: 0, springMix: 0.15, frostMix: 0,
        daylight: 0.72, sunsetMix: 0, cloudiness: 0.92, rainIntensity: 0.82, snowIntensity: 0, windFactor: 1.35,
      },
    };
    const p = presets[cleanMode];
    return {
      mode: cleanMode, isLive: false, hasLiveMeteo: false, temperatureC: null,
      ...p,
      ...buildLightingFromState(p),
      hudSummary: `${p.seasonKo} · ${p.conditionKo}`,
    };
  }

  // 실시간 모드: 일본 현지 날짜·태양 고도를 기본으로 두고, Open-Meteo 실측치가 있으면 결합한다.
  const jst = jstComponents(nowMs);
  const seasonal = seasonalWeightsFromDayOfYear(jst.dayOfYear);
  const solarEl = solarElevationAtDaisen(jst);
  let daylight = smoothstep(-8.5, 15.0, solarEl);
  let sunsetMix = bell(solarEl, 1.8, 6.2);

  let snowLine = seasonal.snowLine;
  let frostMix = seasonal.frostMix;
  let cloudiness = 0.34;
  let rainIntensity = 0;
  let snowIntensity = 0;
  let windFactor = 1.0;
  let conditionKo = daylight < 0.18 ? '밤하늘' : (sunsetMix > 0.48 ? '노을' : '현지 계절');
  let conditionJa = daylight < 0.18 ? '夜空' : (sunsetMix > 0.48 ? '夕焼け' : '現地の季節');
  let temperatureC = null;
  const hasLiveMeteo = Boolean(liveData && typeof liveData === 'object');

  if (hasLiveMeteo) {
    const wmo = classifyWmoWeather(liveData.weatherCode);
    conditionKo = wmo.ko;
    conditionJa = wmo.ja;
    if (Number.isFinite(liveData.cloudCover)) {
      cloudiness = clamp(Math.max(wmo.cloudMin * 0.65, liveData.cloudCover / 100));
    } else {
      cloudiness = wmo.cloudMin;
    }
    rainIntensity = wmo.rain;
    snowIntensity = wmo.snow;
    if (Number.isFinite(liveData.precipitation) && liveData.precipitation > 0) {
      const rate = clamp(0.32 + liveData.precipitation / 6, 0.32, 1);
      if (snowIntensity > 0 || (Number.isFinite(liveData.snowfall) && liveData.snowfall > 0)
          || (Number.isFinite(liveData.temperatureC) && liveData.temperatureC <= 1.2)) {
        snowIntensity = Math.max(snowIntensity, rate);
        rainIntensity = 0;
        conditionKo = '눈'; conditionJa = '雪';
      } else {
        rainIntensity = Math.max(rainIntensity, rate);
      }
    }
    if (Number.isFinite(liveData.snowDepth) && liveData.snowDepth > 0.01) {
      snowLine = Math.max(snowLine, clamp(0.55 + liveData.snowDepth * 1.4));
      frostMix = Math.max(frostMix, clamp(0.45 + liveData.snowDepth * 1.2));
    }
    if (snowIntensity > 0.1) {
      snowLine = Math.max(snowLine, 0.80);
      frostMix = Math.max(frostMix, 0.65);
    }
    if (Number.isFinite(liveData.temperatureC)) {
      temperatureC = Math.round(liveData.temperatureC * 10) / 10;
      if (temperatureC > 16 && (!liveData.snowDepth || liveData.snowDepth <= 0)) {
        snowLine *= 0.45;
        frostMix *= 0.2;
      }
    }
    if (Number.isFinite(liveData.windSpeedKmh)) {
      windFactor = clamp(0.42 + liveData.windSpeedKmh / 16, 0.42, 2.35);
    }
    // 짙은 비구름·안개일 때는 노을 채도를 자연스럽게 가라앉힌다.
    sunsetMix *= 1 - 0.62 * Math.max(rainIntensity, snowIntensity) - 0.28 * smoothstep(0.7, 1.0, cloudiness);
    if (sunsetMix > 0.52 && rainIntensity === 0 && snowIntensity === 0 && wmo.kind !== 'cloudy') {
      conditionKo = `${wmo.ko}·노을`;
    } else if (daylight < 0.14 && rainIntensity === 0 && snowIntensity === 0) {
      conditionKo = `${wmo.ko}·밤`;
    }
  }

  const base = {
    mode: 'live',
    isLive: true,
    hasLiveMeteo,
    season: seasonal.season,
    seasonKo: seasonal.seasonKo,
    seasonJa: seasonal.seasonJa,
    conditionKo,
    conditionJa,
    temperatureC,
    snowLine: clamp(snowLine),
    autumnMix: seasonal.autumnMix,
    springMix: seasonal.springMix,
    frostMix: clamp(frostMix),
    daylight: clamp(daylight),
    sunsetMix: clamp(sunsetMix),
    cloudiness: clamp(cloudiness),
    rainIntensity: clamp(rainIntensity),
    snowIntensity: clamp(snowIntensity),
    windFactor: clamp(windFactor, 0.35, 2.4),
  };
  const tempText = temperatureC !== null ? ` ${Math.round(temperatureC)}°C` : '';
  return {
    ...base,
    ...buildLightingFromState(base),
    hudSummary: `${seasonal.seasonKo} ${conditionKo}${tempText}`,
  };
}

export function parseOpenMeteoResponse(json) {
  const cur = json?.current;
  if (!cur || typeof cur !== 'object') return null;
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    temperatureC: num(cur.temperature_2m),
    weatherCode: num(cur.weather_code) ?? 0,
    cloudCover: num(cur.cloud_cover),
    precipitation: num(cur.precipitation),
    snowfall: num(cur.snowfall),
    snowDepth: num(cur.snow_depth),
    windSpeedKmh: num(cur.wind_speed_10m),
    isDay: num(cur.is_day),
  };
}

const NUMERIC_KEYS = [
  'snowLine', 'autumnMix', 'springMix', 'frostMix',
  'daylight', 'sunsetMix', 'cloudiness', 'rainIntensity', 'snowIntensity',
  'windFactor', 'sunIntensity', 'floorSunOpacity',
];
const RGB_KEYS = ['sunRgb', 'hemiSky', 'floorSunRgb'];

export function createDaisenWeatherController({
  initialMode,
  urlMode = null,
  storage = null,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  onChange = () => {},
} = {}) {
  let savedMode = initialMode;
  if (!savedMode && storage) {
    try { savedMode = storage.getItem(WEATHER_STORAGE_KEY); } catch {}
  }
  const hasUrlOverride = Boolean(urlMode && WEATHER_MODES.includes(urlMode));
  let mode = hasUrlOverride ? urlMode : (WEATHER_MODES.includes(savedMode) ? savedMode : 'live');
  let liveData = null;
  let lastFetchAt = -Infinity;
  let inflight = null;

  let target = computeDaisenEnvironment({ mode, nowMs: now(), liveData });
  let current = {
    ...target,
    sunRgb: [...target.sunRgb],
    hemiSky: [...target.hemiSky],
    floorSunRgb: [...target.floorSunRgb],
  };

  function recomputeTarget(snap = false) {
    target = computeDaisenEnvironment({ mode, nowMs: now(), liveData });
    if (snap) {
      for (const k of NUMERIC_KEYS) current[k] = target[k];
      for (const k of RGB_KEYS) current[k] = [...target[k]];
    }
    current.mode = target.mode;
    current.isLive = target.isLive;
    current.hasLiveMeteo = target.hasLiveMeteo;
    current.season = target.season;
    current.seasonKo = target.seasonKo;
    current.seasonJa = target.seasonJa;
    current.conditionKo = target.conditionKo;
    current.conditionJa = target.conditionJa;
    current.temperatureC = target.temperatureC;
    current.hudSummary = target.hudSummary;
    onChange(current);
  }

  async function refreshLive(force = false) {
    if (mode !== 'live' || typeof fetchImpl !== 'function') return null;
    const t = now();
    if (!force && (inflight || t - lastFetchAt < 15 * 60_000)) return inflight;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 6500) : 0;
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${DAISEN_COORDS.latitude}`
      + `&longitude=${DAISEN_COORDS.longitude}`
      + '&current=temperature_2m,weather_code,cloud_cover,precipitation,snowfall,snow_depth,wind_speed_10m,is_day'
      + '&timezone=Asia%2FTokyo&forecast_days=1';
    inflight = Promise.resolve()
      .then(() => fetchImpl(url, controller ? { signal: controller.signal } : undefined))
      .then(res => (res && res.ok ? res.json() : null))
      .then(json => {
        const parsed = parseOpenMeteoResponse(json);
        if (parsed) {
          liveData = parsed;
          lastFetchAt = now();
          recomputeTarget(false);
        }
        return parsed;
      })
      .catch(() => null)
      .finally(() => {
        if (timer) clearTimeout(timer);
        inflight = null;
      });
    return inflight;
  }

  function select(nextMode, persist = true) {
    if (!WEATHER_MODES.includes(nextMode)) return current;
    mode = nextMode;
    if (persist && storage && !hasUrlOverride) {
      try { storage.setItem(WEATHER_STORAGE_KEY, mode); } catch {}
    }
    recomputeTarget(false);
    if (mode === 'live') refreshLive(false);
    return current;
  }

  function cycle() {
    const next = WEATHER_MODES[(WEATHER_MODES.indexOf(mode) + 1) % WEATHER_MODES.length];
    return select(next, true);
  }

  let clockAcc = 0;
  function update(dt, hidden = false) {
    if (!hidden && mode === 'live') {
      clockAcc += dt;
      if (clockAcc >= 60) {
        clockAcc = 0;
        recomputeTarget(false);
        refreshLive(false);
      }
    }
    const alpha = 1 - Math.exp(-Math.min(0.25, Math.max(0, dt)) * 2.6);
    if (alpha <= 0) return current;
    for (const k of NUMERIC_KEYS) current[k] = lerp(current[k], target[k], alpha);
    for (const k of RGB_KEYS) current[k] = lerpRgb(current[k], target[k], alpha);
    return current;
  }

  return {
    get mode() { return mode; },
    get state() { return current; },
    get target() { return target; },
    select,
    cycle,
    refreshLive,
    update,
  };
}
