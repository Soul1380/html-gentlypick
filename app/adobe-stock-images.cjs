const { parse, decode } = require('./extraction.cjs');

function matches(value) {
  return new URL(value).hostname === 'stock.adobe.com';
}

function searchUrl(value, query) {
  const url = new URL(value);
  const region = url.pathname.match(/^\/([a-z]{2}(?:_[a-z]{2})?)(?:\/|$)/i)?.[1];
  url.pathname = (region ? '/' + region : '') + '/search';
  url.searchParams.set('k', query);
  return url.href;
}

function assets(html, pageUrl) {
  const found = new Map();
  function visit(node, anchor) {
    if (typeof node === 'string') return;
    const attrs = node.attrs;
    if (node.tag === 'a') {
      anchor = undefined;
      try {
        const url = new URL(decode(attrs.href || ''), pageUrl);
        if (url.protocol === 'https:' && matches(url.href) &&
            /\/(?:images|stock-photo)\/.+\/\d+\/?$/i.test(url.pathname)) {
          url.search = '';
          url.hash = '';
          anchor = url.href;
        }
      } catch {}
    }
    if (node.tag === 'img' && anchor && !found.has(anchor)) {
      const source = attrs['data-collected-current-src'] || attrs['data-src'] || attrs.src;
      if (source) {
        try {
          const image = new URL(decode(source), pageUrl);
          if (image.protocol === 'https:' && !image.username && !image.password &&
              /(^|\.)(ftcdn\.net|adobe\.com)$/i.test(image.hostname)) {
            const title = (attrs.alt || 'Adobe Stock 素材').slice(0, 300);
            found.set(anchor, { url: anchor, title, directImages: [{ url: image.href, alt: title }] });
          }
        } catch {}
      }
    }
    for (const child of node.children) visit(child, anchor);
  }
  visit(parse(html));
  return [...found.values()];
}

async function results(source, query, read) {
  const requested = new URL(source);
  const keyword = requested.searchParams.get('k')?.trim() || query?.trim();
  if (!keyword) throw Error('Adobe Stock 搜索缺少关键词 k');
  let page = await read(requested.searchParams.get('k')?.trim() ? requested.href : searchUrl(source, keyword));
  const isResult = url => matches(url) && /\/search\/?$/i.test(new URL(url).pathname) &&
    new URL(url).searchParams.get('k')?.trim() === keyword;
  if (!isResult(page.url)) {
    if (!matches(page.url)) throw Error('Adobe Stock 跳转到登录页或站外，未将该页视为搜索结果');
    page = await read(searchUrl(page.url, keyword));
  }
  if (!isResult(page.url)) throw Error('Adobe Stock 地区跳转后未保留搜索关键词');
  return { url: page.url, candidates: page.snapshots.flatMap(html => assets(html, page.url)) };
}

module.exports = { matches, results };
