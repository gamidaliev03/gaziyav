import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { usePoint } from "@/cloud/client";
import { useDisplayHost } from "@/displays/host";
import { useEditor } from "@/editor/use-editor";
import { useFal } from "@/fal/client";
import { useStudioStore } from "@/studio/client/studio-store";
import type { Board } from "../model";
import { type BoardPreview, previewBoard } from "../run";
import { shownBoard, useNodesStore } from "../store";
import { requestPrice } from "./price-request";
import type { PreviewQuoteCache } from "../types";

function samePricingGraph(previous: Board | undefined, current: Board | undefined): boolean {
	if (previous === current) return true;
	if (!previous || !current || previous.id !== current.id || previous.edges !== current.edges) return false;
	if (previous.nodes === current.nodes) return true;
	return previous.nodes.length === current.nodes.length && previous.nodes.every((node, index) => {
		const next = current.nodes[index];
		return node === next || (
			node.id === next.id && node.kind === next.kind && node.mode === next.mode &&
			node.params === next.params && node.source === next.source && node.output === next.output && node.job === next.job
		);
	});
}

export interface QuoteSession {
	page: Document;
	board: Board | undefined;
	quotes: PreviewQuoteCache;
}

function usePricingSession(): [QuoteSession, () => void] {
	const page = useDisplayHost("canvas")?.root.ownerDocument ?? globalThis.document;
	const current = useNodesStore(shownBoard);
	const projectId = useNodesStore((state) => state.projectId);
	const [board, setBoard] = useState(current);
	// Zustand keeps pricing inputs immutable. Use the previous graph through layout-only edits.
	const graph = samePricingGraph(board, current) ? board : current;
	if (graph !== board) setBoard(graph);
	const point = usePoint(useShallow(({ status }) => [status?.backend, status?.configured, status?.problem]));
	const fal = useFal(useShallow(({ status }) => [
		status?.backend, status?.modal, status?.wavespeed, status?.key, status?.kie.key, status?.argo.key,
		status?.choices.tts, status?.choices.lipsync,
		...(status?.models ?? []).flatMap((model) =>
			model.live && (model.task === "tts" || model.task === "lipsync") ? [model.id, model.live.usd, model.live.unit] : []
		),
	]));
	const speechSpeed = useStudioStore((state) => state.server?.settings.speechSpeed);
	// A lost receipt can make a take recoverable even when the saved graph did not change.
	const interrupted = useNodesStore(useShallow(({ runs }) => Object.values(runs).filter((run) => run.status === "error" || run.status === "cancelled")));
	const portrait = useEditor((editor) => {
		const size = editor.project.getActiveOrNull()?.settings.canvasSize;
		return !size || size.height >= size.width;
	}, ["project"]);
	const mediaIds = useMemo(() => {
		const ids = new Set<string>();
		for (const node of graph?.nodes ?? []) {
			if (node.source?.from === "media") ids.add(node.source.id);
			if (node.source?.from === "clip") ids.add(node.source.mediaId);
			if (node.output?.mediaId) ids.add(node.output.mediaId);
		}
		return ids;
	}, [graph]);
	const assets = useEditor(useCallback((editor) => editor.media.getAssets().filter((asset) => mediaIds.has(asset.id)), [mediaIds]), ["media"]);
	const [revision, setRevision] = useState(0);
	const refresh = useCallback(() => setRevision((value) => value + 1), []);
	const session = useMemo<QuoteSession>(
		() => ({ page, board: graph, quotes: new WeakMap() }),
		[page, graph, projectId, point, fal, speechSpeed, portrait, assets, interrupted, revision],
	);
	return [session, refresh];
}

interface CanvasPricing {
	session: QuoteSession;
	preview: BoardPreview | null;
	failed: boolean;
	refresh: () => void;
}

const PricingContext = createContext<CanvasPricing | null>(null);

export const useCanvasPricing = () => useContext(PricingContext);

export function CanvasPricingProvider({ children }: { children: ReactNode }) {
	const [session, refresh] = usePricingSession();
	const [result, setResult] = useState<{ session: QuoteSession; preview: BoardPreview | null }>();
	useEffect(() => {
		const { board, quotes } = session;
		if (!board) return;
		return requestPrice(
			() => previewBoard(board, quotes),
			(preview) => setResult({ session, preview }),
			300,
			undefined,
			session.page,
		);
	}, [session]);
	const preview = result?.session === session ? result.preview : null;
	const failed = result?.session === session && result.preview === null;
	const value = useMemo(() => ({ session, preview, failed, refresh }), [session, preview, failed, refresh]);
	return <PricingContext.Provider value={value}>{children}</PricingContext.Provider>;
}
