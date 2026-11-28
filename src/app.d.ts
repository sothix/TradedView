// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
	namespace App {
		interface Locals {
			/** signed in (a valid session cookie, or the development no-login on this computer) */
			signed_in: boolean;
			/** the session's id (the sha256 of its cookie), '' when not signed in */
			session_id: string;
		}
	}
}

export {};
