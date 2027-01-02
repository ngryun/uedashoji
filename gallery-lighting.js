import * as THREE from './lib/three.module.js';

// 두 층에 같은 창빛을 쓴다. 비나 눈으로 직사광이 사라져도 하늘의 확산광은 남긴다.
export function createWindowLighting() {
  const windowSun = { value: new THREE.Color() };
  const windowSky = { value: new THREE.Color() };
  return {
    windowSun, windowSky,
    update(env) {
      windowSun.value.fromArray(env.floorSunRgb).multiplyScalar(env.floorSunOpacity);
      const haze = Math.max(env.rainIntensity, env.snowIntensity, env.fogIntensity);
      const light = 0.06 + 0.94 * env.daylight * (1 - 0.32 * haze - 0.12 * env.cloudiness);
      windowSky.value.fromArray(env.hemiSky).multiplyScalar(light);
      windowSky.value.r *= 1 + 0.45 * env.sunsetMix;
      windowSky.value.b *= 1 - 0.32 * env.sunsetMix;
    },
  };
}

// 구조물 병합 뒤에도 무늬가 이어지도록 월드 좌표를 쓴다. 사진과 영상의 재질은 건드리지 않는다.
export function finishSurface(material, key, lighting, uniforms = {}, declarations = '') {
  material.customProgramCacheKey = () => key;
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'varying vec3 surfacePoint;\n' + shader.vertexShader.replace(
      '#include <project_vertex>', `#include <project_vertex>
      surfacePoint = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = `
      varying vec3 surfacePoint;
      float bell(float x) { return exp(-x*x); }
      float lineMask(float x, float radius) {
        float w = max(0.001, fwidth(x) * 0.65);
        return 1.0 - smoothstep(radius-w, radius+w, abs(x));
      }
      ${declarations}
    ` + shader.fragmentShader.replace('#include <opaque_fragment>', `
      {
        vec3 p = surfacePoint;
        ${lighting}
      }
      #include <opaque_fragment>`);
  };
  return material;
}

