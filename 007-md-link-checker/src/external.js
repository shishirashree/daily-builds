// Checking http(s) URLs: one request per unique URL, limited concurrency, HEAD first with a GET
// fallback (plenty of servers answer HEAD with 403/404/405 but serve GET fine), retries with
// backoff for rate limits and flaky servers, and a classification of what each outcome means.

const sleepFor = (ms) => new Promise((r) => setTimeout(r, ms));

/** What a URL check outcome means for the docs: ok, a warning to look at, or a broken link. */
export function classifyResponse(r, { timeoutMs = 10000 } = {}) {
  if (r.opaque) return { severity: 'ok', category: 'reachable', message: 'server responded (browser cannot see the status code)' };
  if (r.error) {
    const code = r.error.code;
    if (code === 'TIMEOUT') return { severity: 'warning', category: 'timeout', message: `no response within ${Math.round(timeoutMs / 1000)}s` };
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return { severity: 'error', category: 'dns', message: 'domain does not resolve (typo, or the domain has lapsed)' };
    if (code === 'ECONNREFUSED') return { severity: 'error', category: 'refused', message: 'connection refused' };
    if (code === 'ECONNRESET') return { severity: 'warning', category: 'network', message: 'connection reset by the server' };
    if (/CERT|SSL|TLS/i.test(code ?? '') || /certificate/i.test(r.error.message ?? '')) {
      return { severity: 'error', category: 'tls', message: `TLS certificate problem (${code ?? r.error.message})` };
    }
    if (code === 'BROWSER_UNREACHABLE') return { severity: 'warning', category: 'network', message: 'could not reach it from this browser (offline, blocked, or the host is down)' };
    return { severity: 'error', category: 'network', message: `request failed: ${code ?? r.error.message}` };
  }
  const s = r.status;
  const moved = r.finalUrl && r.finalUrl !== r.url ? ` (redirects to ${r.finalUrl})` : '';
  if (s >= 200 && s < 300) return { severity: 'ok', category: moved ? 'redirect' : 'ok', message: `HTTP ${s}${moved}`, redirect: moved ? r.finalUrl : undefined };
  if (s === 404 || s === 410) return { severity: 'error', category: 'dead', message: `HTTP ${s} — page not found${moved}` };
  if (s === 401 || s === 403) return { severity: 'warning', category: 'denied', message: `HTTP ${s} — needs a login or blocks automated checks; open it by hand` };
  if (s === 429) return { severity: 'warning', category: 'rate-limited', message: 'HTTP 429 — rate limited, try again later or lower --concurrency' };
  if (s >= 500) return { severity: 'error', category: 'server', message: `HTTP ${s} — server error (persisted after retries)` };
  if (s >= 300 && s < 400) return { severity: 'warning', category: 'redirect', message: `HTTP ${s} redirect without a usable Location` };
  return { severity: 'error', category: 'http', message: `HTTP ${s}` };
}

const RETRYABLE = (r) => (r.error && ['TIMEOUT', 'ECONNRESET', 'EAI_AGAIN'].includes(r.error.code)) || r.status === 429 || r.status >= 500;

function errorInfo(err) {
  if (err?.name === 'AbortError' || err?.name === 'TimeoutError') return { code: 'TIMEOUT', message: 'timed out' };
  const cause = err?.cause;
  const code = [cause?.code, err?.code].find((c) => typeof c === 'string' && c);
  const message = [cause?.message, err?.message].find((m) => typeof m === 'string' && m) ?? String(err);
  return { code, message };
}

/** One HTTP request with a timeout. Never throws: returns { status, finalUrl, retryAfter } or { error }. */
async function request(fetchImpl, url, method, timeoutMs, headers) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { method, redirect: 'follow', signal: ctrl.signal, headers });
    try { await res.body?.cancel?.(); } catch { /* body already consumed or not cancellable */ }
    if (res.type === 'opaque') return { url, opaque: true, status: 0 };
    const ra = Number(res.headers?.get?.('retry-after'));
    return { url, status: res.status, finalUrl: res.url || url, retryAfter: Number.isFinite(ra) ? ra : undefined };
  } catch (err) {
    return { url, error: errorInfo(err) };
  } finally {
    clearTimeout(timer);
  }
}

/** HEAD, then GET when HEAD is refused or errors; retries transient failures. */
export async function checkUrl(url, { fetchImpl = globalThis.fetch, timeoutMs = 10000, retries = 2, headers, sleep = sleepFor, method } = {}) {
  let r;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (method) r = await request(fetchImpl, url, method, timeoutMs, headers);
    else {
      r = await request(fetchImpl, url, 'HEAD', timeoutMs, headers);
      if (r.error ? r.error.code !== 'ENOTFOUND' : r.status >= 400) {
        r = await request(fetchImpl, url, 'GET', timeoutMs, headers);
      }
    }
    if (!RETRYABLE(r) || attempt === retries) break;
    const wait = r.retryAfter !== undefined ? Math.min(r.retryAfter, 10) * 1000 : 500 * 2 ** attempt;
    await sleep(wait);
  }
  return r;
}

/** Check many URLs with at most `concurrency` in flight. Returns Map url -> classified result. */
export async function checkUrls(urls, opts = {}) {
  const { concurrency = 8, onResult } = opts;
  const unique = [...new Set(urls)];
  const results = new Map();
  let next = 0;
  async function worker() {
    while (next < unique.length) {
      const url = unique[next++];
      const raw = await checkUrl(url, opts);
      const verdict = { ...classifyResponse(raw, opts), status: raw.status };
      results.set(url, verdict);
      onResult?.(url, verdict, results.size, unique.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, unique.length) }, worker));
  return results;
}
