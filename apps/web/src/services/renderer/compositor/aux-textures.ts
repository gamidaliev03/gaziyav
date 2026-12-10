import {
	copyAttachedCustomLutPayloads,
	getAttachedCustomLutPayload,
	getLutStrip,
	rehydrateLutStrip,
} from "@/effects/luts/looks";
import type { EffectPass, EffectPassTextureSlot } from "@/effects/types";
import {
	attachPassGroupOwner,
	getPassGroupOwner,
	type FrameItemDescriptor,
	type LayerDescriptor,
	type QuadTransformDescriptor,
	type RenderedTextureDescriptor,
	type TextureUploadDescriptor,
} from "./types";
import { visitFrameItems } from "./visit-items";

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

export interface MissingAuxTexture {
	shader: string;
	textureId: string;
	owner: string;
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

function lutDescriptor(id: string, pass?: EffectPass): RenderedTextureDescriptor | null {
	let strip = getLutStrip(id);
	if (!strip && pass && id.startsWith("lut:custom:")) {
		const encoded = getAttachedCustomLutPayload(pass, id);
		if (encoded) {
			strip = rehydrateLutStrip(id, encoded);
		}
	}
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
 * Adds the auxiliary textures (LUT strips, curves, masks) referenced by effect passes to the
 * frame's texture list across ordinary layers, transition inputs (`from` and `to`), post-mask
 * passes, and nested scene transitions (FX-09). Returns any explicitly requested texture IDs
 * that could not be resolved (FX-10).
 */
export function collectAuxTextures({
	items,
	textures,
	canvas = { width: 0, height: 0 },
}: {
	items: FrameItemDescriptor[];
	textures: Map<string, TextureUploadDescriptor>;
	canvas?: { width: number; height: number };
}): MissingAuxTexture[] {
	const missing: MissingAuxTexture[] = [];
	const seenMissing = new Set<string>();

	/** The groups with every texture id resolved; a new array (and new passes) only where an id was replaced. */
	const visit = (groups: EffectPass[][], ctx: AuxTextureContext): EffectPass[][] => {
		let changed = false;
		const out = groups.map((group) => {
			let groupChanged = false;
			const passes = group.map((pass) => {
				let ids: EffectPassTextureSlot[] | null = null;
				(pass.textures ?? []).forEach((id, index) => {
					// Explicit `null` marks an intentionally unbound optional aux slot (RF-01);
					// any non-null string (including empty or unknown placeholder ids) is required.
					if (id === null || id === undefined) return;
					if (id.length > 0 && textures.has(id)) return;
					const provided = id.length > 0 ? (lutDescriptor(id, pass) ?? fromProviders(id, ctx)) : null;
					if (!provided) {
						const key = `${pass.shader}\0${id}\0${ctx.owner}`;
						if (!seenMissing.has(key)) {
							seenMissing.add(key);
							missing.push({ shader: pass.shader, textureId: id, owner: ctx.owner });
						}
						return;
					}
					if (!textures.has(provided.id)) textures.set(provided.id, provided);
					if (provided.id !== id) {
						ids ??= [...(pass.textures ?? [])];
						ids[index] = provided.id;
					}
				});
				if (!ids) return pass;
				groupChanged = true;
				// a copy: the pass may be held elsewhere
				const cloned = { ...pass, textures: ids };
				copyAttachedCustomLutPayloads(pass, cloned);
				return cloned;
			});
			if (!groupChanged) return group;
			changed = true;
			const owner = getPassGroupOwner(group);
			if (owner) attachPassGroupOwner(passes, owner);
			return passes;
		});
		return changed ? out : groups;
	};

	const layerCtx = (layer: LayerDescriptor): AuxTextureContext => ({
		quad: layer.transform,
		canvas,
		owner: layer.textureId,
		maskSource: layer.maskSource,
	});
	const sceneCtx: AuxTextureContext = { quad: null, canvas, owner: "canvas" };

	visitFrameItems(items, {
		visitLayerPassGroups(groups, layer) {
			return visit(groups, layerCtx(layer));
		},
		visitScenePassGroups(groups) {
			return visit(groups, sceneCtx);
		},
	});

	return missing;
}
