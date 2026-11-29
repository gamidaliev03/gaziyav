// The Settings → Services choices as plain lines for Claude (the connector's status and get_project, the in-app chat):
// per job the service and the default model in use — the project's pick over Settings' — so the model reads them
// instead of guessing. Pure: the page (the services store's rows) and the server (jobRows()) share it.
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

/** One line per job: «Video: Own card · MiniMax H3 quick [own/minimax-h3-t2v-quick] (this project)». */
export function servicesLines(rows: JobRow[] | null | undefined, o: { ownMode?: string } = {}): string[] {
	if (!rows?.length) return [];
	const out: string[] = [];
	for (const s of SHOWN) {
		const row = rows.find((r) => r.id === s.id);
		if (!row) continue;
		const service = rowService(row);
		const pick = row.project ?? row.app;
		const option = row.options.find((x) => x.id === pick);
		const name = row.services.find((x) => x.id === service)?.name ?? service;
		const off = service === "own" && o.ownMode === "off" ? " — the own card is OFF: say so in one line, never move to another service by yourself" : "";
		out.push(`${s.word}: ${name}${option ? ` · ${option.title} [${option.id}]` : ""}${row.project ? " (this project)" : ""}${row.moved === "kie" ? " — WaveSpeed is empty: runs go to kie.ai" : ""}${off}`);
	}
	return out;
}

/** The block as Claude reads it (the rule in one line, then the lines). */
export function servicesBlock(rows: JobRow[] | null | undefined, o: { ownMode?: string } = {}): string {
	const lines = servicesLines(rows, o);
	if (!lines.length) return "";
	return `Services chosen in Settings → Services (use these by default; switch only when the chosen one cannot do the step — that mode, input or language — and then say in one line what you used instead and why):\n${lines.map((l) => `- ${l}`).join("\n")}`;
}
