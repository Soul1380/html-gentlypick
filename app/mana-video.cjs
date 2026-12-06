const { runtime } = require('./image-browser.cjs');
const { signal } = require('./task-control.cjs');

function matches(url) {
  return new URL(url).hostname === 'www.manamana.net';
}

async function collect(url, limit, scrollRounds) {
  const browser = await runtime().chromium.launch({ channel: 'msedge' });
  const abort = signal();
  const close = () => browser.close().catch(() => {});
  abort?.addEventListener('abort', close, { once: true });
  try {
    abort?.throwIfAborted();
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    const cards = page.locator('.li_video .title1');
    const detail = /^\/video\/detail(?:\/|$)/i.test(new URL(url).pathname);
    if (!detail) {
      await cards.first().waitFor({ timeout: 18000 });
      for (let i = 0; i < scrollRounds; i++) {
        const count = await cards.count();
        await cards.last().scrollIntoViewIfNeeded();
        await page.waitForFunction(n => document.querySelectorAll('.li_video .title1').length > n, count, { timeout: 3000 }).catch(() => {});
      }
    }

    const items = [];
    const failures = [];
    const count = detail ? 1 : Math.min(await cards.count(), limit);
    for (let i = 0; i < count; i++) {
      abort?.throwIfAborted();
      let work = page;
      try {
        if (!detail) {
          [work] = await Promise.all([page.waitForEvent('popup', { timeout: 10000 }), cards.nth(i).click()]);
        }
        await work.waitForFunction(() => [...document.querySelectorAll('video[src],video source[src]')]
          .some(node => /^https:\/\/video\.manamana\.net\//.test(node.src)), null, { timeout: 25000 });
        if (!matches(work.url())) throw Error('作品页跳出了 MANA');
        const video = await work.evaluate(() => {
          const source = [...document.querySelectorAll('video[src],video source[src]')]
            .find(node => /^https:\/\/video\.manamana\.net\//.test(node.src));
          return {
            title: document.title.split(' - MANA')[0].trim(),
            description: document.querySelector('meta[name=description]')?.content || '',
            mediaUrl: source.src,
          };
        });
        const pageUrl = new URL(work.url());
        pageUrl.hash = '';
        items.push({ ...video, url: pageUrl.href, platform: 'MANA', cover: '', duration: null });
      } catch (error) {
        failures.push(error.message);
      } finally {
        if (work !== page) await work.close().catch(() => {});
      }
    }
    return { items, failures };
  } finally {
    abort?.removeEventListener('abort', close);
    await close();
  }
}

module.exports = { matches, collect };
