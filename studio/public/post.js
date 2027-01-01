// Everything needed to post one finished video: the file, the cover as the profile grid shows it, and the caption.
import { api, el, fileUrl, say } from './app.js';

export async function openPost(app, id, wanted) {
  const v = await api(`video?id=${encodeURIComponent(id)}`);
  if (!wanted()) return null;
  document.title = `Post ${v.title} | studio`;
  const note = el('div'), base = v.folder;
  const tell = (e) => note.replaceChildren(say(e));
  const copy = async (e) => {
    try { await navigator.clipboard.writeText(v.caption); e.target.textContent = 'Copied'; setTimeout(() => { e.target.textContent = 'Copy caption'; }, 1500); } catch { tell(new Error('The browser did not allow copying. Select the text instead.')); }
  };
  const done = el('div', { class: 'row' });
  const ask = () => done.replaceChildren(el('button', { onclick: () => { done.replaceChildren(el('span', {}, 'Is it live on Instagram?'),
    el('button', { onclick: mark }, 'Yes, mark as posted'), el('button', { class: 'plain', onclick: ask }, 'Not yet')); } }, 'Mark as posted'));
  const mark = async (e) => {
    e.target.disabled = true;
    try { await api('posted', { id }); location.hash = '#/'; } catch (err) { tell(err); ask(); }
  };
  if (v.stage === 'posted') done.replaceChildren(el('span', {}, `Posted ${v.posted || ''}`)); else ask();
  app.replaceChildren(el('div', { class: 'post' },
    el('header', {}, el('a', { href: '#/' }, 'All videos'), el('h1', {}, v.title), el('a', { class: 'end', href: `#/video/${id}` }, v.live ? 'Watch live' : 'Watch')),
    note,
    base ? el('main', {},
      el('section', {}, el('div', { class: 'cap' }, 'Video'), el('video', { src: fileUrl(`${base}/instagram.mp4`), controls: true, preload: 'metadata', playsinline: true })),
      el('section', {}, el('div', { class: 'cap' }, 'Cover, as the grid shows it'), v.cover ? el('img', { src: fileUrl(v.cover), alt: 'The cover' }) : el('p', {}, 'No cover yet.')),
      el('section', {}, el('div', { class: 'cap' }, 'Caption'),
        v.caption ? el('pre', {}, v.caption.trimEnd()) : el('p', {}, 'No caption yet.'),
        el('div', { class: 'row' }, v.caption && el('button', { onclick: copy }, 'Copy caption'), el('button', { class: 'plain', onclick: () => api('reveal', { id }).catch(tell) }, 'Show the files in Finder')),
        done))
      : el('p', {}, 'There is no finished file for this video yet.')));
  return null;
}
