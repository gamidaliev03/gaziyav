import { checkDelivery } from "../../../src/subtitles/delivery-check";

self.onmessage = async ({ data: { file, duration } }) => {
	try {
		if (!/\.(srt|vtt)$/i.test(file.name) || file.size > 2_000_000) throw Error();
		const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
		const report = checkDelivery(text, duration);
		if (report.format !== file.name.split(".").pop().toLowerCase()) throw Error();
		self.postMessage(report);
	} catch {
		self.postMessage({ issues: [{ kind: "invalid", cue: 0 }], count: 0, output: null });
	}
};
