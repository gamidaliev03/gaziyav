// Settings choices as plain lines for Claude: the default model in use, with the project's pick over Settings'. Media
// always names Modal; search/stock can still name their selected source. Legacy ownMode options are accepted, not used.
import { type JobRow, rowService } from "./jobs";

const SHOWN: Array<{ id: string; word: string }> = [
	{ id: "image", word: "Pictures" },
	{ id: "video", word: "Video" },
	{ id: "tts", word: "Voice" },
	{ id: "lipsync", word: "Lipsync" },
	{ id: "llm", word: "Text (translation, scripts)" },
	{ id: "video-search", word: "Stock video" },
	{ id: "image-search", word: "Stock pictures" },
];

export function servicesLines(rows: JobRow[] | null | undefined, _o: { ownMode?: string } = {}): string[] {
	if (!rows?.length) return [];
	const out: string[] = [];
	for (const s of SHOWN) {
		const row = rows.find((r) => r.id === s.id);
		if (!row) continue;
		const service = rowService(row);
		const pick = row.project ?? row.app;
		const option = row.options.find((x) => x.id === pick);
		const name = row.services.find((x) => x.id === service)?.name ?? service;
		out.push(`${s.word}: ${name}${option ? ` · ${option.title} [${option.id}]` : ""}${row.project ? " (this project)" : ""}`);
	}
	return out;
}

export function servicesBlock(rows: JobRow[] | null | undefined, o: { ownMode?: string } = {}): string {
	const lines = servicesLines(rows, o);
	if (!lines.length) return "";
	return `Services chosen in Settings → Services (use these models by default; media runs on WaveSpeed, and another model may be chosen when the step needs a different mode, input or language):\n${lines.map((l) => `- ${l}`).join("\n")}`;
}
