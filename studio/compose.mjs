// Turns a HyperFrames piece into one page a browser can play without a render.
// The engine mounts each scene file (compositions/*.html) at render time; here the same files are placed inside their
// hosts before the page is sent, so their scripts run as they do in the engine. See studio/public/bridge.js.

const attr = (tag, name) => (tag.match(new RegExp(`\\s${name}="([^"]*)"`)) || [])[1];

/** A scene file as markup for its host. The root id and script names are made unique, so scenes cannot collide. */
export function inlineScene(source, id) {
  const from = source.indexOf('<template>'), to = source.lastIndexOf('</template>');
  if (from < 0 || to < 0) throw new Error(`scene "${id}" has no <template>`);
  const own = `root-${id.replace(/[^\w-]/g, '-')}`;
  return source.slice(from + '<template>'.length, to)
    .replace(/#root\b/g, `#${own}`)
    .replace(/\sid="root"/g, ` id="${own}"`)
    .replace(/<script>([\s\S]*?)<\/script>/g, (_, code) => `<script>(() => {${code}\n})();</script>`);
}

/** index.html with every scene in place. readScene(path) returns the text of a file inside the piece. */
export function compose(index, readScene, bridgeUrl = '/studio/bridge.js') {
  let page = index.replace(/<div\b[^>]*\sdata-composition-src="[^"]*"[^>]*>(?=\s*<\/div>)/g, (host) =>
    host + inlineScene(readScene(attr(host, 'data-composition-src')), attr(host, 'data-composition-id')));
  page = page.replace(/<head>/i, () => '<head>\n<script>window.__timelines = {};</script>'
    + '<style>[data-composition-src] { position: absolute; inset: 0; }</style>');
  const tag = `<script src="${bridgeUrl}"></script>`;
  return page.includes('</body>') ? page.replace(/<\/body>(?![\s\S]*<\/body>)/, () => `${tag}</body>`) : page + tag;
}
