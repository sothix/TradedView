// @ts-nocheck
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { memory_db } from '../src/lib/server/schema.js';
import { backup_now, backup_status } from '../src/lib/server/backup.js';
import { create_watchlist } from '../src/lib/server/watchlists.js';

describe('safe copies of the database', () => {
	it('the latest copy, a copy for the day, old days pruned; the copy opens and has the data', async () => {
		const db = await memory_db();
		create_watchlist(db, 'Kept');
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tdv-backup-'));
		fs.writeFileSync(path.join(dir, 'tradedview-2026-01-01.sqlite'), 'old');
		const now = Date.UTC(2026, 10, 24, 10);
		const r = await backup_now(db, { dir, now });
		assert.equal(r.ok, true);
		assert.deepEqual(fs.readdirSync(dir).sort(), ['tradedview-2026-11-24.sqlite', 'tradedview-latest.sqlite']);
		const { default: Database } = await import('better-sqlite3');
		const copy = new Database(path.join(dir, 'tradedview-latest.sqlite'), { readonly: true });
		assert.equal(copy.prepare('SELECT name FROM watchlists').get().name, 'Kept');
		copy.close();
		assert.equal(backup_status(db).ok, true);
		fs.rmSync(dir, { recursive: true, force: true });
	});

	it('a failure is recorded, not thrown', async () => {
		const db = await memory_db();
		const file = path.join(os.tmpdir(), `tdv-not-a-dir-${Date.now()}`);
		fs.writeFileSync(file, 'x');
		const r = await backup_now(db, { dir: file });
		assert.equal(r.ok, false);
		assert.equal(backup_status(db).ok, false);
		fs.rmSync(file, { force: true });
	});
});
