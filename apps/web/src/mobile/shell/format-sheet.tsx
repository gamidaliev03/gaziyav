"use client";

import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { canvasIsChosen } from "@/canvas/first-clip";
import { CANVAS_FORMATS, formatOf, sizeInFormat } from "@/preview/canvas-format";

/** Match the player's aspect-ratio menu, preserving the project's short edge. */
export function FormatSheet() {
	const t = useT();
	const editor = useEditor();
	const settings = useEditor((e) => e.project.getActiveOrNull()?.settings, ["project"]);
	const empty = useEditor((e) => e.timeline.getTotalDuration() <= 0, ["timeline", "scenes"]);
	if (!settings) return null;
	const size = settings.canvasSize;
	// By default an empty project adopts its first clip's shape. Tapping even
	// a 16:9 preset must make that an explicit choice for the next import.
	const active = empty && !canvasIsChosen(settings) ? null : formatOf(size);
	return (
		<div className="gz-formats">
			{CANVAS_FORMATS.map((format) => {
				const on = active === format.id;
				const next = sizeInFormat(size, format.id);
				const unit = 28 / Math.max(format.width, format.height);
				return (
					<button
						key={format.id}
						type="button"
						aria-pressed={on}
						aria-label={format.id + " · " + t(format.label)}
						onClick={() => {
							if (on) return;
							void editor.project.updateSettings({
								settings: {
									canvasSize: next,
									canvasSizeMode: "preset",
									originalCanvasSize: settings.originalCanvasSize ?? next,
									canvasFromClip: false,
								},
							});
						}}
					>
						<span aria-hidden="true">
							<i style={{ width: unit * format.width, height: unit * format.height }} />
						</span>
						<strong>{format.id}</strong>
						<small>{next.width}×{next.height}</small>
					</button>
				);
			})}
		</div>
	);
}
