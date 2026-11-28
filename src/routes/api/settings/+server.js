import db from '$lib/server/db';
import { api, body_of, bad } from '$lib/server/api';
import { set_setting, get_settings, clean_split } from '$lib/server/settings';
import { clean_chart_setting } from '$lib/server/chart_setting';

/** What a page may change this way (the rest have their own screens and checks). */
const PAGE_SETTINGS = ['chart', 'right_panel', 'watch_split', 'time_zone'];

/** { key, value } */
export const POST = api(async ({ request }) => {
	const b = await body_of(request);
	if (!PAGE_SETTINGS.includes(b.key)) throw bad(`${b.key} can't be changed here`);
	if (b.key === 'chart') set_setting(db, 'chart', clean_chart_setting(b.value));
	else if (b.key === 'watch_split') set_setting(db, 'watch_split', clean_split(b.value));
	else if (b.key === 'right_panel') set_setting(db, 'right_panel', ['watchlist', 'alerts', 'news', 'details', ''].includes(b.value) ? b.value : 'watchlist');
	else if (b.key === 'time_zone') {
		try {
			new Intl.DateTimeFormat('en', { timeZone: String(b.value) });
		} catch {
			throw bad('Not a time zone');
		}
		set_setting(db, 'time_zone', String(b.value));
	}
	return { settings: get_settings(db) };
});
