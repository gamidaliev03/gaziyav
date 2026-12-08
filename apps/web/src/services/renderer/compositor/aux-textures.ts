import { getLutStrip } from "@/effects/luts/looks";
import type { EffectPass } from "@/effects/types";
import type { FrameItemDescriptor, LayerDescriptor, QuadTransformDescriptor, RenderedTextureDescriptor, TextureUploadDescriptor } from "./types";

/**
 * Where a pass runs: the layer's quad on the canvas (null = the whole canvas: a scene effect, an adjustment layer),
 * the canvas size, and a key of the layer that is the same every frame (a texture drawn for one layer is not another's).
 */
export interface AuxTextureContext {
	quad: QuadTransformDescriptor | null;
	canvas: { width: number; height: number };
	owner: string;
	maskSource?: LayerDescriptor["maskSource"];
}

/**
 * A source of aux textures by id besides the LUT strips (a grade node's curves strip: colour/grade/textures.ts; its
 * window texture: colour/grade/secondaries/windows.ts). A provider may answer with another id than it was asked for
 * (a texture per layer): the pass is then handed that id.
 */
export type AuxTextureProvider = (id: string, ctx: AuxTextureContext) => TextureUploadDescriptor | null;
const providers: AuxTextureProvider[] = [];

/** Adds a provider; ids it does not know it answers with null. */
export function registerAuxTextureProvider(provider: AuxTextureProvider): void {
	if (!providers.includes(provider)) providers.push(provider);
}

function fromProviders(id: string, ctx: AuxTextureContext): TextureUploadDescriptor | null {
	for (const provider of providers) {
		const found = provider(id, ctx);
		if (found) return found;
	}
	return null;
}

const lutDescriptors = new WeakMap<NonNullable<ReturnType<typeof getLutStrip>>, RenderedTextureDescriptor>();

function lutDescriptor(id: string): RenderedTextureDescriptor | null {
	const strip = getLutStrip(id);
	if (!strip) return null;
	const cached = lutDescriptors.get(strip);
	if (cached) return cached;
	const descriptor: RenderedTextureDescriptor = {
		kind: "rendered",
		id,
		contentHash: id,
		width: strip.width,
		height: strip.height,
		draw: (ctx) => ctx.putImageData(new ImageData(strip.pixels as Uint8ClampedArray<ArrayBuffer>, strip.width, strip.height), 0, 0),
	};
	lutDescriptors.set(strip, descriptor);
	return descriptor;
}

/**
 * Adds the auxiliary textures (LUT strips) referenced by effect passes to the
 * frame's texture list. They are "rendered" textures keyed by id, so the
 * upload happens once and is then a cache hit every frame.
 */
export function collectAuxTextures({
	items,
	textures,
	canvas = { width: 0, height: 0 },
}: {
	items: FrameItemDescriptor[];
	textures: Map<string, TextureUploadDescriptor>;
	canvas?: { width: number; height: number };
}): void {
	/** The groups with every texture id resolved; a new array (and new passes) only where an id was replaced. */
	const visit = (groups: EffectPass[][], ctx: AuxTextureContext): EffectPass[][] => {
		let changed = false;
		const out = groups.map((group) => {
			let groupChanged = false;
			const passes = group.map((pass) => {
				let ids: string[] | null = null;
				(pass.textures ?? []).forEach((id, index) => {
					if (textures.has(id)) return;
					const provided = lutDescriptor(id) ?? fromProviders(id, ctx);
					if (!provided) return;
					if (!textures.has(provided.id)) textures.set(provided.id, provided);
					if (provided.id !== id) {
						ids ??= [...(pass.textures ?? [])];
						ids[index] = provided.id;
					}
				});
				if (!ids) return pass;
				groupChanged = true;
				// a copy: the pass may be held elsewhere
				return { ...pass, textures: ids };
			});
			if (!groupChanged) return group;
			changed = true;
			return passes;
		});
		return changed ? out : groups;
	};
	const layerCtx = (layer: LayerDescriptor): AuxTextureContext => ({ quad: layer.transform, canvas, owner: layer.textureId, maskSource: layer.maskSource });
	const sceneCtx: AuxTextureContext = { quad: null, canvas, owner: "canvas" };
	const walk = (list: FrameItemDescriptor[]) => {
		for (const item of list) {
			if (item.type === "layer") {
				item.effectPassGroups = visit(item.effectPassGroups, layerCtx(item));
				if (item.afterMaskPassGroups) item.afterMaskPassGroups = visit(item.afterMaskPassGroups, layerCtx(item));
				continue;
			}
			item.effectPassGroups = visit(item.effectPassGroups, sceneCtx);
			if (item.type === "transition") {
				if (item.from) item.from.effectPassGroups = visit(item.from.effectPassGroups, layerCtx(item.from));
				if (item.to) item.to.effectPassGroups = visit(item.to.effectPassGroups, layerCtx(item.to));
			}
			if (item.type === "sceneTransition") {
				walk(item.from);
				walk(item.to);
			}
		}
	};
	walk(items);
}