// 한 층의 서쪽 벽, 가벽 서·동면, 동쪽 벽을 RGBA 네 채널에 기록한다.
// 픽셀마다 수십 개 광원을 순회하는 대신 가장 가까운 조명의 거리(최대 3m)를 한 번 읽는다.
export function lampDistances(photos, length) {
  const width = Math.min(4096, Math.ceil(length * 16));
  const data = new Uint8Array(width * 4).fill(255);
  const density = width / length;
  for (const { pos: { x, z } } of photos) {
    const channel = Math.abs(x) < 1 ? (x < 0 ? 1 : 2) : (x < 0 ? 0 : 3);
    const start = Math.max(0, Math.floor((-z - 3) * density));
    const end = Math.min(width, Math.ceil((-z + 3) * density));
    for (let i = start; i < end; i++) {
      const distance = Math.abs((i + 0.5) / density + z);
      const index = 4 * i + channel;
      data[index] = Math.min(data[index], Math.round(distance * 85));
    }
  }
  const map = new THREE.DataTexture(data, width, 1);
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

// 1층 석재와 2층 계단참에서 시선이 창면에 닿는 높이와 창살 위치를 구한다.
export const lobbyReflection = `
  if (graphicsLevel > 0) {
    float toWindow = (8.2-p.x) / max(p.x-cameraPosition.x,0.01);
    float z = p.z + (p.z-cameraPosition.z)*toWindow;
    float h = (cameraPosition.y-p.y)*toWindow;
    float windowLight = smoothstep(0.25,1.0,h) * smoothstep(-0.2,1.0,5.2-h)
      * smoothstep(-0.2,0.8,min(z,14.0-z));
    if (graphicsLevel == 2) windowLight *= 1.0-0.6*bell((mod(z+1.75,3.5)-1.75)/0.19);
    outgoingLight += vec3(0.097,0.126,0.15)*windowLight*windowSky;
  }
`;

const galleryGLSL = `
  uniform int graphicsLevel;
  uniform sampler2D lamps;
  uniform float floorLength;
  uniform float elevation;
  uniform float wallHeight;
  uniform float halfWidth;
  // 두 전시실은 남쪽부터 순서대로 이어진다. 각 방의 남·북 끝과 가벽 유무.
  uniform vec3 southRoom;
  uniform vec3 northRoom;
  // 1층 Day 2 동쪽 파노라마 창 범위(zMin, zMax). 창이 없으면 x > y로 비활성화.
  uniform vec2 dayWindow;
  uniform vec3 windowSky;
  vec3 hallAt(float z) { return z > southRoom.y ? southRoom : northRoom; }
  vec4 lampAt(float z) { return texture2D(lamps, vec2(-z / floorLength, 0.5)) * 3.0; }
`;

const wallLight = `
  vec3 hall = hallAt(p.z);
  float h = p.y - elevation;
  bool isDivider = abs(p.x) < 1.0;
  float top = isDivider ? 3.4 : wallHeight;
  float end = min(hall.x-p.z, p.z-hall.y) - (isDivider ? 3.4 : 0.0);
  vec4 lamp = lampAt(p.z);
  float dist = isDivider ? (p.x < 0.0 ? lamp.g : lamp.b) : (p.x < 0.0 ? lamp.r : lamp.a);
  if (graphicsLevel == 0) {
    float beam = (1.0-smoothstep(0.0,1.12,dist)) * (1.0-smoothstep(0.0,2.9,abs(h-2.1)));
    outgoingLight = vec3(0.17,0.16,0.15) + vec3(0.45,0.38,0.29)*beam;
  } else {
    float beam = bell(dist / (1.11 - 0.15*h)) * bell((h-2.28)/1.60);
    float edgeShade = (1.0-0.6*exp(-min(h,top-h)*4.0)) * (1.0-0.56*exp(-max(0.0,end)*1.8));
    float dayBounce = step(dayWindow.x, dayWindow.y)
      * smoothstep(dayWindow.x - 2.0, dayWindow.x + 1.5, p.z)
      * smoothstep(dayWindow.y + 2.0, dayWindow.y - 1.5, p.z)
      * smoothstep(-0.2, 0.2, p.x);
    outgoingLight = edgeShade * (vec3(0.122,0.121,0.118) + vec3(0.51,0.422,0.308)*beam
      + vec3(0.064,0.056,0.044)*bell((h-1.85)/1.9)
      + vec3(0.042,0.050,0.056)*dayBounce*windowSky);
    outgoingLight *= 1.0-0.65*lineMask(h-top+0.075,0.015);
  }
`;

const ceilingLight = `
  float x = abs(p.x);
  vec3 hall = hallAt(p.z);
  float end = min(hall.x-p.z, p.z-hall.y);
  float d = max(0.0, min(end,halfWidth-x));
  float strip = abs(x-mix(0.48,2.95,hall.z));
  float panel = mod(hall.x-p.z+1.5,3.0)-1.5;
  float track = lineMask(x-(halfWidth-1.7),0.036);
  float innerTrack = lineMask(x-1.85,0.036);
  outgoingLight = (vec3(0.186,0.176,0.161) + vec3(0.47,0.374,0.262)*bell(strip/0.61)
    + vec3(0.144,0.11,0.072)*bell((x-halfWidth+0.65)/0.8))*(1.0-0.64*exp(-d*2.8));
  outgoingLight *= 1.0-0.36*lineMask(panel,0.006);
  outgoingLight *= 1.0-0.72*(track + hall.z*innerTrack*step(3.4,end));
  outgoingLight *= 1.0-0.52*lineMask(strip,0.105);
  outgoingLight += vec3(1.32,1.13,0.89)*lineMask(strip,0.064);
`;

// 시선이 바닥에서 반사되어 천장과 옆벽에 닿는 곳을 구한다. 별도 반사 패스 없이
// 보통에서는 천장 반사만 남기고 낮음에서는 바닥의 반사 계산을 건너뛴다.
const floorLight = `
  vec3 hall = hallAt(p.z);
  float x = abs(p.x);
  vec2 cell = mod(p.xz + vec2(0.75,0.5),vec2(1.5,1.0)) - vec2(0.75,0.5);
  float seam = max(lineMask(cell.x,0.0025),lineMask(cell.y,0.0025));
  if (p.z < southRoom.x && p.z > northRoom.y && x < halfWidth) {
    float end = min(hall.x-p.z, p.z-hall.y);
    float d = min(halfWidth-x, end);
    float stripe = 0.0, wash = 0.0, dayReflect = 0.0;
    if (graphicsLevel > 0) {
      vec2 slope = (p.xz-cameraPosition.xz)/max(0.1,cameraPosition.y-elevation);
      vec2 ref = p.xz + wallHeight*slope;
      stripe = bell((abs(ref.x)-mix(0.48,2.95,hall.z))/0.65)
        * smoothstep(0.0,3.0,min(hall.x-ref.y,ref.y-hall.y));
      if (graphicsLevel == 2) {
        bool inner = hall.z > 0.5 && p.x*slope.x < 0.0;
        float rise = (inner ? x-0.17 : halfWidth-x)/max(0.01,inner ? abs(slope.x) : sign(p.x)*slope.x);
        float hitZ = p.z + slope.y*rise;
        vec4 lights = lampAt(hitZ);
        float dist = inner ? (p.x<0.0 ? lights.g : lights.b) : (p.x<0.0 ? lights.r : lights.a);
        wash = bell((rise-1.88)/1.84)*(0.32+0.68*bell(dist/0.68))
          * smoothstep(0.0,1.8,min(hall.x-hitZ,hitZ-hall.y)-(inner ? 3.4 : 0.0));
      }
      if (dayWindow.x < dayWindow.y) {
        float toWin = (halfWidth + 0.2 - p.x) / max(p.x - cameraPosition.x, 0.01);
        float wz = p.z + (p.z - cameraPosition.z) * toWin;
        float wh = (cameraPosition.y - p.y) * toWin;
        dayReflect = smoothstep(0.65, 1.15, wh) * smoothstep(-0.2, 0.85, 3.5 - wh)
          * smoothstep(dayWindow.x - 0.1, dayWindow.x + 0.7, wz)
          * smoothstep(dayWindow.y + 0.1, dayWindow.y - 0.7, wz);
      }
    }
    float daySpill = step(dayWindow.x, dayWindow.y)
      * smoothstep(halfWidth - 4.4, halfWidth, p.x)
      * smoothstep(dayWindow.x - 1.2, dayWindow.x + 0.8, p.z)
      * smoothstep(dayWindow.y + 1.2, dayWindow.y - 0.8, p.z);
    float pool = bell((x-halfWidth+0.58)/1.35);
    float bench = (1.0-hall.z)*bell(x/0.62)*exp(-pow(abs(p.z-(hall.x+hall.y)*0.5)/1.56,4.0));
    outgoingLight = (vec3(0.045,0.045,0.044) + vec3(0.036,0.030,0.022)*pool
      + vec3(0.072,0.060,0.045)*stripe + vec3(0.068,0.056,0.041)*wash
      + (vec3(0.052,0.064,0.074)*daySpill + vec3(0.115,0.145,0.170)*dayReflect)*windowSky
      + 0.063*outgoingLight)
      * (1.0-0.68*bench)*(1.0-0.35*seam)*(1.0-0.64*exp(-d*2.6));
  } else if (p.z >= 0.0 && elevation > 0.0) {
    outgoingLight *= (0.41+0.42*smoothstep(-5.0,8.0,p.x))*(1.0-0.4*seam);
    ${lobbyReflection}
  } else if (elevation > 0.0 && p.z < 0.0 && p.z >= southRoom.x) {
    // 극장: 출입구·스크린 앞 잔광과 중앙 통로 바닥 유도등(매입 간접광)
    float cz = southRoom.x * 0.5;
    float doors = bell(p.x/1.6) * exp(-min(-p.z,p.z-southRoom.x)*0.85);
    float screen = bell((p.z-cz)/3.4)*bell((p.x+6.8)/2.6);
    float aisleSpan = smoothstep(0.4, 0.9, p.x) * smoothstep(5.4, 4.8, p.x);
    float aisleLine = (lineMask(abs(p.z - cz) - 0.86, 0.022)) * aisleSpan;
    float aisleWash = bell((abs(p.z - cz) - 0.86) / 0.28) * aisleSpan;
    outgoingLight = outgoingLight*0.10 * (1.0 - 0.35*seam)
      + doors*vec3(0.18,0.148,0.11)
      + screen*vec3(0.042,0.054,0.070)
      + aisleWash*vec3(0.045,0.034,0.020)
      + aisleLine*vec3(0.42,0.31,0.16);
  }
`;

export function cinemaWallMaterial(elevation, cz, halfWidth) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x16171b, roughness: 0.90, metalness: 0.04 });
  return finishSurface(mat, 'cinema-acoustic-wall', `
    float h = p.y - cinemaElev;
    // 세로 음향 루버(어쿠스틱 슬랫) 리듬: 스크린과 동쪽 특별영상 투사 영역을 제외한 벽면에만 입체감을 준다.
    float slat = 0.5 + 0.5 * cos(p.z * 34.9);
    float isWest = step(p.x, 0.0);
    float quietZone = isWest * smoothstep(4.2, 3.3, abs(p.z - cinemaCz))
      + (1.0 - isWest) * smoothstep(1.9, 1.3, abs(p.z - cinemaCz));
    float rib = mix(0.84 + 0.24 * smoothstep(0.15, 0.85, slat), 0.72, clamp(quietZone, 0.0, 1.0));
    float edgeShade = 1.0 - 0.58 * exp(-max(0.0, min(h, 5.0 - h)) * 3.2);
    float topCove = exp(-max(0.0, 5.0 - h) * 4.5) * (1.0 - 0.55 * isWest);
    float footCove = exp(-max(0.0, h) * 5.2);
    outgoingLight = outgoingLight * rib * edgeShade
      + vec3(0.075, 0.058, 0.038) * topCove
      + vec3(0.055, 0.043, 0.028) * footCove;
  `, {
    cinemaElev: { value: elevation },
    cinemaCz: { value: cz },
    cinemaHalfW: { value: halfWidth },
  }, 'uniform float cinemaElev; uniform float cinemaCz; uniform float cinemaHalfW;');
}

