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
  vec3 landscape(vec3 ray) {
    ray = normalize(ray);
    float elevation = ray.y / max(length(ray.xz), 0.001);
    float u = atan(ray.z, ray.x) / span + ${DAISEN_VIEW.centerU};
    float v = (elevation - ${DAISEN_VIEW.horizon}) / verticalScale;
    vec3 sky = mix(horizonColor, skyColor, smoothstep(0.0, 0.82, elevation));
    // 180° 이상 와이드 파노라마를 기본으로 읽고, 뒤쪽 수면 반사 등 경계 밖 각도는 줄무늬 없이 대기로 페이드한다.
    float outOfBounds = max(0.0, max(-u, u - 1.0));
    float extendedU = u < 0.0 ? min(-u, 0.22) : (u > 1.0 ? max(1.0 - (u - 1.0), 0.78) : u);
    float sideBlend = 1.0 - smoothstep(0.0, 0.24, outOfBounds);
    float heightBlend = (1.0 - smoothstep(0.86, 1.0, v)) * smoothstep(-0.04, 0.015, v);
    vec2 uv = vec2(clamp(extendedU, 0.001, 0.999), ${DAISEN_VIEW.cropBottom.toFixed(3)} + clamp(v, 0.0, 1.0) * ${DAISEN_VIEW.cropHeight.toFixed(3)});
    vec3 photo = texture2D(backdrop, uv).rgb;
    // 산체 능선의 선명한 대비는 그대로 두고 최하단 지평선 가장자리에만 옅은 대기감을 더한다.
    photo = mix(photo, horizonColor, 0.06 * (1.0 - smoothstep(0.01, 0.13, v)));
    vec3 background = mix(sky, photo, heightBlend * sideBlend * imageReady);
    if (graphicsLevel == 0) return background;
    // 로비 창에 들어오는 낮은 하늘까지 표시하되 정상 주변은 비워 둔다.
    // 전경 구름은 사진 속 구름보다 작은 덩어리로 흘러 움직임을 알아볼 수 있게 한다.
    vec2 cloudUV = vec2(atan(ray.z, ray.x) / 6.2831853 * 1.6 + 0.2, elevation * 1.4 + 0.2);
    cloudUV.x -= atmosphereTime * 0.0028;
    float clouds = texture2D(cloudMask, cloudUV).r;
    if (graphicsLevel == 2) {
      clouds = clouds * 0.7 + texture2D(cloudMask, cloudUV * 1.7 + vec2(0.31,0.17)).r * 0.3;
    }
    float offset = (u - ${DAISEN_VIEW.centerU}) / 0.17;
    float ridge = 0.18 + 0.23 * exp(-offset*offset);
    float skyMask = smoothstep(0.30, 0.58, dot(photo, vec3(0.21, 0.72, 0.07)));
    float cloudAlpha = clouds * 0.32 * smoothstep(ridge, ridge + 0.13, v) * skyMask;
    vec3 cloudColor = mix(horizonColor * 0.96, skyColor * 1.14, smoothstep(0.0, 0.65, clouds));
    return mix(background, cloudColor, cloudAlpha);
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
      void main() {
        // 수면과 하늘이 같은 작은 노이즈 타일을 공유한다. 먼 잔물결은 줄여 깜박임을 막는다.
        float wind = 0.0;
        vec3 normal = vec3(0.0,1.0,0.0);
        if (graphicsLevel > 0) {
          vec2 uv = worldPoint.xz * vec2(0.24,0.067);
          wind = texture2D(cloudMask, uv+vec2(time*0.028,0.0)).r - 0.5;
          float crossWave = 0.0;
          if (graphicsLevel == 2) crossWave = texture2D(cloudMask,uv*1.87+vec2(-time*0.034,time*0.015)).r - 0.5;
          float ripple = 1.0 - 0.72*smoothstep(12.0,36.0,distance(worldPoint,cameraPosition));
          normal = normalize(vec3(
            (0.004*sin(worldPoint.x*4.1 + time*0.6) + 0.024*wind + 0.012*crossWave)*ripple,
            1.0, 0.012*crossWave*ripple));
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
        vec3 waterColor = mix(vec3(0.018,0.044,0.052),vec3(0.048,0.092,0.095),0.5+wind);
        float sunGlint = graphicsLevel > 0
          ? pow(max(dot(reflected, normalize(vec3(0.54, 0.68, 0.34))), 0.0), 56.0) * 0.24
          : 0.0;
        vec3 color = mix(waterColor, reflection, fresnel) * shade + vec3(1.0, 0.96, 0.88) * sunGlint * shade;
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
  landMaterial.customProgramCacheKey = () => 'daisen-meadow-bank-v2';
  landMaterial.onBeforeCompile = shader => {
    shader.uniforms.cloudMask = shared.cloudMask;
    shader.uniforms.atmosphereTime = shared.atmosphereTime;
    shader.uniforms.graphicsLevel = shared.graphicsLevel;
    shader.uniforms.horizonColor = shared.horizonColor;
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
    ` + shader.fragmentShader.replace('#include <opaque_fragment>', `
      {
        float distX = max(0.0, vMeadowWorld.x - 27.0);
        // 수반 석재 턱 바로 뒤의 부드러운 접지 음영
        float curbAO = 0.78 + 0.22 * smoothstep(0.0, 1.6, distX);
        // 가까운 풀밭을 스쳐 지나가는 바람결 명암과 비스듬한 각도의 풀잎 벨벳 윤기
        float gust = 0.5;
        if (graphicsLevel > 0) {
          vec2 windUV = vMeadowWorld.xz * vec2(0.022, 0.015)
            + vec2(-atmosphereTime * 0.018, atmosphereTime * 0.007);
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
        outgoingLight += vec3(0.048, 0.062, 0.014) * velvet * (0.55 + 0.75 * gust);
        // 지평선 끝자락을 원경 대기와 부드럽게 섞어 메쉬 경계선을 지운다.
        float farMist = smoothstep(230.0, 473.0, distX) * 0.14;
        outgoingLight = mix(outgoingLight, horizonColor * 0.46, farMist);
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
    shader.vertexShader = `
      uniform float atmosphereTime;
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
        + 0.32 * sin(clumpPos.x * 0.13 - atmosphereTime * 0.92 + clumpPos.z * 0.08)
        + 0.18 * cos(clumpPos.z * 0.17 + atmosphereTime * 0.64 - clumpPos.x * 0.06);
      vBladeGust = gust;
      float bend = tip * tip;
      float sway = (0.045 + 0.075 * gust) * bend;
      transformed.x += (sin(atmosphereTime * 1.65 + phase) * 0.65 + 0.55 * gust) * sway;
      transformed.z += cos(atmosphereTime * 1.25 + phase * 0.85) * 0.45 * sway;
      transformed.y -= sway * 0.22 * bend;
    `);
    shader.fragmentShader = `
      varying float vBladeTip;
      varying float vBladeGust;
    ` + shader.fragmentShader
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
          outgoingLight += vec3(0.055, 0.068, 0.016) * (vBladeTip * vBladeTip) * (0.45 + 0.85 * vBladeGust);
        }
        #include <opaque_fragment>
      `);
  };
  grassMaterial.customProgramCacheKey = () => 'daisen-grass-wind-v2';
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
  // 바깥 풍경도 실내 뒤에 그려 벽에 가려진 픽셀은 깊이 검사로 건너뛴다.
  for (const mesh of group.children) mesh.renderOrder = 10;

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
    group, sky, water,
    update(dt, active = true) {
      sky.position.copy(camera.position);
      grass.visible = graphicsLevel.value > 0;
      grass.count = graphicsLevel.value === 2 ? count : count / 2;
      if (graphicsLevel.value > 0 && active && !document.hidden && !reducedMotion.matches) elapsed += dt;
      waterUniforms.time.value = elapsed;
    },
  };
}
