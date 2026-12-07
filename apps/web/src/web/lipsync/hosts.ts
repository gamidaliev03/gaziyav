// The hosted browser edition needs no external connect-src entries for generative media: every upload, job and result
// goes to its own origin under /api/modal. These empty lists are kept for the existing CSP/config integration.

export const KEY_HOSTS: readonly string[] = [];
export const STORAGE_HOSTS: readonly string[] = [];
export const CONNECT_HOSTS: readonly string[] = [];

/** No browser URL may carry a provider key. Kept as a total function for older integrations. */
export function mayCarryKey(_url: string): boolean {
	return false;
}

/** Whether a legacy integration supplied a local Modal proxy path rather than an external provider URL. */
export function isProviderUrl(url: string): boolean {
	return url === "/api/modal" || url.startsWith("/api/modal/");
}
