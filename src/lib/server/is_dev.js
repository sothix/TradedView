// @ts-check
/**
 * True only under `npm run dev` (Vite's dev server). The built app has `import.meta.env.DEV` replaced with
 * false when it is built, and plain node (the tests, scripts) has no `import.meta.env` at all - so nothing
 * that depends on this can be switched on in the built app by a setting.
 */
export const is_dev = (() => {
	try {
		// @ts-ignore - Vite's
		return import.meta.env.DEV === true;
	} catch {
		return false;
	}
})();

/** @param {string} address */
export const is_loopback = (address) => address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
