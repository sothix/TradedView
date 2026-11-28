// @ts-check
/**
 * Live updates to open pages: ONE Server-Sent Events feed, /api/live (a browser
 * allows only 6 connections to a plain-http address, so a page opens one, lib/live_feed.js). Messages:
 *  - { type: 'quotes', quotes: [{ symbol_id, price, change, change_pct, ... }] }  new prices
 *  - { type: 'alert', event: {...} }                                              an alert fired
 *  - { type: 'ibkr', status: {...} }                                              IB Gateway connected / lost
 *  - { type: 'changed', what }                                                    something was saved
 * The emitter is on globalThis (one per server, through hot reloads).
 */
import { EventEmitter } from 'node:events';

const g = /** @type {any} */ (globalThis);
/** @type {EventEmitter} */
export const live = g.__tdv_live || (g.__tdv_live = new EventEmitter());
live.setMaxListeners(200);

/** @param {any} msg */
export function send_live(msg) {
	live.emit('message', msg);
}
