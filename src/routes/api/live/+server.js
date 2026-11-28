import { live } from '$lib/server/live';

/**
 * The live feed (Server-Sent Events): new prices, fired alerts, IBKR's state, saves. A comment line every 20s
 * keeps it open through nginx / cloudflared (their idle timeouts).
 */
export function GET({ request }) {
	/** @type {(msg: any) => void} */
	let on_message;
	/** @type {any} */
	let beat;
	const stream = new ReadableStream({
		start(controller) {
			const enc = new TextEncoder();
			const send = (/** @type {string} */ text) => {
				try {
					controller.enqueue(enc.encode(text));
				} catch {
					// closed
				}
			};
			on_message = (msg) => send(`data: ${JSON.stringify(msg)}\n\n`);
			live.on('message', on_message);
			send(': hello\n\nretry: 5000\n\n');
			beat = setInterval(() => send(': beat\n\n'), 20000);
			request.signal.addEventListener('abort', () => {
				clearInterval(beat);
				live.off('message', on_message);
				try {
					controller.close();
				} catch {
					// already
				}
			});
		},
		cancel() {
			clearInterval(beat);
			live.off('message', on_message);
		}
	});
	return new Response(stream, {
		headers: {
			'content-type': 'text/event-stream',
			'cache-control': 'no-cache, no-transform',
			connection: 'keep-alive',
			'x-accel-buffering': 'no'
		}
	});
}
