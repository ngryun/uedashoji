import * as THREE from './lib/three.module.js';

// 원본의 윗부분 56%만 배경으로 읽는다. 산의 비율을 유지하고 하단 표지판은 제외한다.
export const DAISEN_VIEW = Object.freeze({ cropBottom: 0.44, cropHeight: 0.56,
  horizontalAngle: Math.PI * 0.60, imageAspect: 2048 / 1536, centerU: 0.56, horizon: -0.015 });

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
    vec3 sky = mix(horizonColor, skyColor, smoothstep(0.0, 0.85, elevation));
    // 중앙 사진은 그대로 유지하고 양끝의 낮은 능선·하늘만 바깥으로 이어 준다.
    float extendedU = u < 0.0 ? min(-u, 0.16) : (u > 1.0 ? max(1.0 - (u - 1.0), 0.84) : u);
    float heightBlend = 1.0 - smoothstep(0.91, 1.0, v);
    vec2 uv = vec2(clamp(extendedU, 0.001, 0.999), ${DAISEN_VIEW.cropBottom} + clamp(v, 0.0, 1.0) * ${DAISEN_VIEW.cropHeight});
    vec3 photo = texture2D(backdrop, uv).rgb;
    // 사진 자체의 구름과 명암을 살리고 지평선 근처에만 옅은 대기감을 더한다.
    photo = mix(photo, horizonColor, 0.022 + 0.10 * (1.0 - smoothstep(0.0, 0.24, v)));
    vec3 background = mix(sky, photo, heightBlend * imageReady);
    if (graphicsLevel == 0) return background;
    // 로비 창에 들어오는 낮은 하늘까지 표시하되 정상 주변은 비워 둔다.
    // 전경 구름은 사진 속 구름보다 작은 덩어리로 흘러 움직임을 알아볼 수 있게 한다.
    vec2 cloudUV = vec2(atan(ray.z, ray.x) / 6.2831853 * 1.6 + 0.2, elevation * 1.4 + 0.2);
    cloudUV.x -= atmosphereTime * 0.0028;
    float clouds = texture2D(cloudMask, cloudUV).r;
    if (graphicsLevel == 2) {
      clouds = clouds * 0.7 + texture2D(cloudMask, cloudUV * 1.7 + vec2(0.31,0.17)).r * 0.3;
    }
    float offset = (u - 0.56) / 0.23;
    float ridge = 0.23 + 0.25 * exp(-offset*offset);
    float skyMask = smoothstep(0.21,0.48,dot(photo,vec3(0.21,0.72,0.07)));
    float cloudAlpha = clouds * 0.42 * smoothstep(ridge, ridge + 0.12, v) * skyMask;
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
  const image = document.createElement('canvas'); image.width = image.height = 256;
  const ctx = image.getContext('2d'), random = randomSource(714);
  ctx.fillStyle = '#eeeeea'; ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 8000; i++) {
    ctx.fillStyle = `rgba(90,88,58,${0.04 + random() * 0.18})`;
    ctx.fillRect(random() * 256, random() * 256, 0.5 + random(), 1 + random() * 3);
  }
  const map = new THREE.CanvasTexture(image); map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = 4;
  return map;
}

