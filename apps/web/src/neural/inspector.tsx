// The picture tools of a clip in the inspector, and the tools on sound (an audio clip's own tab, a video's Audio tab):
// Enhance voice, Separate voice and music, Voice changer — after the clip's Volume / Pan / Clean-up rows.
import { AutoColorFromPicture } from "@/components/editor/panels/properties/sections/auto-color";
import { registerInspectorSection } from "@/components/editor/panels/properties/slots";
import { EditorCore } from "@/core";
import { DEMO } from "@/demo/flag";
import { COLOR_EFFECT_TYPE } from "@/effects/definitions/studio/color";
import type { TimelineElement } from "@/timeline";
import { aiStepsOf } from "./apply";
import { AutoColor, ColorMatch, EnhanceVoice, RemoveFlickers, RetouchFace, SeparateVoice, VoiceChanger } from "./components/ai-tools";
import { PictureQuality } from "./components/quality";
import { soundStepHome } from "./sound-steps";

// Each tool in its one home (docs/EDITOR-MAP.md; the tab and the group are layout-places.ts placeOf(id)): Effects →
// Quality (Picture quality — one tool for noise, detail and size since WISHES 98 — then Remove flickers), Effects → Face (Retouch), Color (AI color
// correction, Color match). There is no «AI» tab. Every step made by one of them is a switch there.
const isVideo = (element: TimelineElement) => element.type === "video";
/**
 * Where a picture can be balanced (assist/target.ts colourSourceOf): a video, a photo, a compound clip — and an
 * adjustment / filter layer, balanced from the picture under it. A text, a sticker, a shape or a generator has chosen
 * colours, nothing to balance: its Color tab holds the correction alone.
 */
const hasPictureToBalance = (element: TimelineElement) =>
	element.type === "video" ||
	element.type === "image" ||
	(element.type === "graphic" && element.params?.compound === true) ||
	(element.type === "effect" && element.effectType === COLOR_EFFECT_TYPE);
const isPicture = (element: TimelineElement) => element.type === "video" || element.type === "image";

registerInspectorSection({ id: "video.deflicker", tab: "fix", title: "Remove flickers", order: 100, appliesTo: isVideo, render: (props) => <RemoveFlickers {...props} /> });
// One tool instead of Enhance picture, Upscale and Reduce noise (their old ids map here: catalog.ts
// LEGACY_QUALITY_SECTIONS). A photo gets it too.
registerInspectorSection({ id: "quality.picture", tab: "fix", title: "Picture quality", order: 90, defaultOpen: false, appliesTo: isPicture, render: (props) => <PictureQuality {...props} /> });
// «Retouch»: it stands under the caption «Face» (a row named like its caption would read twice)
registerInspectorSection({ id: "retouch.face", tab: "retouch", title: "Retouch", order: 50, appliesTo: isVideo, render: (props) => <RetouchFace {...props} /> });
// A video: its own step, followed over time (a processed copy of the file). A photo, a compound clip and an
// ADJUSTMENT LAYER — which reads the picture under it — get the correction as Color parameters (assist/auto-color.ts),
// one ⌘Z.
registerInspectorSection({
	id: "adjust.autoColor",
	tab: "color",
	title: "AI color correction",
	order: 60,
	defaultOpen: false,
	appliesTo: hasPictureToBalance,
	render: (props) => (!DEMO && props.element.type === "video" ? <AutoColor {...props} /> : <AutoColorFromPicture {...props} />),
});
registerInspectorSection({ id: "adjust.colorMatch", tab: "color", title: "Color match", order: 70, defaultOpen: false, appliesTo: isVideo, render: (props) => <ColorMatch {...props} /> });

const isUploadAudio = (e: TimelineElement) => e.type === "audio" && e.sourceType === "upload";
const videoWithSound = (e: TimelineElement) =>
	e.type === "video" && e.isSourceAudioEnabled !== false && EditorCore.getInstance().media.getAssets().find((a) => a.id === e.mediaId)?.hasAudio !== false;

const SOUND_TOOLS = [
	{ id: "audio.enhanceVoice", title: "Enhance voice", order: 400, render: EnhanceVoice, defaultOpen: true },
	{ id: "audio.separate", title: "Separate voice and music", order: 410, render: SeparateVoice, defaultOpen: true },
	{ id: "audio.voiceChanger", title: "Voice changer", order: 420, render: VoiceChanger, defaultOpen: false },
];
for (const tool of SOUND_TOOLS) {
	// An audio clip's own tab is "basic" (shown as Audio); a video's sound has the Audio tab.
	registerInspectorSection({ id: `${tool.id}@basic`, tab: "basic", title: tool.title, order: tool.order, defaultOpen: tool.defaultOpen, appliesTo: isUploadAudio, render: (props) => <tool.render {...props} /> });
	registerInspectorSection({ id: `${tool.id}@audio`, tab: "audio", title: tool.title, order: tool.order, defaultOpen: tool.defaultOpen, appliesTo: (element) =>
		videoWithSound(element) || (element.type === "video" && aiStepsOf(EditorCore.getInstance().media.getAssets(), element)
			.some((step) => soundStepHome(step.neural?.effect, "video") === `${tool.id}@audio`)), render: (props) => <tool.render {...props} /> });
}
