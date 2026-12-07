// The one call the browser edition makes at start-up: the adapter registered, the upload bridged, the key panel in
// the AI tab. pubdemo: `import { mountBrowserLipsync } from "@/web/lipsync/mount"; mountBrowserLipsync(registerBrowserAi);`
import { mountWebLipsync, type WebAiAdapter } from "./adapter";
import { KeyPanel } from "./key-panel";

const lang = () => (typeof document !== "undefined" && /^en/i.test(document.documentElement.lang) ? "en" : "ru");

export function mountBrowserLipsync(register: (a: WebAiAdapter) => void) {
	// Capture the native fetch before the demo adapter shim is installed: /api/modal must reach the same-origin server.
	const fetch = typeof window === "undefined" ? undefined : window.fetch.bind(window);
	return mountWebLipsync(register, { fetch, lang, panel: () => <KeyPanel lang={lang()} /> });
}
