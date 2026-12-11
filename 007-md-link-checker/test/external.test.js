import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkUrl, checkUrls, classifyResponse } from '../src/external.js';

const res = (status, url, extra = {}) => ({ status, url, headers: new Map(Object.entries(extra)), body: null });
const noSleep = async () => {};

test('HEAD refused (405) falls back to GET', async () => {
  const seen = [];
  const r = await checkUrl('https://x.example', {
    fetchImpl: async (u, { method }) => { seen.push(method); return res(method === 'HEAD' ? 405 : 200, u); },
    sleep: noSleep,
  });
  assert.deepEqual(seen, ['HEAD', 'GET']);
  assert.equal(r.status, 200);
});

test('429 and 5xx are retried with backoff, honouring Retry-After', async () => {
  const waits = [];
  let n = 0;
  const r = await checkUrl('https://x.example', {
    fetchImpl: async (u) => (++n <= 2 ? res(429, u, { 'retry-after': '3' }) : res(200, u)),
    sleep: async (ms) => waits.push(ms),
    retries: 2,
  });
  assert.equal(r.status, 200);
  assert.deepEqual(waits, [3000]);
});

test('timeouts become TIMEOUT errors', async () => {
  const r = await checkUrl('https://slow.example', {
    fetchImpl: (u, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))),
    timeoutMs: 20, retries: 0, method: 'GET',
  });
  assert.equal(r.error.code, 'TIMEOUT');
  assert.equal(classifyResponse(r).severity, 'warning');
});

test('DNS failures are errors and are not retried via GET', async () => {
  const seen = [];
  const r = await checkUrl('https://nope.invalid', {
    fetchImpl: async (u, { method }) => { seen.push(method); throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND' } }); },
    retries: 0,
  });
  assert.deepEqual(seen, ['HEAD']);
  assert.equal(classifyResponse(r).category, 'dns');
});

test('classification of statuses', () => {
  const c = (status, finalUrl) => classifyResponse({ url: 'https://a', status, finalUrl }).category;
  assert.equal(c(200), 'ok');
  assert.equal(c(200, 'https://b'), 'redirect');
  assert.equal(c(404), 'dead');
  assert.equal(c(410), 'dead');
  assert.equal(c(403), 'denied');
  assert.equal(c(429), 'rate-limited');
  assert.equal(c(503), 'server');
  assert.equal(classifyResponse({ opaque: true }).severity, 'ok');
});

test('checkUrls dedupes and respects concurrency', async () => {
  let inFlight = 0;
  let peak = 0;
  const fetchImpl = async (u) => {
    inFlight++; peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 5));
    inFlight--;
    return res(200, u);
  };
  const urls = Array.from({ length: 12 }, (_, i) => `https://h.example/${i % 6}`);
  const out = await checkUrls(urls, { fetchImpl, concurrency: 3 });
  assert.equal(out.size, 6);
  assert.ok(peak <= 3);
});
