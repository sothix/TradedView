// Sets TradedView's password (the first one, or a new one - every browser is signed out).
// Run it on the computer the app runs on, in the app's folder:   npm run set-password
// It asks for the password twice and shows nothing while you type. Uses the same DATA_DIR as the app.
import readline from 'node:readline';
import { Writable } from 'node:stream';

const { default: db } = await import('../src/lib/server/db.js');
const { set_password, password_problem } = await import('../src/lib/server/auth.js');

/** a prompt that doesn't echo what is typed */
function ask(question) {
	let quiet = false;
	const out = new Writable({
		write(chunk, enc, cb) {
			if (!quiet) process.stdout.write(chunk, enc);
			cb();
		}
	});
	const rl = readline.createInterface({ input: process.stdin, output: out, terminal: true });
	return new Promise((resolve) => {
		rl.question(question, (answer) => {
			rl.close();
			process.stdout.write('\n');
			resolve(answer);
		});
		quiet = true;
	});
}

const pw = await ask('New password (10 characters or more): ');
const problem = password_problem(pw);
if (problem) {
	console.log(`Not set: ${problem}.`);
	process.exit(1);
}
const again = await ask('The same again: ');
if (again !== pw) {
	console.log('Not set: the two were not the same.');
	process.exit(1);
}
set_password(db, pw);
console.log('Password set. Every browser that was signed in has to sign in again.');
process.exit(0);
