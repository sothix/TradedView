// @ts-check
/**
 * London's company announcements (RNS, and the other services companies use - DEC's go out on GlobeNewswire),
 * read from Investegate's pages (the user, 24 Nov 2026: "london rns feeds?"; the London Stock Exchange's own
 * data service refuses automated requests - "Request blocked", checked 24 Nov 2026). Investegate is a website:
 * asked politely, at most a few pages a day a symbol (server/rns.js). Its times are UK time.
 *
 * The parsers are pure (tested with what Investegate showed for SEIT and DEC, 24 Nov 2026):
 *  - parse_list: a company page -> its announcements (newest first)
 *  - parse_body: an announcement page -> its text (after Investegate's own AI summary, which is not used)
 *  - parse_dividend: a declaration -> amount, ex-date, record date, payment date - whatever it states
 *  - parse_results_date: a "Notice of Results" -> the day the results come out
 */
import { get } from './http.js';

const BASE = 'https://www.investegate.co.uk';
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MON = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
/** "26 March 2026", "June 30, 2026", "30/06/2026" (UK order) */
const DATE = new RegExp(`(\\d{1,2})(?:st|nd|rd|th)?\\s+${MON}\\s+(\\d{4})|${MON}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})|\\b(\\d{1,2})/(\\d{1,2})/(\\d{4})\\b`, 'i');

/** @param {string} s */
const month_of = (s) => MONTHS.findIndex((m) => m.startsWith(s.toLowerCase().slice(0, 3)));

