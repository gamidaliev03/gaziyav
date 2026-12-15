import { DEMO } from "@/demo/flag";
import type { CreationIntent } from "./intent";

export const studioUrl = (file: string) => (DEMO ? "./" : "/") + "studio/" + file;
export const studioSamples = {
	coast: {
		file: "coast.webp",
		label: "Black sand",
		prompt: "A black horse gallops along the shore. A red silk ribbon flutters in the wind. The camera tracks beside the horse, low above the surf. Drops of water hit the lens.",
	},
	tape: { file:"tape.webp", label:"Cassette player", prompt:"Side A" },
} as const;
export type Sample = keyof typeof studioSamples;
export async function sampleIntent(sample: Sample, prompt: string, signal: AbortSignal): Promise<CreationIntent> {
	const name = studioSamples[sample].file;
	const response = await fetch(studioUrl(name), {signal, credentials:"same-origin"});
	if (!response.ok) throw Error("sample");
	const data = await response.blob();
	signal.throwIfAborted();
	if (!data.size || !data.type.startsWith("image/")) throw Error("sample");
	const file = new File([data],name,{type:data.type});
	return { mode: sample === "tape" ? "product" : "image", shape: sample === "tape" ? "9:16" : "16:9", prompt, files:{ image:[file] } };
}
