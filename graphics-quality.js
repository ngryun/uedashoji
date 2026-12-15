// 자동으로 바뀐 단계는 이번 관람에만 적용한다. 저장하는 값은 사용자가 고른 모드뿐이다.
const levels = ['low', 'medium', 'high'];
const WINDOW_MS = 2000;
const FAST_WINDOWS = 4;

export function createGraphicsQuality(preference = 'auto', mobile = false) {
  let mode, level;
  let start, last, frames, slow, fastWindows;
  let probeAfter, upgradeAfter, lastUpgrade;
  function resetWindow() {
    start = last = null;
    frames = slow = 0;
  }
  function pause() {
    resetWindow();
    fastWindows = 0;
  }
  function select(value) {
    mode = levels.includes(value) ? value : 'auto';
    level = mode === 'auto' ? 2 : levels.indexOf(mode);
    probeAfter = upgradeAfter = 0;
    lastUpgrade = -Infinity;
    pause();
  }
  select(preference);

  function sample(now, frameCost) {
    if (mode !== 'auto') return false;
    if (last === null) {
      start = last = now;
      return false;
    }
    const dt = now - last;
    last = now;
    // 탭 전환이나 긴 정지는 한 번의 지연으로 간주한다. 연속된 저속 프레임은 그대로 센다.
    if (dt <= 0 || dt > 1000) {
      pause();
      return false;
    }
    frames++;
    if (dt > 25) slow++;
    const elapsed = now - start;
    if (elapsed < WINDOW_MS) return false;

    const overloaded = slow * 2 > frames;
    const smooth = frames * 1000 >= 55 * elapsed && slow * 20 <= frames;
    resetWindow();
    fastWindows = smooth && level < 2 ? fastWindows + 1 : 0;
    if (overloaded && level > 0 && now >= probeAfter) {
      // 30Hz 화면·절전 모드에서 GPU가 여유로우면 화질을 낮춰도 나아지지 않는다.
      // 앞서 밀린 렌더링까지 기다릴 수 있으므로 두 번 중 짧은 쪽을 비교한다.
      if (Math.min(frameCost(), frameCost()) < 16) {
        probeAfter = now + 30000;
        return false;
      }
      level--;
      // 올리자마자 다시 느려진 장면에서는 상향 재시도를 늦춘다.
      if (now - lastUpgrade < 10000) upgradeAfter = now + 60000;
      return true;
    }
    if (fastWindows >= FAST_WINDOWS && now >= upgradeAfter) {
      level++;
      lastUpgrade = now;
      probeAfter = fastWindows = 0;
      return true;
    }
    return false;
  }

  return {
    select, sample, pause,
    get mode() { return mode; },
    get level() { return level; },
    get name() { return levels[level]; },
    pixelRatio(dpr) {
      // 모바일은 낮음에서도 글자가 뭉개지지 않도록 1배까지로 제한한다.
      const cap = mobile ? [1, 1.25, 1.7] : [0.75, 1, 1.5];
      return Math.min(dpr, cap[level]);
    },
  };
}
