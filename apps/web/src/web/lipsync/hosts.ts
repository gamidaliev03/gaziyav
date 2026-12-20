// Hosts the browser WaveSpeed BYOK client talks to (CSP connect-src / img-src / media-src and fetch guard).
export const API_ORIGIN = "https://api.wavespeed.ai";
export const KEY_HOSTS: readonly string[] = ["api.wavespeed.ai"];
export const STORAGE_HOSTS: readonly string[] = ["*.wavespeed.ai", "*.cloudfront.net", "*.amazonaws.com"];
export const CONNECT_HOSTS: readonly string[] = [...KEY_HOSTS, ...STORAGE_HOSTS];

/** Only the fixed WaveSpeed API origin may ever receive the user's Bearer key. */
export function mayCarryKey(url: string): boolean {
	try {
		const u = new URL(url);
		return u.protocol === "https:" && u.hostname === "api.wavespeed.ai" && !u.username && !u.password && !u.port;
	} catch {
		return false;
	}
}

/** Whether a URL points to WaveSpeed's API or allowed HTTPS result storage. */
export function isProviderUrl(url: string): boolean {
	try {
		const u = new URL(url);
		if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
		const h = u.hostname;
		return h === "api.wavespeed.ai" || h === "wavespeed.ai" || h.endsWith(".wavespeed.ai") || h.endsWith(".cloudfront.net") || h.endsWith(".amazonaws.com");
	} catch {
		return false;
	}
}
