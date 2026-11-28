// @ts-nocheck
// The database the ROUTE files get in a test: tests/helpers/routes.js sends their `$lib/server/db` here, so no
// test ever opens the real database. One empty in-memory database for each test file (node runs each in its
// own process).
import { memory_db } from '../../src/lib/server/schema.js';

const db = await memory_db();

export default db;
