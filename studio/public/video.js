// Watch one video from its files, with its scenes beside it. The film runs in a frame and is driven through the small
// player in bridge.js; a video without a live film plays its last finished file through the same few calls.
import { api, el, fileUrl, say } from './app.js';

export const clockText = (t) => { const s = Math.floor(t + 0.001); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const FRAME = 1 / 30;
const ICON = { play: 'M1 1L15 9L1 17Z', pause: 'M1 1H6V17H1ZM10 1H15V17H10Z' };
const icon = (name) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(svg.namespaceURI, 'path');
  svg.setAttribute('width', 16); svg.setAttribute('height', 18); p.setAttribute('d', ICON[name]); p.setAttribute('fill', '#10281C'); svg.append(p);
  return svg;
};

function livePlayer(screen, id, version) {
  return new Promise((done, fail) => {
    const frame = el('iframe', { title: 'The film', tabindex: '-1', allow: 'autoplay', src: `${fileUrl(`${id}/index.html`)}?v=${version}` });
    const fit = () => { frame.style.transform = `scale(${screen.clientHeight / 1920})`; };
    const watch = new ResizeObserver(fit);
    frame.addEventListener('load', async () => {
      const film = frame.contentWindow && frame.contentWindow.studio;
      if (!film) { watch.disconnect(); frame.remove(); fail(new Error('The film did not start. Its page has an error.')); return; }
      const { problems } = await film.ready;
      film.problemsFound = problems;
      film.remove = () => { film.pause(); watch.disconnect(); frame.remove(); };
      done(film);
    }, { once: true });
    screen.prepend(frame); watch.observe(screen); fit();
  });
}
function filePlayer(screen, src) {
  return new Promise((done, fail) => {
    const v = el('video', { src: fileUrl(src), preload: 'auto', playsinline: true });
    v.addEventListener('error', () => fail(new Error('The finished file cannot be played.')), { once: true });
    v.addEventListener('loadedmetadata', () => done({
      duration: v.duration, problemsFound: [],
      get time() { return v.currentTime; }, get playing() { return !v.paused && !v.ended; },
      play() { v.play().catch(() => {}); }, pause() { v.pause(); }, seek(t) { v.currentTime = Math.max(0, Math.min(v.duration, t)); },
      remove() { v.pause(); v.remove(); },
    }), { once: true });
    screen.prepend(v);
  });
}

