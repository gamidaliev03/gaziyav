import { TEXT_ANIM_IN, TEXT_ANIM_OUT, TEXT_ANIM_LOOP } from "@/animation/anim-kinds";
import { resetParams } from "@/components/editor/panels/properties/hooks/reset-params";
import type { EditorCore } from "@/core";
import { masksRegistry } from "@/masks";
import { detachFollower } from "@/motion/commands";
import { jobFor, useMotionStore } from "@/motion/store";
import { getElementParams } from "@/params/registry";
import type { TimelineElement } from "@/timeline";

export interface ClipSettingEffect {
	id: string;
	label: string;
	detail?: string;
	section: string;
	group?: string;
}

const styles = [
	["shadow", "Shadow"], ["stroke", "Stroke"], ["gradient", "Gradient"], ["background", "Background"],
] as const;
const animations = [
	["in", "In", TEXT_ANIM_IN], ["out", "Out", TEXT_ANIM_OUT], ["loop", "Loop", TEXT_ANIM_LOOP],
] as const;

export function clipSettingEffects(element: TimelineElement): ClipSettingEffect[] {
	const rows: ClipSettingEffect[] = [];
	for (const [prefix, label] of styles) {
		if ((element.type === "text" || prefix === "shadow") && element.params[prefix + ".enabled"] === true) {
			rows.push({ id: prefix, label, section: element.type === "text" ? "text.style" : "shadow@basic",
				group: prefix === "gradient" || prefix === "background" ? "text.style.more" : undefined });
		}
	}
	for (const [slot, label, choices] of animations) {
		const id = "anim." + slot;
		const value = element.params[id];
		if (typeof value === "string" && value !== "none" && value) {
			rows.push({ id, label, detail: choices.find((item) => item.value === value)?.label ?? value, section: element.type === "text" ? "text.animation" : "clip.animation" });
		}
	}
	if ("masks" in element) {
		for (const mask of element.masks ?? []) {
			const detail = masksRegistry.has(mask.type) ? masksRegistry.get(mask.type).name : mask.type;
			rows.push({ id: "mask." + mask.id, label: "Mask", detail, section: "masks", group: `mask.${mask.id}` });
		}
	}
	if (element.follow) rows.push({ id: "follow", label: "Follow", section: "motion.follow" });
	if (element.type === "video" && element.retime?.smooth) rows.push({ id: "optical-flow", label: "Optical flow", section: "speed" });
	return rows;
}

export function removeClipSettingEffect(editor: EditorCore, trackId: string, elementId: string, id: string) {
	const element = editor.timeline.getElementsWithTracks({ elements: [{ trackId, elementId }] })[0]?.element;
	if (!element) return;
	if (id.startsWith("mask.")) {
		editor.timeline.removeMask({ trackId, elementId, maskId: id.slice("mask.".length) });
	} else if (id === "follow") {
		detachFollower(editor, elementId);
	} else if (id === "optical-flow" && element.type === "video" && element.retime?.smooth) {
		editor.timeline.updateElementRetime({ trackId, elementId, retime: { ...element.retime, smooth: false } });
		const state = useMotionStore.getState();
		state.setSkipped(elementId, null);
		const job = jobFor(state.jobs, elementId, "smooth");
		if (job?.status === "running") (job.stop ?? job.cancel)?.();
		else if (job) state.removeJob(job.key);
	} else if (animations.some(([slot]) => id === "anim." + slot)) {
		const params = { ...element.params, [id]: "none" };
		if (id !== "anim.loop") params["anim.combo"] = "none";
		editor.timeline.updateElements({ updates: [{ trackId, elementId, patch: { params } }] });
	} else if (styles.some(([prefix]) => id === prefix)) {
		const entries = getElementParams({ element }).filter((param) => param.key.startsWith(id + ".")).map((param) => ({ param, value: param.default }));
		resetParams({ editor, element, trackId, entries });
	}
}
