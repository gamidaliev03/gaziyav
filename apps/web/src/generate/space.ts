// Space inside an AI tool plays the tool's own sound or clip, not the timeline (the owner, 28.11: «при нажатии на
// пробел воспроизводится не выбранный войс в ТТС, а таймлайн»). The last press decides where the keys are: a press inside
// an AI tool (its panel place, its own window, a result card, a voice list) gives Space to the take chosen there; a
// press anywhere else gives it back to the editor (actions/use-keybindings.ts asks `toolSpace()` first).
const TOOL = "[data-materials='avatar'], [data-local-generator], [data-tool-window^='ai:'], [data-gen-card], [data-voice-list], [data-voice-picker]";

let inTool = false;
let player: (() => void) | null = null;

if (typeof window !== "undefined") {
	window.addEventListener(
		"pointerdown",
		(e) => {
			inTool = !!(e.target as HTMLElement | null)?.closest?.(TOOL);
		},
		true,
	);
}

/** The take (or voice sample) Space plays while the press was in its tool. */
export function setToolPlayer(play: (() => void) | null): void {
	player = play;
}

/** A dismissed voice picker releases Space only if it still owns playback. */
export function clearToolPlayer(play: () => void): void {
	if (player === play) player = null;
}

/** Space for the tool: true when it was taken (the timeline must not play). */
export function toolSpace(): boolean {
	if (!inTool || !player) return false;
	player();
	return true;
}
