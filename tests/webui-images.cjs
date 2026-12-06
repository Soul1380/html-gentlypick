const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { createListener } = require('../app/webui-images.cjs');

test('WebUI route enforces auth, validates input, and returns the extraction result', async () => {
  const token = 'test-token-not-used-in-production';
  const result = {
    source_url: 'https://example.com/article', title: 'Article',
    images: [{ url: 'https://example.com/image.png', alt: 'Figure' }],
  };
  let calls = 0;
  const listener = createListener(token, async (url, limit) => {
    calls++;
    assert.equal(url.href, result.source_url);
    assert.equal(limit, 5);
    return result;
  });
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const base = 'http://127.0.0.1:' + listener.address().port;
  const post = (body, authorization) => fetch(base + '/extract-page-images', {
    method: 'POST', headers: authorization ? { authorization } : {}, body: JSON.stringify(body),
  });
  try {
    assert.equal((await fetch(base + '/api/state')).status, 404);
    assert.equal((await post({ url: result.source_url })).status, 401);
    assert.equal((await post({ url: result.source_url }, 'Bearer wrong')).status, 401);
    assert.equal((await post({ url: 'file:///local' }, 'Bearer ' + token)).status, 400);
    assert.equal((await post({ url: result.source_url, max_images: 21 }, 'Bearer ' + token)).status, 400);
    const good = await post({ url: result.source_url }, 'Bearer ' + token);
    assert.equal(good.status, 200);
    assert.deepEqual(await good.json(), result);
    assert.equal(calls, 1);
  } finally { listener.close(); }
});

test('the production reader refuses loopback and private targets', async () => {
  const token = 'test-token-not-used-in-production';
  const listener = createListener(token);
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  try {
    for (const host of ['127.0.0.1', '192.168.29.1', '169.254.169.254']) {
      const response = await fetch('http://127.0.0.1:' + listener.address().port + '/extract-page-images', {
        method: 'POST', headers: { authorization: 'Bearer ' + token }, body: JSON.stringify({ url: 'http://' + host }),
      });
      assert.equal(response.status, 502);
      assert.match((await response.json()).error, /公网/);
    }
  } finally { listener.close(); }
});
