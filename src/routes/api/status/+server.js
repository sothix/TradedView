import { api } from '$lib/server/api';
import { ibkr_status } from '$lib/server/ibkr';
import { paused_sites } from '$lib/server/sources/http';

/** The status bar: IB Gateway connected / lost, and a price source paused after "too many requests". */
export const GET = api(() => ({ ibkr: ibkr_status(), paused: paused_sites(), now: Date.now() }));
