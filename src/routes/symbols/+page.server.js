import db from '$lib/server/db';
import { list_symbols } from '$lib/server/symbols';

/** The Fix symbols screen: every symbol and where its prices come from. */
export function load() {
	return { symbols: list_symbols(db) };
}
