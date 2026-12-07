// A grade node's windows (power windows): up to four shapes — Circle (ellipse), Rectangle, Gradient (the split mask:
// a soft straight edge), Pen (freeform) — kept as JSON in the node's `windows` param. Each is a mask of
// src/masks (same params, same drawing, same on-player handles) plus `off`; each keeps its own feather and invert.
// Their union is the node's window key: drawn white on black into a canvas-sized texture with the layer's own quad
// (the effect passes run in canvas space after the clip is placed), so a window follows the clip's position, scale and
// animation. An adjustment layer's quad is the whole canvas.
import type { Mask, MaskBody, MaskType } from "@/masks/types";
import type { ParamValues } from "@/params";
import { type AuxTextureContext, registerAuxTextureProvider } from "@/services/renderer/compositor/aux-textures";
import type { QuadTransformDescriptor, TextureUploadDescriptor } from "@/services/renderer/compositor/types";
import { onMemoryPressure } from "@/platform/memory-pressure";
import { MAX_WINDOWS, qualifierOn, WINDOWS_KEY } from "./params";

import { COLOR_MASK_TRACK_KEY, colorMaskTrack, type ColorMaskTrack, trackedMaskPose } from "./tracked-mask";

export type GradeWindow = Mask & { off?: boolean };

// The mask definitions draw the shapes. Their registry is loaded on its own (it pulls the engine's wasm, which a unit
// test of this module has no use for); until it is there a window texture is drawn empty and marked so in its hash,
// so it is drawn again once it is.
type MaskLookup = { get: (type: MaskType) => { renderer: { body: MaskBody } } };
let masks: MaskLookup | null = null;
if (typeof window !== "undefined") {
	void import("@/masks/registry").then((m) => {
		masks = m.masksRegistry as unknown as MaskLookup;
	});
}
/** The shapes a window can be, in the order of the palette's buttons. */
export const WINDOW_KINDS: Array<{ type: MaskType; label: string }> = [
	{ type: "ellipse", label: "Circle" },
	{ type: "rectangle", label: "Rectangle" },
	{ type: "split", label: "Gradient" },
	{ type: "freeform", label: "Pen" },
];
const KINDS = new Set<MaskType>(WINDOW_KINDS.map((k) => k.type));

export const WINDOWS_TEXTURE_PREFIX = "grade:win:";

/** The node's windows (a broken or foreign entry is dropped). */
export function parseWindows(p: ParamValues): GradeWindow[] {
	const raw = p[WINDOWS_KEY];
	if (typeof raw !== "string" || !raw.trim()) return [];
	try {
		const list = JSON.parse(raw);
		if (!Array.isArray(list)) return [];
		return list
			.filter((w): w is GradeWindow => !!w && typeof w === "object" && typeof w.id === "string" && KINDS.has(w.type) && !!w.params && typeof w.params === "object")
			.slice(0, MAX_WINDOWS);
	} catch {
		return [];
	}
}

export const formatWindows = (list: readonly GradeWindow[]): string => (list.length === 0 ? "" : JSON.stringify(list.slice(0, MAX_WINDOWS)));

/** The windows that shape the key (switched on; a pen that is not closed yet is not a shape). */
export function activeWindows(p: ParamValues): GradeWindow[] {
	return parseWindows(p).filter((w) => !w.off && (w.type !== "freeform" || (w.params.closed && w.params.path.length >= 3)));
}

/** FNV-1a over every character (a moved pen point must change the id). */
function hashAll(text: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(36);
}

const windowsById = new Map<string, { list: GradeWindow[]; track: ColorMaskTrack | null }>();
const trackId = new WeakMap<ColorMaskTrack, string>();
onMemoryPressure(() => windowsById.clear());

/** The id of the node's window texture, or null without an active window. */
export function windowsTextureId(p: ParamValues): string | null {
	const list = activeWindows(p);
	const track = qualifierOn(p) ? colorMaskTrack(p) : null;
	if (list.length === 0 && !track) return null;
	if (track && !trackId.has(track)) trackId.set(track, hashAll(String(p[COLOR_MASK_TRACK_KEY])));
	const id = `${WINDOWS_TEXTURE_PREFIX}${hashAll(JSON.stringify(list.map(({ off: _off, ...mask }) => mask)))}${track ? `:${trackId.get(track)}` : ""}`;
	if (!windowsById.has(id)) {
		if (windowsById.size >= 256) windowsById.delete(windowsById.keys().next().value as string);
		windowsById.set(id, { list, track });
	}
	return id;
}

const quadKey = (q: QuadTransformDescriptor) => `${q.centerX}:${q.centerY}:${q.width}:${q.height}:${q.rotationDegrees}:${q.flipX ? 1 : 0}:${q.flipY ? 1 : 0}`;

