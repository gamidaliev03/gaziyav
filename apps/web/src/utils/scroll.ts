/**
 * Whether reduced motion is active — either via the in-app setting (`html[data-gz-motion="reduced"]`)
 * or the operating system (`prefers-reduced-motion: reduce`).
 * Safe in SSR / headless environments where `document` or `window.matchMedia` is unavailable.
 */
export function prefersReducedMotion(): boolean {
	try {
		if (typeof document !== "undefined" && document.documentElement?.getAttribute?.("data-gz-motion") === "reduced") {
			return true;
		}
	} catch {
		// fall through to media query check
	}
	if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
		return false;
	}
	try {
		return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	} catch {
		return false;
	}
}

/**
 * Resolves a ScrollBehavior while respecting `prefers-reduced-motion: reduce`.
 * Returns `"auto"` when reduced motion is active, otherwise `preferred` (default `"smooth"`).
 */
export function scrollBehavior(preferred: ScrollBehavior = "smooth"): ScrollBehavior {
	return prefersReducedMotion() ? "auto" : preferred;
}
