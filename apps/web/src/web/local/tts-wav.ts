/** Mono, little-endian PCM16 at the model's native rate. */
export function speechWav(parts: Float32Array[]): Blob {
	const rate = 24_000;
	const pause = Math.round(rate * 0.16);
	const count = parts.reduce((n, part) => n + part.length, 0) + pause * (parts.length - 1);
	if (count <= 0) throw new Error("Нет звука.");
	const view = new DataView(new ArrayBuffer(44 + count * 2));
	const ascii = new TextEncoder();
	const header = new Uint8Array(view.buffer, 0, 44);
	header.set(ascii.encode("RIFF"), 0);
	view.setUint32(4, 36 + count * 2, true);
	header.set(ascii.encode("WAVEfmt "), 8);
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, rate, true);
	view.setUint32(28, rate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	header.set(ascii.encode("data"), 36);
	view.setUint32(40, count * 2, true);
	let offset = 44;
	for (const samples of parts) {
		let peak = 0;
		for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
		if (!Number.isFinite(peak) || peak < 0.0001) throw new Error("Пустой или повреждённый звук.");
		const scale = 32767 / Math.max(1, peak);
		for (const sample of samples) {
			view.setInt16(offset, Math.round(sample * scale), true);
			offset += 2;
		}
		offset += pause * 2;
	}
	return new Blob([view.buffer], { type: "audio/wav" });
}
