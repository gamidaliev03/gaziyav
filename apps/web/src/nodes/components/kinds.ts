// How each kind and source mode is named and drawn: one icon per kind (the AI shelf's own icons where it has one),
// short English names for t(), and the colour of a port's type — the editor's own track colours, not a palette of the
// canvas's own.
import { AudioWave01Icon, Image01Icon, Mic01Icon, TextIcon, TranslateIcon, Video01Icon, VoiceIcon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@/components/ui/icon";
import type { NodeKind, NodeMode, PortType } from "../model";

export const KIND_ICON: Record<NodeKind, IconSvgElement> = {
	text: TextIcon,
	audio: AudioWave01Icon,
	picture: Image01Icon,
	video: Video01Icon,
	voice: VoiceIcon,
	lipsync: Mic01Icon,
	dub: TranslateIcon,
};

/** The kind's name on its card and in the menus (English, through t()). Dub reads «Translation»: it translates the
 * speech and voices it again (the Translator's own word). */
export const KIND_NAME: Record<NodeKind, string> = {
	text: "Text",
	audio: "Audio",
	picture: "Picture",
	video: "Video",
	voice: "Voice",
	lipsync: "Lipsync",
	dub: "Translation",
};
export const kindName = (kind: NodeKind): string => KIND_NAME[kind];

/** The kinds as the «+» menu lists them: what you bring, then what makes something of it. */
export const MENU_KINDS: readonly NodeKind[] = ["text", "audio", "picture", "video", "voice", "lipsync", "dub"];

/** The name on the switch, and the longer one for its tooltip. */
export const MODE_LABEL: Record<NodeMode, { short: string; long: string }> = {
	typed: { short: "Write", long: "Type the words" },
	file: { short: "File", long: "Upload a file" },
	media: { short: "Media", long: "From Media" },
	timeline: { short: "Timeline", long: "From the timeline" },
	generate: { short: "AI", long: "Generate" },
};

/**
 * A port's type: a dot in the colour its clips have on the timeline (timeline/components/theme.ts: text #5DBAA0, sound
 * #2E8C84, the effect row's blue for a picture); a video's bar is near-black there, so its dot is the plain ink.
 */
export const TYPE_DOT: Record<PortType, string> = {
	text: "bg-[#5DBAA0]",
	audio: "bg-[#2E8C84]",
	picture: "bg-[#5d93ba]",
	video: "bg-foreground/70",
};

export const TYPE_LABEL: Record<PortType, string> = { text: "text", audio: "sound", picture: "picture", video: "video" };
