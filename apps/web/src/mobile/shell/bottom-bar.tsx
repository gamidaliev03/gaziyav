"use client";
import {
	Add01Icon,
	ArrowReloadHorizontalIcon,
	ArrowTurnBackwardIcon,
	ArrowTurnForwardIcon,
	ColorsIcon,
	Copy01Icon,
	CropIcon,
	DashboardSpeed01Icon,
	Delete02Icon,
	MusicNote01Icon,
	PauseIcon,
	PlayIcon,
	ScissorIcon,
	SparklesIcon,
	TextFontIcon,
	VolumeOffIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { useLang, useT } from "@/i18n";
import { PHONE_TOOLS, type SheetId } from "./tools";

export const ICONS: Record<string, typeof Add01Icon> = {
	Add01Icon,
	ArrowReloadHorizontalIcon,
	ArrowTurnBackwardIcon,
	ArrowTurnForwardIcon,
	ColorsIcon,
	Copy01Icon,
	CropIcon,
	DashboardSpeed01Icon,
	Delete02Icon,
	MusicNote01Icon,
	PauseIcon,
	PlayIcon,
	ScissorIcon,
	SparklesIcon,
	TextFontIcon,
	VolumeOffIcon,
};

export function BottomBar({ active, onPick }: { active: SheetId | null; onPick: (sheet: SheetId) => void }) {
	const t = useT();
	const ru = useLang(s => s.lang === "ru");
	return (
		<nav className="gz-dock gz-safe-bottom" aria-label={t("Tools")}>
			{PHONE_TOOLS.map((tool) => (
				<button
					key={tool.id}
					type="button"
					className="gz-tool"
					data-tool={tool.id}
					aria-label={tool.id === "edit" ? t("Edit clip") : t(tool.label)}
					aria-expanded={active === tool.sheet}
					data-active={active === tool.sheet ? "" : undefined}
					onClick={() => onPick(tool.sheet)}
				>
					<HugeiconsIcon icon={ICONS[tool.icon]} className="size-5" aria-hidden="true" />
					<span>{tool.id === "edit" ? (ru ? "Правка" : "Clip") : t(tool.label)}</span>
				</button>
			))}
		</nav>
	);
}
