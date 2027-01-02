// 요나고미나미고등학교 설악고등학교 2026 국제교류 — 3D 갤러리
// Three.js 1인칭 미술관. WASD/SHIFT/SPACE + 모바일 터치 조작.
import * as THREE from 'three';
import * as Social from './social.js';
import { SECRET_QUIZ, REWARD_VIDEO, REWARD_MOBILE_VIDEO } from './quiz-data.js';
import { createVisitorTraces, tracePreference, saveTracePreference, traceName, saveTraceName, cleanTraceName }
  from './visitor-traces.js';
import { createGuestbookScreen } from './guestbook-screen.js';
import { createLobbyFinish, createUpperLobbyFinish, lobbyCeiling, addOakBench } from './lobby-atmosphere.js';
import { createGraphicsQuality } from './graphics-quality.js';
import { createGalleryLighting, createWindowLighting, finishSurface, cinemaWallMaterial, cinemaCeilingMaterial }
  from './gallery-lighting.js';
import { createDaisenLandscape, createBowlerHatDecal } from './daisen-landscape.js';
import { createDaisenWeatherController } from './daisen-weather.js';
import { createWindowAmbience } from './window-ambience.js';
import { createCinemaPlayback, createCinemaScreen, prepareCinemaVideo, cinemaVideoSource } from './cinema-playback.js';

let guestbookScreen = null;
let visitorTraces = null;
let lobbyAtmosphere = null;
const lobbySunlightMeshes = [];
const windowLighting = createWindowLighting();
let daisenLandscape = null;
let screenWatchStarted = false;
function startScreenWatch() {
  if (!guestbookScreen || screenWatchStarted) return;
  screenWatchStarted = true;
  Social.initSocial().then(() => {
    Social.watchGuestbook(entries => guestbookScreen.setEntries(entries, Social.getMode()),
      () => guestbookScreen.setError());
  }).catch(err => {
    screenWatchStarted = false;
    guestbookScreen.setError();
    console.warn('방명록 스크린 연결 실패', err);
  });
}

/* ═══════════════════ 상수 ═══════════════════ */
const IS_TOUCH = location.search.includes('touch=1')
  || navigator.maxTouchPoints > 0;
const EYE = 1.7;              // 눈높이 (m)
const RADIUS = 0.38;          // 플레이어 충돌 반경
const WALK = 4.2, RUN = 8.4;  // 이동 속도 (m/s)
const GRAVITY = 22, JUMP_V = 7.6;
const WALL_H = 5;             // 벽 높이
const FLOOR_HEIGHT = 5.2;     // 층간 높이(슬래브 포함)
const PRIMARY_STAIR = Object.freeze({
  xMin: 3.35, xMax: 6.05,
  zBottom: 10.4, zTop: 1.8,
});
const stairways = [PRIMARY_STAIR];
const T = 0.4;                // 벽 두께
const HALL_W = 12;            // 전시실 폭
const DOOR_W = 4, DOOR_H = 3.2;
const PHOTO_MAX_DIM = 0.88;   // 사진 인화 영역 긴 변 (m) — 사진미술관 표준 스케일
const PHOTO_MAT_PAD = 0.115;  // 매트 보드 사방 여백 (m)
const PHOTO_BORDER = 0.035;   // 액자 프레임 테두리 두께 (m)
const PHOTO_GAP = 0.50;       // 액자 외곽 사이 기본 벽 여백 (m)
// 벽면에서 작품 하나가 차지하는 폭(액자 외곽 + 기본 여백). 세로 사진은 폭이 좁아 그에 맞춘 간격을 쓴다.
function photoOuterWidth(aspect) {
  const pw = aspect >= 1 ? PHOTO_MAX_DIM : PHOTO_MAX_DIM * aspect;
  return pw + (PHOTO_MAT_PAD + PHOTO_BORDER) * 2;
}
function widthNeedOf(it) {
  const aspect = it.w > 0 && it.h > 0 ? it.w / it.h : 4 / 3;
  if (it.type === 'video') return aspect >= 1 ? 3.5 : 2.05;
  return photoOuterWidth(aspect) + PHOTO_GAP;
}
// 관람 순서를 유지한 채 K개 벽면에 연속 구간으로 나누어, 가장 빽빽한 벽의 밀도(필요 폭 / 벽 길이)를 최소화한다.
// 앞 벽의 자투리 여백이 마지막 동쪽 벽으로 한꺼번에 밀려 과압축되는 현상을 막는다.
function partitionItemsByWall(items, lineLengths) {
  const n = items.length, k = lineLengths.length;
  if (!k) return [];
  if (k === 1 || !n) return [items.slice(), ...Array.from({ length: Math.max(0, k - 1) }, () => [])];
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + widthNeedOf(items[i]);
  const totalLen = lineLengths.reduce((s, l) => s + Math.max(0, l), 0);
  const avg = totalLen > 0 ? prefix[n] / totalLen : 0;
  const maxCost = Array.from({ length: k + 1 }, () => new Float64Array(n + 1).fill(Infinity));
  const varCost = Array.from({ length: k + 1 }, () => new Float64Array(n + 1).fill(Infinity));
  const splitAt = Array.from({ length: k + 1 }, () => new Int32Array(n + 1));
  maxCost[0][0] = 0; varCost[0][0] = 0;
  for (let step = 1; step <= k; step++) {
    const len = lineLengths[step - 1];
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= j; i++) {
        if (!Number.isFinite(maxCost[step - 1][i])) continue;
        const need = prefix[j] - prefix[i];
        const ratio = len > 0 ? need / len : (need > 0 ? 1e9 : 0);
        const candMax = Math.max(maxCost[step - 1][i], ratio);
        const candVar = varCost[step - 1][i] + (ratio - avg) * (ratio - avg);
        if (candMax < maxCost[step][j] - 1e-7
            || (Math.abs(candMax - maxCost[step][j]) <= 1e-7 && candVar < varCost[step][j])) {
          maxCost[step][j] = candMax;
          varCost[step][j] = candVar;
          splitAt[step][j] = i;
        }
      }
    }
  }
  const result = new Array(k);
  let cur = n;
  for (let step = k; step >= 1; step--) {
    const prev = splitAt[step][cur];
    result[step - 1] = items.slice(prev, cur);
    cur = prev;
  }
  return result;
}
const MAX_TEX = IS_TOUCH ? 512 : 768;   // 일반 감상용 텍스처 크기 상한
// 불투명 물체는 거리순이 아니라 재질이 만들어진 순서대로 그려진다. 그대로 두면 나중에 덮일 면까지 비싼 셰이더로
// 칠하게 되므로, 넓은 면에는 그리는 순서를 정해 가려진 픽셀이 깊이 검사에서 걸러지게 한다.
// 순서만 바꾸는 것이라 화면은 달라지지 않는다.
const DRAW_FLOOR_DIVIDE = -2;    // 위아래 층을 가르는 면(천장, 아래층이 보일 때의 2층 바닥)을 가장 먼저
const DRAW_OCCLUDERS = -1;       // 그다음 문 너머의 방을 가리는 칸막이
const DRAW_AFTER_INTERIOR = 5;   // 다른 것에 덮이는 면(외벽·액자)은 실내를 다 그린 다음
const DRAW_FLOORS = 6;           // 벽·가구가 놓이는 바닥은 그 뒤에
const DRAW_HIDDEN_SLAB = 7;      // 천장과 바닥 사이에 끼어 단면만 보이는 슬래브는 맨 나중에
const DRAW_OUTDOORS = 10;        // 창밖 풍경 (daisen-landscape.js와 같은 순서)
const NEAR_VIDEO = 9;         // 비디오 자동재생 거리
const VIDEO_KEEP_DISTANCE = 13;
const ART_LOAD_DISTANCE = IS_TOUCH ? 16 : 22;
const ART_KEEP_DISTANCE = IS_TOUCH ? 22 : 30;
const ART_VISIBLE_DISTANCE = IS_TOUCH ? 30 : 42;
const MAX_LOADED_PHOTOS = IS_TOUCH ? 36 : 56;
const AUTO_SPEED = 1.1;       // 자동 관람 이동 속도 (m/s) — 아주 천천히
const AUTO_DWELL_PHOTO = 4;   // 사진 앞 감상 시간 (s)
const AUTO_DWELL_VIDEO = 9;   // 영상 앞 감상 시간 (s)

/* ═══════════════════ 비밀의 방 챌린지 (요나고역 9와 3/4승강장) ═══════════════════ */
// 2F 시네마 뒤쪽 표지 → 퀴즈 → 점프맵 → 비밀의 방(프로젝션 해금 + 기네스북).
const SECRET_CLEAR_KEY = 'guest.secretClear.v1';
const PORTAL_W = 3.0, PORTAL_H = 3.4;   // 시네마 동쪽 벽 표지(포털) 개구부 크기
const LAND_TOL = 0.28;                  // 발판 착지 허용 오차 (위에서만 착지)
const platforms = [];   // {minX,maxX,minZ,maxZ, topY} — 위에서만 착지하는 관대한 발판
let secretClearInMemory = false;

function hasSecretClear() {
  if (secretClearInMemory) return true;
  try {
    const record = JSON.parse(localStorage.getItem(SECRET_CLEAR_KEY) || 'null');
    return Boolean(record && Number.isFinite(Number(record.completedAt)));
  } catch {
    return false;
  }
}

const challenge = {
  active: false,   // 퀴즈 통과 후 점프맵 활성
  solved: false,   // 퀴즈 통과 여부
  reached: false,  // 비밀의 방 도달 여부
  armed: true,     // 표지 접근 시 퀴즈 재오픈 가능 여부(존을 벗어나면 재장전)
  pitY: 0,         // 낙사 판정 바닥(월드 Y)
  bounds: null,        // {wallX, endX, zS, zN} 점프맵 영역
  roomTrigger: null,   // {minX,maxX,minZ,maxZ} 도달 판정 박스
};
let secretPortalColliders = [];  // 정답 시 통과 가능하도록 제거할 콜라이더
let secretPortalMesh = null;     // 표지(벽돌 포털) 메시 — 정답 시 열림 연출
let hofGroup = null, hofUnsub = null;   // 명예의 전당(3D 이름 벽)
let secretProjectionCtl = null;         // 영화관 동쪽 벽의 해금형 특별영상 프로젝션

// 한국어 요일 → 일본어 병기 ("(일)" → "(일·日)")
const WEEKDAY_JA = { '일': '日', '월': '月', '화': '火', '수': '水', '목': '木', '금': '金', '토': '土' };
const biDay = (label) => label.replace(/\(([일월화수목금토])\)/, (_, d) => `(${d}·${WEEKDAY_JA[d]})`);

/* ═══════════════════ 기본 셋업 ═══════════════════ */
const app = document.getElementById('app');
let renderer = null;
const GRAPHICS_KEY = 'museum.graphics.v1';
let graphicsPreference;
try { graphicsPreference = localStorage.getItem(GRAPHICS_KEY); } catch {}
const graphics = createGraphicsQuality(graphicsPreference, IS_TOUCH);
// 같은 uniform을 공유해 전시실, 로비, 창밖 풍경을 한 프레임에 전환한다.
const graphicsLevel = { value: graphics.level };
try {
  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(graphics.pixelRatio(window.devicePixelRatio));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  app.appendChild(renderer.domElement);
} catch (err) {
  renderer?.dispose();
  renderer = null;
  console.warn('3D 초기화 실패 — 2D 목록을 이용할 수 있습니다.', err);
}

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xdfe3e8);
scene.fog = new THREE.Fog(0xdfe3e8, 70, 220);

const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.18, 400);
camera.rotation.order = 'YXZ';

const hemiLight = new THREE.HemisphereLight(0xffffff, 0x8a8a80, 0.75);
scene.add(hemiLight);
const sun = new THREE.DirectionalLight(0xfff4e0, 0.7);
sun.position.set(40, 60, 30);
sun.color.setHex(0xfff9f0);
scene.add(sun);

// 실내 환경맵 (반사·간접광 느낌) — 간단한 등장방형 캔버스 → PMREM
(function setupEnvironment() {
  if (!renderer) return;
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, '#fbfaf7');
  grad.addColorStop(0.42, '#c3c1bc');
  grad.addColorStop(0.55, '#96948f');
  grad.addColorStop(1, '#35373a');
  g.fillStyle = grad; g.fillRect(0, 0, 256, 128);
  g.fillStyle = 'rgba(255,255,250,.95)';
  for (let i = 0; i < 4; i++) g.fillRect(i * 64 + 12, 8, 40, 9); // 천장 조명 스트립
  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromEquirectangular(tex).texture;
  tex.dispose(); pmrem.dispose();
})();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  graphics.pause();
  updatePixelRatio();
  renderer?.setSize(window.innerWidth, window.innerHeight);
});

/* ═══════════════════ 프로시저럴 텍스처 (콘크리트/바닥) ═══════════════════ */
function makeConcreteTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#bdbbb6'; g.fillRect(0, 0, 512, 512);
  // 큰 얼룩 (양생 자국)
  for (let i = 0; i < 14; i++) {
    const x = Math.random() * 512, y = Math.random() * 512, r = 50 + Math.random() * 110;
    const v = 165 + Math.random() * 35 | 0;
    const gr = g.createRadialGradient(x, y, r * 0.15, x, y, r);
    gr.addColorStop(0, `rgba(${v},${v},${v - 4},.20)`); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
  }
  // 세로 물자국
  g.globalAlpha = 0.06;
  for (let i = 0; i < 22; i++) {
    const x = Math.random() * 512, w2 = 2 + Math.random() * 7;
    g.fillStyle = Math.random() > 0.5 ? '#8f8d89' : '#d0cec9';
    g.fillRect(x, Math.random() * 200, w2, 180 + Math.random() * 330);
  }
  g.globalAlpha = 1;
  // 얼룩 노이즈
  for (let i = 0; i < 2600; i++) {
    const v = 168 + Math.random() * 40 | 0;
    g.fillStyle = `rgba(${v},${v},${v - 3},${0.05 + Math.random() * 0.08})`;
    const r = 1 + Math.random() * 8;
    g.beginPath(); g.arc(Math.random() * 512, Math.random() * 512, r, 0, 7); g.fill();
  }
  // 패널 이음매
  g.strokeStyle = 'rgba(90,88,84,.5)'; g.lineWidth = 1.5;
  for (let p = 0; p <= 512; p += 256) {
    g.beginPath(); g.moveTo(p, 0); g.lineTo(p, 512); g.stroke();
    g.beginPath(); g.moveTo(0, p); g.lineTo(512, p); g.stroke();
  }
  // 폼타이(form-tie) 홀
  g.fillStyle = 'rgba(105,103,99,.85)';
  for (let x = 64; x < 512; x += 128) for (let y = 64; y < 512; y += 128) {
    g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill();
    g.fillStyle = 'rgba(140,138,134,.5)';
    g.beginPath(); g.arc(x - 1, y - 1, 3, 0, 7); g.fill();
    g.fillStyle = 'rgba(105,103,99,.85)';
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function makeFloorTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#55585c'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 1800; i++) {
    const v = 78 + Math.random() * 22 | 0;
    g.fillStyle = `rgba(${v},${v + 2},${v + 5},${0.06 + Math.random() * 0.06})`;
    g.beginPath(); g.arc(Math.random() * 512, Math.random() * 512, 1 + Math.random() * 6, 0, 7); g.fill();
  }
  g.strokeStyle = 'rgba(40,42,45,.55)'; g.lineWidth = 2;
  g.strokeRect(1, 1, 510, 510);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const concreteTex = makeConcreteTexture();
const floorTex = makeFloorTexture();

// 콘크리트는 재질 하나를 함께 쓴다. 벽마다 다른 무늬 반복 횟수는 텍스처가 아니라 메시의 UV에 곱해 두어(finishMesh)
// 같은 방의 콘크리트 벽을 한 번에 그릴 수 있게 한다. 예전에는 벽마다 재질과 텍스처 사본을 따로 만들었다.
const concreteMaterial = new THREE.MeshStandardMaterial({
  map: concreteTex, roughness: 0.8, metalness: 0.03, envMapIntensity: 0.55 });
finishSurface(concreteMaterial, 'concrete-reveal', `
  float h = p.y >= ${FLOOR_HEIGHT} ? p.y - ${FLOOR_HEIGHT} : p.y;
  float signLight = bell(p.x/1.85)*bell((h-4.05)/1.45);
  float ambient = p.z > 0.0 ? 0.54 + 0.38*smoothstep(-5.0,8.0,p.x) : 0.31;
  outgoingLight *= (ambient + 0.84*signLight) *
    (1.0-0.64*exp(-max(0.0,min(h, ${WALL_H.toFixed(2)}-h))*3.0));
`);
function concreteMat(repeatX, repeatY) {
  return { material: concreteMaterial, repeat: [repeatX, repeatY] };
}
// 재질 또는 {material, repeat} 마감으로 메시를 만든다. 반복 횟수는 UV에 구워 넣는다.
// 콘크리트 외벽은 안쪽 전시벽·가구에 가려지는 부분이 많아 실내를 그린 뒤에 그린다.
function finishMesh(geometry, finish) {
  if (finish.isMaterial) return new THREE.Mesh(geometry, finish);
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * finish.repeat[0], uv.getY(i) * finish.repeat[1]);
  const mesh = new THREE.Mesh(geometry, finish.material);
  mesh.renderOrder = DRAW_AFTER_INTERIOR;
  return mesh;
}
// 유리 한 겹만 그리고 비스듬히 바라볼 때 실내 환경맵의 반사가 짙어지게 한다.
const glassMat = new THREE.MeshPhysicalMaterial({ color: 0xdfeef2, transparent: true, opacity: 0.13, depthWrite: false,
  roughness: 0.05, metalness: 0, side: THREE.DoubleSide, forceSinglePass: true });
const paneWeather = { graphicsLevel };
finishSurface(glassMat, 'window-reflection', `
  float grazing = 1.0-abs(normalize(cameraPosition-p).x);
  diffuseColor.a += 0.45*grazing*grazing;
  if (graphicsLevel > 0 && uRain > 0.01) {
    float pixel = max(0.0001, 0.55 * length(fwidth(p.zy)));
    float top = p.x > 7.0 ? ${WALL_H.toFixed(1)} : 3.4;
    float exposure = 1.0 - smoothstep(0.27, 0.88, mod(p.y, ${FLOOR_HEIGHT}) / top);
    float wet = uRain * exposure * (1.0 - smoothstep(0.005, 0.014, pixel));
    if (wet > 0.001) {
      vec2 drops = paneDrops(p.zy, pixel) * wet;
      // 물방울 위쪽의 어두운 테두리와 아래쪽의 하늘빛을 한 번에 합성한다.
      vec3 sky = vec3(1.15,1.35,1.52) * (0.07 + 0.93 * uDaylight);
      outgoingLight = mix(outgoingLight, vec3(0.012,0.017,0.022), min(1.0,drops.x)) + sky * drops.y;
      diffuseColor.a = mix(diffuseColor.a, 0.76, min(1.0, drops.x));
    }
  }
`, paneWeather, `
  uniform int graphicsLevel;
  uniform float uRain, uDaylight, atmosphereTime;
  vec3 paneSeed(vec2 cell) {
    vec3 s = fract(cell.xyx * vec3(0.1031, 0.1030, 0.0973));
    s += dot(s, s.yzx + 33.33);
    return fract((s.xxy + s.yzz) * s.zyx);
  }
  vec2 paneBead(vec2 d, float r, float pixel) {
    float edge = 1.0 - smoothstep(r-pixel, r+pixel, length(d));
    if (edge <= 0.0) return vec2(0.0);
    float shine = smoothstep(0.04,0.62, -d.y/r) + bell(length(d/r - vec2(-0.28,0.46))*4.8);
    return vec2(1.0, shine) * edge * min(1.0, r/pixel);
  }
  vec2 paneDrops(vec2 p, float pixel) {
    // 유리 표면에 고정한 작은 물방울은 제각각 맺히고 사라진다.
    vec2 grid = p * 8.7;
    vec3 bead = paneSeed(floor(grid));
    float life = fract(atmosphereTime * (0.04 + 0.05 * bead.x) + 11.9 * bead.y);
    float grow = smoothstep(0.0,0.22,life) * (1.0 - smoothstep(0.84,1.0,life));
    vec2 d = (fract(grid) - 0.08 - 0.84 * bead.xy) / 8.7;
    vec2 drops = paneBead(d, 0.0016 + 0.0048 * bead.z * bead.z * grow, pixel) * grow;

    // 커진 방울은 중력으로 흐르며 같은 굽은 경로에 짧고 끊어진 물자국을 남긴다.
    vec2 lane = p * vec2(3.8, 1.1);
    lane.y += floor(lane.x) * 0.618;
    vec3 seed = paneSeed(floor(lane) + 17.0);
    float t = fract(atmosphereTime * (0.08 + 0.12 * seed.y) + seed.z);
    float flow = smoothstep(0.50,0.83,seed.x) * smoothstep(0.0,0.14,t) * (1.0 - smoothstep(0.8,1.0,t));
    float x = (fract(lane.x) - 0.14 - 0.72*seed.y) / 3.8;
    // 표면장력에 잠깐 멈췄다가 다시 흐르는 거리는 방울마다 다르다.
    float travel = mix(smoothstep(0.08,0.47,t), smoothstep(0.49,0.87,t), 0.26 + 0.47*seed.z);
    float y = (fract(lane.y) - 0.81 + 0.73*travel) / 1.1;
    if (flow <= 0.0 || abs(x) > 0.04 || y < -0.04 || y > 0.16) return drops;
    x += 0.004*sin(28.0*p.y+seed.x*14.0) + 0.0015*sin(91.0*p.y);
    float stretch = 0.92 - 0.39 * abs(sin(6.283*t));
    drops += flow * paneBead(vec2(x, y*stretch), 0.0054 + 0.0025*seed.x, pixel);
    float trail = smoothstep(0.0,0.016,y) * (1.0 - smoothstep(0.025,0.155,y));
    float pearls = smoothstep(0.2,0.94,sin(155.0*p.y + 2.0*sin(48.0*p.y+seed.z)));
    return drops + vec2(0.51,0.17) * flow * trail * (0.20+pearls) * bell(x / (0.002 + pixel));
  }
`);
function glassPane(length, height) {
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(length, height), glassMat);
  pane.rotation.y = Math.PI / 2;   // 동쪽 벽면에 세운다
  return pane;
}
const darkMat = new THREE.MeshStandardMaterial({ color: 0x242629, roughness: 0.42, metalness: 0.38, envMapIntensity: 0.85 });
const bronzeMat = new THREE.MeshStandardMaterial({ color: 0x8f7c5e, roughness: 0.42, metalness: 0.55, envMapIntensity: 0.9 });
const portalGlowMat = new THREE.MeshBasicMaterial({ color: 0xf7e8ce, toneMapped: false });
const balustradeGlassMat = new THREE.MeshPhysicalMaterial({
  color: 0xd8eaef, transparent: true, opacity: 0.22, depthWrite: false,
  roughness: 0.06, metalness: 0, side: THREE.DoubleSide, forceSinglePass: true,
});
const woodMat = new THREE.MeshStandardMaterial({ color: 0x74604d, roughness: 0.55, envMapIntensity: 0.6 });

/* ── AO·그림자·워시용 공용 그라데이션 ── */
function alphaGradTex(draw) {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64;
  draw(c.getContext('2d'), c);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
// 아래쪽이 진한 세로 그라데이션 (벽-바닥 접합부 AO)
const vGradTex = alphaGradTex((g, c) => {
  const gr = g.createLinearGradient(0, c.height, 0, 0);
  gr.addColorStop(0, 'rgba(0,0,0,.42)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, c.width, c.height);
});
// 가구 접지 그림자
const rGradTex = alphaGradTex((g, c) => {
  const gr = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  gr.addColorStop(0, 'rgba(0,0,0,.5)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, c.width, c.height);
});
const aoMat = new THREE.MeshBasicMaterial({ map: vGradTex, transparent: true, depthWrite: false, toneMapped: false });
const furnitureShadow = new THREE.MeshBasicMaterial({ map: rGradTex, transparent: true, depthWrite: false, toneMapped: false, opacity: 0.8 });
// 그림자 면의 크기는 액자의 1.45배다. 사진 비율이 바뀌면 액자와 함께 늘어난다.
const shadowMat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false,
  map: alphaGradTex(g => {
    g.fillStyle = 'rgba(22,17,12,.48)';
    g.filter = 'blur(2px)';
    g.fillRect(10, 10, 44, 44);
  }) });

// 벽 밑 AO (벽면에 세로로)
function aoWall(cx, cz, len, rotY, h = 0.6, yBase = 0) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(len, h), aoMat);
  m.position.set(cx, yBase + h / 2 + 0.002, cz); m.rotation.y = rotY;
  m.renderOrder = 2; scene.add(m); return m;
}
// 바닥 AO (벽에서 멀어지며 옅어짐) — rotZ: 진한 모서리 방향 (π/2=동, -π/2=서, 0=남, π=북)
function aoFloor(cx, cz, len, rotZ, d = 0.5, yBase = 0) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(len, d), aoMat);
  m.rotation.set(-Math.PI / 2, 0, rotZ);
  m.position.set(cx, yBase + 0.004, cz);
  m.renderOrder = 2; scene.add(m); return m;
}
// 걸레받이
function baseboard(cx, cz, len, alongX, yBase = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(alongX ? len : 0.05, 0.09, alongX ? 0.05 : len), darkMat);
  m.position.set(cx, yBase + 0.045, cz); scene.add(m); return m;
}

/* ═══════════════════ 텍스트 캔버스 플레인 ═══════════════════ */
function textPlane(lines, w, h, opt = {}) {
  const scale = 256;
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale); c.height = Math.round(h * scale);
  const g = c.getContext('2d');
  if (opt.bg) { g.fillStyle = opt.bg; g.fillRect(0, 0, c.width, c.height); }
  if (opt.accent) {
    const pad = Math.round(c.width * 0.06);
    g.fillStyle = opt.accent;
    g.fillRect(pad, Math.round(c.height * 0.08), c.width - pad * 2, Math.max(2, Math.round(scale * 0.012)));
  }
  if (opt.border) {
    g.strokeStyle = opt.border;
    g.lineWidth = Math.max(2, Math.round(scale * 0.01));
    g.strokeRect(g.lineWidth / 2, g.lineWidth / 2, c.width - g.lineWidth, c.height - g.lineWidth);
  }
  g.fillStyle = opt.color || '#3a3a38';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const n = lines.length;
  const topPad = opt.accent ? c.height * 0.08 : 0;
  const bodyH = c.height - topPad;
  lines.forEach((ln, i) => {
    g.font = `${ln.weight || 300} ${(ln.size || 0.1) * scale}px "Helvetica Neue","Apple SD Gothic Neo","Hiragino Kaku Gothic ProN","Noto Sans KR","Noto Sans JP",sans-serif`;
    if (ln.spacing) { try { g.letterSpacing = `${ln.spacing * scale}px`; } catch (e) {} }
    g.fillStyle = ln.color || opt.color || '#3a3a38';
    g.fillText(ln.text, c.width / 2, topPad + bodyH * (i + 0.5) / n, c.width * 0.9);
    try { g.letterSpacing = '0px'; } catch (e) {}
  });
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: tex, transparent: !opt.bg, toneMapped: false })
  );
  return m;
}

// 벽면에서 살짝 떠 있는 박물관 안내판(입체 명판 + 그림자)
function museumPlaque(lines, w, h, { x, y, z, rotY = 0, bg = '#1a1c20', accent = '#a68f68', border = 'rgba(255,255,255,0.12)', depth = 0.04 } = {}) {
  const backing = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, h + 0.08, depth), darkMat);
  const nx = Math.sin(rotY), nz = Math.cos(rotY);
  backing.position.set(x + nx * (depth / 2), y, z + nz * (depth / 2));
  backing.rotation.y = rotY;
  scene.add(backing);
  const face = textPlane(lines, w, h, { bg, accent, border });
  face.position.set(x + nx * (depth + 0.006), y, z + nz * (depth + 0.006));
  face.rotation.y = rotY;
  scene.add(face);
  return face;
}

