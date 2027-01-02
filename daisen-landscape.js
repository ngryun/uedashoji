import * as THREE from './lib/three.module.js';
import { finishSurface } from './gallery-lighting.js';

// 하단 표지판을 제외하고 좌우 능선·논을 심리스하게 확장한 3840×1026 와이드 파노라마 전체를 읽는다.
export const DAISEN_VIEW = Object.freeze({ cropBottom: 0.0, cropHeight: 1.0,
  horizontalAngle: Math.PI * 1.02, imageAspect: 3840 / 1026, centerU: 0.525, horizon: -0.058 });

// 우에다 쇼지 사진미술관 전망 창의 상징인 중절모(山高帽) 유리 실루엣 데칼을 만든다.
// 창에서 떨어진 거리에 따라 다이센산 정상 위에 모자가 씌워지거나 하늘에 떠 보이게 한다.
export function createBowlerHatDecal(THREE_NS = THREE) {
  const w = 512, h = 320;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#111317';
  // 둥근 크라운(돔) — 우에다 쇼지 특유의 단정한 볼러 햇 실루엣
  g.beginPath();
  g.moveTo(138, 224);
  g.bezierCurveTo(136, 108, 174, 54, 256, 54);
  g.bezierCurveTo(338, 54, 376, 108, 374, 224);
  g.closePath();
  g.fill();
  // 양끝이 부드럽게 말려 올라간 챙(브림)
  g.beginPath();
  g.moveTo(46, 222);
  g.bezierCurveTo(54, 206, 92, 214, 146, 218);
  g.bezierCurveTo(212, 222, 300, 222, 366, 218);
  g.bezierCurveTo(420, 214, 458, 206, 466, 222);
  g.bezierCurveTo(470, 236, 424, 248, 356, 250);
  g.bezierCurveTo(290, 253, 222, 253, 156, 250);
  g.bezierCurveTo(88, 248, 42, 236, 46, 222);
  g.closePath();
  g.fill();

  const tex = new THREE_NS.CanvasTexture(c);
  tex.colorSpace = THREE_NS.SRGBColorSpace;
  tex.anisotropy = 4;
  const mesh = new THREE_NS.Mesh(
    new THREE_NS.PlaneGeometry(0.46, 0.288),
    new THREE_NS.MeshBasicMaterial({
      map: tex, transparent: true, opacity: 0.95, depthWrite: false,
      side: THREE_NS.DoubleSide, toneMapped: false,
    })
  );
  mesh.name = 'ueda-bowler-hat';
  mesh.renderOrder = 4;   // 유리창(renderOrder 0) 안쪽 면 위에 선명하게 겹쳐 그린다
  return mesh;
}

export function terrainHeight(x, z) {
  const bank = Math.min(1, Math.max(0, (x - 27) / 7));
  return 0.035 + bank * (0.16 + Math.exp(-(((x - 43) / 18) ** 2))
    * (0.7 + 0.16 * Math.sin(z * 0.12) + 0.12 * Math.sin(z * 0.29 + x * 0.1)));
}

