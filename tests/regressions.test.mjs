import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createGraphicsQuality } from '../graphics-quality.js';

const main = readFileSync(new URL('../main.js', import.meta.url), 'utf8');
const social = readFileSync(new URL('../social.js', import.meta.url), 'utf8')
  .replace(/^import .*;$/m, '').replaceAll('export ', '');

function socialContext(failKey) {
  const storage = new Map([['guest.owner.v1', 'owner']]);
  const context = vm.createContext({ console, globalThis, localStorage: {
    getItem: key => storage.get(key) ?? null,
    setItem(key, value) {
      if (key === failKey) throw new Error('QuotaExceededError');
      storage.set(key, value);
    },
  } });
  vm.runInContext(social, context);
  return { context, storage };
}

const entry = "{ name: 'Test', school: '', message: 'Hello world' }";
test('failed local create rejects without setting the cooldown', async () => {
  const { context, storage } = socialContext('guest.guestbook.v1');
  await assert.rejects(vm.runInContext(`addGuestbookEntry(${entry})`, context), /QuotaExceededError/);
  assert.equal(storage.has('guest.guestbook.v1'), false);
  assert.equal(vm.runInContext('postCooldownLeft()', context), 0);
});

test('failed local update preserves the stored entry', async () => {
  const { context, storage } = socialContext('guest.guestbook.v1');
  const original = JSON.stringify([{ id: 'test', ownerId: 'owner', message: 'Original' }]);
  storage.set('guest.guestbook.v1', original);
  await assert.rejects(vm.runInContext(`updateGuestbookEntry('test', ${entry})`, context), /QuotaExceededError/);
  assert.equal(storage.get('guest.guestbook.v1'), original);
});

test('cooldown storage failure does not turn a successful post into a failure', async () => {
  const { context, storage } = socialContext('guest.lastPost.v1');
  const result = await vm.runInContext(`addGuestbookEntry(${entry})`, context);
  assert.equal(JSON.parse(storage.get('guest.guestbook.v1'))[0].id, result.id);
  assert.ok(vm.runInContext('postCooldownLeft()', context) > 0);
  await assert.rejects(vm.runInContext(`addGuestbookEntry(${entry})`, context), /COOLDOWN/);
});

test('text inputs keep Space while game input still handles jumping', () => {
  const handlers = {};
  const context = { document: { addEventListener: (n, fn) => handlers[n] = fn },
    window: { addEventListener() {} }, keys: {}, controlsActive: false, viewerOpen: false,
    autoTour: { active: false } };
  vm.runInNewContext(main.slice(main.indexOf('const AUTO_CANCEL_KEYS ='),
    main.indexOf('/* 데스크톱: 포인터 락 */')), context);
  const pressSpace = (input) => {
    let prevented = false;
    handlers.keydown({ code: 'Space', repeat: false,
      target: { closest: () => input }, preventDefault() { prevented = true; } });
    return prevented;
  };
  assert.equal(pressSpace(true), false);
  context.controlsActive = true;
  assert.equal(pressSpace(true), false);
  assert.equal(context.keys.Space, undefined);
  assert.equal(pressSpace(false), true);
  assert.equal(context.keys.Space, true);
});

test('HUD keyboard shortcuts trigger actions and ignore modifiers, repeats and text inputs', () => {
  const handlers = {};
  const calls = [];
  const context = {
    document: { addEventListener: (n, fn) => handlers[n] = fn },
    window: { addEventListener() {} },
    keys: {}, controlsActive: true, viewerOpen: false, autoTour: { active: false },
    switchFloor: f => calls.push(['floor', f]),
    startAutoTour: () => { context.autoTour.active = true; calls.push(['auto', true]); },
    stopAutoTour: () => { context.autoTour.active = false; calls.push(['auto', false]); },
    openGuestbook: () => calls.push(['guestbook']),
    toggleTracesShortcut: () => calls.push(['traces']),
    toggleBgmShortcut: () => calls.push(['bgm']),
    cycleGraphicsMode: () => calls.push(['graphics']),
  };
  vm.runInNewContext(main.slice(main.indexOf('const AUTO_CANCEL_KEYS ='),
    main.indexOf('/* 데스크톱: 포인터 락 */')), context);
  const press = (code, extra = {}) => {
    let prevented = false;
    handlers.keydown({
      code, repeat: false, ctrlKey: false, metaKey: false, altKey: false,
      target: { closest: () => null }, preventDefault() { prevented = true; },
      ...extra,
    });
    return prevented;
  };
  assert.equal(press('KeyG'), true);
  press('KeyF');
  press('KeyM');
  press('KeyQ');
  press('KeyT');
  press('KeyT');
  press('Digit2');
  // 수식 키, 키 반복, 입력창 안에서는 HUD 단축키가 동작하지 않는다.
  press('KeyG', { metaKey: true });
  press('KeyF', { ctrlKey: true });
  press('KeyM', { altKey: true });
  press('KeyQ', { repeat: true });
  press('KeyG', { target: { closest: () => true } });
  assert.deepEqual(calls, [
    ['guestbook'], ['traces'], ['bgm'], ['graphics'], ['auto', true], ['auto', false], ['floor', 1],
  ]);
});