/* ═══════════════════ 충돌 ═══════════════════ */
const colliders = []; // {minX,maxX,minZ,maxZ}
function addCollider(cx, cz, sx, sz, floor = 0) {
  colliders.push({ minX: cx - sx / 2, maxX: cx + sx / 2, minZ: cz - sz / 2, maxZ: cz + sz / 2, floor });
}
function wallBox(cx, cy, cz, sx, sy, sz, mat, collide = true, floor = 0) {
  const m = finishMesh(new THREE.BoxGeometry(sx, sy, sz), mat);
  m.position.set(cx, cy, cz);
  scene.add(m);
  if (collide) addCollider(cx, cz, sx, sz, floor);
  return m;
}
// 문(개구부) 있는 가로벽: z 위치에, x 범위 [xa, xb]
function dividerWall(z, xa, xb, mat, floor = 0, yBase = 0) {
  const doorL = -DOOR_W / 2, doorR = DOOR_W / 2;
  const segs = [];
  if (doorL - xa > 0.01) segs.push([xa, doorL]);
  if (xb - doorR > 0.01) segs.push([doorR, xb]);
  // 칸막이는 문 너머의 방을 대부분 가리므로 가장 먼저 그린다.
  for (const [a, b] of segs) {
    wallBox((a + b) / 2, yBase + WALL_H / 2, z, b - a, WALL_H, T, mat, true, floor).renderOrder = DRAW_OCCLUDERS;
  }
  // 문 위 인방(lintel)
  wallBox(0, yBase + (DOOR_H + WALL_H) / 2, z, DOOR_W, WALL_H - DOOR_H, T, mat, false, floor)
    .renderOrder = DRAW_OCCLUDERS;
  // 문틀(리빌): 벽면과 동일 평면이 생기지 않도록 벽을 1cm씩 파고들게 배치 (z-fighting 방지)
  for (const dx of [-1, 1]) {
    const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.16, DOOR_H + 0.07, T + 0.1), darkMat);
    jamb.position.set(dx * (DOOR_W / 2 + 0.07), yBase + (DOOR_H + 0.07) / 2, z);
    scene.add(jamb);
    addCollider(dx * (DOOR_W / 2 + 0.07), z, 0.16, T + 0.1, floor);
  }
  const head = new THREE.Mesh(new THREE.BoxGeometry(DOOR_W + 0.3, 0.16, T + 0.1), darkMat);
  head.position.set(0, yBase + DOOR_H + 0.03, z);
  scene.add(head);
  // 문틀 상단 매입 간접조명 라인(임계선을 따라 다음 전시실로 시선을 이끈다)
  const thresholdLight = new THREE.Mesh(new THREE.BoxGeometry(DOOR_W - 0.18, 0.022, 0.035), portalGlowMat);
  thresholdLight.position.set(0, yBase + DOOR_H - 0.055, z);
  scene.add(thresholdLight);
}

/* ═══════════════════ 고정 구조물 병합 ═══════════════════ */
// 벽·걸레받이·계단 디딤판처럼 지은 뒤 움직이지 않는 메시를, 같은 재질끼리 한 메시로 합친다.
// 메시 하나가 드로우콜 하나이므로 방 하나에 수십 번이던 호출이 재질 수만큼으로 줄어든다.
// 합친 뒤에는 개별 메시가 사라지므로, 나중에 따로 움직이거나 숨기거나 클릭 대상으로 쓸 메시에는
// userData.dynamic = true 를 표시해 둔다. (재질을 혼자 쓰는 메시는 합칠 상대가 없어 그대로 남는다.)
function mergeStaticMeshes(parent) {
  const sets = new Map();
  for (const child of parent.children) {
    if (!child.isMesh || child.isInstancedMesh || child.children.length || child.userData.dynamic) continue;
    // 지은 뒤 자리가 바뀌지 않는 메시는 매 프레임 행렬을 다시 계산하지 않는다.
    child.updateMatrix(); child.matrixAutoUpdate = false;
    const { position, normal, uv } = child.geometry.attributes;
    if (!position || !normal || !uv || Array.isArray(child.material) || !child.visible) continue;
    const key = `${child.material.uuid}:${child.renderOrder}`;
    if (!sets.has(key)) sets.set(key, []);
    sets.get(key).push(child);
  }
  const point = new THREE.Vector3(), normalMatrix = new THREE.Matrix3();
  for (const meshes of sets.values()) {
    if (meshes.length < 2) continue;
    let vertexCount = 0, indexCount = 0;
    for (const { geometry } of meshes) {
      vertexCount += geometry.attributes.position.count;
      indexCount += geometry.index ? geometry.index.count : geometry.attributes.position.count;
    }
    const positions = new Float32Array(vertexCount * 3), normals = new Float32Array(vertexCount * 3);
    const uvs = new Float32Array(vertexCount * 2);
    const indices = new (vertexCount > 65535 ? Uint32Array : Uint16Array)(indexCount);
    let v = 0, i = 0;
    for (const mesh of meshes) {
      const { position, normal, uv } = mesh.geometry.attributes, index = mesh.geometry.index;
      normalMatrix.getNormalMatrix(mesh.matrix);
      for (let k = 0; k < position.count; k++) {
        point.fromBufferAttribute(position, k).applyMatrix4(mesh.matrix).toArray(positions, (v + k) * 3);
        point.fromBufferAttribute(normal, k).applyMatrix3(normalMatrix).normalize().toArray(normals, (v + k) * 3);
        uvs[(v + k) * 2] = uv.getX(k); uvs[(v + k) * 2 + 1] = uv.getY(k);
      }
      if (index) for (let k = 0; k < index.count; k++) indices[i++] = index.getX(k) + v;
      else for (let k = 0; k < position.count; k++) indices[i++] = v + k;
      v += position.count;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    const merged = new THREE.Mesh(geometry, meshes[0].material);
    merged.name = 'merged-static'; merged.renderOrder = meshes[0].renderOrder;
    merged.matrixAutoUpdate = false;
    for (const mesh of meshes) parent.remove(mesh);
    for (const mesh of meshes) {
      const stillUsed = sharedGeometries.has(mesh.geometry)
        || parent.children.some(child => child.geometry === mesh.geometry);
      if (!stillUsed) mesh.geometry.dispose();
    }
    parent.add(merged);
  }
}

/* ═══════════════════ 작품(액자) ═══════════════════ */
// 공용 플레이스홀더 텍스처 (가로·세로 액자 모두 대칭 여백을 유지하는 정사각 비율)
const placeholderTex = (() => {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#f4f2ee'; g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#dedbd5'; g.fillRect(14, 14, 100, 100);
  g.fillStyle = '#b5b2ac'; g.font = '10px sans-serif'; g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('· · ·', 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();

const artworks = [];      // {item, group, plane, frameSet, frameIndex, loaded, loading, tex, roomIdx, pos, isVideo, video, vtex, idxInDay}
const frameGeo = new THREE.BoxGeometry(1, 1, 1);
const frameMat = new THREE.MeshStandardMaterial({ color: 0x16171a, roughness: 0.30, metalness: 0.28, envMapIntensity: 1.0 });
const shadowGeo = new THREE.PlaneGeometry(1, 1);
const artworkPlaneGeo = new THREE.PlaneGeometry(1, 1);
const sharedGeometries = new Set([frameGeo, shadowGeo, artworkPlaneGeo]);   // 병합 뒤에도 계속 쓰는 지오메트리
// 스크린 둘레의 사각 빛 번짐 — 프로젝터 빛이 벽면에 번진 느낌 (타원 글로우는 조명 얼룩처럼 보였음)
const projSpillTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  // 캔버스 밖에 사각형을 그리고 그림자만 남겨 부드러운 사각 글로우를 얻는다.
  g.shadowColor = 'rgba(255,250,238,0.9)';
  g.shadowBlur = 42;
  g.shadowOffsetX = 512;
  g.fillStyle = '#fff';
  g.fillRect(46 - 512, 46, 164, 164);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
})();
const projectionGlowMat = new THREE.MeshBasicMaterial({
  map: projSpillTex, transparent: true, opacity: 0.55, depthWrite: false,
  toneMapped: false, blending: THREE.AdditiveBlending,
});
const beamMat = new THREE.MeshBasicMaterial({
  color: 0xfff6e2, transparent: true, opacity: 0.03, depthWrite: false,
  side: THREE.DoubleSide, toneMapped: false, blending: THREE.AdditiveBlending,
});
const VIDEO_RAISE = 0.55;     // 영상은 사진 걸이선보다 높은 벽면에 투사
const PROJECTOR_DIST = 3.1;   // 벽면-프로젝터 거리
const PROJECTOR_Y = 2.2;      // 스크린 중심 기준 프로젝터 로컬 높이

// 프로젝터 렌즈에서 스크린 네 모서리로 퍼지는 광선 볼륨
function updateBeamGeometry(art) {
  const hw = art.pw / 2 + 0.12, hh = art.ph / 2 + 0.12;
  const a = [0, PROJECTOR_Y - 0.02, PROJECTOR_DIST - 0.22];
  const corners = [[-hw, -hh, 0.02], [hw, -hh, 0.02], [hw, hh, 0.02], [-hw, hh, 0.02]];
  const tris = [];
  // 아래 면은 빼서 밑에서 올려다볼 때 면들이 겹쳐 보이는 난반사를 줄인다.
  for (let i = 1; i < 4; i++) tris.push(a, corners[i], corners[(i + 1) % 4]);
  art.beamGeo.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3));
  art.beamGeo.computeBoundingSphere();
}

/* ── 사진 액자와 벽 그림자: 방마다 한 번에 그린다 ──
   예전에는 사진 한 점이 그림자·액자·사진 세 번의 드로우콜을 썼다. 액자와 그림자는 모양·재질이 모두 같으므로
   방 단위 InstancedMesh 두 개로 묶어, 사진이 100점 걸린 방에서도 두 번만 그린다. */
function createFrameSet(count) {
  const frames = new THREE.InstancedMesh(frameGeo, frameMat, count);
  // 사진을 먼저 그린 뒤에 그려서, 사진 뒤에 가려지는 액자 앞면은 칠하지 않는다.
  frames.renderOrder = DRAW_AFTER_INTERIOR;
  const shadows = new THREE.InstancedMesh(shadowGeo, shadowMat, count);
  shadows.renderOrder = 1;
  for (const mesh of [frames, shadows]) { mesh.count = 0; mesh.raycast = () => {}; mesh.userData.dynamic = true; }
  return { frames, shadows };
}
const framePlacement = new THREE.Matrix4(), framePart = new THREE.Matrix4();
const frameHidden = new THREE.Matrix4().makeScale(0, 0, 0);
// 작품 크기·위치·표시 여부가 바뀔 때 해당 칸의 행렬을 다시 쓴다. 숨긴 작품은 크기 0으로 둔다.
function syncFrame(art) {
  const set = art.frameSet;
  if (!set) return;
  if (art.group.visible) {
    const w = art.w + art.border * 2, h = art.h + art.border * 2;
    art.group.updateMatrix();
    set.frames.setMatrixAt(art.frameIndex, framePlacement.multiplyMatrices(art.group.matrix,
      framePart.makeScale(w, h, 0.055).setPosition(0, 0, 0.028)));
    set.shadows.setMatrixAt(art.frameIndex, framePlacement.multiplyMatrices(art.group.matrix,
      framePart.makeScale(w * 1.45, h * 1.45, 1).setPosition(0, -0.04, 0.004)));
  } else {
    set.frames.setMatrixAt(art.frameIndex, frameHidden);
    set.shadows.setMatrixAt(art.frameIndex, frameHidden);
  }
  set.frames.instanceMatrix.needsUpdate = true;
  set.shadows.instanceMatrix.needsUpdate = true;
}
function setArtVisible(art, visible) {
  if (art.group.visible === visible) return;
  art.group.visible = visible;
  syncFrame(art);
}

function fitArtworkToAspect(art, aspect) {
  if (!Number.isFinite(aspect) || aspect <= 0) return;
  let pw, ph;
  if (aspect >= 1) { pw = art.maxDim; ph = art.maxDim / aspect; }
  else { ph = art.maxDim; pw = art.maxDim * aspect; }
  // 실제 화면비가 슬롯보다 넓으면 옆 작품과 겹치지 않게 축소한다.
  if (art.isVideo && art.slotW) {
    const limit = Math.max(1.1, art.slotW - 0.35);
    if (pw > limit) { ph *= limit / pw; pw = limit; }
  } else if (!art.isVideo && art.slotW) {
    const maxPhotoW = Math.max(0.45, art.slotW - (art.matPad + art.border) * 2 - 0.18);
    if (pw > maxPhotoW) { ph *= maxPhotoW / pw; pw = maxPhotoW; }
  }

  const w = pw + art.matPad * 2;
  const h = ph + art.matPad * 2;
  art.aspect = aspect;
  art.pw = pw; art.ph = ph;
  art.w = w; art.h = h;
  syncFrame(art);
  if (art.projectionGlow) art.projectionGlow.scale.set(pw + 0.7, ph + 0.7, 1);
  if (art.beamGeo) updateBeamGeometry(art);
  if (art.caption) art.caption.position.y = -ph / 2 - 0.2;

  // 사진 텍스처에는 매트가 합성되어 있고, 영상은 원본 화면 비율만 사용한다.
  art.plane.scale.set(art.isVideo ? pw : w, art.isVideo ? ph : h, 1);
}

function createArtwork(item, roomIdx, idxInDay, dayLabel) {
  const isVideo = item.type === 'video';
  const aspect = item.w / item.h;
  // 사진 영역 크기 (최대변 기준)
  const maxDim = isVideo ? 2.0 : PHOTO_MAX_DIM;
  const mat = isVideo ? 0 : PHOTO_MAT_PAD;  // 사진만 매트(여백) 사용
  const border = isVideo ? 0 : PHOTO_BORDER; // 영상은 벽면 직접 투사

  const group = new THREE.Group();
  let projectionGlow = null;
  let beam = null;
  let beamGeo = null;
  let caption = null;
  if (isVideo) {
    // 프로젝터가 벽에 직접 투사한 듯 화면 둘레에 부드러운 광량만 남긴다.
    projectionGlow = new THREE.Mesh(shadowGeo, projectionGlowMat);
    projectionGlow.position.z = 0.006;
    projectionGlow.renderOrder = 1;
    group.add(projectionGlow);
    // 천장 프로젝터 리그(봉+본체+렌즈): 영상이 꺼져 있어도 투사 지점임을 보여 준다.
    const ceilLocal = WALL_H - 1.6 - VIDEO_RAISE; // group은 yBase+1.6+VIDEO_RAISE 높이에 놓인다
    const rodH = ceilLocal - PROJECTOR_Y - 0.075;
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, rodH, 8), frameMat);
    rod.position.set(0, PROJECTOR_Y + 0.075 + rodH / 2, PROJECTOR_DIST);
    group.add(rod);
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.15, 0.36), frameMat);
    body.position.set(0, PROJECTOR_Y, PROJECTOR_DIST);
    group.add(body);
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.06, 12), darkMat);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(0, PROJECTOR_Y - 0.02, PROJECTOR_DIST - 0.2);
    group.add(lens);
    beamGeo = new THREE.BufferGeometry();
    beam = new THREE.Mesh(beamGeo, beamMat);
    beam.renderOrder = 3;
    beam.visible = false;
    group.add(beam);
    caption = textPlane([
      { text: 'PROJECTED FILM', size: 0.065, weight: 600, spacing: 0.025, color: '#6e6b65' },
      { text: `DAY ${item.day} · No.${String(idxInDay).padStart(3, '0')}`, size: 0.065, color: '#918e87' },
    ], 1.4, 0.3);
    caption.position.z = 0.012;
    group.add(caption);
  }
  // 사진의 액자와 벽면 드롭섀도는 방마다 한 번에 그린다 (createFrameSet).
  // 사진/매트 합성 플레인
  const plane = new THREE.Mesh(
    artworkPlaneGeo,
    new THREE.MeshBasicMaterial({ map: placeholderTex, toneMapped: false })
  );
  plane.position.z = isVideo ? 0.014 : 0.06;
  plane.renderOrder = isVideo ? 2 : 0;
  if (isVideo) {
    plane.visible = false;
    projectionGlow.visible = false;
  }
  group.add(plane);

  const art = { item, group, plane, frameSet: null, frameIndex: -1, projectionGlow, beam, beamGeo, caption,
                border, maxDim, matPad: mat, isVideo, roomIdx, idxInDay, dayLabel,
                loaded: false, loading: false, tex: null, video: null, vtex: null, pos: new THREE.Vector3() };
  fitArtworkToAspect(art, aspect);
  plane.userData.art = art;
  artworks.push(art);
  return art;
}

// 슬롯에 작품 배치: slot = {x, y, z, rotY} — 영상은 사진 걸이선보다 높이 투사한다.
function placeArtwork(art, slot) {
  const y = slot.y + (art.isVideo ? VIDEO_RAISE : 0);
  art.group.position.set(slot.x, y, slot.z);
  art.group.rotation.y = slot.rotY;
  art.pos.set(slot.x, y, slot.z);
  scene.add(art.group);
}

/* ── 사진 텍스처 로딩(매트+캡션 합성) ── */
const loadQueue = [];
const finishQueue = [];   // 디코딩까지 끝나 합성만 남은 사진
let activeLoads = 0;
// 가까이서 정면으로 보는 한 장만 고화질로 올린다. 기존 썸네일은 남겨 시선을 옮기거나
// 원본 로딩이 실패해도 빈 액자가 나타나지 않게 한다.
let detailTarget = null;
function setDetailTarget(next, now) {
  if (next !== detailTarget && detailTarget) {
    detailTarget.cancelLoad?.();
    if (detailTarget.detailTex) {
      detailTarget.plane.material.map = detailTarget.tex;
      detailTarget.detailTex.dispose();
      detailTarget.detailTex = null;
    }
  }
  const stable = next === detailTarget;
  detailTarget = next;
  if (next && stable && !next.detailTex && !next.loading && !next.queued
      && (!next.retryAt || now >= next.retryAt)) {
    next.queued = true;
    loadQueue.push(next);
  }
}
// 걷는 동안에는 한 프레임에 한 장씩만 합성해 GPU에 올린다. 캐시에 있던 사진이 한꺼번에 도착해도
// 한 프레임에 몰리지 않는다. 화면이 가려져 있을 때는 기다릴 까닭이 없으므로 모두 처리한다.
function finishLoads(max) {
  while (max-- > 0 && finishQueue.length) finishQueue.shift()();
}
// 합성 캔버스는 GPU에 올린 뒤에는 쓰이지 않는다. 비워서 사진 한 장이 차지하는 메모리를 절반으로 줄인다.
// (그래픽 컨텍스트가 복구되면 다시 올릴 원본이 없으므로 그때는 사진을 새로 불러온다 — 아래 webglcontextrestored)
function releaseCanvasAfterUpload(texture) {
  texture.onUpdate = () => {
    texture.onUpdate = null;
    texture.image.width = texture.image.height = 0;
  };
}
function pumpLoads() {
  while (activeLoads < 4 && loadQueue.length) {
    const art = loadQueue.shift();
    art.queued = false;
    const detail = art === detailTarget && art.loaded;
    if ((art.loaded && !detail) || art.loading || !art.wanted) continue;
    art.loading = true; activeLoads++;
    let settled = false;
    const settle = () => {
      if (settled) return false;
      settled = true; clearTimeout(watchdog);
      activeLoads--; art.loading = false;
      return true;
    };
    const img = new Image();
    const cancelLoad = (retry) => {
      if (!settle()) return;
      img.onload = null; img.onerror = null; img.src = '';
      art.cancelLoad = null;
      if (retry) art.retryAt = performance.now() + 10000;
      pumpLoads();
    };
    art.cancelLoad = () => cancelLoad(false);
    // 응답 없는 요청은 중단하고 잠시 뒤에만 재시도한다.
    const watchdog = setTimeout(() => cancelLoad(true), 20000);
    img.onload = () => {
      clearTimeout(watchdog);   // 응답은 도착했다. 남은 일은 이 화면이 직접 한다.
      // 디코딩을 메인 스레드 밖에서 마친 뒤에 합성한다. 그러지 않으면 drawImage가 그 자리에서
      // 디코딩하느라 걷는 도중에 화면이 멈칫한다.
      const decoded = img.decode ? img.decode().catch(() => {}) : Promise.resolve();
      decoded.then(() => { if (!settled) finishQueue.push(finish); });
    };
    const finish = () => {
      if (!settle()) return;
      art.cancelLoad = null;
      if (!art.wanted || (detail && art !== detailTarget)) { pumpLoads(); return; }
      // manifest의 메타데이터가 아니라 브라우저가 실제로 디코딩한 크기에 액자를 맞춘다.
      if (!detail) fitArtworkToAspect(art, img.naturalWidth / img.naturalHeight);
      // 다운스케일 + 매트/캡션 합성
      const limit = detail ? (IS_TOUCH ? 896 : 1280) : MAX_TEX;
      const ratio = Math.min(1, limit / Math.max(img.width, img.height));
      const iw = Math.round(img.width * ratio), ih = Math.round(img.height * ratio);
      const padX = Math.round(iw * art.matPad / art.pw);
      const padY = Math.round(ih * art.matPad / art.ph);
      const c = document.createElement('canvas');
      c.width = iw + padX * 2; c.height = ih + padY * 2;
      const g = c.getContext('2d');
      g.fillStyle = '#f7f4ee'; g.fillRect(0, 0, c.width, c.height);
      if (!art.isVideo) {
        // 매트 바깥 테두리의 미세한 프레임 안쪽 음영
        const edge = Math.max(2, Math.round(Math.min(padX, padY) * 0.08));
        g.fillStyle = 'rgba(20,18,15,.06)';
        g.fillRect(0, 0, c.width, edge);
        g.fillRect(0, 0, edge, c.height);
      }
      g.drawImage(img, padX, padY, iw, ih);
      if (!art.isVideo) {
        // 45° 경사 컷 박물관 매트 보드 음영(상·좌 그림자 + 하·우 종이 단면 하이라이트)
        const bevel = Math.max(2, Math.round(Math.min(padX, padY) * 0.055));
        g.fillStyle = 'rgba(25,21,16,.24)';
        g.fillRect(padX, padY, iw, bevel);
        g.fillRect(padX, padY, bevel, ih);
        g.fillStyle = 'rgba(255,253,248,.85)';
        g.fillRect(padX - bevel, padY + ih, iw + bevel * 2, bevel);
        g.fillRect(padX + iw, padY - bevel, bevel, ih + bevel * 2);
        g.strokeStyle = 'rgba(0,0,0,.18)'; g.lineWidth = 1;
        g.strokeRect(padX - .5, padY - .5, iw + 1, ih + 1);
      }
      if (!art.isVideo && padY > 14) {
        g.fillStyle = '#7b7770';
        g.font = `500 ${Math.max(10, padY * 0.28)}px "Helvetica Neue",sans-serif`;
        g.textAlign = 'center';
        g.fillText(`${art.dayLabel}  ·  No.${String(art.idxInDay).padStart(3, '0')}`,
          c.width / 2, ih + padY + padY * 0.58);
      }
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
      releaseCanvasAfterUpload(tex);
      if (detail) art.detailTex = tex;
      else {
        art.tex = tex;
        art.thumbSize = Math.max(iw, ih);
      }
      art.loaded = true; art.lastUsed = performance.now();
      if (!art.isVideo) {
        art.plane.material.map = tex;
      } else if (!art.video) {
        // 대기 중 프로젝션: 첫 프레임 포스터를 살짝 어둡게 투사해 둔다.
        art.plane.material.map = tex;
        art.plane.material.color.setHex(0xb4b2ae);
        art.plane.visible = true;
        art.projectionGlow.visible = true;
      }
      art.plane.material.needsUpdate = true;
      pumpLoads();
    };
    img.onerror = () => {
      if (!settle()) return;
      art.cancelLoad = null;
      art.retryAt = performance.now() + 10000;
      pumpLoads();
    };
    // 영상은 mp4를 <img>로 읽을 수 없으므로 반드시 썸네일만 사용한다.
    img.src = detail ? art.item.file : art.item.thumb || (art.isVideo ? '' : art.item.file);
  }
}
// 영상 재생 리소스만 해제 — 포스터가 있으면 대기 화면으로 되돌린다.
function releaseVideoPlayback(art) {
  if (art.video) {
    art.video.pause(); art.video.removeAttribute('src'); art.video.load();
    if (art.vtex) art.vtex.dispose();
    art.video = null; art.vtex = null;
  }
  art.beam.visible = false;
  if (art.tex) {
    art.plane.material.map = art.tex;
    art.plane.material.color.setHex(0xb4b2ae);
    art.plane.material.needsUpdate = true;
  } else {
    art.plane.visible = false;
    art.projectionGlow.visible = false;
    art.loaded = false; // 포스터가 없으면 다음 갱신 때 썸네일을 로드한다.
  }
}

function unloadArt(art) {
  if (detailTarget === art) setDetailTarget(null);
  if (art.isVideo) releaseVideoPlayback(art);
  art.plane.material.map = placeholderTex;
  art.plane.material.color.setHex(0xffffff);
  art.plane.material.needsUpdate = true;
  if (art.tex) { art.tex.dispose(); art.tex = null; }
  if (art.isVideo) {
    art.plane.visible = false;
    art.projectionGlow.visible = false;
  }
  art.loaded = false;
}

// 비워 둔 합성 캔버스로는 텍스처를 되살릴 수 없으므로, 그래픽 컨텍스트가 복구되면 사진을 새로 불러온다.
renderer?.domElement.addEventListener('webglcontextrestored', () => {
  for (const art of artworks) if (art.tex) unloadArt(art);
  lastRoomCheck = -1e9;
});

function enforcePhotoBudget() {
  const loaded = artworks.filter(a => !a.isVideo && a.loaded && a.tex);
  if (loaded.length <= MAX_LOADED_PHOTOS) return;
  loaded.sort((a, b) => {
    if (a.loadTarget !== b.loadTarget) return a.loadTarget ? 1 : -1;
    const da = a.pos.distanceToSquared(player.pos), db = b.pos.distanceToSquared(player.pos);
    if (da !== db) return db - da;
    return (a.lastUsed || 0) - (b.lastUsed || 0);
  });
  for (let i = 0; i < loaded.length - MAX_LOADED_PHOTOS; i++) unloadArt(loaded[i]);
}

/* ═══════════════════ 미술관 건축 ═══════════════════ */
const rooms = []; // {floor, elevation, label, zFrom(남,큰z), zTo(북,작은z), W, group}
let spawnPoint = new THREE.Vector3(0, EYE, 10);
const floorSpawnPoints = [];
// 자동 관람 경로: {x, z, floor, art?} — art가 있으면 그 앞에 멈춰 감상한다.
const tourStops = [];

function cylinderBetween(a, b, radius, material) {
  const direction = new THREE.Vector3().subVectors(b, a);
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, direction.length(), 10), material);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  scene.add(mesh);
  return mesh;
}

function stairOpening(stair) {
  return {
    xMin: stair.xMin - 0.12, xMax: stair.xMax + 0.12,
    zMin: stair.zTop - 0.25, zMax: stair.zBottom + 0.25,
  };
}

