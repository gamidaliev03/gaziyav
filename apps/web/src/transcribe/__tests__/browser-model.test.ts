import { expect, test } from "bun:test";
import { browserSpeechModel, speechDownloadError } from "../browser-model";

test("the caption size hint follows the model used for this layout", () => {
	expect(browserSpeechModel("phone")).toEqual({ id: "whisper-base", megabytes: 144 });
	expect(browserSpeechModel("tablet")).toEqual({ id: "whisper-small", megabytes: 300 });
	expect(browserSpeechModel("desktop")).toEqual(browserSpeechModel("tablet"));
});

test("WebKit, Chromium and Firefox download failures offer the same recovery", () => {
	for (const message of ["Load failed", "Failed to fetch", "NetworkError when attempting to fetch resource."]) {
		expect(speechDownloadError(message)).toBe("Couldn't download the speech model. Check your connection.");
	}
	for (const message of ["Out of memory", "Model load failed for unsupported operator"]) {
		expect(speechDownloadError(message)).toBe(message);
	}
});
