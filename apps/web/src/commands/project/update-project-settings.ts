import { Command, type CommandResult } from "@/commands/base-command";
import { EditorCore } from "@/core";
import type { TProject, TProjectSettings } from "@/project/types";

export interface ProjectSettingsGenerations {
	fps: number;
	canvas: number;
}

const settingsGenerations = new Map<string, ProjectSettingsGenerations>();

function ensureGenerations(projectId: string): ProjectSettingsGenerations {
	let entry = settingsGenerations.get(projectId);
	if (!entry) {
		entry = { fps: 0, canvas: 0 };
		settingsGenerations.set(projectId, entry);
	}
	return entry;
}

export function getProjectSettingsGenerations(projectId: string): Readonly<ProjectSettingsGenerations> {
	const entry = ensureGenerations(projectId);
	return { fps: entry.fps, canvas: entry.canvas };
}

export function bumpProjectFpsGeneration(projectId: string): number {
	const entry = ensureGenerations(projectId);
	entry.fps += 1;
	return entry.fps;
}

export function restoreProjectFpsGeneration(
	projectId: string,
	expectedCurrent: number,
	previousGeneration: number,
): boolean {
	const entry = ensureGenerations(projectId);
	if (entry.fps !== expectedCurrent) return false;
	entry.fps = previousGeneration;
	return true;
}

export function bumpProjectCanvasGeneration(projectId: string): number {
	const entry = ensureGenerations(projectId);
	entry.canvas += 1;
	return entry.canvas;
}

export function restoreProjectCanvasGeneration(
	projectId: string,
	expectedCurrent: number,
	previousGeneration: number,
): boolean {
	const entry = ensureGenerations(projectId);
	if (entry.canvas !== expectedCurrent) return false;
	entry.canvas = previousGeneration;
	return true;
}

export function resetProjectSettingsGenerations(projectId?: string): void {
	if (projectId !== undefined) {
		settingsGenerations.delete(projectId);
		return;
	}
	settingsGenerations.clear();
}

const CANVAS_KEYS: ReadonlySet<keyof TProjectSettings> = new Set([
	"canvasSize",
	"canvasSizeMode",
	"lastCustomCanvasSize",
	"originalCanvasSize",
	"canvasFromClip",
]);

function touchesCanvasSettings(updates: Partial<TProjectSettings>): boolean {
	return (Object.keys(updates) as Array<keyof TProjectSettings>).some((key) => CANVAS_KEYS.has(key));
}

export class UpdateProjectSettingsCommand extends Command {
	private projectId: string | null;
	private previousValues: Partial<TProjectSettings> | null = null;
	private previousPresence: Set<keyof TProjectSettings> | null = null;
	private savedUpdatedAt: Date | null = null;
	private previousFpsGen: number | null = null;
	private appliedFpsGen: number | null = null;
	private previousCanvasGen: number | null = null;
	private appliedCanvasGen: number | null = null;

	constructor(
		private updates: Partial<TProjectSettings>,
		options?: { projectId?: string | null },
	) {
		super();
		this.projectId = options?.projectId ?? null;
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		const activeProject = editor.project.getActiveOrNull();
		if (!activeProject) return { status: "unchanged" };

		if (this.projectId === null) {
			this.projectId = activeProject.metadata.id;
		} else if (activeProject.metadata.id !== this.projectId) {
			return { status: "rejected" };
		}

		const prevSettings = activeProject.settings;
		const keys = Object.keys(this.updates) as Array<keyof TProjectSettings>;
		const previousValues: Partial<TProjectSettings> = {};
		const previousPresence = new Set<keyof TProjectSettings>();
		for (const key of keys) {
			if (key in prevSettings) {
				previousPresence.add(key);
				const val = prevSettings[key];
				(previousValues as Record<string, unknown>)[key] =
					val && typeof val === "object" ? structuredClone(val) : val;
			}
		}
		this.previousValues = previousValues;
		this.previousPresence = previousPresence;
		this.savedUpdatedAt = activeProject.metadata.updatedAt;

		const currentGen = getProjectSettingsGenerations(this.projectId);
		if ("fps" in this.updates && this.updates.fps !== undefined) {
			this.previousFpsGen = currentGen.fps;
			this.appliedFpsGen = bumpProjectFpsGeneration(this.projectId);
		} else {
			this.previousFpsGen = null;
			this.appliedFpsGen = null;
		}

		if (touchesCanvasSettings(this.updates)) {
			this.previousCanvasGen = currentGen.canvas;
			this.appliedCanvasGen = bumpProjectCanvasGeneration(this.projectId);
		} else {
			this.previousCanvasGen = null;
			this.appliedCanvasGen = null;
		}

		const nextUpdates: Partial<TProjectSettings> = {};
		for (const key of keys) {
			const val = this.updates[key];
			(nextUpdates as Record<string, unknown>)[key] =
				val && typeof val === "object" ? structuredClone(val) : val;
		}

		const updatedProject: TProject = {
			...activeProject,
			settings: { ...activeProject.settings, ...nextUpdates },
			metadata: { ...activeProject.metadata, updatedAt: new Date() },
		};

		editor.project.setActiveProject({ project: updatedProject });
		editor.save.markDirty();
		return undefined;
	}

	undo(): void {
		if (!this.previousValues || !this.previousPresence || !this.savedUpdatedAt || !this.projectId) {
			return;
		}
		const editor = EditorCore.getInstance();
		const activeProject = editor.project.getActiveOrNull();
		if (!activeProject || activeProject.metadata.id !== this.projectId) return;

		const canRevertFps =
			this.appliedFpsGen !== null &&
			this.previousFpsGen !== null &&
			restoreProjectFpsGeneration(this.projectId, this.appliedFpsGen, this.previousFpsGen);

		const canRevertCanvas =
			this.appliedCanvasGen !== null &&
			this.previousCanvasGen !== null &&
			restoreProjectCanvasGeneration(this.projectId, this.appliedCanvasGen, this.previousCanvasGen);

		const nextSettings: TProjectSettings = { ...activeProject.settings };
		const record = nextSettings as unknown as Record<string, unknown>;
		let revertedAny = false;

		for (const key of Object.keys(this.updates) as Array<keyof TProjectSettings>) {
			if (key === "fps") {
				if (!canRevertFps) continue;
			} else if (CANVAS_KEYS.has(key)) {
				if (!canRevertCanvas) continue;
			}
			revertedAny = true;
			if (this.previousPresence.has(key)) {
				const prevVal = this.previousValues[key];
				record[key] = prevVal && typeof prevVal === "object" ? structuredClone(prevVal) : prevVal;
			} else {
				delete record[key];
			}
		}

		if (!revertedAny) return;

		const updatedProject: TProject = {
			...activeProject,
			settings: nextSettings,
			metadata: { ...activeProject.metadata, updatedAt: this.savedUpdatedAt },
		};

		editor.project.setActiveProject({ project: updatedProject });
		editor.save.markDirty();
	}
}