function rectsAroundOpenings(xMin, xMax, zMin, zMax, openings) {
  const clipped = openings.map(opening => ({
    xMin: Math.max(xMin, opening.xMin), xMax: Math.min(xMax, opening.xMax),
    zMin: Math.max(zMin, opening.zMin), zMax: Math.min(zMax, opening.zMax),
  })).filter(opening => opening.xMin < opening.xMax && opening.zMin < opening.zMax);
  const xs = [...new Set([xMin, xMax, ...clipped.flatMap(o => [o.xMin, o.xMax])])].sort((a, b) => a - b);
  const zs = [...new Set([zMin, zMax, ...clipped.flatMap(o => [o.zMin, o.zMax])])].sort((a, b) => a - b);
  const rects = [];
  for (let xi = 0; xi < xs.length - 1; xi++) {
    for (let zi = 0; zi < zs.length - 1; zi++) {
      const xa = xs[xi], xb = xs[xi + 1], za = zs[zi], zb = zs[zi + 1];
      const cx = (xa + xb) / 2, cz = (za + zb) / 2;
      if (clipped.some(o => cx > o.xMin && cx < o.xMax && cz > o.zMin && cz < o.zMax)) continue;
      rects.push([xa, xb, za, zb]);
    }
  }
  return rects;
}

function buildStaircase(stair) {
  const steps = 26;
  const width = stair.xMax - stair.xMin;
  const run = stair.zBottom - stair.zTop;
  const depth = run / steps;
  const rise = FLOOR_HEIGHT / steps;
  const centerX = (stair.xMin + stair.xMax) / 2;
  const stepMat = new THREE.MeshStandardMaterial({ color: 0xd8d5ce, roughness: 0.72, metalness: 0.03 });
  if (stair === PRIMARY_STAIR) finishSurface(stepMat, 'sunlit-stairs', `
    float sunlit = smoothstep(5.05,5.16,p.x+p.y*0.40);
    outgoingLight *= 0.38+0.79*sunlit*windowSun;
  `, { windowSun: windowLighting.windowSun }, 'uniform vec3 windowSun;');

  // 뜬 계단: 얇은 디딤판 + 양옆 경사 보(스트링거)만 남겨 계단 아래가 트여 보이게 한다.
  const treadT = 0.09;
  for (let i = 0; i < steps; i++) {
    const top = rise * (i + 1);
    const step = new THREE.Mesh(new THREE.BoxGeometry(width, treadT, depth + 0.06), stepMat);
    step.position.set(centerX, top - treadT / 2, stair.zBottom - depth * (i + 0.5));
    scene.add(step);
  }
  const slope = Math.atan2(FLOOR_HEIGHT, run);
  const beamLen = Math.hypot(FLOOR_HEIGHT, run) + 0.3;
  for (const x of [stair.xMin + 0.06, stair.xMax - 0.06]) {
    const stringer = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.34, beamLen), darkMat);
    stringer.rotation.x = slope;
    stringer.position.set(x, FLOOR_HEIGHT / 2 - 0.26, (stair.zBottom + stair.zTop) / 2);
    scene.add(stringer);
  }

  // 계단 양옆 난간과 손잡이
  const railMat = new THREE.MeshStandardMaterial({ color: 0x2b2d30, roughness: 0.35, metalness: 0.65 });
  for (const x of [stair.xMin, stair.xMax]) {
    cylinderBetween(
      new THREE.Vector3(x, 1.0, stair.zBottom),
      new THREE.Vector3(x, FLOOR_HEIGHT + 1.0, stair.zTop),
      0.045, railMat
    );
    for (let i = 0; i <= 6; i++) {
      const p = i / 6;
      const base = p * FLOOR_HEIGHT;
      const z = stair.zBottom - run * p;
      cylinderBetween(new THREE.Vector3(x, base + 0.05, z), new THREE.Vector3(x, base + 1.0, z), 0.028, railMat);
    }
  }

  // 중간에서 옆으로 떨어지지 않도록 층별 충돌 난간을 둔다.
  const railZ = (stair.zBottom + stair.zTop) / 2;
  for (const floor of [0, 1]) {
    addCollider(stair.xMin - 0.08, railZ, 0.16, run, floor);
    addCollider(stair.xMax + 0.08, railZ, 0.16, run, floor);
  }
  // 계단 뒤(높은 쪽)로 1층에서 파고들어 순간이동하지 못하게 막는다.
  addCollider(centerX, stair.zTop - 0.28, width + 0.2, 0.2, 0);

  // 2층 계단 개구부 둘레의 건축용 강화유리 안전 난간(북쪽 진입면 제외 3면)
  const o = stairOpening(stair);
  const oW = o.xMax - o.xMin, oL = o.zMax - o.zMin;
  const oCx = (o.xMin + o.xMax) / 2, oCz = (o.zMin + o.zMax) / 2;
  const bY = FLOOR_HEIGHT;
  const addBalustradeEdge = (cx, cz, len, alongX) => {
    const shoe = new THREE.Mesh(
      new THREE.BoxGeometry(alongX ? len : 0.06, 0.06, alongX ? 0.06 : len), darkMat);
    shoe.position.set(cx, bY + 0.03, cz); scene.add(shoe);
    const cap = new THREE.Mesh(
      new THREE.BoxGeometry(alongX ? len + 0.04 : 0.055, 0.045, alongX ? 0.055 : len + 0.04), railMat);
    cap.position.set(cx, bY + 0.98, cz); scene.add(cap);
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(len, 0.89), balustradeGlassMat);
    pane.position.set(cx, bY + 0.51, cz);
    if (!alongX) pane.rotation.y = Math.PI / 2;
    pane.renderOrder = 3;
    scene.add(pane);
    const posts = Math.max(2, Math.round(len / 2.6));
    for (let i = 0; i <= posts; i++) {
      const t = -len / 2 + (len / posts) * i;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.98, 0.038), railMat);
      post.position.set(alongX ? cx + t : cx, bY + 0.49, alongX ? cz : cz + t);
      scene.add(post);
    }
  };
  addBalustradeEdge(o.xMin, oCz, oL, false);
  addBalustradeEdge(o.xMax, oCz, oL, false);
  addBalustradeEdge(oCx, o.zMax, oW, true);
  // 2층에서 계단 남쪽 개구부로 발을 헛디디지 않게 막는다 (계단 하강 시 중간에서 이미 1층으로 전환됨).
  addCollider(oCx, o.zMax + 0.04, oW + 0.16, 0.16, 1);

  // 바닥에 단단히 선 스틸 안내 스텔레(공중에 떠 보이지 않게)
  const signX = stair.signSide === 'left' ? stair.xMin - 0.72 : stair.xMax + 0.72;
  const signZ = stair.zBottom + 0.04;
  const stele = new THREE.Mesh(new THREE.BoxGeometry(1.16, 1.52, 0.075), darkMat);
  stele.position.set(signX, 0.76, signZ);
  scene.add(stele);
  const steleBase = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.04, 0.24), darkMat);
  steleBase.position.set(signX, 0.02, signZ);
  scene.add(steleBase);
  const steleTrim = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.018, 0.085), bronzeMat);
  steleTrim.position.set(signX, 1.52, signZ);
  scene.add(steleTrim);
  const steleShadow = new THREE.Mesh(new THREE.PlaneGeometry(1.65, 0.65), furnitureShadow);
  steleShadow.rotation.x = -Math.PI / 2;
  steleShadow.position.set(signX, 0.008, signZ);
  steleShadow.renderOrder = 2;
  scene.add(steleShadow);
  const signLines = [
    { text: stair.label || 'STAIRS · 2F', size: 0.106, weight: 600, spacing: 0.022, color: '#f3f0e8' },
    { text: 'DAY 3 · DAY 4', size: 0.070, spacing: 0.022, color: '#c8bc9e' },
  ];
  for (const dir of [1, -1]) {
    const face = textPlane(signLines, 1.06, 0.56, { bg: '#1b1d21', accent: '#a68f68' });
    face.position.set(signX, 1.16, signZ + dir * 0.041);
    if (dir < 0) face.rotation.y = Math.PI;
    scene.add(face);
  }
}

/* ═══════════════════ 2층 영상 상영실(시어터) ═══════════════════ */
// 우에다 쇼지 미술관의 영상실 오마주. 전체 사진·영상을 잔잔하게 순환 상영한다.
// 사진은 느린 줌(켄 번스)과 페이드, 영상은 중간 10초만 재생한다.
let cinemaCtl = null;   // 슬라이드쇼 컨트롤러
let cinemaInfo = null;  // {cz, screenX, screenY, viewX, roomIdx} — 자동 관람 경로용
const CINEMA_MIRROR = false;  // 앞면을 바라보는 스크린 회전은 원본의 좌우를 바꾸지 않는다.
const CINEMA_MAX_TEX = IS_TOUCH ? 1024 : 1600;

// 비밀의 방을 완주한 브라우저에만 나타나는 동쪽 벽 프로젝션.
// 영상 파일은 세로형이므로 실제 메타데이터 비율에 맞춰 높이를 고정하고 폭을 조절한다.
function buildSecretProjection(def, cz) {
  const yBase = def.elevation;
  const screenH = 3.6;
  const initialAspect = 9 / 16;
  const screenCenterY = yBase + 2.35;
  const initiallyUnlocked = hasSecretClear();
  const group = new THREE.Group();
  group.position.set(def.W / 2 - 0.025, screenCenterY, cz);
  group.rotation.y = -Math.PI / 2;   // 동쪽 벽에서 영화관 안쪽(-x)을 향함
  group.visible = initiallyUnlocked && Boolean(REWARD_VIDEO);
  scene.add(group);

  const glow = new THREE.Mesh(shadowGeo, projectionGlowMat);
  glow.position.z = 0.006;
  glow.renderOrder = 1;
  glow.visible = false;
  group.add(glow);

  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(screenH * initialAspect, screenH),
    new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false })
  );
  plane.position.z = 0.014;
  plane.renderOrder = 2;
  plane.visible = false;
  group.add(plane);

  // 천장 프로젝터 리그와 투사광. 일반 영상 작품과 같은 재질을 써서 전시 톤을 맞춘다.
  const ceilLocal = WALL_H - (screenCenterY - yBase);
  const rodH = Math.max(0.1, ceilLocal - PROJECTOR_Y - 0.075);
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, rodH, 8), frameMat);
  rod.position.set(0, PROJECTOR_Y + 0.075 + rodH / 2, PROJECTOR_DIST);
  group.add(rod);
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.15, 0.36), frameMat);
  body.position.set(0, PROJECTOR_Y, PROJECTOR_DIST);
  group.add(body);
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.06, 12), darkMat);
  lens.rotation.x = Math.PI / 2;
  lens.position.set(0, PROJECTOR_Y - 0.02, PROJECTOR_DIST - 0.2);
  group.add(lens);
  const beamGeo = new THREE.BufferGeometry();
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.renderOrder = 3;
  beam.visible = false;
  group.add(beam);

  const viewerArt = {
    isVideo: true,
    item: { type: 'video', file: REWARD_VIDEO, mobileFile: REWARD_MOBILE_VIDEO },
    specialLabel: '비밀의 방 특별영상 · 秘密の部屋 特別映像',
    video: null,
  };
  plane.userData.art = viewerArt;

  const ctl = {
    group, plane, glow, beam, beamGeo, viewerArt,
    video: null,
    vtex: null,
    unlocked: initiallyUnlocked,

    fit(aspect) {
      if (!Number.isFinite(aspect) || aspect <= 0) return;
      const screenW = screenH * aspect;
      plane.geometry.dispose();
      plane.geometry = new THREE.PlaneGeometry(screenW, screenH);
      glow.scale.set(screenW + 0.7, screenH + 0.7, 1);
      const hw = screenW / 2 + 0.12, hh = screenH / 2 + 0.12;
      const apex = [0, PROJECTOR_Y - 0.02, PROJECTOR_DIST - 0.22];
      const corners = [[-hw, -hh, 0.02], [hw, -hh, 0.02], [hw, hh, 0.02], [-hw, hh, 0.02]];
      const tris = [];
      for (let i = 1; i < 4; i++) tris.push(apex, corners[i], corners[(i + 1) % 4]);
      beamGeo.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3));
      beamGeo.computeBoundingSphere();
    },

    setUnlocked(unlocked) {
      this.unlocked = Boolean(unlocked);
      group.visible = this.unlocked && Boolean(REWARD_VIDEO);
      if (!this.unlocked) this.release();
    },

    ensureVideo() {
      if (this.video || !REWARD_VIDEO) return;
      const video = document.createElement('video');
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.crossOrigin = 'anonymous';
      video.src = cinemaVideoSource(viewerArt.item, true); // 벽 투사용이라 가벼운 파일로 충분하다.
      video.addEventListener('loadedmetadata', () => {
        if (this.video === video) this.fit(video.videoWidth / video.videoHeight);
      }, { once: true });
      video.addEventListener('loadeddata', () => {
        if (this.video !== video) return;
        plane.visible = true;
        glow.visible = true;
      }, { once: true });
      video.addEventListener('error', () => {
        if (this.video === video) this.release();
      }, { once: true });
      this.video = video;
      viewerArt.video = video;
      const vtex = new THREE.VideoTexture(video);
      vtex.colorSpace = THREE.SRGBColorSpace;
      this.vtex = vtex;
      plane.material.map = vtex;
      plane.material.needsUpdate = true;
    },

    release() {
      if (this.video) {
        this.video.pause();
        this.video.removeAttribute('src');
        this.video.load();
      }
      if (this.vtex) this.vtex.dispose();
      this.video = null;
      this.vtex = null;
      viewerArt.video = null;
      plane.material.map = null;
      plane.material.needsUpdate = true;
      plane.visible = false;
      glow.visible = false;
      beam.visible = false;
    },

    canInteract() {
      return this.unlocked && group.visible && plane.visible
        && group.position.distanceTo(player.pos) < 8;
    },

    update() {
      if (!this.unlocked || !REWARD_VIDEO) return;
      const sameFloor = player.floor === def.floor;
      const distance = sameFloor ? group.position.distanceTo(player.pos) : Infinity;
      if (distance < NEAR_VIDEO && !viewerOpen) {
        this.ensureVideo();
        if (this.video) {
          this.video.play().catch(() => {});
          beam.visible = true;
        }
      } else if (this.video) {
        if (distance > VIDEO_KEEP_DISTANCE) this.release();
        else {
          this.video.pause();
          beam.visible = false;
        }
      }
    },
  };
  ctl.fit(initialAspect);
  secretProjectionCtl = ctl;
}

function buildCinema(def, roomGroup) {
  const { W, L, zFrom, zTo } = def;
  const yBase = def.elevation;
  const cz = (zFrom + zTo) / 2;

  const wallMat = new THREE.MeshStandardMaterial({
    color: 0x191a1e, roughness: 0.92, metalness: 0.0, envMapIntensity: 0.25 });
  // 서쪽(스크린) 벽 — 스크린 뒤로 "비밀의 방" 포털 개구부를 남긴다.
  const gLo = cz - PORTAL_W / 2, gHi = cz + PORTAL_W / 2;
  const zLo = cz - (L + 0.2) / 2, zHi = cz + (L + 0.2) / 2;
  // 외벽은 안쪽 마감면(innerMat)에 거의 다 가려지므로 그 뒤에 그려 가려진 면을 칠하지 않는다.
  for (const shell of [
    wallBox(-W / 2 - T / 2, yBase + WALL_H / 2, (zLo + gLo) / 2, T, WALL_H, gLo - zLo, wallMat, true, def.floor),
    wallBox(-W / 2 - T / 2, yBase + WALL_H / 2, (gHi + zHi) / 2, T, WALL_H, zHi - gHi, wallMat, true, def.floor),
    wallBox(-W / 2 - T / 2, yBase + (PORTAL_H + WALL_H) / 2, cz, T, WALL_H - PORTAL_H, PORTAL_W, wallMat, false, def.floor),
    // 동쪽 벽 (솔리드)
    wallBox(W / 2 + T / 2, yBase + WALL_H / 2, cz, T, WALL_H, L + 0.2, wallMat, true, def.floor),
  ]) shell.renderOrder = DRAW_AFTER_INTERIOR;
  const innerMat = cinemaWallMaterial(yBase, cz, W / 2);
  const westSeg = (segCz, segLen) => {
    if (segLen <= 0.02) return;
    const p = new THREE.Mesh(new THREE.PlaneGeometry(segLen, WALL_H), innerMat);
    p.position.set(-W / 2 + 0.02, yBase + WALL_H / 2, segCz); p.rotation.y = Math.PI / 2;
    scene.add(p);
  };
  westSeg((cz - L / 2 + gLo) / 2, gLo - (cz - L / 2));
  westSeg((gHi + cz + L / 2) / 2, (cz + L / 2) - gHi);
  const westLintel = new THREE.Mesh(new THREE.PlaneGeometry(PORTAL_W, WALL_H - PORTAL_H), innerMat);
  westLintel.position.set(-W / 2 + 0.02, yBase + (PORTAL_H + WALL_H) / 2, cz); westLintel.rotation.y = Math.PI / 2;
  scene.add(westLintel);
  const eastInner = new THREE.Mesh(new THREE.PlaneGeometry(L, WALL_H), innerMat);
  eastInner.position.set(W / 2 - 0.02, yBase + WALL_H / 2, cz); eastInner.rotation.y = -Math.PI / 2;
  scene.add(eastInner);
  buildSecretProjection(def, cz);
  baseboard(-W / 2 + 0.03, cz, L, false, yBase);
  baseboard(W / 2 - 0.03, cz, L, false, yBase);

  // ── 스크린 (서쪽 벽, 방을 향해 +x) ──
  const screenW = 6.8, screenH = screenW * 9 / 16;   // 16:9, ≈3.83
  const screenY = yBase + 0.95 + screenH / 2;
  const screenX = -W / 2 + 0.2;   // 스크린 면 (방을 향해 +x). 베젤은 이보다 뒤에 둔다.
  // 검은 베젤 프레임 — 스크린 뒤(서쪽)에 놓아 테두리만 보이게 한다
  const bezel = new THREE.Mesh(
    new THREE.BoxGeometry(0.12, screenH + 0.34, screenW + 0.34),
    new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 0.5, metalness: 0.25 }));
  bezel.position.set(-W / 2 + 0.06, screenY, cz);
  bezel.renderOrder = DRAW_AFTER_INTERIOR;   // 스크린 바탕면에 덮이는 앞면은 칠하지 않는다
  scene.add(bezel);
  const screenBase = new THREE.Mesh(new THREE.PlaneGeometry(screenW, screenH),
    new THREE.MeshBasicMaterial({ color: 0x050608, toneMapped: false }));
  screenBase.position.set(screenX, screenY, cz); screenBase.rotation.y = Math.PI / 2;
  screenBase.userData.dynamic = true;   // 클릭 판정에 쓰는 메시
  scene.add(screenBase);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(screenW, screenH),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, toneMapped: false }));
  screen.position.set(screenX + 0.02, screenY, cz); screen.rotation.y = Math.PI / 2;
  screen.renderOrder = 2;
  scene.add(screen);
  // 화면 빛 번짐 — 어두운 방을 은은히 비춘다
  const spill = new THREE.Mesh(new THREE.PlaneGeometry(screenW + 3.4, screenH + 3.4),
    new THREE.MeshBasicMaterial({ map: projSpillTex, transparent: true, opacity: 0,
      depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending }));
  spill.position.set(screenX + 0.01, screenY, cz); spill.rotation.y = Math.PI / 2;
  spill.renderOrder = 1;
  scene.add(spill);

  // "요나고역 9와 3/4승강장" 표시 — 스크린 맨 아래에 걸쳐 입구 개구부(빈틈)를 덮는다. 비밀의 방 단서.
  // 영상과는 아주 살짝(≈0.03m)만 겹치고, 나머지는 스크린 하단~바닥의 빈틈을 가린다.
  const platLabel = textPlane([
    { text: 'YONAGO STATION · PLATFORM 9¾', size: 0.2, weight: 700, spacing: 0.08, color: '#f2d675' },
    { text: '요나고역 9와 3/4승강장 · 米子駅9と3/4番線', size: 0.1, color: '#e8e6e1' },
  ], screenW, 1.05, { bg: '#0a0a0c' });
  platLabel.position.set(screenX + 0.05, screenY - screenH / 2 - 0.5, cz);
  platLabel.rotation.y = Math.PI / 2;
  platLabel.renderOrder = 3;
  scene.add(platLabel);
  platLabel.userData.dynamic = true;    // 포털이 열릴 때 따로 사라진다
  challenge.signMesh = platLabel;

  // 상영실 안내판 (입체 명판)
  museumPlaque([
    { text: 'CINEMA · シアター', size: 0.19, weight: 600, spacing: 0.06, color: '#f3f0e8' },
    { text: '상영실 · 전체 기록 영상 · 上映室', size: 0.105, color: '#c5bcab' },
  ], 3.3, 0.88, { x: 0, y: yBase + DOOR_H + 0.82, z: zFrom + T / 2, rotY: 0, bg: '#16181c' });

  // ── 좌석: 스크린(서쪽)을 향한 오크 벤치 3열, 중앙 통로(1.7m)를 비운다 ──
  const rowX = [1.4, 2.9, 4.4];
  const benchZ0 = cz - 3.8, benchZ1 = cz + 3.8;
  const aisleHalf = 0.85;
  for (const bx of rowX) {
    for (const side of [-1, 1]) {
      const z0 = side < 0 ? benchZ0 : cz + aisleHalf;
      const seatLen = side < 0 ? (cz - aisleHalf) - benchZ0 : benchZ1 - (cz + aisleHalf);
      if (seatLen <= 0.6) continue;
      const seatCz = z0 + seatLen / 2;
      addOakBench(scene, { x: bx, y: yBase, z: seatCz, width: 0.52, length: seatLen, planks: 2, shadowMat: furnitureShadow });
      addCollider(bx, seatCz, 0.54, seatLen, def.floor);
    }
  }

  cinemaInfo = { cz, screenX, screenY, viewX: 2.4, roomIdx: rooms.length,
    screen: new THREE.Vector3(screenX, screenY, cz), screenBase };

  const cinemaScreen = createCinemaScreen(THREE, {
    screen, spill, width: screenW, height: screenH, mirror: CINEMA_MIRROR,
  });
  async function loadSlot(item, signal) {
    if (item.type === 'video') {
      let video = document.createElement('video');
      // 자동상영은 10초 발췌를 무음으로 보여 줄 뿐이라 PC에서도 가벼운 파일(긴 변 960px·30fps)을 쓴다.
      // 원본(60fps, 세로는 1080×1920)은 집중 감상에서만 재생한다.
      const src = cinemaVideoSource(item, true);
      let meta;
      try { meta = await prepareCinemaVideo(video, src, signal); }
      catch (error) {
        if (signal.aborted || src === item.file) throw error;
        video = document.createElement('video');
        meta = await prepareCinemaVideo(video, item.file, signal);
      }
      const vtex = new THREE.VideoTexture(video); vtex.colorSpace = THREE.SRGBColorSpace;
      return { type: 'video', video, vtex, ...meta };
    }
    return new Promise((resolve, reject) => {
      const img = new Image();
      let settled = false;
      const cleanup = () => { settled = true; clearTimeout(timer); signal.removeEventListener('abort', abort); img.onload = img.onerror = null; };
      const fail = error => { cleanup(); img.src = ''; reject(error); };
      const abort = () => fail(new DOMException('Cancelled', 'AbortError'));
      const timer = setTimeout(() => fail(new Error('Photo preparation timed out')), 15000);
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) { abort(); return; }
      // 큰 사진(최대 1600px)을 메인 스레드에서 디코딩하면 상영 중 화면 전환이 끊기므로 먼저 디코딩을 끝낸다.
      img.onload = () => (img.decode ? img.decode().catch(() => {}) : Promise.resolve()).then(compose);
      const compose = () => {
        if (settled) return;   // 디코딩을 기다리는 사이에 취소되었거나 시간이 다 됐다
        cleanup();
        const ratio = Math.min(1, CINEMA_MAX_TEX / Math.max(img.width, img.height));
        const cv = document.createElement('canvas');
        cv.width = Math.round(img.width * ratio); cv.height = Math.round(img.height * ratio);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        const tex = new THREE.CanvasTexture(cv);
        tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
        resolve({ type: 'photo', tex, aspect: cv.width / cv.height });
      };
      img.onerror = () => fail(new Error('Photo unavailable'));
      img.src = item.file || item.thumb;
    });
  }
  cinemaCtl = createCinemaPlayback({
    items: def.items.slice(), load: loadSlot,
    firstIndex: new URLSearchParams(location.search).get('preview') === 'cinema-video'
      ? Math.max(0, def.items.findIndex(item => item.type === 'video'))
      : new URLSearchParams(location.search).get('preview') === 'cinema-portrait'
        ? Math.max(0, def.items.findIndex(item => item.type === 'video' && item.w < item.h)) : 0,
    ...cinemaScreen,
    onError(error) { if (error.name !== 'AbortError') console.warn('상영 준비 실패 — 다음 기록으로 이동', error); },
  });
  cinemaCtl.screen = screen;
  cinemaCtl.isNear = () => player.floor === def.floor && Math.abs(player.pos.z - cz) < L / 2 + 2
    && Math.abs(player.pos.x) < W / 2;
  cinemaCtl.tick = dt => {
    const near = cinemaCtl.isNear();
    cinemaCtl.update(dt, near, !controlsActive || viewerOpen || document.hidden);
    cinemaWatchBtn.hidden = !near || !controlsActive || viewerOpen;
    document.body.classList.toggle('cinema-prompt', !cinemaWatchBtn.hidden);
  };

}

/* ═══════════════════ 비밀의 방 챌린지 빌드 (요나고역 9와 3/4승강장) ═══════════════════ */
// 시네마 동쪽 벽 포털(표지) → 어두운 통로 안의 점프맵 → 비밀의 방.
function buildSecretEntrance(def) {
  const yBase = def.elevation;
  const cz = (def.zFrom + def.zTo) / 2;
  const wallX = -(def.W / 2 + T / 2);        // 시네마 서쪽(스크린) 벽면 x
  const zS = cz - 3.0, zN = cz + 3.0;        // 통로 z 경계
  const endX = -32.5;                         // 통로 서쪽 끝
  const topY = yBase;                         // 발판/도착 기준 높이
  const pitY = yBase - 4.0;                   // 낙사 바닥
  const ceilY = yBase + WALL_H;

  challenge.bounds = { wallX, endX, zS, zN, cz };
  challenge.pitY = pitY;
  challenge.roomTrigger = { minX: endX, maxX: -29.2, minZ: zS, maxZ: zN };

  const darkMatL = new THREE.MeshStandardMaterial({ color: 0x14151a, roughness: 0.96, metalness: 0.02, envMapIntensity: 0.2 });
  const platMat = new THREE.MeshStandardMaterial({ color: 0x9c978c, roughness: 0.72, metalness: 0.03,
    emissive: 0x14110c, emissiveIntensity: 0.12, envMapIntensity: 0.3 });

  // 포털(스크린) 콜라이더 — 정답 전에는 막혀 있다. 스크린 자체가 표지 역할.
  addCollider(wallX + 0.06, cz, 0.24, PORTAL_W, def.floor);
  secretPortalColliders.push(colliders[colliders.length - 1]);
  secretPortalMesh = null;   // 벽돌 없이 스크린이 곧 포털 (표지는 화면 하단 라벨)

  /* ── 어두운 통로 외곽(벽·천장·구덩이 바닥) — 스크린 뒤 서쪽으로 뻗는다 ── */
  const midX = (wallX + endX) / 2, corrLen = Math.abs(endX - wallX), corrW = zN - zS;
  wallBox(midX, yBase + WALL_H / 2, zS, corrLen, WALL_H, T, darkMatL, true, def.floor);   // 남쪽 벽
  wallBox(midX, yBase + WALL_H / 2, zN, corrLen, WALL_H, T, darkMatL, true, def.floor);   // 북쪽 벽
  wallBox(endX, yBase + WALL_H / 2, cz, T, WALL_H, corrW + T, darkMatL, true, def.floor); // 서쪽 끝 벽
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(corrLen, corrW), new THREE.MeshBasicMaterial({ color: 0x0c0d10, side: THREE.BackSide }));
  ceil.rotation.x = -Math.PI / 2; ceil.position.set(midX, ceilY - 0.02, cz); scene.add(ceil);
  const pit = new THREE.Mesh(new THREE.BoxGeometry(corrLen, 0.4, corrW), darkMatL);
  pit.position.set(midX, pitY - 0.2, cz); scene.add(pit);

  /* ── 발판 (서쪽으로 계단식) ── */
  const addPlatform = (minX, maxX, minZ, maxZ) => {
    platforms.push({ minX, maxX, minZ, maxZ, topY });
    const thick = 0.32;
    const m = new THREE.Mesh(new THREE.BoxGeometry(maxX - minX, thick, maxZ - minZ), platMat);
    m.position.set((minX + maxX) / 2, topY - thick / 2, (minZ + maxZ) / 2);
    scene.add(m);
  };
  addPlatform(-12.0, wallX, zS + 0.1, zN - 0.1);   // 시작 발판(스크린 벽 뒤 — 극장 바닥으로 튀어나오지 않게)
  const pZ0 = cz - 1.3, pZ1 = cz + 1.3;
  addPlatform(-16.5, -14.3, pZ0, pZ1);
  addPlatform(-20.7, -18.5, pZ0, pZ1);
  addPlatform(-24.9, -22.7, pZ0, pZ1);
  addPlatform(-29.1, -26.9, pZ0, pZ1);
  addPlatform(endX + 0.2, -29.0, zS + 0.1, zN - 0.1);    // 도착(비밀의 방) 바닥

  /* ── 비밀의 방: 명예의 전당(3D 이름 벽) ── */
  hofGroup = new THREE.Group();
  hofGroup.position.set(endX + T / 2 + 0.12, yBase, cz);   // 서쪽 끝 벽면 앞(가려지지 않게)
  hofGroup.rotation.y = Math.PI / 2;   // +x(방 안쪽=플레이어)를 향함
  scene.add(hofGroup);
  renderHallOfFame([]);
}

