"use client";

// Where the grading window lives: mounted once on the editor page; closed, none of the window's code is loaded.
// It also answers the action «open-grading» (⌘K, a shortcut the person may bind).
import dynamic from "next/dynamic";
import { bindAction } from "@/actions/registry";
import { PanelErrorBoundary } from "@/reliability/panel-error-boundary";
import { toggleGrading, useGrading } from "./store";

const GradingWindow = dynamic(() => import("./window"), { ssr: false });

bindAction("open-grading", () => void toggleGrading());

export function GradingDock() {
	const open = useGrading((s) => s.open);
	if (!open) return null;
	return (
		<PanelErrorBoundary name="Color grading">
			<GradingWindow />
		</PanelErrorBoundary>
	);
}
