// Looks for splits the price source's data misses (server/splits.js), for every Yahoo symbol whose daily bars
// are here and that hasn't been looked at yet. The app does this by itself the first time a chart's daily bars
// come in; this catches the ones already here. Re-runnable: a symbol is looked at once.
//   npm run find-splits
const { default: db } = await import('../src/lib/server/db.js');
const { find_missing_splits, splits_checked } = await import('../src/lib/server/splits.js');

const todo = db
	.prepare("SELECT s.* FROM symbols s WHERE s.source = 'yahoo' AND s.yahoo_symbol IS NOT NULL AND EXISTS (SELECT 1 FROM bars b WHERE b.symbol_id = s.id AND b.tf = '1D') ORDER BY s.tv_symbol")
	.all()
	.filter((s) => !splits_checked(db, s.id));
console.log(`${todo.length} symbols to look at`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const s of todo) {
	try {
		const found = await find_missing_splits(db, s);
		for (const x of found) console.log(`  ${s.tv_symbol}: ${x.numerator}/${x.denominator} on ${x.date} (${x.source}${x.adjust_dividends ? ', dividends adjusted too' : ''})`);
	} catch (e) {
		console.log(`  ${s.tv_symbol}: ${e.message} - left for next time`);
	}
	await sleep(250);
}
process.exit(0);