function renderHallOfFame(entries) {
  if (!hofGroup) return;
  hofGroup.clear();
  const title = textPlane([
    { text: '명예의 전당 · HALL OF FAME', size: 0.22, weight: 700, spacing: 0.05, color: '#f2d675' },
    { text: '비밀의 방 도전 성공자 · クリア者', size: 0.11, color: '#cfc9bb' },
  ], 4.6, 1.0, {});
  title.position.set(0, 3.1, 0);
  hofGroup.add(title);
  const names = entries.slice(0, 12);
  if (!names.length) {
    const empty = textPlane([{ text: '첫 도전자가 되어 보세요 · 最初のクリア者になろう', size: 0.12, color: '#8f8c85' }], 4.4, 0.4, {});
    empty.position.set(0, 2.2, 0); hofGroup.add(empty);
    return;
  }
  names.forEach((e, i) => {
    const label = (e.name || '익명') + (e.school ? '   ·   ' + e.school : '');
    const t = textPlane([{ text: label, size: 0.15, weight: 500, color: '#f0eee9' }], 4.4, 0.34, {});
    t.position.set(0, 2.5 - i * 0.34, 0);
    hofGroup.add(t);
  });
}

/* ═══════════════════ 마스코트 입간판(전신대) ═══════════════════ */
// 요나고미나미 · 설악 두 학교 마스코트를 실물 크기 컷아웃 입간판으로 세운다.
// assets/seolibeoli.png: 정사각(투명 배경), 내용은 하단 정렬(발끝이 이미지 밑변),
// 상단 22%가 여백 → 판 밑변을 바닥에 두면 캐릭터가 바닥에 서 있게 된다.
function buildStandee(x, z, floor, faceX, faceZ, charHeight = 1.5) {
  const yBase = floor * FLOOR_HEIGHT;
  const rotY = Math.atan2(faceX - x, faceZ - z);
  const group = new THREE.Group();
  group.position.set(x, yBase, z);
  group.rotation.y = rotY;
  scene.add(group);

  const CONTENT_FRAC = 390 / 500;          // 세로 내용 비율(측정값)
  const planeH = charHeight / CONTENT_FRAC;
  const planeW = planeH;                    // 정사각 이미지
  const bottomGap = 0.02;

  const tex = new THREE.TextureLoader().load('assets/seolibeoli.png', (t) => {
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  });
  const frontMat = new THREE.MeshStandardMaterial({
    map: tex, transparent: true, alphaTest: 0.5, side: THREE.FrontSide,
    roughness: 0.9, metalness: 0, envMapIntensity: 0.4,
  });
  const cutoutGeo = new THREE.PlaneGeometry(planeW, planeH);
  const cutout = new THREE.Mesh(cutoutGeo, frontMat);
  cutout.position.y = bottomGap + planeH / 2;
  cutout.position.z = 0.006;
  cutout.renderOrder = 2;
  group.add(cutout);

  // 투명 윤곽을 뒤로 여러 겹 쌓아 얇은 합판처럼 보이는 단면과 뒷면을 만든다.
  const standeeDepth = 0.06;
  const edgeLayers = 6;
  // 불투명 컷아웃으로 그린다. 겹친 6장 가운데 카메라에 가장 가까운 한 장만 칠해지고 나머지는 깊이 검사로 건너뛴다.
  const edgeMat = new THREE.MeshStandardMaterial({
    map: tex, color: 0x5a5046, alphaTest: 0.5, alphaToCoverage: true,
    side: THREE.DoubleSide, roughness: 0.96, metalness: 0,
  });
  for (let i = 1; i <= edgeLayers; i++) {
    const edge = new THREE.Mesh(cutoutGeo, edgeMat);
    edge.position.set(0, bottomGap + planeH / 2, -standeeDepth * i / edgeLayers);
    edge.renderOrder = 1;
    group.add(edge);
  }

  // 받침대(원형)
  const baseR = Math.max(0.44, charHeight * 0.34);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(baseR, baseR + 0.05, 0.07, 28),
    new THREE.MeshStandardMaterial({ color: 0x6f5c47, roughness: 0.6, metalness: 0.05 }));
  base.position.y = 0.035; group.add(base);
  // 뒤쪽 지지대(이젤 다리)
  const strut = new THREE.Mesh(new THREE.BoxGeometry(0.07, charHeight * 0.75, 0.045), darkMat);
  strut.position.set(0, charHeight * 0.38, -0.17);
  strut.rotation.x = -0.26; group.add(strut);
  // 바닥 접지 그림자
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(planeW * 0.92, baseR * 2.5), furnitureShadow);
  shadow.rotation.x = -Math.PI / 2; shadow.position.set(0, 0.006, 0.05);
  shadow.renderOrder = 2; group.add(shadow);

  addCollider(x, z, baseR * 1.8, baseR * 1.5, floor);
  mergeStaticMeshes(group);   // 단면 6장을 한 번에 그린다 (앞쪽 장부터 그려 뒤쪽 장은 깊이 검사로 걸러진다)
  return group;
}

function buildMuseum(manifest) {
  const byDay = [[], [], [], []];
  for (const it of manifest.items) byDay[it.day - 1].push(it);
  const dayShort = ['7/12', '7/13', '7/14', '7/15'];
  const daySegments = []; // 자동 관람: 날짜별 관람 지점 목록 (1–4)

  // 방 길이: 작품별 필요 폭의 합이 벽면에 여유(8%) 있게 들어가도록 역산한다.
  // 벽면 길이(pad 2.4, pPad 3.4 기준): 서쪽 L-4.8, 가벽 양면 각 L-7.6, 동쪽 L-4.8.
  const SLACK = 1.08;
  const dayDefs = byDay.map((items, i) => {
    const count = items.length;
    const usePartition = count > 34;
    const need = items.reduce((s, it) => s + widthNeedOf(it), 0) * SLACK;
    const L = Math.max(12, Math.ceil(usePartition ? (need + 24.8) / 4 : (need + 9.6) / 2));
    const floor = i < 2 ? 0 : 1;
    return { type: 'hall', day: i + 1, floor, elevation: floor * FLOOR_HEIGHT,
      W: HALL_W, L, need, usePartition, label: `${floor + 1}F · ${biDay(manifest.days[i])}`, items };
  });
  // 2층 영상 상영실(시어터) — 우에다 쇼지 미술관의 영상실 오마주.
  // 전체 사진·영상을 잔잔하게 순환 상영하는 어두운 방. 로비와 Day 4 사이에 둔다.
  const cinemaDef = { type: 'cinema', floor: 1, elevation: FLOOR_HEIGHT,
    W: 14, L: 13, label: '2F · CINEMA · シアター', items: manifest.items };
  // Day 3은 동쪽 벽 일부가 계단 개구부에 잘리므로(동쪽 벽 L-12.6) 그만큼 방을 늘린다.
  if (dayDefs[2].usePartition) {
    dayDefs[2].L = Math.max(dayDefs[2].L, Math.ceil((dayDefs[2].need + 32.6) / 4));
  }
  // Day 2의 동쪽 벽은 계단 위쪽 끝(2층 평면 기준)까지만 사용 가능:
  // eastLen = L1 + L2 − (L3 + L4) − 0.6 이므로 필요 길이를 만족하는 L2를 역산.
  // 2층에 시어터를 끼워 넣어 평면이 길어진 만큼 Day 2도 계단까지 더 늘린다.
  if (dayDefs[1].usePartition) {
    dayDefs[1].L = Math.max(dayDefs[1].L, Math.ceil(
      (dayDefs[1].need + 20.6 + dayDefs[2].L + dayDefs[3].L + cinemaDef.L - dayDefs[0].L) / 4));
  }

  /* ── 1층과 2층을 같은 평면 위에 쌓아 배치 ── */
  // 2층은 Day 2 끝 계단으로 올라온 관람객이 북쪽에서 진입하므로 Day 3을 북쪽, Day 4를 남쪽에 둔다.
  // 전체 동선: 로비 → Day 1 → Day 2 → 계단 → Day 3 → Day 4 → 2층 로비 → 중앙 계단으로 하강.
  const floorDefs = [
    [{ type: 'lobby', floor: 0, elevation: 0, W: 16, L: 14, label: '1F · ENTRANCE HALL' },
      dayDefs[0], dayDefs[1]],
    [{ type: 'lobby', floor: 1, elevation: FLOOR_HEIGHT, upper: true,
       W: 16, L: 14, label: '2F · UPPER HALL' }, cinemaDef, dayDefs[3], dayDefs[2]],
  ];
  for (const defs of floorDefs) {
    let floorZ = 14;
    for (const def of defs) {
      def.zFrom = floorZ;
      def.zTo = floorZ - def.L;
      floorZ = def.zTo;
    }
  }
  const roomDefs = floorDefs.flat();
  // Day 2 관람 동선의 끝(북쪽)에 계단을 두어 사진을 다 본 뒤 2층으로 오르게 한다.
  // 2층 평면은 1층보다 짧으므로, 랜딩이 2층(Day 3 북쪽 끝) 안에 놓이도록 z를 2층 기준으로 잡는다.
  stairways.length = 1;
  stairways.push({
    // 중앙 관람 통로를 비우고 동쪽 벽 쪽에 계단 전용 영역을 둔다.
    xMin: 3.0, xMax: 5.45,
    zBottom: dayDefs[2].zTo + 9.0,
    zTop: dayDefs[2].zTo + 2.0,
    label: 'NEXT · DAY 3',
    signSide: 'left',
  });

  openingBoxes.length = 0;
  for (const o of stairways.map(stairOpening)) {
    openingBoxes.push(new THREE.Box3(new THREE.Vector3(o.xMin, WALL_H - 0.1, o.zMin),
      new THREE.Vector3(o.xMax, FLOOR_HEIGHT + 0.1, o.zMax)));
  }

  /* ── 층별 바닥과 2층 슬래브 ── */
  const day2WindowBounds = { zMin: stairways[1].zBottom + 1.2, zMax: dayDefs[1].zFrom - 3.2 };
  const lighting = [];
  for (const defs of floorDefs) {
    const yBase = defs[0].elevation;
    const zEnd = defs[defs.length - 1].zTo;
    const totalL = 14 - zEnd;
    const floorTexI = floorTex.clone(); floorTexI.needsUpdate = true;
    floorTexI.repeat.set(16 / 4, totalL / 4);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTexI, roughness: 0.3, metalness: 0.06, envMapIntensity: 0.85,
    });
    lighting.push(createGalleryLighting(defs.filter(d => d.type === 'hall'), floorMat, WALL_H, IS_TOUCH, graphicsLevel,
      defs[0].floor === 0 ? day2WindowBounds : null, windowLighting));
    if (defs[0].floor === 1) upperFloorMaterial = floorMat;
    const fullZMin = zEnd - 4, fullZMax = 18;
    const openings = stairways.map(stairOpening);
    const rects = defs[0].floor === 0
      ? [[-12, 12, fullZMin, fullZMax]]
      // 동쪽 유리벽 밖으로 슬래브가 튀어나와 2층의 수면 전망을 가리지 않게 한다.
      : rectsAroundOpenings(-12, 8.4, fullZMin, fullZMax, openings);
    const slabMat = defs[0].floor === 1 ? concreteMat(6, totalL / 4) : null;
    for (const [x1, x2, z1, z2] of rects) {
      const width = x2 - x1, depth = z2 - z1;
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), floorMat);
      floor.rotation.x = -Math.PI / 2;
      floor.position.set((x1 + x2) / 2, yBase + 0.001, (z1 + z2) / 2);
      // 바닥은 석재 바닥·가벽·가구에 덮이는 부분이 많아 실내를 그린 뒤에 그린다.
      // 2층 바닥은 계단 개구부로 아래층이 보이는 동안에만 먼저 그려 아래층을 가린다 (updateHiddenAreas).
      floor.renderOrder = DRAW_FLOORS;
      scene.add(floor);
      if (slabMat) {
        // 슬래브는 1층 천장과 2층 바닥 사이에 끼어 계단 개구부의 단면만 보인다.
        const slab = finishMesh(new THREE.BoxGeometry(width, 0.2, depth), slabMat);
        slab.position.set((x1 + x2) / 2, yBase - 0.1, (z1 + z2) / 2);
        slab.renderOrder = DRAW_HIDDEN_SLAB;
        scene.add(slab);
      }
    }
  }

  // 외부 지면(모래 — 우에다 사구 오마주)
  const sand = new THREE.Mesh(
    new THREE.PlaneGeometry(600, 600),
    new THREE.MeshStandardMaterial({ color: 0xd9cfb8, roughness: 1 })
  );
  sand.rotation.x = -Math.PI / 2; sand.position.y = -0.02;
  // 건물 바닥과 연못·둔덕 아래에 깔려 창밖 틈새로만 보인다. 바깥 풍경 다음에 그리고, 창이 시야에 없으면 숨긴다.
  sand.renderOrder = DRAW_OUTDOORS + 1;
  outdoorGround = sand;
  scene.add(sand);

  for (const stair of stairways) buildStaircase(stair);

  let lobbyFinish = null;
  let upperLobbyFinish = null;
  for (const def of roomDefs) {
    const { W, L, zFrom, zTo } = def;
    const yBase = def.elevation;
    const cz = (zFrom + zTo) / 2;
    const roomGroup = new THREE.Group();
    const firstChild = scene.children.length;
    scene.add(roomGroup);
    def.group = roomGroup;

    const gallery = def.type === 'hall' ? lighting[def.floor] : null;
    // 1층 천장은 계단실 개구부를 비운다. 로비·전시실·상영실 모두 천장 재질에 조명·음향 리듬을 합친다.
    const ceilMat = gallery?.ceiling ?? (def.type === 'lobby' ? lobbyCeiling()
      : cinemaCeilingMaterial(cz, W / 2));
    const xEdge = W / 2 + T;
    const ceilingOpenings = def.floor === 0 ? stairways.map(stairOpening) : [];
    const ceilingRects = rectsAroundOpenings(-xEdge, xEdge, zTo, zFrom, ceilingOpenings);
    for (const [xa, xb, za, zb] of ceilingRects) {
      const ceil = new THREE.Mesh(new THREE.PlaneGeometry(xb - xa, zb - za), ceilMat);
      ceil.rotation.x = -Math.PI / 2;
      ceil.position.set((xa + xb) / 2, yBase + WALL_H - 0.005, (za + zb) / 2);
      ceil.renderOrder = DRAW_FLOOR_DIVIDE;   // 1층에서는 개구부 밖의 2층을 가린다
      scene.add(ceil);
    }
    if (def.type === 'cinema') {
      buildCinema(def, roomGroup);
    } else if (def.type === 'lobby') {
      const lobby = { sun: sun.position, stair: PRIMARY_STAIR, mobile: IS_TOUCH, windowLighting };
      const finish = def.upper
        ? createUpperLobbyFinish({ ...lobby, elevation: yBase })
        : createLobbyFinish({ ...lobby, graphicsLevel });
      const lobbyConcrete = (width, height) => finish.concreteMaterial(width, height);
      if (finish.sunlightMesh) lobbySunlightMeshes.push(finish.sunlightMesh);
      if (def.upper) {
        upperLobbyFinish = finish;
        scene.add(finish.group);
        finish.addColliders(addCollider);
      } else {
        lobbyFinish = finish;
        lobbyAtmosphere = finish.group;
        scene.add(lobbyAtmosphere);
        finish.addColliders(addCollider);
      }
      // 서쪽 벽(타이틀) — 양끝을 남쪽 벽/칸막이 속으로 살짝 밀어넣어 동일 평면 회피
      wallBox(-W / 2 - T / 2, yBase + WALL_H / 2, cz, T, WALL_H, L + 0.2,
        lobbyConcrete(L, WALL_H), true, def.floor);
      // 남쪽 벽
      wallBox(0, yBase + WALL_H / 2, zFrom + T / 2, W + T * 2, WALL_H, T,
        lobbyConcrete(W, WALL_H), true, def.floor);
      // 동쪽: 유리벽 (하단 60cm 콘크리트 + 다크 스틸 창대·헤더 + 유리 + 외부 캔틸레버 처마)
      wallBox(W / 2 + T / 2, yBase + 0.3, cz, T, 0.6, L + 0.2,
        lobbyConcrete(L, 2), false, def.floor);
      const sillTrim = new THREE.Mesh(new THREE.BoxGeometry(T + 0.08, 0.055, L + 0.2), darkMat);
      sillTrim.position.set(W / 2 + T / 2, yBase + 0.615, cz); scene.add(sillTrim);
      const headTrim = new THREE.Mesh(new THREE.BoxGeometry(T + 0.08, 0.08, L + 0.2), darkMat);
      headTrim.position.set(W / 2 + T / 2, yBase + WALL_H - 0.04, cz); scene.add(headTrim);
      // 다이센 산을 카메라 뷰파인더처럼 액자화하는 깊은 외부 콘크리트 처마(高松伸 오마주)
      const eaveW = def.upper ? 2.1 : 1.7;
      const eave = finishMesh(new THREE.BoxGeometry(eaveW, 0.24, L + 0.8), concreteMat(L / 4, 0.6));
      eave.position.set(W / 2 + T + eaveW / 2, yBase + WALL_H - 0.12, cz);
      scene.add(eave);
      const fascia = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.26, L + 0.84), darkMat);
      fascia.position.set(W / 2 + T + eaveW + 0.02, yBase + WALL_H - 0.12, cz);
      scene.add(fascia);
      const glass = glassPane(L + 0.2, WALL_H - 0.6);
      glass.position.set(W / 2 + T / 2, yBase + (WALL_H - 0.6) / 2 + 0.6, cz);
      scene.add(glass);
      windowBoxes.push(new THREE.Box3().setFromObject(glass));
      addCollider(W / 2 + T / 2, cz, T, L, def.floor);
      if (def.upper) {
        // 우에다 쇼지 사진미술관 2층 전망 창 오마주: 유리창 안쪽에 붙은 작은 중절모(山高帽) 실루엣.
        // 창가와의 거리에 따라 다이센산 정상 위에 모자가 씌워지거나 구름 속에 떠 보인다.
        const bowlerHat = createBowlerHatDecal(THREE);
        bowlerHat.position.set(W / 2 + T / 2 - 0.012, yBase + 2.86, zFrom - 1.75);
        bowlerHat.rotation.y = -Math.PI / 2;
        scene.add(bowlerHat);
      }
      // 유리 멀리언(기둥)
      for (let i = 0; i <= 4; i++) {
        const mz = zTo + (L / 4) * i;
        wallBox(W / 2 + T / 2, yBase + WALL_H / 2, mz, 0.12, WALL_H, 0.12,
          darkMat, false, def.floor);
      }
      // 타이틀 벽: 조명 아래 선명하게 읽히는 건축 입체 명판(다크 슬레이트 + 브론즈 라인 + 상아빛 타이포)
      const titleLines = def.upper ? [
        { text: '2F GALLERY · OBSERVATORY', size: 0.24, weight: 600, spacing: 0.08, color: '#f4f0e8' },
        { text: 'CINEMA · DAY 3 · DAY 4', size: 0.15, weight: 400, spacing: 0.06, color: '#d4c3a1' },
        { text: '2026 국제교류 · 国際交流 · 逆さ大山', size: 0.12, color: '#aba79e' },
      ] : [
        { text: '요나고미나미고등학교 × 설악고등학교', size: 0.20, weight: 500, spacing: 0.025, color: '#f5f2eb' },
        { text: '米子南高等学校 × 雪嶽高等学校', size: 0.15, weight: 400, spacing: 0.045, color: '#dcd4c5' },
        { text: '2026 국제교류 · 国際交流', size: 0.17, weight: 600, spacing: 0.045, color: '#ebd8b2' },
        { text: 'YONAGO MINAMI HIGH SCHOOL × SEORAK HIGH SCHOOL', size: 0.09, spacing: 0.025, color: '#c7c1b6' },
        { text: '2026. 7. 12 – 15', size: 0.12, spacing: 0.06, color: '#d5d0c5' },
      ];
      museumPlaque(titleLines, def.upper ? 5.6 : 6.4, def.upper ? 2.0 : 2.55, {
        x: -W / 2 + 0.005, y: yBase + 2.55, z: cz, rotY: Math.PI / 2,
        bg: '#1b1d21', accent: '#a8916a', border: 'rgba(255,255,255,0.11)', depth: 0.045,
      });

      if (!def.upper) {
        daisenLandscape = createDaisenLandscape({ scene, camera, sandMaterial: sand.material,
          zEnd: floorDefs[0][floorDefs[0].length - 1].zTo, mobile: IS_TOUCH, graphicsLevel });
        const { uRain, uDaylight, atmosphereTime } = daisenLandscape.sky.material.uniforms;
        Object.assign(paneWeather, { uRain, uDaylight, atmosphereTime });

        // 마스코트 입간판 — 입장하는 관람객을 맞이하도록 로비에 세운다.
        buildStandee(-3.4, zFrom - 7, def.floor, 1, zFrom - 2.5, 1.5);
        guestbookScreen = createGuestbookScreen();
        scene.add(guestbookScreen.group);
      }

      floorSpawnPoints[def.floor] = new THREE.Vector3(0, yBase + EYE, zFrom - 3);
      if (def.floor === 0) spawnPoint = floorSpawnPoints[0].clone();
    } else {
      // 전시실 좌우 외벽 — 칸막이 벽 중심선까지만 (끝면이 칸막이 내부에 묻히도록, z-fighting 방지)
      const whiteWallMat = gallery.wall;
      const defs = floorDefs[def.floor];
      const extS = (def === defs[defs.length - 1]) ? 0.3 : 0;
      wallBox(-W / 2 - T / 2, yBase + WALL_H / 2, cz - extS / 2, T, WALL_H, L + extS,
        concreteMat(L / 4, WALL_H / 4), true, def.floor);
      // 내측 흰 전시벽 (외벽 안쪽 면에서 2cm 띄움)
      const innerW1 = new THREE.Mesh(new THREE.PlaneGeometry(L, WALL_H), whiteWallMat);
      innerW1.position.set(-W / 2 + 0.02, yBase + WALL_H / 2, cz); innerW1.rotation.y = Math.PI / 2;
      scene.add(innerW1);

      const eastX = W / 2 + T / 2;
      const innerEast = (segCz, segLen) => {
        const p = new THREE.Mesh(new THREE.PlaneGeometry(segLen, WALL_H), whiteWallMat);
        p.position.set(W / 2 - 0.02, yBase + WALL_H / 2, segCz); p.rotation.y = -Math.PI / 2;
        scene.add(p);
      };
      if (def.day === 2) {
        // Day 2 동쪽 벽의 계단 앞 빈 구간은 로비처럼 전면 유리창으로 열어
        // 모래 언덕·수면·다이센 풍경이 들여다보이게 한다 (우에다 미술관 오마주).
        const bayN = stairways[1].zBottom + 1.2;
        const bayS = zFrom - 3.2;
        const bayLen = bayS - bayN;
        const bayCz = (bayN + bayS) / 2;
        // 남북 솔리드 구간
        const nLen = bayN - (zTo - extS);
        wallBox(eastX, yBase + WALL_H / 2, (bayN + zTo - extS) / 2, T, WALL_H, nLen,
          concreteMat(nLen / 4, WALL_H / 4), true, def.floor);
        innerEast((bayN + zTo) / 2, bayN - zTo);
        const sLen = zFrom - bayS;
        wallBox(eastX, yBase + WALL_H / 2, (zFrom + bayS) / 2, T, WALL_H, sLen,
          concreteMat(sLen / 4, WALL_H / 4), true, def.floor);
        innerEast((zFrom + bayS) / 2, sLen);
        // 창: 낮은 콘크리트 턱 + 다크 알루미늄 창대·헤더 + 유리 + 외부 처마
        wallBox(eastX, yBase + 0.375, bayCz, T, 0.75, bayLen,
          concreteMat(bayLen / 4, 0.6), false, def.floor);
        wallBox(eastX, yBase + (3.4 + WALL_H) / 2, bayCz, T, WALL_H - 3.4, bayLen,
          concreteMat(bayLen / 4, 1.2), false, def.floor);
        // 창턱 상단·상부 인방의 얇은 다크 메탈 프레임(콘크리트 UV 늘어짐 차단 및 창호 디테일)
        const baySill = new THREE.Mesh(new THREE.BoxGeometry(T + 0.08, 0.055, bayLen + 0.04), darkMat);
        baySill.position.set(eastX, yBase + 0.76, bayCz); scene.add(baySill);
        const bayHead = new THREE.Mesh(new THREE.BoxGeometry(T + 0.08, 0.065, bayLen + 0.04), darkMat);
        bayHead.position.set(eastX, yBase + 3.41, bayCz); scene.add(bayHead);
        const bayEave = finishMesh(new THREE.BoxGeometry(1.45, 0.20, bayLen + 0.4), concreteMat(bayLen / 4, 0.5));
        bayEave.position.set(eastX + T / 2 + 0.72, yBase + 3.54, bayCz); scene.add(bayEave);
        const bayFascia = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.22, bayLen + 0.44), darkMat);
        bayFascia.position.set(eastX + T / 2 + 1.46, yBase + 3.54, bayCz); scene.add(bayFascia);
        addCollider(eastX, bayCz, T, bayLen, def.floor);
        const bayGlass = glassPane(bayLen, 2.65);
        bayGlass.position.set(eastX, yBase + 0.75 + 2.65 / 2, bayCz);
        scene.add(bayGlass);
        windowBoxes.push(new THREE.Box3().setFromObject(bayGlass));
        const posts = Math.max(2, Math.round(bayLen / 3.5));
        for (let i = 0; i <= posts; i++) {
          wallBox(eastX, yBase + WALL_H / 2, bayN + (bayLen / posts) * i, 0.12, WALL_H, 0.12,
            darkMat, false, def.floor);
        }
      } else {
        wallBox(eastX, yBase + WALL_H / 2, cz - extS / 2, T, WALL_H, L + extS,
          concreteMat(L / 4, WALL_H / 4), true, def.floor);
        innerEast(cz, L);
      }

      // 벽-바닥 접합부: 걸레받이 + AO (내측 전시벽 면 ±(W/2-0.02)에 밀착)
      baseboard(-W / 2 + 0.03, cz, L, false, yBase);
      baseboard(W / 2 - 0.03, cz, L, false, yBase);
      aoWall(-W / 2 + 0.024, cz, L, Math.PI / 2, 0.6, yBase);
      aoWall(W / 2 - 0.024, cz, L, -Math.PI / 2, 0.6, yBase);
      aoFloor(-W / 2 + 0.26, cz, L, -Math.PI / 2, 0.5, yBase);
      aoFloor(W / 2 - 0.26, cz, L, Math.PI / 2, 0.5, yBase);

      /* 슬롯 라인 구성 — 액자 뒷면(로컬 z=0.0005)이 전시벽·가벽 면에 0.5mm로 밀착되게 둔다 */
      const pad = 2.4;
      const lineList = [];
      // 서쪽 벽(내측 전시벽 x = -W/2 + 0.02): 남→북
      lineList.push({
        len: L - pad * 2,
        slot: (t) => ({ x: -W / 2 + 0.02, y: yBase + 1.6, z: zFrom - pad - t, rotY: Math.PI / 2 })
      });
      if (def.usePartition) {
        const pPad = 3.4;
        const pLen = L - pPad * 2;
        const pCz = cz;
        // 가벽 (중앙, 두께 0.34 → 양면 x = ±0.17, 높이 3.4)
        const part = new THREE.Mesh(new THREE.BoxGeometry(0.34, 3.4, pLen), whiteWallMat);
        part.position.set(0, yBase + 1.7, pCz);
        scene.add(part);
        addCollider(0, pCz, 0.34, pLen, def.floor);
        // 가벽 상단 어두운 캡
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, pLen + 0.08), darkMat);
        cap.position.set(0, yBase + 3.42, pCz); scene.add(cap);
        // 가벽 접합부 AO + 걸레받이 (가벽 면 ±0.17에 밀착)
        baseboard(-0.18, pCz, pLen, false, yBase);
        baseboard(0.18, pCz, pLen, false, yBase);
        aoWall(-0.174, pCz, pLen, -Math.PI / 2, 0.6, yBase);
        aoWall(0.174, pCz, pLen, Math.PI / 2, 0.6, yBase);
        aoFloor(-0.42, pCz, pLen, Math.PI / 2, 0.5, yBase);
        aoFloor(0.42, pCz, pLen, -Math.PI / 2, 0.5, yBase);
        // 가벽 서쪽 면: 북→남 / 동쪽 면: 남→북 (관람 동선 순)
        lineList.push({ len: pLen - 0.8,
          slot: (t) => ({ x: -0.17, y: yBase + 1.6, z: (pCz - pLen / 2 + 0.4) + t, rotY: -Math.PI / 2 }) });
        lineList.push({ len: pLen - 0.8,
          slot: (t) => ({ x: 0.17, y: yBase + 1.6, z: (pCz + pLen / 2 - 0.4) - t, rotY: Math.PI / 2 }) });
      } else {
        // 가벽 없는 방: 로비와 같은 오크 슬랫 중앙 벤치
        addOakBench(scene, { x: 0, y: yBase, z: cz, width: 0.68, length: 2.8, planks: 3, shadowMat: furnitureShadow });
        addCollider(0, cz, 0.68, 2.8, def.floor);
      }
      // 동쪽 벽(내측 전시벽 x = W/2 - 0.02): 계단실과 겹치는 구간은 비워 둔다.
      // Day 2는 북쪽 끝이 영상 투사 벽이 되므로 계단 바로 앞까지 최대한 길게 쓴다.
      // Day 3(2층)은 계단 개구부 남쪽까지만 사진을 건다.
      const stair2 = stairways[1];
      let eastStart = zTo + pad;
      let eastLen = L - pad * 2;
      if (def.day === 2) {
        eastStart = zTo + 1.6;
        eastLen = (stair2.zTop - 1.0) - eastStart;
      }
      if (def.day === 3) eastLen = (zFrom - pad) - (stair2.zBottom + 1.2);
      lineList.push({
        len: eastLen,
        slot: (t) => ({ x: W / 2 - 0.02, y: yBase + 1.6, z: eastStart + t, rotY: -Math.PI / 2 })
      });

      // 2층 전시실은 계단 랜딩(북쪽)에서 진입하므로 관람 동선을 남북 반전한다.
      if (def.floor === 1) {
        for (const line of lineList) {
          const baseSlot = line.slot;
          line.slot = (t) => { const s = baseSlot(t); s.z = zFrom + zTo - s.z; return s; };
        }
      }

      /* 작품 분배 — 관람 순서를 유지한 채 벽면별 밀도 편차(마지막 동쪽 벽 과압축)를 최소화한다 */
      const items = def.items;
      const photoCount = items.filter(item => item.type !== 'video').length;
      const frameSet = photoCount ? createFrameSet(photoCount) : null;
      if (frameSet) roomGroup.add(frameSet.frames, frameSet.shadows);
      const lineItems = partitionItemsByWall(items, lineList.map(l => l.len));
      const roomScale = Math.min(1.22, ...lineList.map((line, li) => {
        const segNeed = lineItems[li].reduce((s, it) => s + widthNeedOf(it), 0);
        return segNeed > 0 ? line.len / segNeed : Infinity;
      }));
      const scale = Number.isFinite(roomScale) && roomScale > 0 ? roomScale : 1;
      let assigned = 0;
      const lineStops = lineList.map(() => []); // 자동 관람: 라인별 감상 지점
      lineList.forEach((line, li) => {
        const segItems = lineItems[li];
        const placed = [];
        let cum = 0;
        for (const item of segItems) {
          const w = widthNeedOf(item) * scale;
          placed.push({ item, center: cum + w / 2 });
          cum += w;
        }
        const squeeze = cum > line.len + 1e-6 ? line.len / cum : 1;
        const offset = Math.max(0, (line.len - cum) / 2);
        placed.forEach(({ item, center }, k) => {
          const art = createArtwork(item, rooms.length, assigned + k + 1, dayShort[def.day - 1]);
          art.floor = def.floor;
          // 실제 화면비가 manifest와 달라도 옆 작품을 침범하지 않도록 슬롯 폭을 기억한다.
          art.slotW = widthNeedOf(item) * scale * squeeze;
          fitArtworkToAspect(art, art.aspect);
          const slot = line.slot(squeeze < 1 ? center * squeeze : offset + center);
          placeArtwork(art, slot);
          roomGroup.add(art.group);
          if (!art.isVideo) {
            art.frameSet = frameSet; art.frameIndex = frameSet.frames.count++;
            frameSet.shadows.count = frameSet.frames.count;
            syncFrame(art);
          }
          // 감상 지점: 벽면 법선 방향으로 물러난 위치 (영상은 화면이 커서 더 멀리)
          const viewDist = art.isVideo ? 3.2 : 2.05;
          lineStops[li].push({
            x: slot.x + Math.sin(slot.rotY) * viewDist,
            z: slot.z + Math.cos(slot.rotY) * viewDist,
            floor: def.floor, art,
          });
        });
        assigned += placed.length;
      });
      // 모든 액자가 제자리에 있을 때의 범위를 시야 판정에 쓴다. 숨긴 칸(크기 0)이 생겨도 다시 계산하지 않는다.
      if (frameSet) { frameSet.frames.computeBoundingSphere(); frameSet.shadows.computeBoundingSphere(); }
      // 자동 관람 경로 조립: 가벽 서→동 면으로 넘어갈 때는 가벽 끝을 돌아간다.
      const seg = [];
      let prevLi = -1;
      lineList.forEach((line, li) => {
        const stops = lineStops[li];
        if (!stops.length) return;
        if (def.usePartition && prevLi === 1 && li === 2 && seg.length) {
          const prev = seg[seg.length - 1];
          // 실제 가벽 끝 바깥에서 완전히 건넌 뒤 다음 작품으로 접근한다.
          const endZ = cz + Math.sign(prev.z - cz) * ((L - 6.8) / 2 + 1.0);
          seg.push(
            { x: prev.x, z: endZ, floor: def.floor },
            { x: stops[0].x, z: endZ, floor: def.floor }
          );
        }
        seg.push(...stops);
        prevLi = li;
      });
      daySegments[def.day] = seg;

      // 입구 위 방 이름 (통일된 건축 명판 디자인)
      museumPlaque([
        { text: `${def.floor + 1}F · DAY ${def.day}`, size: 0.23, weight: 600, spacing: 0.08, color: '#f3f0e8' },
        { text: def.label.replace(/^\dF · Day \d · /, ''), size: 0.135, spacing: 0.03, color: '#cbbda2' },
      ], 3.3, 0.92, { x: 0, y: yBase + DOOR_H + 0.85, z: zFrom + T / 2, rotY: 0, bg: '#1a1c20' });
    }

    adoptRoomObjects(def, firstChild);
    rooms.push(def);
  }

  lighting[0].install(artworks, stairways.map(stairOpening));
  lighting[1].install(artworks, []);

  /* ── 각 층의 방 사이 칸막이와 북쪽 끝벽 ── */
  for (const defs of floorDefs) {
    for (let i = 1; i < defs.length; i++) {
      const z = defs[i].zFrom;
      const w = Math.max(defs[i - 1].W, defs[i].W);
      const firstChild = scene.children.length;
      const lobbyWallFinish = i === 1 && (defs[i].floor === 0 ? lobbyFinish : upperLobbyFinish);
      dividerWall(z, -w / 2 - T, w / 2 + T,
        lobbyWallFinish
          ? lobbyWallFinish.concreteMaterial((w - DOOR_W) / 2, WALL_H)
          : concreteMat(w / 6, WALL_H / 4), defs[i].floor, defs[i].elevation);
      // 2층 자연 관람 동선(Day 3 → Day 4 → Cinema → 2F 로비)의 북쪽 면에도 출입구 명판을 둔다.
      if (defs[i].floor === 1) {
        const southRoom = defs[i - 1];
        const revLines = southRoom.type === 'hall'
          ? [
              { text: `2F · DAY ${southRoom.day}`, size: 0.22, weight: 600, spacing: 0.08, color: '#f3f0e8' },
              { text: southRoom.label.replace(/^\dF · Day \d · /, ''), size: 0.13, spacing: 0.03, color: '#cbbda2' },
            ]
          : southRoom.type === 'cinema'
            ? [
                { text: 'CINEMA · シアター', size: 0.19, weight: 600, spacing: 0.06, color: '#f3f0e8' },
                { text: '상영실 · 전체 기록 영상 · 上映室', size: 0.105, color: '#c5bcab' },
              ]
            : [
                { text: '2F · UPPER HALL', size: 0.20, weight: 600, spacing: 0.07, color: '#f3f0e8' },
                { text: '다이센 전망 라운지 · 1F 계단 · 階段', size: 0.11, color: '#cbbda2' },
              ];
        museumPlaque(revLines, 3.3, 0.88, {
          x: 0, y: defs[i].elevation + DOOR_H + 0.82, z: z - T / 2, rotY: Math.PI, bg: '#1a1c20',
        });
      }
      adoptRoomObjects(defs[i], firstChild);
    }
    const last = defs[defs.length - 1];
    const firstChild = scene.children.length;
    wallBox(0, last.elevation + WALL_H / 2, last.zTo - T / 2,
      last.W + T * 2, WALL_H, T, concreteMat(last.W / 4, WALL_H / 4), true, last.floor);
    adoptRoomObjects(last, firstChild);
  }

  /* ── 자동 관람 전체 경로 ──
     1F 로비 → Day 1 → Day 2 → 계단(동측) → Day 3 → Day 4 → 2F 로비 → 중앙 계단 하강 → 반복.
     문과 계단 앞뒤에 경유지를 두어 가벽·난간 충돌체를 피해 다닌다. */
  const s2 = stairways[1], s1 = PRIMARY_STAIR;
  const sx2 = (s2.xMin + s2.xMax) / 2, sx1 = (s1.xMin + s1.xMax) / 2;
  const wp = (x, z, floor) => ({ x, z, floor });
  tourStops.length = 0;
  tourStops.push(
    // 1F 로비 → Day 1 입구
    wp(0, dayDefs[0].zFrom + 1.3, 0), wp(0, dayDefs[0].zFrom - 1.3, 0),
    ...daySegments[1],
    // Day 1 → Day 2 (동측 통로로 북상 후 중앙 문 통과)
    wp(2.9, dayDefs[0].zTo + 1.8, 0), wp(0, dayDefs[0].zTo + 1.2, 0), wp(0, dayDefs[0].zTo - 1.3, 0),
    ...daySegments[2],
    // Day 2 → 계단: 난간 서쪽으로 돌아 계단 하단으로 간 뒤 올라간다
    wp(1.5, s2.zTop - 1.0, 0), wp(1.5, s2.zBottom + 1.1, 0),
    wp(sx2, s2.zBottom + 0.85, 0), wp(sx2, s2.zTop - 1.1, 1),
    ...daySegments[3],
    // Day 3 → Day 4 (2층, 남쪽 문)
    wp(2.9, dayDefs[2].zFrom - 1.8, 1), wp(0, dayDefs[2].zFrom - 1.2, 1), wp(0, dayDefs[2].zFrom + 1.3, 1),
    ...daySegments[4],
    // Day 4 → 시어터(상영실): 남쪽 문으로 들어가 좌석 뒤(동측)에서 스크린을 감상
    wp(0, dayDefs[3].zFrom - 1.1, 1), wp(0, dayDefs[3].zFrom + 1.2, 1),
    wp(5.0, dayDefs[3].zFrom + 1.4, 1),
    { x: 5.5, z: cinemaInfo.cz, floor: 1, dwell: 45, look: cinemaInfo.screen },
    // 시어터 → 2F 로비: 좌석 남측으로 빠져 중앙 통로 → 남쪽 문
    wp(5.2, -0.85, 1), wp(0, -0.85, 1), wp(0, cinemaDef.zFrom + 1.3, 1),
    // 2F 로비 → 중앙 계단으로 1층 하강
    wp(sx1, s1.zTop - 0.8, 1), wp(sx1, s1.zBottom + 0.9, 0),
    // 난간을 피해 서쪽으로 빠져나와 처음(Day 1 입구)으로 순환
    wp(1.5, s1.zBottom + 1.2, 0)
  );

  // 비밀의 방 챌린지(요나고역 9와 3/4승강장) — 시네마 동쪽 벽 뒤에 짓는다.
  const secretFirstChild = scene.children.length;
  buildSecretEntrance(cinemaDef);
  adoptRoomObjects(cinemaDef, secretFirstChild);

  // 다 지은 뒤 방마다, 그리고 방에 속하지 않는 바닥·계단을 같은 재질끼리 합친다.
  for (const room of rooms) mergeStaticMeshes(room.group);
  mergeStaticMeshes(scene);
  upperFloor = scene.children.find(child => child.material === upperFloorMaterial) || null;
}