export function cinemaCeilingMaterial(cz, halfWidth) {
  return finishSurface(new THREE.MeshBasicMaterial({ side: THREE.BackSide }), 'cinema-ceiling', `
    float dEdge = max(0.0, min(cinemaHalfW - abs(p.x), 6.5 - abs(p.z - cinemaCz)));
    float baffle = 0.84 + 0.16 * smoothstep(0.2, 0.8, 0.5 + 0.5 * cos((p.z - cinemaCz) * 7.85));
    float cove = exp(-dEdge * 3.6) * smoothstep(-6.2, -3.5, p.x);
    outgoingLight = vec3(0.048, 0.050, 0.058) * baffle * (0.7 + 0.3 * smoothstep(0.0, 1.2, dEdge))
      + vec3(0.095, 0.074, 0.048) * cove;
  `, {
    cinemaCz: { value: cz },
    cinemaHalfW: { value: halfWidth },
  }, 'uniform float cinemaCz; uniform float cinemaHalfW;');
}

export function createGalleryLighting(halls, floorMaterial, wallHeight, mobile, graphicsLevel,
  dayWindow = null, { windowSky } = createWindowLighting()) {
  const [south, north] = halls;
  const bounds = h => new THREE.Vector3(h.zFrom, h.zTo, Number(h.usePartition));
  const uniforms = {
    graphicsLevel, windowSky, lamps: { value: null }, floorLength: { value: -north.zTo },
    elevation: { value: south.elevation }, halfWidth: { value: south.W / 2 }, wallHeight: { value: wallHeight },
    southRoom: { value: bounds(south) }, northRoom: { value: bounds(north) },
    dayWindow: { value: new THREE.Vector2(dayWindow ? dayWindow.zMin : 1, dayWindow ? dayWindow.zMax : -1) },
  };
  finishSurface(floorMaterial, 'gallery-stone', floorLight, uniforms, galleryGLSL);
  const wall = finishSurface(new THREE.MeshBasicMaterial(), 'gallery-wall', wallLight, uniforms, galleryGLSL);
  const ceiling = finishSurface(new THREE.MeshBasicMaterial({ side: THREE.BackSide }),
    'gallery-ceiling', ceilingLight, uniforms, galleryGLSL);
  return {
    wall, ceiling,
    install(artworks, openings) {
      const lit = [];
      for (const hall of halls) {
        const fixtures = [];
        for (const art of artworks) {
          if (art.isVideo || art.item.day !== hall.day) continue;
          const side = Math.sign(art.pos.x), inner = Math.abs(art.pos.x) < 1;
          const x = side * (inner ? 1.85 : hall.W / 2 - 1.7), z = art.pos.z;
          if (openings.some(o => x >= o.xMin && x <= o.xMax && z >= o.zMin && z <= o.zMax)) continue;
          lit.push(art);
          fixtures.push({ x, z, tilt: (inner ? -side : side) * 0.5 });
        }
        if (fixtures.length) addFixtures(hall.group, fixtures, hall.elevation + wallHeight, mobile);
      }
      uniforms.lamps.value = lampDistances(lit, -north.zTo);
    },
  };
}

function addFixtures(group, fixtures, y, mobile) {
  const segments = mobile ? 6 : 8;
  const body = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.099,0.099,0.26,segments),
    new THREE.MeshStandardMaterial({ color: 0x272624 }), fixtures.length);
  const lens = new THREE.InstancedMesh(new THREE.CircleGeometry(0.083,segments),
    new THREE.MeshBasicMaterial({ color: 0xffefd5, toneMapped: false }), fixtures.length);
  body.name = 'gallery-spotlights';
  lens.name = 'gallery-lenses';
  const lamp = new THREE.Object3D();
  fixtures.forEach(({ x, z, tilt }, i) => {
    lamp.rotation.set(0,0,tilt);
    lamp.position.set(x,y-0.16,z);
    lamp.updateMatrix();
    body.setMatrixAt(i,lamp.matrix);
    lamp.translateY(-0.131);
    lamp.rotateX(Math.PI/2);
    lamp.updateMatrix();
    lens.setMatrixAt(i,lamp.matrix);
  });
  group.add(body,lens);
}
