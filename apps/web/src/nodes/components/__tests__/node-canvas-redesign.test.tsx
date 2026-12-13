import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { ReactFlowProvider } from "@xyflow/react";
import { renderToStaticMarkup } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { ru } from "@/i18n/ru";
import { DEMO } from "@/demo/flag";
import { emptyBoard, makeEdge, makeNode, NODE_KINDS, OUT_TYPE, portsOf } from "../../model";
import { RECIPES } from "../../recipes";
import { shownBoard, useNodesStore } from "../../store";
import { BLOCK_TEXT } from "../../types";
import { AddMenu, menuSections, rowName, rowSubtitle } from "../add-menu";
import { shouldMeasureBoard, wireVisuals } from "../board";
import { CanvasWindow } from "../canvas-window";
import { wireVerdict } from "../flow";
import { KIND_ACCENT, PORT_WIRE_COLOR, TYPE_DOT, wireColorForKind, wireColorForType } from "../kinds";
import { NodeModelSelect, providerBadge } from "../model-select";
import { NodeBody, detectUploadMediaType, fileFitsNodeKind, mediaFits } from "../node-body";
import { NodeCard, partitionPorts, resolveCardNotice, shouldShowBlockedBelow, StateLine } from "../node-card";
import { ReadyChains } from "../ready-chains";

const identityT = (s: string, v?: Record<string, string | number>) =>
	v ? s.replace(/\{(\w+)\}/g, (_, k) => String(v[k])) : s;

/** Zustand v5 uses getInitialState() during renderToStaticMarkup; patch and restore cleanly for SSR assertions. */
function withServerSnapshot<T extends object, R>(store: { getInitialState: () => T }, patch: Partial<T>, run: () => R): R {
	const initial = store.getInitialState();
	const prev: Partial<T> = {};
	for (const k of Object.keys(patch) as Array<keyof T>) prev[k] = initial[k];
	Object.assign(initial, patch);
	try {
		return run();
	} finally {
		Object.assign(initial, prev);
	}
}

let EditorCore: typeof import("@/core").EditorCore;

beforeAll(async () => {
	await installOpenCutWasm();
	({ EditorCore } = await import("@/core"));
});

afterEach(() => {
	useNodesStore.getState().unload();
});