// 하늘과 물이 같은 방향의 풍경을 읽으므로 시점을 옮겨도 반사가 일치한다.
const landscapeGLSL = `
  uniform sampler2D backdrop;
  uniform float imageReady;
  uniform float span;
  uniform float verticalScale;
  uniform sampler2D cloudMask;
  uniform float windTime;
  uniform int graphicsLevel;
  uniform float uSnowLine;
  uniform float uAutumnMix;
  uniform float uSpringMix;
  uniform float uFrostMix;
  uniform float uDaylight;
  uniform float uSunsetMix;
  uniform float uCloudiness;
  uniform float uRain;
  uniform float uSnow;
  uniform float uFog;

  float luminanceOf(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

  // 여름 원경의 밝고 어두운 결을 남긴 채 들판, 수림, 고지대에 서로 다른 색을 입힌다.
  vec3 seasonGrade(vec3 photo, vec2 uv, float y) {
    float luma = luminanceOf(photo);
    float paddy = 1.0 - smoothstep(0.077, 0.100, y);
    float forest = (1.0 - paddy) * (1.0 - smoothstep(0.17, 0.29, y));
    float green = smoothstep(0.0, 0.055, photo.g - photo.b);
    photo *= mix(vec3(1.0), vec3(1.18, 1.33, 0.88), uSpringMix * (0.30 + 0.70 * green));
    if (uAutumnMix > 0.001) {
      float grove = texture2D(cloudMask, uv * vec2(8.0, 2.5)).r;
      vec3 leaves = mix(vec3(1.88, 0.47, 0.21), vec3(2.34, 1.06, 0.28), grove);
      vec3 maple = (0.005 + luma) * leaves;
      vec3 harvest = vec3(1.58, 1.02, 0.32) * (0.02 + luma);
      photo = mix(photo, maple, forest * uAutumnMix * (0.35 + 0.53 * smoothstep(0.0, 0.026, photo.g - photo.b)));
      photo = mix(photo, harvest, paddy * uAutumnMix);
    }

    // 산비탈의 원래 명암과 국소 대비로 골짜기, 눈 쌓인 능선과 그늘을 구분한다.
    if (uSnowLine > 0.05 && y > 0.15 && y < 0.38) {
      float average = luminanceOf(textureLod(backdrop, uv, 3.5).rgb);
      float relief = clamp((luma - min(average, 0.18)) * 11.0 + (luma - 0.14) * 3.0, -0.65, 0.72);
      float snowFloor = mix(0.395, 0.192, uSnowLine);
      float height = y + 0.080 * relief;
      float cover = smoothstep(snowFloor - 0.032, snowFloor + 0.055, height)
        * smoothstep(0.15, 0.24, y) * smoothstep(0.05, 0.4, uSnowLine);
      vec3 snow = mix(vec3(0.18, 0.27, 0.40), vec3(0.91, 0.95, 1.0), clamp(0.47 + relief, 0.0, 1.0));
      photo = mix(photo, snow, cover * 0.94);
    }
    vec3 bareTrees = vec3(0.90, 1.0, 1.12) * (0.006 + luma);
    if (uFrostMix > 0.15 && forest > 0.0) {
      // 밝게 드러난 수관에만 눈이 얹히도록 숲의 국소 명암을 읽는다.
      float grove = luminanceOf(textureLod(backdrop, uv, 2.4).rgb);
      float dusting = smoothstep(0.004, 0.054, luma - grove) * smoothstep(0.25, 0.84, uFrostMix);
      bareTrees += vec3(0.14, 0.17, 0.20) * dusting;
    }
    vec3 frost = vec3(0.70, 0.80, 0.92) * (0.30 + 1.8 * luma);
    photo = mix(photo, bareTrees, uFrostMix * forest);
    return mix(photo, frost, paddy * smoothstep(0.0, 0.86, uFrostMix));
  }

  vec3 landscape(vec3 ray) {
    ray = normalize(ray);
    float elevation = ray.y / max(length(ray.xz), 0.001);
    float u = atan(ray.z, ray.x) / span + ${DAISEN_VIEW.centerU};
    float v = (elevation - ${DAISEN_VIEW.horizon}) / verticalScale;
    float high = smoothstep(0.18, 0.85, v);
    float overcast = smoothstep(0.32, 0.96, max(uCloudiness, max(uRain, uSnow)));
    float light = smoothstep(0.0, 0.50, uDaylight);

    // 전체 파노라마 바깥과 사진 로딩 전에는 가장자리와 같은 톤의 하늘로 이어진다.
    float outOfBounds = max(0.0, max(-u, u - 1.0));
    float extendedU = u < 0.0 ? -u : (u > 1.0 ? 2.0 - u : u);
    float sideBlend = 1.0 - smoothstep(0.0, 0.24, outOfBounds);
    float heightBlend = (1.0 - smoothstep(0.86, 1.0, v)) * smoothstep(-0.04, 0.015, v);
    vec2 uv = vec2(clamp(extendedU, 0.001, 0.999), ${DAISEN_VIEW.cropBottom.toFixed(3)} + clamp(v, 0.0, 1.0) * ${DAISEN_VIEW.cropHeight.toFixed(3)});
    vec3 photo = texture2D(backdrop, uv).rgb;

    // 저지대와 정상 오른쪽의 밝은 초지를 먼저 제외한 뒤 사진의 붉은 채널로 능선 경계를 찾는다.
    float foothill = 0.132 + 0.155 * max(0.0, 1.0 - abs(extendedU - 0.53) * 7.3);
    float skyMask = max(smoothstep(0.353, 0.38, v),
      smoothstep(0.157, 0.27, photo.r) * smoothstep(foothill, foothill + 0.02, v));
    float imageMix = imageReady * heightBlend * sideBlend;
    skyMask = mix(1.0, skyMask, imageMix);
    vec3 land = seasonGrade(photo, uv, v);
    vec3 sky = mix(mix(vec3(0.71, 0.80, 0.88), vec3(0.32, 0.53, 0.78), high), photo, imageMix);
    float lum = luminanceOf(sky);
    float blue = smoothstep(0.04, 0.24, sky.b - sky.r);
    sky *= mix(vec3(1.0), vec3(0.55, 0.79, 1.11), blue * (1.0 - overcast));

    // 높은 구름과 산허리의 얇은 운무를 다른 속도로 흘려 보낸다.
    float cloud = 0.5, veil = 0.5;
    if (graphicsLevel > 0) {
      vec2 flow = vec2(u * 1.25 - windTime * 0.0026, v * 1.3);
      cloud = texture2D(cloudMask, flow).r;
      veil = graphicsLevel == 2 ? texture2D(cloudMask,
        vec2(u * 2.8 - windTime * 0.008, v * 3.6 + windTime * 0.002 + 0.13 * cloud)).r : cloud;
    }
    vec3 stormSky = vec3(0.68, 0.81, 0.95) * (0.055 + 0.62 * lum)
      * (1.0 - 0.41 * high - 0.16 * cloud) * (1.0 - 0.25 * uRain);
    sky = mix(sky, stormSky, overcast);
    sky = mix(sky, vec3(0.63, 0.72, 0.82) * (1.0 - 0.54 * high), 0.32 * uSnow);
    sky *= 1.0 + (0.5 - cloud) * (0.065 + 0.10 * uCloudiness);
    land = mix(land, land * vec3(0.48, 0.65, 0.78) + vec3(0.10, 0.12, 0.14) * luminanceOf(land), overcast);

    // 산 뒤의 낮은 빛은 살구색, 높은 구름 그늘은 남보라색으로 남긴다.
    float lateral = (u - 0.615) * 5.5;
    float glow = exp(-lateral * lateral) * (1.0 - smoothstep(0.25, 0.67, v));
    vec3 twilight = mix(vec3(1.00, 0.43, 0.19), vec3(0.42, 0.21, 0.30), smoothstep(0.22, 0.56, v));
    twilight = mix(twilight, vec3(0.085, 0.115, 0.245), smoothstep(0.49, 0.9, v));
    twilight *= 0.22 + 1.25 * lum + 0.12 * (1.0 - cloud);
    twilight += vec3(0.54, 0.24, 0.065) * glow * (0.3 + lum);
    sky = mix(sky, twilight, uSunsetMix);
    vec3 duskLand = land * vec3(0.61, 0.32, 0.34) + vec3(0.046, 0.018, 0.045) * smoothstep(0.03, 0.32, v);
    land = mix(land, duskLand + vec3(0.14, 0.051, 0.022) * glow * smoothstep(0.10, 0.37, v), uSunsetMix);

    // 비와 안개가 짙어질수록 가까운 숲보다 먼 산의 대비를 먼저 낮춘다.
    float ridgeFog = smoothstep(0.08, 0.19, v) * (1.0 - smoothstep(0.21, 0.43, v));
    float mist = (0.07 * overcast + 0.33 * uRain + 0.17 * uSnow)
      * ridgeFog * (0.30 + 0.50 * veil + 0.20 * cloud);
    vec3 air = mix(vec3(0.30, 0.36, 0.42), vec3(0.59, 0.67, 0.76), uSnow);
    land = mix(land, air, mist + 0.044 * uRain);
    vec3 viewColor = mix(land, sky, skyMask);
    if (graphicsLevel == 2 && max(uRain, uSnow) > 0.01) {
      // 산허리를 가로지르는 빗발과 눈보라는 바람을 따라 흐른다. 수면에도 같은 결이 비친다.
      vec2 sheetUV = vec2(6.4 * u + v * 0.52, 0.57 * v) + vec2(-0.022, 0.008) * windTime;
      float sheet = texture2D(cloudMask, sheetUV + 0.025 * veil).r;
      float density = (0.14 * uRain + 0.09 * uSnow) * (0.24 + 0.76 * sheet);
      viewColor = mix(viewColor, air, density * (1.0 - smoothstep(0.18, 0.65, v)));
    }
    float fog = (0.33 + 0.41 * smoothstep(0.07, 0.21, v) + 0.13 * mix(veil, cloud, high)) * uFog;
    viewColor = mix(viewColor, vec3(0.48, 0.55, 0.60), fog);

    // 한밤에는 하늘과 설산의 밝기를 함께 낮추되, 산의 윤곽은 남긴다.
    vec3 night = vec3(0.041, 0.079, 0.16) * luminanceOf(viewColor)
      * (1.0 - 0.64 * high) + vec3(0.002, 0.005, 0.012);
    return mix(night, viewColor, light);
  }
`;

function randomSource(seed) {
  return () => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return (seed >>> 0) / 4294967296; };
}

// 주기적인 노이즈 타일 하나를 재사용한다. 프레임마다 캔버스를 다시 그리지 않는다.
function cloudTexture(mobile) {
  const width = mobile ? 128 : 256, height = width / 2;
  const image = document.createElement('canvas'); image.width = width; image.height = height;
  const ctx = image.getContext('2d'), pixels = ctx.createImageData(width, height);
  const random = randomSource(20260913);
  const grids = [8, 16, 32].map(size => ({ size, values: Array.from({ length: size * size }, random) }));
  const smooth = t => t * t * (3 - 2 * t);
  const noise = (u, v, { size, values }) => {
    const x = u * size, y = v * size, ix = Math.floor(x), iy = Math.floor(y);
    const fx = smooth(x - ix), fy = smooth(y - iy);
    const at = (dx, dy) => values[((iy + dy) % size) * size + ((ix + dx) % size)];
    return (at(0,0) * (1-fx) + at(1,0) * fx) * (1-fy) + (at(0,1) * (1-fx) + at(1,1) * fx) * fy;
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const value = grids.reduce((sum, grid, i) => sum + noise(x / width, y / height, grid) * [0.62,0.26,0.12][i], 0);
    const opacity = smooth(Math.min(1, Math.max(0, (value - 0.38) / 0.28)));
    const index = (y * width + x) * 4;
    pixels.data[index] = pixels.data[index + 1] = pixels.data[index + 2] = Math.round(opacity * 255);
    pixels.data[index + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  const map = new THREE.CanvasTexture(image);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return map;
}

function groundTexture() {
  const size = 512;
  const image = document.createElement('canvas'); image.width = image.height = size;
  const ctx = image.getContext('2d'), random = randomSource(714);
  // 잔디 뿌리층 바탕과 부드러운 토양·클로버 군락 얼룩
  ctx.fillStyle = '#cdd6b4'; ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 900; i++) {
    const x = random() * size, y = random() * size, r = 5 + random() * 18;
    const tone = random();
    ctx.fillStyle = tone > 0.52
      ? `rgba(146,164,86,${0.04 + random() * 0.06})`
      : tone > 0.2
        ? `rgba(88,108,54,${0.04 + random() * 0.06})`
        : `rgba(116,108,72,${0.03 + random() * 0.05})`;
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      if (x + ox < -r || x + ox > size + r || y + oy < -r || y + oy > size + r) continue;
      ctx.beginPath(); ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2); ctx.fill();
    }
  }
  // 촘촘한 잔디 잎결(타일 경계가 끊기지 않도록 래핑 드로잉)
  ctx.lineCap = 'round';
  for (let i = 0; i < 9500; i++) {
    const x = random() * size, y = random() * size;
    const len = 2.2 + random() * 5.2;
    const ang = -Math.PI * 0.5 + (random() - 0.5) * 1.15;
    const dx = Math.cos(ang) * len, dy = Math.sin(ang) * len;
    const bright = random() > 0.44;
    ctx.strokeStyle = bright
      ? `rgba(222,232,168,${0.08 + random() * 0.14})`
      : `rgba(68,88,40,${0.07 + random() * 0.13})`;
    ctx.lineWidth = 0.65 + random() * 0.9;
    for (const ox of [0, x + dx > size ? -size : (x + dx < 0 ? size : 0)]) {
      for (const oy of [0, y + dy > size ? -size : (y + dy < 0 ? size : 0)]) {
        ctx.beginPath(); ctx.moveTo(x + ox, y + oy); ctx.lineTo(x + ox + dx, y + oy + dy); ctx.stroke();
        if (oy === 0) break;
      }
      if (ox === 0) break;
    }
  }
  const map = new THREE.CanvasTexture(image); map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = 4;
  return map;
}

