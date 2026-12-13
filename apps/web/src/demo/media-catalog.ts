import type { GenerationBackend } from "@/ai/generation-backend";
import { modalGenModels } from "@/modal/gen-catalog";
import type { TProject } from "@/project/types";
import type { WsGenModel } from "@/wavespeed/schema";

// Only the web-demo layer routes the two UI lookups here. The static edition
// cannot start a WaveSpeed job, but an imported board can still name a model.
type Catalog = typeof import("@/wavespeed/gen-catalog").wsCatalog;
let savedCatalog: Catalog | undefined;

export function wsCatalog(backend: GenerationBackend = "modal"): WsGenModel[] {
	if (backend === "modal") return modalGenModels();
	return savedCatalog?.(backend) ?? [];
}

type ProjectModels = Pick<TProject, "boards" | "settings">;
const externalId = (id: unknown) =>
	typeof id === "string" && id.includes("/") && !id.startsWith("modal/");

function needsCatalog(project?: ProjectModels): boolean {
	const defaults = project?.settings?.defaults;
	if (externalId(defaults?.image) || externalId(defaults?.video)) return true;
	const boards = project?.boards?.list;
	return Array.isArray(boards) && boards.some((board) =>
		Array.isArray(board?.nodes) && board.nodes.some((node) =>
			(node?.kind === "picture" || node?.kind === "video") &&
			(externalId(node.params?.model) || externalId(node.job?.modelId) ||
				externalId(node.output?.model) ||
				(Array.isArray(node.takes) && node.takes.some((take) => externalId(take?.model)))),
		),
	);
}

// Leave the original ids and recorded costs intact even if this optional
// local chunk isn't cached offline. Opening the project again will retry.
export async function prepareSavedModels(project: ProjectModels, recovery?: ProjectModels) {
	if (savedCatalog || !(needsCatalog(project) || needsCatalog(recovery))) return;
	try {
		savedCatalog = (await import("@/wavespeed/gen-catalog")).wsCatalog;
	} catch (error) {
		console.warn("[demo] Saved model details are unavailable", error);
	}
}
