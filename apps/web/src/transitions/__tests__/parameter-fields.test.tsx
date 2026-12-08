import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TransitionParameterFields } from "../components/parameter-fields";
import { getTransitionDefinition } from "../definitions";

test("Zoom Punch exposes both stored parameter values as named sliders", () => {
	const definition = getTransitionDefinition("pro.transition.zoomPunch")!;
	const html = renderToStaticMarkup(
		<TransitionParameterFields definition={definition} values={{ strength: 1.5, flash: 0.25 }}
			onPreview={() => {}} onCommit={() => {}} />,
	);
	const sliders = [...html.matchAll(/<span[^>]+role="slider"[^>]*>/g)].map(([tag]) => tag);
	expect(sliders).toHaveLength(2);
	expect(sliders[0]).toContain('aria-label="Strength"');
	expect(sliders[0]).toContain('aria-valuenow="1.5"');
	expect(sliders[1]).toContain('aria-label="Flash"');
	expect(sliders[1]).toContain('aria-valuenow="0.25"');
});
