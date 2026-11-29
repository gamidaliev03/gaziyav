// The worker's own words → the sentences of the interface (docs/OWN-GPU.md §12). The worker on the card writes plain
// technical English for logs («the card's disk is too small: 40 GB free, 75 GB needed», «ComfyUI was not found on this
// machine», «install speech», a ComfyUI node error, «out of memory»); nothing of that reaches a job card or the row as it
// is: each is mapped to one calm sentence here (their Russian in i18n/ru-1127-owngpu.ts). Pure.

/** The sentences (one each; no «try again», no technical talk). */
export const CARD_WORDS = {
	memory: "This job did not fit in the card's memory.",
	disk: "The card's disk is too small for these models.",
	generator: "The generator did not start on this card.",
	speech: "The voice could not be set up on this card.",
	models: "The models could not be loaded on this card.",
	hfKey: "This model needs your Hugging Face key: Settings → Services.",
	hfTerms: "Open this model's page on Hugging Face with your account and accept its terms; then it loads.",
	model: "This model is not on the card.",
	input: "The card did not take this job's files.",
	refused: "Nothing sexual involving minors is made.",
	made: "The card could not make it.",
	myAway: "My machine is not answering; the worker there has to be running.",
	myOther: "This is not the computer of the invite line; paste its line again.",
	myGenerator: "The generator on My machine did not start.",
} as const;

const RULES: Array<[RegExp, keyof typeof CARD_WORDS]> = [
	[/gated: the Hugging Face key is missing$/i, "hfKey"],
	[/gated/i, "hfTerms"],
	[/out of memory|\bOOM\b|CUDA error: out|allocat(e|ion) .*memory|OutOfMemory/i, "memory"],
	[/disk is too small|no space left|ENOSPC|disk full/i, "disk"],
	[/install speech|speech (server|process)|qwen-tts|torchaudio/i, "speech"],
	[/ComfyUI|No Python with torch|generator did not start|did not answer in time/i, "generator"],
	[/\bpack\b|packs?\b.*fail|download|hash|sha256|Hugging ?Face|safetensors|HTTP Error/i, "models"],
	[/^model\b|unknown model|no (such )?model|not in the catalog/i, "model"],
	[/file:|input|handle|missing file|no such file/i, "input"],
	[/refused|minor/i, "refused"],
];

/** A worker's line → the interface's sentence (`fallback` when nothing matches: the card could not make it). */
export function cardWords(raw: unknown, fallback: string = CARD_WORDS.made): string {
	const s = typeof raw === "string" ? raw.trim() : "";
	if (!s) return fallback;
	for (const [re, k] of RULES) if (re.test(s)) return CARD_WORDS[k];
	// never a bare «could not make it» (the owner, 28.11): a short plain reason from the card goes with it
	// the card's own last line (29.11: «the card could not make it» with no reason hid every real error): folders cut
	// out of it, never a stack frame, at most 160 characters
	const lines = s
		.split("\n")
		.map((l) => l.trim())
		.filter((l) => l && !/^traceback|^file "|^\^+$/i.test(l))
		.map((l) => l.replace(/(?:\/[\w.@+-]+){2,}\/?/g, "…").replace(/\s+/g, " "));
	const line = lines.at(-1) ?? "";
	return line ? `${fallback.replace(/\.$/, "")}: ${line.slice(0, 160).replace(/\.$/, "")}.` : fallback;
}

/** On «My machine» the generator's words say whose computer it is. */
export function myMachineWords(raw: unknown): string {
	const w = cardWords(raw, CARD_WORDS.myGenerator);
	return w === CARD_WORDS.generator ? CARD_WORDS.myGenerator : w;
}