/* ═══════════════════ 플레이어 / 컨트롤 ═══════════════════ */
const player = {
  pos: new THREE.Vector3(0, EYE, 10),
  floor: 0,
  velY: 0, onGround: true,
  yaw: 0, pitch: 0,   // 북쪽(-z)을 바라보고 시작
  running: false,
};
const keys = {};
let controlsActive = false;

const AUTO_CANCEL_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'];
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (!controlsActive || viewerOpen || e.target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
  keys[e.code] = true;
  if (e.code === 'Space') e.preventDefault();
  if (!e.repeat && controlsActive && !viewerOpen && (e.code === 'Digit1' || e.code === 'Digit2')) {
    switchFloor(e.code === 'Digit1' ? 0 : 1);
  }
  if (controlsActive && !viewerOpen && autoTour.active && AUTO_CANCEL_KEYS.includes(e.code)) {
    stopAutoTour();
    if (!IS_TOUCH && !document.pointerLockElement) lockPointer(); // 직접 조작으로 복귀
  }
  if (!e.repeat && controlsActive && !viewerOpen) {
    if (e.code === 'KeyT') autoTour.active ? stopAutoTour() : startAutoTour();
    else if (e.code === 'KeyG') { e.preventDefault(); openGuestbook(); }
    else if (e.code === 'KeyF') toggleTracesShortcut();
    else if (e.code === 'KeyM') toggleBgmShortcut();
    else if (e.code === 'KeyQ') cycleGraphicsMode();
  }
});
document.addEventListener('keyup', (e) => { keys[e.code] = false; });
window.addEventListener('blur', () => {
  for (const code of Object.keys(keys)) delete keys[code];
});

/* 데스크톱: 포인터 락 */
const startEl = document.getElementById('start');
const enterBtn = document.getElementById('enterBtn');
const crosshairEl = document.getElementById('crosshair');
const reticleHintEl = document.getElementById('reticleHint');
const roomLabelEl = document.getElementById('roomLabel');
const hintEl = document.getElementById('hint');
const touchUIEl = document.getElementById('touchUI');
const floorNavEl = document.getElementById('floorNav');

// 하단 안내: 잠시 보여준 뒤 서서히 사라진다.
let hintFadeTimer = 0;
function showHint(html) {
  hintEl.style.transition = '';
  hintEl.style.opacity = '1';
  hintEl.innerHTML = html;
  clearTimeout(hintFadeTimer);
  hintFadeTimer = setTimeout(() => {
    hintEl.style.transition = 'opacity 2s';
    hintEl.style.opacity = '0';
  }, 5000);
}

function updateFloorNav(floor) {
  for (const button of floorNavEl.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.floor) === floor));
  }
}

function stairProgressAt(x, z) {
  const margin = 0.2;
  for (const stair of stairways) {
    if (x < stair.xMin - margin || x > stair.xMax + margin
        || z > stair.zBottom + margin || z < stair.zTop - margin) continue;
    return Math.max(0, Math.min(1,
      (stair.zBottom - z) / (stair.zBottom - stair.zTop)));
  }
  return null;
}

function switchFloor(floor, announce = true) {
  const target = floorSpawnPoints[floor];
  if (!target || player.floor === floor && player.pos.distanceToSquared(target) < 0.01) return;
  if (autoTour.active) stopAutoTour(true); // 층 바로 이동은 수동 조작이므로 자동 관람 해제
  visitorTraces?.reset();
  player.floor = floor;
  player.pos.copy(target);
  player.velY = 0; player.onGround = true;
  camera.position.copy(player.pos);
  camera.rotation.set(player.pitch, player.yaw, 0);
  updateFloorNav(floor);
  lastRoomCheck = -1e9;
  updateRooms(performance.now());
  if (announce) {
    showHint(floor === 0
      ? '1층 · Day 1–2 전시<br>1階 · Day 1–2 展示'
      : '2층 · Day 3–4 전시<br>2階 · Day 3–4 展示');
  }
}

for (const button of floorNavEl.querySelectorAll('button')) {
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    switchFloor(Number(button.dataset.floor));
  });
}

function lockPointer() {
  const fallback = () => {
    if (controlsActive && !autoTour.active) {
      showHint('마우스를 누른 채 드래그하면 시점이 움직입니다<br>マウスを押したままドラッグすると視点が動きます');
    }
  };
  try {
    const request = renderer.domElement.requestPointerLock();
    if (request && typeof request.catch === 'function') request.catch(fallback);
  } catch {
    // 지원하지 않는 환경에서는 아래의 마우스 드래그 폴백을 사용한다.
    fallback();
  }
}

let wasLocked = false;
document.addEventListener('pointerlockchange', () => {
  const locked = Boolean(renderer && document.pointerLockElement === renderer.domElement);
  if (!IS_TOUCH) {
    if (locked) { controlsActive = true; wasLocked = true; }
    else if (wasLocked && controlsActive && !viewerOpen && !quizOpen && !autoTour.active) {
      // 락 해제(ESC) → 시작 화면으로 (자동 관람 중에는 락 없이 계속 관람)
      controlsActive = false;
      startEl.classList.remove('hidden');
      startEl.setAttribute('aria-hidden', 'false');
      startEl.inert = false;
      touchUIEl.setAttribute('aria-hidden', 'true');
      btnJump.disabled = true; btnRun.disabled = true;
      enterBtn.textContent = '3D 계속 · 続ける';
    }
  }
});
document.addEventListener('mousemove', (e) => {
  if (!controlsActive || !renderer || document.pointerLockElement !== renderer.domElement) return;
  player.yaw -= e.movementX * 0.0022;
  player.pitch -= e.movementY * 0.0022;
  player.pitch = Math.max(-1.45, Math.min(1.45, player.pitch));
});
/* 포인터 락이 안 되는 환경 폴백: 드래그로 시점 회전 */
const drag = { on: false, id: null, x: 0, y: 0, moved: 0 };
renderer?.domElement.addEventListener('pointerdown', (e) => {
  // 터치 UI가 표시되는 기기에서도 실제 마우스 입력은 사용할 수 있다.
  if (e.pointerType !== 'mouse' || e.button !== 0 || document.pointerLockElement || !controlsActive) return;
  drag.on = true; drag.id = e.pointerId;
  drag.x = e.clientX; drag.y = e.clientY; drag.moved = 0;
});
window.addEventListener('pointermove', (e) => {
  if (!drag.on || e.pointerId !== drag.id) return;
  if (!controlsActive || document.pointerLockElement || !(e.buttons & 1)) {
    drag.on = false; drag.id = null;
    return;
  }
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.moved += Math.abs(dx) + Math.abs(dy);
  if (autoTour.active && drag.moved > 24) stopAutoTour(); // 시점 조작 → 자동 관람 해제
  player.yaw -= dx * 0.0035;
  player.pitch -= dy * 0.0035;
  player.pitch = Math.max(-1.45, Math.min(1.45, player.pitch));
  drag.x = e.clientX; drag.y = e.clientY;
});
window.addEventListener('pointerup', (e) => {
  if (!drag.on || e.pointerId !== drag.id) return;
  if (drag.on && drag.moved < 6 && controlsActive) tryViewAt(e.clientX, e.clientY);
  drag.on = false; drag.id = null;
});
window.addEventListener('pointercancel', (e) => {
  if (e.pointerId === drag.id) { drag.on = false; drag.id = null; }
});
window.addEventListener('blur', () => { drag.on = false; drag.id = null; });

/* 모바일: 조이스틱 + 시점 드래그 + 버튼 */
const joy = { active: false, id: null, cx: 0, cy: 0, dx: 0, dy: 0 };
const look = { active: false, id: null, lx: 0, ly: 0, moved: 0, t0: 0, sx: 0, sy: 0 };
const joyBase = document.getElementById('joyBase');
const joyStick = document.getElementById('joyStick');
const btnJump = document.getElementById('btnJump');
const btnRun = document.getElementById('btnRun');

if (IS_TOUCH) {
  document.body.classList.add('touch');
  document.getElementById('helpDesktop').style.display = 'none';
  document.getElementById('helpTouch').style.display = 'block';

  btnJump.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation();
    if (player.onGround && controlsActive) { player.velY = JUMP_V; player.onGround = false; }
  });
  btnRun.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation();
    player.running = !player.running;
    btnRun.classList.toggle('on', player.running);
    btnRun.setAttribute('aria-pressed', String(player.running));
  });

  renderer?.domElement.addEventListener('touchstart', (e) => {
    if (!controlsActive) return;
    for (const t of e.changedTouches) {
      if (t.clientX < window.innerWidth * 0.45 && t.clientY > window.innerHeight * 0.35 && !joy.active) {
        if (autoTour.active) stopAutoTour(); // 조이스틱 조작 → 자동 관람 해제
        joy.active = true; joy.id = t.identifier;
        joy.cx = t.clientX; joy.cy = t.clientY; joy.dx = joy.dy = 0;
        joyBase.style.display = 'block';
        joyBase.style.left = (t.clientX - 59) + 'px';
        joyBase.style.top = (t.clientY - 59) + 'px';
        joyBase.style.bottom = 'auto';
        joyStick.style.left = '33px'; joyStick.style.top = '33px';
      } else if (!look.active) {
        look.active = true; look.id = t.identifier;
        look.lx = t.clientX; look.ly = t.clientY;
        look.sx = t.clientX; look.sy = t.clientY;
        look.moved = 0; look.t0 = performance.now();
      }
    }
  }, { passive: true });

  renderer?.domElement.addEventListener('touchmove', (e) => {
    for (const t of e.changedTouches) {
      if (joy.active && t.identifier === joy.id) {
        let dx = t.clientX - joy.cx, dy = t.clientY - joy.cy;
        const d = Math.hypot(dx, dy), max = 48;
        if (d > max) { dx *= max / d; dy *= max / d; }
        joy.dx = dx / max; joy.dy = dy / max;
        joyStick.style.left = (33 + dx) + 'px';
        joyStick.style.top = (33 + dy) + 'px';
      } else if (look.active && t.identifier === look.id) {
        const mx = t.clientX - look.lx, my = t.clientY - look.ly;
        look.moved += Math.abs(mx) + Math.abs(my);
        if (autoTour.active && look.moved > 24) stopAutoTour(); // 시점 드래그 → 자동 관람 해제
        player.yaw -= mx * 0.0042;
        player.pitch -= my * 0.0042;
        player.pitch = Math.max(-1.45, Math.min(1.45, player.pitch));
        look.lx = t.clientX; look.ly = t.clientY;
      }
    }
  }, { passive: true });

  const endTouch = (e) => {
    for (const t of e.changedTouches) {
      if (joy.active && t.identifier === joy.id) {
        joy.active = false; joy.dx = joy.dy = 0;
        joyBase.style.display = 'none';
      } else if (look.active && t.identifier === look.id) {
        // 짧은 탭 → 사진 감상
        if (look.moved < 12 && performance.now() - look.t0 < 350) {
          tryViewAt(look.sx, look.sy);
        }
        look.active = false;
      }
    }
  };
  renderer?.domElement.addEventListener('touchend', endTouch, { passive: true });
  renderer?.domElement.addEventListener('touchcancel', endTouch, { passive: true });
}

/* ── 3D 그래픽 설정 ── */
const graphicsMode = document.getElementById('graphicsMode');
const graphicsHud = document.getElementById('graphicsHud');
for (const option of graphicsMode.options) {
  graphicsHud.add(new Option('3D ' + option.textContent, option.value));
}
document.getElementById('graphicsSetting').hidden = !renderer;

