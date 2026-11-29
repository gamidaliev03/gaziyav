// The open project's own defaults on the server (Project settings → Services): the page announces them when a project
// opens or its picks change, and clears them on the projects page. modelChoices() (fal/server.ts), chosen()
// (providers/services.ts) and the generators' starting model (cloud/server.ts) merge them over Settings' picks, so every
// call site follows without passing the project along. Kept in memory and mirrored beside settings.json, so a restart of
// the server in the middle of a session keeps them. One window, one open project.
import fs from "node:fs";
import path from "node:path";
import { falModel, type FalTask } from "@/fal/models";
import { cleanPicks, isModelJob, type ProjectPicks } from "@/settings/jobs";
import { studioHome } from "./settings";

export interface ProjectScope {
	projectId: string;
	picks: ProjectPicks;
}

type Holder = { __gaziyavProjectScope?: ProjectScope | null };
const g = globalThis as Holder;

const file = () => path.join(studioHome(), "project-scope.json");
/** Unit tests without a home of their own never write next to the real settings. */
const mayWrite = () => !(process.env.STUDIO_TEST === "1" && !process.env.LIPSYNC_HOME);

export function projectScope(): ProjectScope | null {
	if (g.__gaziyavProjectScope !== undefined) return g.__gaziyavProjectScope;
	g.__gaziyavProjectScope = null;
	if (!mayWrite()) return null;
	try {
		const j = JSON.parse(fs.readFileSync(file(), "utf8")) as { projectId?: unknown; picks?: unknown };
		if (typeof j.projectId === "string" && j.projectId) g.__gaziyavProjectScope = { projectId: j.projectId, picks: cleanPicks(j.picks) };
	} catch {}
	return g.__gaziyavProjectScope;
}

export function setProjectScope(next: ProjectScope | null) {
	g.__gaziyavProjectScope = next ? { projectId: next.projectId, picks: cleanPicks(next.picks) } : null;
	if (!mayWrite()) return;
	try {
		if (!next) return void fs.rmSync(file(), { force: true });
		fs.mkdirSync(studioHome(), { recursive: true });
		const tmp = `${file()}.tmp`;
		fs.writeFileSync(tmp, JSON.stringify(g.__gaziyavProjectScope), { mode: 0o600 });
		fs.renameSync(tmp, file());
	} catch {}
}

/** The open project's picks ({} when no project is open or it has none). */
export const projectPicks = (): ProjectPicks => projectScope()?.picks ?? {};

/** The project's model picks that are models of their own task (the rest — a WaveSpeed generator, a search — is read where it is used). */
export function projectModelPicks(): Partial<Record<FalTask, string>> {
	return Object.fromEntries(Object.entries(projectPicks()).filter(([job, id]) => isModelJob(job) && falModel(id)?.task === job)) as Partial<Record<FalTask, string>>;
}

/** Tests: forget the memory (the next read is the file's). */
export function resetProjectScopeForTests() {
	g.__gaziyavProjectScope = undefined;
}