/** The texture as the compositor stores it: one per layer (so two clips never share one), redrawn when the quad moves. */
export function windowsTexture(id: string, ctx: AuxTextureContext): TextureUploadDescriptor | null {
	if (!id.startsWith(WINDOWS_TEXTURE_PREFIX)) return null;
	const key = windowsById.get(id);
	if (!key) return null;
	const { list, track } = key;
	const pose = track ? trackedMaskPose(track, ctx.maskSource) : null;
	const { width, height } = ctx.canvas;
	const quad = ctx.quad ?? { centerX: width / 2, centerY: height / 2, width, height, rotationDegrees: 0, flipX: false, flipY: false };
	return {
		kind: "rendered",
		id: `${id}@${ctx.owner}`,
		contentHash: `${id}:${quadKey(quad)}:${width}x${height}:${masks ? "drawn" : "empty"}:${pose ? JSON.stringify(pose) : "static"}`,
		width,
		height,
		draw: (out) => {
			if (list.length) drawWindows(out, list, quad, width, height);
			if (pose) drawColorMaskTrack(out, quad, pose, width, height, list.length > 0);
			else if (!list.length) { out.fillStyle = "#fff"; out.fillRect(0, 0, width, height); }
		},
	};
}

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function surface(w: number, h: number): { canvas: OffscreenCanvas | HTMLCanvasElement; ctx: Ctx2D } | null {
	const width = Math.max(1, Math.round(w));
	const height = Math.max(1, Math.round(h));
	const canvas: OffscreenCanvas | HTMLCanvasElement =
		typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(width, height) : Object.assign(document.createElement("canvas"), { width, height });
	const ctx = canvas.getContext("2d") as Ctx2D | null;
	return ctx ? { canvas, ctx } : null;
}

/** The element-sized shape drawn white, placed on the canvas with the layer's quad (as the clip masks are). */
function placed(ctx: Ctx2D, source: CanvasImageSource, q: QuadTransformDescriptor) {
	ctx.save();
	if (q.rotationDegrees !== 0 || q.flipX || q.flipY) {
		ctx.translate(q.centerX, q.centerY);
		ctx.rotate((q.rotationDegrees * Math.PI) / 180);
		ctx.scale(q.flipX ? -1 : 1, q.flipY ? -1 : 1);
		ctx.translate(-q.centerX, -q.centerY);
	}
	ctx.drawImage(source, q.centerX - q.width / 2, q.centerY - q.height / 2, q.width, q.height);
	ctx.restore();
}

/** The union of the windows, white on black (each inverted on its own first). */
export function drawWindows(out: Ctx2D, list: readonly GradeWindow[], quad: QuadTransformDescriptor, width: number, height: number) {
	out.fillStyle = "#000";
	out.fillRect(0, 0, width, height);
	if (!masks) return;
	for (const win of list) {
		const shape = surface(quad.width, quad.height);
		const layer = surface(width, height);
		if (!shape || !layer) continue;
		const def = masks.get(win.type);
		const { body } = def.renderer;
		const w = Math.round(quad.width);
		const h = Math.round(quad.height);
		const params = win.params as never;
		shape.ctx.fillStyle = "white";
		if (body.kind === "fillPath") shape.ctx.fill(body.buildPath({ resolvedParams: params, width: quad.width, height: quad.height }));
		else if (body.kind === "drawOpaque") body.drawOpaque({ resolvedParams: params, ctx: shape.ctx, width: w, height: h });
		else body.drawWithFeather({ resolvedParams: params, ctx: shape.ctx, width: w, height: h, feather: win.params.feather });
		layer.ctx.fillStyle = "#000";
		layer.ctx.fillRect(0, 0, width, height);
		// a body that does not feather itself is softened here, as the compound masks are (radius = feather / 2)
		const blur = body.kind === "drawWithFeather" ? 0 : win.params.feather / 2;
		if (blur > 0) layer.ctx.filter = `blur(${blur}px)`;
		placed(layer.ctx, shape.canvas, quad);
		layer.ctx.filter = "none";
		if (win.params.inverted) {
			layer.ctx.globalCompositeOperation = "difference";
			layer.ctx.fillStyle = "#fff";
			layer.ctx.fillRect(0, 0, width, height);
			layer.ctx.globalCompositeOperation = "source-over";
		}
		out.save();
		out.globalCompositeOperation = "lighten";
		out.drawImage(layer.canvas, 0, 0);
		out.restore();
	}
}

const surfaces = new WeakMap<Ctx2D, NonNullable<ReturnType<typeof surface>>>();

function drawColorMaskTrack(out: Ctx2D, quad: QuadTransformDescriptor, pose: NonNullable<ReturnType<typeof trackedMaskPose>>, width: number, height: number, intersect: boolean) {
	let mask = intersect ? surfaces.get(out) : undefined;
	if (intersect && (!mask || mask.canvas.width !== width || mask.canvas.height !== height)) {
		mask = surface(width, height) ?? undefined;
		if (!mask) return;
		surfaces.set(out, mask);
	}
	const ctx = mask?.ctx ?? out;
	ctx.fillStyle = "#000";
	ctx.fillRect(0, 0, width, height);
	ctx.save();
	ctx.translate(quad.centerX, quad.centerY);
	ctx.rotate(quad.rotationDegrees * Math.PI / 180);
	ctx.scale(quad.width * (quad.flipX ? -1 : 1), quad.height * (quad.flipY ? -1 : 1));
	ctx.translate(-0.5, -0.5);
	ctx.transform(pose.u.x, pose.u.y, pose.v.x, pose.v.y, pose.at.x, pose.at.y);
	const feather = ctx.createRadialGradient(0, 0, 0.78, 0, 0, 1);
	feather.addColorStop(0, "#fff");
	feather.addColorStop(1, "#000");
	ctx.fillStyle = feather;
	ctx.fillRect(-1, -1, 2, 2);
	ctx.restore();
	if (mask) {
		out.save();
		out.globalCompositeOperation = "multiply";
		out.drawImage(mask.canvas, 0, 0);
		out.restore();
	}
}

registerAuxTextureProvider(windowsTexture);