export function createDaisenLandscape({ scene, camera, zEnd, mobile, graphicsLevel }) {
  const group = new THREE.Group(); group.name = 'daisen-landscape'; scene.add(group);
  const placeholder = new THREE.DataTexture(new Uint8Array([185, 200, 208, 255]), 1, 1);
  placeholder.colorSpace = THREE.SRGBColorSpace; placeholder.needsUpdate = true;
  const shared = {
    graphicsLevel, backdrop: { value: placeholder }, imageReady: { value: 0 },
    span: { value: DAISEN_VIEW.horizontalAngle },
    verticalScale: { value: DAISEN_VIEW.horizontalAngle * DAISEN_VIEW.cropHeight / DAISEN_VIEW.imageAspect },
    horizonColor: { value: new THREE.Color(0xb6c3c9) }, skyColor: { value: new THREE.Color(0xe1e6e6) },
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
  const waterUniforms = { ...shared, time: shared.atmosphereTime };
  const water = new THREE.Mesh(new THREE.PlaneGeometry(18, poolLength), new THREE.ShaderMaterial({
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
        float fresnel = 0.09 + 0.81 * pow(1.0 - clamp(dot(-incident,normal),0.0,1.0), 3.0);
        float edge = min(abs(worldPoint.x-8.75),27.45-worldPoint.x)-0.45;
        float shade = 0.48+0.52*smoothstep(0.0,0.75,edge);
        vec3 waterColor = mix(vec3(0.025,0.065,0.075),vec3(0.07,0.135,0.13),0.5+wind);
        gl_FragColor = vec4(mix(waterColor,reflection,fresnel)*shade,1.0);
        #include <colorspace_fragment>
      }`,
  }));
  water.name = 'daisen-reflecting-pool'; water.rotation.x = -Math.PI / 2;
  water.position.set(18.2, 0.04, poolCenterZ); group.add(water);

  // 얇은 연못 테두리와 먼 둔덕을 다른 거리에 놓아 창밖의 시차를 만든다.
  const curbMaterial = new THREE.MeshStandardMaterial({ color: 0x9c9d92, roughness: 0.86 });
  for (const x of [8.75, 27.45]) {
    const curb = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.18, poolLength + 1.0), curbMaterial);
    curb.position.set(x, 0.04, poolCenterZ); group.add(curb);
  }
  for (const z of [poolZMin - 0.22, poolZMax + 0.22]) {
    const curb = new THREE.Mesh(new THREE.BoxGeometry(18, 0.18, 0.45), curbMaterial);
    curb.position.set(18.2, 0.04, z); group.add(curb);
  }

  const landMinZ = zEnd - 400, landMaxZ = 400;
  const ground = new THREE.PlaneGeometry(1, landMaxZ - landMinZ, mobile ? 48 : 80, mobile ? 64 : 96);
  ground.rotateX(-Math.PI / 2); ground.translate(0.5, 0, (landMinZ + landMaxZ) / 2);
  const pos = ground.attributes.position, colors = [];
  const uv = ground.attributes.uv;
  const nearColor = new THREE.Color(0x525a35), farColor = new THREE.Color(0x7c8277), color = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    // 같은 꼭짓점 수로 가까운 둔덕의 굴곡을 더 자세히 표현한다.
    const x = 27 + 473 * pos.getX(i) ** 2, z = pos.getZ(i);
    pos.setXYZ(i, x, terrainHeight(x, z), z);
    uv.setXY(i, x / 7, z / 7);
    const haze = 0.85 * (1 - Math.exp(-(x - 27) / 72));
    color.copy(nearColor).lerp(farColor, haze);
    color.multiplyScalar(0.9 + 0.14 * Math.sin(z * 0.31 + x * 0.36) + 0.11 * Math.cos(z * 0.17 - x * 0.55));
    colors.push(color.r, color.g, color.b);
  }
  ground.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3)); ground.computeVertexNormals();
  const land = new THREE.Mesh(ground, new THREE.MeshStandardMaterial({ map: groundTexture(), vertexColors: true, roughness: 1, envMapIntensity: 0.45, fog: false }));
  land.name = 'daisen-low-bank'; group.add(land);

  // 낮은 풀 군락은 한 번에 렌더링한다. 개별 메시와 투명 텍스처를 늘리지 않는다.
  const blades = [];
  for (let i = 0; i < 3; i++) {
    const angle = i * Math.PI / 3, dx = Math.cos(angle) * 0.055, dz = Math.sin(angle) * 0.055;
    blades.push(-dx,0,-dz, dx,0,dz, dx*0.7,0.35,dz*0.7);
  }
  const grassGeo = new THREE.BufferGeometry();
  grassGeo.setAttribute('position', new THREE.Float32BufferAttribute(blades, 3)); grassGeo.computeVertexNormals();
  const count = mobile ? 360 : 840;
  const grassMaterial = new THREE.MeshStandardMaterial({ color: 0x929357,
    roughness: 1, side: THREE.DoubleSide, envMapIntensity: 0.38 });
  grassMaterial.onBeforeCompile = shader => {
    shader.uniforms.atmosphereTime = shared.atmosphereTime;
    shader.vertexShader = `uniform float atmosphereTime;\n${shader.vertexShader}`.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      float phase = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.21;
      float tip = clamp(position.y / 0.35, 0.0, 1.0);
      float breeze = 0.75 + 0.25 * sin(atmosphereTime * 0.27 + phase * 0.3);
      transformed.x += sin(atmosphereTime * 1.4 + phase) * 0.06 * tip * tip * breeze;
      transformed.z += cos(atmosphereTime * 1.1 + phase) * 0.025 * tip * tip * breeze;
    `);
  };
  grassMaterial.customProgramCacheKey = () => 'daisen-grass-wind-v1';
  // GPU에서 움직이는 잎 끝까지 포함해 가장자리에서 갑자기 사라지지 않게 한다.
  grassGeo.computeBoundingBox(); grassGeo.boundingBox.expandByScalar(0.07);
  grassGeo.computeBoundingSphere(); grassGeo.boundingSphere.radius += 0.07;
  const grass = new THREE.InstancedMesh(grassGeo, grassMaterial, count);
  grass.name = 'daisen-wind-grass';
  const random = randomSource(713), transform = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    const x = 28 + random() ** 2 * 20, z = poolZMin - 5 + random() * (poolLength + 10);
    transform.position.set(x, terrainHeight(x, z), z); transform.rotation.y = random() * Math.PI;
    transform.scale.set(1.5, 0.45 + random() * 0.72, 1.5); transform.updateMatrix();
    grass.setColorAt(i, color.setScalar(0.36 + 0.58 * random()));
    grass.setMatrixAt(i, transform.matrix);
  }
  group.add(grass);
  // 첫 프레임이 낮음이더라도 나중에 보이는 전체 풀밭을 기준으로 시야를 판정한다.
  grass.computeBoundingSphere();
  // 바깥 풍경도 실내 뒤에 그려 벽에 가려진 픽셀은 깊이 검사로 건너뛴다.
  for (const mesh of group.children) mesh.renderOrder = 10;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let elapsed = 0;
  new THREE.TextureLoader().load('assets/backdrop.jpg', photo => {
    photo.colorSpace = THREE.SRGBColorSpace;
    photo.anisotropy = mobile ? 2 : 4;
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
