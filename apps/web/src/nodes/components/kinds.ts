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

export const KIND_ACCENT: Record<NodeKind, KindAccent> = {
	text: {
		stripe: "bg-gradient-to-r from-indigo-400/90 via-indigo-400/45 to-transparent",
		headerWash: "bg-indigo-500/[0.045] dark:bg-indigo-400/[0.06]",
		icon: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 ring-1 ring-indigo-500/25",
		pill: "bg-indigo-500/12 text-indigo-700 dark:text-indigo-200 border-indigo-500/25",
		dot: "bg-indigo-400",
		wire: "#818cf8",
	},
	picture: {
		stripe: "bg-gradient-to-r from-emerald-400/90 via-teal-400/50 to-transparent",
		headerWash: "bg-emerald-500/[0.045] dark:bg-emerald-400/[0.06]",
		icon: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 ring-1 ring-emerald-500/25",
		pill: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-200 border-emerald-500/25",
		dot: "bg-emerald-400",
		wire: "#34d399",
	},
	video: {
		stripe: "bg-gradient-to-r from-violet-400/90 via-blue-400/50 to-transparent",
		headerWash: "bg-violet-500/[0.05] dark:bg-violet-400/[0.065]",
		icon: "bg-violet-500/15 text-violet-600 dark:text-violet-300 ring-1 ring-violet-500/25",
		pill: "bg-violet-500/12 text-violet-700 dark:text-violet-200 border-violet-500/25",
		dot: "bg-violet-400",
		wire: "#a78bfa",
	},
	audio: {
		stripe: "bg-gradient-to-r from-amber-400/90 via-orange-400/50 to-transparent",
		headerWash: "bg-amber-500/[0.045] dark:bg-amber-400/[0.06]",
		icon: "bg-amber-500/15 text-amber-600 dark:text-amber-300 ring-1 ring-amber-500/25",
		pill: "bg-amber-500/12 text-amber-700 dark:text-amber-200 border-amber-500/25",
		dot: "bg-amber-400",
		wire: "#fbbf24",
	},
	voice: {
		stripe: "bg-gradient-to-r from-amber-400/90 via-yellow-400/50 to-transparent",
		headerWash: "bg-amber-500/[0.05] dark:bg-amber-400/[0.065]",
		icon: "bg-amber-500/15 text-amber-600 dark:text-amber-300 ring-1 ring-amber-500/25",
		pill: "bg-amber-500/12 text-amber-700 dark:text-amber-200 border-amber-500/25",
		dot: "bg-amber-400",
		wire: "#fbbf24",
	},
	lipsync: {
		stripe: "bg-gradient-to-r from-rose-400/90 via-pink-400/50 to-transparent",
		headerWash: "bg-rose-500/[0.05] dark:bg-rose-400/[0.065]",
		icon: "bg-rose-500/15 text-rose-600 dark:text-rose-300 ring-1 ring-rose-500/25",
		pill: "bg-rose-500/12 text-rose-700 dark:text-rose-200 border-rose-500/25",
		dot: "bg-rose-400",
		wire: "#fb7185",
	},
	dub: {
		stripe: "bg-gradient-to-r from-sky-400/90 via-cyan-400/50 to-transparent",
		headerWash: "bg-sky-500/[0.05] dark:bg-sky-400/[0.065]",
		icon: "bg-sky-500/15 text-sky-600 dark:text-sky-300 ring-1 ring-sky-500/25",
		pill: "bg-sky-500/12 text-sky-700 dark:text-sky-200 border-sky-500/25",
		dot: "bg-sky-400",
		wire: "#38bdf8",
	},
};

/** Port dot colors by media type: vivid against dark surfaces and crisp on light surfaces. */
export const TYPE_DOT: Record<PortType, string> = {
	text: "bg-indigo-400",
	audio: "bg-amber-400",
	picture: "bg-emerald-400",
	video: "bg-violet-400",
};

/** Wire stroke hex colors by output media type. */
export const PORT_WIRE_COLOR: Record<PortType, string> = {
	text: "#818cf8",
	picture: "#34d399",
	video: "#a78bfa",
	audio: "#fbbf24",
};

export const wireColorForType = (type: PortType | null | undefined): string =>
	type ? PORT_WIRE_COLOR[type] : "var(--primary)";

export const wireColorForKind = (kind: NodeKind | undefined): string =>
	kind ? KIND_ACCENT[kind].wire : "var(--primary)";

export const TYPE_LABEL: Record<PortType, string> = { text: "text", audio: "sound", picture: "picture", video: "video" };