test('panel-driven unlock keeps start hidden but ESC still opens it', () => {
  let onChange;
  let shown = false;
  const context = vm.createContext({
    document: { pointerLockElement: null, addEventListener: (_, fn) => onChange = fn },
    renderer: { domElement: {} }, IS_TOUCH: false, viewerOpen: false, quizOpen: false,
    autoTour: { active: false }, controlsActive: false,
    startEl: { classList: { remove() { shown = true; } }, setAttribute() {}, inert: true },
    touchUIEl: { setAttribute() {} }, btnJump: {}, btnRun: {}, enterBtn: {},
  });
  vm.runInContext(main.slice(main.indexOf('let wasLocked = false;'),
    main.indexOf("document.addEventListener('mousemove'")) + '\nwasLocked = true;', context);
  onChange();
  assert.equal(shown, false);
  context.controlsActive = true;
  onChange();
  assert.equal(shown, true);
});

test('local subscribers receive create and edit changes and can unsubscribe', async () => {
  const { context } = socialContext();
  vm.runInContext('var snapshots = []; var stop = watchGuestbook(entries => snapshots.push(entries));', context);
  const result = await vm.runInContext(`addGuestbookEntry(${entry})`, context);
  assert.equal(vm.runInContext('snapshots.length', context), 2);
  await vm.runInContext(`updateGuestbookEntry('${result.id}', {message:'Updated'})`, context);
  assert.equal(vm.runInContext('snapshots.at(-1)[0].message', context), 'Updated');
  vm.runInContext('stop()', context);
  await vm.runInContext(`updateGuestbookEntry('${result.id}', {message:'Another update'})`, context);
  assert.equal(vm.runInContext('snapshots.length', context), 3);
});

test('slow computers step the rendering resolution down, brief hitches and held-back frames do not', () => {
  const run = (frameMs, seconds, { dpr = 2, mobile = false, hitchEvery = 0, cost = 30 } = {}) => {
    const graphics = createGraphicsQuality('auto', mobile);
    let probes = 0, now = 1000;
    const measure = () => { probes++; return cost; };
    for (let i = 0; now < 1000 + seconds * 1000; i++) {
      now += hitchEvery && i % hitchEvery === 0 ? 40 : frameMs;
      graphics.sample(now, measure);
    }
    return { ratio: graphics.pixelRatio(dpr), probes };
  };
  assert.deepEqual(run(16.7, 10), { ratio: 1.5, probes: 0 }, 'a smooth 60fps keeps 1.5x and is never probed');
  assert.equal(run(16.7, 10, { hitchEvery: 4 }).ratio, 1.5, 'occasional photo-loading hitches are ignored');
  assert.equal(run(33, 2.5).ratio, 1, 'one slow window lowers one step');
  assert.equal(run(33, 20).ratio, 0.75, 'a computer stops at 0.75x');
  assert.equal(run(33, 20, { dpr: 1 }).ratio, 0.75, 'a 1x monitor, where most slow computers are, steps down too');
  assert.equal(run(33, 20, { mobile: true, dpr: 3 }).ratio, 1, 'handheld devices never go below 1x');
  assert.equal(run(16.7, 10, { dpr: 1 }).ratio, 1);
  // 절전 모드·30Hz 화면: 프레임은 느리게 오지만 한 장은 금방 그린다. 해상도는 그대로 두고 30초 뒤에나 다시 잰다.
  assert.deepEqual(run(33, 20, { cost: 5 }), { ratio: 1.5, probes: 2 });
  assert.equal(run(33, 70, { cost: 5 }).probes, 6);
});