// 뾰족한 삼각형 대신 부드럽게 휘어지며 끝이 가늘어지는 7잎 풀 포기 지오메트리를 만든다.
// 법선을 위쪽 반구로 정렬해 뒷면이 검게 죽지 않고 하늘빛을 고르게 받게 한다.
export function createGrassTuftGeometry(THREE_NS = THREE) {
  const positions = [], normals = [], tips = [], indices = [];
  const random = randomSource(20260715);
  const bladeCount = 7;
  const levels = [0, 0.34, 0.68, 1.0];
  const widthTapering = [1.0, 0.78, 0.46];
  for (let b = 0; b < bladeCount; b++) {
    const az = (b / bladeCount) * Math.PI * 2 + (random() - 0.5) * 0.55;
    const dirX = Math.cos(az), dirZ = Math.sin(az);
    const sideX = -dirZ, sideZ = dirX;
    const rootR = 0.015 + random() * 0.075;
    const rx = dirX * rootR + sideX * (random() - 0.5) * 0.03;
    const rz = dirZ * rootR + sideZ * (random() - 0.5) * 0.03;
    const height = 0.24 + random() * 0.17;
    const lean = 0.08 + random() * 0.14;
    const halfW = 0.012 + random() * 0.007;
    const base = positions.length / 3;
    for (let lv = 0; lv < levels.length; lv++) {
      const t = levels[lv];
      const reach = lean * (0.42 * t + 0.58 * t * t);
      const y = height * (t - 0.15 * t * t * t);
      const cx = rx + dirX * reach;
      const cz = rz + dirZ * reach;
      const nx = dirX * (0.14 + 0.16 * t), ny = 0.95, nz = dirZ * (0.14 + 0.16 * t);
      const nLen = Math.hypot(nx, ny, nz);
      if (lv < 3) {
        const w = halfW * widthTapering[lv];
        // 잎 단면에 미세한 V자 굴곡을 주어 입체감을 살린다.
        const cup = w * 0.18;
        positions.push(
          cx - sideX * w - dirX * cup, y, cz - sideZ * w - dirZ * cup,
          cx + sideX * w - dirX * cup, y, cz + sideZ * w - dirZ * cup
        );
        normals.push(
          (nx - sideX * 0.12) / nLen, ny / nLen, (nz - sideZ * 0.12) / nLen,
          (nx + sideX * 0.12) / nLen, ny / nLen, (nz + sideZ * 0.12) / nLen
        );
        tips.push(t, t);
      } else {
        positions.push(cx, y, cz);
        normals.push(nx / nLen, ny / nLen, nz / nLen);
        tips.push(1);
      }
    }
    indices.push(
      base, base + 1, base + 2,
      base + 1, base + 3, base + 2,
      base + 2, base + 3, base + 4,
      base + 3, base + 5, base + 4,
      base + 4, base + 5, base + 6
    );
  }
  const geo = new THREE_NS.BufferGeometry();
  geo.setAttribute('position', new THREE_NS.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE_NS.Float32BufferAttribute(normals, 3));
  geo.setAttribute('bladeTip', new THREE_NS.Float32BufferAttribute(tips, 1));
  geo.setIndex(indices);
  return geo;
}

// 빗줄기와 수면 셰이더가 같은 지면 좌표와 시계를 사용한다.
// 각 칸의 낙하지점은 매회 달라지고, 직전의 물결이 사라진 뒤에 다음 방울이 도착한다.
const rainGrid = { cellsPerMeter: 2.5, columns: 60, rows: 110, firstColumn: 18 };
const rainEventGLSL = `
  const float rainScale = ${rainGrid.cellsPerMeter.toFixed(1)};
  const float splashDuration = 0.15;
  struct RainEvent {
    vec2 center;
    float age;
    float interval;
    float mass;
  };
  RainEvent rainEvent(vec2 cell, float time, bool airborne) {
    vec3 h = fract(cell.xyx * vec3(0.1031, 0.1030, 0.0973));
    h += dot(h, h.yzx + 33.33);
    vec3 seed = fract((h.xxy + h.yzz) * h.zyx);
    float interval = 1.78 + 0.96 * seed.x;
    float cycle = time / interval + seed.z;
    float age = fract(cycle) * interval;
    float index = floor(cycle) + (airborne && age >= splashDuration ? 1.0 : 0.0);
    vec2 jitter = fract(seed.yz + index * vec2(0.61803, 0.41421)) - 0.5;
    vec2 center = (cell + 0.5 + jitter * 0.43) / rainScale;
    return RainEvent(center, age, interval, fract(seed.x + seed.y + index * 0.75488));
  }

  float rainAmount(float mass, float intensity) {
    // 약한 비에는 작은 방울이 드물게 떨어진다.
    return smoothstep(0.0, 0.36, intensity) * (1.0 - smoothstep(intensity, intensity + 0.23, mass));
  }

  float rainExposure(vec2 ground) {
    // 로비 남쪽으로 비스듬히 흘러가는 빗줄기도 실내를 가로지르지 않게 한다.
    float eave = ground.y > -0.55 ? 9.78 : 7.7;
    return smoothstep(eave, eave + 0.48, ground.x);
  }
`;

const rainVertex = `
  ${rainEventGLSL}
  attribute vec2 gridCell;
  uniform float time, uWind, intensity;
  uniform vec2 poolBounds;
  varying vec2 coord;
  varying float alpha;
  varying float spray;
  void main() {
    // 관람객이 이동해도 보이는 지점은 고정하고 시야 밖의 행만 반대편으로 옮긴다.
    float first = floor(cameraPosition.z * rainScale) - ${rainGrid.rows / 2}.0;
    vec2 cell = vec2(gridCell.x, first + mod(gridCell.y - first, ${rainGrid.rows}.0));
    RainEvent hit = rainEvent(cell, time, true);
    bool splash = hit.age < splashDuration;

    float size = 0.52 + 0.48 * hit.mass;
    float gust = 0.78 + 0.20 * sin(1.65 * time + hit.center.x * 0.42 + hit.center.y * 0.16)
      + 0.12 * sin(0.81 * time - hit.center.y * 0.47);
    vec2 drift = vec2(-0.66, 1.44) * uWind * gust;
    float speed = 5.5 + 4.0 * size;
    float remaining = hit.interval - hit.age;
    vec2 ground = hit.center;
    float y = remaining * speed;
    vec3 center = vec3(ground.x, 0.04, ground.y);
    float dist = distance(cameraPosition, center);
    float edge = 1.0 - smoothstep(16.0, 21.0, abs(ground.y - cameraPosition.z));
    alpha = rainAmount(hit.mass, intensity) * edge * rainExposure(ground);
    coord = uv * 2.0 - 1.0;
    vec4 view;
    if (splash) {
      // 물에 닿은 직후 반동으로 튀어 오르는 작은 물방울. 포물선의 시작점은 파문의 중심이다.
      float t = hit.age;
      float flight = splashDuration * size;
      float height = max(0.0, t * 4.9 * (flight - t));
      center.y += height;
      center.xz += drift * (0.07 * t);
      view = viewMatrix * vec4(center, 1.0);
      view.xy += position.xy * vec2(0.029 + 0.35 * t, 0.047) * size;
      alpha *= (1.0 - smoothstep(0.3 * flight, flight, t)) * (1.0 - smoothstep(7.0, 17.0, dist));
      if (ground.x > 27.0 || ground.y < poolBounds.x || ground.y > poolBounds.y) alpha = 0.0;
      spray = 1.0;
    } else {
      // 노출 시간에 비례해 궤적을 늘이고, 아래 끝이 물에 닿으면 그 자리에서 끊는다.
      vec3 velocity = vec3(drift.x, -speed, drift.y);
      center -= velocity * remaining;
      dist = distance(cameraPosition, center);
      float width = max(0.012 * size + 0.005, 0.0034 * dist);
      float exposure = 0.012 + 0.017 * size;
      view = viewMatrix * vec4(center - velocity * (uv.y * exposure), 1.0);
      view.x += position.x * width;
      alpha *= (1.0 - smoothstep(10.6, 12.2, y)) * sqrt(0.016 / width)
        * (1.0 - 0.63 * smoothstep(6.0, 29.0, dist)) * size;
      spray = 0.0;
    }
    gl_Position = projectionMatrix * view;
  }
`;

