// Browser startup mount for direct WaveSpeed BYOK AI (Account, Image, Video, Voice/TTS, Lipsync, LLM Scripts).
import { mountWebLipsync, type WebAiAdapter } from "./adapter";
import { KeyPanel } from "./key-panel";

const lang = () => (typeof document !== "undefined" && /^en/i.test(document.documentElement.lang) ? "en" : "ru");

export function mountBrowserLipsync(register: (a: WebAiAdapter) => void) {
	return mountWebLipsync(register, { lang, panel: () => <KeyPanel lang={lang()} /> });
}
