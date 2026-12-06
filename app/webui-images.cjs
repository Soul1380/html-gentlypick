const http = require('node:http');
const https = require('node:https');
const { Resolver, lookup } = require('node:dns').promises;
const net = require('node:net');
const { timingSafeEqual } = require('node:crypto');
const { extract } = require('./extraction.cjs');

const endpoint = 'http://192.168.29.1:11436/extract-page-images';
const blocked = new net.BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) blocked.addSubnet(address, bits);

function pageUrl(value, base) {
  const url = new URL(value, base);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.port || url.hostname.startsWith('[')) throw Error('仅支持公开 HTTP(S) 网页地址');
  return url;
}

async function publicAddress(url, signal) {
  const resolver = new Resolver({ timeout: 2500, tries: 2 });
  const cancel = () => resolver.cancel();
  signal.throwIfAborted();
  signal.addEventListener('abort', cancel, { once: true });
  let address;
  try {
    address = net.isIPv4(url.hostname) ? url.hostname : (await resolver.resolve4(url.hostname))[0];
  } finally {
    signal.removeEventListener('abort', cancel);
  }
  signal.throwIfAborted();
  if (!address || blocked.check(address)) throw Error('网页地址必须指向公网');
  return address;
}

async function readPage(url, signal) {
  const address = await publicAddress(url, signal);
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const request = transport.get(url, {
      signal, family: 4, agent: false,
      lookup: (_hostname, _options, callback) => callback(null, address, 4),
      headers: { Accept: 'text/html, application/xhtml+xml, text/plain', 'User-Agent': 'GentlyPick/1.0' },
    }, resolve);
    request.on('error', reject);
  });
}

async function pageImages(url, limit) {
  const signal = AbortSignal.timeout(15000);
  for (let hop = 0; hop <= 5; hop++) {
    const response = await readPage(url, signal);
    try {
      if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
        url = pageUrl(response.headers.location, url);
        continue;
      }
      if (response.statusCode !== 200) throw Error('网页访问失败：HTTP ' + response.statusCode);
      const type = response.headers['content-type'] || '';
      if (!/^(text\/(html|plain)|application\/xhtml\+xml)(?:;|$)/i.test(type)) throw Error('网页内容类型不受支持');
      const chunks = [];
      let size = 0;
      for await (const chunk of response) {
        size += chunk.length;
        if (size > 2 * 1024 * 1024) throw Error('网页超过 2 MB');
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks);
      const charset = type.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1] ||
        bytes.subarray(0, 2048).toString('ascii').match(/charset\s*=\s*["']?([\w-]+)/i)?.[1];
      let html;
      try { html = new TextDecoder(charset || 'utf-8').decode(bytes); }
      catch { html = bytes.toString('utf8'); }
      const result = /^text\/plain/i.test(type) ? { title: url.hostname, images: [] } : extract(html, url.href);
      const images = result.images.filter(image => {
        try { pageUrl(image.url); return true; } catch { return false; }
      });
      return { source_url: url.href, title: result.title, images: images.slice(0, limit) };
    } finally {
      response.destroy();
    }
  }
  throw Error('网页重定向次数过多');
}

