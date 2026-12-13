import type { DeviceClass } from "@/mobile/device-class";
import { DEFAULT_TRANSCRIPTION_MODEL } from "@/transcription/models";

// Approximate first-download sizes of the timestamped q4 weights. Keep the
// estimate next to the choice actually passed to the worker.
const PHONE_MODEL = { id: "whisper-base", megabytes: 144 } as const;
const DESKTOP_MODEL = { id: DEFAULT_TRANSCRIPTION_MODEL, megabytes: 300 } as const;

export function browserSpeechModel(device: DeviceClass) {
	return device === "phone" ? PHONE_MODEL : DESKTOP_MODEL;
}

/** Only classify errors from model initialization. A media decode error needs its own message. */
export function speechDownloadError(message: string) {
	return /fetch|offline|network|^load failed[.!]?$/i.test(message.trim())
		? "Couldn't download the speech model. Check your connection."
		: message;
}
