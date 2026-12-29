import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider } from "@xyflow/react";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { TooltipProvider } from "@/components/ui/tooltip";
import { findChromeExecutable, withBrowserFixture } from "@/components/ui/__tests__/_browser-harness";
import { setLanguage } from "@/i18n";
import { ru } from "@/i18n/ru";
import type { MediaAsset } from "@/media/types";
import type { TimelineElement } from "@/timeline";
import { mediaTimeFromSeconds } from "@/wasm";
import {
	type Board,
	type BoardsDoc,
	emptyBoard,
	freshness,
	makeEdge,
	makeNode,
	NODE_KINDS,
	nodeById,
	nodeSig,
	validateBoards,
} from "../../model";
import { videoModeOf } from "../../params";
import { shownBoard, useNodesStore } from "../../store";
import { clipSource } from "../clip-source";
import {
	applyNodeSourcePick,
	clearNodeSource,
	disconnectNodeWire,
	feederMediaId,
	formatShortDuration,
	formatTrimSummary,
	isMediaSourceKind,
	isSourceMode,
	sourceTypeBadge,
	wiredRoleLabel,
} from "../node-body";
import { cardModeSwitch, NodeCard } from "../node-card";

let EditorCore: typeof import("@/core").EditorCore;

function withServerSnapshot<T extends object, R>(
	store: { getInitialState: () => T },
	patch: Partial<T>,
	run: () => R,
): R {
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

function renderCardHtml(nodeId: string, selected = false): string {
	return withServerSnapshot(
		useNodesStore,
		{ doc: useNodesStore.getState().doc, runs: useNodesStore.getState().runs },
		() =>
			renderToStaticMarkup(
				createElement(
					TooltipProvider,
					null,
					createElement(
						ReactFlowProvider,
						null,
						createElement(NodeCard, {
							id: nodeId,
							type: "card",
							data: {},
							selected,
							dragging: false,
							draggable: true,
							selectable: true,
							deletable: true,
							isConnectable: true,
							zIndex: 0,
							positionAbsoluteX: 0,
							positionAbsoluteY: 0,
						}),
					),
				),
			),
	);
}

function registerAssets(assets: MediaAsset[]) {
	const editor = EditorCore.getInstance();
	const media = editor.media as unknown as {
		assets: MediaAsset[];
		getAssets: () => MediaAsset[];
	};
	media.assets = assets;
	media.getAssets = () => assets;
}

const IMG_SVG = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#34d399"/></svg>').toString("base64")}`;
const IMG_SVG_2 = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#818cf8"/></svg>').toString("base64")}`;
const VID_THUMB = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#a78bfa"/></svg>').toString("base64")}`;

function makeMockAsset(overrides: Partial<MediaAsset> & { id: string; name: string; type: "image" | "video" | "audio" }): MediaAsset {
	const file = new File(["mock"], overrides.name, {
		type: overrides.type === "image" ? "image/png" : overrides.type === "video" ? "video/mp4" : "audio/mpeg",
	});
	return {
		file,
		url: overrides.type === "image" ? IMG_SVG : undefined,
		thumbnailUrl: overrides.type === "video" ? VID_THUMB : overrides.type === "image" ? IMG_SVG : undefined,
		duration: overrides.type === "image" ? undefined : 12,
		...overrides,
	};
}

beforeAll(async () => {
	await installOpenCutWasm();
	({ EditorCore } = await import("@/core"));
});

afterEach(() => {
	useNodesStore.getState().unload();
	EditorCore.reset();
	setLanguage("en");
});

describe("Unified source chip & mode toggle on picture/video/audio (no 4-tab boilerplate)", () => {
	test("cardModeSwitch renders 2-way Source|AI on picture/video, zero tabs on audio, and keeps Write|Timeline|AI on text", () => {
		expect(cardModeSwitch("picture", "file")).toEqual({ kind: "binary", value: "source" });
		expect(cardModeSwitch("picture", "media")).toEqual({ kind: "binary", value: "source" });
		expect(cardModeSwitch("picture", "timeline")).toEqual({ kind: "binary", value: "source" });
		expect(cardModeSwitch("picture", "generate")).toEqual({ kind: "binary", value: "generate" });

		expect(cardModeSwitch("video", "media")).toEqual({ kind: "binary", value: "source" });
		expect(cardModeSwitch("video", "generate")).toEqual({ kind: "binary", value: "generate" });

		expect(cardModeSwitch("audio", "file")).toBeNull();
		expect(cardModeSwitch("audio", "media")).toBeNull();
		expect(cardModeSwitch("audio", "timeline")).toBeNull();

		expect(cardModeSwitch("text", "typed")).toEqual({
			kind: "modes",
			modes: ["typed", "timeline", "generate"],
			value: "typed",
		});
		expect(cardModeSwitch("voice", undefined)).toBeNull();
		expect(cardModeSwitch("lipsync", undefined)).toBeNull();
		expect(cardModeSwitch("dub", undefined)).toBeNull();

		expect(isMediaSourceKind("picture")).toBe(true);
		expect(isMediaSourceKind("video")).toBe(true);
		expect(isMediaSourceKind("audio")).toBe(true);
		expect(isMediaSourceKind("text")).toBe(false);
		expect(isSourceMode("file")).toBe(true);
		expect(isSourceMode("media")).toBe(true);
		expect(isSourceMode("timeline")).toBe(true);
		expect(isSourceMode("generate")).toBe(false);
	});

	test("picture, video, and audio source modes render ONE unified empty trigger and ONE compact 44px cached thumbnail chip when populated (zero hover-only traps, zero <video> decode)", () => {
		EditorCore.reset();
		registerAssets([
			makeMockAsset({ id: "m-photo", name: "hero.png", type: "image", thumbnailUrl: IMG_SVG }),
			makeMockAsset({ id: "m-clip", name: "interview.mp4", type: "video", thumbnailUrl: VID_THUMB, duration: 18 }),
			makeMockAsset({ id: "m-audio", name: "podcast.mp3", type: "audio", duration: 74 }),
		]);

		const s = useNodesStore.getState();
		s.openFor("p-unified-chip", undefined);

		const emptyPic = s.addNode("picture", { x: 0, y: 0 }, { mode: "media" });
		const emptyAud = s.addNode("audio", { x: 350, y: 0 }, { mode: "file" });
		const popPic = s.addNode("picture", { x: 0, y: 300 }, { mode: "file", source: { from: "media", id: "m-photo" } });
		// Deliberately contain "6s" in a non-visible card ID to exercise
		// the duration-localization assertion independently of random IDs.
		const popVid = "fixture-duration-6s";
		s.addGraph([{ ...makeNode("video", { x: 350, y: 300 }, {
			mode: "timeline",
			source: {
				from: "clip",
				elementId: "el-1",
				trackId: "track-main",
				mediaId: "m-clip",
				name: "Interview Cut",
				type: "video",
				trim: { from: 2, length: 6 },
			},
		}), id: popVid }], []);
		const popAudFromVideo = s.addNode("audio", { x: 700, y: 300 }, { mode: "media", source: { from: "media", id: "m-clip" } });

		// Empty picture(media): clean 2-way Source|AI toggle + ONE unified dropzone trigger (no legacy <Select> boilerplate)
		const emptyPicHtml = renderCardHtml(emptyPic);
		const emptyPicTabs = [...emptyPicHtml.matchAll(/data-node-mode-pick="([^"]+)"/g)].map((m) => m[1]);
		expect(emptyPicTabs).toEqual(["source", "generate"]);
		expect(emptyPicHtml).toContain('data-node-mode="media"');
		expect(emptyPicHtml).toContain("data-node-source-trigger");
		expect(emptyPicHtml).toContain('data-node-dropzone="idle"');
		expect(emptyPicHtml).toContain("Timeline");
		expect(emptyPicHtml).toContain("Media");
		expect(emptyPicHtml).not.toContain("data-node-media-pick");

		// Empty audio(file): ZERO mode tab bar!
		const emptyAudHtml = renderCardHtml(emptyAud);
		expect([...emptyAudHtml.matchAll(/data-node-mode-pick="([^"]+)"/g)]).toHaveLength(0);
		expect(emptyAudHtml).toContain("data-node-source-trigger");
		expect(emptyAudHtml).toContain("MP3 · WAV · M4A");

		// Populated picture(file): 44px (size-11) cached thumb chip + Photo badge + File origin + keyboard-accessible Replace & Clear (no opacity-0 hover traps!)
		const popPicHtml = renderCardHtml(popPic);
		expect(popPicHtml).toContain('data-node-source-chip="media"');
		expect(popPicHtml).toContain('data-node-cached-thumb="md"');
		expect(popPicHtml).toContain("size-11");
		expect(popPicHtml).toContain("hero.png");
		expect(popPicHtml).toContain("Photo");
		expect(popPicHtml).toContain("File");
		expect(popPicHtml).toContain("data-node-source-replace");
		expect(popPicHtml).toContain("data-node-source-clear");
		expect(popPicHtml).toContain('aria-label="Replace"');
		expect(popPicHtml).toContain('aria-label="Clear"');
		expect(popPicHtml).not.toContain("opacity-0");
		expect(popPicHtml).not.toContain("<video");

		// Populated video(timeline): cached video thumbnail img (no <video> in chip!), trim range 0:02–0:08 · 6 s, data-node-clip preserved
		const popVidHtml = renderCardHtml(popVid);
		expect(popVidHtml).toContain('data-node-source-chip="clip"');
		expect(popVidHtml).toContain('data-node-clip="el-1"');
		expect(popVidHtml).toContain("Interview Cut");
		expect(popVidHtml).toContain("Video");
		expect(popVidHtml).toContain("Timeline");
		expect(popVidHtml).toContain("0:02–0:08 · 6 s");
		expect(popVidHtml).toContain(VID_THUMB);
		// The chip container itself never mounts a <video> decoder
		const chipSegment = popVidHtml.slice(
			popVidHtml.indexOf('data-node-source-chip="clip"'),
			popVidHtml.indexOf("data-node-result"),
		);
		expect(chipSegment).not.toContain("<video");

		// Populated audio from video sound: shows Sound badge + "Sound of interview.mp4"
		const popAudHtml = renderCardHtml(popAudFromVideo);
		expect(popAudHtml).toContain('data-node-source-chip="media"');
		expect(popAudHtml).toContain("Sound of interview.mp4");
		expect(popAudHtml).toContain("Sound");
		expect(sourceTypeBadge("audio", "video")).toBe("Sound");
		expect(sourceTypeBadge("audio", "audio")).toBe("Audio");

		// Russian localization check (incl. Defect #3: sub-minute duration uses "{s} с", never English "6s")
		setLanguage("ru");
		const ruPicHtml = renderCardHtml(popPic);
		expect(ruPicHtml).toContain(ru("Source"));
		expect(ruPicHtml).toContain(ru("AI"));
		expect(ruPicHtml).toContain(ru("Photo"));
		expect(ruPicHtml).toContain(`aria-label="${ru("Replace")}"`);
		expect(ruPicHtml).toContain(`aria-label="${ru("Clear")}"`);

		const ruVidHtml = renderCardHtml(popVid);
		expect(ruVidHtml).toContain(`data-node-card="${popVid}"`);
		const ruRange = ruVidHtml.match(/<span\b[^>]*\bdata-node-source-range\b[^>]*>([^<]*)<\/span>/)?.[1];
		expect(ruRange).toBe("0:02–0:08 · 6\u00a0с");
		const ruT = (key: string, vars?: Record<string, string | number>) => {
			const translated = ru(key);
			return vars ? translated.replace(/\{(\w+)\}/g, (_, k) => String(vars[k])) : translated;
		};
		expect(formatShortDuration(6, ruT)).toBe("6\u00a0с");
		expect(formatTrimSummary({ from: 1, length: 6 }, undefined, ruT)).toBe("0:01–0:07 · 6\u00a0с");
	});
});

describe("Risk #6 — Node canvas graph safety, wired-source badges, take switch, trim×speed, JSON persistence & 1-step Undo", () => {
	test("text → voice → lipsync preserves wired prompt hiding, shows wired-source badges & semantic thumbnails, and keeps VoicePicker read-only", () => {
		EditorCore.reset();
		registerAssets([
			makeMockAsset({ id: "m-face", name: "host.mp4", type: "video", thumbnailUrl: VID_THUMB, duration: 9 }),
			makeMockAsset({ id: "m-voice", name: "voice-take-1.wav", type: "audio", duration: 4.5 }),
		]);

		const s = useNodesStore.getState();
		s.openFor("p-chain", undefined);
		const textId = s.addNode("text", { x: 0, y: 0 }, { title: "Script", params: { text: "Welcome to Gaziyav!" } });
		const { id: voiceId } = s.addAfter(textId, "voice", "text");
		const faceId = s.addNode("video", { x: 0, y: 300 }, {
			title: "Host Clip",
			mode: "media",
			source: { from: "media", id: "m-face" },
		});
		const lipId = s.addNode("lipsync", { x: 700, y: 120 });
		s.connect({ node: faceId, port: "out" }, { node: lipId, port: "face" });
		s.connect({ node: voiceId, port: "out" }, { node: lipId, port: "sound" });

		// Produce voice output so lipsync sees a ready upstream voice take
		const boardBeforeOut = shownBoard(useNodesStore.getState())!;
		s.setOutput(voiceId, {
			type: "audio",
			mediaId: "m-voice",
			seconds: 4.5,
			madeAt: 1000,
			sig: nodeSig(boardBeforeOut, voiceId),
		});

		// Voice card: manual text textarea hidden (!wired), wired text banner visible with snippet & explicit Disconnect
		const voiceHtml = renderCardHtml(voiceId);
		expect(voiceHtml).not.toContain('data-node-field="text"');
		expect(voiceHtml).toContain('data-node-wired-banner="text"');
		expect(voiceHtml).toContain("data-node-wired-text");
		expect(voiceHtml).toContain("Script");
		expect(voiceHtml).toContain("Welcome to Gaziyav!");
		expect(voiceHtml).toContain("data-node-wire-disconnect");

		// Lipsync card: both required ports visible, semantic role preview strip shows Video or picture + Voice + Disconnect buttons
		const lipHtml = renderCardHtml(lipId);
		expect(lipHtml).toContain('data-node-in="face"');
		expect(lipHtml).toContain('data-node-in="sound"');
		expect(lipHtml).toContain('data-node-wired-strip="lipsync"');
		expect(lipHtml).toContain("Host Clip");
		expect(lipHtml).toContain("Video or picture");
		expect(lipHtml).toContain("Voice");
		expect(lipHtml).toContain(VID_THUMB);
		const disconnectBtns = [...lipHtml.matchAll(/data-node-wire-disconnect="([^"]+)"/g)];
		expect(disconnectBtns).toHaveLength(2);
	});

	test("multi-ref picture → video derives reference mode, shows References (N) thumbnails, and disconnecting ONE ref keeps all others + 1-step Undo", () => {
		EditorCore.reset();
		registerAssets([
			makeMockAsset({ id: "m-r1", name: "ref1.png", type: "image", thumbnailUrl: IMG_SVG }),
			makeMockAsset({ id: "m-r2", name: "ref2.png", type: "image", thumbnailUrl: IMG_SVG_2 }),
			makeMockAsset({ id: "m-r3", name: "ref3.png", type: "image", thumbnailUrl: IMG_SVG }),
		]);

		const s = useNodesStore.getState();
		s.openFor("p-refs", undefined);
		const p1 = s.addNode("picture", { x: 0, y: 0 }, { title: "Hero", mode: "media", source: { from: "media", id: "m-r1" } });
		const p2 = s.addNode("picture", { x: 0, y: 260 }, { title: "Style", mode: "media", source: { from: "media", id: "m-r2" } });
		const p3 = s.addNode("picture", { x: 0, y: 520 }, { title: "Prop", mode: "media", source: { from: "media", id: "m-r3" } });
		const txt = s.addNode("text", { x: 0, y: 780 }, { title: "Shot Prompt", params: { text: "Slow pan in golden hour" } });
		const vid = s.addNode("video", { x: 400, y: 120 }, { mode: "generate" });

		s.connect({ node: p1, port: "out" }, { node: vid, port: "refs" });
		s.connect({ node: p2, port: "out" }, { node: vid, port: "refs" });
		s.connect({ node: p3, port: "out" }, { node: vid, port: "refs" });
		s.connect({ node: txt, port: "out" }, { node: vid, port: "prompt" });

		const board = shownBoard(useNodesStore.getState())!;
		expect(videoModeOf(board, vid)).toBe("reference");

		const vidHtml = renderCardHtml(vid);
		expect(vidHtml).toContain("References (3)");
		expect(vidHtml).toContain("References (1/3)");
		expect(vidHtml).toContain("References (2/3)");
		expect(vidHtml).toContain("References (3/3)");
		// Prompt textarea hidden because prompt is wired; wired-source badge shown instead!
		expect(vidHtml).not.toContain('data-node-field="prompt"');
		expect(vidHtml).toContain('data-node-wired-banner="prompt"');
		expect(vidHtml).toContain("Shot Prompt");
		expect(vidHtml).toContain("Slow pan in golden hour");

		// Explicit Disconnect of the 2nd ref wire removes ONLY that wire; upstream Style node & other 2 refs stay intact!
		const ref2Edge = board.edges.find((e) => e.from.node === p2 && e.to.node === vid)!;
		disconnectNodeWire(ref2Edge.id);

		const afterDisc = shownBoard(useNodesStore.getState())!;
		expect(afterDisc.edges.filter((e) => e.to.node === vid && e.to.port === "refs")).toHaveLength(2);
		expect(nodeById(afterDisc, p2)?.source).toEqual({ from: "media", id: "m-r2" });
		expect(nodeById(afterDisc, p2)?.output?.mediaId).toBe("m-r2");

		// 1-step Undo restores the exact ref wire!
		s.undo();
		const afterUndo = shownBoard(useNodesStore.getState())!;
		expect(afterUndo.edges.filter((e) => e.to.node === vid && e.to.port === "refs")).toHaveLength(3);
	});

	test("upstream take switch updates downstream wired preview thumbnail and freshness cleanly without breaking wires", () => {
		EditorCore.reset();
		registerAssets([
			makeMockAsset({ id: "m-take-a", name: "take-a.png", type: "image", thumbnailUrl: IMG_SVG }),
			makeMockAsset({ id: "m-take-b", name: "take-b.png", type: "image", thumbnailUrl: IMG_SVG_2 }),
			makeMockAsset({ id: "m-vid-out", name: "vid.mp4", type: "video", thumbnailUrl: VID_THUMB }),
		]);

		const s = useNodesStore.getState();
		s.openFor("p-takes", undefined);
		const picId = s.addNode("picture", { x: 0, y: 0 }, { mode: "generate", params: { prompt: "Neon alley" } });
		const { id: vidId } = s.addAfter(picId, "video", "start", { mode: "generate", params: { prompt: "Push in" } });

		const b0 = shownBoard(useNodesStore.getState())!;
		const picSig = nodeSig(b0, picId);
		s.setOutput(picId, { type: "picture", mediaId: "m-take-a", madeAt: 100, sig: picSig });
		s.setOutput(picId, { type: "picture", mediaId: "m-take-b", madeAt: 200, sig: picSig });

		const b1 = shownBoard(useNodesStore.getState())!;
		s.setOutput(vidId, { type: "video", mediaId: "m-vid-out", madeAt: 300, sig: nodeSig(b1, vidId) });
		expect(freshness(shownBoard(useNodesStore.getState())!, vidId)).toBe("fresh");

		const beforeSwitchHtml = renderCardHtml(vidId);
		expect(beforeSwitchHtml).toContain('data-node-wired-media="m-take-b"');
		expect(beforeSwitchHtml).toContain(IMG_SVG_2);

		// Switch upstream picture take back to take A
		s.pickTake(picId, 0);
		const b2 = shownBoard(useNodesStore.getState())!;
		expect(feederMediaId(nodeById(b2, picId)!)).toBe("m-take-a");
		expect(freshness(b2, vidId)).toBe("stale");
		expect(b2.edges).toHaveLength(1);

		const afterSwitchHtml = renderCardHtml(vidId);
		expect(afterSwitchHtml).toContain('data-node-wired-media="m-take-a"');
		expect(afterSwitchHtml).toContain(IMG_SVG);
		expect(afterSwitchHtml).toContain("First frame");
	});

	test("late AI take becomes selectable after switching back from Source, even without an active generated result", () => {
		EditorCore.reset();
		registerAssets([
			makeMockAsset({ id: "m-late", name: "late.png", type: "image", thumbnailUrl: IMG_SVG }),
			makeMockAsset({ id: "m-source", name: "source.png", type: "image", thumbnailUrl: IMG_SVG_2 }),
		]);
		const s = useNodesStore.getState();
		s.openFor("late-takes-render", undefined);
		const id = s.addNode("picture", { x: 0, y: 0 }, { mode: "generate", params: { prompt: "Sky" } });
		const sig = nodeSig(shownBoard(useNodesStore.getState())!, id);
		s.setSourceWithMode(id, "media", { from: "media", id: "m-source" });
		s.setOutput(id, { type: "picture", mediaId: "m-late", madeAt: 100, sig });

		const source = renderCardHtml(id);
		expect(source).toContain('data-node-result="m-source"');
		expect(source).not.toContain('data-node-take=');
		s.setMode(id, "generate");
		const emptyAI = renderCardHtml(id);
		expect(emptyAI).not.toContain("data-node-result=");
		expect(emptyAI).toContain('data-node-takes="1"');
		expect(emptyAI).toContain('data-node-take="1"');
		s.pickTake(id, 0);
		expect(renderCardHtml(id)).toContain('data-node-result="m-late"');
		expect(freshness(shownBoard(useNodesStore.getState())!, id)).toBe("fresh");
	});

	test("an accepted AI receipt still exposes Retry and Stop when a source is selected", () => {
		EditorCore.reset();
		registerAssets([makeMockAsset({ id: "m-source-receipt", name: "source.png", type: "image", thumbnailUrl: IMG_SVG })]);
		const s = useNodesStore.getState();
		s.openFor("receipt-source-card", undefined);
		const id = s.addNode("picture", { x: 0, y: 0 }, { mode: "generate" });
		s.setJob(id, { api: "cloud", id: "fixture-order", startedAt: 1, sig: nodeSig(shownBoard(useNodesStore.getState())!, id) });
		s.setSourceWithMode(id, "media", { from: "media", id: "m-source-receipt" });
		s.setRun(id, { status: "error", error: "Fixture disconnect" });
		const retry = renderCardHtml(id);
		expect(retry).toContain("data-node-retry=");
		expect(retry).not.toContain("data-node-make=");
		s.setRun(id, { status: "running", progress: 0.3 });
		const running = renderCardHtml(id);
		expect(running).toContain("data-node-stop=");
		expect(running).toContain('data-node-result="m-source-receipt"');
	});

	test("timeline span with trim×speed (2× retime) persists cleanly and survives save & reload JSON round-trip with 0 leaked File objects", () => {
		EditorCore.reset();
		const clipAsset = makeMockAsset({ id: "m-fast", name: "action.mp4", type: "video", thumbnailUrl: VID_THUMB, duration: 20 });
		const photoAsset = makeMockAsset({ id: "m-still", name: "portrait.png", type: "image", thumbnailUrl: IMG_SVG });
		registerAssets([clipAsset, photoAsset]);

		const retimedElement = {
			id: "el-fast",
			name: "Action 2x",
			type: "video",
			mediaId: "m-fast",
			startTime: mediaTimeFromSeconds({ seconds: 0 }),
			duration: mediaTimeFromSeconds({ seconds: 3 }),
			trimStart: mediaTimeFromSeconds({ seconds: 1 }),
			trimEnd: mediaTimeFromSeconds({ seconds: 13 }),
			retime: { rate: 2 },
		} as unknown as TimelineElement;

		const ref = clipSource(retimedElement, "track-main", "video");
		expect(ref).toEqual({
			from: "clip",
			elementId: "el-fast",
			trackId: "track-main",
			mediaId: "m-fast",
			name: "Action 2x",
			type: "video",
			trim: { from: 1, length: 6 },
		});
		expect(formatTrimSummary(ref?.trim)).toBe("0:01–0:07 · 6 s");

		let savedPayload: BoardsDoc | null = null;
		const s = useNodesStore.getState();
		const unsub = s.setSaver((_proj, doc) => {
			savedPayload = JSON.parse(JSON.stringify(doc)) as BoardsDoc;
			return true;
		});

		try {
			s.openFor("p-persist", undefined);
			const vidSrc = s.addNode("video", { x: 0, y: 0 }, { mode: "file" });
			const picSrc = s.addNode("picture", { x: 0, y: 300 }, { mode: "file" });
			const dubId = s.addNode("dub", { x: 400, y: 0 });
			const lipId = s.addNode("lipsync", { x: 400, y: 300 });
			const txtId = s.addNode("text", { x: 0, y: 600 }, { params: { text: "Dub line" } });
			const voiceId = s.addNode("voice", { x: 200, y: 600 });

			// Pick timeline clip via applyNodeSourcePick -> switches mode to "timeline" cleanly
			expect(applyNodeSourcePick(vidSrc, "timeline", ref!)).toBe(true);
			// Pick media item -> switches mode to "media" cleanly
			expect(applyNodeSourcePick(picSrc, "media", { from: "media", id: "m-still" })).toBe(true);

			s.connect({ node: vidSrc, port: "out" }, { node: dubId, port: "video" });
			s.connect({ node: picSrc, port: "out" }, { node: lipId, port: "face" });
			s.connect({ node: txtId, port: "out" }, { node: voiceId, port: "text" });
			s.connect({ node: voiceId, port: "out" }, { node: lipId, port: "sound" });

			// Verify dub card renders wired trim summary from upstream timeline span
			const dubHtml = renderCardHtml(dubId);
			expect(dubHtml).toContain('data-node-wired-strip="dub"');
			expect(dubHtml).toContain("Source video");
			expect(dubHtml).toContain("0:01–0:07 · 6 s");

			// Flush save & verify JSON serialization has ZERO File/Blob/blob: leaks
			expect(s.flushSave()).toBe(true);
			expect(savedPayload).not.toBeNull();
			const serialized = JSON.stringify(savedPayload);
			expect(serialized).not.toContain("blob:");
			expect(serialized).not.toContain('"file":');

			// Negative control: raw File / invalid source injected into raw saved JSON is stripped by validateBoards
			const poisoned = JSON.parse(serialized) as BoardsDoc;
			(poisoned.list[0].nodes[0].params as Record<string, unknown>).rawFile = new File(["x"], "bad.mp4");
			(poisoned.list[0].nodes[0] as unknown as Record<string, unknown>).source = { from: "file", file: new File(["x"], "bad.mp4") };
			const sanitized = validateBoards(poisoned)!;
			expect(sanitized.list[0].nodes[0].source).toBeUndefined();
			expect(sanitized.list[0].nodes[0].params.rawFile).toEqual({});

			// Full unload + reload from clean saved JSON restores 100% of modes, trim×speed, and edges
			s.unload();
			s.openFor("p-persist", JSON.parse(serialized));
			const reloaded = shownBoard(useNodesStore.getState())!;
			const reloadedVid = nodeById(reloaded, vidSrc)!;
			const reloadedPic = nodeById(reloaded, picSrc)!;
			expect(reloadedVid.mode).toBe("timeline");
			expect(reloadedVid.source).toEqual(ref!);
			expect(reloadedVid.output?.trim).toEqual({ from: 1, length: 6 });
			expect(reloadedPic.mode).toBe("media");
			expect(reloadedPic.source).toEqual({ from: "media", id: "m-still" });
			expect(reloaded.edges).toHaveLength(4);
		} finally {
			unsub();
		}
	});

	test("explicit Clear source preserves mode, wires, Media pool & Timeline clips with 1-step Undo/Redo, and rendering NEVER mutates history", () => {
		EditorCore.reset();
		const asset = makeMockAsset({ id: "m-keep", name: "keep.mp4", type: "video", thumbnailUrl: VID_THUMB, duration: 8 });
		registerAssets([asset]);

		const s = useNodesStore.getState();
		s.openFor("p-clear-vs-wire", undefined);
		const vidId = s.addNode("video", { x: 0, y: 0 }, { mode: "media", source: { from: "media", id: "m-keep" } });
		const { id: dubId } = s.addAfter(vidId, "dub", "video");

		const boardBefore = shownBoard(useNodesStore.getState())!;
		const historyBeforeRender = JSON.stringify(useNodesStore.getState().history[boardBefore.id]);

		// Rendering both cards must NEVER mutate board, edges, or undo history
		renderCardHtml(vidId, true);
		renderCardHtml(dubId, false);
		expect(JSON.stringify(useNodesStore.getState().history[boardBefore.id])).toBe(historyBeforeRender);

		// Explicit Clear source: clears ONLY node.source & derived output; preserves mode, outgoing edge, and Media pool!
		clearNodeSource(vidId);
		const afterClear = shownBoard(useNodesStore.getState())!;
		expect(nodeById(afterClear, vidId)?.source).toBeUndefined();
		expect(nodeById(afterClear, vidId)?.output).toBeUndefined();
		expect(nodeById(afterClear, vidId)?.mode).toBe("media");
		expect(afterClear.edges).toHaveLength(1);
		expect(afterClear.edges[0].from.node).toBe(vidId);
		expect(afterClear.edges[0].to.node).toBe(dubId);
		expect(EditorCore.getInstance().media.getAssets().some((a) => a.id === "m-keep")).toBe(true);

		// 1-step Undo restores exact source & output; Redo clears it again!
		s.undo();
		const afterUndo = shownBoard(useNodesStore.getState())!;
		expect(nodeById(afterUndo, vidId)?.source).toEqual({ from: "media", id: "m-keep" });
		expect(nodeById(afterUndo, vidId)?.output?.mediaId).toBe("m-keep");
		expect(afterUndo.edges).toHaveLength(1);

		s.redo();
		expect(nodeById(shownBoard(useNodesStore.getState())!, vidId)?.source).toBeUndefined();
		expect(shownBoard(useNodesStore.getState())!.edges).toHaveLength(1);
	});

	test("Defect #4: cross-mode source pick/replace (file → timeline → media) commits atomically in ONE Undo/Redo step", () => {
		EditorCore.reset();
		const s = useNodesStore.getState();
		s.openFor("p-atomic-undo", undefined);
		const vidId = s.addNode("video", { x: 0, y: 0 }, { mode: "file" });
		const { id: dubId } = s.addAfter(vidId, "dub", "video");

		const clipRef = {
			from: "clip" as const,
			elementId: "el-a",
			trackId: "track-main",
			mediaId: "m-clip-a",
			name: "Cut A",
			type: "video" as const,
			trim: { from: 1, length: 6 },
		};
		expect(applyNodeSourcePick(vidId, "timeline", clipRef)).toBe(true);
		expect(applyNodeSourcePick(vidId, "media", { from: "media", id: "m-pool-b" })).toBe(true);

		// 1 single Undo restores timeline mode + clipRef + output directly (no broken empty media intermediate step!)
		s.undo();
		const afterOneUndo = shownBoard(useNodesStore.getState())!;
		expect(nodeById(afterOneUndo, vidId)?.mode).toBe("timeline");
		expect(nodeById(afterOneUndo, vidId)?.source).toEqual(clipRef);
		expect(nodeById(afterOneUndo, vidId)?.output?.mediaId).toBe("m-clip-a");
		expect(afterOneUndo.edges.filter((e) => e.from.node === vidId && e.to.node === dubId)).toHaveLength(1);

		// 1 single Redo restores media mode + m-pool-b atomically
		s.redo();
		const afterOneRedo = shownBoard(useNodesStore.getState())!;
		expect(nodeById(afterOneRedo, vidId)?.mode).toBe("media");
		expect(nodeById(afterOneRedo, vidId)?.source).toEqual({ from: "media", id: "m-pool-b" });
		expect(nodeById(afterOneRedo, vidId)?.output?.mediaId).toBe("m-pool-b");

		// 2 Undos return cleanly to the initial empty file node
		s.undo();
		s.undo();
		const backToEmpty = shownBoard(useNodesStore.getState())!;
		expect(nodeById(backToEmpty, vidId)?.mode).toBe("file");
		expect(nodeById(backToEmpty, vidId)?.source).toBeUndefined();
		expect(nodeById(backToEmpty, vidId)?.output).toBeUndefined();
	});

	test("Defect #5: Source → AI → Source, AI(generated) → Source, and legacy orphaned output NEVER render stale NodeResult under empty dropzone", () => {
		EditorCore.reset();
		registerAssets([
			makeMockAsset({ id: "m-vid", name: "clip.mp4", type: "video", thumbnailUrl: VID_THUMB, duration: 8 }),
			makeMockAsset({ id: "m-ai", name: "generated.png", type: "image", thumbnailUrl: IMG_SVG }),
		]);
		const s = useNodesStore.getState();
		s.openFor("p-no-orphan-result", undefined);

		// Case 5A: Source(picked) -> AI -> Source
		const vidId = s.addNode("video", { x: 0, y: 0 }, { mode: "media", source: { from: "media", id: "m-vid" } });
		expect(nodeById(shownBoard(useNodesStore.getState())!, vidId)?.output?.mediaId).toBe("m-vid");
		s.setMode(vidId, "generate");
		expect(nodeById(shownBoard(useNodesStore.getState())!, vidId)?.output).toBeUndefined();
		s.setMode(vidId, "file");
		const vAfter = nodeById(shownBoard(useNodesStore.getState())!, vidId)!;
		expect(vAfter.source).toBeUndefined();
		expect(vAfter.output).toBeUndefined();
		const vHtml = renderCardHtml(vidId);
		expect(vHtml).toContain("data-node-source-trigger");
		expect(vHtml).not.toContain("data-node-result");
		expect(vHtml).not.toContain("data-node-next-steps");

		// Case 5B: AI(paid generated output) -> Source clears active output (no stale preview) while preserving paid take in takes & 1-step Undo
		const picId = s.addNode("picture", { x: 400, y: 0 }, { mode: "generate", params: { prompt: "Sunset" } });
		const bBefore = shownBoard(useNodesStore.getState())!;
		s.setOutput(picId, { type: "picture", mediaId: "m-ai", madeAt: 500, sig: nodeSig(bBefore, picId) });
		s.setMode(picId, "file");
		const pAfter = nodeById(shownBoard(useNodesStore.getState())!, picId)!;
		expect(pAfter.output).toBeUndefined();
		expect(pAfter.takes?.some((tk) => tk.mediaId === "m-ai")).toBe(true);
		const pHtml = renderCardHtml(picId);
		expect(pHtml).toContain("data-node-source-trigger");
		expect(pHtml).not.toContain("data-node-result");
		s.undo();
		expect(nodeById(shownBoard(useNodesStore.getState())!, picId)?.mode).toBe("generate");
		expect(nodeById(shownBoard(useNodesStore.getState())!, picId)?.output?.mediaId).toBe("m-ai");

		// Case 5C: Defense-in-depth on legacy saved board that somehow has mode:"file", source:undefined, output:{mediaId:"m-vid"}
		const legacyBoard = emptyBoard("Legacy");
		const legacyNode = makeNode("video", { x: 0, y: 0 }, {
			mode: "file",
			output: { type: "video", mediaId: "m-vid", madeAt: 100, sig: "old-sig" },
		});
		legacyBoard.nodes.push(legacyNode);
		s.unload();
		s.openFor("p-legacy-orphan", { v: 1, shown: legacyBoard.id, list: [legacyBoard] });
		const legacyHtml = renderCardHtml(legacyNode.id);
		expect(legacyHtml).toContain("data-node-source-trigger");
		expect(legacyHtml).not.toContain("data-node-result");
		expect(legacyHtml).not.toContain("data-node-next-steps");
	});

	test("wiredRoleLabel aligns semantic roles with AI Composer across all video modes and transform kinds", () => {
		expect(wiredRoleLabel("video", "start", { videoMode: "image" })).toBe("First frame");
		expect(wiredRoleLabel("video", "start", { videoMode: "avatar" })).toBe("Portrait");
		expect(wiredRoleLabel("video", "end", { videoMode: "frames" })).toBe("Last frame");
		expect(wiredRoleLabel("video", "refs", { videoMode: "reference" })).toBe("References");
		expect(wiredRoleLabel("video", "clip", { videoMode: "edit" })).toBe("Source clip");
		expect(wiredRoleLabel("video", "sound", { feederKind: "voice" })).toBe("Voice");
		expect(wiredRoleLabel("video", "sound", { feederKind: "audio" })).toBe("Sound");
		expect(wiredRoleLabel("lipsync", "face")).toBe("Video or picture");
		expect(wiredRoleLabel("dub", "video")).toBe("Source video");
		expect(wiredRoleLabel("picture", "prompt")).toBe("Prompt");
		expect(wiredRoleLabel("voice", "text")).toBe("Text");
		expect(wiredRoleLabel("text", "idea")).toBe("Idea");
	});
});

describe("0686c52 NodeCard header chrome preservation across all 7 node kinds", () => {
	test("every node kind preserves h-[42px], data-node-header-chrome, and rounded-t-[calc(var(--radius-2xl)-1px)]", () => {
		EditorCore.reset();
		const s = useNodesStore.getState();
		s.openFor("p-chrome", undefined);
		for (const kind of NODE_KINDS) {
			const id = s.addNode(kind, { x: 0, y: 0 });
			const html = renderCardHtml(id);
			expect(html).toContain("h-[42px]");
			expect(html).toContain("data-node-header-chrome");
			expect(html).toContain("rounded-t-[calc(var(--radius-2xl)-1px)]");
		}
	});
});

describe("Headless Chromium real React 19 + Tailwind CSS verification (ZERO Electron)", () => {
	const hasChrome = !!findChromeExecutable();

	test.if(hasChrome)(
		"real mounted NodeCard supports unified + source popover, keyboard tab switch, trim×speed clip pick, Clear vs Disconnect + 1-step Undo, and 0686c52 corner geometry at 1× and 2× zoom",
		async () => {
			const iconExports = [
				"Add01Icon", "AlertCircleIcon", "ArrowDown01Icon", "ArrowRight01Icon", "ArrowUp01Icon",
				"AspectRatioIcon", "AudioWave01Icon", "Cancel01Icon", "CheckmarkCircle02Icon", "CircleIcon",
				"Clock01Icon", "Film01Icon", "Folder01Icon", "Image01Icon", "InformationCircleIcon",
				"Maximize01Icon", "MaximizeScreenIcon", "Mic01Icon", "Minimize01Icon", "MoreHorizontalIcon",
				"Refresh01Icon", "RefreshIcon", "Search01Icon", "SlidersHorizontalIcon", "SparklesIcon",
				"StopIcon", "TextIcon", "Tick02Icon", "TranslateIcon", "Upload04Icon", "Video01Icon", "ViewIcon", "ViewOffSlashIcon", "VoiceIcon",
			].map((name) => `export const ${name} = null;`).join("\n");

			const editorMock = `
const IMG1 = ${JSON.stringify(IMG_SVG)};
const VID1 = ${JSON.stringify(VID_THUMB)};
const ASSETS = [
	{ id: "m-photo-1", name: "studio-portrait.png", type: "image", url: IMG1, thumbnailUrl: IMG1 },
	{ id: "m-vid-1", name: "interview-2x.mp4", type: "video", thumbnailUrl: VID1, duration: 20 },
	{ id: "m-vid-2", name: "broll-city.mp4", type: "video", thumbnailUrl: VID1, duration: 9 },
];
const SCENE = {
	tracks: {
		main: {
			id: "track-main",
			type: "video",
			name: "Main",
			elements: [
				{
					id: "el-retimed",
					name: "Interview 2x Cut",
					type: "video",
					mediaId: "m-vid-1",
					startTime: 0,
					duration: 3_000_000_000,
					trimStart: 1_000_000_000,
					trimEnd: 13_000_000_000,
					retime: { rate: 2 },
				},
			],
		},
		overlay: [
			{
				id: "track-ov-unnamed",
				type: "video",
				name: "",
				elements: [
					{
						id: "el-second",
						name: "Overlay B-Roll",
						type: "video",
						mediaId: "m-vid-2",
						startTime: 0,
						duration: 4_000_000_000,
						trimStart: 0,
						trimEnd: 5_000_000_000,
					},
				],
			},
		],
		audio: [],
	},
};
const CORE = {
	media: { getAssets: () => ASSETS },
	scenes: { getActiveSceneOrNull: () => SCENE },
	selection: { getSelectedElements: () => [{ elementId: "el-retimed", trackId: "track-main" }] },
	project: { getActiveOrNull: () => ({ metadata: { id: "proj-browser" }, settings: { canvasSize: { width: 1080, height: 1920 } } }) },
	timeline: { dragSource: { begin() {}, end() {} } },
};
export const EditorCore = { getInstance: () => CORE };
export function useEditor(sel) { return sel ? sel(CORE) : CORE; }
`;

			const entrySource = `
import React from "react";
import { createRoot } from "react-dom/client";
import { ReactFlowProvider } from "@xyflow/react";
import { useNodesStore, shownBoard } from "@/nodes/store";
import { NodeCard } from "@/nodes/components/node-card";

const s = useNodesStore.getState();
window.__errors = [];
window.__lang = "en";
window.addEventListener("error", (e) => window.__errors.push(String(e.message || e.error)));
const origConsoleError = console.error;
console.error = (...args) => {
	window.__errors.push(args.map(String).join(" "));
	origConsoleError(...args);
};
// Mirror canvas-window.tsx:205 capture-phase Backspace/Delete board shortcut handler to test Defect #1 live!
window.addEventListener("keydown", (e) => {
	const active = document.activeElement;
	const isTyping = active instanceof HTMLElement && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable);
	if (e.defaultPrevented || isTyping || document.querySelector('[role="menu"][data-state="open"], [role="listbox"][data-state="open"], [role="alertdialog"][data-state="open"], [data-canvas-popup]')) return;
	if (e.key === "Backspace" || e.key === "Delete") {
		const st = useNodesStore.getState();
		if (st.selection.nodes.length || st.selection.edges.length) {
			st.removeSelection(st.selection.nodes, st.selection.edges);
			e.preventDefault();
		}
	}
}, true);
s.openFor("proj-browser", undefined);
const vidSrcId = s.addNode("video", { x: 0, y: 0 }, { title: "Source Video", mode: "file" });
const dubId = s.addAfter(vidSrcId, "dub", "video").id;
const txtId = s.addNode("text", { x: 0, y: 300 }, { title: "Director Note", params: { text: "Cinematic dolly zoom" } });
const picSrcId = s.addNode("picture", { x: 0, y: 500 }, { title: "Hero Still", mode: "media", source: { from: "media", id: "m-photo-1" } });
const vidAiId = s.addNode("video", { x: 400, y: 300 }, { title: "AI Shot", mode: "generate" });
s.connect({ node: picSrcId, port: "out" }, { node: vidAiId, port: "start" });
s.connect({ node: txtId, port: "out" }, { node: vidAiId, port: "prompt" });
s.select({ nodes: [vidSrcId], edges: [] });

window.__ids = { vidSrcId, dubId, txtId, picSrcId, vidAiId };
window.__store = useNodesStore;
window.__shownBoard = () => shownBoard(useNodesStore.getState());

function CardWrap({ id }) {
	return (
		<NodeCard
			id={id}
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
	);
}

function App() {
	const [zoom, setZoom] = React.useState(1);
	const [, setLangTick] = React.useState(0);
	window.__setZoom = setZoom;
	window.__setLang = (next) => { window.__lang = next; setLangTick((v) => v + 1); };
	return (
		<ReactFlowProvider>
			<div id="stage" style={{ transform: \`scale(\${zoom})\`, transformOrigin: "0 0", display: "flex", gap: 24, padding: 24, alignItems: "flex-start" }}>
				<CardWrap id={vidSrcId} />
				<CardWrap id={vidAiId} />
			</div>
		</ReactFlowProvider>
	);
}

createRoot(document.getElementById("root")).render(<App />);
window.__ready = true;
`;

			await withBrowserFixture(
				{
					entrySource,
					width: 1280,
					height: 900,
					stubs: {
						"@hugeicons/core-free-icons": iconExports,
						"@/core": editorMock,
						"@/editor/use-editor": editorMock,
						"opencut-wasm": "export const TICKS_PER_SECOND = () => 1e9; export const mediaTimeToSeconds = ({ time }) => Number(time) / 1e9; export const mediaTimeFromSeconds = ({ seconds }) => Math.round(seconds * 1e9); export const lastFrameTime = ({ duration }) => duration; export const parseTimecode = () => 0; export const roundToFrame = ({ time }) => time; export const snappedSeekTime = ({ time }) => time;",
						"@/cloud/client": "export const usePoint = (sel) => sel({ status: { backend: 'modal' } });",
						"@/cloud/components/source-pick": "export const Choice = () => null;",
						"@/fal/client": "export const useChoice = () => ({ id: 'modal/qwen3-tts', api: 'modal', title: 'Qwen3 TTS' }); export const unitPrice = () => 0;",
						"@/fal/models": "export const usd = (n) => '$' + n.toFixed(2); export const priceLine = () => '$0.01'; export const FAL_DEFAULTS = { tts: 'modal/qwen3-tts', lipsync: 'modal/latentsync-1.6' }; export const modelsFor = () => [];",
						"@/fal/video": "export const videoModelsFor = () => [];",
						"@/generate/components/my-voices": "export const AddVoiceDialog = () => null; export const removeSavedVoice = async () => false; export const useAllSavedVoices = () => [];",
						"@/generate/components/voice-language": "export const VoiceLanguage = () => null;",
						"@/generate/components/voice-picker": "export const VoicePicker = () => null; export const myCards = () => []; export const platformCards = () => []; export const useVoiceLang = () => ({ sample: '', ui: 'en' });",
						"@/generate/components/gen-card": "import React from 'react'; export const GenCard = ({ name }) => React.createElement('div', { 'data-mock-gencard': '' }, name);",
						"@/generate/service-voices": "export const useCanAddVoice = () => false;",
						"@/generate/voice-design": "export const useDesignedVoiceCards = () => [];",
						"@/studio/client/studio-store": "export const useStudioStore = (sel) => sel({ server: null });",
						"@/studio/client/editor-bridge": "export const importToMedia = async () => { throw new Error('no file import'); }; export const clipPiece = () => null;",
						"@/components/editor/panels/assets/assets-panel-store": "export const useAssetsPanelStore = { getState: () => ({ requestRevealMedia() {} }) };",
						"@/components/editor/panels/assets/source/tile-media": "export const useAssetUrl = (a) => a?.url ?? null;",
						"@/media/media-utils": "export const getMediaTypeFromFile = () => null; export const mediaSupportsAudio = () => true;",
						"@/media/convert": "export const mediaTypeFromExtension = () => null;",
						"@/owngpu/components/start-ring": "export const OwnStartOr = ({ children }) => children; export const StartRingCard = () => null;",
						"../run/cloud": "export const modelsFor = async () => []; export const modelInMode = () => undefined;",
						"../run": "export const addToTimeline = () => false; export const replaceSourceClip = () => false; export const sourceClipOf = () => null;",
						"./engine-slot": "export const nodeEngine = () => ({ plan: () => ({ steps: [], blocked: [] }), priceOf: async () => ({ usd: 0, steps: 0, estimated: false, perNode: {} }), cancel() {} });",
						"./my-chains": "export const chainOf = () => []; export const saveChain = () => null;",
						"./canvas-pricing": "export const useCanvasPricing = () => null;",
						"@/media/visibility": "export const isMediaPoolAsset = () => true;",
						"@/modal/models": "export const modalParam = () => ({ max_length: 2000 });",
						"@/wavespeed/schema": "export const wsLabel = (f) => f.name; export const wsDefaults = () => ({});",
						"@/wavespeed/voice-platforms": "export const platformOf = () => null; export const sharesVoices = () => false;",
						"@/wavespeed/voice-rules": "export const voiceForModel = () => '';",
						"@/studio/shared/models": "export const getModel = (id) => ({ id });",
						"@/assist/languages": "export const DUB_LANGUAGES = [{ code: 'en', name: 'English', local: true }];",
						"@/i18n": `const RU = { "{s} s": "{s}\u00a0с", Main: "Основная", Video: "Видео", Audio: "Аудио", Text: "Текст", Effect: "Эффект", Overlay: "Наложение", Timeline: "Таймлайн", "Media pool": "Медиапул", Media: "Медиа", File: "Файл", Source: "Источник", AI: "ИИ", Clip: "Клип" };
export const t = (s, vars) => {
	const base = window.__lang === "ru" ? (RU[s] ?? s) : s;
	return vars ? base.replace(/\\{(\\w+)\\}/g, (_, k) => String(vars[k])) : base;
};
export const useT = () => t;
export const useLang = (sel) => sel({ lang: window.__lang ?? "en" });`,
					},
				},
				async (session) => {
					const ready = await session.evaluate<boolean>("window.__ready === true");
					expect(ready).toBe(true);

					// 1. Verify 0686c52 header chrome geometry at 1× zoom
					const chrome1x = await session.evaluate<{
						headerH: number;
						chromeRadius: number;
						cardRadius: number;
						overflowsCard: boolean;
						modeButtons: string[];
					}>(`(() => {
						const card = document.querySelector('[data-node-card="' + window.__ids.vidSrcId + '"]');
						const header = card.querySelector('.gz-node-grip');
						const chrome = card.querySelector('[data-node-header-chrome]');
						const cardRect = card.getBoundingClientRect();
						const chromeRect = chrome.getBoundingClientRect();
						const csCard = getComputedStyle(card);
						const csChrome = getComputedStyle(chrome);
						return {
							headerH: Math.round(header.getBoundingClientRect().height),
							chromeRadius: parseFloat(csChrome.borderTopLeftRadius),
							cardRadius: parseFloat(csCard.borderTopLeftRadius),
							overflowsCard: chromeRect.top < cardRect.top || chromeRect.left < cardRect.left || chromeRect.right > cardRect.right + 0.5,
							modeButtons: [...card.querySelectorAll('[data-node-mode-pick]')].map((b) => b.getAttribute('data-node-mode-pick')),
						};
					})()`);
					expect(chrome1x.headerH).toBe(42);
					expect(chrome1x.chromeRadius).toBeGreaterThanOrEqual(15);
					expect(chrome1x.overflowsCard).toBe(false);
					expect(chrome1x.modeButtons).toEqual(["source", "generate"]);

					// 2. Verify 0686c52 header chrome at 2× CSS zoom (clean corner clipping, zero leak)
					await session.evaluate("window.__setZoom(2)");
					await session.wait(80);
					const chrome2x = await session.evaluate<{ overflowsCard: boolean; headerH2x: number }>(`(() => {
						const card = document.querySelector('[data-node-card="' + window.__ids.vidSrcId + '"]');
						const header = card.querySelector('.gz-node-grip');
						const chrome = card.querySelector('[data-node-header-chrome]');
						const cardRect = card.getBoundingClientRect();
						const chromeRect = chrome.getBoundingClientRect();
						return {
							headerH2x: Math.round(header.getBoundingClientRect().height),
							overflowsCard: chromeRect.top < cardRect.top - 0.5 || chromeRect.left < cardRect.left - 0.5 || chromeRect.right > cardRect.right + 0.5,
						};
					})()`);
					expect(chrome2x.headerH2x).toBe(84);
					expect(chrome2x.overflowsCard).toBe(false);
					await session.evaluate("window.__setZoom(1)");
					await session.wait(80);

					// 3. Click empty unified `+` source trigger -> Popover opens with data-canvas-popup (Defect #1!)
					await session.evaluate(`document.querySelector('[data-node-card="' + window.__ids.vidSrcId + '"] [data-node-source-trigger]').click()`);
					await session.wait(120);
					const popoverOpen = await session.evaluate<{
						hasPopover: boolean;
						hasCanvasPopup: boolean;
						activeTab: string | null;
						timelineTabIndex: number;
						mediaTabIndex: number;
						hasClip: boolean;
						hasComputerBtn: boolean;
					}>(`(() => {
						const pop = document.querySelector('[data-node-source-popover]');
						const tlTab = pop?.querySelector('[data-node-picker-tab="timeline"]');
						const mdTab = pop?.querySelector('[data-node-picker-tab="media"]');
						const active = pop?.querySelector('[role="tab"][aria-selected="true"]');
						return {
							hasPopover: !!pop,
							hasCanvasPopup: !!pop?.hasAttribute('data-canvas-popup'),
							activeTab: active?.getAttribute('data-node-picker-tab') ?? null,
							timelineTabIndex: tlTab?.tabIndex ?? -99,
							mediaTabIndex: mdTab?.tabIndex ?? -99,
							hasClip: !!pop?.querySelector('[data-node-picker-clip="el-retimed"]'),
							hasComputerBtn: !!pop?.querySelector('[data-node-picker-computer]'),
						};
					})()`);
					expect(popoverOpen).toEqual({
						hasPopover: true,
						hasCanvasPopup: true,
						activeTab: "timeline",
						timelineTabIndex: 0,
						mediaTabIndex: -1,
						hasClip: true,
						hasComputerBtn: true,
					});

					// Defect #1 live check: pressing Backspace and Delete while selected node has NodeSourcePopover open NEVER deletes the node!
					await session.pressKey("Backspace", "Backspace", 8, 60);
					await session.pressKey("Delete", "Delete", 46, 60);
					const survivedDelete = await session.evaluate<boolean>(
						`window.__shownBoard().nodes.some((n) => n.id === window.__ids.vidSrcId) && !!document.querySelector('[data-node-source-popover]')`,
					);
					expect(survivedDelete).toBe(true);

					// Defect #2 live check: ArrowRight on Timeline tab switches to Media pool AND moves real DOM focus + roving tabIndex!
					await session.evaluate(`document.querySelector('[data-node-picker-tab="timeline"]').focus()`);
					await session.pressKey("ArrowRight", "ArrowRight", 39, 80);
					const mediaTabState = await session.evaluate<{
						activeTab: string | null;
						focusedIsMediaTab: boolean;
						timelineTabIndex: number;
						mediaTabIndex: number;
						hasMediaRow: boolean;
						hasSearch: boolean;
					}>(`(() => {
						const pop = document.querySelector('[data-node-source-popover]');
						const tlTab = pop?.querySelector('[data-node-picker-tab="timeline"]');
						const mdTab = pop?.querySelector('[data-node-picker-tab="media"]');
						const active = pop?.querySelector('[role="tab"][aria-selected="true"]');
						return {
							activeTab: active?.getAttribute('data-node-picker-tab') ?? null,
							focusedIsMediaTab: document.activeElement === mdTab,
							timelineTabIndex: tlTab?.tabIndex ?? -99,
							mediaTabIndex: mdTab?.tabIndex ?? -99,
							hasMediaRow: !!pop?.querySelector('[data-node-picker-media="m-vid-1"]'),
							hasSearch: !!pop?.querySelector('[data-node-picker-search]'),
						};
					})()`);
					expect(mediaTabState).toEqual({
						activeTab: "media",
						focusedIsMediaTab: true,
						timelineTabIndex: -1,
						mediaTabIndex: 0,
						hasMediaRow: true,
						hasSearch: true,
					});

					// Defect #2 live check: ArrowDown + Enter while focused on Media pool tab picks 2nd media item (m-vid-2)!
					await session.pressKey("ArrowDown", "ArrowDown", 40, 60);
					const secondMediaActive = await session.evaluate<boolean>(
						`document.querySelector('[data-node-picker-media="m-vid-2"]')?.getAttribute('data-node-picker-active') === "true"`,
					);
					expect(secondMediaActive).toBe(true);
					await session.pressKey("Enter", "Enter", 13, 120);
					const pickedMediaByKeys = await session.evaluate<{ mode: string; mediaId: string | null }>(`(() => {
						const n = window.__shownBoard().nodes.find((x) => x.id === window.__ids.vidSrcId);
						return { mode: n.mode, mediaId: n.source?.from === 'media' ? n.source.id : null };
					})()`);
					expect(pickedMediaByKeys).toEqual({ mode: "media", mediaId: "m-vid-2" });

					// Defect #2 live check: Open Replace -> ArrowLeft to Timeline -> ArrowDown + Enter picks 2nd timeline clip (el-second)!
					await session.evaluate(`document.querySelector('[data-node-card="' + window.__ids.vidSrcId + '"] [data-node-source-replace]').click()`);
					await session.wait(120);
					await session.evaluate(`document.querySelector('[data-node-picker-tab="media"]').focus()`);
					await session.pressKey("ArrowLeft", "ArrowLeft", 37, 80);
					await session.pressKey("ArrowDown", "ArrowDown", 40, 60);
					await session.pressKey("Enter", "Enter", 13, 120);
					const pickedSecondClip = await session.evaluate<{ mode: string; clipId: string | null }>(`(() => {
						const n = window.__shownBoard().nodes.find((x) => x.id === window.__ids.vidSrcId);
						return { mode: n.mode, clipId: n.source?.from === 'clip' ? n.source.elementId : null };
					})()`);
					expect(pickedSecondClip).toEqual({ mode: "timeline", clipId: "el-second" });

					// Defect #2 live check: Pressing Enter on explicit Close button closes popover WITHOUT changing the picked clip!
					await session.evaluate(`document.querySelector('[data-node-card="' + window.__ids.vidSrcId + '"] [data-node-source-replace]').click()`);
					await session.wait(120);
					await session.evaluate(`document.querySelector('[data-node-picker-close]').focus()`);
					await session.pressKey("Enter", "Enter", 13, 300);
					const afterCloseEnter = await session.evaluate<{ popOpen: boolean; clipId: string | null }>(`(() => {
						const n = window.__shownBoard().nodes.find((x) => x.id === window.__ids.vidSrcId);
						return {
							popOpen: !!document.querySelector('[data-node-source-popover]'),
							clipId: n.source?.from === 'clip' ? n.source.elementId : null,
						};
					})()`);
					expect(afterCloseEnter).toEqual({ popOpen: false, clipId: "el-second" });

					// Defect #3 live RU check: switch to Russian, open popover, verify localized duration ("6\u00a0с") & translated unnamed track ("Видео", zero raw "video" / "6s")!
					await session.evaluate(`window.__setLang("ru")`);
					await session.wait(60);
					await session.evaluate(`document.querySelector('[data-node-card="' + window.__ids.vidSrcId + '"] [data-node-source-replace]').click()`);
					await session.wait(120);
					const ruPopoverText = await session.evaluate<{ clip1Text: string; clip2Text: string }>(`(() => ({
						clip1Text: document.querySelector('[data-node-picker-clip="el-retimed"]')?.textContent ?? "",
						clip2Text: document.querySelector('[data-node-picker-clip="el-second"]')?.textContent ?? "",
					}))()`);
					expect(ruPopoverText.clip1Text).toContain("0:01–0:07 · 6\u00a0с");
					expect(ruPopoverText.clip1Text).not.toContain("6s");
					expect(ruPopoverText.clip2Text).toContain("Видео");
					expect(ruPopoverText.clip2Text).not.toMatch(/\bvideo\b/);
					await session.evaluate(`window.__setLang("en")`);
					await session.wait(60);

					// Pick the 2× retimed timeline clip -> compact 44px chip renders with trim×speed range & always-visible Replace/Clear!
					await session.evaluate(`document.querySelector('[data-node-picker-clip="el-retimed"]').click()`);
					await session.wait(120);
					const clipChip = await session.evaluate<{
						chipFrom: string | null;
						rangeText: string | null;
						thumbW: number;
						thumbH: number;
						replaceVisible: boolean;
						clearVisible: boolean;
						videoTagCount: number;
						mode: string;
					}>(`(() => {
						const card = document.querySelector('[data-node-card="' + window.__ids.vidSrcId + '"]');
						const chip = card.querySelector('[data-node-source-chip]');
						const thumb = chip.querySelector('[data-node-cached-thumb="md"]');
						const rep = chip.querySelector('[data-node-source-replace]');
						const clr = chip.querySelector('[data-node-source-clear]');
						const repRect = rep.getBoundingClientRect();
						const clrRect = clr.getBoundingClientRect();
						const thumbRect = thumb.getBoundingClientRect();
						return {
							chipFrom: chip.getAttribute('data-node-source-chip'),
							rangeText: chip.querySelector('[data-node-source-range]')?.textContent ?? null,
							thumbW: Math.round(thumbRect.width),
							thumbH: Math.round(thumbRect.height),
							replaceVisible: repRect.width >= 24 && repRect.height >= 24 && getComputedStyle(rep).opacity === "1",
							clearVisible: clrRect.width >= 24 && clrRect.height >= 24 && getComputedStyle(clr).opacity === "1",
							videoTagCount: chip.querySelectorAll('video').length,
							mode: window.__shownBoard().nodes.find((n) => n.id === window.__ids.vidSrcId).mode,
						};
					})()`);
					expect(clipChip.chipFrom).toBe("clip");
					expect(clipChip.rangeText).toBe("0:01–0:07 · 6 s");
					expect(clipChip.thumbW).toBeGreaterThanOrEqual(40);
					expect(clipChip.thumbH).toBeGreaterThanOrEqual(40);
					expect(clipChip.replaceVisible).toBe(true);
					expect(clipChip.clearVisible).toBe(true);
					expect(clipChip.videoTagCount).toBe(0);
					expect(clipChip.mode).toBe("timeline");

					// 4. Click Clear -> clears ONLY source, keeps dub wire intact -> 1-step Undo restores chip!
					await session.evaluate(`document.querySelector('[data-node-card="' + window.__ids.vidSrcId + '"] [data-node-source-clear]').click()`);
					await session.wait(100);
					const afterClear = await session.evaluate<{ hasChip: boolean; dubWireCount: number; mode: string }>(`(() => {
						const card = document.querySelector('[data-node-card="' + window.__ids.vidSrcId + '"]');
						const b = window.__shownBoard();
						return {
							hasChip: !!card.querySelector('[data-node-source-chip]'),
							dubWireCount: b.edges.filter((e) => e.from.node === window.__ids.vidSrcId && e.to.node === window.__ids.dubId).length,
							mode: b.nodes.find((n) => n.id === window.__ids.vidSrcId).mode,
						};
					})()`);
					expect(afterClear).toEqual({ hasChip: false, dubWireCount: 1, mode: "timeline" });

					await session.evaluate("window.__store.getState().undo()");
					await session.wait(100);
					const afterUndoClear = await session.evaluate<boolean>(
						`!!document.querySelector('[data-node-card="' + window.__ids.vidSrcId + '"] [data-node-source-chip="clip"]')`,
					);
					expect(afterUndoClear).toBe(true);

					// 4b. Replace flow via popover + Media pool search + Escape focus return
					await session.evaluate(`document.querySelector('[data-node-card="' + window.__ids.vidSrcId + '"] [data-node-source-replace]').click()`);
					await session.wait(120);
					await session.pressKey("Escape", "Escape", 27, 300);
					const afterEscape = await session.evaluate<{ popoverOpen: boolean; stillClip: boolean; focusedReplace: boolean }>(`(() => {
						const card = document.querySelector('[data-node-card="' + window.__ids.vidSrcId + '"]');
						return {
							popoverOpen: !!document.querySelector('[data-node-source-popover]'),
							stillClip: !!card.querySelector('[data-node-source-chip="clip"]'),
							focusedReplace: document.activeElement === card.querySelector('[data-node-source-replace]'),
						};
					})()`);
					expect(afterEscape).toEqual({ popoverOpen: false, stillClip: true, focusedReplace: true });

					// Open Replace again -> switch to Media pool -> pick Media asset -> mode persists as "media" & dub wire intact
					await session.evaluate(`document.querySelector('[data-node-card="' + window.__ids.vidSrcId + '"] [data-node-source-replace]').click()`);
					await session.wait(100);
					await session.evaluate(`document.querySelector('[data-node-picker-tab="media"]').click()`);
					await session.wait(80);
					await session.evaluate(`document.querySelector('[data-node-picker-media="m-vid-1"]').click()`);
					await session.wait(100);
					const afterMediaReplace = await session.evaluate<{ chipFrom: string | null; mode: string; dubWireCount: number }>(`(() => {
						const card = document.querySelector('[data-node-card="' + window.__ids.vidSrcId + '"]');
						const b = window.__shownBoard();
						return {
							chipFrom: card.querySelector('[data-node-source-chip]')?.getAttribute('data-node-source-chip') ?? null,
							mode: b.nodes.find((n) => n.id === window.__ids.vidSrcId).mode,
							dubWireCount: b.edges.filter((e) => e.from.node === window.__ids.vidSrcId && e.to.node === window.__ids.dubId).length,
						};
					})()`);
					expect(afterMediaReplace).toEqual({ chipFrom: "media", mode: "media", dubWireCount: 1 });

					// Defect #4 live check: 1 single Undo after timeline -> media replace atomically restores timeline chip & mode!
					await session.evaluate("window.__store.getState().undo()");
					await session.wait(100);
					const afterAtomicUndo = await session.evaluate<{ chipFrom: string | null; mode: string; clipId: string | null }>(`(() => {
						const card = document.querySelector('[data-node-card="' + window.__ids.vidSrcId + '"]');
						const n = window.__shownBoard().nodes.find((x) => x.id === window.__ids.vidSrcId);
						return {
							chipFrom: card.querySelector('[data-node-source-chip]')?.getAttribute('data-node-source-chip') ?? null,
							mode: n.mode,
							clipId: n.source?.from === 'clip' ? n.source.elementId : null,
						};
					})()`);
					expect(afterAtomicUndo).toEqual({ chipFrom: "clip", mode: "timeline", clipId: "el-retimed" });

					// Defect #5 live check: toggling Source(populated) -> AI -> Source NEVER renders stale NodeResult under empty dropzone!
					await session.evaluate(`document.querySelector('[data-node-card="' + window.__ids.vidSrcId + '"] [data-node-mode-pick="generate"]').click()`);
					await session.wait(80);
					await session.evaluate(`document.querySelector('[data-node-card="' + window.__ids.vidSrcId + '"] [data-node-mode-pick="source"]').click()`);
					await session.wait(80);
					const afterModeBounce = await session.evaluate<{ hasTrigger: boolean; hasOrphanResult: boolean; hasNextSteps: boolean; hasOutput: boolean }>(`(() => {
						const card = document.querySelector('[data-node-card="' + window.__ids.vidSrcId + '"]');
						const n = window.__shownBoard().nodes.find((x) => x.id === window.__ids.vidSrcId);
						return {
							hasTrigger: !!card.querySelector('[data-node-source-trigger]'),
							hasOrphanResult: !!card.querySelector('[data-node-result]'),
							hasNextSteps: !!card.querySelector('[data-node-next-steps]'),
							hasOutput: !!n.output,
						};
					})()`);
					expect(afterModeBounce).toEqual({
						hasTrigger: true,
						hasOrphanResult: false,
						hasNextSteps: false,
						hasOutput: false,
					});

					// 5. Wired AI Video card: verify wired prompt badge + First frame strip, click explicit Disconnect on prompt wire ONLY!
					const wiredBefore = await session.evaluate<{
						hasPromptTextarea: boolean;
						hasWiredPrompt: boolean;
						hasFirstFrameStrip: boolean;
					}>(`(() => {
						const card = document.querySelector('[data-node-card="' + window.__ids.vidAiId + '"]');
						return {
							hasPromptTextarea: !!card.querySelector('[data-node-field="prompt"]'),
							hasWiredPrompt: !!card.querySelector('[data-node-wired-prompt]'),
							hasFirstFrameStrip: !!card.querySelector('[data-node-wired-strip="video"] [data-node-wired-port="start"]'),
						};
					})()`);
					expect(wiredBefore).toEqual({
						hasPromptTextarea: false,
						hasWiredPrompt: true,
						hasFirstFrameStrip: true,
					});

					await session.evaluate(`document.querySelector('[data-node-card="' + window.__ids.vidAiId + '"] [data-node-wired-prompt] [data-node-wire-disconnect]').click()`);
					await session.wait(100);
					const wiredAfterDisc = await session.evaluate<{
						hasPromptTextarea: boolean;
						hasWiredPrompt: boolean;
						hasFirstFrameStrip: boolean;
						picStillHasSource: boolean;
					}>(`(() => {
						const card = document.querySelector('[data-node-card="' + window.__ids.vidAiId + '"]');
						const b = window.__shownBoard();
						return {
							hasPromptTextarea: !!card.querySelector('[data-node-field="prompt"]'),
							hasWiredPrompt: !!card.querySelector('[data-node-wired-prompt]'),
							hasFirstFrameStrip: !!card.querySelector('[data-node-wired-strip="video"] [data-node-wired-port="start"]'),
							picStillHasSource: !!b.nodes.find((n) => n.id === window.__ids.picSrcId)?.source,
						};
					})()`);
					expect(wiredAfterDisc).toEqual({
						hasPromptTextarea: true,
						hasWiredPrompt: false,
						hasFirstFrameStrip: true,
						picStillHasSource: true,
					});

					// 1-step Undo restores the prompt wire cleanly!
					await session.evaluate("window.__store.getState().undo()");
					await session.wait(100);
					const wiredAfterUndo = await session.evaluate<boolean>(
						`!!document.querySelector('[data-node-card="' + window.__ids.vidAiId + '"] [data-node-wired-prompt]')`,
					);
					expect(wiredAfterUndo).toBe(true);

					// 6. Zero console/page errors across all interactions
					const errors = await session.evaluate<string[]>("window.__errors");
					expect(errors).toEqual([]);
				},
			);
		},
		30_000,
	);
});
