"use client";

// Color → «AI color correction» where there is a picture to balance and the element is not a video file (a video keeps
// its own step that follows the picture over time: neural/components/ai-tools.tsx AutoColor). An adjustment layer
// read and the layer's own Color parameters are set, so the sliders right above this row move — one ⌘Z. A photo, a
// compound clip: the element's own picture, its own Color (assist/auto-color.ts).
import { useState } from "react";
import { autoColor } from "@/assist/auto-color";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import type { NumberParamDefinition } from "@/params";
import { InspectorRow, InspectorSlider, Split } from "../components/inspector-ui";
import { NumberParamField } from "../components/property-param-field";
import type { InspectorSectionProps } from "../slots";

const STRENGTH: NumberParamDefinition = { type: "number", key: "strength", label: "Strength", default: 100, min: 10, max: 100, step: 5 };

export function AutoColorFromPicture({ element, trackId }: InspectorSectionProps) {
	const t = useT();
	const [strength, setStrength] = useState(1);
	const [busy, setBusy] = useState(false);
	const layer = element.type === "effect";
	const run = async () => {
		setBusy(true);
		try {
			await autoColor({ trackId, elementId: element.id }, { strength });
		} finally {
			setBusy(false);
		}
	};
	return (
		<div className="flex flex-col gap-2 px-4 pb-3" data-ai-tool="autoColor" data-auto-color-reads={layer ? "under" : "own"}>
			<InspectorRow rowId="autoColor.strength" label={t("Strength")}>
				<Split slider>
					<InspectorSlider label={t("Strength")} min={10} max={100} step={5} resetValue={STRENGTH.default} value={Math.round(strength * 100)} onChange={(v) => setStrength(v / 100)} onCommit={() => {}} />
					{/* a field, not a caption: in a narrow inspector the slider is hidden and this number is the control */}
					<NumberParamField param={STRENGTH} value={Math.round(strength * 100)} unit="%" onPreview={(v) => setStrength(v / 100)} onCommit={() => {}} />
				</Split>
			</InspectorRow>
			<Button
				size="sm"
				disabled={busy}
				title={t(layer ? "White balance and levels of this layer, set from the picture under it." : "White balance and levels set from the picture itself.")}
				onClick={() => void run()}
				data-ai-tool-run="autoColor"
			>
				{t("Correct color")}
			</Button>
		</div>
	);
}
