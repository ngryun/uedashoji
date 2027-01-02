// 로비와 Day 2의 실제 유리 면까지 거리를 잰다. 창 끝을 지나 벽 뒤로 가면 더 빨리 잦아든다.
export function windowProximity(position, windows) {
  const reach = 4.5, near = 0.7;
  let distance = reach;
  for (const box of windows) {
    if (position.y < box.min.y - 0.5 || position.y > box.max.y + 0.5) continue;
    const pastEdge = Math.max(0, box.min.z - position.z, position.z - box.max.z);
    distance = Math.min(distance, Math.hypot(box.distanceToPoint(position), 2.6 * pastEdge));
  }
  const t = Math.min(1, (reach - distance) / (reach - near));
  return t * t * (3 - 2 * t);
}

export function createWindowAmbience({
  AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext,
  fetchImpl = globalThis.fetch,
} = {}) {
  let context, filter, pan;
  let asleep = true, sleepTimer;
  let lastCutoff = 0, lastPan = 0;
  const rain = { url: 'assets/window-rain.mp3' };
  const wind = { url: 'assets/window-wind.mp3' };
  const birds = { url: 'assets/window-birds.mp3' };
  const cicadas = { url: 'assets/window-cicadas.mp3' };
  const crickets = { url: 'assets/window-crickets.mp3' };
  const layers = [rain, wind, birds, cicadas, crickets];

  // 입장 제스처에서 오디오를 허용한다. 모든 소리는 창의 위치와 차음 효과를 공유한다.
  function unlock() {
    if (!AudioContext) return;
    try {
      if (!context) {
        context = new AudioContext();
        filter = context.createBiquadFilter();
        filter.type = 'lowpass';
        filter.Q.value = -3;
        pan = context.createStereoPanner?.();
        filter.connect(pan ?? context.destination);
        pan?.connect(context.destination);
        for (const layer of layers) {
          layer.node = context.createGain();
          layer.node.gain.value = 0;
          layer.node.connect(filter);
          layer.volume = 0;
        }
      }
      wake();
    } catch {
      // 오디오를 지원하지 않는 환경에서도 관람을 계속한다.
      context?.close().catch(() => {});
      context = null;
    }
  }

  function wake() {
    clearTimeout(sleepTimer);
    asleep = false;
    if (context.state !== 'running') context.resume().catch(() => {});
  }

  async function load(layer) {
    layer.loading = true;
    try {
      const response = await fetchImpl(layer.url);
      if (!response.ok) throw new Error('Window audio unavailable');
      const buffer = await context.decodeAudioData(await response.arrayBuffer());
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(layer.node);
      source.start();
      layer.ready = true;
    } catch {
      layer.retryAt = Date.now() + 30000;
    } finally {
      layer.loading = false;
    }
  }

  // 계절이나 날씨가 바뀌어도 음원을 처음부터 다시 재생하지 않고 서서히 전환한다.
  function mix(layer, volume) {
    if (!layer.ready) {
      if (volume > 0 && !layer.loading && Date.now() >= (layer.retryAt ?? 0)) load(layer);
      return;
    }
    if (volume === layer.volume || (volume > 0 && Math.abs(volume - layer.volume) < 0.0005)) return;
    layer.node.gain.setTargetAtTime(volume, context.currentTime, 0.16);
    layer.volume = volume;
  }

  function sleep(immediate = false) {
    if (!context || (asleep && !immediate)) return;
    asleep = true;
    clearTimeout(sleepTimer);
    for (const layer of layers) layer.volume = 0;
    const stop = () => {
      for (const { node } of layers) {
        node.gain.cancelScheduledValues(context.currentTime);
        node.gain.setValueAtTime(0, context.currentTime);
      }
      context.suspend().catch(() => {});
    };
    if (immediate) return stop();
    for (const { node } of layers) node.gain.setTargetAtTime(0, context.currentTime, 0.10);
    sleepTimer = setTimeout(stop, 900);
  }

  function update(player, windows, weather, gust = 0) {
    if (!context) return;
    const rainfall = weather?.rainIntensity ?? 0;
    const snowfall = weather?.snowIntensity ?? 0;
    const precipitation = Math.max(rainfall, snowfall) > 0.01;
    // 비나 눈이 오면 계절 소리는 멈춘다. 귀뚜라미는 해 질 무렵부터 조금 더 또렷하게 들린다.
    const season = precipitation ? null : weather?.season;
    const daylight = Math.min(1, Math.max(0, ((weather?.daylight ?? 0) - 0.18) / 0.58));
    const birdsLevel = season === 'spring' ? 0.27 * daylight : 0;
    const cicadasLevel = season === 'summer' ? 0.24 * daylight : 0;
    const cricketsLevel = season === 'autumn' ? 0.24 - 0.06 * daylight : 0;
    if (!precipitation && !birdsLevel && !cicadasLevel && !cricketsLevel) return sleep();
    const proximity = windowProximity(player.pos, windows);
    if (!proximity) return sleep();
    if (asleep) wake();
    const breeze = (0.60 + 0.28 * (weather.windFactor ?? 1)) * (1 + 0.18 * gust);
    mix(rain, rainfall > 0.01 ? 0.37 * Math.pow(rainfall, 0.72) * proximity : 0);
    mix(wind, snowfall > 0.01 ? 0.33 * Math.pow(snowfall, 0.65) * breeze * proximity : 0);
    mix(birds, birdsLevel * proximity);
    mix(cicadas, cicadasLevel * proximity);
    mix(crickets, cricketsLevel * proximity);
    const now = context.currentTime;
    // 창에 다가가면 새의 지저귐과 빗방울의 고음이 또렷해진다.
    const cutoff = 1100 + 7500 * proximity * proximity;
    // 모든 외창은 동쪽에 있다. 뒤돌아도 소리가 사라지지 않게 좌우 위치만 가볍게 옮긴다.
    const balance = 0.34 * Math.cos(player.yaw);
    if (Math.abs(cutoff - lastCutoff) > 10) {
      filter.frequency.setTargetAtTime(cutoff, now, 0.15);
      lastCutoff = cutoff;
    }
    if (pan && Math.abs(balance - lastPan) > 0.005) {
      pan.pan.setTargetAtTime(balance, now, 0.09);
      lastPan = balance;
    }
  }

  return { unlock, update, sleep };
}