function updatePixelRatio() {
  const ratio = graphics.pixelRatio(window.devicePixelRatio);
  if (renderer && renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
}
function applyGraphics() {
  graphicsLevel.value = graphics.level;
  if (graphics.level === 0) setDetailTarget(null);
  updatePixelRatio();
  const name = graphicsMode.querySelector(`option[value="${graphics.name}"]`).textContent;
  graphicsHud.options[0].textContent = `3D 자동 · 自動 (${name})`;
  graphicsMode.value = graphicsHud.value = graphics.mode;
  graphicsHud.title = `3D 그래픽 · 画質 — ${name}`;
}
function selectGraphicsMode(value, announce = false) {
  graphics.select(value);
  try { localStorage.setItem(GRAPHICS_KEY, graphics.mode); } catch {}
  applyGraphics();
  if (announce) {
    const label = graphicsHud.options[graphicsHud.selectedIndex]?.textContent || graphics.mode;
    showHint(`화질 변경 · ${label}`);
  }
}
const GRAPHICS_MODES = ['auto', 'high', 'medium', 'low'];
function cycleGraphicsMode() {
  if (!renderer) return;
  const next = GRAPHICS_MODES[(GRAPHICS_MODES.indexOf(graphics.mode) + 1) % GRAPHICS_MODES.length];
  selectGraphicsMode(next, true);
}
for (const control of [graphicsMode, graphicsHud]) {
  control.addEventListener('change', () => {
    selectGraphicsMode(control.value);
    if (control === graphicsHud) control.blur();
  });
}
applyGraphics();
document.addEventListener('visibilitychange', () => graphics.pause());

/* ── 다이센 현지 날씨와 창가 소리 ── */
const weatherSetting = document.getElementById('weatherSetting');
const weatherHudEl = document.getElementById('weatherHud');
const compactWeather = window.matchMedia('(max-width: 520px)');
weatherSetting.hidden = !renderer;
const windowAmbience = createWindowAmbience();
const windowSoundToggle = document.getElementById('rainSoundToggle');
document.getElementById('rainSoundSetting').hidden = !renderer || !(window.AudioContext || window.webkitAudioContext);
const windowSoundKey = 'museum.windowRain.v1'; // 기존 빗소리 음소거 선택도 유지한다.
try { windowSoundToggle.checked = localStorage.getItem(windowSoundKey) !== 'off'; } catch {}
windowSoundToggle.addEventListener('change', () => {
  try { localStorage.setItem(windowSoundKey, windowSoundToggle.checked ? 'on' : 'off'); } catch {}
  if (!windowSoundToggle.checked) windowAmbience.sleep();
  else if (controlsActive) windowAmbience.unlock();
});
const weather = createDaisenWeatherController({ onChange: syncWeatherUI });
function syncWeatherUI(state = weather.state) {
  const unavailable = state.status === 'unavailable';
  const summary = state.hasLiveMeteo ? state.hudSummary : unavailable ? '날씨 재연결 중' : '날씨 확인 중';
  const summaryJa = state.hasLiveMeteo ? state.conditionJa : unavailable ? '再接続中' : '天気を取得中';
  const locationLabel = state.hasLiveMeteo ? '다이센 실시간' : '다이센';
  weatherSetting.textContent = `${locationLabel} · ${summary}　大山 ${summaryJa}`;
  const temperature = state.temperatureC == null ? '' : ` ${Math.round(state.temperatureC)}°C`;
  const brief = state.conditionKo.split('·')[0] + temperature;
  weatherHudEl.textContent = !state.hasLiveMeteo ? summary
    : compactWeather.matches ? brief : `실시간 · ${summary}`;
  weatherHudEl.title = weatherSetting.title = state.hasLiveMeteo
    ? `다이센 실시간 · 大山 ${state.seasonJa} ${summaryJa} · ${state.weatherTime.slice(11, 16)} JST · Open-Meteo`
    : weatherSetting.textContent;
}
function applyWeatherLighting(env) {
  daisenLandscape?.setWeather(env);
  windowLighting.update(env);
  sun.intensity = env.sunIntensity;
  sun.color.setRGB(env.sunRgb[0], env.sunRgb[1], env.sunRgb[2]);
  hemiLight.color.setRGB(env.hemiSky[0], env.hemiSky[1], env.hemiSky[2]);
  for (const mesh of lobbySunlightMeshes) {
    mesh.visible = env.floorSunOpacity > 0.015;
    mesh.material.opacity = env.floorSunOpacity;
    mesh.material.color.setRGB(env.floorSunRgb[0], env.floorSunRgb[1], env.floorSunRgb[2]);
  }
}
syncWeatherUI();
compactWeather.addEventListener('change', () => syncWeatherUI());
applyWeatherLighting(weather.state);
weather.refreshLive();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) windowAmbience.sleep(true);
  else weather.refreshLive();
});
window.addEventListener('online', () => weather.refreshLive(true));
window.addEventListener('pagehide', () => windowAmbience.sleep(true));

/* ── 방문 발자국 설정: 2D 모드에서도 선택을 유지한다. ── */
let tracePreferences;
try { tracePreferences = localStorage; } catch {}
let tracesEnabled = tracePreference(tracePreferences);
let traceNickname = traceName(tracePreferences);
const traceToggle = document.getElementById('traceToggle');
const traceNameInput = document.getElementById('traceName');
const traceHudBtn = document.getElementById('traceHudBtn');
const traceStatus = document.getElementById('traceStatus');
function updateTraceUI() {
  traceToggle.checked = tracesEnabled;
  if (document.activeElement !== traceNameInput) traceNameInput.value = traceNickname;
  traceHudBtn.setAttribute('aria-pressed', String(tracesEnabled));
  const label = traceHudBtn.querySelector('.btnLabel') || traceHudBtn;
  label.textContent = tracesEnabled ? '발자국 켜짐 · 足跡 ON' : '발자국 꺼짐 · 足跡 OFF';
}
function toggleTracesShortcut() {
  setTracesEnabled(!tracesEnabled);
  showHint(tracesEnabled
    ? '발자국 기록 켜짐 · 自分の足跡 ON'
    : '발자국 기록 꺼짐 · 自分の足跡 OFF');
}
// 저장 상태 안내는 기록이 켜져 있을 때만 보인다. 끈 사이에도 마지막 상태를 기억해 다시 켜면 보여 준다.
let traceSharing = 'shared';
function updateTraceStatus(status = traceSharing) {
  traceSharing = status;
  const text = !tracesEnabled || status === 'shared' ? ''
    : status === 'preview' ? '개발·미리보기 화면이라 내 발자국은 저장하지 않고 이 화면에만 보입니다 · 開発・プレビュー画面のため、自分の足跡は保存せず、この画面だけに表示します'
    : '공유에 연결되지 않아 내 발자국은 이 화면에만 보입니다 · 接続できないため、自分の足跡はこの画面だけに表示されます';
  traceStatus.textContent = text;
  traceStatus.hidden = !text;
  traceHudBtn.title = text || '내 발자국 남기기 · 自分の足跡を残す';
}
function setTracesEnabled(value) {
  tracesEnabled = value; saveTracePreference(tracePreferences, value);
  visitorTraces?.setEnabled(value); updateTraceUI(); updateTraceStatus();
}
function setTraceName(value) {
  traceNickname = cleanTraceName(value); saveTraceName(tracePreferences, traceNickname);
  visitorTraces?.setName(traceNickname);
}
traceToggle.addEventListener('change', () => setTracesEnabled(traceToggle.checked));
traceNameInput.addEventListener('input', () => setTraceName(traceNameInput.value));
traceNameInput.addEventListener('blur', () => { traceNameInput.value = traceNickname; });
traceHudBtn.addEventListener('click', event => {
  event.stopPropagation(); setTracesEnabled(!tracesEnabled);
});
window.addEventListener('storage', event => {
  if (event.key === 'guest.traces.enabled.v1' || event.key === null) {
    tracesEnabled = tracePreference(tracePreferences);
    visitorTraces?.setEnabled(tracesEnabled); updateTraceUI(); updateTraceStatus();
  }
  if (event.key === 'guest.traces.name.v1' || event.key === null) {
    traceNickname = traceName(tracePreferences);
    visitorTraces?.setName(traceNickname); updateTraceUI();
  }
});
// 탭이 숨겨지면 구독만 멈춘다. 형성 중인 발자국은 돌아왔을 때 이어진다.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) visitorTraces?.suspend();
});
window.addEventListener('pagehide', () => visitorTraces?.suspend());
updateTraceUI();

/* ═══════════════════ 배경 음악 ═══════════════════ */
// 두 곡(assets/bgm.mp3, assets/bhm3.mp3)을 번갈아 무한 반복 재생. 없으면 버튼도 나타나지 않는다.
const BGM_VOLUME = 0.14;
const BGM_TRACKS = ['assets/bgm.mp3', 'assets/bhm3.mp3'];
const bgmBtn = document.getElementById('bgmBtn');
let bgmTrack = 0;
const bgm = new Audio(BGM_TRACKS[0]);
bgm.loop = false;   // 한 곡이 끝나면 다음 곡으로 넘어간다(아래 'ended' 참조)
bgm.preload = 'auto'; bgm.volume = 0;
let bgmAvailable = false, bgmOn = false, bgmTarget = 0;
bgm.addEventListener('canplaythrough', () => {
  bgmAvailable = true;
  document.body.classList.add('has-bgm');
  // 음원이 늦게 준비돼도 이미 입장해 있으면 바로 시작한다.
  if (document.body.classList.contains('playing')) startBgm();
}, { once: true });
// 곡이 끝나면 다음 곡으로 전환해 두 곡을 순환 재생한다.
bgm.addEventListener('ended', () => {
  bgmTrack = (bgmTrack + 1) % BGM_TRACKS.length;
  bgm.src = BGM_TRACKS[bgmTrack]; bgm.load();
  if (bgmOn) bgm.play().catch(() => {});
});
bgm.addEventListener('error', () => {
  if (!bgmAvailable) return;   // 초기 로드 실패 → BGM 비활성
  // 재생 중 특정 곡 오류 → 다음 곡으로 건너뛴다
  bgmTrack = (bgmTrack + 1) % BGM_TRACKS.length;
  bgm.src = BGM_TRACKS[bgmTrack]; bgm.load();
  if (bgmOn) bgm.play().catch(() => {});
});

function startBgm() {
  if (!bgmAvailable || bgmOn) return;
  bgmOn = true; bgmTarget = BGM_VOLUME;
  bgm.play().catch(() => { bgmOn = false; bgmTarget = 0; });
  bgmBtn.setAttribute('aria-pressed', 'true');
}
function stopBgm() {
  bgmOn = false; bgmTarget = 0;
  bgmBtn.setAttribute('aria-pressed', 'false');
}
function toggleBgmShortcut() {
  if (!bgmAvailable) return;
  if (bgmOn) stopBgm();
  else startBgm();
  showHint(bgmOn ? '배경 음악 켜짐 · BGM ON' : '배경 음악 꺼짐 · BGM OFF');
}
bgmBtn.addEventListener('click', () => (bgmOn ? stopBgm() : startBgm()));

// 페이드 인·아웃과 뷰어 영상 감상 중 자동 덕킹(볼륨 낮춤)
function updateBgm(dt) {
  if (!bgmAvailable) return;
  const media = viewerOpen && viewerBody.querySelector('video');
  const ducked = media && !media.paused && !media.muted && media.volume > 0;
  const target = bgmTarget * (ducked ? 0.2 : 1);
  bgm.volume = Math.max(0, Math.min(1, bgm.volume + (target - bgm.volume) * Math.min(1, dt * 1.6)));
  if (!bgmOn && bgm.volume < 0.004 && !bgm.paused) bgm.pause();
}

/* ═══════════════════ 자동 관람 모드 ═══════════════════ */
// 관람 동선을 따라 아주 천천히 이동하며 작품마다 멈춰 감상한다. 조작하면 해제.
const autoTour = { active: false, idx: 0, wait: 0, stuck: 0, speed: 0 };
const autoBtn = document.getElementById('autoBtn');
const autoEnterBtn = document.getElementById('autoEnterBtn');

function angleLerp(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function setAutoButtonUI() {
  autoBtn.setAttribute('aria-pressed', String(autoTour.active));
  const label = autoBtn.querySelector('.btnLabel') || autoBtn;
  label.textContent = autoTour.active ? '⏸ 자동 · 自動' : '▶ 자동 · 自動';
}

function startAutoTour() {
  if (!tourStops.length || autoTour.active) return;
  // 현재 위치에서 가장 가까운(같은 층) 지점부터 이어서 관람한다.
  let best = 0, bestD = Infinity;
  tourStops.forEach((s, i) => {
    if (s.floor !== player.floor) return;
    const d = (s.x - player.pos.x) ** 2 + (s.z - player.pos.z) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  });
  autoTour.active = true;
  autoTour.idx = best; autoTour.wait = 0; autoTour.stuck = 0; autoTour.speed = 0;
  setAutoButtonUI();
  if (document.pointerLockElement) document.exitPointerLock(); // 자동 관람 중에는 마우스 락 불필요
  showHint('자동 관람 중 · 조작하면 해제됩니다<br>自動観覧中 · 操作すると解除されます');
}

function stopAutoTour(silent = false) {
  if (!autoTour.active) return;
  autoTour.active = false;
  // 자동 관람의 정지 지점은 모두가 거쳐 가는 곳이라, 넘겨받은 자리도 새 도착 지점으로 본다.
  visitorTraces?.reset();
  setAutoButtonUI();
  if (!silent) showHint('자동 관람 해제 · 自動観覧を解除しました');
}

function updateAutoTour(dt) {
  const stop = tourStops[autoTour.idx];
  if (!stop) { stopAutoTour(true); return; }
  const dx = stop.x - player.pos.x, dz = stop.z - player.pos.z;
  const dist = Math.hypot(dx, dz);
  const arrived = dist <= 0.06;
  const dwells = stop.art || stop.dwell;
  let targetYaw = arrived ? player.yaw : Math.atan2(-dx, -dz);
  let targetPitch = 0;

  // 거리 경계에서 시선이 갑자기 바뀌지 않도록 작품 쪽으로 서서히 전환한다.
  const lookAt = stop.art ? stop.art.pos : stop.look;
  if (lookAt) {
    const ax = lookAt.x - player.pos.x, az = lookAt.z - player.pos.z;
    const ah = Math.hypot(ax, az);
    const approach = Math.max(0, Math.min(1, 1 - dist / (stop.look ? 6.5 : 2.4)));
    const blend = arrived ? 1 : approach * approach * (3 - 2 * approach);
    if (ah > 1e-4) {
      targetYaw = angleLerp(targetYaw, Math.atan2(-ax, -az), blend);
      targetPitch = Math.atan2(lookAt.y - player.pos.y, ah) * blend;
    }
  }
  // 프레임률과 무관한 감쇠 + 초당 45도 제한으로 급회전을 막는다.
  const easing = 1 - Math.exp(-2.2 * dt);
  const yawDelta = angleLerp(player.yaw, targetYaw, 1) - player.yaw;
  const turnLimit = Math.PI / 4 * dt;
  player.yaw += Math.max(-turnLimit, Math.min(turnLimit, yawDelta * easing));
  player.pitch += (targetPitch - player.pitch) * easing;

  if (arrived) {
    autoTour.speed = 0;
    if (dwells) {
      // 작품을 향해 시선이 정돈된 뒤부터 감상 시간을 센다.
      if (Math.abs(yawDelta) < 0.12 && Math.abs(targetPitch - player.pitch) < 0.08) {
        autoTour.wait += dt;
      }
      const need = stop.dwell || (stop.art.isVideo ? AUTO_DWELL_VIDEO : AUTO_DWELL_PHOTO);
      if (autoTour.wait < need) return;
    }
    autoTour.wait = 0;
    autoTour.idx = (autoTour.idx + 1) % tourStops.length;
    return;
  }

  // 출발은 서서히, 도착 전에는 제동 거리만큼 미리 감속한다.
  const desiredSpeed = Math.min(AUTO_SPEED, Math.sqrt(2 * 0.7 * Math.max(0, dist - 0.03)));
  const acceleration = desiredSpeed < autoTour.speed ? 0.7 : 0.55;
  autoTour.speed += Math.max(-acceleration * dt, Math.min(acceleration * dt, desiredSpeed - autoTour.speed));
  const step = Math.min(dist, autoTour.speed * dt);
  const px = player.pos.x, pz = player.pos.z;
  player.pos.x += dx / dist * step;
  player.pos.z += dz / dist * step;
  resolveCollisions();
  const moved = Math.hypot(player.pos.x - px, player.pos.z - pz);
  if (step > 1e-6 && moved < step * 0.25) {
    autoTour.stuck += dt;
    if (autoTour.stuck > 2.5) {
      stopAutoTour(true);
      showHint('이동 경로가 막혀 자동 관람을 멈췄습니다. 조금 이동한 뒤 다시 시작해주세요.<br>通路が塞がれています。少し移動してから再開してください。');
    }
  } else autoTour.stuck = 0;
}

autoBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  autoTour.active ? stopAutoTour() : startAutoTour();
});

/* 입장 버튼 */
function enterMuseum(auto = false) {
  startScreenWatch();
  visitorTraces?.start();
  startBgm(); // 사용자 제스처 시점이라 자동재생 정책에 걸리지 않는다.
  if (windowSoundToggle.checked) windowAmbience.unlock();
  document.body.classList.add('playing');
  startEl.classList.add('hidden');
  startEl.setAttribute('aria-hidden', 'true');
  startEl.inert = true;
  crosshairEl.style.display = IS_TOUCH ? 'none' : 'block';
  roomLabelEl.style.display = 'block';
  hintEl.style.display = 'block';
  showHint(IS_TOUCH
    ? '사진을 탭하면 크게 볼 수 있습니다<br>写真をタップすると拡大できます'
    : '사진을 클릭하면 크게 볼 수 있습니다<br>写真をクリックすると拡大できます');
  controlsActive = true;
  touchUIEl.setAttribute('aria-hidden', String(!IS_TOUCH));
  btnJump.disabled = !IS_TOUCH; btnRun.disabled = !IS_TOUCH;
  if (auto) startAutoTour();
  else if (!IS_TOUCH) lockPointer();
}
enterBtn.addEventListener('click', () => enterMuseum(false));
autoEnterBtn.addEventListener('click', () => enterMuseum(true));

/* ═══════════════════ 사진 확대 뷰어 ═══════════════════ */
const viewerEl = document.getElementById('viewer');
const viewerBody = document.getElementById('viewerBody');
const viewerCap = document.getElementById('viewerCap');
const viewerCloseBtn = document.getElementById('viewerClose');
const viewerPrevBtn = document.getElementById('viewerPrev');
const viewerNextBtn = document.getElementById('viewerNext');
const cinemaWatchBtn = document.getElementById('cinemaWatch');
const cinemaToolbar = document.getElementById('cinemaToolbar');
const cinemaQuality = document.getElementById('cinemaQuality');
const cinemaRecord = document.getElementById('cinemaRecord');
const cinemaSound = document.getElementById('cinemaSound');
const cinemaStatus = document.getElementById('cinemaStatus');
let viewerOpen = false;
let controlsBeforeViewer = false;
let viewerReturnFocus = null;
let viewerNavList = null;
let viewerNavIndex = -1;
let cinemaViewing = null;
let cinemaBackdropFrame = 0;

function clearViewerMedia() {
  cancelAnimationFrame(cinemaBackdropFrame);
  cinemaBackdropFrame = 0;
  const media = viewerBody.querySelector('video');
  if (media) { media.pause(); media.removeAttribute('src'); media.load(); }
  viewerBody.replaceChildren();
}

function renderCinemaItem(index, position = 0, resume = true, forceOriginal = false) {
  if (!cinemaViewing || !cinemaCtl.items.length) return;
  clearViewerMedia();
  cinemaViewing.index = (index + cinemaCtl.items.length) % cinemaCtl.items.length;
  const item = cinemaCtl.items[cinemaViewing.index];
  const isVideo = item.type === 'video';
  cinemaRecord.value = isVideo ? String(cinemaViewing.index) : '';
  viewerCap.textContent = `CINEMA · Day ${item.day} · ${isVideo ? '영상 · 映像' : '사진 · 写真'} · ${cinemaViewing.index + 1} / ${cinemaCtl.items.length}`;
  cinemaSound.disabled = !isVideo;
  cinemaQuality.disabled = !isVideo;
  cinemaToolbar.hidden = false; cinemaStatus.hidden = false;
  cinemaStatus.textContent = '불러오는 중… · 読み込み中…';
  const media = document.createElement(isVideo ? 'video' : 'img');
  const backdrop = document.createElement('canvas');
  backdrop.width = 240; backdrop.height = 135; backdrop.className = 'cinemaBackdrop';
  backdrop.setAttribute('aria-hidden', 'true');
  viewerBody.append(backdrop, media);
  const paint = () => {
    // 영상 디코딩을 추가하지 않고 작은 캔버스에 현재 프레임을 복사한다.
    const w = isVideo ? media.videoWidth : media.naturalWidth;
    const h = isVideo ? media.videoHeight : media.naturalHeight;
    backdrop.hidden = !w || !h || w >= h;
    if (backdrop.hidden) return;
    const ratio = Math.max(backdrop.width / w, backdrop.height / h);
    backdrop.getContext('2d').drawImage(media, (backdrop.width - w * ratio) / 2,
      (backdrop.height - h * ratio) / 2, w * ratio, h * ratio);
  };
  if (isVideo) {
    media.controls = true; media.playsInline = true; media.preload = 'auto';
    media.muted = !cinemaViewing.sound;
    media.setAttribute('aria-label', viewerCap.textContent);
    let lastPaint = 0;
    const animate = now => {
      if (!viewerOpen || viewerBody.querySelector('video') !== media) return;
      if (!document.hidden && media.readyState >= 2 && now - lastPaint > 125) { paint(); lastPaint = now; }
      cinemaBackdropFrame = requestAnimationFrame(animate);
    };
    cinemaBackdropFrame = requestAnimationFrame(animate);
    media.addEventListener('loadedmetadata', () => {
      if (position > 0 && Number.isFinite(media.duration)) media.currentTime = Math.min(position, media.duration);
      if (resume) media.play().catch(() => {
        if (viewerBody.querySelector('video') === media) cinemaStatus.textContent = '▶ 버튼을 눌러 재생해 주세요 · 再生ボタンを押してください';
      });
    }, { once: true });
    media.addEventListener('playing', () => {
      if (viewerBody.querySelector('video') === media) cinemaStatus.textContent = '처음부터 끝까지 감상하세요 · 最後までご覧ください';
    });
    media.addEventListener('waiting', () => {
      if (viewerBody.querySelector('video') === media) cinemaStatus.textContent = '영상을 준비하고 있습니다… · 映像を準備しています…';
    });
    const pausedMessage = () => {
      if (viewerBody.querySelector('video') === media && media.paused && !media.ended)
        cinemaStatus.textContent = '일시정지 · 一時停止';
    };
    media.addEventListener('loadeddata', pausedMessage);
    media.addEventListener('pause', pausedMessage);
    media.addEventListener('ended', () => {
      if (viewerBody.querySelector('video') === media) cinemaStatus.textContent = '감상이 끝났습니다 · 上映が終わりました';
    });
    media.addEventListener('volumechange', () => {
      if (!cinemaViewing || viewerBody.querySelector('video') !== media) return;
      cinemaViewing.sound = !media.muted && media.volume > 0;
      updateCinemaSound();
    });
    const src = forceOriginal ? item.file : cinemaVideoSource(item, IS_TOUCH, cinemaQuality.value);
    media.addEventListener('error', () => {
      if (viewerBody.querySelector('video') !== media) return;
      if (src !== item.file) renderCinemaItem(cinemaViewing.index, position, resume, true);
      else cinemaStatus.textContent = '영상을 불러오지 못했습니다. 다음 기록을 선택해 주세요 · 次の記録を選んでください';
    }, { once: true });
    media.src = src;
  } else {
    media.alt = viewerCap.textContent;
    media.onload = () => {
      if (!viewerBody.contains(media)) return;
      paint(); cinemaStatus.textContent = '이전·다음 버튼으로 기록을 골라 보세요 · 前後の記録もご覧ください';
    };
    media.onerror = () => {
      if (viewerBody.contains(media)) cinemaStatus.textContent = '사진을 불러오지 못했습니다 · 写真を読み込めませんでした';
    };
    media.src = item.file;
  }
  updateCinemaSound();
}

function updateCinemaSound() {
  const sound = Boolean(cinemaViewing?.sound);
  cinemaSound.setAttribute('aria-pressed', String(sound));
  cinemaSound.textContent = sound ? '소리 끄기 · 音声 OFF' : '소리 켜기 · 音声 ON';
}

function openCinemaViewer() {
  if (!controlsActive || viewerOpen || !cinemaCtl?.isNear()) return;
  const index = cinemaCtl.i >= 0 ? cinemaCtl.i : cinemaCtl.upcoming?.index || 0;
  cinemaViewing = { index, sound: false, position: player.pos.clone(), floor: player.floor,
    yaw: player.yaw, pitch: player.pitch };
  if (autoTour.active) stopAutoTour(true);
  cinemaCtl.video?.pause();
  visitorTraces?.reset();
  player.pos.set(cinemaInfo.viewX, EYE + FLOOR_HEIGHT, cinemaInfo.cz);
  player.yaw = Math.PI / 2; player.pitch = Math.atan2(cinemaInfo.screenY - player.pos.y, player.pos.x - cinemaInfo.screenX);
  player.velY = 0;
  camera.position.copy(player.pos); camera.rotation.set(player.pitch, player.yaw, 0);
  openViewer(null, cinemaWatchBtn);
  viewerEl.classList.add('cinema');
  cinemaRecord.replaceChildren(new Option('영상 선택 · 映像を選択', ''));
  let count = 0;
  cinemaCtl.items.forEach((item, i) => {
    if (item.type === 'video') cinemaRecord.add(new Option(`Day ${item.day} · ${++count}`, String(i)));
  });
  cinemaQuality.value = IS_TOUCH ? 'auto' : 'original';
  renderCinemaItem(index);
}
cinemaWatchBtn.addEventListener('click', openCinemaViewer);
document.getElementById('cinemaPrevious').addEventListener('click', () => renderCinemaItem(cinemaViewing.index - 1));
document.getElementById('cinemaNext').addEventListener('click', () => renderCinemaItem(cinemaViewing.index + 1));
cinemaSound.addEventListener('click', () => {
  const video = viewerBody.querySelector('video');
  if (!video || !cinemaViewing) return;
  cinemaViewing.sound = !cinemaViewing.sound;
  video.muted = !cinemaViewing.sound;
  if (cinemaViewing.sound && video.volume === 0) video.volume = 1;
  updateCinemaSound();
  video.play().catch(() => { cinemaStatus.textContent = '재생 버튼을 눌러 주세요 · 再生ボタンを押してください'; });
});
cinemaQuality.addEventListener('change', () => {
  const video = viewerBody.querySelector('video');
  renderCinemaItem(cinemaViewing.index, video?.currentTime || 0, !video?.paused);
});
cinemaRecord.addEventListener('change', () => {
  if (cinemaRecord.value !== '') renderCinemaItem(Number(cinemaRecord.value));
});
let hiddenCinemaVideo = null;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    cinemaCtl?.video?.pause();
    if (cinemaCtl) cinemaCtl.suspended = true;
    const video = viewerOpen && viewerBody.querySelector('video');
    hiddenCinemaVideo = video && !video.paused ? video : null;
    hiddenCinemaVideo?.pause();
  } else {
    if (hiddenCinemaVideo && viewerBody.contains(hiddenCinemaVideo)) hiddenCinemaVideo.play().catch(() => {});
    hiddenCinemaVideo = null;
  }
});

function renderViewerArt(art) {
  clearViewerMedia();
  if (!art) {
    // 극장 집중 감상의 내용은 renderCinemaItem에서 채운다.
  } else if (art.isVideo) {
    if (art.video) art.video.pause();
    const v = document.createElement('video');
    v.src = cinemaVideoSource(art.item, IS_TOUCH); v.controls = true; v.autoplay = true; v.playsInline = true;
    v.setAttribute('aria-label', art.specialLabel
      || `${art.dayLabel} 영상·映像 No.${String(art.idxInDay).padStart(3, '0')}`);
    viewerBody.appendChild(v);
  } else {
    const im = document.createElement('img');
    im.src = art.item.file;
    im.alt = `${art.dayLabel} 사진·写真 No.${String(art.idxInDay).padStart(3, '0')}`;
    viewerBody.appendChild(im);
  }
  viewerCap.textContent = art ? art.specialLabel
    || `${art.dayLabel}  ·  No.${String(art.idxInDay).padStart(3, '0')}` : 'CINEMA';
  const canStep = Boolean(art && viewerNavList && viewerNavList.length > 1 && viewerNavIndex >= 0);
  viewerPrevBtn.hidden = !canStep;
  viewerNextBtn.hidden = !canStep;
}