describe("progressive port disclosure (anti-Boeing cockpit)", () => {
	test("Video (AI) with only First frame connected hides the 5 unconnected optional ports when idle", () => {
		const video = makeNode("video", { x: 0, y: 0 }, { mode: "generate" });
		const inputs = portsOf(video).inputs;
		expect(inputs.map((p) => p.id)).toEqual(["prompt", "start", "end", "refs", "clip", "sound"]);

		const idle = partitionPorts({
			inputs,
			wiredPortIds: new Set(["start"]),
			expanded: false,
			pullingCompatible: false,
		});
		expect(idle.visible.map((p) => p.id)).toEqual(["start"]);
		expect(idle.hidden.map((p) => p.id)).toEqual(["prompt", "end", "refs", "clip", "sound"]);
		expect(idle.collapsibleCount).toBe(0);
	});

	test("Video (AI) with nothing connected collapses all 6 optional ports until expanded or targeted by a wire", () => {
		const video = makeNode("video", { x: 0, y: 0 }, { mode: "generate" });
		const inputs = portsOf(video).inputs;

		const idle = partitionPorts({
			inputs,
			wiredPortIds: new Set(),
			expanded: false,
			pullingCompatible: false,
		});
		expect(idle.visible).toEqual([]);
		expect(idle.hidden).toHaveLength(6);

		const expanded = partitionPorts({
			inputs,
			wiredPortIds: new Set(),
			expanded: true,
			pullingCompatible: false,
		});
		expect(expanded.visible.map((p) => p.id)).toEqual(["prompt", "start", "end", "refs", "clip", "sound"]);
		expect(expanded.hidden).toEqual([]);
		expect(expanded.collapsibleCount).toBe(6);
	});

	test("pulling a compatible wire immediately auto-expands matching optional ports while keeping wired ports mounted", () => {
		const video = makeNode("video", { x: 0, y: 0 }, { mode: "generate" });
		const inputs = portsOf(video).inputs;

		// Dragging a Picture wire onto a Video card whose First frame is already wired:
		// start (wired) + end & refs (compatible picture targets) all become visible immediately.
		const pictureDrag = partitionPorts({
			inputs,
			wiredPortIds: new Set(["start"]),
			expanded: false,
			pullingCompatible: true,
			compatiblePortIds: new Set(["end", "refs"]),
		});
		expect(pictureDrag.visible.map((p) => p.id)).toEqual(["start", "end", "refs"]);
		expect(pictureDrag.hidden.map((p) => p.id)).toEqual(["prompt", "clip", "sound"]);

		// Dragging an Audio wire onto the same Video card: wired `start` stays visible and `sound` expands!
		const audioDrag = partitionPorts({
			inputs,
			wiredPortIds: new Set(["start"]),
			expanded: false,
			pullingCompatible: true,
			compatiblePortIds: new Set(["sound"]),
		});
		expect(audioDrag.visible.map((p) => p.id)).toEqual(["start", "sound"]);
	});

	test("counterexample: required ports (Lipsync) and needed ports NEVER collapse", () => {
		const lipsync = makeNode("lipsync", { x: 0, y: 0 });
		const inputs = portsOf(lipsync).inputs;
		const idle = partitionPorts({
			inputs,
			wiredPortIds: new Set(),
			neededPortId: "face",
			expanded: false,
			pullingCompatible: false,
		});
		expect(idle.visible.map((p) => p.id)).toEqual(["face", "sound"]);
		expect(idle.hidden).toEqual([]);
		expect(idle.collapsibleCount).toBe(0);
	});

	test("dropping a wire anywhere on a card still connects to collapsed optional ports via wireVerdict", () => {
		const b = emptyBoard();
		const pic = makeNode("picture", { x: 0, y: 0 }, { mode: "generate" });
		const txt = makeNode("text", { x: 0, y: 200 });
		const sound = makeNode("voice", { x: 0, y: 400 });
		const vid = makeNode("video", { x: 400, y: 0 }, { mode: "generate" });
		b.nodes.push(pic, txt, sound, vid);
		b.edges.push(makeEdge({ node: pic.id, port: "out" }, { node: vid.id, port: "start" }));

		// Even though `prompt` and `sound` are collapsed on the Video card while idle,
		// dropping a Text or Voice wire anywhere on the card resolves cleanly to `prompt` / `sound`.
		expect(wireVerdict(b, { nodeId: txt.id, handleId: "out", type: "source" }, vid.id)).toMatchObject({
			ok: true,
			to: { node: vid.id, port: "prompt" },
		});
		expect(wireVerdict(b, { nodeId: sound.id, handleId: "out", type: "source" }, vid.id)).toMatchObject({
			ok: true,
			to: { node: vid.id, port: "sound" },
		});
	});

	test("rendered Video NodeCard shows connected First frame + '5 optional inputs' pill without duplicate '+' text", () => {
		EditorCore.reset();
		const s = useNodesStore.getState();
		s.openFor("p-redesign", undefined);
		const picId = s.addNode("picture", { x: 0, y: 0 }, { mode: "generate" });
		const { id: vidId } = s.addAfter(picId, "video", "start", { mode: "generate" });

		const html = withServerSnapshot(useNodesStore, { doc: useNodesStore.getState().doc }, () =>
			renderToStaticMarkup(
				<ReactFlowProvider>
					<NodeCard
						id={vidId}
						type="card"
						data={{}}
						selected={false}
						dragging={false}
						draggable
						selectable
						deletable
						isConnectable
						zIndex={0}
						positionAbsoluteX={360}
						positionAbsoluteY={0}
					/>
				</ReactFlowProvider>,
			),
		);

		expect(html).toContain('data-node-in="start"');
		expect(html).not.toContain('data-node-in="end"');
		expect(html).not.toContain('data-node-in="refs"');
		expect(html).not.toContain('data-node-in="clip"');
		expect(html).not.toContain('data-node-in="sound"');
		expect(html).not.toContain('data-node-in="prompt"');
		expect(html).toContain('data-node-more-ports="collapsed"');
		expect(html).toContain("5 optional inputs");
		expect(html).not.toContain("+ 5 optional inputs");
		// Video kind accent stripe & icon tint present, clipped inside full-height header chrome matching --radius-2xl - 1px (never a thin 2.5px or 1rem rounded-t strip that pokes past 1.25rem rounded-2xl)
		expect(html).toContain("from-violet-400/90");
		expect(html).toContain("data-node-header-chrome");
		expect(html).toContain("rounded-t-[calc(var(--radius-2xl)-1px)]");
		expect(html).not.toContain('class="h-[2.5px] w-full shrink-0 overflow-hidden rounded-t-[calc(1rem-1px)]"');
	});

	test("rendered Lipsync NodeCard shows both required inputs directly without any optional-inputs toggle", () => {
		EditorCore.reset();
		const s = useNodesStore.getState();
		s.openFor("p-lip", undefined);
		const lipId = s.addNode("lipsync", { x: 0, y: 0 });

		const html = withServerSnapshot(useNodesStore, { doc: useNodesStore.getState().doc }, () =>
			renderToStaticMarkup(
				<ReactFlowProvider>
					<NodeCard
						id={lipId}
						type="card"
						data={{}}
						selected
						dragging={false}
						draggable
						selectable
						deletable
						isConnectable
						zIndex={0}
						positionAbsoluteX={0}
						positionAbsoluteY={0}
					/>
				</ReactFlowProvider>,
			),
		);

		expect(html).toContain('data-node-in="face"');
		expect(html).toContain('data-node-in="sound"');
		expect(html).not.toContain("data-node-more-ports");
		// Selected ring glow & rose accent stripe
		expect(html).toContain("ring-primary/50");
		expect(html).toContain("from-rose-400/90");
		// Calm ready-to-fill notice on fresh Lipsync (never destructive red!)
		expect(html).toContain('data-node-need-tone="hint"');
		expect(html).not.toContain("text-destructive");
	});
});

