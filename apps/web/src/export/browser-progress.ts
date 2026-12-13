import { useEffect, useRef, useState } from "react";
import type { ExportState } from "./index";

/** Both browser controls show the submitted frames, separate from the weighted
 * progress of a desktop job. At the last frame the muxer still has work to do. */
export function browserExportProgress({ isExporting, render }: ExportState) {
	if (!isExporting) return null;
	if (render === undefined) return "Preparing";
	if (render === "audio") return "Preparing audio";
	if (render >= 1) return "Finishing the file";
	const percent = Math.round(render * 100);
	return percent > 0 ? Math.min(99, percent) : "Rendering video…";
}

/** When Cancel disappears, return keyboard focus unless the author moved it elsewhere. */
export function useBrowserExportControls(busy: boolean, onCancel: () => void) {
	const trigger = useRef<HTMLButtonElement>(null);
	const wasBusy = useRef(false);
	const [stopping, setStopping] = useState(false);
	useEffect(() => {
		if (wasBusy.current && !busy) {
			setStopping(false);
			const active = document.activeElement;
			if (active === document.body || active === trigger.current?.closest('[role="dialog"]')) {
				trigger.current?.focus();
			}
		}
		wasBusy.current = busy;
	}, [busy]);
	const cancel = () => {
		setStopping(true);
		onCancel();
	};
	return { trigger, stopping, cancel };
}