function stepViewer(delta) {
  if (!viewerOpen || cinemaViewing || !viewerNavList || viewerNavList.length < 2 || viewerNavIndex < 0) return;
  viewerNavIndex = (viewerNavIndex + delta + viewerNavList.length) % viewerNavList.length;
  renderViewerArt(viewerNavList[viewerNavIndex]);
}

function openViewer(art, trigger = null, navList = null) {
  viewerOpen = true;
  controlsBeforeViewer = controlsActive;
  viewerReturnFocus = trigger || document.activeElement;
  controlsActive = false;
  touchUIEl.inert = true;
  if (!galleryPanel.hidden) {
    galleryPanel.inert = true;
    galleryPanel.setAttribute('aria-hidden', 'true');
  }
  if (document.pointerLockElement) document.exitPointerLock();
  if (art && !art.specialLabel) {
    viewerNavList = navList || artworks.filter(a => a.item.day === art.item.day);
    viewerNavIndex = viewerNavList.indexOf(art);
  } else {
    viewerNavList = null;
    viewerNavIndex = -1;
  }
  renderViewerArt(art);
  viewerEl.classList.add('show');
  viewerEl.setAttribute('aria-hidden', 'false');
  viewerCloseBtn.focus();
}
function closeViewer() {
  viewerOpen = false;
  viewerNavList = null;
  viewerNavIndex = -1;
  viewerPrevBtn.hidden = true;
  viewerNextBtn.hidden = true;
  clearViewerMedia();
  if (cinemaViewing) {
    player.pos.copy(cinemaViewing.position); player.floor = cinemaViewing.floor;
    player.yaw = cinemaViewing.yaw; player.pitch = cinemaViewing.pitch;
    camera.position.copy(player.pos); camera.rotation.set(player.pitch, player.yaw, 0);
    cinemaViewing = null; visitorTraces?.reset();
  }
  viewerEl.classList.remove('cinema');
  cinemaToolbar.hidden = true; cinemaStatus.hidden = true;
  viewerEl.classList.remove('show');
  viewerEl.setAttribute('aria-hidden', 'true');
  controlsActive = controlsBeforeViewer;
  touchUIEl.inert = !controlsActive;
  if (!galleryPanel.hidden) {
    galleryPanel.inert = false;
    galleryPanel.setAttribute('aria-hidden', 'false');
  }
  if (!IS_TOUCH && controlsActive && !autoTour.active) lockPointer();
  else if (viewerReturnFocus && typeof viewerReturnFocus.focus === 'function') viewerReturnFocus.focus();
  viewerReturnFocus = null;
}
viewerCloseBtn.addEventListener('click', closeViewer);
viewerPrevBtn.addEventListener('click', () => stepViewer(-1));
viewerNextBtn.addEventListener('click', () => stepViewer(1));
viewerEl.addEventListener('click', (e) => { if (e.target === viewerEl) closeViewer(); });
document.addEventListener('keydown', (e) => {
  if (!viewerOpen) return;
  if (e.code === 'Escape') { e.preventDefault(); closeViewer(); return; }
  if (!cinemaViewing && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
    e.preventDefault();
    stepViewer(e.code === 'ArrowLeft' ? -1 : 1);
    return;
  }
  if (e.code !== 'Tab') return;
  const focusable = [...viewerEl.querySelectorAll('button, input, select, textarea, video[controls]')]
    .filter((el) => !el.disabled && el.getClientRects().length);
  if (!focusable.length) return;
  const index = focusable.indexOf(document.activeElement);
  const next = e.shiftKey
    ? focusable[(index <= 0 ? focusable.length : index) - 1]
    : focusable[(index + 1) % focusable.length];
  e.preventDefault(); next.focus();
});

/* ═══════════════════ 접근 가능한 2D 작품 목록 ═══════════════════ */
const galleryBtn = document.getElementById('galleryBtn');
const galleryPanel = document.getElementById('galleryPanel');
const galleryClose = document.getElementById('galleryClose');
const galleryFilters = document.getElementById('galleryFilters');
const galleryGrid = document.getElementById('galleryGrid');
let galleryReturnFocus = null;
let galleryOpenedFromStart = true;

function openGallery() {
  galleryReturnFocus = document.activeElement;
  galleryOpenedFromStart = !startEl.classList.contains('hidden');
  controlsActive = false;
  if (document.pointerLockElement) document.exitPointerLock();
  startEl.setAttribute('aria-hidden', 'true');
  startEl.inert = true;
  touchUIEl.setAttribute('aria-hidden', 'true');
  galleryPanel.hidden = false;
  galleryPanel.setAttribute('aria-hidden', 'false');
  galleryClose.focus();
}

function closeGallery() {
  galleryPanel.hidden = true;
  galleryPanel.setAttribute('aria-hidden', 'true');
  if (galleryOpenedFromStart) {
    startEl.setAttribute('aria-hidden', 'false');
    startEl.inert = false;
  }
  if (galleryReturnFocus && typeof galleryReturnFocus.focus === 'function') galleryReturnFocus.focus();
  galleryReturnFocus = null;
}

function build2DGallery(manifest) {
  galleryFilters.replaceChildren();
  galleryGrid.replaceChildren();
  const filterDefs = [{ day: 0, label: '전체 · すべて' }, ...manifest.days.map((label, i) => ({
    day: i + 1, label: `${i < 2 ? '1F' : '2F'} · ${biDay(label)}`,
  }))];
  for (const def of filterDefs) {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = def.label;
    button.dataset.day = String(def.day);
    button.setAttribute('aria-pressed', String(def.day === 0));
    button.addEventListener('click', () => {
      for (const filter of galleryFilters.querySelectorAll('button')) {
        filter.setAttribute('aria-pressed', String(filter === button));
      }
      for (const card of galleryGrid.children) {
        card.hidden = def.day !== 0 && Number(card.dataset.day) !== def.day;
      }
    });
    galleryFilters.appendChild(button);
  }

  // 3D 생성 결과와 독립적으로 목록을 만들어 WebGL이 없어도 사용할 수 있다.
  const dayCounts = new Map();
  const list2D = [];
  for (const item of manifest.items) {
    const idxInDay = (dayCounts.get(item.day) || 0) + 1;
    dayCounts.set(item.day, idxInDay);
    const art = { item, idxInDay, isVideo: item.type === 'video',
      dayLabel: biDay(manifest.days[item.day - 1]) };
    list2D.push(art);
    const itemWrap = document.createElement('div');
    itemWrap.setAttribute('role', 'listitem');
    itemWrap.dataset.day = String(art.item.day);
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'galleryCard';
    const image = document.createElement('img');
    image.loading = 'lazy'; image.decoding = 'async';
    image.src = art.item.thumb || art.item.file;
    image.alt = `${art.dayLabel} ${art.isVideo ? '영상·映像' : '사진·写真'} No.${String(art.idxInDay).padStart(3, '0')}`;
    const meta = document.createElement('span');
    meta.className = 'galleryCardMeta';
    const label = document.createElement('span');
    label.textContent = `${art.dayLabel} · No.${String(art.idxInDay).padStart(3, '0')}`;
    const type = document.createElement('span');
    type.className = 'galleryCardType'; type.textContent = art.isVideo ? 'VIDEO' : 'PHOTO';
    meta.append(label, type); button.append(image, meta); itemWrap.appendChild(button);
    button.addEventListener('click', () => {
      const activeDay = Number(galleryFilters.querySelector('button[aria-pressed="true"]')?.dataset.day || 0);
      const nav = activeDay ? list2D.filter(a => a.item.day === activeDay) : list2D;
      openViewer(art, button, nav);
    });
    galleryGrid.appendChild(itemWrap);
  }
}

galleryBtn.addEventListener('click', openGallery);
galleryClose.addEventListener('click', closeGallery);
galleryPanel.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && !viewerOpen) { e.preventDefault(); closeGallery(); }
});

/* ═══════════════════ 방명록 ═══════════════════ */
const guestbookBtn = document.getElementById('guestbookBtn');
const guestbookHudBtn = document.getElementById('guestbookHudBtn');
const guestbookPanel = document.getElementById('guestbookPanel');
const guestbookClose = document.getElementById('guestbookClose');
const guestbookForm = document.getElementById('guestbookForm');
const guestbookList = document.getElementById('guestbookList');
const gbName = document.getElementById('gbName');
const gbMessage = document.getElementById('gbMessage');
const gbSubmit = document.getElementById('gbSubmit');
const gbCancel = document.getElementById('gbCancel');
const gbCount = document.getElementById('gbCount');
const gbStatus = document.getElementById('gbStatus');
const gbMode = document.getElementById('gbMode');
const gbEmpty = document.getElementById('gbEmpty');
const gbSecretBadgeOption = document.getElementById('gbSecretBadgeOption');
const gbSecretBadge = document.getElementById('gbSecretBadge');
let gbReturnFocus = null, gbFromStart = true, gbControlsBefore = false, gbUnsub = null;
let gbOpenSeq = 0;
let gbEditingId = null;
// 공유 방명록에 연결하지 못한 채 남긴 글에 보여 주는 안내 (비밀의 방 기록과 함께 쓴다).
const KEPT_NOTICE = '이 기기에 보관했습니다. 연결되면 자동으로 공유됩니다 · この端末に保管しました。接続でき次第、自動で共有します';

function fmtTime(ms) {
  const d = new Date(ms); const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// 사용자 입력은 textContent로만 넣어 XSS를 원천 차단한다.
function renderGuestbook(entries) {
  guestbookList.replaceChildren();
  gbEmpty.hidden = entries.length > 0;
  for (const e of entries) {
    const li = document.createElement('li');
    const head = document.createElement('div'); head.className = 'gbEntryHead';
    const name = document.createElement('span'); name.className = 'gbEntryName';
    name.textContent = e.name || '익명 · 匿名'; head.appendChild(name);
    if (e.badge === 'secret') {
      const badge = document.createElement('span'); badge.className = 'gbBadge';
      badge.textContent = '🏆 다이센과 설악산의 축복을 받은자'; head.appendChild(badge);
    }
    if (e.school) {
      const sc = document.createElement('span'); sc.className = 'gbEntrySchool';
      sc.textContent = e.school; head.appendChild(sc);
    }
    const time = document.createElement('span'); time.className = 'gbEntryTime';
    time.textContent = fmtTime(e.createdAt);
    if (e.editedAt) {
      const edited = document.createElement('span'); edited.className = 'gbEdited';
      edited.textContent = ' · 수정됨 · 編集済み'; time.appendChild(edited);
    }
    head.appendChild(time);
    if (e.editable) {
      const edit = document.createElement('button');
      edit.type = 'button'; edit.className = 'gbEditBtn';
      edit.textContent = '수정 · 編集';
      edit.addEventListener('click', () => beginGuestbookEdit(e));
      head.appendChild(edit);
    }
    const msg = document.createElement('div'); msg.className = 'gbEntryMsg';
    msg.textContent = e.message;
    li.append(head, msg); guestbookList.appendChild(li);
  }
}

function setGuestbookBadgeOption(extraAllowed = false, checked = false) {
  const allowed = hasSecretClear() || extraAllowed;
  gbSecretBadgeOption.hidden = !allowed;
  gbSecretBadge.disabled = !allowed;
  gbSecretBadge.checked = allowed && checked;
}

function endGuestbookEdit(clearForm = true) {
  gbEditingId = null;
  gbSubmit.textContent = '남기기 · 記帳する';
  gbCancel.hidden = true;
  if (clearForm) {
    guestbookForm.reset();
    gbMessage.value = '';
    gbCount.textContent = '0 / 500';
  }
  setGuestbookBadgeOption(false, hasSecretClear());
}

function beginGuestbookEdit(entry) {
  if (!entry.editable) return;
  gbEditingId = entry.id;
  gbName.value = entry.name || '';
  gbMessage.value = entry.message || '';
  gbCount.textContent = `${gbMessage.value.length} / 500`;
  for (const radio of guestbookForm.querySelectorAll('input[name="gbSchool"]')) {
    radio.checked = radio.value === (entry.school || '');
  }
  setGuestbookBadgeOption(entry.badge === 'secret', entry.badge === 'secret');
  gbSubmit.textContent = '수정 저장 · 変更を保存';
  gbCancel.hidden = false;
  gbStatus.className = '';
  gbStatus.textContent = '내 글을 수정하고 있습니다 · 自分の投稿を編集中';
  guestbookForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
  gbMessage.focus();
}

async function openGuestbook() {
  const openSeq = ++gbOpenSeq;
  endGuestbookEdit(true);
  gbStatus.className = ''; gbStatus.textContent = '';
  gbReturnFocus = document.activeElement;
  gbFromStart = !startEl.classList.contains('hidden');
  gbControlsBefore = controlsActive;
  controlsActive = false;
  if (document.pointerLockElement) document.exitPointerLock();
  if (gbFromStart) { startEl.setAttribute('aria-hidden', 'true'); startEl.inert = true; }
  touchUIEl.setAttribute('aria-hidden', 'true');
  setGuestbookBadgeOption(false, hasSecretClear());
  touchUIEl.inert = true;
  guestbookPanel.hidden = false;
  guestbookPanel.setAttribute('aria-hidden', 'false');
  if (gbUnsub) { gbUnsub(); gbUnsub = null; }
  gbSubmit.disabled = true;
  gbMode.textContent = '방명록에 연결하는 중… · ゲストブックに接続中…';
  guestbookClose.focus();

  await Social.initSocial();
  if (guestbookPanel.hidden || openSeq !== gbOpenSeq) return;
  showGuestbookMode();
  gbUnsub = Social.watchGuestbook(renderGuestbook);
  gbSubmit.disabled = false;
}

// 저장 위치 안내. 연결만 실패한 경우에는 글이 나중에 공유된다는 점을 눈에 띄게 알린다.
function showGuestbookMode() {
  const waiting = Social.getMode() !== 'firebase' && Social.isAwaitingConnection();
  const editingNote = Social.canEditOwnEntries()
    ? ' · 이 브라우저에서 작성한 새 글은 수정할 수 있습니다 · この端末で書いた新しい投稿は編集できます'
    : ' · 익명 인증을 켜면 내 글을 수정할 수 있습니다 · 匿名認証を有効にすると編集できます';
  gbMode.classList.toggle('warn', waiting);
  gbMode.textContent = waiting
    ? '공유 방명록에 연결하지 못했습니다. 지금 남긴 글은 이 기기에 보관했다가 연결되면 자동으로 공유합니다 · 共有ゲストブックに接続できません。今の投稿はこの端末に保管し、接続でき次第、自動で共有します'
    : (Social.getMode() === 'firebase'
      ? '모든 관람객과 실시간으로 공유됩니다 · みんなとリアルタイムで共有されます'
      : '지금은 이 브라우저에만 저장됩니다 · この端末のみに保存中') + editingNote;
}
// 늦게 연결되면 열려 있는 방명록의 안내도 공유 상태로 바꾼다. 목록은 social.js가 옮겨 준다.
Social.onModeChange(() => { if (!guestbookPanel.hidden) showGuestbookMode(); });

function closeGuestbook() {
  gbOpenSeq++;
  if (gbUnsub) { gbUnsub(); gbUnsub = null; }
  guestbookPanel.hidden = true;
  guestbookPanel.setAttribute('aria-hidden', 'true');
  if (gbFromStart) { startEl.setAttribute('aria-hidden', 'false'); startEl.inert = false; }
  else { controlsActive = gbControlsBefore; if (!IS_TOUCH && controlsActive && !autoTour.active) lockPointer(); }
  touchUIEl.inert = !controlsActive;
  touchUIEl.setAttribute('aria-hidden', String(!IS_TOUCH || !controlsActive));
  endGuestbookEdit(true);
  if (gbReturnFocus && typeof gbReturnFocus.focus === 'function') gbReturnFocus.focus();
  gbReturnFocus = null;
}

gbMessage.addEventListener('input', () => { gbCount.textContent = `${gbMessage.value.length} / 500`; });
gbCancel.addEventListener('click', () => {
  endGuestbookEdit(true);
  gbStatus.className = '';
  gbStatus.textContent = '수정을 취소했습니다 · 編集をキャンセルしました';
  gbName.focus();
});

guestbookForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = gbName.value;
  const school = guestbookForm.querySelector('input[name="gbSchool"]:checked')?.value || '';
  const message = gbMessage.value;
  const badge = !gbSecretBadgeOption.hidden && gbSecretBadge.checked ? 'secret' : null;
  if (!message.trim()) {
    gbStatus.className = 'warn';
    gbStatus.textContent = '메시지를 입력해 주세요 · メッセージを入力してください';
    return;
  }
  const wait = gbEditingId ? 0 : Social.postCooldownLeft();
  if (wait > 0) {
    gbStatus.className = 'warn';
    gbStatus.textContent = `잠시 후 다시 시도해 주세요 (${Math.ceil(wait / 1000)}초) · 少し待ってから`;
    return;
  }
  gbSubmit.disabled = true;
  try {
    // 연결에 실패했던 경우 여기서 다시 시도하므로 잠시 걸릴 수 있다.
    if (Social.getMode() !== 'firebase') {
      gbStatus.className = '';
      gbStatus.textContent = '방명록에 연결하는 중… · ゲストブックに接続中…';
    }
    await Social.initSocial();
    showGuestbookMode();
    if (gbEditingId) {
      await Social.updateGuestbookEntry(gbEditingId, { name, school, message, badge });
      endGuestbookEdit(true);
      gbStatus.className = '';
      gbStatus.textContent = '수정되었습니다 · 変更を保存しました';
    } else {
      await Social.addGuestbookEntry({ name, school, message, badge });
      gbMessage.value = ''; gbCount.textContent = '0 / 500';
      const kept = Social.getMode() !== 'firebase' && Social.isAwaitingConnection();
      gbStatus.className = kept ? 'warn' : '';
      gbStatus.textContent = kept ? KEPT_NOTICE : '남겨 주셔서 감사합니다 · ありがとうございました';
    }
  } catch (err) {
    gbStatus.className = 'warn';
    if (err.message === 'COOLDOWN') {
      gbStatus.textContent = '잠시 후 다시 시도해 주세요 · 少し待ってから';
    } else if (err.message === 'AUTH_REQUIRED' || err.code === 'permission-denied') {
      gbStatus.textContent = '저장 권한 설정을 확인해 주세요 · 保存権限の設定を確認してください';
    } else {
      gbStatus.textContent = '저장에 실패했습니다 · 保存に失敗しました';
    }
    console.warn('방명록 저장 실패', err);
  } finally {
    gbSubmit.disabled = false;
  }
});

guestbookBtn.addEventListener('click', openGuestbook);
guestbookHudBtn.addEventListener('click', (e) => { e.stopPropagation(); openGuestbook(); });
guestbookClose.addEventListener('click', closeGuestbook);
guestbookPanel.addEventListener('keydown', (e) => {
  if (e.code === 'Escape') { e.preventDefault(); closeGuestbook(); }
});

/* ═══════════════════ 비밀의 방 챌린지: 퀴즈 · 보상 UI ═══════════════════ */
const quizPanel = document.getElementById('quizPanel');
const quizClose = document.getElementById('quizClose');
const quizWarn = document.getElementById('quizWarn');
const quizQuestion = document.getElementById('quizQuestion');
const quizOptions = document.getElementById('quizOptions');
const quizStatus = document.getElementById('quizStatus');
let quizOpen = false, quizReturnFocus = null, quizControlsBefore = false;

function openQuiz() {
  if (quizOpen) return;
  quizOpen = true;
  quizReturnFocus = document.activeElement;
  quizControlsBefore = controlsActive;
  controlsActive = false;
  if (document.pointerLockElement) document.exitPointerLock();
  touchUIEl.setAttribute('aria-hidden', 'true'); touchUIEl.inert = true;
  quizWarn.innerHTML = SECRET_QUIZ.redWarning || '';
  quizQuestion.innerHTML = SECRET_QUIZ.question;
  quizStatus.className = ''; quizStatus.textContent = '';
  quizOptions.replaceChildren();
  SECRET_QUIZ.options.forEach((opt, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = opt;
    b.addEventListener('click', () => answerQuiz(i, b));
    quizOptions.appendChild(b);
  });
  quizPanel.hidden = false;
  quizPanel.setAttribute('aria-hidden', 'false');
  quizClose.focus();
  showHint(SECRET_QUIZ.gateHint);
}

function closeQuiz() {
  if (!quizOpen) return;
  quizOpen = false;
  quizPanel.hidden = true;
  quizPanel.setAttribute('aria-hidden', 'true');
  controlsActive = quizControlsBefore;
  touchUIEl.inert = !controlsActive;
  touchUIEl.setAttribute('aria-hidden', controlsActive ? 'false' : 'true');
  if (!IS_TOUCH && controlsActive && !autoTour.active) lockPointer();
  else if (quizReturnFocus && typeof quizReturnFocus.focus === 'function') quizReturnFocus.focus();
  quizReturnFocus = null;
}

function answerQuiz(i, btn) {
  for (const bt of quizOptions.querySelectorAll('button')) bt.disabled = true;
  if (i === SECRET_QUIZ.answer) {
    quizStatus.className = ''; quizStatus.textContent = SECRET_QUIZ.correct;
    setTimeout(() => { closeQuiz(); solveChallenge(); }, 750);
  } else {
    // 오답 → 로비로 추방, 처음부터 다시
    quizStatus.className = 'warn'; quizStatus.textContent = SECRET_QUIZ.wrong;
    setTimeout(() => { closeQuiz(); sendToLobby(); }, 1500);
  }
}

// 로비 소환: 1층 로비 입구로 돌려보낸다. 다시 도전할 수 있도록 표지 트리거를 재장전한다.
function sendToLobby(msg) {
  challenge.armed = true;
  switchFloor(0);
  showHint(msg || '처음부터 다시! 로비로 돌아왔습니다<br>最初からやり直し！ロビーに戻りました');
}

quizClose.addEventListener('click', closeQuiz);
quizPanel.addEventListener('keydown', (e) => { if (e.code === 'Escape') { e.preventDefault(); closeQuiz(); } });

function solveChallenge() {
  if (challenge.active) return;
  challenge.solved = true;
  challenge.active = true;
  // 포털 콜라이더 제거 → 통과 가능
  for (const c of secretPortalColliders) {
    const idx = colliders.indexOf(c);
    if (idx >= 0) colliders.splice(idx, 1);
  }
  secretPortalColliders = [];
  // 벽돌 표지 열림 연출: 위로 사라지며 페이드
  const mesh = secretPortalMesh, sign = challenge.signMesh;
  if (mesh) {
    mesh.material.transparent = true;
    const t0 = performance.now();
    const anim = () => {
      const p = Math.min(1, (performance.now() - t0) / 900);
      mesh.material.opacity = 1 - p;
      mesh.position.y += 0.025;
      if (sign) sign.material.opacity = 1 - p;
      if (p < 1) requestAnimationFrame(anim);
      else { mesh.visible = false; if (sign) sign.visible = false; }
    };
    anim();
  }
  showHint('스크린이 열렸어요! 화면 속으로 들어가 발판을 건너세요<br>スクリーンが開いた！画面の中へ入り、足場を渡ろう');
  startHofWatch();
}

function startHofWatch() {
  if (hofUnsub) return;
  Social.initSocial().then(() => {
    hofUnsub = Social.watchGuestbook((entries) => {
      renderHallOfFame(entries.filter((e) => e.badge === 'secret'));
    });
  });
}

/* ── 비밀의 방 보상: 완주 기록 + 기네스북 기록 ── */
const secretPanel = document.getElementById('secretPanel');
const secretClose = document.getElementById('secretClose');
const secretForm = document.getElementById('secretForm');
const secretStatus = document.getElementById('secretStatus');
const sfName = document.getElementById('sfName');
const sfMessage = document.getElementById('sfMessage');
const sfSubmit = document.getElementById('sfSubmit');
const sfCount = document.getElementById('sfCount');
let secretReturnFocus = null, secretControlsBefore = false;

function openSecret() {
  secretReturnFocus = document.activeElement;
  secretControlsBefore = controlsActive;
  controlsActive = false;
  if (document.pointerLockElement) document.exitPointerLock();
  touchUIEl.setAttribute('aria-hidden', 'true'); touchUIEl.inert = true;
  secretStatus.className = ''; secretStatus.textContent = '';
  secretPanel.hidden = false;
  secretPanel.setAttribute('aria-hidden', 'false');
  secretClose.focus();
  startHofWatch();
}

function closeSecret() {
  secretPanel.hidden = true;
  secretPanel.setAttribute('aria-hidden', 'true');
  controlsActive = secretControlsBefore;
  touchUIEl.inert = !controlsActive;
  touchUIEl.setAttribute('aria-hidden', controlsActive ? 'false' : 'true');
  if (!IS_TOUCH && controlsActive && !autoTour.active) lockPointer();
  else if (secretReturnFocus && typeof secretReturnFocus.focus === 'function') secretReturnFocus.focus();
  secretReturnFocus = null;
}

secretClose.addEventListener('click', closeSecret);
secretPanel.addEventListener('keydown', (e) => { if (e.code === 'Escape') { e.preventDefault(); closeSecret(); } });
sfMessage.addEventListener('input', () => { sfCount.textContent = `${sfMessage.value.length} / 500`; });

secretForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = sfName.value;
  const school = secretForm.querySelector('input[name="sfSchool"]:checked')?.value || '';
  const message = sfMessage.value;
  if (!message.trim()) {
    secretStatus.className = 'warn';
    secretStatus.textContent = '소감을 입력해 주세요 · 感想を入力してください';
    return;
  }
  const wait = Social.postCooldownLeft();
  if (wait > 0) {
    secretStatus.className = 'warn';
    secretStatus.textContent = `잠시 후 다시 시도해 주세요 (${Math.ceil(wait / 1000)}초) · 少し待ってから`;
    return;
  }
  sfSubmit.disabled = true;
  try {
    await Social.initSocial();
    await Social.addGuestbookEntry({ name, school, message, badge: 'secret' });
    sfMessage.value = ''; sfCount.textContent = '0 / 500';
    const kept = Social.getMode() !== 'firebase' && Social.isAwaitingConnection();
    secretStatus.className = kept ? 'warn' : '';
    secretStatus.textContent = kept ? KEPT_NOTICE : '기네스북에 기록되었습니다! · 記帳しました！';
  } catch (err) {
    secretStatus.className = 'warn';
    secretStatus.textContent = err.message === 'COOLDOWN'
      ? '잠시 후 다시 시도해 주세요 · 少し待ってから'
      : '저장에 실패했습니다 · 保存に失敗しました';
    console.warn('기네스북 저장 실패', err);
  } finally {
    sfSubmit.disabled = false;
  }
});

