// @ts-check
/**
 * Fetching from the public price sources (Yahoo, the Moscow Exchange, FRED): a time limit, a browser-like
 * User-Agent (Yahoo refuses empty ones), and one retry after a "too many requests". Nothing about the user is
 * ever sent - only the symbols asked for.
 *
 * A site that still says "too many requests" (429) is left alone for a while (the user, 24 Nov 2026: "add the
 * pause"): 5 minutes, then twice as long each time it says it again, up to an hour; back to 5 minutes once a
 * request to it works. While paused, a request to it fails at once (status 429, `paused`) without asking - so
 * the app doesn't keep the block going by asking every 30 seconds. All of Yahoo's addresses count as one site.
 *
 * Tests replace the fetcher with `set_fetcher` (never the network in a test).
 */

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

/** @typedef {(url: string, init?: RequestInit) => Promise<Response>} Fetcher */

const g = /** @type {any} */ (globalThis);
/** @type {Fetcher} */
let fetcher = (url, init) => {
	// never the network in a test (node --test sets NODE_TEST_CONTEXT): a test that gets here forgot a stand-in
	if (process.env.NODE_TEST_CONTEXT) return Promise.reject(Object.assign(new Error(`no network in tests: ${url}`), { status: 599 }));
	return g.fetch(url, init);
};

/** @param {Fetcher} f */
export function set_fetcher(f) {
	fetcher = f;
}

const PAUSE_FIRST_MS = 5 * 60_000;
const PAUSE_MAX_MS = 60 * 60_000;
/** @type {Map<string, { until: number, next_ms: number, since: number }>} site -> its pause (on globalThis: hot reloads) */
const pauses = g.__tdv_http_pauses || (g.__tdv_http_pauses = new Map());
/** @type {Set<(paused: { site: string, until: number }[]) => void>} */
const pause_listeners = g.__tdv_http_pause_listeners || (g.__tdv_http_pause_listeners = new Set());
/** @type {() => number} */
let clock = () => Date.now();

/** (tests) @param {() => number} f */
export function set_clock(f) {
	clock = f;
}

/** The site a URL is on: every Yahoo address is "yahoo.com". @param {string} url */
export function site_of(url) {
	const host = new URL(url).hostname;
	return /(^|\.)yahoo\.com$/.test(host) ? 'yahoo.com' : host;
}

/** The sites paused now (the status bar shows Yahoo's). @param {number} [now] */
export function paused_sites(now = clock()) {
	return [...pauses].filter(([, p]) => p.until > now).map(([site, p]) => ({ site, until: p.until, since: p.since }));
}

/** Told when a pause starts or a site works again. @param {(paused: { site: string, until: number }[]) => void} fn */
export function on_pause_change(fn) {
	pause_listeners.add(fn);
	return () => pause_listeners.delete(fn);
}

const tell = () => {
	const list = paused_sites();
	for (const fn of pause_listeners) fn(list);
};

/** @param {string} site */
function refused(site) {
	const now = clock();
	const was = pauses.get(site);
	const ms = was ? was.next_ms : PAUSE_FIRST_MS;
	pauses.set(site, { until: now + ms, next_ms: Math.min(PAUSE_MAX_MS, ms * 2), since: was?.since ?? now });
	console.warn(`${site} said too many requests: left alone for ${Math.round(ms / 60_000)} min`);
	tell();
}

/** @param {string} site */
function worked(site) {
	if (!pauses.delete(site)) return;
	tell();
}

/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {string} url
 * @param {{ timeout_ms?: number, text?: boolean, raw?: boolean, method?: string, body?: string, headers?: Record<string, string>, retry_ms?: number }} [o]
 *   raw: the Response itself, whatever its status (for its cookies); body: sent as JSON; retry_ms: the wait
 *   before the one retry after a 429 (2 s)
 * @returns {Promise<any>} the JSON (or text), or throws with the status
 */
export async function get(url, o = {}) {
	const site = site_of(url);
	const pause = pauses.get(site);
	if (pause && clock() < pause.until) {
		const at = new Date(pause.until).toISOString().slice(11, 16);
		throw Object.assign(new Error(`${site} is paused until ${at} UTC (it said too many requests)`), { status: 429, paused: true });
	}
	for (let attempt = 0; attempt < 2; attempt++) {
		const res = await fetcher(url, {
			method: o.method || 'GET',
			headers: { 'User-Agent': UA, Accept: o.text ? 'text/csv,text/plain,*/*' : 'application/json', ...(o.body ? { 'Content-Type': 'application/json' } : {}), ...(o.headers || {}) },
			...(o.body ? { body: o.body } : {}),
			signal: AbortSignal.timeout(o.timeout_ms ?? 15000)
		});
		if (res.status === 429 && attempt === 0) {
			await sleep(o.retry_ms ?? 2000);
			continue;
		}
		if (res.status === 429) refused(site);
		else if (res.ok || o.raw) worked(site);
		if (o.raw && res.status !== 429) return res;
		if (!res.ok) {
			const err = /** @type {any} */ (new Error(`${res.status} from ${new URL(url).host}`));
			err.status = res.status;
			try {
				err.body = await res.text();
			} catch {
				err.body = '';
			}
			throw err;
		}
		return o.text ? res.text() : res.json();
	}
	throw new Error('unreachable');
}
