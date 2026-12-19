// How each kind and source mode is named and drawn: one icon per kind, short English names for t(),
// a tasteful Flora/Higgsfield-inspired accent palette per node kind (working across Dark, Carbon, Neon, and Light),
// and crisp port/wire colors by media type so every step and connection is readable at a glance.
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

/** Visual accent tokens for each node kind across dark and light studio themes. */
export interface KindAccent {
	/** Top 2px gradient hairline stripe on the card. */
	stripe: string;
	/** Soft translucent header tint wash. */
	headerWash: string;
	/** Header / menu icon pill background, foreground, and ring. */
	icon: string;
	/** Compact tinted badge pill (connected feeder chips, workflow diagrams, next steps). */
	pill: string;
	/** Solid accent dot class. */
	dot: string;
	/** Matching wire stroke hex color. */
	wire: string;
}

const PICTURE_ACCENT: KindAccent = {
	stripe: "bg-gradient-to-r from-[var(--constructive)]/85 via-[var(--constructive)]/35 to-transparent",
	headerWash: "bg-[var(--gz-ok-soft)]/55",
	icon: "bg-[var(--gz-ok-soft)] text-constructive ring-1 ring-[var(--gz-ok-border)]",
	pill: "bg-[var(--gz-ok-soft)] text-foreground border-[var(--gz-ok-border)]",
	dot: "bg-constructive",
	wire: "#34d399",
};

const VIDEO_ACCENT: KindAccent = {
	stripe: "bg-gradient-to-r from-[var(--gz-ai)]/85 via-[var(--gz-ai)]/35 to-transparent",
	headerWash: "bg-[var(--gz-ai-soft)]/55",
	icon: "bg-[var(--gz-ai-soft)] text-[var(--gz-ai)] ring-1 ring-[var(--gz-ai-border)]",
	pill: "bg-[var(--gz-ai-soft)] text-foreground border-[var(--gz-ai-border)]",
	dot: "bg-[var(--gz-ai)]",
	wire: "#9b87f5",
};

const SOUND_ACCENT: KindAccent = {
	stripe: "bg-gradient-to-r from-[var(--primary)]/85 via-[var(--primary)]/35 to-transparent",
	headerWash: "bg-[var(--gz-accent-soft)]/55",
	icon: "bg-[var(--gz-accent-soft)] text-primary ring-1 ring-[var(--gz-accent-border)]",
	pill: "bg-[var(--gz-accent-soft)] text-foreground border-[var(--gz-accent-border)]",
	dot: "bg-primary",
	wire: "#2e8bff",
};

const LIPSYNC_ACCENT: KindAccent = {
	stripe: "bg-gradient-to-r from-[var(--gz-ai)]/75 via-[var(--primary)]/35 to-transparent",
	headerWash: "bg-[var(--gz-ai-soft)]/45",
	icon: "bg-[var(--gz-ai-soft)] text-[var(--gz-ai)] ring-1 ring-[var(--gz-ai-border)]",
	pill: "bg-[var(--gz-ai-soft)] text-foreground border-[var(--gz-ai-border)]",
	dot: "bg-[var(--gz-ai)]",
	wire: "#6898ff",
};

const NEUTRAL_ACCENT: KindAccent = {
	stripe: "bg-gradient-to-r from-foreground/45 via-foreground/15 to-transparent",
	headerWash: "bg-[var(--gz-s2)]/70",
	icon: "bg-[var(--gz-s2)] text-foreground ring-1 ring-[var(--gz-line)]",
	pill: "bg-[var(--gz-s2)] text-foreground border-[var(--gz-line)]",
	dot: "bg-muted-foreground",
	wire: "#7c8aa3",
};

export const KIND_ACCENT: Record<NodeKind, KindAccent> = {
	text: NEUTRAL_ACCENT,
	picture: PICTURE_ACCENT,
	video: VIDEO_ACCENT,
	audio: SOUND_ACCENT,
	voice: SOUND_ACCENT,
	lipsync: LIPSYNC_ACCENT,
	dub: VIDEO_ACCENT,
};

/** Port dot colors by media type: unified Studio Obsidian / Alabaster semantic tokens. */
export const TYPE_DOT: Record<PortType, string> = {
	text: "bg-muted-foreground",
	audio: "bg-constructive",
	picture: "bg-primary",
	video: "bg-[var(--gz-ai)]",
};

/** Wire stroke hex colors by output media type. */
export const PORT_WIRE_COLOR: Record<PortType, string> = {
	text: "#7c8aa3",
	picture: "#2e8bff",
	video: "#8b7cf6",
	audio: "#34d399",
};

export const wireColorForType = (type: PortType | null | undefined): string =>
	type ? PORT_WIRE_COLOR[type] : "var(--primary)";

export const wireColorForKind = (kind: NodeKind | undefined): string =>
	kind ? KIND_ACCENT[kind].wire : "var(--primary)";

export const TYPE_LABEL: Record<PortType, string> = { text: "text", audio: "sound", picture: "picture", video: "video" };
