import { beforeAll, expect, test } from "bun:test";
import {
	createElement,
	isValidElement,
	type ReactNode,
	type ChangeEvent,
	type FocusEvent,
	type KeyboardEvent,
} from "react";
import { renderToString } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

beforeAll(async () => {
	await installOpenCutWasm();
});

async function fixture(ordinaryOpacity: number) {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { resolveAnimationPathValueAtTime } = await import("@/animation");
	const { mediaTime } = await import("@/wasm");
	const { MultiParamsTab } = await import("../components/multi-params-tab");
	const { NumberParamField, PropertyParamField } =
		await import("../components/property-param-field");
	const sec = (s: number) => mediaTime({ ticks: s * 120000 });
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scene = buildDefaultScene({ name: "Numeric edit QA", isMain: true });
	editor.project.setActiveProject({
		project: {
			metadata: {
				id: "numeric-noop",
				name: "QA",
				createdAt: new Date(0),
				updatedAt: new Date(0),
			},
			scenes: [scene],
			currentSceneId: scene.id,
			settings: {
				fps: { numerator: 30, denominator: 1 },
				canvasSize: { width: 1920, height: 1080 },
				background: { type: "color", color: "#000000" },
			},
			version: 1,
		} as never,
	});
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	for (const [i, opacity] of [
		[0, 0.2],
		[1, ordinaryOpacity],
	]) {
		const clip = buildElementFromMedia({
			mediaId: "qa",
			mediaType: "video",
			name: "QA " + i,
			duration: sec(4),
			startTime: sec(0),
		});
		editor.timeline.insertElement({
			element: { ...clip, params: { ...clip.params, opacity } },
			placement:
				i === 0
					? { mode: "explicit", trackId: scene.tracks.main.id }
					: { mode: "auto", newTrack: true },
		});
	}
	const refs = () => {
		const { main, overlay } = editor.scenes.getActiveScene().tracks;
		return [main, ...overlay].map((track) => ({
			trackId: track.id,
			elementId: track.elements[0].id,
		}));
	};
	const all = () => editor.timeline.getElementsWithTracks({ elements: refs() });
	const [animated] = refs();
	editor.timeline.upsertKeyframes({
		keyframes: [
			{ ...animated, propertyPath: "opacity", time: sec(0), value: 0.2 },
			{ ...animated, propertyPath: "opacity", time: sec(2), value: 0.8 },
		],
	});
	editor.playback.seek({ time: sec(1) });
	editor.selection.setSelectedElements({ elements: refs() });
	const state = () => ({
		animations: all().map(({ element }) => JSON.stringify(element.animations)),
		base: all().map(({ element }) => element.params.opacity),
		resolved: all().map(({ element }) =>
			resolveAnimationPathValueAtTime({
				animations: element.animations,
				propertyPath: "opacity",
				localTime: sec(1),
				fallbackValue: element.params.opacity ?? 1,
			}),
		),
		history: editor.command.depth(),
		preview: editor.timeline.isPreviewActive(),
	});
	type InputHandlers = {
		value: string;
		onFocus: (event: FocusEvent<HTMLInputElement>) => void;
		onChange: (event: ChangeEvent<HTMLInputElement>) => void;
		onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
		onBlur: (event: FocusEvent<HTMLInputElement>) => void;
	};
	function control() {
		let handlers!: InputHandlers;
		function find(
			node: ReactNode,
		): Parameters<typeof NumberParamField>[0] | undefined {
			if (Array.isArray(node)) {
				for (const child of node) {
					const found = find(child);
					if (found) return found;
				}
				return;
			}
			if (!isValidElement(node)) return;
			const props = node.props as Parameters<typeof NumberParamField>[0] & {
				children?: ReactNode;
			};
			if (node.type === PropertyParamField && props.param.key === "opacity")
				return props;
			return find(props.children);
		}
		function Harness() {
			const items = editor.timeline
				.getElementsWithTracks({
					elements: editor.selection.getSelectedElements(),
				})
				.map(({ track, element }) => ({ trackId: track.id, element }));
			// Real multi row's value/preview/commit callbacks and its real NumberParamField
			// hook (no mocked transaction state or manually substituted opacity).
			const row = find(MultiParamsTab({ items }));
			if (!row) throw Error("Actual opacity number field not found");
			handlers = NumberParamField(row).props as InputHandlers;
			return null;
		}
		renderToString(createElement(Harness));
		const field = {
			value: handlers.value,
			closest: (selector: string) =>
				selector === "[data-inspector]" ? {} : null,
			blur: () =>
				handlers.onBlur({
					target: field,
				} as unknown as FocusEvent<HTMLInputElement>),
		};
		handlers.onFocus({
			currentTarget: field,
		} as unknown as FocusEvent<HTMLInputElement>);
		return {
			shown: handlers.value,
			type: (value: string) => {
				field.value = value;
				handlers.onChange({
					target: field,
				} as unknown as ChangeEvent<HTMLInputElement>);
			},
			leave: () => field.blur(),
			escape: () => {
				handlers.onKeyDown({
					key: "Escape",
					currentTarget: field,
				} as unknown as KeyboardEvent<HTMLInputElement>);
				field.blur();
			},
		};
	}
	return { editor, refs, state, control };
}

test("typing back the same visible opacity on an animated/static selection adds no new key or Undo step", async () => {
	const f = await fixture(0.5);
	try {
		const before = f.state(),
			input = f.control();
		expect(input.shown).toBe("50");
		input.type("5");
		expect(f.state().preview).toBe(true);
		input.type("50");
		input.leave();
		expect(f.state()).toEqual(before);
	} finally {
		f.editor.save.stop();
	}
});

test("typing the first clip's opacity into genuinely Mixed values still commits once; Undo restores both", async () => {
	const f = await fixture(0.4);
	try {
		const before = f.state(),
			input = f.control();
		expect(input.shown).not.toBe("50");
		input.type("50");
		input.leave();
		expect(f.state().resolved).toEqual([0.5, 0.5]);
		expect(f.state().history).toBe(before.history + 1);
		f.editor.command.undo();
		expect(f.state()).toEqual(before);
	} finally {
		f.editor.save.stop();
	}
});

test("switching selection with a focused mixed numeric preview cancels it, including its new key", async () => {
	const f = await fixture(0.4);
	try {
		const before = f.state(),
			input = f.control();
		input.type("30");
		expect(f.state().preview).toBe(true);
		f.editor.selection.setSelectedElements({ elements: [f.refs()[1]] });
		expect(f.state()).toEqual(before);
		const after = f.control();
		expect(after.shown).toBe("40");
		after.type("60");
		after.leave();
		expect(f.state().base).toEqual([0.2, 0.6]);
		expect(f.state().animations).toEqual(before.animations);
		expect(f.state().history).toBe(before.history + 1);
	} finally {
		f.editor.save.stop();
	}
});

test("Escape in mixed numeric editing discards both clips' live preview and keeps history", async () => {
	const f = await fixture(0.4);
	try {
		const before = f.state(),
			input = f.control();
		input.type("30");
		expect(f.state().preview).toBe(true);
		input.escape();
		expect(f.state()).toEqual(before);
	} finally {
		f.editor.save.stop();
	}
});
