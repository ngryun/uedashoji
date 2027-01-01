import * as THREE from './lib/three.module.js';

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
  uniform vec3 horizonColor;
  uniform vec3 skyColor;
  uniform sampler2D cloudMask;
  uniform float atmosphereTime;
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
  uniform float uWind;

  vec3 landscape(vec3 ray) {
    ray = normalize(ray);
    float elevation = ray.y / max(length(ray.xz), 0.001);
    float u = atan(ray.z, ray.x) / span + ${DAISEN_VIEW.centerU};
    float v = (elevation - ${DAISEN_VIEW.horizon}) / verticalScale;

    // 시간대·날씨에 따른 동적 하늘 팔레트 (맑은 낮 · 흐림 · 주황-보랏빛 노을 · 달빛 야경)
    float nightMix = 1.0 - smoothstep(0.04, 0.44, uDaylight);
    float overcast = smoothstep(0.35, 0.95, max(uCloudiness, max(uRain, uSnow)));
    vec3 dayHoriz = mix(vec3(0.74, 0.81, 0.86), vec3(0.72, 0.75, 0.78), overcast);
    vec3 dayZenith = mix(vec3(0.74, 0.83, 0.92), vec3(0.68, 0.72, 0.76), overcast);
    vec3 sunsetHoriz = vec3(0.95, 0.56, 0.36);
    vec3 sunsetMid = vec3(0.56, 0.44, 0.60);
    vec3 sunsetZenith = vec3(0.27, 0.30, 0.48);
    vec3 dynHoriz = mix(dayHoriz, sunsetHoriz, uSunsetMix * 0.88);
    vec3 dynZenith = mix(dayZenith, sunsetZenith, uSunsetMix * 0.85);
    dynHoriz = mix(dynHoriz, vec3(0.075, 0.10, 0.16), nightMix);
    dynZenith = mix(dynZenith, vec3(0.028, 0.042, 0.085), nightMix);

    float skyGrad = smoothstep(0.0, 0.82, max(0.0, elevation));
    vec3 sky = mix(dynHoriz, dynZenith, skyGrad);
    if (uSunsetMix > 0.01) {
      float band = exp(-pow((max(0.0, elevation) - 0.17) / 0.19, 2.0));
      sky = mix(sky, sunsetMid, band * uSunsetMix * 0.46 * (1.0 - nightMix));
    }

    // 180° 이상 와이드 파노라마를 기본으로 읽고, 뒤쪽 수면 반사 등 경계 밖 각도는 줄무늬 없이 대기로 페이드한다.
    float outOfBounds = max(0.0, max(-u, u - 1.0));
    float extendedU = u < 0.0 ? min(-u, 0.22) : (u > 1.0 ? max(1.0 - (u - 1.0), 0.78) : u);
    float sideBlend = 1.0 - smoothstep(0.0, 0.24, outOfBounds);
    float heightBlend = (1.0 - smoothstep(0.86, 1.0, v)) * smoothstep(-0.04, 0.015, v);
    vec2 uv = vec2(clamp(extendedU, 0.001, 0.999), ${DAISEN_VIEW.cropBottom.toFixed(3)} + clamp(v, 0.0, 1.0) * ${DAISEN_VIEW.cropHeight.toFixed(3)});
    vec3 photo = texture2D(backdrop, uv).rgb;
    float luma = dot(photo, vec3(0.2126, 0.7152, 0.0722));

    // 산체·들판 영역만 정밀 분리해 구름에는 설산·단풍 색상이 번지지 않게 한다.
    float duPeak = (extendedU - 0.525) / 0.135;
    float duShoulder = (extendedU - 0.445) / 0.055;
    float ridgeEnv = 0.195 + 0.205 * exp(-duPeak * duPeak) + 0.055 * exp(-duShoulder * duShoulder);
    float inRidge = 1.0 - smoothstep(ridgeEnv - 0.012, ridgeEnv + 0.022, v);
    float coolGreen = max(photo.g, photo.b) - photo.r;
    float notCloud = photo.r > 0.52 ? smoothstep(0.032, 0.080, coolGreen) : 1.0;
    float terrainMask = inRidge * notCloud;
    float paddyMask = terrainMask * (1.0 - smoothstep(0.072, 0.105, v));
    float slopeMask = terrainMask * smoothstep(0.085, 0.125, v);

    // 봄: 연두빛 신록
    if (uSpringMix > 0.01) {
      vec3 sprout = photo * vec3(1.06, 1.12, 0.92) + vec3(0.02, 0.035, 0.0);
      photo = mix(photo, sprout, uSpringMix * (0.65 * paddyMask + 0.35 * slopeMask));
    }
    // 가을: 기시모토 황금 들판과 다이센 너도밤나무 단풍(ブナ紅葉)
    if (uAutumnMix > 0.01) {
      vec3 goldenPaddy = vec3(0.58, 0.48, 0.18) * (0.55 + 1.05 * luma);
      photo = mix(photo, goldenPaddy, uAutumnMix * paddyMask * 0.85);
      float foliageBand = slopeMask * (1.0 - smoothstep(0.23, 0.35, v));
      float treeVar = clamp((photo.g - photo.r) * 5.5, 0.0, 1.0);
      vec3 russet = mix(vec3(0.46, 0.26, 0.16), vec3(0.60, 0.42, 0.18), treeVar) * (0.68 + 0.95 * luma);
      photo = mix(photo, russet, uAutumnMix * foliageBand * 0.68);
    }
    // 겨울·초봄: 호키후지 능선과 화산 골짜기를 따라 내려오는 관설(雪化粧)
    if (uSnowLine > 0.01) {
      float snowFloor = mix(0.365, 0.108, uSnowLine);
      float gully = (luma - 0.33) * 0.085 + (photo.b - photo.g) * 0.10;
      float snowCover = slopeMask * smoothstep(0.01, 0.10, uSnowLine)
        * smoothstep(snowFloor - 0.032, snowFloor + 0.050, v + gully);
      vec3 snowShade = mix(vec3(0.74, 0.80, 0.88), vec3(0.95, 0.97, 1.0), smoothstep(0.28, 0.52, luma));
      photo = mix(photo, snowShade, snowCover * 0.88);
    }
    if (uFrostMix > 0.05) {
      vec3 frostField = mix(vec3(0.54, 0.51, 0.42), vec3(0.84, 0.87, 0.91), smoothstep(0.35, 0.92, uFrostMix));
      photo = mix(photo, frostField * (0.68 + 0.65 * luma), paddyMask * smoothstep(0.08, 0.88, uFrostMix) * 0.82);
    }

    // 사진 속 하늘·구름도 노을·흐림·야간 색온도에 자연스럽게 동조시킨다.
    float photoSkyMask = 1.0 - terrainMask;
    if (uSunsetMix > 0.01) {
      vec3 warmCloud = photo * mix(vec3(1.14, 0.82, 0.68), vec3(0.86, 0.72, 0.88), clamp(v * 1.2, 0.0, 1.0));
      vec3 duskMtn = photo * vec3(0.82, 0.70, 0.88) + vec3(0.09, 0.045, 0.08);
      vec3 sunsetPhoto = mix(duskMtn, warmCloud, photoSkyMask);
      photo = mix(photo, sunsetPhoto, uSunsetMix * 0.82);
    }
    if (overcast > 0.05) {
      vec3 grayCloud = vec3(luma * 0.92 + 0.03) * vec3(0.96, 0.98, 1.0);
      photo = mix(photo, grayCloud, photoSkyMask * overcast * 0.52);
    }
    // 비·안개 시 산자락 운무
    float mist = max(uRain * 0.58, max(uSnow * 0.44, smoothstep(0.62, 1.0, uCloudiness) * 0.28));
    photo = mix(photo, dynHoriz, (0.05 + 0.38 * mist) * (1.0 - smoothstep(0.01, 0.16 + 0.18 * mist, v)));
    // 야간에도 은은한 달빛으로 다이센 실루엣과 설산 능선이 보이게 유지한다.
    if (nightMix > 0.01) {
      vec3 moonlit = vec3(luma) * vec3(0.17, 0.23, 0.35) + photo * vec3(0.07, 0.10, 0.16);
      photo = mix(photo, moonlit, nightMix * (0.92 - 0.16 * uSnowLine * slopeMask));
    }

    vec3 background = mix(sky, photo, heightBlend * sideBlend * imageReady);
    if (graphicsLevel == 0) return background;

    // 로비 창에 들어오는 낮은 하늘까지 표시하되 정상 주변은 비워 둔다.
    vec2 cloudUV = vec2(atan(ray.z, ray.x) / 6.2831853 * 1.6 + 0.2, elevation * 1.4 + 0.2);
    cloudUV.x -= atmosphereTime * 0.0028 * uWind;
    float clouds = texture2D(cloudMask, cloudUV).r;
    if (graphicsLevel == 2) {
      clouds = clouds * 0.7 + texture2D(cloudMask, cloudUV * 1.7 + vec2(0.31,0.17)).r * 0.3;
    }
    float offset = (u - ${DAISEN_VIEW.centerU}) / 0.17;
    float ridge = 0.18 + 0.23 * exp(-offset*offset);
    float skyMask = smoothstep(0.24, 0.54, luma) * photoSkyMask;
    float cloudDensity = 0.16 + 0.34 * uCloudiness + 0.16 * max(uRain, uSnow);
    float cloudAlpha = clouds * cloudDensity * smoothstep(ridge, ridge + 0.13, v) * skyMask;
    vec3 cloudColor = mix(dynHoriz * 0.96, dynZenith * 1.18, smoothstep(0.0, 0.65, clouds));
    if (uSunsetMix > 0.01) {
      cloudColor = mix(cloudColor, vec3(0.98, 0.62, 0.44), uSunsetMix * (1.0 - smoothstep(0.15, 0.65, v)) * 0.65 * (1.0 - nightMix));
    }
    return mix(background, cloudColor, clamp(cloudAlpha, 0.0, 0.78));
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

export function createDaisenLandscape({ scene, camera, zEnd, mobile, graphicsLevel }) {
  const group = new THREE.Group(); group.name = 'daisen-landscape'; scene.add(group);
  const placeholder = new THREE.DataTexture(new Uint8Array([185, 200, 208, 255]), 1, 1);
  placeholder.colorSpace = THREE.SRGBColorSpace; placeholder.needsUpdate = true;
  const shared = {
    graphicsLevel, backdrop: { value: placeholder }, imageReady: { value: 0 },
    span: { value: DAISEN_VIEW.horizontalAngle },
    verticalScale: { value: DAISEN_VIEW.horizontalAngle * DAISEN_VIEW.cropHeight / DAISEN_VIEW.imageAspect },
    horizonColor: { value: new THREE.Color(0xc2cdd3) }, skyColor: { value: new THREE.Color(0xcfdbe5) },
    cloudMask: { value: cloudTexture(mobile) }, atmosphereTime: { value: 0 },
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
    fragmentShader: `varying vec3 worldPoint; uniform float time; ${landscapeGLSL}
      vec2 rainRippleGrad(vec2 p, float t, float scale) {
        vec2 cell = floor(p * scale);
        vec2 local = fract(p * scale) - 0.5;
        float h = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
        vec2 center = (vec2(fract(h * 13.7), fract(h * 29.3)) - 0.5) * 0.44;
        vec2 d = local - center;
        float dist = length(d) + 1e-4;
        float life = fract(t * 1.15 + h);
        float radius = life * 0.45;
        float env = exp(-abs(dist - radius) * 28.0) * (1.0 - life) * smoothstep(0.0, 0.08, life);
        float wave = cos((dist - radius) * 62.0) * env;
        return (d / dist) * wave;
      }
      void main() {
        // 수면과 하늘이 같은 작은 노이즈 타일을 공유한다. 먼 잔물결은 줄여 깜박임을 막는다.
        float wind = 0.0;
        vec3 normal = vec3(0.0,1.0,0.0);
        if (graphicsLevel > 0) {
          float camDist = distance(worldPoint, cameraPosition);
          vec2 uv = worldPoint.xz * vec2(0.24,0.067);
          wind = texture2D(cloudMask, uv+vec2(time*0.028*uWind,0.0)).r - 0.5;
          float crossWave = 0.0;
          if (graphicsLevel == 2) crossWave = texture2D(cloudMask,uv*1.87+vec2(-time*0.034*uWind,time*0.015*uWind)).r - 0.5;
          float ripple = (1.0 - 0.72*smoothstep(12.0,36.0,camDist)) * (0.65 + 0.55 * uWind);
          vec2 rainGrad = vec2(0.0);
          if (uRain > 0.03) {
            float rainFade = uRain * (1.0 - smoothstep(8.0, 28.0, camDist));
            rainGrad = rainRippleGrad(worldPoint.xz, time, 1.55) * rainFade * 0.055;
            if (graphicsLevel == 2) {
              rainGrad += rainRippleGrad(worldPoint.xz + vec2(0.37, 0.61), time * 1.13 + 0.4, 2.25) * rainFade * 0.042;
            }
          }
          normal = normalize(vec3(
            (0.004*sin(worldPoint.x*4.1 + time*0.6*uWind) + 0.024*wind + 0.012*crossWave)*ripple + rainGrad.x,
            1.0, 0.012*crossWave*ripple + rainGrad.y));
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
        vec3 baseWater = mix(vec3(0.018,0.044,0.052),vec3(0.048,0.092,0.095),0.5+wind);
        baseWater *= mix(0.35, 1.0, smoothstep(0.0, 0.45, uDaylight));
        float glintStrength = (1.0 - 0.82 * uCloudiness) * (1.0 - 0.9 * max(uRain, uSnow)) * smoothstep(0.12, 0.6, uDaylight);
        float sunGlint = graphicsLevel > 0
          ? pow(max(dot(reflected, normalize(vec3(0.54, 0.68, 0.34))), 0.0), 56.0) * 0.24 * glintStrength
          : 0.0;
        vec3 glintColor = mix(vec3(1.0, 0.96, 0.88), vec3(1.0, 0.68, 0.45), uSunsetMix);
        vec3 color = mix(baseWater, reflection, fresnel) * shade + glintColor * sunGlint * shade;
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
    shader.uniforms.atmosphereTime = shared.atmosphereTime;
    shader.uniforms.graphicsLevel = shared.graphicsLevel;
    shader.uniforms.horizonColor = shared.horizonColor;
    shader.uniforms.uAutumnMix = shared.uAutumnMix;
    shader.uniforms.uSpringMix = shared.uSpringMix;
    shader.uniforms.uFrostMix = shared.uFrostMix;
    shader.uniforms.uWind = shared.uWind;
    shader.uniforms.uDaylight = shared.uDaylight;
    shader.uniforms.uSunsetMix = shared.uSunsetMix;
    shader.vertexShader = 'varying vec3 vMeadowWorld;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      vMeadowWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`
    );
    shader.fragmentShader = `
      varying vec3 vMeadowWorld;
      uniform sampler2D cloudMask;
      uniform float atmosphereTime;
      uniform int graphicsLevel;
      uniform vec3 horizonColor;
      uniform float uAutumnMix;
      uniform float uSpringMix;
      uniform float uFrostMix;
      uniform float uWind;
      uniform float uDaylight;
      uniform float uSunsetMix;
    ` + shader.fragmentShader
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        {
          float lG = dot(diffuseColor.rgb, vec3(0.25, 0.62, 0.13));
          // 봄 연두빛 · 가을 황금 들판 · 겨울 서리·설원 색조 변환
          vec3 springField = diffuseColor.rgb * vec3(1.10, 1.18, 0.85);
          vec3 autumnField = vec3(0.62, 0.46, 0.15) * (0.55 + 1.15 * lG);
          float snowDrift = smoothstep(0.32, 0.72,
            0.5 + 0.3 * sin(vMeadowWorld.x * 0.14 + vMeadowWorld.z * 0.09) + 0.25 * uFrostMix);
          vec3 winterField = mix(vec3(0.42, 0.38, 0.26) * (0.6 + lG), vec3(0.86, 0.89, 0.94), smoothstep(0.35, 0.92, uFrostMix) * snowDrift);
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
            + vec2(-atmosphereTime * 0.018 * uWind, atmosphereTime * 0.007 * uWind);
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
        outgoingLight = mix(outgoingLight, mistColor, farMist);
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
    shader.uniforms.uWind = shared.uWind;
    shader.uniforms.uAutumnMix = shared.uAutumnMix;
    shader.uniforms.uSpringMix = shared.uSpringMix;
    shader.uniforms.uFrostMix = shared.uFrostMix;
    shader.uniforms.uDaylight = shared.uDaylight;
    shader.vertexShader = `
      uniform float atmosphereTime;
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
        + 0.32 * sin(clumpPos.x * 0.13 - atmosphereTime * 0.92 * uWind + clumpPos.z * 0.08)
        + 0.18 * cos(clumpPos.z * 0.17 + atmosphereTime * 0.64 * uWind - clumpPos.x * 0.06);
      vBladeGust = gust;
      float bend = tip * tip;
      float sway = (0.042 + 0.078 * gust) * uWind * bend;
      transformed.x += (sin(atmosphereTime * (1.35 + 0.35 * uWind) + phase) * 0.65 + 0.55 * gust) * sway;
      transformed.z += cos(atmosphereTime * (1.05 + 0.25 * uWind) + phase * 0.85) * 0.45 * sway;
      transformed.y -= sway * 0.22 * bend;
    `);
    shader.fragmentShader = `
      varying float vBladeTip;
      varying float vBladeGust;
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
          vec3 autumnReed = mix(vec3(0.54, 0.39, 0.14), vec3(0.78, 0.64, 0.28), vBladeTip) * (0.58 + 1.05 * bLuma);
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

  // 비·눈 파티클: 창밖 수반 위 공간에서만 GPU로 순환 낙하하며, 맑은 날·저사양에서는 아예 그리지 않는다.
  const dropCount = mobile ? 220 : 460;
  const dropGeo = new THREE.PlaneGeometry(1, 1);
  const seeds = new Float32Array(dropCount * 3);
  const dropRand = randomSource(20261231);
  for (let i = 0; i < dropCount; i++) {
    seeds[i * 3] = dropRand();
    seeds[i * 3 + 1] = dropRand();
    seeds[i * 3 + 2] = dropRand();
  }
  dropGeo.setAttribute('dropSeed', new THREE.InstancedBufferAttribute(seeds, 3));
  const precipUniforms = {
    time: shared.atmosphereTime,
    uRain: shared.uRain,
    uSnow: shared.uSnow,
    uWind: shared.uWind,
    uDaylight: shared.uDaylight,
    anchorZ: { value: 7 },
    anchorY: { value: 2.5 },
  };
  const precipMaterial = new THREE.ShaderMaterial({
    uniforms: precipUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    vertexShader: `
      attribute vec3 dropSeed;
      uniform float time;
      uniform float uRain;
      uniform float uSnow;
      uniform float uWind;
      uniform float anchorZ;
      uniform float anchorY;
      varying vec2 vUvDrop;
      varying float vSnowMode;
      varying float vAlpha;
      void main() {
        vUvDrop = uv;
        float isSnow = step(uRain, uSnow);
        vSnowMode = isSnow;
        float intensity = max(uRain, uSnow);
        float speed = mix(8.8, 1.05, isSnow) * (0.82 + 0.36 * dropSeed.z);
        float boxH = 9.5;
        float fall = fract(dropSeed.y - time * speed / boxH);
        float wx = 9.0 + dropSeed.x * 16.5;
        float wz = anchorZ + (fract(dropSeed.z * 7.13 + dropSeed.x * 3.7) - 0.5) * 26.0;
        float wy = anchorY - 4.0 + fall * boxH;
        if (isSnow > 0.5) {
          wx += sin(time * 1.3 + dropSeed.x * 12.0) * 0.35 * uWind;
          wz += cos(time * 1.1 + dropSeed.z * 15.0) * 0.45 * uWind;
        } else {
          wz += (1.0 - fall) * 0.42 * uWind;
        }
        float w = mix(0.014, 0.038 + 0.022 * dropSeed.z, isSnow);
        float h = mix(0.38 + 0.18 * dropSeed.z, w, isSnow);
        // 카메라를 향해 Y축 빌보드 정렬
        vec3 toCam = cameraPosition - vec3(wx, wy, wz);
        vec3 right = normalize(vec3(-toCam.z, 0.0, toCam.x));
        vec3 up = normalize(vec3(0.0, 1.0, isSnow > 0.5 ? 0.0 : -0.06 * uWind));
        vec3 worldPos = vec3(wx, wy, wz) + right * ((position.x) * w) + up * ((position.y) * h);
        float edgeFade = smoothstep(0.0, 0.12, fall) * (1.0 - smoothstep(0.88, 1.0, fall));
        vAlpha = intensity * edgeFade;
        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uDaylight;
      varying vec2 vUvDrop;
      varying float vSnowMode;
      varying float vAlpha;
      void main() {
        if (vSnowMode > 0.5) {
          float r = length(vUvDrop - 0.5) * 2.0;
          float flake = 1.0 - smoothstep(0.15, 1.0, r);
          if (flake <= 0.01) discard;
          vec3 col = mix(vec3(0.68, 0.76, 0.88), vec3(0.96, 0.98, 1.0), smoothstep(0.0, 0.45, uDaylight));
          gl_FragColor = vec4(col, flake * vAlpha * 0.82);
        } else {
          float streak = (1.0 - smoothstep(0.0, 0.5, abs(vUvDrop.x - 0.5)))
            * sin(vUvDrop.y * 3.1415926);
          if (streak <= 0.01) discard;
          vec3 col = mix(vec3(0.45, 0.54, 0.66), vec3(0.76, 0.83, 0.90), smoothstep(0.0, 0.45, uDaylight));
          gl_FragColor = vec4(col, streak * vAlpha * 0.42);
        }
      }
    `,
  });
  const precipitation = new THREE.InstancedMesh(dropGeo, precipMaterial, dropCount);
  precipitation.name = 'daisen-precipitation';
  precipitation.frustumCulled = false;
  precipitation.visible = false;
  const idMat = new THREE.Matrix4();
  for (let i = 0; i < dropCount; i++) precipitation.setMatrixAt(i, idMat);
  group.add(precipitation);

  // 바깥 풍경도 실내 뒤에 그려 벽에 가려진 픽셀은 깊이 검사로 건너뛴다.
  for (const mesh of group.children) mesh.renderOrder = 10;
  precipitation.renderOrder = 11;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let elapsed = 0;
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
      // 비가 내리면 수반 석재 테두리가 젖어 더 짙고 매끄러워진다.
      const wet = Math.max(env.rainIntensity ?? 0, (env.snowIntensity ?? 0) * 0.4);
      curbMaterial.roughness = 0.82 - 0.34 * wet;
      curbMaterial.color.setRGB(0.404 * (1 - 0.32 * wet), 0.416 * (1 - 0.32 * wet), 0.392 * (1 - 0.30 * wet));
    },
    update(dt, active = true) {
      sky.position.copy(camera.position);
      precipUniforms.anchorZ.value = camera.position.z;
      precipUniforms.anchorY.value = camera.position.y;
      grass.visible = graphicsLevel.value > 0;
      grass.count = graphicsLevel.value === 2 ? count : count / 2;
      const precipActive = graphicsLevel.value > 0
        && Math.max(shared.uRain.value, shared.uSnow.value) > 0.04;
      precipitation.visible = precipActive;
      if (precipActive) {
        precipitation.count = graphicsLevel.value === 2 ? dropCount : Math.floor(dropCount * 0.55);
      }
      if (graphicsLevel.value > 0 && active && !document.hidden && !reducedMotion.matches) elapsed += dt;
      waterUniforms.time.value = elapsed;
    },
  };
}
