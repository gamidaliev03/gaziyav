// Only immutable files go into requests and Cache Storage. Never send or store the text or the WAV.
export const VOICE = {
	url: "https://huggingface.co/egnch/tiny-voca-ru/resolve/406538817cc365e55b6571c12b81ca74e4cb878c/onnx/model.onnx",
	bytes: 21_398_935,
	sha256: "52427c7cba5cd0ae92634d93fd52ed7fb42935617bb3393f0d89a9d069210f42",
};
export const ACCENT = {
	url: "https://huggingface.co/ruaccent/accentuator/resolve/b78ae5ea1e62beaf138bed1865cd8c3b0b5ca855/nn/nn_accent/model.onnx",
	bytes: 803_402,
	sha256: "4e393144e45626f6f1062a0784ef06f921b97321a8e7b87ac2a09a892286500a",
};
export const TTS_MODEL_BYTES = VOICE.bytes + ACCENT.bytes;
// Same ONNX Runtime build as captions. Check both digests when updating the editor's ./ort/ files.
export const WASM = {
	url: "ort-wasm-simd-threaded.jsep.wasm",
	bytes: 21_596_019,
	sha256: "c46655e8a94afc45338d4cb2b840475f88e5012d524509916e505079c00bfa39",
};
export const LOADER = {
	url: "ort-wasm-simd-threaded.jsep.mjs",
	bytes: 44_484,
	sha256: "08fb86ec433c78bfb032c5d84a68b8e8e5a8d81268fa39e24314179a5767a5b9",
};
export const TTS_RUNTIME_BYTES = WASM.bytes + LOADER.bytes;
export const TTS_MAX_CHARS = 1_200;
export const TTS_APP_FILES_ERROR = "Gaziyav could not open its built-in voice files.";

// The two trained voices and a brighter reading from the first one.
export type Reading = 0 | 1 | "bright";
export type SpeechRequest = { lines: string[]; readings: Reading[]; wasmBase: string };
export type SpeechReply = { progress: number } | { wavs: Blob[] } | { error: string };
