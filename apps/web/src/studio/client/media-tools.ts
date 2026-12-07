// Lipsync and Translate for a Media clip that is NOT on the timeline (the owner's no-deferral order, 28.11): the same
// services as the Lipsync and Translator tools — the voice through the Voice-over generator (generate/run.ts), the lips
// through the server's lipsync job (studioApi.startLipsync, the job the Lipsync tool sends), the speech heard by the
// app's recognizer (transcribe/client.ts) and translated by Gaziyav AI (assist «translate») — with the file itself as
// the source. The result lands in Media with its card; nothing is placed on the timeline; the timeline path is untouched.
import { assistPost } from "@/assist/scenes";
import { dubLanguage } from "@/assist/languages";
import { EditorCore } from "@/core";
import { generate } from "@/generate/run";
import type { MediaAsset } from "@/media/types";
import { transcribeWords } from "@/transcribe/client";
import { chosenModel } from "./actions";
import { followJob, studioApi, uploadOnce } from "./api";
import { importToMedia } from "./editor-bridge";

type Stage = (text: string) => void;

/** The finished voice is in Media, including a reused take from an earlier editing session. */
async function voiceAsset(text: string, speaker: string, lang: string): Promise<MediaAsset> {
	let voice: MediaAsset | undefined;
	const ok = await generate("voice", { text, speaker, lang }, { toMedia: (asset) => { voice = asset; } });
	if (!ok || !voice) throw new Error("The voice wasn't made");
	return voice;
}

/** A Media clip speaks the words: voice → lipsync of the whole file → the result into Media. */
export async function lipsyncMediaClip(asset: MediaAsset, o: { text: string; speaker: string; lang: string; maxUsd?: number }, stage: Stage): Promise<MediaAsset> {
	const editor = EditorCore.getInstance();
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	if (!projectId) throw new Error("Open a project first.");
	stage("Voicing the words");
	const voice = await voiceAsset(o.text, o.speaker, o.lang);
	const { fileId: audioFileId } = await uploadOnce(`voice:${voice.id}`, voice.file);
	stage("Sending the clip");
	const up = await uploadOnce(`media:${asset.id}`, asset.file);
	const model = chosenModel(projectId, asset.duration ?? 0);
	stage("Starting the lipsync");
	const job = await studioApi.startLipsync({ video: { fileId: up.fileId, start: 0, length: asset.duration ?? 0 }, audioFileId, model: model.id, fit: "loop", ...(o.maxUsd != null ? { maxUsd: o.maxUsd } : {}) });
	const end = await followJob(job.id, (s) => stage(s.stages.find((x) => x.status === "running")?.title ?? "Lipsync"));
	if (end.status !== "done") throw new Error(end.error ?? "The lipsync stopped");
	const r = end.result as { fileId: string };
	const name = `Lipsync · ${asset.name.replace(/\.[^.]+$/, "")}.mp4`;
	const file = await studioApi.fetchFile(r.fileId, name, "video/mp4");
	return importToMedia(editor, file, projectId, "result");
}

/** A Media clip's speech translated: heard → translated → voiced; with lips, the clip speaks it (into Media). */
export async function translateMediaClip(asset: MediaAsset, o: { language: string; speaker: string; lips: boolean }, stage: Stage): Promise<MediaAsset | null> {
	const target = dubLanguage(o.language);
	if (!target) throw new Error("Pick the language to dub into.");
	stage("Hearing the speech");
	const heard = await transcribeWords({ media: asset.file, name: asset.name, onProgress: (s) => stage(s) });
	const original = heard.words
		.map((w) => w.text.trim())
		.filter(Boolean)
		.join(" ")
		.replace(/\s+([,.!?;:…])/g, "$1")
		.trim();
	if (!original) throw new Error("No speech found in this clip — pick a clip where the person talks.");
	const seconds = Math.max(1, heard.words[heard.words.length - 1].end - heard.words[0].start);
	stage(`Translating into ${target.name}`);
	const r = await assistPost<{ text: string; language: string }>("translate", { text: original, language: o.language, from: heard.language, seconds });
	if (o.lips && asset.type === "video") return lipsyncMediaClip(asset, { text: r.text, speaker: o.speaker, lang: o.language }, stage);
	// a voice only: the Voice-over generator puts it in Media itself
	stage("Voicing the words");
	await voiceAsset(r.text, o.speaker, o.language);
	return null;
}