/* 레이캐스트로 작품 찾기 */
const raycaster = new THREE.Raycaster();
const pickNdc = new THREE.Vector2();
function pickTargetAt(sx, sy) {
  pickNdc.set((sx / window.innerWidth) * 2 - 1, -(sy / window.innerHeight) * 2 + 1);
  raycaster.setFromCamera(pickNdc, camera);
  raycaster.far = 7;
  const meshes = [];
  for (const a of artworks) if (a.group.parent && a.group.visible && a.pos.distanceTo(player.pos) < 8) meshes.push(a.plane);
  if (secretProjectionCtl?.canInteract()) meshes.push(secretProjectionCtl.plane);
  if (guestbookScreen && player.floor === 0) meshes.push(guestbookScreen.plane);
  const hits = raycaster.intersectObjects(meshes, false);
  if (cinemaCtl?.isNear()) {
    raycaster.far = 14;
    const cinemaHit = raycaster.intersectObject(cinemaInfo.screenBase, false)[0];
    if (cinemaHit && (!hits.length || cinemaHit.distance < hits[0].distance)) {
      return { kind: 'cinema', label: '극장 집중 감상 · シアター集中鑑賞' };
    }
  }
  if (hits[0]?.object === guestbookScreen?.plane) {
    return { kind: 'guestbook', label: '방명록 열기 · ゲストブックを開く' };
  }
  if (hits.length) {
    const art = hits[0].object.userData.art;
    const label = art.specialLabel
      || `${art.dayLabel} · No.${String(art.idxInDay).padStart(3, '0')} · ${art.isVideo ? '영상 감상' : '사진 감상'}`;
    return { kind: 'art', art, label };
  }
  return null;
}
function tryViewAt(sx, sy) {
  const target = pickTargetAt(sx, sy);
  if (!target) return;
  if (target.kind === 'cinema') openCinemaViewer();
  else if (target.kind === 'guestbook') openGuestbook();
  else openViewer(target.art);
}
let lastReticleCheck = 0;
function updateReticle(now) {
  if (IS_TOUCH || !controlsActive || viewerOpen || autoTour.active || !renderer) {
    crosshairEl.classList.remove('active');
    reticleHintEl.classList.remove('show');
    return;
  }
  if (now - lastReticleCheck < 120) return;
  lastReticleCheck = now;
  const target = pickTargetAt(window.innerWidth / 2, window.innerHeight / 2);
  crosshairEl.classList.toggle('active', Boolean(target));
  if (target) {
    if (reticleHintEl.textContent !== target.label) reticleHintEl.textContent = target.label;
    reticleHintEl.classList.add('show');
  } else {
    reticleHintEl.classList.remove('show');
  }
}
renderer?.domElement.addEventListener('click', () => {
  if (controlsActive && document.pointerLockElement === renderer.domElement) {
    tryViewAt(window.innerWidth / 2, window.innerHeight / 2);
  }
});

/* ═══════════════════ 가려진 층·바깥 풍경 생략 ═══════════════════ */
// 다른 층은 슬래브에 가려 계단 개구부로만 보이고, 바깥 풍경은 유리창으로만 보인다.
// 개구부·창이 시야(프러스텀) 안에 있을 때만 그린다. 벽에 가려진 경우까지 그리므로 빠지는 화면은 없다.
const OPENING_REACH = 30;   // 개구부 너머로 보일 수 있는 다른 층의 거리(m)
const openingBoxes = [];    // 계단 개구부 (층 사이 슬래브 높이)
const windowBoxes = [];     // 바깥 풍경이 보이는 유리창
let outdoorGround = null;   // 건물 밖 모래 지면
let upperFloor = null, upperFloorMaterial = null;   // 2층 바닥 (하나로 합친 메시)
const viewFrustum = new THREE.Frustum();
const viewProjection = new THREE.Matrix4();

// 방을 짓는 동안 장면에 직접 추가한 요소를 방 그룹으로 옮겨 층 단위로 숨길 수 있게 한다.
// 방 그룹은 원점에 있으므로 위치는 바뀌지 않는다. 창밖 풍경은 모든 층에서 보이므로 남겨 둔다.
function adoptRoomObjects(def, firstChild) {
  const keep = new Set([def.group, daisenLandscape?.group, daisenLandscape?.sky]);
  for (const obj of scene.children.slice(firstChild)) if (!keep.has(obj)) def.group.add(obj);
}

function updateViewFrustum() {
  camera.updateMatrixWorld();
  viewFrustum.setFromProjectionMatrix(
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
}
function updateHiddenAreas() {
  updateViewFrustum();
  const onStairs = stairProgressAt(player.pos.x, player.pos.z) !== null;
  // 비밀 통로는 발판 아래 옆면이 트여 있어 1층 외벽과 하늘이 보인다.
  const b = challenge.bounds;
  const inSecret = !!b && player.floor === 1 && player.pos.x < b.wallX
    && player.pos.z > b.zS - 0.5 && player.pos.z < b.zN + 0.5;
  const openings = openingBoxes.filter(box => onStairs || viewFrustum.intersectsBox(box));
  let lowerFloorShown = false;
  for (const room of rooms) {
    room.group.visible = inSecret || room.floor === player.floor || openings.some(box =>
      room.zTo < box.max.z + OPENING_REACH && room.zFrom > box.min.z - OPENING_REACH);
    if (room.floor === 0 && room.group.visible) lowerFloorShown = true;
  }
  // 2층에서 아래층까지 그릴 때는 2층 바닥을 먼저 그려, 바닥에 가려진 아래층을 칠하지 않는다.
  if (upperFloor) {
    upperFloor.renderOrder = player.floor === 1 && lowerFloorShown ? DRAW_FLOOR_DIVIDE : DRAW_FLOORS;
  }
  if (daisenLandscape) {
    const outside = inSecret || windowBoxes.some(box => viewFrustum.intersectsBox(box));
    daisenLandscape.group.visible = outside;
    daisenLandscape.sky.visible = outside;
    if (outdoorGround) outdoorGround.visible = outside;
  }
}

/* ═══════════════════ 룸 매니저 (지연 로딩/컬링/비디오) ═══════════════════ */
let currentRoomIdx = 0;
function roomIndexAt(z, floor) {
  for (let i = 0; i < rooms.length; i++) {
    if (rooms[i].floor === floor && z <= rooms[i].zFrom + 0.5 && z >= rooms[i].zTo - 0.5) return i;
  }
  // 현재 층에서 가장 가까운 방을 폴백으로 사용한다.
  let best = 0, bestD = Infinity;
  for (let i = 0; i < rooms.length; i++) {
    if (rooms[i].floor !== floor) continue;
    const c = (rooms[i].zFrom + rooms[i].zTo) / 2;
    const d = Math.abs(z - c);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}
let lastRoomCheck = 0;
function closePhoto() {
  if (graphics.level === 0 || !controlsActive || viewerOpen || document.hidden || navigator.connection?.saveData) return null;
  const direction = camera.getWorldDirection(new THREE.Vector3());
  if (Math.abs(direction.x) < 0.65) return null;
  const delta = new THREE.Vector3();
  const focalPixels = renderer.domElement.height / (2 * Math.tan(camera.fov * Math.PI / 360));
  for (const art of artworks) {
    if (!art.loaded || art.isVideo || art.roomIdx !== currentRoomIdx || !art.item.thumb
        || art.distanceFromPlayer > 1.65 || Math.sin(art.group.rotation.y) * direction.x >= 0) continue;
    delta.subVectors(art.pos, camera.position);
    // 시선이 액자를 통과하고, 사진이 화면에서 썸네일보다 커질 때만 원본이 필요하다.
    const depth = delta.x / direction.x;
    if (depth <= 0 || focalPixels * art.maxDim / depth <= art.thumbSize) continue;
    delta.addScaledVector(direction, -depth);
    if (Math.abs(delta.z) <= art.w / 2 && Math.abs(delta.y) <= art.h / 2) return art;
  }
  return null;
}

function updateRooms(now) {
  if (now - lastRoomCheck < 400) return;
  lastRoomCheck = now;
  if (lobbyAtmosphere) lobbyAtmosphere.visible = player.floor === 0 && player.pos.z > -10;
  currentRoomIdx = roomIndexAt(player.pos.z, player.floor);
  roomLabelEl.textContent = rooms[currentRoomIdx] ? rooms[currentRoomIdx].label : '';

  // 세로로 긴 화면은 복도 정면을 보면 가까운 양쪽 벽이 모두 시야 밖이다.
  // 눈앞의 작품은 먼저 확보하고, 그다음 현재 방에서 실제로 보이는 먼 액자를 채운다.
  updateViewFrustum();
  const bounds = new THREE.Sphere();
  for (const art of artworks) {
    art.distanceFromPlayer = art.pos.distanceTo(player.pos);
    bounds.set(art.pos, Math.hypot(art.w, art.h) / 2);
    art.inView = art.roomIdx === currentRoomIdx && art.distanceFromPlayer <= ART_VISIBLE_DISTANCE
      && (player.pos.x - art.pos.x) * Math.sin(art.group.rotation.y) > 0 && viewFrustum.intersectsSphere(bounds);
    art.loadPriority = art.inView || art.distanceFromPlayer < 6 ? 0 : 1;
  }
  const loadTargets = new Set(artworks
    .filter(art => (!art.isVideo || art.item.thumb)
      && art.floor === player.floor
      && Math.abs(art.roomIdx - currentRoomIdx) <= 1
      && (art.distanceFromPlayer <= ART_LOAD_DISTANCE || art.inView))
    .sort((a, b) => a.loadPriority - b.loadPriority || a.distanceFromPlayer - b.distanceFromPlayer)
    .slice(0, MAX_LOADED_PHOTOS));

  for (const art of artworks) {
    const nearRoom = art.floor === player.floor && Math.abs(art.roomIdx - currentRoomIdx) <= 1;
    const distance = art.distanceFromPlayer;
    const shouldLoad = loadTargets.has(art);
    const shouldKeep = shouldLoad || (nearRoom && distance <= ART_KEEP_DISTANCE);
    art.loadTarget = shouldLoad;
    art.wanted = art.isVideo ? shouldKeep : (shouldLoad || (art.loaded && shouldKeep));
    if (art.loaded && shouldKeep) art.lastUsed = now;
    if (shouldLoad && !art.loaded && !art.loading && (!art.isVideo || art.item.thumb)
        && !art.queued && (!art.retryAt || now >= art.retryAt)) {
      art.queued = true;
      loadQueue.push(art);
    }
    if (!shouldKeep && art.cancelLoad) art.cancelLoad();
    if (!shouldKeep && (art.loaded || art.video)) unloadArt(art);
    // 인접 방이라도 멀리 있는 작품은 렌더하지 않아 드로우콜을 제한한다.
    const visible = nearRoom && distance <= ART_VISIBLE_DISTANCE;
    setArtVisible(art, visible);
  }
  loadQueue.sort((a, b) => a.loadPriority - b.loadPriority || a.distanceFromPlayer - b.distanceFromPlayer);
  setDetailTarget(closePhoto(), now);
  pumpLoads();
  enforcePhotoBudget();

  /* 비디오: 현재 방에서 가까운 2개만 재생 */
  const vids = artworks
    .filter(a => a.isVideo && a.floor === player.floor && Math.abs(a.roomIdx - currentRoomIdx) <= 1)
    .map(a => ({ a, d: a.pos.distanceTo(player.pos) }))
    .sort((p, q) => p.d - q.d);
  let playing = 0;
  for (const { a, d } of vids) {
    if (d < NEAR_VIDEO && playing < 2 && !viewerOpen) {
      playing++;
      if (!a.video) {
        const v = document.createElement('video');
        // 벽에서는 작게 보이므로 PC에서도 가벼운 540p 파일을 쓴다. 원본은 극장·확대 보기에서만 재생한다.
        v.src = cinemaVideoSource(a.item, true); v.muted = true; v.loop = true; v.playsInline = true;
        v.preload = 'auto'; v.crossOrigin = 'anonymous';
        v.addEventListener('loadedmetadata', () => {
          if (a.video === v) fitArtworkToAspect(a, v.videoWidth / v.videoHeight);
        }, { once: true });
        a.video = v;
        const vt = new THREE.VideoTexture(v);
        vt.colorSpace = THREE.SRGBColorSpace;
        a.vtex = vt;
        // 첫 프레임이 준비되면 포스터에서 실시간 화면으로 교체한다 (검은 화면 노출 방지).
        const swapToLive = () => {
          if (a.video !== v) return;
          a.plane.material.map = vt;
          a.plane.material.color.setHex(0xffffff);
          a.plane.material.needsUpdate = true;
        };
        if (a.tex) v.addEventListener('loadeddata', swapToLive, { once: true });
        else swapToLive();
        a.plane.visible = true;
        a.projectionGlow.visible = true;
        a.loaded = true;
      }
      a.video.play().catch(() => {});
      a.beam.visible = true;
    } else if (a.video) {
      // 멀어지면 재생 리소스를 놓고 포스터(대기 화면)로 되돌린다.
      if (d > VIDEO_KEEP_DISTANCE) releaseVideoPlayback(a);
      // 일시정지된 프로젝션은 화면만 남기고 광선은 꺼서 겹치는 빔 난반사를 줄인다.
      else { a.video.pause(); a.beam.visible = false; }
    }
  }
}

/* ═══════════════════ 물리 & 이동 ═══════════════════ */
function resolveCollisions() {
  const p = player.pos;
  for (let iter = 0; iter < 2; iter++) {
    for (const b of colliders) {
      if (b.floor !== player.floor) continue;
      const cx = Math.max(b.minX, Math.min(p.x, b.maxX));
      const cz = Math.max(b.minZ, Math.min(p.z, b.maxZ));
      const dx = p.x - cx, dz = p.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 < RADIUS * RADIUS) {
        if (d2 > 1e-9) {
          const d = Math.sqrt(d2), push = (RADIUS - d) / d;
          p.x += dx * push; p.z += dz * push;
        } else {
          // 박스 내부: 최소 침투 축으로 밀어냄
          const pushL = p.x - b.minX + RADIUS, pushR = b.maxX - p.x + RADIUS;
          const pushU = p.z - b.minZ + RADIUS, pushD = b.maxZ - p.z + RADIUS;
          const m = Math.min(pushL, pushR, pushU, pushD);
          if (m === pushL) p.x = b.minX - RADIUS;
          else if (m === pushR) p.x = b.maxX + RADIUS;
          else if (m === pushU) p.z = b.minZ - RADIUS;
          else p.z = b.maxZ + RADIUS;
        }
      }
    }
  }
}

function updatePlayer(dt) {
  if (!controlsActive) return;
  if (autoTour.active) {
    // 자동 관람: 경로를 따라 천천히 이동·감상 (수평 이동과 시선은 여기서 처리)
    updateAutoTour(dt);
  } else {
    // 입력 → 이동 방향
    let ix = 0, iz = 0;
    if (keys['KeyW'] || keys['ArrowUp']) iz -= 1;
    if (keys['KeyS'] || keys['ArrowDown']) iz += 1;
    if (keys['KeyA'] || keys['ArrowLeft']) ix -= 1;
    if (keys['KeyD'] || keys['ArrowRight']) ix += 1;
    if (joy.active) { ix += joy.dx; iz += joy.dy; }

    const len = Math.hypot(ix, iz);
    if (len > 1) { ix /= len; iz /= len; }

    const running = keys['ShiftLeft'] || keys['ShiftRight'] || player.running;
    const speed = running ? RUN : WALK;

    const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
    // 카메라 기준 이동 (yaw만 적용)
    const mx = (ix * cos + iz * sin) * speed * dt;
    const mz = (iz * cos - ix * sin) * speed * dt;
    player.pos.x += mx;
    player.pos.z += mz;
    resolveCollisions();

    // 점프
    if ((keys['Space']) && player.onGround) {
      player.velY = JUMP_V; player.onGround = false;
    }
  }
  player.velY -= GRAVITY * dt;
  player.pos.y += player.velY * dt;
  const stairProgress = stairProgressAt(player.pos.x, player.pos.z);
  let groundBase = player.floor * FLOOR_HEIGHT;
  if (stairProgress !== null) {
    groundBase = stairProgress * FLOOR_HEIGHT;
    const stairFloor = stairProgress >= 0.5 ? 1 : 0;
    if (stairFloor !== player.floor) {
      player.floor = stairFloor;
      updateFloorNav(player.floor);
      lastRoomCheck = -1e9;
    }
  }
  let groundEye = EYE + groundBase;
  // 비밀의 방 점프맵: 기본 층 바닥 대신 발판/구덩이 높이를 쓴다.
  if (inSecretZone(player)) groundEye = EYE + secretGroundY(player.pos);
  if (player.pos.y <= groundEye) {
    player.pos.y = groundEye; player.velY = 0; player.onGround = true;
  }

  camera.position.copy(player.pos);
  camera.rotation.set(player.pitch, player.yaw, 0);
}

/* ═══════════════════ 비밀의 방 점프맵 로직 ═══════════════════ */
function inSecretZone(p) {
  const b = challenge.bounds;
  return challenge.active && b && p.floor === 1
    && p.pos.x < b.wallX + 0.2 && p.pos.x > b.endX - 0.5
    && p.pos.z > b.zS - 0.5 && p.pos.z < b.zN + 0.5;
}

// 플레이어 발밑의 지면 높이(월드 Y): 위에서 착지 가능한 가장 높은 발판, 없으면 구덩이.
function secretGroundY(pos) {
  const feet = pos.y - EYE;
  let g = challenge.pitY;
  for (const pf of platforms) {
    if (pos.x >= pf.minX - RADIUS && pos.x <= pf.maxX + RADIUS
        && pos.z >= pf.minZ - RADIUS && pos.z <= pf.maxZ + RADIUS
        && pf.topY <= feet + LAND_TOL && pf.topY > g) {
      g = pf.topY;
    }
  }
  return g;
}

function updateChallenge() {
  const b = challenge.bounds;
  if (!b) return;

  // 표지 접근 → 퀴즈 (미해결 상태에서 시네마 안쪽에서 벽으로 다가설 때)
  if (!challenge.solved && controlsActive && !quizOpen && player.floor === 1) {
    const nearPortal = player.pos.x < b.wallX + 1.4 && player.pos.x > b.wallX
      && player.pos.z > b.cz - PORTAL_W / 2 - 0.3 && player.pos.z < b.cz + PORTAL_W / 2 + 0.3;
    if (nearPortal && challenge.armed) { challenge.armed = false; openQuiz(); }
    // 존을 충분히 벗어나면 다시 장전
    if (player.pos.x > b.wallX + 3.0) challenge.armed = true;
  }

  if (!challenge.active) return;
  const inZone = inSecretZone(player);

  // 낙사 → 로비로 소환 (처음부터 다시 걸어 올라와야 한다)
  if (!challenge.reached && inZone && (player.pos.y - EYE) <= challenge.pitY + 0.2) {
    sendToLobby('떨어졌어요! 로비로 소환되었습니다<br>落ちました！ロビーに召喚されました');
    return;
  }

  // 비밀의 방 도달 → 보상
  if (!challenge.reached && inZone && challenge.roomTrigger) {
    const r = challenge.roomTrigger;
    if (player.pos.x >= r.minX && player.pos.x <= r.maxX
        && player.pos.z >= r.minZ && player.pos.z <= r.maxZ) {
      challenge.reached = true;
      secretClearInMemory = true;
      try {
        localStorage.setItem(SECRET_CLEAR_KEY, JSON.stringify({ completedAt: Date.now() }));
      } catch {}
      secretProjectionCtl?.setUnlocked(true);
      openSecret();
    }
  }
}

/* ═══════════════════ 시작 ═══════════════════ */
const loadNote = document.getElementById('loadNote');

async function init() {
  try {
    const res = await fetch('manifest.json');
    if (!res.ok) throw new Error('manifest.json not found');
    const manifest = await res.json();
    build2DGallery(manifest);
    galleryBtn.disabled = false;
    if (!renderer) {
      loadNote.textContent = '3D를 사용할 수 없습니다. 2D 사진 목록과 방명록을 이용해 주세요 · 3Dを利用できません。写真リストとゲストブックをご利用ください';
      return;
    }
    buildMuseum(manifest);
    applyWeatherLighting(weather.state);
    let traceStorage;
    try { traceStorage = sessionStorage; } catch {}
    // 발자국은 부가 기능이다. 만들지 못해도 3D 입장은 막지 않는다.
    try {
      visitorTraces = createVisitorTraces({ rooms, mobile: IS_TOUCH, storage: traceStorage,
        social: Social, enabled: tracesEnabled, name: traceNickname, onStatus: updateTraceStatus });
      scene.add(visitorTraces.mesh, visitorTraces.labels);
    } catch (err) {
      visitorTraces = null;
      console.warn('[traces] 방문 발자국을 사용할 수 없습니다', err);
    }
    // 시각 검수용으로 시작 위치만 바꾼다. 일반 관람의 시작점은 그대로 둔다.
    const preview = new URLSearchParams(location.search).get('preview');
    if (preview === 'weather') {
      spawnPoint.set(6.6, EYE, 12.25);
      player.yaw = -Math.PI / 2;
    } else if (preview === 'video') {
      const previewArt = artworks.find(art => art.isVideo);
      if (previewArt) {
        const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(previewArt.group.quaternion);
        player.floor = previewArt.floor;
        spawnPoint.copy(previewArt.pos).addScaledVector(normal, 2.8);
        spawnPoint.y = EYE + player.floor * FLOOR_HEIGHT;
        player.yaw = Math.atan2(normal.x, normal.z);
        updateFloorNav(player.floor);
      }
    } else if (preview === 'day2-stair') {
      const stair = stairways[1];
      if (stair) {
        player.floor = 0;
        spawnPoint.set((stair.xMin + stair.xMax) / 2, EYE, stair.zBottom + 0.45);
        player.yaw = 0;
        updateFloorNav(0);
      }
    } else if (['cinema', 'cinema-video', 'cinema-portrait'].includes(preview) && cinemaInfo) {
      player.floor = 1;
      spawnPoint.set(cinemaInfo.viewX, EYE + FLOOR_HEIGHT, cinemaInfo.cz);
      player.yaw = Math.PI / 2;
      updateFloorNav(1);
    } else if (preview === 'secret-projection' && secretProjectionCtl && cinemaInfo
        && (location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      // 로컬 개발 서버에서만 저장된 완주 기록에 손대지 않고 해금 UI·프로젝션을 검수한다.
      secretClearInMemory = true;
      secretProjectionCtl.setUnlocked(true);
      player.floor = 1;
      spawnPoint.set(3.2, EYE + FLOOR_HEIGHT, cinemaInfo.cz);
      player.yaw = -Math.PI / 2;
      updateFloorNav(1);
    }
    player.pos.copy(spawnPoint);
    camera.position.copy(player.pos);
    camera.rotation.set(0, player.yaw, 0);
    const nPhoto = manifest.items.filter(i => i.type === 'photo').length;
    const nVideo = manifest.items.filter(i => i.type === 'video').length;
    loadNote.textContent = `사진 ${nPhoto}점 · 영상 ${nVideo}점 전시 중 · 写真${nPhoto}点・映像${nVideo}点を展示中`;
    enterBtn.disabled = false;
    galleryBtn.disabled = false;
    autoEnterBtn.disabled = false;
    lastRoomCheck = -1e9;
    updateRooms(performance.now()); // 초기 로딩 킥
    loop();
  } catch (err) {
    loadNote.textContent = '전시 준비 중입니다 — 새로고침해 주세요 · 展示準備中です — 再読み込みしてください (' + err.message + ')';
    console.error(err);
  }
}

function updateVisitorTraces() {
  const traceRoom = roomIndexAt(player.pos.z, player.floor);
  const traceBounds = rooms[traceRoom];
  // 옆벽에 닿으면 |x|가 정확히 W/2 - RADIUS에 멈추므로 1cm 여유를 둔다. 발자국은 진행 방향 옆으로
  // 0.095m 비켜 찍히므로, 문턱에서는 0.1m 안쪽에서만 기록해야 옆 공간으로 넘어간 걸음이 생기지 않는다.
  visitorTraces?.update({ position: player.pos, room: traceRoom, hidden: document.hidden,
    active: controlsActive && !autoTour.active && player.onGround && !viewerOpen
      && stairProgressAt(player.pos.x, player.pos.z) === null && !inSecretZone(player)
      && !!traceBounds && Math.abs(player.pos.x) <= traceBounds.W / 2 - RADIUS + 0.01
      && player.pos.z <= traceBounds.zFrom - 0.1 && player.pos.z >= traceBounds.zTo + 0.1 });
}

// 시작 화면이나 전체 화면 패널이 캔버스를 완전히 덮고 있는 동안에는 0.5초에 한 번만 그린다.
// 아예 멈추지 않는 것은 그사이 불러온 사진과 셰이더를 미리 GPU에 올려 입장 첫 프레임이 끊기지 않게 하기 위해서다.
const COVERED_FRAME_MS = 500;
const COVER_FADE_MS = 700;   // 시작 화면이 다시 나타나는 0.6초 페이드 동안에는 계속 그린다.
const coverCheck = { since: 0, last: 0 };
function sceneCovered() {
  return !startEl.classList.contains('hidden') || !galleryPanel.hidden || !guestbookPanel.hidden
    || !quizPanel.hidden || !secretPanel.hidden;
}
function shouldRender(now) {
  if (viewerOpen) return false; // 집중 감상 중에는 영상 재생에 GPU 여유를 준다.
  if (!sceneCovered()) { coverCheck.since = 0; return true; }
  if (!coverCheck.since) coverCheck.since = now;
  if (now - coverCheck.since < COVER_FADE_MS) return true;
  if (now - coverCheck.last < COVERED_FRAME_MS) return false;
  coverCheck.last = now;
  return true;
}

// 관람 중 2초 동안의 프레임 속도와 실제 렌더링 비용을 함께 확인한다.
function frameCost() {
  const gl = renderer.getContext(), pixel = new Uint8Array(4);
  const started = performance.now();
  renderer.render(scene, camera);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);   // 밀린 그리기 명령이 끝나야 돌아온다
  return performance.now() - started;
}
function adaptGraphics(now) {
  if (graphics.mode !== 'auto') return;
  if (!controlsActive || viewerOpen || document.hidden || sceneCovered()) {
    graphics.pause();
    return;
  }
  if (graphics.sample(now, frameCost)) applyGraphics();
}

const clock = new THREE.Clock();
function loop() {
  requestAnimationFrame(loop);
  adaptGraphics(performance.now());
  const dt = Math.min(clock.getDelta(), 0.05);
  updatePlayer(dt);
  updateChallenge();
  updateVisitorTraces();
  finishLoads(controlsActive && !viewerOpen ? 1 : Infinity);
  const now = performance.now();
  updateRooms(now);
  updateReticle(now);
  updateBgm(dt);
  if (cinemaCtl) cinemaCtl.tick(dt);
  if (secretProjectionCtl) secretProjectionCtl.update();
  guestbookScreen?.update(dt, player, controlsActive && !viewerOpen);
  const env = weather.update(dt, document.hidden);
  applyWeatherLighting(env);
  const hearWeather = env.hasLiveMeteo && controlsActive && !viewerOpen && !document.hidden && windowSoundToggle.checked;
  if (hearWeather) windowAmbience.update(player, windowBoxes, env, daisenLandscape?.windowGust(player.pos.y));
  else windowAmbience.sleep();
  daisenLandscape?.update(dt, controlsActive);
  if (shouldRender(performance.now())) {
    updateHiddenAreas();
    renderer.render(scene, camera);
  }
}

init();

// 개발용 디버그 핸들
window.__m = { player, rooms, artworks, keys, joy, drag, renderer, scene, camera,
  tourStops, autoTour, startAutoTour, stopAutoTour,
  challenge,
  get cinema() { return cinemaCtl; },
  get landscape() { return daisenLandscape; },
  get weather() { return weather; },
  get visitorTraces() { return visitorTraces; },
  get guestbookScreen() { return guestbookScreen; },
  get secretProjection() { return secretProjectionCtl; },
  get room() { return currentRoomIdx; },
  tp(x, z, yaw) { player.pos.set(x, EYE + player.floor * FLOOR_HEIGHT, z); player.yaw = yaw; player.pitch = 0; },
  floor(n) { switchFloor(Math.max(0, Math.min(1, n))); },
  step(n = 1) { // rAF가 멈춘 환경에서 수동 프레임 진행 (테스트용)
    for (let i = 0; i < n; i++) {
      updatePlayer(1 / 60);
      updateVisitorTraces();
      if (cinemaCtl) cinemaCtl.tick(1 / 60);
      if (secretProjectionCtl) secretProjectionCtl.update();
    }
    lastRoomCheck = -1e9;
    finishLoads(Infinity);
    updateRooms(performance.now());
    camera.position.copy(player.pos);
    camera.rotation.set(player.pitch, player.yaw, 0);
    applyWeatherLighting(weather.update(0, document.hidden));
    daisenLandscape?.update(0);
    updateHiddenAreas();
    renderer.render(scene, camera);
  } };
