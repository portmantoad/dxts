// The request log: what a page sent, so a goal can check the outcome a person wanted rather than one guessed route to
// it.
// Kept per browser context, so popups count. Bodies are cut at 256 KB; the log keeps the last 2,000 requests.
import type { BrowserContext, Page, Request } from 'playwright';

export interface LoggedRequest { method: string; url: string; body?: string; status?: number }

const MAX_BODY = 256 * 1024, MAX_REQUESTS = 2000;
const logs = new WeakMap<BrowserContext, LoggedRequest[]>();

export function logRequests(context: BrowserContext): LoggedRequest[] {
  const have = logs.get(context);
  if (have) return have;
  const log: LoggedRequest[] = [], byRequest = new WeakMap<Request, LoggedRequest>();
  context.on('request', (r) => {
    let body: string | null = null;
    try { body = r.postData(); } catch { /* a binary body: kept out */ }
    const e: LoggedRequest = { method: r.method(), url: r.url(), ...(body ? { body: body.slice(0, MAX_BODY) } : {}) };
    byRequest.set(r, e);
    log.push(e);
    if (log.length > MAX_REQUESTS) log.shift();
  });
  context.on('response', (res) => { const e = byRequest.get(res.request()); if (e) e.status = res.status(); });
  context.on('requestfailed', (r) => { const e = byRequest.get(r); if (e) e.status = 0; });
  logs.set(context, log);
  return log;
}

export const requestsOf = (page: Page): LoggedRequest[] | undefined => logs.get(page.context());

// Body patterns are case-insensitive. A request still waiting for its answer doesn't count yet: the next check sees it.
export function matchRequest(log: LoggedRequest[], c: { request: string; method?: string; body?: string | string[]; status?: number }): LoggedRequest | undefined {
  const url = new RegExp(c.request), bodies = (Array.isArray(c.body) ? c.body : c.body ? [c.body] : []).map((b) => new RegExp(b, 'i'));
  return log.find((e) => url.test(e.url) && (!c.method || e.method.toUpperCase() === c.method.toUpperCase())
    && bodies.every((b) => b.test(e.body ?? ''))
    && (c.status !== undefined ? e.status === c.status : e.status !== undefined && e.status > 0 && e.status < 400));
}

export function whyNot(log: LoggedRequest[], c: { request: string; method?: string; body?: string | string[]; status?: number }): string {
  const url = new RegExp(c.request), bodies = Array.isArray(c.body) ? c.body : c.body ? [c.body] : [];
  const sent = log.filter((e) => url.test(e.url) && (!c.method || e.method.toUpperCase() === c.method.toUpperCase()));
  if (!sent.length) return `nothing was sent to ${c.request}`;
  const scored = sent.map((e) => ({ e, missing: bodies.filter((b) => !new RegExp(b, 'i').test(e.body ?? '')) }));
  const best = scored.reduce((a, b) => (b.missing.length <= a.missing.length ? b : a));
  const status = c.status !== undefined ? (best.e.status === c.status ? '' : `answered ${best.e.status ?? 'nothing yet'}`)
    : best.e.status !== undefined && best.e.status > 0 && best.e.status < 400 ? '' : `answered ${best.e.status ?? 'nothing yet'}`;
  return [best.missing.length ? `the closest of ${sent.length} sent to ${c.request} lacked ${best.missing.map((m) => `"${m}"`).join(', ')}` : '',
    status ? `it was ${status}` : ''].filter(Boolean).join('; ') || `a request to ${c.request} matched`;
}