describe("calm ready-to-fill state and zero duplicate error spam", () => {
	test("fresh card waiting for user prompt uses calm muted hint tone, NEVER destructive red", () => {
		const pic = makeNode("picture", { x: 0, y: 0 }, { mode: "generate" });
		const notice = resolveCardNotice({
			t: identityT,
			gone: null,
			ownBlocking: "Describe what to generate.",
		});
		expect(notice).toEqual({ text: "Describe what to generate.", tone: "hint" });

		const html = renderToStaticMarkup(<StateLine node={pic} notice={notice} fresh="empty" />);
		expect(html).toContain("data-node-need");
		expect(html).toContain('data-node-need-tone="hint"');
		expect(html).toContain("Describe what to generate.");
		expect(html).not.toContain("text-destructive");
		expect(html).not.toContain("bg-destructive");
	});

	test("never duplicates a blocker below Make when the card already displays a notice above Make", () => {
		// Same message on Picture
		expect(
			shouldShowBlockedBelow({
				blocking: "Describe what to generate.",
				ownBlocking: "Describe what to generate.",
				held: "Describe what to generate.",
				hasNoticeAbove: true,
				noticeAboveText: "Describe what to generate.",
				translatedBlocking: "Describe what to generate.",
			}),
		).toBe(false);

		// Different upstream message on Video when Video itself already shows its own prompt hint above Make
		expect(
			shouldShowBlockedBelow({
				blocking: "Describe what to generate.",
				ownBlocking: "Describe what happens in the shot.",
				held: "Describe what happens in the shot.",
				hasNoticeAbove: true,
				noticeAboveText: "Describe what happens in the shot.",
				translatedBlocking: "Describe what to generate.",
			}),
		).toBe(false);

		// Generic pick / input plan blocks are always explained by CardState / ports, never repeated below
		expect(
			shouldShowBlockedBelow({
				blocking: BLOCK_TEXT.pick,
				hasNoticeAbove: false,
			}),
		).toBe(false);
		expect(
			shouldShowBlockedBelow({
				blocking: BLOCK_TEXT.input,
				hasNoticeAbove: false,
			}),
		).toBe(false);

		// Counterexample: downstream Lipsync is ready on its own (no notice above), upstream Picture needs prompt ->
		// shows ONCE below Make so the user knows why Make is disabled.
		expect(
			shouldShowBlockedBelow({
				blocking: "Describe what to generate.",
				ownBlocking: undefined,
				held: undefined,
				hasNoticeAbove: false,
				noticeAboveText: null,
				translatedBlocking: "Describe what to generate.",
			}),
		).toBe(true);
	});

	test("real errors (missing deleted media & runtime failure) DO use destructive red styling", () => {
		const pic = makeNode("picture", { x: 0, y: 0 }, { mode: "media" });
		const missingPick = resolveCardNotice({ t: identityT, gone: "pick", goneName: "hero.png" });
		expect(missingPick?.tone).toBe("error");
		const missingHtml = renderToStaticMarkup(<StateLine node={pic} notice={missingPick} fresh="empty" />);
		expect(missingHtml).toContain('data-node-need-tone="error"');
		expect(missingHtml).toContain("text-destructive");
		expect(missingHtml).toContain("bg-destructive/10");

		// Runtime execution failure via store
		useNodesStore.getState().setRun(pic.id, { status: "error", error: "The generation failed" });
		const errorHtml = withServerSnapshot(useNodesStore, { runs: useNodesStore.getState().runs }, () =>
			renderToStaticMarkup(<StateLine node={pic} notice={null} fresh="empty" />),
		);
		expect(errorHtml).toContain("data-node-error");
		expect(errorHtml).toContain("The generation failed");
		expect(errorHtml).toContain("text-destructive");
		expect(errorHtml).toContain("bg-destructive/10");
	});
});

