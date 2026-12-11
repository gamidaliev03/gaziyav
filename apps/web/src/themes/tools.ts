// ⌘K: «Themes» opens Settings → Themes (Minimal or Liquid glass, dark or light, the accent colour, the glass).
import type { Tool } from "@/components/editor/tool-search/tools";

export const THEME_TOOLS: Tool[] = [
	{
		id: "appearance",
		title: "Themes",
		where: "Settings · Themes",
		words: ["theme", "themes", "look", "accent", "colour", "color", "glass", "minimal", "dark", "light", "animation", "animations", "motion", "reduce motion", "тема", "темы", "оформление", "цвет", "акцент", "стекло", "минимал", "тёмная", "светлая", "анимация", "анимации", "движение"],
		target: {
			kind: "run",
			run: () => {
				void import("@/settings/settings-store").then((m) => m.openSettings("appearance"));
				return true;
			},
		},
	},
];