/** A date in text -> "YYYY-MM-DD", or null. @param {string} s */
export function date_in(s) {
	const m = DATE.exec(s);
	if (!m) return null;
	let y, mo, d;
	if (m[1]) [d, mo, y] = [Number(m[1]), month_of(m[2]), Number(m[3])];
	else if (m[4]) [mo, d, y] = [month_of(m[4]), Number(m[5]), Number(m[6])];
	else [d, mo, y] = [Number(m[7]), Number(m[8]) - 1, Number(m[9])];
	if (mo < 0 || d < 1 || d > 31) return null;
	return `${y}-${String(mo + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** The first date within `reach` characters after a word. @param {string} text @param {RegExp} word @param {number} [reach] */
function date_after(text, word, reach = 120) {
	const w = new RegExp(word.source, 'gi');
	let m;
	while ((m = w.exec(text))) {
		const d = date_in(text.slice(m.index + m[0].length, m.index + m[0].length + reach));
		if (d) return d;
	}
	return null;
}

/** UK local time -> unix seconds (summer time included). @param {number} y @param {number} mo 0-11 @param {number} d @param {number} h @param {number} min */
export function uk_time(y, mo, d, h, min) {
	const guess = Date.UTC(y, mo, d, h, min);
	const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(guess)).map((p) => [p.type, p.value]));
	const as_local = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
	return (guess - (as_local - guess)) / 1000;
}

/** @param {string} s */
const plain = (s) =>
	s
		.replace(/<script[\s\S]*?<\/script>/gi, ' ')
		.replace(/<style[\s\S]*?<\/style>/gi, ' ')
		.replace(/<br\s*\/?>|<\/p>|<\/tr>|<\/div>/gi, '\n')
		.replace(/<[^>]+>/g, ' ')
		.replace(/&nbsp;|&#160;/g, ' ')
		.replace(/&amp;/g, '&')
		.replace(/&#0?39;|&rsquo;|&#8217;/g, "'")
		.replace(/&quot;|&ldquo;|&rdquo;|&#822[01];/g, '"')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/[ \t]+/g, ' ')
		// a raised "th" comes out as "5 th , 2026" (DEC's notices): "5th, 2026"
		.replace(/(\d) ?(st|nd|rd|th) ?,/gi, '$1$2,')
		.replace(/(\d) (st|nd|rd|th)\b/gi, '$1$2');

/**
 * A company page -> its announcements, newest first: { id, time (unix s), headline, url, provider }.
 * @param {string} html
 */
export function parse_list(html) {
	/** @type {{ id: string, time: number, headline: string, url: string, provider: string }[]} */
	const out = [];
	for (const row of html.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
		const a = /href="(https:\/\/www\.investegate\.co\.uk\/announcement\/([a-z]+)\/[^"]*?\/(\d+))"[^>]*>([\s\S]*?)<\/a>/i.exec(row);
		if (!a) continue;
		const text = plain(row).replace(/\s+/g, ' ').trim();
		const t = /(\d{1,2}) ([A-Za-z]{3}) (\d{4}) (\d{1,2}):(\d{2}) (AM|PM)/.exec(text);
		if (!t) continue;
		const h = (Number(t[4]) % 12) + (t[6] === 'PM' ? 12 : 0);
		out.push({ id: a[3], time: uk_time(Number(t[3]), month_of(t[2]), Number(t[1]), h, Number(t[5])), headline: plain(a[4]).replace(/\s+/g, ' ').trim(), url: a[1], provider: a[2].toUpperCase() });
	}
	return out;
}

/** An announcement page -> its text, without Investegate's AI summary or its page. @param {string} html */
export function parse_body(html) {
	let text = plain(html).replace(/\n\s*\n+/g, '\n').replace(/ ?\n ?/g, '\n');
	const start = text.indexOf('Disclaimer*');
	if (start >= 0) text = text.slice(start + 'Disclaimer*'.length);
	const end = text.search(/\n(?:This information is provided by|Investegate (?:is|announcements)|Recent announcements)/);
	if (end > 0) text = text.slice(0, end);
	// whole (a full results announcement can be 200k characters - Claude reads it all, rns_reader.js); 400k at most
	return text.trim().slice(0, 400000);
}

/**
 * A dividend declaration -> what it states (null when it states no amount and no date).
 * amount: in the main currency (pence -> pounds, cents -> dollars) with `currency`.
 * @param {string} text
 * @returns {{ amount: number | null, currency: string | null, ex_date: string | null, record_date: string | null, pay_date: string | null } | null}
 */
export function parse_dividend(text) {
	const t = text.replace(/\s+/g, ' ');
	/** @type {[RegExp, string, number][]} */
	const units = [
		[/(\d+(?:\.\d+)?)\s*(?:pence|p)\s+(?:per|a)\b/i, 'GBP', 100],
		[/(\d+(?:\.\d+)?)\s*(?:US\s?)?cents?\s+(?:per|a)\b/i, 'USD', 100],
		[/£\s?(\d+(?:\.\d+)?)\s+(?:per|a)\b/i, 'GBP', 1],
		[/(?:US\s?\$|\$|USD\s?)(\d+(?:\.\d+)?)\s+(?:per|a)\b/i, 'USD', 1],
		[/€\s?(\d+(?:\.\d+)?)\s+(?:per|a)\b/i, 'EUR', 1]
	];
	/** @type {{ at: number, amount: number, currency: string } | null} */
	let first = null;
	for (const [re, currency, div] of units) {
		const m = re.exec(t);
		if (m && (!first || m.index < first.at)) first = { at: m.index, amount: Math.round((Number(m[1]) / div) * 1e8) / 1e8, currency };
	}
	const out = {
		amount: first?.amount ?? null,
		currency: first?.currency ?? null,
		ex_date: date_after(t, /ex[- ]?dividend(?: date)?/),
		record_date: date_after(t, /record date|on the (?:share )?register|register (?:of members )?(?:on|at|as at)/),
		pay_date: date_after(t, /(?:will be |to be |is )?paid|payable|payment date|will pay/, 90)
	};
	return out.amount == null && !out.ex_date && !out.pay_date ? null : out;
}

/**
 * A "Notice of Results" -> the day the results come out ("will announce its interim results for the six months
 * ended 30 September 2026 on 9 December 2026" -> 2026-12-09: the date after "on", not the period's end).
 * @param {string} text
 */
export function parse_results_date(text) {
	const t = text.replace(/\s+/g, ' ');
	const m = new RegExp(`results[^.]{0,220}?\\bon\\s+(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day,?\\s+)?(?:the\\s+)?((?:\\d{1,2}(?:st|nd|rd|th)?\\s+${MON}\\s+\\d{4})|(?:${MON}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}))`, 'i').exec(t);
	return m ? date_in(m[1]) : null;
}

/** What kind of announcement a headline is. @param {string} h */
export function kind_of(h) {
	if (/exchange rate|reinvestment|drip\b|currency election|scrip/i.test(h)) return 'other';
	if (/dividend (declaration|announcement)|declaration of (?:an? )?(?:interim |final |special |quarterly )?dividend|(?:interim|final|special|quarterly) dividend\b|dividend declared/i.test(h)) return 'dividend';
	if (/notice of .*results|results? (?:date|timing)|date of .*results/i.test(h)) return 'results_notice';
	// a company's own results - not a webinar about them, nor a mine's drilling / assay results (THX, 25 Nov 2026)
	if (
		/\bresults\b/i.test(h) &&
		!/result(s)? of (?:the )?(?:agm|annual general|general|court|meeting|tender|placing|offer|retail)|analysis|webcast|webinar|investor meet|presentation|conference call|\bexploration\b|drill|assay|sampling|metallurg|test ?work|trial|clinical|study|resource|reserve|geophysic|soil|trench|intercept/i.test(h)
	)
		return 'results';
	return 'other';
}

/** A company's announcements page (1 = the newest). @param {string} code its London ticker @param {number} [page] */
export async function list(code, page = 1) {
	const html = await get(`${BASE}/company/${encodeURIComponent(code)}${page > 1 ? `?page=${page}` : ''}`, { text: true, headers: { Accept: 'text/html' } });
	return parse_list(String(html));
}

/** One announcement's text. @param {string} url */
export async function announcement(url) {
	if (!url.startsWith(`${BASE}/announcement/`)) throw new Error('Not an Investegate announcement');
	return parse_body(String(await get(url, { text: true, headers: { Accept: 'text/html' } })));
}
