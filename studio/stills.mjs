// Small pictures of a live film, one per scene, made in the background by one headless Chrome and kept in the piece's
// .studio folder until the film changes.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

export function createStills(root, { idle = 20000 } = {}) {
  let browser = null, page = null, showing = null, queue = Promise.resolve(), timer = null;

  const stop = async () => {
    clearTimeout(timer);
    const b = browser; browser = page = showing = null;
    if (b) await b.close().catch(() => {});
  };
  async function open(id, version, port) {
    const key = `${id}@${version}`;
    if (showing === key) return;
    if (!browser) {
      browser = await require('puppeteer-core').launch({ executablePath: require('../tools/chrome.js'), headless: true, args: ['--mute-audio'] });
      page = await browser.newPage();
      await page.setViewport({ width: 1080, height: 1920, deviceScaleFactor: 0.25 });
    }
    showing = null;
    await page.goto(`http://127.0.0.1:${port}/files/${id.split('/').map(encodeURIComponent).join('/')}/index.html`, { waitUntil: 'load', timeout: 20000 });
    await page.evaluate(() => window.studio.ready);
    showing = key;
  }

  /** The path of a picture of a scene at one time. Pictures of older versions are cleared. */
  function still(id, version, time, port) {
    const dir = path.join(root, id, '.studio', 'stills');
    return picture(id, version, time, port, path.join(dir, `${version}-${Math.round(time * 1000)}.jpg`), `${version}-`);
  }
  /** The frame a note was written on. It is kept after the film changes, to compare with. */
  function note(id, version, time, noteId, port) {
    return picture(id, version, time, port, path.join(root, id, '.studio', 'notes', `${noteId}.jpg`));
  }
  function picture(id, version, time, port, file, keep) {
    const dir = path.dirname(file);
    const make = async () => {
      if (fs.existsSync(file)) return file;
      clearTimeout(timer);
      try {
        await open(id, version, port);
        await page.evaluate((t) => { window.studio.seek(t); return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); }, time);
        const shot = await page.screenshot({ type: 'jpeg', quality: 82 });
        fs.mkdirSync(dir, { recursive: true });
        if (keep) for (const old of fs.readdirSync(dir)) if (!old.startsWith(keep)) fs.unlinkSync(path.join(dir, old));
        fs.writeFileSync(file, shot);
        return file;
      } catch (e) { await stop(); throw e; } finally { timer = setTimeout(stop, idle); timer.unref(); }
    };
    return fs.existsSync(file) ? Promise.resolve(file) : (queue = queue.catch(() => {}).then(make));
  }
  return { still, note, stop };
}