function createListener(token, extractImages = pageImages, submitImageTask, submitVideoTask) {
  let active = 0;
  const listener = http.createServer({ requestTimeout: 10000, headersTimeout: 5000 }, async (req, res) => {
    const send = (status, payload) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(payload));
    };
    const imageTask = req.url === '/create-image-task' ? submitImageTask : undefined;
    const videoTask = req.url === '/create-video-task' ? submitVideoTask : undefined;
    const submitting = imageTask || videoTask;
    if (req.method !== 'POST' || (!submitting && req.url !== '/extract-page-images')) return send(404, { error: '接口不存在' });
    const expected = Buffer.from('Bearer ' + (typeof token === 'function' ? token() : token));
    const actual = Buffer.from(req.headers.authorization || '');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return send(401, { error: '接入令牌无效' });
    if (active >= 4) return send(429, { error: '网页读取繁忙，请稍后重试' });
    active++;
    try {
      let input;
      let url;
      let limit;
      let taskOptions;
      try {
        const chunks = [];
        let bytes = 0;
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
          bytes += chunk.length;
          if (bytes > 8192) {
            res.setHeader('Connection', 'close');
            return send(413, { error: '请求内容超过 8 KB' });
          }
          chunks.push(chunk);
        }
        input = JSON.parse(Buffer.concat(chunks));
        if (typeof input?.url !== 'string') throw Error('请提供网页 URL');
        url = pageUrl(input.url);
        if (videoTask) {
          const { mode = 'url', max_videos = 1, height = 1080, query = '' } = input;
          if (!['url', 'search'].includes(mode)) throw Error('mode 必须为 url 或 search');
          if (!Number.isInteger(max_videos) || max_videos < 1 || max_videos > 30) throw Error('max_videos 必须为 1 至 30 的整数');
          if (![360, 480, 720, 1080].includes(height)) throw Error('height 必须为 360、480、720 或 1080');
          if (mode === 'search' && (typeof query !== 'string' || !query.trim() || query.length > 500)) throw Error('搜索模式需要填写最多 500 字的 query');
          taskOptions = { mode, maxVideos: max_videos, height, query };
        } else if (imageTask) {
          const { max_details, scroll_rounds = 1, max_images = 5 } = input;
          const baiduWeb = ['baidu.com', 'www.baidu.com'].includes(url.hostname);
          const baiduSearchPage = baiduWeb && /^\/s\/?$/.test(url.pathname);
          const query = typeof input.query === 'string' && input.query.trim()
            ? input.query : (baiduSearchPage ? url.searchParams.get('wd') || '' : input.query ?? '');
          const stockSearch = url.hostname === 'stock.adobe.com' && typeof query === 'string' && query.trim();
          const baiduHomepage = baiduWeb && url.pathname === '/';
          const baiduImageSearch = (baiduHomepage || baiduSearchPage || url.hostname === 'image.baidu.com') &&
            typeof query === 'string' && query.trim() && !url.searchParams.get('word');
          if (baiduWeb && baiduImageSearch) url = new URL('https://image.baidu.com/');
          const mode = baiduImageSearch ? 'search' : (input.mode ?? (stockSearch ? 'search' : 'url'));
          if (!['url', 'search'].includes(mode)) throw Error('mode 必须为 url 或 search');
          if (mode === 'search' && (typeof query !== 'string' || !query.trim() || query.length > 500)) throw Error('搜索模式需要填写最多 500 字的 query');
          const maxDetails = max_details === undefined ? max_images : max_details;
          const maximum = max_details === undefined ? 20 : 100;
          if (!Number.isInteger(maxDetails) || maxDetails < 1 || maxDetails > maximum) {
            throw Error(max_details === undefined ? 'max_images 必须为 1 至 20 的整数' : 'max_details 必须为 1 至 100 的整数');
          }
          if (!Number.isInteger(scroll_rounds) || scroll_rounds < 0 || scroll_rounds > 10) throw Error('scroll_rounds 必须为 0 至 10 的整数');
          taskOptions = { mode, query, maxDetails, scrollRounds: scroll_rounds };
        } else {
          limit = input.max_images ?? 5;
          if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw Error('max_images 必须为 1 至 20 的整数');
        }
      } catch (error) {
        return send(400, { error: error.message });
      }
      try {
        if (submitting) {
          if (imageTask && ['stock.adobe.com', 'image.baidu.com'].includes(url.hostname)) {
            const addresses = await lookup(url.hostname, { family: 4, all: true });
            if (!addresses.length || addresses.some(({ address }) => blocked.check(address))) {
              throw Error('网页地址必须指向公网');
            }
          } else {
            await publicAddress(url, AbortSignal.timeout(5000));
          }
          const taskId = await submitting(url, taskOptions);
          const message = videoTask
            ? '视频摘录任务已提交。下载完成后，在轻摘的摘录档案中打开视频分析，选择分析设置并导出。'
            : '任务已提交，请在轻摘里查看';
          return send(202, { task_id: taskId, message });
        }
        return send(200, await extractImages(url, limit));
      }
      catch (error) {
        return send(error.name === 'TimeoutError' || error.name === 'AbortError' ? 504 : 502,
          { error: error.code ? '无法连接来源网页' : error.message });
      }
    } finally {
      active--;
    }
  });
  listener.setTimeout(20000);
  return listener;
}

module.exports = { endpoint, createListener };
