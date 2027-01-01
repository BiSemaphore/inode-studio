// Runs inside a film's own page and plays it from the files: window.studio = { ready, duration, time, playing, play,
// pause, seek, onend }. The longest sound is the clock while it plays, so the picture follows what is heard.
(() => {
  const num = (el, name, or) => { const v = parseFloat(el.getAttribute(name)); return Number.isFinite(v) ? v : or; };
  const root = document.querySelector('[data-composition-id]:not([data-composition-src])');
  const duration = num(root, 'data-duration', 0);

  // Nested times are relative to the scene they sit in.
  const offsetOf = (el) => {
    let t = 0;
    for (let p = el.parentElement; p; p = p.parentElement) if (p.hasAttribute('data-composition-src')) t += num(p, 'data-start', 0);
    return t;
  };
  const span = (el) => {
    const start = num(el, 'data-start', 0) + offsetOf(el);
    return { el, start, end: start + num(el, 'data-duration', Infinity) };
  };
  const scenes = [...document.querySelectorAll('[data-composition-src]')]
    .map((el) => ({ ...span(el), tl: window.__timelines[el.getAttribute('data-composition-id')] }));
  const main = window.__timelines[root.getAttribute('data-composition-id')];
  const clips = [...document.querySelectorAll('.clip[data-start]')].map(span);
  const media = [...document.querySelectorAll('audio[data-start], video[data-start]')]
    .map((el) => ({ ...span(el), from: num(el, 'data-media-start', 0) }));
  for (const m of media) { m.el.preload = 'auto'; m.el.volume = Math.min(1, num(m.el, 'data-volume', 1)); }

  const problems = [];
  let time = 0, playing = false, began = 0, beganAt = 0;
  const active = (m, t) => t >= m.start && t < m.end;
  const length = (m) => Math.min(m.end - m.start, (m.el.duration || 0) - m.from);

  const draw = (t) => {
    if (main) main.time(Math.min(t, main.duration()));
    for (const s of scenes) {
      const on = active(s, t) || (s.end >= duration && t >= duration);
      s.el.style.visibility = on ? '' : 'hidden';
      if (on && s.tl) s.tl.time(Math.min(t - s.start, s.tl.duration()));
    }
    for (const c of clips) c.el.style.visibility = active(c, t) ? '' : 'hidden';
  };

  // Put every sound and video where the film is. Small drift is left alone: correcting it would click.
  const syncMedia = (t, exact) => {
    for (const m of media) {
      const want = m.from + t - m.start, usable = m.el.readyState > 0 && want < m.from + length(m);
      if (!active(m, t) || !usable) { if (!m.el.paused) m.el.pause(); continue; }
      if (exact || Math.abs(m.el.currentTime - want) > 0.08) m.el.currentTime = want;
      if (playing && m.el.paused) m.el.play().catch(() => {});
      if (!playing && !m.el.paused) m.el.pause();
    }
  };
  const clock = () => media.filter((m) => m.el.tagName === 'AUDIO' && !m.el.paused && !m.el.seeking && m.el.readyState > 2 && active(m, time))
    .sort((a, b) => length(b) - length(a))[0];

  const step = (now) => {
    if (!playing) return;
    const c = clock();
    if (c && length(c) > duration / 2) {
      time = c.start + c.el.currentTime - c.from;
      began = now; beganAt = time;
    } else time = beganAt + (now - began) / 1000;
    if (time >= duration) {
      time = duration; playing = false; draw(time); syncMedia(time, false);
      if (api.onend) api.onend();
      return;
    }
    draw(time); syncMedia(time, false);
    requestAnimationFrame(step);
  };

  const api = window.studio = {
    duration,
    get time() { return time; },
    get playing() { return playing; },
    get problems() { return problems; },
    play() {
      if (playing) return;
      if (time >= duration - 0.02) time = 0;
      playing = true; began = performance.now(); beganAt = time;
      syncMedia(time, true); requestAnimationFrame(step);
    },
    pause() { playing = false; syncMedia(time, false); draw(time); },
    seek(t) {
      time = Math.max(0, Math.min(duration, t)); began = performance.now(); beganAt = time;
      draw(time); syncMedia(time, true);
    },
  };
  for (const s of scenes) if (!s.tl) problems.push(`scene ${s.el.id} did not start`);
  // Each sound reports once, so a missing file is named instead of leaving a silent film.
  const heard = media.map((m) => new Promise((done) => {
    if (m.el.readyState > 0) return done();
    m.el.addEventListener('loadedmetadata', done, { once: true });
    const fail = () => { problems.push(`cannot load ${m.el.getAttribute('src')}`); done(); };
    if (m.el.error) return fail();
    m.el.addEventListener('error', fail, { once: true });
  }));
  api.ready = Promise.all([document.fonts.ready, ...heard]).then(() => { draw(time); return { duration, problems }; });
})();
