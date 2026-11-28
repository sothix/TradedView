/**
 * Listen to the live feed (/api/live, Server-Sent Events - see server/live.js). The browser reconnects on
 * its own; `on_back` runs when it does, as saves may have been missed meanwhile.
 *
 * ONE connection per page, shared by everything on it that listens (review, 14 Nov 2026): each listener used
 * to open its own, and with the desk phone's calls listening on every page a day sheet held two or three. A
 * browser allows six connections to one plain-http address, and a live feed never ends - so three tabs used
 * them all and every click after that waited for ever.
 * @param {(msg: any) => void} on_message
 * @param {() => void} [on_back]
 * @returns {() => void} stop listening
 */
export function listen(on_message, on_back) {
    const who = { on_message, on_back };
    listeners.add(who);
    if (!es) open();
    return () => {
        listeners.delete(who);
        if (listeners.size) return;
        // nobody left on this page: hang up
        clearTimeout(retry);
        es?.close();
        es = null;
        dropped = false;
    };
}

/** @type {Set<{ on_message: (msg: any) => void, on_back?: () => void }>} */
const listeners = new Set();
/** @type {EventSource | null} */
let es = null;
/** @type {any} */
let retry;
let dropped = false;

function open() {
    const source = new EventSource('/api/live');
    es = source;
    source.onmessage = (e) => {
        /** @type {any} */
        let msg;
        try {
            msg = JSON.parse(e.data);
        } catch {
            return; // not ours
        }
        for (const l of [...listeners]) {
            try {
                l.on_message(msg);
            } catch (err) {
                // one listener's mistake must not stop the others hearing it
                console.error(err);
            }
        }
    };
    source.onerror = () => {
        dropped = true;
        // CLOSED: the browser has given up (e.g. the server answered an error while restarting) - try again
        if (source.readyState === 2 && es === source && listeners.size) {
            clearTimeout(retry);
            retry = setTimeout(open, 5000);
        }
    };
    source.onopen = () => {
        if (dropped) {
            for (const l of [...listeners]) {
                try {
                    l.on_back?.();
                } catch (err) {
                    console.error(err);
                }
            }
        }
        dropped = false;
    };
}