test('other floor and outdoor scenery are drawn only when an opening or window can be in view', async () => {
  const THREE = await import('../lib/three.module.js');
  const body = main.slice(main.indexOf('const OPENING_REACH'), main.indexOf('/* ═══════════════════ 룸 매니저'));
  const group = () => ({ visible: true });
  const rooms = [
    { floor: 0, zFrom: 14, zTo: 0 }, { floor: 0, zFrom: 0, zTo: -30 }, { floor: 0, zFrom: -30, zTo: -98 },
    { floor: 1, zFrom: 14, zTo: 0 }, { floor: 1, zFrom: 0, zTo: -13 }, { floor: 1, zFrom: -13, zTo: -40 },
    { floor: 1, zFrom: -40, zTo: -85 },
  ].map(room => ({ ...room, group: group() }));
  const camera = new THREE.PerspectiveCamera(72, 16 / 9, 0.18, 400);
  camera.rotation.order = 'YXZ';
  const player = { floor: 0, pos: new THREE.Vector3() };
  const daisenLandscape = { group: group(), sky: group() };
  const context = vm.createContext({ THREE, camera, rooms, player, daisenLandscape,
    challenge: { bounds: { wallX: -7.2, zS: -9.5, zN: -3.5 } },
    stairProgressAt: () => null, WALL_H: 5, FLOOR_HEIGHT: 5.2, DRAW_FLOOR_DIVIDE: -2, DRAW_FLOORS: 6 });
  vm.runInContext(`${body}
    openingBoxes.push(new THREE.Box3(new THREE.Vector3(3.2, 4.9, -83.2), new THREE.Vector3(5.6, 5.3, -75.8)));
    windowBoxes.push(new THREE.Box3(new THREE.Vector3(8.1, 0.6, 0), new THREE.Vector3(8.3, 5, 14)));
    var sand = outdoorGround = { visible: true }, upstairs = upperFloor = { renderOrder: 0 };`, context);
  const look = (floor, x, z, yaw, pitch = 0) => {
    player.floor = floor; player.pos.set(x, 1.7 + floor * 5.2, z);
    camera.position.copy(player.pos); camera.rotation.set(pitch, yaw, 0);
    context.updateHiddenAreas();
    return { rooms: rooms.map(room => room.group.visible), outside: daisenLandscape.sky.visible };
  };
  // Day 1에서 서쪽 벽을 보면 개구부도 창도 시야에 없으므로 2층과 풍경을 그리지 않는다.
  assert.deepEqual(look(0, 0, -15, Math.PI / 2), { rooms: [true, true, true, false, false, false, false], outside: false });
  // Day 2 북쪽 개구부를 올려다보면 그 위의 Day 3만 함께 그린다.
  assert.deepEqual(look(0, 0, -60, 0, 0.3).rooms, [true, true, true, false, false, false, true]);
  // 로비 유리창을 보면 풍경을 그린다.
  assert.equal(look(0, 0, 7, -Math.PI / 2).outside, true);
  // 비밀 통로에서는 트인 옆면으로 1층과 하늘이 보인다.
  assert.deepEqual(look(1, -20, -6.5, Math.PI), { rooms: rooms.map(() => true), outside: true });
  // 건물 밖 모래 지면도 풍경과 함께 켜고 끈다.
  look(0, 0, -15, Math.PI / 2); assert.equal(context.sand.visible, false);
  look(0, 0, 7, -Math.PI / 2); assert.equal(context.sand.visible, true);
  // 2층 바닥은 보통 벽·가구 다음에 그리지만, 개구부로 아래층까지 그릴 때는 가장 먼저 그려 아래층을 가린다.
  look(1, 0, -20, Math.PI / 2); assert.equal(context.upstairs.renderOrder, 6);
  assert.equal(look(1, 4.4, -70, 0, -0.5).rooms[2], true); assert.equal(context.upstairs.renderOrder, -2);
  look(0, 0, -60, 0, 0.3); assert.equal(context.upstairs.renderOrder, 6, 'seen from below it hides nothing');
});

test('a covered scene is drawn only twice a second, and not at all behind the viewer', () => {
  const body = main.slice(main.indexOf('const COVERED_FRAME_MS'), main.indexOf('// 관람 중 2초 동안'));
  const panel = () => ({ hidden: true });
  const context = vm.createContext({ viewerOpen: false, startShown: true,
    galleryPanel: panel(), guestbookPanel: panel(), quizPanel: panel(), secretPanel: panel() });
  context.startEl = { classList: { contains: name => name === 'hidden' && !context.startShown } };
  vm.runInContext(body, context);
  const frames = (from, ms) => {
    let drawn = 0;
    for (let now = from; now < from + ms; now += 16) if (context.shouldRender(now)) drawn++;
    return drawn;
  };
  // 시작 화면: 페이드 시간(0.7초)이 지나면 0.5초에 한 번만 그린다.
  frames(1000, 700);
  assert.equal(frames(1700, 5000), 10);
  // 입장하면 매 프레임 그린다.
  context.startShown = false;
  assert.equal(frames(7000, 1600), 100);
  // 방명록 같은 전체 화면 패널도 덮인 화면으로 본다.
  context.guestbookPanel.hidden = false;
  frames(9000, 700);
  assert.equal(frames(9700, 2000), 4);
  context.guestbookPanel.hidden = true;
  assert.equal(context.shouldRender(12000), true);
  context.viewerOpen = true;
  assert.equal(frames(12016, 2000), 0);
});