const rainFragment = `
  uniform float uDaylight;
  varying vec2 coord;
  varying float alpha;
  varying float spray;
  void main() {
    vec2 p = coord;
    float streak = (1.0 - smoothstep(0.0, 0.98, abs(p.x))) * (1.0 - p.y * p.y) * (0.86 - 0.13 * p.y);
    float shape = mix(streak, 1.0 - smoothstep(0.0, 0.78, dot(p,p)), spray);
    vec3 light = mix(vec3(0.38, 0.49, 0.67), vec3(0.84, 0.92, 1.0), smoothstep(0.0, 0.6, uDaylight));
    gl_FragColor = vec4(light, shape * alpha * (0.62 + 0.16 * spray));
  }
`;

const snowGustRate = 0.83;
const snowVertex = `
  attribute vec4 seed;
  uniform float time, windTime, uWind, intensity;
  varying vec2 coord;
  varying float alpha, softness, tilt;
  void main() {
    // 큰 눈송이는 더 빠르게 내려오고, 작은 입자는 바람에 민감하게 반응한다.
    float mass = seed.w * seed.w;
    float phase = seed.z * 62.83;
    float speed = 0.38 + 0.58 * mass + 0.27 * fract(seed.x * 19.7);
    float cycle = seed.y - time * speed / 14.0;
    float fallHeight = fract(cycle) * 14.0;
    float y = fallHeight;
    float depth = fract(seed.x + floor(cycle) * 0.61803);
    // 처마 아래로 불어오는 근경의 눈송이도 유리 바깥에만 머문다.
    float x = 9.55 + 26.15 * mix(depth, depth * depth, 0.57);
    float z = 48.0 * seed.z + (0.34 - 0.17 * mass) * windTime;
    // 주변 눈송이가 같은 바람을 타면서도 각자 회전하고 나선형으로 떠내려가게 한다.
    float gust = ${snowGustRate} * windTime + 0.37 * x + 0.21 * y;
    float eddy = 0.49 * windTime + 0.61 * y + 0.26 * z;
    float flutter = (1.48 + 1.32 * seed.y) * time + phase + 0.5 * sin(eddy);
    float drift = (0.92 - 0.36 * mass) * sqrt(uWind);
    x += drift * (0.47 * cos(eddy) + 0.19 * sin(flutter));
    z += drift * (0.58 * sin(gust) + 0.32 * cos(eddy + gust) + 0.17 * cos(flutter));
    y += 0.14 * sin(eddy + 0.4 * gust) + 0.049 * cos(flutter * 1.3);
    float offset = mod(z - cameraPosition.z + 24.0, 48.0) - 24.0;
    vec3 center = vec3(x, y + 0.04, cameraPosition.z + offset);
    vec4 view = viewMatrix * vec4(center, 1.0);
    float dist = length(view.xyz);
    float near = 1.0 - smoothstep(3.2, 9.0, dist);
    float fade = smoothstep(0.0, 0.16, min(fallHeight, y)) * (1.0 - smoothstep(11.8, 13.6, y))
      * (1.0 - smoothstep(19.0, 24.0, abs(offset)));
    float flake = 0.017 + 0.055 * mass;
    float width = max(0.0048 * dist, flake + 0.053 * near);
    softness = clamp(near + 0.68 * smoothstep(12.0, 32.0, dist), 0.0, 1.0);
    float spin = flutter * 1.15 + seed.y * 31.0;
    tilt = abs(sin(spin));
    float angle = spin * 0.65 + 0.48 * sin(eddy);
    vec2 sprite = position.xy * vec2(1.0, 0.66 + 0.34 * tilt);
    view.xy += mat2(cos(angle), sin(angle), -sin(angle), cos(angle)) * sprite * width;
    coord = uv * 2.0 - 1.0;
    float count = 1.0 - smoothstep(intensity, intensity + 0.26, fract(seed.y * 61.3));
    float visibility = (1.0 - 0.48 * smoothstep(10.0, 35.0, dist)) * sqrt(flake / width);
    alpha = fade * count * visibility * (0.68 + 0.26 * tilt) * smoothstep(0.0, 0.53, intensity);
    gl_Position = projectionMatrix * view;
  }
`;

const snowFragment = `
  uniform float uDaylight;
  varying vec2 coord;
  varying float alpha, softness, tilt;
  void main() {
    // 뭉친 결정의 비대칭 윤곽은 초점이 맞는 거리에서만 보인다.
    vec2 p = coord;
    float r2 = dot(p, p);
    float lobes = min(dot(p - vec2(0.33, 0.17), p - vec2(0.33, 0.17)),
                      dot(p + vec2(0.27, 0.24), p + vec2(0.27, 0.24)));
    float body = 1.0 - smoothstep(0.03, 0.59, min(r2, 2.3 * lobes));
    float shape = mix(body, 1.0 - smoothstep(0.0, 1.0, r2), softness);
    vec3 light = mix(vec3(0.52, 0.64, 0.81), vec3(0.95, 0.975, 1.0), smoothstep(0.0, 0.6, uDaylight));
    gl_FragColor = vec4(light * (0.92 + 0.08 * tilt), shape * alpha);
  }
`;

// 강수 강도 전환 때 비와 눈의 수명은 각각 유지한다. 맑은 날에는 둘 다 그리지 않는다.
function addPrecipitation(group, shared, isSnow, mobile, poolBounds) {
  const geometry = new THREE.PlaneGeometry(1, 1);
  const random = randomSource(isSnow ? 20261231 : 20260715);
  const { columns, rows, firstColumn } = rainGrid;
  const count = isSnow ? (mobile ? 2850 : 5450) : columns * rows;
  if (isSnow) {
    const seeds = Float32Array.from({ length: count * 4 }, random);
    geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
  } else {
    // 보통 화질에서도 전체 수면 위에 고르게 비가 오도록 칸의 순서만 섞는다.
    const cells = Array.from({ length: count }, (_, i) => i);
    for (let i = count - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [cells[i], cells[j]] = [cells[j], cells[i]];
    }
    const grid = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2);
    cells.forEach((cell, i) => grid.setXY(i, firstColumn + cell % columns, Math.floor(cell / columns)));
    geometry.setAttribute('gridCell', grid);
  }
  const material = new THREE.ShaderMaterial({
    uniforms: {
      time: shared.atmosphereTime, windTime: shared.windTime, uWind: shared.uWind,
      uDaylight: shared.uDaylight, intensity: isSnow ? shared.uSnow : shared.uRain,
      poolBounds: { value: poolBounds },
    },
    transparent: true, depthWrite: false, toneMapped: false,
    vertexShader: isSnow ? snowVertex : rainVertex,
    fragmentShader: isSnow ? snowFragment : rainFragment,
  });
  const layer = new THREE.InstancedMesh(geometry, material, count);
  layer.name = isSnow ? 'daisen-snow' : 'daisen-rain';
  layer.frustumCulled = false;
  layer.renderOrder = -1;
  group.add(layer);
  return layer;
}

