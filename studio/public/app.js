// The studio page: a board of every video, and a page to watch one. Plain DOM, no framework; text from the files is
// always set as text, never as markup.
import { openPost } from './post.js';
import { openVideo } from './video.js';

export const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'class') node.className = v;
    else if (k in node && typeof v !== 'string') node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
};
export async function api(route, body) {
  const res = await fetch(`/api/${route}`, body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const value = await res.json();
  if (!res.ok) throw new Error(value.error || 'the studio did not answer');
  return value;
}
export const fileUrl = (p) => '/files/' + p.split('/').map(encodeURIComponent).join('/');
export const say = (e) => el('p', { class: 'trouble', role: 'alert' }, e.message);

const COLUMNS = [['idea', 'Idea', 'No ideas waiting.'], ['story', 'Story', 'Nothing being written.'], ['visuals', 'Visuals', 'Nothing being built.'],
  ['review', 'Review', 'Nothing to watch.'], ['ready', 'Ready to post', 'Nothing ready yet.'], ['posted', 'Posted', 'Nothing posted yet.']];

const when = (d) => {
  const [y, m, day] = d.split('-').map(Number);
  if (!y || !m) return d;
  return new Date(y, m - 1, day || 1).toLocaleDateString('en-GB', { day: day ? 'numeric' : undefined, month: day ? 'short' : 'long', year: 'numeric' });
};
const tidy = (s) => (s.charAt(0).toUpperCase() + s.slice(1)).replace(/\s*·\s*/g, ', ').replace(/part (\d+)( of (\d+))?/, (m) => m.replace(/ /g, '\u00a0'));
const card = (v) => el('a', { class: 'card', href: `#/${v.stage === 'ready' ? 'post' : 'video'}/${v.id}` },
  v.cover && el('img', { src: fileUrl(v.cover), alt: '', loading: 'lazy' }),
  el('div', {}, el('b', {}, v.title),
    el('span', {}, v.stage === 'posted' && v.posted ? when(v.posted) : tidy(v.series) || 'Single video'),
    v.problems.map((p) => el('span', { class: 'bad' }, p))));

let project = null, showAside = false;
async function board(app) {
  const all = await api('videos');
  document.title = 'studio';
  const projects = [...new Set(all.map((v) => v.project))].sort();
  if (!projects.includes(project)) project = null;
  const again = () => board(app);
  const shown = all.filter((v) => !project || v.project === project), asking = shown.find((v) => v.waiting), aside = shown.filter((v) => v.stage === 'aside');
  const tab = (name, value) => el('button', { 'aria-pressed': String(project === value), onclick: () => { project = value; again(); } }, name);
  const sort = { posted: (a, b) => (b.posted || '').localeCompare(a.posted || '') };
  const choose = async (e, key) => {
    const strip = e.target.closest('.wait');
    for (const b of strip.querySelectorAll('button')) b.disabled = true;
    try { await api('answer', { id: asking.id, key }); await again(); } catch (err) { strip.append(el('p', { role: 'alert' }, err.message)); }
  };
  app.replaceChildren(el('div', { class: 'board' },
    el('header', {}, el('h1', {}, 'studio.'), projects.length > 1 && el('nav', {}, tab('All videos', null), projects.map((p) => tab(p, p)))),
    asking && el('section', { class: 'wait' },
      el('div', {}, el('div', { class: 'cap' }, 'Waiting for you'), el('b', {}, `${asking.title} ${asking.waiting.question}`)),
      el('div', { class: 'options' }, asking.waiting.options.map((o) => el('button', { title: o.detail || '', onclick: (e) => choose(e, o.key) }, o.label)))),
    el('div', { class: 'cols' }, COLUMNS.map(([stage, name, none]) => {
      const list = shown.filter((v) => v.stage === stage).sort(sort[stage] || ((a, b) => a.order - b.order));
      return el('section', {}, el('h2', { class: 'cap' }, name, el('i', {}, String(list.length))), list.length ? list.map(card) : el('p', { class: 'quiet' }, none));
    })),
    aside.length > 0 && el('footer', { class: 'aside' }, `${aside.length} ${aside.length === 1 ? 'video' : 'videos'} set aside. `,
      el('button', { class: 'plain', onclick: () => { showAside = !showAside; again(); } }, showAside ? 'Hide them' : 'Show them'),
      showAside && el('div', { class: 'row' }, aside.map(card)))));
}

let close = null, turn = 0;
async function go() {
  const mine = ++turn, app = document.getElementById('app'), at = decodeURIComponent(location.hash.slice(2));
  if (close) { close(); close = null; }
  document.body.className = at.startsWith('video/') ? 'dark' : '';
  try {
    if (at.startsWith('post/')) await openPost(app, at.slice('post/'.length), () => mine === turn);
    else if (at.startsWith('video/')) {
      const stop = await openVideo(app, at.slice('video/'.length), () => mine === turn);
      if (mine === turn) close = stop; else if (stop) stop();
    } else await board(app);
  } catch (e) { if (mine === turn) app.replaceChildren(el('div', { class: 'board' }, say(e), el('a', { href: '#/' }, 'All videos'))); }
}
addEventListener('hashchange', go);
go();
