import type { PointInput } from "@/cloud/client";
import { generateUUID } from "@/utils/id";

interface VariantSource {
	projectId: string;
	nodeId: string;
	previousOutput: string;
}

interface VariantRequest {
	take: string;
	input: PointInput;
	sceneId?: string;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const keyOf = (source: VariantSource) => "gaziyav-canvas-variant:" + JSON.stringify([source.projectId, source.nodeId, source.previousOutput]);

export function pendingCanvasVariant(source: VariantSource, storage: Store = localStorage): VariantRequest | undefined {
	const saved = storage.getItem(keyOf(source));
	if (saved === null) return undefined;
	const request = JSON.parse(saved) as VariantRequest;
	if (!request || !/^[0-9a-f-]{36}$/.test(request.take) ||
		(request.input?.backend !== "modal" && request.input?.backend !== "wavespeed") ||
		(request.input.kind !== "image" && request.input.kind !== "video") ||
		typeof request.input.model !== "string" || typeof request.input.prompt !== "string" ||
		(request.sceneId !== undefined && typeof request.sceneId !== "string")) {
		throw new Error("The previous canvas generation could not be verified. Check the provider's history.");
	}
	return request;
}

/** The receipt outlives the reply and the board's delayed save. A new output identifies the next explicit take. */
export async function withCanvasVariant<T>(
	source: VariantSource,
	prepare: () => Promise<{ input: PointInput; sceneId?: string; allowed?: number; account?: string }>,
	start: (request: VariantRequest, resuming: boolean, allowed?: number, account?: string) => Promise<T>,
	storage: Store = localStorage,
): Promise<T> {
	const key = keyOf(source);
	const submit = async () => {
		const saved = pendingCanvasVariant(source, storage);
		if (saved) return start(saved, true);
		const { input, sceneId, allowed, account } = await prepare();
		const request = { take: generateUUID(), input, sceneId };
		storage.setItem(key, JSON.stringify(request));
		return start(request, false, allowed, account);
	};
	if (typeof navigator !== "undefined" && navigator.locks) {
		return navigator.locks.request(key, { ifAvailable: true }, (lock) => {
			if (!lock) throw new Error("Another editor window is starting this take. Retry follows the same job.");
			return submit();
		});
	}
	return submit();
}

export function forgetFinishedCanvasVariant(source: VariantSource, take: string, storage: Store = localStorage) {
	if (pendingCanvasVariant(source, storage)?.take === take) storage.removeItem(keyOf(source));
}
