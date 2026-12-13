import { expect, test } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { findChromeExecutable, withBrowserFixture } from "@/components/ui/__tests__/_browser-harness";
import type { GraphicElement, VideoElement } from "@/timeline/types";

interface Sample {
	kind: string;
	rate: number;
	value: string;
	panelWidth: number;
	containerWidth: number;
	inputWidth: number;
	inputScrollWidth: number;
	inputClientWidth: number;
	fieldRight: number;
	suffixRight: number;
	wrapperDisplay: string;
	wrapperWidth: number;
}

// Render the actual video and compound Speed controls. Their editor is in memory;
// no media, network, provider calls, project save or packaged app are involved.
async function speedMarkup() {
	await installOpenCutWasm();
	const { EditorCore } = await import("@/core");
	const { SpeedFields } = await import("@/speed/components/speed-tab");
	const { InspectorGroup } = await import("@/components/editor/panels/properties/components/inspector-ui");
	const { TooltipProvider } = await import("@/components/ui/tooltip");
	const { getInspectorSection } = await import("@/components/editor/panels/properties/slots");
	const { COMPOUND_RATE } = await import("@/montage/compound-speed");
	const { mediaTimeFromSeconds, ZERO_MEDIA_TIME } = await import("@/wasm");
	await import("@/montage/components/compound-speed-section");
	const editor = EditorCore.getInstance();
	editor.save.stop();
	try {
		const panels: React.ReactNode[] = [];
		for (const kind of ["video", "compound"] as const) {
			for (const rate of [1, 10]) {
				const base = {
					id: `speed-layout-${kind}-${rate}`,
					name: "Synthetic speed layout fixture",
					startTime: ZERO_MEDIA_TIME,
					duration: mediaTimeFromSeconds({ seconds: 6 }),
					trimStart: ZERO_MEDIA_TIME,
					trimEnd: ZERO_MEDIA_TIME,
				};
				let body: React.ReactNode;
				if (kind === "video") {
					const element: VideoElement = { ...base, type: "video", mediaId: "synthetic", params: {}, retime: { rate } };
					body = <InspectorGroup id={base.id} title="Speed"><SpeedFields element={element} trackId="synthetic" /></InspectorGroup>;
				} else {
					const element: GraphicElement = { ...base, type: "graphic", definitionId: "synthetic", params: { compound: true, [COMPOUND_RATE]: rate } };
					const section = getInspectorSection("speed@compound");
					if (!section) throw new Error("Compound Speed section was not registered");
					body = section.render({ element, trackId: "synthetic" });
				}
				panels.push(
					<div key={base.id} data-speed-fixture={kind} data-rate={rate}
						className="panel bg-background @container/insp flex min-w-0 flex-col overflow-hidden rounded-sm border"
						style={{ width: 252, ...{ "--insp-label": "clamp(4rem, 32%, 7rem)" } }}>
						{body}
					</div>,
				);
			}
		}
		return renderToStaticMarkup(<TooltipProvider><main className="flex flex-wrap items-start gap-4 p-4">{panels}</main></TooltipProvider>);
	} finally {
		EditorCore.reset();
	}
}

test.skipIf(!findChromeExecutable())("Speed and compound Speed keep 100/1000 fully readable across the real CSS breakpoints", async () => {
	const bodyHtml = await speedMarkup();
	await withBrowserFixture({ entrySource: "window.__ready = true;", bodyHtml }, async (browser) => {
		for (const [font, width] of [[16, 252], [16, 279], [16, 282], [16, 371], [24, 252], [24, 371], [24, 422], [24, 480]]) {
			await browser.evaluate(`(() => {
				document.documentElement.style.fontSize = '${font}px';
				for (const panel of document.querySelectorAll('[data-speed-fixture]')) panel.style.width = '${width}px';
			})()`);
			const samples = await browser.evaluate<Sample[]>(`Array.from(document.querySelectorAll('[data-speed-fixture]'), panel => {
				const row = panel.querySelector('[data-inspector-row="speed.rate"]');
				const input = row.querySelector('input');
				const wrapper = row.querySelector('[data-speed-slider]');
				const field = input.parentElement.parentElement;
				const suffix = input.parentElement.querySelector('span.absolute');
				return { kind: panel.dataset.speedFixture, rate: Number(panel.dataset.rate), value: input.value,
					panelWidth: panel.getBoundingClientRect().width, containerWidth: panel.clientWidth,
					inputWidth: input.getBoundingClientRect().width, inputScrollWidth: input.scrollWidth,
					inputClientWidth: input.clientWidth, fieldRight: field.getBoundingClientRect().right,
					suffixRight: suffix.getBoundingClientRect().right, wrapperDisplay: getComputedStyle(wrapper).display,
					wrapperWidth: wrapper.getBoundingClientRect().width };
			})`);
			expect(samples).toHaveLength(4);
			for (const sample of samples) {
				expect(sample.value).toBe(String(sample.rate * 100));
				expect(sample.inputScrollWidth).toBeLessThanOrEqual(sample.inputClientWidth);
				expect(sample.suffixRight).toBeLessThanOrEqual(sample.fieldRight + 1);
				if (sample.containerWidth < font * 17.5) {
					expect(sample.wrapperDisplay).toBe("none");
					expect(sample.wrapperWidth).toBe(0);
				} else {
					expect(sample.wrapperDisplay).not.toBe("none");
					expect(sample.wrapperWidth).toBeGreaterThan(0);
				}
			}
			console.log(JSON.stringify({ speedGeometry: { font, width, samples } }));
		}
	});
}, 60_000);
