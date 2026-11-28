// Loads import/tradingview/*.json (read from the user's TradingView on 24 Nov 2026) into the database:
//   npm run import-tradingview            everything; symbols are checked with Yahoo (a few minutes)
//   npm run import-tradingview -- --offline   no network: symbols stay unchecked ('new')
// Re-runnable (import_tv.js). Uses the same DATA_DIR as the app - stop the dev server first is not needed
// (SQLite WAL), but its pages show the new lists after a reload.
import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve('import/tradingview');
const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const offline = process.argv.includes('--offline');

const { default: db } = await import('../src/lib/server/db.js');
const { import_watchlists, import_bonds, import_drawings, import_alerts } = await import('../src/lib/server/import_tv.js');
const { resolve_symbol } = await import('../src/lib/server/symbols.js');
const yahoo = await import('../src/lib/server/sources/yahoo.js');

console.log('Watchlists:', import_watchlists(db, read('watchlists.json')));
const { import_starred } = await import('../src/lib/server/import_tv.js');
console.log('Starred:', import_starred(db, read('starred.json')));
console.log('Bonds:', import_bonds(db, read('bonds.json')));

// make sure every symbol an alert or a drawing names exists before resolving
const { ensure_symbol } = await import('../src/lib/server/symbols.js');
const { renamed } = await import('../src/lib/server/import_tv.js');
for (const a of read('alerts.json').rows) ensure_symbol(db, renamed(a.symbol));
for (const s of Object.keys(read('drawings.json').out)) ensure_symbol(db, renamed(s));

if (!offline) {
	const todo = db.prepare("SELECT * FROM symbols WHERE status IN ('new', 'unmatched') ORDER BY id").all();
	console.log(`Checking ${todo.length} symbols with Yahoo...`);
	const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
	const count = {};
	let i = 0;
	for (const row of todo) {
		i++;
		try {
			const status = await resolve_symbol(db, row, { yahoo_meta: yahoo.meta, yahoo_search: yahoo.search });
			count[status] = (count[status] || 0) + 1;
			if (status !== 'ok') console.log(`  ${row.tv_symbol}: ${status}`);
		} catch (e) {
			console.log(`  ${row.tv_symbol}: error ${e.message}`);
			count.error = (count.error || 0) + 1;
		}
		if (i % 25 === 0) console.log(`  ...${i} / ${todo.length}`);
		await sleep(250);
	}
	console.log('Symbols:', count);
}

console.log('Drawings:', import_drawings(db, read('drawings.json')));
const { import_buy_days } = await import('../src/lib/server/import_tv.js');
console.log('Buy days (the hands):', import_buy_days(db, read('drawings.json')));
console.log('Alerts:', import_alerts(db, read('alerts.json')));
process.exit(0);
