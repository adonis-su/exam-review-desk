(() => {
  const MINUTE_MS = 60000;
  const SECOND_MS = 1000;

  function create(mode = 'up', targetMinutes = 0) {
    const countdown = mode === 'down' || mode === 'countdown';
    return {
      mode: countdown ? 'down' : 'up',
      targetMinutes: countdown && Number.isFinite(targetMinutes) ? Math.max(0, targetMinutes) : 0,
      elapsedMs: 0,
      startedAt: null,
      completedAt: null,
    };
  }

  function elapsed(timer, now = Date.now()) {
    const accumulated = timer?.elapsedMs ?? 0;
    if (timer?.startedAt == null || timer.completedAt != null) return accumulated;
    return accumulated + Math.max(0, now - timer.startedAt);
  }

  function start(timer = create(), now = Date.now()) {
    if (timer.startedAt != null || timer.completedAt != null) return { ...timer };
    return { ...timer, startedAt: now };
  }

  function pause(timer = create(), now = Date.now()) {
    return { ...timer, elapsedMs: elapsed(timer, now), startedAt: null };
  }

  function finish(timer = create(), now = Date.now()) {
    if (timer.completedAt != null) return { ...timer };
    return { ...pause(timer, now), completedAt: now };
  }

  function reopen(timer = create(), now = Date.now()) {
    return { ...pause(timer, now), completedAt: null };
  }

  function formatClock(ms) {
    const seconds = Math.floor(Math.max(0, Number.isFinite(ms) ? ms : 0) / SECOND_MS);
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;
    return [hours, minutes, seconds % 60].map(part => String(part).padStart(2, '0')).join(':');
  }

  function display(timer = create(), now = Date.now()) {
    const actual = elapsed(timer, now);
    const countdown = timer.mode === 'down';
    const target = timer.targetMinutes * MINUTE_MS;
    const remaining = Math.max(0, target - actual);
    return {
      clock: formatClock(countdown ? Math.ceil(remaining / SECOND_MS) * SECOND_MS : actual),
      expired: countdown && target > 0 && remaining === 0,
      elapsed: actual,
      modeLabel: countdown ? '倒计时' : '正计时',
    };
  }

  window.REVIEW_TIMER = { create, elapsed, start, pause, finish, reopen, display, formatClock };
})();