describe("distinctive node kind identity, colored wires, and provider badges", () => {
	test("every node kind has a complete accent definition and distinct studio hue family", () => {
		for (const kind of NODE_KINDS) {
			const accent = KIND_ACCENT[kind];
			expect(accent.stripe.length).toBeGreaterThan(0);
			expect(accent.headerWash.length).toBeGreaterThan(0);
			expect(accent.icon.length).toBeGreaterThan(0);
			expect(accent.pill.length).toBeGreaterThan(0);
			expect(accent.dot.length).toBeGreaterThan(0);
			expect(accent.wire).toMatch(/^#[0-9a-f]{6}$/i);
			expect(wireColorForKind(kind)).toBe(accent.wire);
		}
		// All 4 main pipeline nodes in Picture -> Video -> Lipsync <- Voice have distinct wire/accent colors
		const pipelineWires = new Set(["picture", "video", "voice", "lipsync"].map((k) => KIND_ACCENT[k as keyof typeof KIND_ACCENT].wire));
		expect(pipelineWires.size).toBe(4);
		expect(Object.keys(TYPE_DOT).sort()).toEqual(["audio", "picture", "text", "video"]);
	});

	test("wireVisuals colors wires by source output type, thickens on select, animates when active, and dashes when replaced", () => {
		for (const type of ["text", "picture", "video", "audio"] as const) {
			const idle = wireVisuals({ outType: type });
			expect(idle.stroke).toBe(PORT_WIRE_COLOR[type]);
			expect(idle.strokeWidth).toBeCloseTo(2.1, 2);
			expect(idle.glow).toBe(false);
			expect(idle.flowing).toBe(false);
		}
		expect(wireColorForType(OUT_TYPE.picture)).toBe("#34d399");
		expect(wireColorForType(OUT_TYPE.video)).toBe("#a78bfa");
		expect(wireColorForType(OUT_TYPE.voice)).toBe("#fbbf24");
		expect(wireColorForType(OUT_TYPE.text)).toBe("#818cf8");

		const sel = wireVisuals({ outType: "video", selected: true });
		expect(sel.strokeWidth).toBeCloseTo(2.8, 2);
		expect(sel.glow).toBe(true);
		expect(sel.flowing).toBe(false);

		const running = wireVisuals({ outType: "picture", active: true });
		expect(running.glow).toBe(true);
		expect(running.flowing).toBe(true);

		const replacing = wireVisuals({ outType: "audio", leaving: true });
		expect(replacing.stroke).toBe("var(--destructive)");
		expect(replacing.strokeDasharray).toBeTruthy();
		expect(replacing.flowing).toBe(false);
	});

	test("NodeModelSelect displays provider badge (WaveSpeed / Modal) alongside model name and price", () => {
		expect(providerBadge("wavespeed")).toBe("WaveSpeed");
		expect(providerBadge("modal")).toBe("Modal");
		expect(providerBadge(undefined, "wavespeed")).toBe("WaveSpeed");
		expect(providerBadge("unknown")).toBeUndefined();

		const html = renderToStaticMarkup(
			<NodeModelSelect
				label="Model"
				placeholder="Model"
				value="ws/kling-3"
				models={[{ id: "ws/kling-3", title: "Kling 3.0 Pro", provider: "WaveSpeed", price: "$0.28" }]}
				onChange={() => {}}
			/>,
		);
		expect(html).toContain("data-node-model");
		expect(html).toContain('data-node-model-provider="WaveSpeed"');
		expect(html).toContain("Kling 3.0 Pro");
		expect(html).toContain("$0.28");
	});
});

describe("ReadyChains gallery and grouped AddMenu contracts", () => {
	test("ReadyChains renders all recipe cards with colored visual chain step diagrams", () => {
		const html = renderToStaticMarkup(
			<ReactFlowProvider>
				<ReadyChains />
			</ReactFlowProvider>,
		);
		expect(html).toContain("data-canvas-ready");
		expect(html).toContain("Start with a ready workflow");
		for (const recipe of RECIPES) {
			expect(html).toContain(`data-canvas-recipe="${recipe.id}"`);
			expect(html).toContain(recipe.title);
		}
		// Talking video chain shows Picture, Video, Voice, Lipsync pills with distinct kind accents
		expect(html).toContain("bg-emerald-500/12");
		expect(html).toContain("bg-violet-500/12");
		expect(html).toContain("bg-amber-500/12");
		expect(html).toContain("bg-rose-500/12");
		// Valid HTML5 phrasing content: no <div> nested inside any recipe <button>
		const recipeButtons = html.match(/<button[^>]*data-canvas-recipe="[^"]+"[\s\S]*?<\/button>/g) ?? [];
		expect(recipeButtons.length).toBe(RECIPES.length);
		for (const buttonHtml of recipeButtons) {
			expect(buttonHtml).not.toContain("<div");
		}
	});

	test("AddMenu groups into AI Generation & Bring your own media when opened cleanly, and After / Not connected when a card is selected", () => {
		const allSections = menuSections({});
		expect(allSections.map((s) => s.id)).toEqual(["ai", "media"]);
		expect(allSections[0].rows.map((r) => rowName(r))).toEqual(["AI picture", "AI video", "Voice", "Lipsync", "Translation"]);
		expect(allSections[1].rows.map((r) => rowName(r))).toEqual(["Text", "Picture from a file", "Video from a file", "Audio"]);

		// Every row has a crisp subtitle and Russian translation
		for (const section of allSections) {
			expect(ru(section.title as string)).not.toBe(section.title);
			for (const row of section.rows) {
				const sub = rowSubtitle(row);
				expect(sub.length).toBeGreaterThan(10);
				expect(ru(sub)).not.toBe(sub);
			}
		}

		// With selected node (`after`)
		const afterSections = menuSections({
			after: { nodeId: "n1", name: "Picture" },
			choices: [
				{ kind: "video", mode: "generate", port: "start" },
				{ kind: "lipsync", port: "face" },
			],
		});
		expect(afterSections.map((s) => s.id)).toEqual(["after", "other"]);
		expect(afterSections[0].rows).toHaveLength(2);
		expect(afterSections[1].rows.some((r) => r.kind === "lipsync")).toBe(false);

		const html = renderToStaticMarkup(
			<AddMenu
				state={{ x: 100, y: 100, at: { x: 0, y: 0 } }}
				onPick={() => {}}
				onClose={() => {}}
			/>,
		);
		expect(html).toContain('data-canvas-add-menu="all"');
		expect(html).toContain('data-canvas-add-section="ai"');
		expect(html).toContain('data-canvas-add-section="media"');
		expect(html).toContain("AI Generation");
		expect(html).toContain("Bring your own media");
		expect(html).toContain('data-canvas-add-kind="video"');
	});

	test("Picture node in file mode renders visual dropzone with data-node-upload and format hint", () => {
		EditorCore.reset();
		const s = useNodesStore.getState();
		s.openFor("p-upload", undefined);
		const picId = s.addNode("picture", { x: 0, y: 0 }, { mode: "file" });

		const html = withServerSnapshot(useNodesStore, { doc: useNodesStore.getState().doc }, () =>
			renderToStaticMarkup(
				<ReactFlowProvider>
					<NodeCard
						id={picId}
						type="card"
						data={{}}
						selected={false}
						dragging={false}
						draggable
						selectable
						deletable
						isConnectable
						zIndex={0}
						positionAbsoluteX={0}
						positionAbsoluteY={0}
					/>
				</ReactFlowProvider>,
			),
		);

		expect(html).toContain('data-node-dropzone="idle"');
		expect(html).toContain("data-node-upload");
		expect(html).toContain("Drop a file or browse");
		expect(html).toContain("PNG · JPG · WebP");
		expect(html).toContain("from-emerald-400/90");
	});

	test("CanvasWindow offers board editing everywhere and chain execution only on desktop", () => {
		EditorCore.reset();
		const s = useNodesStore.getState();
		s.openFor("p-toolbar", undefined);

		const html = withServerSnapshot(useNodesStore, { doc: useNodesStore.getState().doc, open: true }, () =>
			renderToStaticMarkup(<CanvasWindow />),
		);

		expect(html).toContain("data-node-canvas");
		expect(html).toContain("data-canvas-close");
		expect(html).toContain("data-canvas-media-toggle");
		expect(html).toContain("data-canvas-undo");
		expect(html).toContain("data-canvas-redo");
		expect(html).toContain("data-canvas-fit");
		expect(html).toContain("data-canvas-tidy");
		expect(html).toContain("data-canvas-add");
		expect(html).toContain("Add step");
		if (DEMO) {
			expect(html).toContain("data-canvas-local");
			expect(html).not.toContain("data-canvas-run");
			const board = emptyBoard();
			for (const [kind, task] of [["voice", "wavevoice"], ["lipsync", "lipsync"], ["picture", "image"], ["video", "video"]] as const) {
				const node = makeNode(kind, { x: 0, y: 0 }, { mode: "generate" });
				const card = renderToStaticMarkup(<NodeBody node={node} board={board} />);
				expect(card).toContain(`data-node-studio="${task}"`);
				expect(card).not.toContain("data-studio-editor");
			}
		} else {
			expect(html).toContain("data-canvas-run");
			expect(html).toContain("Run chain");
		}
	});
});

describe("QA regression guards: upload validation and wire-drag layout stability", () => {
	test("UploadPick validation accepts matching MIME/extension files and rejects cross-kind or non-media files", () => {
		const png = new File(["img"], "photo.png", { type: "image/png" });
		const heicNoMime = new File(["img"], "IMG_001.HEIC", { type: "" });
		const mp4 = new File(["vid"], "clip.mp4", { type: "video/mp4" });
		const mkvNoMime = new File(["vid"], "camera.mkv", { type: "" });
		const mp3 = new File(["aud"], "voice.mp3", { type: "audio/mpeg" });
		const txt = new File(["hello"], "notes.txt", { type: "text/plain" });
		const pdf = new File(["%PDF"], "brief.pdf", { type: "application/pdf" });

		expect(detectUploadMediaType(heicNoMime)).toBe("image");
		expect(detectUploadMediaType(mkvNoMime)).toBe("video");
		expect(detectUploadMediaType(txt)).toBeNull();
		expect(detectUploadMediaType(pdf)).toBeNull();

		// Picture node accepts images only
		expect(fileFitsNodeKind("picture", png)).toBe(true);
		expect(fileFitsNodeKind("picture", heicNoMime)).toBe(true);
		expect(fileFitsNodeKind("picture", mp4)).toBe(false);
		expect(fileFitsNodeKind("picture", mp3)).toBe(false);
		expect(fileFitsNodeKind("picture", txt)).toBe(false);
		expect(fileFitsNodeKind("picture", pdf)).toBe(false);

		// Video node accepts video only (rejects image, audio, non-media, and post-import audio-only mp4)
		expect(fileFitsNodeKind("video", mp4)).toBe(true);
		expect(fileFitsNodeKind("video", mkvNoMime)).toBe(true);
		expect(fileFitsNodeKind("video", png)).toBe(false);
		expect(fileFitsNodeKind("video", mp3)).toBe(false);
		expect(fileFitsNodeKind("video", txt)).toBe(false);
		expect(mediaFits("video", "audio")).toBe(false);

		// Audio node accepts audio and video (clip's own sound), rejects image and non-media
		expect(fileFitsNodeKind("audio", mp3)).toBe(true);
		expect(fileFitsNodeKind("audio", mp4)).toBe(true);
		expect(fileFitsNodeKind("audio", png)).toBe(false);
		expect(fileFitsNodeKind("audio", txt)).toBe(false);

		// Rejection toast string is localized in Russian
		expect(ru("Choose a file that matches this node.")).not.toBe("Choose a file that matches this node.");
	});

	test("transient port auto-expansion while pulling a wire is never committed via measure() and never shifts stacked cards or mutates undo history", () => {
		expect(shouldMeasureBoard({ hasMeasured: true, smallZoom: false, pullingWire: false })).toBe(true);
		expect(shouldMeasureBoard({ hasMeasured: true, smallZoom: false, pullingWire: true })).toBe(false);
		expect(shouldMeasureBoard({ hasMeasured: true, smallZoom: true, pullingWire: false })).toBe(false);
		expect(shouldMeasureBoard({ hasMeasured: false, smallZoom: false, pullingWire: false })).toBe(false);

		const s = useNodesStore.getState();
		s.openFor("p-drag-stability", undefined);
		const picId = s.addNode("picture", { x: 0, y: 0 }, { mode: "generate" });
		const { id: vid1Id } = s.addAfter(picId, "video", "start", { mode: "generate" });
		const vid2Id = s.branchNode(vid1Id) as string;

		s.measure({ [picId]: { w: 288, h: 320 }, [vid1Id]: { w: 288, h: 340 }, [vid2Id]: { w: 288, h: 340 } });
		s.tidy();

		const beforeBoard = shownBoard(useNodesStore.getState())!;
		const [topVid, bottomVid] = [vid1Id, vid2Id]
			.map((id) => beforeBoard.nodes.find((n) => n.id === id)!)
			.sort((a, b) => a.y - b.y);
		const beforeHistory = JSON.stringify(useNodesStore.getState().history[beforeBoard.id]);

		// Simulate BoardCanvas receiving transient expanded dimensions (+56px) while pullingWire === true:
		const transientMeasured = { [topVid.id]: { w: 288, h: 396 } };
		if (shouldMeasureBoard({ hasMeasured: true, smallZoom: false, pullingWire: true })) {
			useNodesStore.getState().measure(transientMeasured);
		}

		// Stacked bottom card position and undo history remain completely untouched
		const afterBoard = shownBoard(useNodesStore.getState())!;
		expect(afterBoard.nodes.find((n) => n.id === bottomVid.id)?.y).toBe(bottomVid.y);
		expect(JSON.stringify(useNodesStore.getState().history[afterBoard.id])).toBe(beforeHistory);
	});
});
