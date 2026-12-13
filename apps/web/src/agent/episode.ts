import { invokeAction } from "@/actions";
import type { EditorCore } from "@/core";
import { addEpisode, episodeScope } from "@/episode/edit";
import { readEpisode } from "@/episode/plan";
import { generateUUID } from "@/utils/id";
import { TICKS_PER_SECOND, ZERO_MEDIA_TIME } from "@/wasm";

type Scope = NonNullable<ReturnType<typeof episodeScope>>;
const pending = new WeakMap<EditorCore, { request: string; scope: Scope }>();

// Keep the exact scope the writer saw in get_project. A second read of the same
// empty scene (for example, by another chat) must not invalidate the first.
export function episodeRequest(editor: EditorCore) {
	const scope = episodeScope(editor);
	if (!scope || !Number.isFinite(scope.fps) || scope.fps < 1) {
		pending.delete(editor);
		return;
	}
	const prior = pending.get(editor);
	if (prior && JSON.stringify(prior.scope) === JSON.stringify(scope)) return prior.request;
	const request = generateUUID();
	pending.set(editor, { request, scope });
	return request;
}

export function createEpisode({ editor, args, signal, ru }: {
	editor: EditorCore;
	args: Record<string, unknown>;
	signal: AbortSignal;
	ru: boolean;
}) {
	signal.throwIfAborted();
	const target = pending.get(editor);
	const stale = ru
		? "Снова вызовите get_project. Нужен episodeRequest для одной пустой сцены без заблокированных дорожек."
		: "Read get_project again. Use episodeRequest from a single empty scene with unlocked tracks.";
	if (!target || args?.request !== target.request) throw new Error(stale);
	const { music = true, ...plan } = args;
	if (typeof music !== "boolean") throw new Error(ru ? "Для music укажите true или false." : "Use true or false for music.");
	const film = readEpisode(JSON.stringify(plan), target.request, ru);
	try {
		addEpisode(editor, target.scope, film, music);
	} catch (error) {
		if (error instanceof Error && error.message === "stale") throw new Error(stale);
		throw error;
	}
	pending.delete(editor);
	editor.playback.pause();
	editor.playback.seek({ time: ZERO_MEDIA_TIME });
	invokeAction("timeline-zoom-fit");
	const count = film.scenes.length;
	const seconds = Number((editor.timeline.getTotalDuration() / TICKS_PER_SECOND).toFixed(2));
	const aspect = film.portrait ? "9:16" : "16:9";
	return ru
		? `${count} ${count < 5 ? "сцены" : "сцен"}, ${seconds} с, ${aspect}. Реплики на экране, ${music ? "музыка на отдельной дорожке" : "без музыки"}. Без озвучки. Одна отмена.`
		: `${count} scenes, ${seconds} s, ${aspect}. On-screen dialogue, ${music ? "separate music track" : "no music"}. No voice. One undo.`;
}
