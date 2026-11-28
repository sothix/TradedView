import db from '$lib/server/db';
import { get_settings } from '$lib/server/settings';
import { ibkr_status } from '$lib/server/ibkr';
import { paused_sites } from '$lib/server/sources/http';
import { news_unseen } from '$lib/server/rns';

/** The chart page: the chart as last left, the right panel, the time zone, IB Gateway's state, paused sources. */
export function load() {
	const s = get_settings(db);
	return { chart: s.chart, right_panel: s.right_panel, watch_split: s.watch_split, time_zone: s.time_zone, ibkr: ibkr_status(), paused: paused_sites(), news_unseen: news_unseen(db) };
}
