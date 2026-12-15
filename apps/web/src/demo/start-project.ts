import { type CreationIntent, openCreation } from "@/creation/intent";
import { PROJECT_FORMATS } from "@/app/projects/new-project";
import { EditorCore } from "@/core";
import { processMediaAssets } from "@/media/processing";
import { importFiles } from "@/mobile/import-files";
import { placeAssetsInRow } from "@/timeline/placement/row-place";
import { claimProject, markUnprotected, selectInTab, unprotectedProject } from "./project-session";
import { importProjectFile } from "./project-file";
import { buildSample } from "./sample";
import { isSpeechRequest } from "@/agent/director/speech-plan";
import { queuePlan } from "./pending-plan";
import type { TProject } from "@/project/types";
import { isProjectSnapshot } from "@/services/storage/project-copy";
import { isOpenableProject, readRecoveryJournal } from "@/services/storage/recovery";
import { storageService } from "@/services/storage/service";

function projectName(brief?: string) {
	const first = brief?.trim().split(/\r?\n/, 1)[0];
	if (!first) return "";
	const title = /[«“"]([^»”"]{1,64})[»”"]/.exec(first)?.[1];
	return [...(title?.trim() || first)].slice(0, 64).join("").trim();
}

export type Request =
	| { kind: "open"; id: string }
	| { kind: "blank"; brief?: string; creation?: CreationIntent }
	| { kind: "sample"; signal?: AbortSignal; onLoaded?: () => void }
	| { kind: "archive"; file: File }
	| { kind: "files"; files: File[]; brief: string };

async function copyForEditing(editor: EditorCore, saved: TProject, ru: boolean) {
	const id = saved.metadata.id;
	// A duplicated tab can inherit sessionStorage. Only a new ID is safe to edit.
	const journal = readRecoveryJournal({ projectId: id });
	const recovered = journal && journal.savedAt > saved.metadata.updatedAt.getTime()
		&& isProjectSnapshot(journal.project, id) && isOpenableProject(journal.project)
		&& journal.project.scenes?.length ? journal.project : null;
	const name = [...saved.metadata.name.replace(/\s+/g, " ")].slice(0, 80).join("");
	const question = ru
		? `Открыть копию «${name}»${recovered ? " с правками из автосохранения" : ""}? Оригинал может быть открыт в другой вкладке. Медиафайлы займут дополнительное место.`
		: `Open “${name}” as a copy${recovered ? " with the latest autosaved edits" : ""}? Another tab may be editing the original. Copying the media takes extra space.`;
	if (!globalThis.confirm(question))
		throw new Error(ru ? "Открытие отменено." : "Opening cancelled.");
	const copy = await editor.project.saveSnapshotAsNewProject({
		sourceProjectId: id,
		snapshot: recovered ?? storageService.serializeProject({ project: saved }),
		suffix: ru ? "копия" : "copy",
	});
	if (!copy) throw new Error(ru ? "Не удалось создать копию." : "Could not create a copy.");
	return copy;
}

export async function startProject(
	req: Request,
	ru: boolean,
	report: (done: number, count: number, name?: string) => void,
) {
	queuePlan(null);
	const editor = EditorCore.getInstance();
	let id: string;
	let saved: TProject | undefined;
	if (req.kind === "open") {
		id = req.id;
		saved = (await storageService.loadProject({ id }))?.project;
		if (!saved || saved.metadata.id !== id)
			throw new Error(ru ? "Проект не найден." : "Project not found.");
	} else if (req.kind === "sample") {
		id = await buildSample({ ru, onStep: report, signal: req.signal, onLoaded: req.onLoaded });
	} else if (req.kind === "archive") {
		id = await importProjectFile(req.file);
	} else {
		const base =
			req.kind === "files" &&
			req.files[0]?.name.replace(/\.[^.]+$/, "").slice(0, 80);
		id = await editor.project.createNewProject({
			canvasSize: req.kind === "blank" && req.creation?.shape ? PROJECT_FORMATS.find(f => f.id === req.creation?.shape)?.size : undefined,
			name: base || (req.kind === "blank" && projectName(req.creation?.prompt || req.brief)) || (ru ? "Новый проект" : "New project"),
		});
	}
	let locked = saved && unprotectedProject(id) ? null : await claimProject(id);
	if (locked === null && saved) {
		id = await copyForEditing(editor, saved, ru);
		locked = await claimProject(id);
	}
	if (locked === false)
		throw new Error(
			ru
				? "Проект уже открыт в другой вкладке. Закройте её или выберите другую работу."
				: "Already open in another tab. Close that tab or choose another project.",
		);
	if (locked === null) markUnprotected(id);
	selectInTab(id);
	let warning = locked ? undefined : ru
		? "Браузер не блокирует запись из другой вкладки. Перед выходом сохраните файл .gaziyav."
		: "This browser couldn’t lock the project. Save a .gaziyav file before leaving.";
	if (req.kind === "blank" && req.creation) openCreation(id,req.creation);
	else if (req.kind === "blank" && req.brief) {
		queuePlan({ project: id, brief: req.brief, ids: [] });
	}
	if (req.kind === "files") {
		const { files, brief } = req;
		const count = await importFiles({
			editor,
			files,
			report: ({ completed, count, name }) => report(completed, count, name),
			read: async (file) => (await processMediaAssets({ files: [file] }))[0],
			place: (assets) => {
				const speech = brief && isSpeechRequest(brief);
				// Dialogue edits require a timeline source, including audio-only interviews.
				if (speech) placeAssetsInRow({ editor, assets });
				if (speech || (brief && assets.some((asset) => asset.type !== "audio"))) {
					queuePlan({
						project: id,
						brief,
						ids: assets.map((asset) => asset.id),
					});
				} else placeAssetsInRow({ editor, assets });
			},
		});
		if (count !== files.length)
			warning = (warning ? warning + " " : "") + (ru
				? `Импортировано ${count ?? 0} из ${files.length}. Проверьте формат файлов и свободное место.`
				: `Imported ${count ?? 0} of ${files.length}. Check the file format and available space.`);
		await editor.project.saveCurrentProject();
		report(files.length, files.length);
	}
	return { id, warning };
}
