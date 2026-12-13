import { EditorCore } from "@/core";
import { processMediaAssets } from "@/media/processing";
import { importFiles } from "@/mobile/import-files";
import { placeAssetsInRow } from "@/timeline/placement/row-place";
import { claimProject, selectInTab } from "./project-session";
import { importProjectFile } from "./project-file";
import { buildSample } from "./sample";
import { isSpeechRequest } from "@/agent/director/speech-plan";
import { openCutDirector } from "@/agent/director/open";
import { storageService } from "@/services/storage/service";

export type Request =
	| { kind: "open"; id: string }
	| { kind: "blank" }
	| { kind: "sample"; signal?: AbortSignal; onLoaded?: () => void }
	| { kind: "archive"; file: File }
	| { kind: "files"; files: File[]; brief: string };

let pending: { project: string; brief: string; ids: string[] } | null = null;
export function presentPlan(project: string) {
	if (pending?.project !== project) return;
	const { brief, ids } = pending;
	pending = null;
	openCutDirector(ids, brief);
}

export async function startProject(
	req: Request,
	ru: boolean,
	report: (done: number, count: number, name?: string) => void,
) {
	const editor = EditorCore.getInstance();
	let id: string;
	if (req.kind === "open") {
		id = req.id;
		if (!(await storageService.loadProject({ id })))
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
			name: base || (ru ? "Новый проект" : "New project"),
		});
	}
	if (!(await claimProject(id)))
		throw new Error(
			ru
				? "Проект уже открыт в другой вкладке. Закройте её или выберите другую работу."
				: "Already open in another tab. Close that tab or choose another project.",
		);
	selectInTab(id);
	let warning: string | undefined;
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
					pending = {
						project: id,
						brief,
						ids: assets.map((asset) => asset.id),
					};
				} else placeAssetsInRow({ editor, assets });
			},
		});
		if (count !== files.length)
			warning = ru
				? `Импортировано ${count ?? 0} из ${files.length}. Проверьте формат файлов и свободное место.`
				: `Imported ${count ?? 0} of ${files.length}. Check the file format and available space.`;
		await editor.project.saveCurrentProject();
		report(files.length, files.length);
	}
	return { id, warning };
}