export async function openVideo(app, id, wanted) {
  let info = await api(`video?id=${encodeURIComponent(id)}`);
  if (!wanted()) return null;
  document.title = `${info.title} | studio`;
  let film = null, drawn = null, sceneAt = -1, raf = 0, busy = false;
  const on = new AbortController();

  const screen = el('div', { class: 'screen', onclick: () => toggle() });
  const list = el('div', { class: 'scenes' }), trouble = el('div'), notes = el('div', { class: 'side' });
  const button = el('button', { 'aria-label': 'Play', onclick: () => toggle() }, icon('play'));
  const now = el('span', {}, '0:00'), total = el('span', {}, ''), fill = el('div', { class: 'fill' }), track = el('div', { class: 'track' });
  app.replaceChildren(el('div', { class: 'video' },
    el('header', {}, el('a', { href: '#/' }, 'All videos'), el('h1', {}, info.title), info.live || !info.video ? null : el('span', {}, 'Finished file'), info.folder && el('a', { class: 'end', href: `#/post/${id}` }, 'Post page')),
    el('main', {}, el('div', { class: 'side' }, el('div', { class: 'cap' }, 'Scenes'), list), screen, notes),
    el('div', { class: 'bar' }, button, now, track, total)));

  // Notes: written at the moment on screen. The time is fixed when writing starts, and the film pauses there.
  let saved = [], shownNotes = '', writingAt = null;
  const text = el('textarea', { placeholder: 'What should change at this moment?', 'aria-label': 'What should change at this moment?', maxlength: '2000' });
  const where = el('span'), add = el('button', { onclick: () => save() }, 'Add note'), noteList = el('div', { class: 'notes' });
  const placeOf = (t) => { const s = info.scenes[currentScene(t)]; return `At ${clockText(t)}${s ? `, in ${s.name}` : ''}`; };
  if (id.startsWith('motion/')) {
    notes.append(el('div', { class: 'cap' }, 'Your notes'), trouble, el('div', { class: 'write' }, text, el('div', {}, where, add)), noteList);
    text.addEventListener('focus', () => { if (film && writingAt === null) { film.pause(); writingAt = film.time; drawn = null; } });
    text.addEventListener('blur', () => { if (!text.value.trim()) { writingAt = null; drawn = null; } });
    text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save(); if (e.key === 'Escape') text.blur(); });
  } else notes.append(trouble);

  // Approve and render: once, at the end. Open notes are pointed out first.
  const job = el('div', { class: 'job' });
  if (info.live) notes.prepend(job);
  const NAMES = { voice: 'Voice', compose: 'Film files', sync: 'Sound on the action', frames: 'Broken frames', format: 'Size and length', 'av-offset': 'Sound in the file', loudness: 'Loudness', reference: 'Colours' };
  let shownJob = '', rendering = false;
  const approve = info.live ? el('button', { class: 'end go', onclick: () => begin(false) }, 'Approve and render') : null;
  async function begin(anyway) {
    const open = saved.filter((n) => n.status === 'open').length;
    if (open && !anyway) {
      shownJob = '';
      job.replaceChildren(el('p', {}, `${open} ${open === 1 ? 'note is' : 'notes are'} still open.`),
        el('div', { class: 'row' }, el('button', { onclick: () => begin(true) }, 'Render anyway'), el('button', { class: 'plain', onclick: () => { job.replaceChildren(); } }, 'Not yet')));
      return;
    }
    job.replaceChildren();
    approve.disabled = true;
    try { await api('render', { id, anyway }); } catch (e) { trouble.replaceChildren(say(e)); }
    shownJob = ''; await getJob(true);
  }
  async function getJob(force) {
    if (!info.live || (!force && !rendering)) return;
    const j = await api(`render?id=${encodeURIComponent(id)}`), key = JSON.stringify(j);
    rendering = !!j && ['drawing', 'checking'].includes(j.phase);
    approve.disabled = rendering;
    if (!wanted() || key === shownJob) return;
    shownJob = key;
    if (!j || j.phase === 'cancelled') { job.replaceChildren(...(j ? [el('p', {}, 'The render was cancelled. The last good file is still there.')] : [])); return; }
    if (rendering) {
      job.replaceChildren(el('p', {}, el('b', {}, j.phase === 'drawing' ? `Rendering, ${j.percent}%` : 'Checking the file'), ` ${clockText(j.seconds)}`),
        el('progress', { max: 100, value: j.percent, 'aria-label': 'Render progress' }),
        el('button', { class: 'plain', onclick: () => api('render-cancel', { id }).catch((e) => trouble.replaceChildren(say(e))) }, 'Cancel'));
      return;
    }
    const bad = j.checks.filter((c) => !c.ok), old = j.version !== info.version;
    job.replaceChildren(el('div', { class: 'result' },
      el('p', {}, el('b', { class: j.phase === 'failed' || bad.length ? 'bad' : 'good' }, j.phase === 'failed' ? 'The render failed.' : bad.length ? `Rendered, but ${bad.length} of ${j.checks.length} checks failed.` : `Rendered. All ${j.checks.length} checks passed.`),
        old ? ' The film has changed since.' : ` ${clockText(j.seconds)}`),
      j.error && el('p', {}, j.error),
      bad.map((c) => el('p', {}, `${NAMES[c.name] || c.name}: ${c.detail}`)),
      j.checks.length > bad.length && el('details', {}, el('summary', {}, 'Checks that passed'), j.checks.filter((c) => c.ok).map((c) => el('p', {}, `${NAMES[c.name] || c.name}: ${c.detail}`))),
      j.file && el('a', { class: 'plain', href: fileUrl(j.file), target: '_blank' }, 'Watch the file')));
  }
  async function save() {
    if (!film || add.disabled) return;
    if (!text.value.trim()) { text.focus(); return; }
    add.disabled = true;
    try {
      await api('note', { id, time: writingAt ?? film.time, text: text.value });
      text.value = ''; writingAt = null; drawn = null; trouble.replaceChildren(); await getNotes();
    } catch (e) { trouble.replaceChildren(say(e)); } finally { add.disabled = false; }
  }
  async function getNotes() {
    if (!id.startsWith('motion/')) return;
    const list = await api(`notes?id=${encodeURIComponent(id)}`), text_ = JSON.stringify(list);
    if (!wanted() || text_ === shownNotes) return;
    saved = list; shownNotes = text_; drawNotes();
  }
  const go = (n) => { if (film) { film.pause(); seek(n.at); } };
  const flip = (n) => api('note-status', { id, note: n.id, status: n.status === 'open' ? 'fixed' : 'open' }).then(getNotes).catch((e) => trouble.replaceChildren(say(e)));
  function drawNotes() {
    noteList.replaceChildren(...saved.map((n) => el('div', { class: `note ${n.status}` }, el('button', { onclick: () => go(n), 'aria-label': `Go to ${clockText(n.at)}` }, clockText(n.at)), el('p', {}, n.text),
      el('button', { class: 'state', title: n.status === 'open' ? 'Mark as fixed' : 'Open again', onclick: () => flip(n) }, n.status === 'open' ? 'Open' : 'Fixed'), n.change && el('small', {}, n.change))));
    for (const m of track.querySelectorAll('.mark')) m.remove();
    if (film) track.append(...saved.map((n) => el('button', { class: `mark ${n.status}`, style: `left:${n.at / film.duration * 100}%`, title: n.text, 'aria-label': `Note at ${clockText(n.at)}`, onpointerdown: (e) => e.stopPropagation(), onclick: () => go(n) })));
  }

  const currentScene = (t) => { let k = -1; info.scenes.forEach((s, i) => { if (s.start <= t + 0.01) k = i; }); return k; };
  const toggle = () => { if (film) { if (film.playing) film.pause(); else film.play(); } };
  const seek = (t) => { if (film) film.seek(Math.max(0, Math.min(film.duration, t))); };

  function drawScenes() {
    sceneAt = -1;
    list.replaceChildren(...info.scenes.map((s, i) => el('button', { class: 'scene', onclick: () => seek(s.start) },
      info.live ? el('img', { alt: '', src: `/api/still?id=${encodeURIComponent(id)}&scene=${i}&v=${info.version}`, onerror: (e) => e.target.replaceWith(el('div', { class: 'hold' })) }) : el('div', { class: 'hold' }),
      el('div', {}, el('b', {}, s.name), el('span', {}, clockText(s.start))))));
    if (!info.scenes.length) list.replaceChildren(el('p', { class: 'quiet' }, 'This video has no scene list.'));
    track.replaceChildren(fill, ...info.scenes.filter((s) => s.start > 0).map((s) => el('div', { class: 'cut', style: `left:${s.start / film.duration * 100}%` })));
    total.textContent = clockText(film.duration);
    drawNotes();
  }

  async function load(at = 0, play = false) {
    busy = true;
    try {
      const next = info.live ? await livePlayer(screen, id, info.version) : info.video ? await filePlayer(screen, info.video) : null;
      if (!wanted()) { if (next) next.remove(); return; }
      if (film) film.remove();
      film = next;
      trouble.replaceChildren();
      if (!film) { list.replaceChildren(el('p', { class: 'quiet' }, 'Nothing to watch yet.')); button.disabled = true; return; }
      if (film.problemsFound.length) trouble.replaceChildren(say(new Error(film.problemsFound.join('. '))));
      drawScenes(); film.seek(at); if (play) film.play();
      await getNotes();
    } catch (e) { trouble.replaceChildren(say(e)); } finally { busy = false; }
  }

  const tick = () => {
    raf = requestAnimationFrame(tick);
    if (!film) return;
    const state = `${film.time}|${film.playing}|${sceneAt}`;
    if (state === drawn) return;
    drawn = state;
    now.textContent = clockText(film.time);
    where.textContent = placeOf(writingAt ?? film.time);
    fill.style.width = `${film.time / film.duration * 100}%`;
    const label = film.playing ? 'Pause' : 'Play';
    if (button.getAttribute('aria-label') !== label) { button.setAttribute('aria-label', label); button.replaceChildren(icon(label.toLowerCase())); }
    const k = currentScene(film.time);
    if (k !== sceneAt) {
      [...list.children].forEach((c, i) => { if (i === k) { c.setAttribute('aria-current', 'true'); c.scrollIntoView({ block: 'nearest' }); } else c.removeAttribute('aria-current'); });
      sceneAt = k;
    }
  };

  // Drag anywhere on the line to scrub; the film carries on after if it was playing.
  let resume = false;
  const scrub = (e) => { const r = track.getBoundingClientRect(); seek((e.clientX - r.left) / r.width * film.duration); };
  track.addEventListener('pointerdown', (e) => { if (!film) return; resume = film.playing; film.pause(); track.setPointerCapture(e.pointerId); scrub(e); });
  track.addEventListener('pointermove', (e) => { if (film && track.hasPointerCapture(e.pointerId)) scrub(e); });
  track.addEventListener('pointerup', () => { if (film && resume) film.play(); resume = false; });

  addEventListener('keydown', (e) => {
    if (!film || e.metaKey || e.ctrlKey || e.altKey || /^(TEXTAREA|INPUT)$/.test(e.target.tagName)) return;
    const jump = (d) => { film.pause(); seek(film.time + d); };
    const scene = (d) => { const s = info.scenes[Math.max(0, Math.min(info.scenes.length - 1, currentScene(film.time) + d))]; if (s) seek(s.start); };
    const keys = { ' ': toggle, ArrowLeft: () => jump(e.shiftKey ? -1 : -FRAME), ArrowRight: () => jump(e.shiftKey ? 1 : FRAME), ArrowUp: () => scene(-1), ArrowDown: () => scene(1) };
    if (!keys[e.key]) return;
    e.preventDefault(); keys[e.key]();
  }, { signal: on.signal });

  // A saved file shows at once, at the same moment. Waiting for two equal readings avoids loading a half-written build.
  let last = info.version;
  const poll = setInterval(async () => {
    if (busy || document.hidden) return;
    try {
      await getNotes();
      if (!info.live) return;
      await getJob(false);
      const { version } = await api(`version?id=${encodeURIComponent(id)}`);
      const still = version === last; last = version;
      if (!still || version === info.version || !wanted() || busy) return;
      info = await api(`video?id=${encodeURIComponent(id)}`);
      if (wanted()) await load(film ? film.time : 0, film ? film.playing : false);
    } catch { /* the studio was stopped: keep what is on screen */ }
  }, 700);

  if (approve) app.querySelector('header').append(approve);
  tick();
  await load();
  await getJob(true).catch((e) => trouble.replaceChildren(say(e)));
  return () => { cancelAnimationFrame(raf); clearInterval(poll); on.abort(); if (film) film.remove(); film = null; };
}