// 가짜 Firebase 모듈. fail을 켜 두면 불러오기가 실패한 것처럼 동작한다.
function fakeFirebase(context) {
  const fake = { fail: true, added: [], listeners: [], loads: 0 };
  const fs = { getFirestore: () => ({}), collection: () => 'guestbook', query: () => 'query',
    orderBy() {}, limit() {}, serverTimestamp: () => 'server-time',
    onSnapshot(_, next) { fake.listeners.push(next); return () => fake.listeners.splice(fake.listeners.indexOf(next), 1); },
    addDoc: async (_, doc) => { fake.added.push(doc); return { id: `remote-${fake.added.length}` }; } };
  const auth = { getAuth: () => ({ currentUser: { uid: 'uid-1' }, authStateReady: async () => {} }),
    setPersistence: async () => {}, browserLocalPersistence: {} };
  Object.assign(context, { FIREBASE_ENABLED: true, firebaseConfig: { apiKey: 'key' }, setTimeout, clearTimeout });
  context.loadFirebaseModules = () => {
    fake.loads++;
    return fake.fail ? Promise.reject(new Error('offline')) : Promise.resolve([{ initializeApp: () => ({}) }, fs, auth]);
  };
  return fake;
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('a failed connection is retried, and entries kept meanwhile are shared once it succeeds', async () => {
  const { context, storage } = socialContext();
  const fake = fakeFirebase(context);
  assert.equal(await vm.runInContext('initSocial()', context), 'local');
  assert.equal(vm.runInContext('isAwaitingConnection()', context), true);
  vm.runInContext(`var seen = [], modes = []; watchGuestbook(entries => seen.push(entries));
    onModeChange(value => modes.push(value));`, context);
  await vm.runInContext(`addGuestbookEntry(${entry})`, context);
  assert.equal(JSON.parse(storage.get('guest.guestbook.v1'))[0].kept, true);
  assert.equal(vm.runInContext('seen.at(-1)[0].message', context), 'Hello world');

  // 실패를 기억하지 않으므로 다음 호출이 다시 시도한다.
  assert.equal(await vm.runInContext('initSocial()', context), 'local');
  assert.equal(fake.loads, 2);
  fake.fail = false;
  assert.equal(await vm.runInContext('initSocial()', context), 'firebase');
  await settle();
  assert.equal(vm.runInContext('isAwaitingConnection()', context), false);
  assert.deepEqual([...vm.runInContext('modes', context)], ['firebase']);
  // 로컬 목록을 보던 구독은 공유 목록으로 옮겨지고, 보관한 글은 한 번만 올라간 뒤 로컬에서 지워진다.
  assert.equal(fake.listeners.length, 1);
  assert.deepEqual({ ...fake.added[0] },
    { name: 'Test', school: '', message: 'Hello world', createdAt: 'server-time', ownerId: 'uid-1' });
  assert.equal(fake.added.length, 1);
  assert.deepEqual(JSON.parse(storage.get('guest.guestbook.v1')), []);
  // 연결된 뒤에는 다시 불러오지 않는다.
  assert.equal(await vm.runInContext('initSocial()', context), 'firebase');
  assert.equal(fake.loads, 3);
});

test('a connection that outlasts the time limit still upgrades when it finishes, without making later calls wait', async () => {
  const { context } = socialContext();
  const fake = fakeFirebase(context);
  let finish;
  const modules = context.loadFirebaseModules;
  fake.fail = false;
  context.loadFirebaseModules = () => new Promise(resolve => { finish = () => modules().then(resolve); });
  // 제한 시간을 곧바로 넘기게 한다.
  context.setTimeout = fn => { queueMicrotask(fn); return 0; };
  assert.equal(await vm.runInContext('initSocial()', context), 'local');
  assert.equal(vm.runInContext('isAwaitingConnection()', context), true);
  // 진행 중인 시도가 있으면 새로 기다리지 않고 바로 로컬 모드로 답한다.
  context.setTimeout = () => { throw new Error('must not wait again'); };
  assert.equal(await vm.runInContext('initSocial()', context), 'local');
  finish(); await settle();
  assert.equal(vm.runInContext('getMode()', context), 'firebase');
  assert.equal(await vm.runInContext('initSocial()', context), 'firebase');
});

test('every site module is in the deploy list and the local server allowlist', async () => {
  const { readdirSync } = await import('node:fs');
  const root = new URL('../', import.meta.url);
  const workflow = readFileSync(new URL('.github/workflows/deploy-pages.yml', root), 'utf8');
  const copied = workflow.split('\n').find(line => line.trim().startsWith('cp index.html')).trim().split(/\s+/);
  const server = readFileSync(new URL('tools/serve.mjs', root), 'utf8');
  for (const file of readdirSync(root).filter(name => name.endsWith('.js'))) {
    assert.ok(copied.includes(file), `${file} is missing from the deploy-pages.yml copy list`);
    assert.ok(server.includes(`'/${file}'`), `${file} is missing from the tools/serve.mjs allowlist`);
  }
});