export function createDaisenLandscape({ scene, camera, zEnd, mobile, graphicsLevel, sandMaterial }) {
  const group = new THREE.Group(); group.name = 'daisen-landscape'; scene.add(group);
  const placeholder = new THREE.DataTexture(new Uint8Array([185, 200, 208, 255]), 1, 1);
  placeholder.colorSpace = THREE.SRGBColorSpace; placeholder.needsUpdate = true;
  const shared = {
    graphicsLevel, backdrop: { value: placeholder }, imageReady: { value: 0 },
    span: { value: DAISEN_VIEW.horizontalAngle },
    verticalScale: { value: DAISEN_VIEW.horizontalAngle * DAISEN_VIEW.cropHeight / DAISEN_VIEW.imageAspect },
    horizonColor: { value: new THREE.Color(0xc2cdd3) },
    cloudMask: { value: cloudTexture(mobile) }, atmosphereTime: { value: 0 }, windTime: { value: 0 },
    uFog: { value: 0 }, fieldLight: { value: new THREE.Color() },
    uSnowLine: { value: 0 }, uAutumnMix: { value: 0 }, uSpringMix: { value: 0 }, uFrostMix: { value: 0 },
    uDaylight: { value: 1 }, uSunsetMix: { value: 0 }, uCloudiness: { value: 0.28 },
    uRain: { value: 0 }, uSnow: { value: 0 }, uWind: { value: 1 },
  };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(190, mobile ? 32 : 64, mobile ? 16 : 32),
    new THREE.ShaderMaterial({ uniforms: shared,
      side: THREE.BackSide, depthWrite: false, toneMapped: false,
      vertexShader: `varying vec3 direction;
        void main() {
          direction = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
          gl_Position.z = gl_Position.w; // 가장 먼 깊이에 두어 아무것도 그려지지 않은 화면에만 칠한다.
        }`,
      fragmentShader: `varying vec3 direction; ${landscapeGLSL}
        void main() {
          gl_FragColor = vec4(landscape(direction),1.0);
          #include <colorspace_fragment>
        }`,
    }));
  sky.name = 'daisen-distant-sky'; sky.renderOrder = 20; sky.frustumCulled = false;
  sky.userData.dynamic = true;   // 매 프레임 카메라를 따라 움직인다 (main.js의 고정 구조물 병합에서 제외).
  // 카메라를 따라가는 먼 배경은 창가에 다가가도 커지거나 평면의 끝이 드러나지 않는다.
  // 불투명한 물체를 모두 그린 뒤 그려서 벽·지면에 가려진 픽셀은 하늘 셰이더를 계산하지 않는다.
  scene.add(sky);

  const poolZMin = zEnd - 10, poolZMax = 20, poolLength = poolZMax - poolZMin;
  const poolCenterZ = (poolZMin + poolZMax) / 2;
  const stepZ = -0.2; // 로비(W=16, 동벽 8.4)와 전시실(W=12, 동벽 6.4) 외곽 경계
  const waterUniforms = { ...shared, time: shared.atmosphereTime };
  const waterMaterial = new THREE.ShaderMaterial({
    uniforms: waterUniforms, toneMapped: false,
    vertexShader: `varying vec3 worldPoint;
      void main() { vec4 world = modelMatrix * vec4(position,1.0); worldPoint = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world; }`,
    fragmentShader: `varying vec3 worldPoint; uniform float time; uniform float uWind; ${landscapeGLSL}
      ${rainEventGLSL}
      vec2 rainRippleGrad(vec2 point, float t, float scale) {
        vec2 cell = floor(point * scale);
        RainEvent hit = rainEvent(cell, t, false);
        vec2 d = point * scale - hit.center * rainScale;
        float dist = length(d);
        // 물방울 무게에 따른 파두와 잔물결. 수면이 잔잔해지기 전에 칸의 경계를 넘지 않는다.
        float age = min(hit.age / (0.74 + 0.28 * hit.mass), 1.0);
        float front = dist - 0.28 * age * (1.32 - 0.32 * age);
        float envelope = smoothstep(0.0, 0.05, age) * (1.0 - smoothstep(0.28, 1.0, age));
        float width = 0.013 + 0.38 * fwidth(dist) + 0.009 * age;
        vec3 phase = (front + vec3(0.0, 0.066, 0.127)) / width;
        vec3 waves = phase * exp(-0.5 * phase * phase);
        float ring = dot(waves, vec3(1.0, 0.59, 0.32)) * (0.032 / width);
        float amount = rainAmount(hit.mass, uRain) * (0.58 + 0.55 * hit.mass);
        return d / max(dist, 0.001) * ring * envelope * amount;
      }
      void main() {
        float wind = 0.0;
        vec2 rainGrad = vec2(0.0);
        vec3 normal = vec3(0.0,1.0,0.0);
        if (graphicsLevel > 0) {
          float camDist = distance(worldPoint, cameraPosition);
          vec2 uv = worldPoint.xz * vec2(0.19, 0.065);
          wind = texture2D(cloudMask, uv + vec2(windTime * 0.023, 0.0)).r - 0.5;
          float crossWave = 0.0;
          if (graphicsLevel == 2) crossWave = texture2D(cloudMask,uv * 2.13 + vec2(-0.039, 0.019) * windTime).r - 0.5;
          float ripple = (1.0 - 0.78 * smoothstep(6.0, 26.0, camDist)) * (0.35 + 0.65 * uWind);
          if (uRain > 0.01) {
            float fade = rainExposure(worldPoint.xz) * (1.0 - smoothstep(0.020, 0.12, length(fwidth(worldPoint.xz))));
            rainGrad = rainRippleGrad(worldPoint.xz, time, rainScale) * fade;
            if (graphicsLevel == 2) {
              rainGrad += rainRippleGrad(worldPoint.xz + vec2(0.37, 0.61), time * 1.18, 3.65) * fade * 0.82;
              // 미세한 빗방울은 개별 고리 대신 수면 결을 흐트러뜨린다.
              float spray = texture2D(cloudMask, worldPoint.xz * 1.13 + vec2(-0.27, 0.42) * time).r;
              rainGrad += vec2(spray - 0.5, crossWave) * uRain * 0.27;
            }
          }
          vec2 slope = vec2(0.011 * wind + 0.006 * crossWave, 0.004 * wind - 0.008 * crossWave);
          slope = slope * ripple + rainGrad * 0.047;
          normal = normalize(vec3(slope.x, 1.0, slope.y));
        }
        vec3 incident = normalize(worldPoint - cameraPosition);
        vec3 reflected = reflect(incident, normal);
        vec3 reflection = landscape(reflected);
        float fresnel = 0.12 + 0.80 * pow(1.0 - clamp(dot(-incident,normal),0.0,1.0), 2.8);
        // 로비 앞과 Day 2 창밖 수면이 끊기지 않도록 건물 외곽선에 맞춰 테두리 음영을 계산한다.
        float westEdge = worldPoint.z > ${stepZ.toFixed(2)} ? 8.92 : 6.86;
        float cornerGap = worldPoint.x < 8.92 ? max(0.0, ${stepZ.toFixed(2)} - worldPoint.z) : 10.0;
        float edge = min(min(worldPoint.x - westEdge, 27.05 - worldPoint.x), cornerGap);
        float shade = 0.52 + 0.48 * smoothstep(0.0, 0.85, edge);
        // 어두운 현무암 수반 바닥이 다이센 산의 반영(逆さ大山)을 선명하게 띄운다.
        vec3 baseWater = mix(vec3(0.014,0.032,0.043),vec3(0.033,0.063,0.073),0.5+wind);
        baseWater = mix(baseWater, vec3(0.068, 0.032, 0.048), uSunsetMix);
        baseWater *= mix(0.16, 1.0, smoothstep(0.0, 0.45, uDaylight));
        float glintStrength = (1.0 - 0.82 * uCloudiness) * (1.0 - 0.9 * max(uRain, uSnow)) * smoothstep(0.12, 0.6, uDaylight);
        float sunGlint = graphicsLevel > 0
          ? pow(max(dot(reflected, normalize(vec3(0.54, 0.68, 0.34))), 0.0), 56.0) * 0.24 * glintStrength
          : 0.0;
        vec3 glintColor = mix(vec3(1.0, 0.96, 0.88), vec3(1.0, 0.68, 0.45), uSunsetMix);
        float ringLight = dot(rainGrad, vec2(0.77, 0.44)) + 0.39 * length(rainGrad);
        vec3 color = mix(baseWater, reflection, fresnel) * (1.0 + ringLight) * shade + glintColor * sunGlint * shade;
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const water = new THREE.Mesh(new THREE.PlaneGeometry(18.5, poolLength), waterMaterial);
  water.name = 'daisen-reflecting-pool'; water.rotation.x = -Math.PI / 2;
  water.position.set(18.0, 0.04, poolCenterZ); group.add(water);
  // 전시실(Day 1·2) 동쪽 창 바로 앞까지 수면을 끊김 없이 잇는다 (x=6.40~8.75, 겹침 없음).
  const galleryPoolLen = stepZ - poolZMin;
  const galleryWater = new THREE.Mesh(new THREE.PlaneGeometry(2.35, galleryPoolLen), waterMaterial);
  galleryWater.name = 'daisen-gallery-pool'; galleryWater.rotation.x = -Math.PI / 2;
  galleryWater.position.set(7.575, 0.04, (poolZMin + stepZ) / 2); group.add(galleryWater);

  // 어두운 석재 연못 테두리(현무암 톤)를 건물 외곽선에 맞춰 둘러 창밖 시야를 방해하지 않게 한다.
  const curbMaterial = new THREE.MeshStandardMaterial({ color: 0x676a64, roughness: 0.82, metalness: 0.04 });
  const snowTint = new THREE.Color(0xc0ccda);
  const { cloudMask, uSnow, uFrostMix, fieldLight, uRain } = shared;
  finishSurface(curbMaterial, 'daisen-curb', `
    // 돌 윗면에 소복이 남은 눈. 물과 맞닿은 옆면과 처마 안쪽에는 적게 쌓인다.
    float cover = smoothstep(0.12, 0.87, uFrostMix) * (0.54 + 0.46 * uSnow);
    if (cover > 0.001) {
      float drift = texture2D(cloudMask, p.xz * 0.48).r;
      float rim = smoothstep(0.087 - 0.028 * drift, 0.124, p.y);
      float exposed = smoothstep(8.65, 10.22, p.x);
      vec3 snow = vec3(0.67, 0.76, 0.88) * fieldLight * (0.87 + 0.13 * drift);
      outgoingLight = mix(outgoingLight, snow, rim * cover * exposed);
    }
  `, { cloudMask, uSnow, uFrostMix, fieldLight }, `
    uniform sampler2D cloudMask;
    uniform float uSnow, uFrostMix;
    uniform vec3 fieldLight;
  `);
  if (sandMaterial) finishSurface(sandMaterial, 'daisen-sand', `
    float weather = max(uRain, uFrostMix);
    if (weather > 0.001) {
      float coarse = texture2D(cloudMask, p.xz * 0.058).r;
      float grain = texture2D(cloudMask, p.xz * 0.63).r;
      outgoingLight *= 1.0 + (0.72 * coarse + 0.28 * grain - 0.5) * weather * (0.25 + 0.52 * uRain);
    }
  `, { cloudMask, uFrostMix, uRain }, `
    uniform sampler2D cloudMask;
    uniform float uFrostMix, uRain;
  `);
  // 동쪽 외곽 테두리
  const eastCurb = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.17, poolLength + 0.9), curbMaterial);
  eastCurb.position.set(27.45, 0.04, poolCenterZ); group.add(eastCurb);
  // 로비 구간 서쪽 테두리 (z >= -0.2)
  const lobbyCurbLen = (poolZMax + 0.45) - stepZ;
  const lobbyCurb = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.17, lobbyCurbLen), curbMaterial);
  lobbyCurb.position.set(8.66, 0.04, stepZ + lobbyCurbLen / 2); group.add(lobbyCurb);
  // 로비·전시실 경계 꺾임 테두리
  const stepCurb = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.17, 0.44), curbMaterial);
  stepCurb.position.set(7.65, 0.04, stepZ + 0.2); group.add(stepCurb);
  // 전시실 구간 서쪽 테두리 (Day 2 외벽에 바짝 붙여 수면을 가르지 않는다)
  const galleryCurbLen = stepZ - (poolZMin - 0.45);
  const galleryCurb = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.17, galleryCurbLen), curbMaterial);
  galleryCurb.position.set(6.62, 0.04, stepZ - galleryCurbLen / 2); group.add(galleryCurb);
  // 남·북 끝 테두리
  const northCurb = new THREE.Mesh(new THREE.BoxGeometry(21.2, 0.17, 0.45), curbMaterial);
  northCurb.position.set(17.05, 0.04, poolZMin - 0.22); group.add(northCurb);
  const southCurb = new THREE.Mesh(new THREE.BoxGeometry(19.0, 0.17, 0.45), curbMaterial);
  southCurb.position.set(18.15, 0.04, poolZMax + 0.22); group.add(southCurb);

  const landMinZ = zEnd - 400, landMaxZ = 400;
  const ground = new THREE.PlaneGeometry(1, landMaxZ - landMinZ, mobile ? 56 : 96, mobile ? 80 : 136);
  ground.rotateX(-Math.PI / 2); ground.translate(0.5, 0, (landMinZ + landMaxZ) / 2);
  const pos = ground.attributes.position, colors = [];
  const uv = ground.attributes.uv;
  // 원경 파노라마 하단의 여름 논·들판과 색온도가 자연스럽게 이어지는 따뜻한 엽록소 톤
  const nearColor = new THREE.Color(0x4c6220), midColor = new THREE.Color(0x5c7624);
  const farColor = new THREE.Color(0x637d27), color = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    // 같은 꼭짓점 수로 가까운 둔덕의 굴곡을 더 자세히 표현한다.
    const x = 27 + 473 * pos.getX(i) ** 2, z = pos.getZ(i);
    pos.setXYZ(i, x, terrainHeight(x, z), z);
    uv.setXY(i, x / 7.5, z / 7.5);
    const d = x - 27;
    const midMix = 1 - Math.exp(-d / 30);
    const haze = 0.90 * (1 - Math.exp(-d / 95));
    color.copy(nearColor).lerp(midColor, midMix).lerp(farColor, haze);
    // 비주기적 저주파 변조로 2층에서 내려다볼 때 줄무늬가 드러나지 않게 한다.
    const patch = 0.95
      + 0.05 * Math.sin(z * 0.073 + x * 0.091) * Math.cos(z * 0.041 - x * 0.053)
      + 0.035 * Math.sin(z * 0.19 - x * 0.11);
    color.multiplyScalar(patch);
    colors.push(color.r, color.g, color.b);
  }
  ground.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3)); ground.computeVertexNormals();
  const landMaterial = new THREE.MeshStandardMaterial({
    map: groundTexture(), vertexColors: true, roughness: 0.94, metalness: 0, envMapIntensity: 0.34, fog: false,
  });
  landMaterial.customProgramCacheKey = () => 'daisen-meadow-bank-v3';
  landMaterial.onBeforeCompile = shader => {
    shader.uniforms.cloudMask = shared.cloudMask;
    shader.uniforms.windTime = shared.windTime;
    shader.uniforms.graphicsLevel = shared.graphicsLevel;
    shader.uniforms.horizonColor = shared.horizonColor;
    shader.uniforms.uAutumnMix = shared.uAutumnMix;
    shader.uniforms.uSpringMix = shared.uSpringMix;
    shader.uniforms.uFrostMix = shared.uFrostMix;
    shader.uniforms.uDaylight = shared.uDaylight;
    shader.uniforms.uFog = shared.uFog;
    shader.uniforms.fieldLight = shared.fieldLight;
    shader.uniforms.uSunsetMix = shared.uSunsetMix;
    shader.vertexShader = 'varying vec3 vMeadowWorld;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      vMeadowWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`
    );
    shader.fragmentShader = `
      varying vec3 vMeadowWorld;
      uniform sampler2D cloudMask;
      uniform float windTime;
      uniform int graphicsLevel;
      uniform vec3 horizonColor;
      uniform float uAutumnMix;
      uniform float uSpringMix;
      uniform float uFrostMix;
      uniform vec3 fieldLight;
      uniform float uFog;
      uniform float uDaylight;
      uniform float uSunsetMix;
    ` + shader.fragmentShader
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        {
          float lG = dot(diffuseColor.rgb, vec3(0.25, 0.62, 0.13));
          // 봄 연두빛 · 가을 황금 들판 · 겨울 서리·설원 색조 변환
          vec3 springField = diffuseColor.rgb * vec3(1.10, 1.18, 0.85);
          vec3 autumnField = vec3(0.50, 0.29, 0.055) * (0.19 + 2.35 * lG);
          float snowDrift = texture2D(cloudMask, vMeadowWorld.xz * vec2(0.013, 0.009)).r;
          vec3 winterField = mix(vec3(0.29, 0.24, 0.17) * (0.45 + lG),
            vec3(0.68, 0.77, 0.87) * (0.60 + 0.22 * snowDrift + 1.85 * lG), smoothstep(0.18, 0.87, uFrostMix));
          diffuseColor.rgb = mix(diffuseColor.rgb, springField, uSpringMix * 0.75);
          diffuseColor.rgb = mix(diffuseColor.rgb, autumnField, uAutumnMix * 0.88);
          diffuseColor.rgb = mix(diffuseColor.rgb, winterField, uFrostMix * 0.90);
        }
      `)
      .replace('#include <opaque_fragment>', `
      {
        float distX = max(0.0, vMeadowWorld.x - 27.0);
        // 수반 석재 턱 바로 뒤의 부드러운 접지 음영
        float curbAO = 0.78 + 0.22 * smoothstep(0.0, 1.6, distX);
        // 가까운 풀밭을 스쳐 지나가는 바람결 명암과 비스듬한 각도의 풀잎 벨벳 윤기
        float gust = 0.5;
        if (graphicsLevel > 0) {
          vec2 windUV = vMeadowWorld.xz * vec2(0.022, 0.015)
            + vec2(-0.018, 0.007) * windTime;
          gust = texture2D(cloudMask, windUV).r;
        }
        float nearFade = 1.0 - smoothstep(45.0, 150.0, distX);
        vec3 viewDir = normalize(cameraPosition - vMeadowWorld);
        float velvet = pow(1.0 - clamp(abs(viewDir.y), 0.0, 1.0), 2.4) * nearFade;
        // 중·원경(기시모토 들판): 자연스러운 논 구획 농담과 논둑 결을 더해 원경 파노라마와 잇는다.
        float paddyZone = smoothstep(52.0, 115.0, distX) * (1.0 - smoothstep(320.0, 465.0, distX));
        vec2 cell = vMeadowWorld.xz / vec2(38.0, 54.0);
        vec2 cellId = floor(cell);
        vec2 cellF = abs(fract(cell) - 0.5);
        float plotTint = fract(sin(dot(cellId, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
        float levee = smoothstep(0.465, 0.495, max(cellF.x, cellF.y)) * paddyZone;
        outgoingLight *= curbAO * (0.93 + 0.15 * gust * nearFade + 0.08 * plotTint * paddyZone - 0.16 * levee);
        vec3 sheenTint = mix(vec3(0.048, 0.062, 0.014), vec3(0.072, 0.052, 0.018), uAutumnMix);
        sheenTint = mix(sheenTint, vec3(0.055, 0.062, 0.072), uFrostMix);
        outgoingLight += sheenTint * velvet * (0.55 + 0.75 * gust) * smoothstep(0.05, 0.5, uDaylight);
        // 지평선 끝자락을 원경 대기와 부드럽게 섞어 메쉬 경계선을 지운다.
        float farMist = smoothstep(230.0, 473.0, distX) * 0.14;
        vec3 mistColor = mix(horizonColor * 0.46, vec3(0.55, 0.34, 0.24), uSunsetMix * 0.65)
          * mix(0.22, 1.0, smoothstep(0.0, 0.45, uDaylight));
        float fog = (0.15 + 0.70 * smoothstep(0.0, 85.0, distX)) * uFog;
        outgoingLight = mix(outgoingLight, mistColor, farMist);
        outgoingLight = mix(outgoingLight, vec3(0.34, 0.41, 0.47), fog) * fieldLight;
        outgoingLight += vec3(0.008, 0.014, 0.025) * (1.0 - smoothstep(0.0, 0.5, uDaylight));
      }
      #include <opaque_fragment>`);
  };
  const land = new THREE.Mesh(ground, landMaterial);
  land.name = 'daisen-low-bank'; group.add(land);

  // 곡선형 풀 군락을 단일 InstancedMesh 한 번의 드로우콜로 렌더링한다.
  const grassGeo = createGrassTuftGeometry(THREE);
  const count = mobile ? 1400 : 3200;
  const grassMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.84, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.36,
  });
  grassMaterial.onBeforeCompile = shader => {
    shader.uniforms.atmosphereTime = shared.atmosphereTime;
    shader.uniforms.windTime = shared.windTime;
    shader.uniforms.fieldLight = shared.fieldLight;
    shader.uniforms.uFog = shared.uFog;
    shader.uniforms.uWind = shared.uWind;
    shader.uniforms.uAutumnMix = shared.uAutumnMix;
    shader.uniforms.uSpringMix = shared.uSpringMix;
    shader.uniforms.uFrostMix = shared.uFrostMix;
    shader.uniforms.uDaylight = shared.uDaylight;
    shader.vertexShader = `
      uniform float atmosphereTime;
      uniform float windTime;
      uniform float uWind;
      attribute float bladeTip;
      varying float vBladeTip;
      varying float vBladeGust;
    ` + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vec3 clumpPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
      float tip = bladeTip;
      vBladeTip = tip;
      float phase = clumpPos.x * 0.41 + clumpPos.z * 0.23;
      float gust = 0.5
        + 0.32 * sin(clumpPos.x * 0.13 - windTime * 0.92 + clumpPos.z * 0.08)
        + 0.18 * cos(clumpPos.z * 0.17 + windTime * 0.64 - clumpPos.x * 0.06);
      vBladeGust = gust;
      float bend = tip * tip;
      float sway = (0.042 + 0.078 * gust) * uWind * bend;
      transformed.x += (sin(atmosphereTime * 1.35 + windTime * 0.35 + phase) * 0.65 + 0.55 * gust) * sway;
      transformed.z += cos(atmosphereTime * 1.05 + windTime * 0.25 + phase * 0.85) * 0.45 * sway;
      transformed.y -= sway * 0.22 * bend;
    `);
    shader.fragmentShader = `
      varying float vBladeTip;
      varying float vBladeGust;
      uniform vec3 fieldLight;
      uniform float uFog;
      uniform float uAutumnMix;
      uniform float uSpringMix;
      uniform float uFrostMix;
      uniform float uDaylight;
    ` + shader.fragmentShader
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        {
          float bLuma = dot(diffuseColor.rgb, vec3(0.25, 0.62, 0.13));
          vec3 springLeaf = diffuseColor.rgb * vec3(1.12, 1.20, 0.84);
          vec3 autumnReed = mix(vec3(0.24, 0.12, 0.03), vec3(0.52, 0.34, 0.11), vBladeTip) * (0.32 + bLuma);
          vec3 winterReed = mix(vec3(0.42, 0.38, 0.27) * (0.65 + bLuma), vec3(0.90, 0.93, 0.97),
            smoothstep(0.25, 0.95, vBladeTip * 0.7 + uFrostMix * 0.55));
          diffuseColor.rgb = mix(diffuseColor.rgb, springLeaf, uSpringMix * 0.75);
          diffuseColor.rgb = mix(diffuseColor.rgb, autumnReed, uAutumnMix * 0.90);
          diffuseColor.rgb = mix(diffuseColor.rgb, winterReed, uFrostMix * 0.92);
        }
      `)
      // 양면 풀잎의 뒷면 법선이 땅 쪽으로 뒤집혀 검게 타는 현상을 막는다 (잎 투과광 유지).
      .replace('#include <normal_fragment_begin>', `
        #include <normal_fragment_begin>
        normal = normalize(vNormal);
        nonPerturbedNormal = normal;
      `)
      .replace('#include <opaque_fragment>', `
        {
          // 뿌리 쪽은 지면과 자연스럽게 맞물리도록 차분히 가라앉히고, 잎 끝은 햇살과 바람결 윤기를 얹는다.
          float rootAO = 0.56 + 0.54 * smoothstep(0.0, 0.72, vBladeTip);
          outgoingLight *= rootAO;
          vec3 tipGlow = mix(vec3(0.055, 0.068, 0.016), vec3(0.075, 0.056, 0.020), uAutumnMix);
          tipGlow = mix(tipGlow, vec3(0.060, 0.068, 0.080), uFrostMix);
          outgoingLight += tipGlow * (vBladeTip * vBladeTip) * (0.45 + 0.85 * vBladeGust) * smoothstep(0.05, 0.5, uDaylight);
          outgoingLight = mix(outgoingLight, vec3(0.34, 0.41, 0.47), 0.15 * uFog) * fieldLight;
          outgoingLight += vec3(0.008, 0.014, 0.025) * (1.0 - smoothstep(0.0, 0.5, uDaylight));
        }
        #include <opaque_fragment>
      `);
  };
  grassMaterial.customProgramCacheKey = () => 'daisen-grass-wind-v3';
  // GPU에서 움직이는 잎 끝까지 포함해 가장자리에서 갑자기 사라지지 않게 한다.
  grassGeo.computeBoundingBox(); grassGeo.boundingBox.expandByScalar(0.16);
  grassGeo.computeBoundingSphere(); grassGeo.boundingSphere.radius += 0.16;
  const grass = new THREE.InstancedMesh(grassGeo, grassMaterial, count);
  grass.name = 'daisen-wind-grass';
  const random = randomSource(713), transform = new THREE.Object3D();
  const lushBase = new THREE.Color(0x4f6820), sunTip = new THREE.Color(0x7c9630), reedTint = new THREE.Color(0x889240);
  for (let i = 0; i < count; i++) {
    // 수반 바로 너머 가까운 둔덕(x=27.7~62m)에 밀도 높게 군락을 이루고 멀어질수록 낮아지며 지면에 녹아든다.
    const uDist = random();
    const jitterZ = (random() - 0.5) * 2.4, jitterX = (random() - 0.5) * 1.8;
    const baseZ = poolZMin - 6 + random() * (poolLength + 12);
    const baseX = 27.75 + (uDist ** 1.85) * 34;
    const clumpPatch = 0.5 + 0.5 * Math.sin(baseZ * 0.17 + baseX * 0.23) * Math.cos(baseZ * 0.09 - baseX * 0.14);
    const x = Math.max(27.65, baseX + jitterX * (0.4 + clumpPatch));
    const z = baseZ + jitterZ * (0.4 + clumpPatch);
    const distFade = 1 - Math.max(0, (x - 48) / 16);
    const nearEdgeBoost = x < 30.5 ? 1.18 : 1.0;
    const hScale = (0.58 + random() * 0.68) * Math.max(0.28, distFade) * nearEdgeBoost * (0.82 + 0.34 * clumpPatch);
    const wScale = (0.95 + random() * 0.55) * (0.88 + 0.24 * clumpPatch);
    transform.position.set(x, terrainHeight(x, z) - 0.012, z);
    transform.rotation.set((random() - 0.5) * 0.10, random() * Math.PI * 2, (random() - 0.5) * 0.10);
    transform.scale.set(wScale, hScale, wScale);
    transform.updateMatrix();
    color.copy(lushBase).lerp(sunTip, 0.25 + 0.65 * clumpPatch * random());
    if (random() > 0.84) color.lerp(reedTint, 0.35 + 0.35 * random());
    grass.setColorAt(i, color);
    grass.setMatrixAt(i, transform.matrix);
  }
  group.add(grass);
  // 첫 프레임이 낮음이더라도 나중에 보이는 전체 풀밭을 기준으로 시야를 판정한다.
  grass.computeBoundingSphere();

  // 불투명한 지면과 수반은 실내 뒤에, 투명한 빗줄기와 눈송이는 유리(0)보다 먼저 그린다.
  for (const mesh of group.children) mesh.renderOrder = 10;
  const precipitation = new THREE.Group();
  precipitation.name = 'daisen-precipitation';
  precipitation.visible = false;
  group.add(precipitation);
  const poolBounds = new THREE.Vector2(poolZMin, poolZMax);
  const rain = addPrecipitation(precipitation, shared, false, mobile, poolBounds);
  const snow = addPrecipitation(precipitation, shared, true, mobile, poolBounds);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  new THREE.TextureLoader().load('assets/backdrop.jpg?v=wide1', photo => {
    photo.colorSpace = THREE.SRGBColorSpace;
    photo.anisotropy = mobile ? 4 : 8;
    shared.backdrop.value = photo;
    // 실제로 불러온 사진의 비율을 사용한다.
    shared.verticalScale.value = DAISEN_VIEW.horizontalAngle * DAISEN_VIEW.cropHeight / (photo.image.width / photo.image.height);
    shared.imageReady.value = 1; placeholder.dispose();
  }, undefined, err => console.warn('다이센 사진 로드 실패 — 기본 하늘을 표시합니다.', err));
  return {
    group, sky, water, precipitation,
    // 창 앞 눈송이의 좌우 변위(sin)가 가장 빨리 변할 때 바람 소리도 살짝 커진다.
    windowGust(eyeHeight) {
      return Math.cos(snowGustRate * shared.windTime.value + 0.37 * 10 + 0.21 * eyeHeight);
    },
    setWeather(env) {
      if (!env) return;
      shared.uSnowLine.value = env.snowLine ?? 0;
      shared.uAutumnMix.value = env.autumnMix ?? 0;
      shared.uSpringMix.value = env.springMix ?? 0;
      shared.uFrostMix.value = env.frostMix ?? 0;
      shared.uDaylight.value = env.daylight ?? 1;
      shared.uSunsetMix.value = env.sunsetMix ?? 0;
      shared.uCloudiness.value = env.cloudiness ?? 0.28;
      shared.uRain.value = env.rainIntensity ?? 0;
      shared.uSnow.value = env.snowIntensity ?? 0;
      shared.uWind.value = env.windFactor ?? 1;
      shared.uFog.value = env.fogIntensity ?? 0;
      // 풀·모래·석재는 실내 환경맵의 영향을 받으므로 야외의 빛을 별도로 맞춘다.
      const warm = shared.uSunsetMix.value, rainfall = shared.uRain.value;
      const light = shared.uDaylight.value;
      shared.fieldLight.value.setRGB(
        0.025 + 0.94 * light * (1 - 0.55 * rainfall),
        0.037 + 0.96 * light * (1 - 0.48 * rainfall - 0.48 * warm),
        0.080 + 0.92 * light * (1 - 0.09 * rainfall - 0.35 * warm)
      );
      // 비가 내리면 수반 석재 테두리가 젖어 더 짙고 매끄러워진다.
      const wet = Math.max(env.rainIntensity ?? 0, (env.snowIntensity ?? 0) * 0.4);
      curbMaterial.roughness = 0.82 - 0.34 * wet;
      curbMaterial.color.setHex(0x676a64).multiplyScalar(1 - 0.5 * wet).multiply(shared.fieldLight.value);
      if (sandMaterial) {
        sandMaterial.color.setHex(0xd9cfb8).multiplyScalar(0.45 - 0.31 * wet)
          .lerp(snowTint, shared.uFrostMix.value).multiply(shared.fieldLight.value);
      }
    },
    update(dt, active = true) {
      sky.position.copy(camera.position);
      const level = graphicsLevel.value;
      grass.visible = level > 0;
      grass.count = level === 2 ? count : count / 2;
      const motion = level > 0 && !reducedMotion.matches;
      rain.visible = motion && shared.uRain.value > 0.01;
      snow.visible = motion && shared.uSnow.value > 0.01;
      precipitation.visible = rain.visible || snow.visible;
      if (rain.visible) {
        const budget = mobile ? 0.59 : 1;
        rain.count = Math.floor(rain.instanceMatrix.count * budget * (level === 2 ? 1 : 0.56));
      }
      if (snow.visible) snow.count = Math.floor(snow.instanceMatrix.count * (level === 2 ? 1 : 0.56));
      if (motion && active && !document.hidden) {
        shared.atmosphereTime.value += dt;
        // 경과 시간에 새 풍속을 곱하면 모드를 바꾸는 순간 구름과 파문이 순간 이동한다.
        shared.windTime.value += dt * shared.uWind.value;
      }
    },
  };
}
