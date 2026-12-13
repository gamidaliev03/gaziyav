"use client";

// Media, Audio and AI avatar laid out like CapCut 9.5 (docs/capcut/materials.md): the section column on the left, the
// section on the right. fal.ai sits where CapCut has its cloud AI (pictures, video, voice, lipsync); without a key its
// places say where the key goes.
import { DEMO } from "@/demo/flag";
import { MaterialsLayout, type NavItem } from "./materials-nav";
import { MediaView } from "./views/assets";
import { LocalGenerator } from "@/generate/components/generate-view";
import { PointView } from "@/cloud/components/point-view";
import { SoundsPanel } from "@/sounds/components/library-view";
import { LipsyncView } from "@/studio/components/lipsync-view";
import { VideoTranslator } from "@/generate/components/video-translator";
import { DownloadsView, useWithDownloads } from "@/platform/desktop-sections";
import { ToolHub, ToolRow, type Tool } from "./ai-hub";
import { renderLocalStudio } from "./local-studio";
import { AudioWave01Icon, Folder01Icon, Image01Icon, Mic01Icon, MusicNote01Icon, TranslateIcon, Video01Icon, VoiceIcon } from "@hugeicons/core-free-icons";

// over them (polish3 D, 13.11): with one place there is no section column at all (MaterialsLayout).
const MEDIA_NAV: NavItem[] = [{ key: "media", label: "Media" }];

const ALL_AUDIO_NAV: NavItem[] = [
	{ key: "music", label: "Music" },
	{ key: "sfx", label: "Sound effects" },
	{ key: "tts", label: "Voice", badge: "AI" },
	{ key: "mine", label: "Yours" },
];
// (the browser edition: the whole music and sound library, public/sound-library.json, and the visitor's saved sounds;
// the voice generator needs the Mac app)
const AUDIO_NAV: NavItem[] = ALL_AUDIO_NAV.filter((item) => !DEMO || item.key !== "tts");

// Audio and AI as tools, not as a tree: one row of names (Audio), one shelf of cards (AI). The keys are the store's
// sections, so a place is remembered as before; the icons show only on the AI shelf.
const AUDIO_TOOLS: Tool[] = AUDIO_NAV.map((item): Tool => {
	const icon = item.key === "music" ? MusicNote01Icon : item.key === "sfx" ? AudioWave01Icon : item.key === "tts" ? VoiceIcon : Folder01Icon;
	return { key: item.key, label: item.label, icon, ...(item.badge ? { badge: item.badge } : {}) };
});

export const AI_TOOLS: Tool[] = [
	{ key: "ai-image", label: "AI image", chip: "Photos & Edit", accent: "amber", icon: Image01Icon, line: "Create a picture or edit a reference", keywords: "photo still thumbnail обложка картинка изображение фото" },
	{ key: "ai-video", label: "AI video", chip: "Video Studio", accent: "violet", icon: Video01Icon, line: "Make a clip from text, a picture or a reference", keywords: "animate h3 minimax видео анимация продолжить кадр" },
	{ key: "voice", label: "Voice-over", chip: "TTS & Clone", accent: "emerald", icon: VoiceIcon, line: "Turn text into a voice track", keywords: "tts speech narrator clone озвучка диктор речь клонирование голос" },
	{ key: "photo", label: "Lipsync", chip: "Face Sync", accent: "rose", icon: Mic01Icon, line: "Match the mouth to a voice track", keywords: "avatar talk dub mouth звук губы липсинк говорящая голова синхронизация" },
	{ key: "translator", label: "Translator", chip: "Auto Dub", accent: "sky", icon: TranslateIcon, line: "Translate and dub the speech in a clip", keywords: "translation language subtitle дубляж перевод язык иностранный" },
];

export function MediaTab() {
	const items = useWithDownloads(MEDIA_NAV);
	return (
		<MaterialsLayout
			tab="media"
			items={items}
			render={(section) =>
				section === "downloads" ? <DownloadsView /> : <MediaView />
			}
		/>
	);
}

export function AudioTab() {
	return (
		<ToolRow
			tab="sounds"
			tools={AUDIO_TOOLS}
			render={(section) =>
				section === "tts" ? (
					<div className="min-h-0 flex-1" data-tts>
						<LocalGenerator kind="voice" />
					</div>
				) : (
					<SoundsPanel key={section} section={section as "sfx" | "music" | "mine"} />
				)
			}
		/>
	);
}

/** One AI tool, drawn the same in the left panel and in its own window (ai-windows.tsx). */
export function renderAiTool(section: string) {
	return section === "ai-image" ? (
		<PointView key="image" kind="image" title="AI image" />
	) : section === "ai-video" ? (
		<PointView key="video" kind="video" title="AI video" />
	) : section === "translator" ? (
		<div className="flex min-h-0 flex-1 flex-col" data-avatar-section="translator">
			<VideoTranslator />
		</div>
	) : section === "voice" ? (
		<div className="min-h-0 flex-1" data-avatar-section="voice" data-tts>
			<LocalGenerator kind="voice" />
		</div>
	) : (
		// the Lipsync window scrolls its own form and keeps its button at the foot (a photo's «Use this photo» is its clip row)
		<div className="flex min-h-0 flex-1 flex-col" data-avatar-section={section}>
			<LipsyncView />
		</div>
	);
}

export function AvatarTab() {
	return (
		<ToolHub tab="avatar" tools={AI_TOOLS} render={renderAiTool} renderLocal={DEMO ? undefined : renderLocalStudio} />
	);
}

// Captions (Auto captions · Templates · Auto lyrics · Add captions): subtitles/components/captions-tab.tsx.
export { CaptionsTab } from "@/subtitles/components/captions-tab";
