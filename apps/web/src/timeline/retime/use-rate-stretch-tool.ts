// R — the Rate stretch tool, switched like the other tools: R takes it, R again or Esc gives Select back, A / B / T take
// their own tool; held and let go (as T is) it is on only while the key is down. The page says the tool is on
// (html[data-rate-stretch]: the pointer over a clip's edge and that clip's edge bars — cursor.ts) and the toolbar's
// tool button shows it (components/timeline-toolbar.tsx).
import { useEffect, useRef } from "react";
import { useActionHandler } from "@/actions/use-action-handler";
import { useKeybindingsStore } from "@/actions/keybindings-store";
import { registerCanceller } from "@/editor/cancel-interaction";
import { useTimelineStore } from "@/timeline/timeline-store";
import { RATE_STRETCH_CSS } from "./cursor";
import { isStretching } from "./stretch-controller";
import { rateStretchOn, useRateStretchTool } from "./tool";

/** The key let go after this long was a hold: the tool goes back (the Trim tool's rule, trim/use-trim-actions.ts). */
const HOLD_MS = 350;
const STYLE_ID = "gz-rate-stretch-css";

/** Takes the tool (over Select: the clips are picked and moved as with Select, only their edges stretch) or leaves it. */
export function setRateStretchTool(on: boolean): void {
	if (on) useTimelineStore.getState().setTool("select");
	useRateStretchTool.getState().setOn(on);
}

export function useRateStretchActions(): void {
	const on = useRateStretchTool((state) => state.on);
	const held = useRef<number | null>(null);

	useActionHandler(
		"tool-rate-stretch",
		(_args, trigger) => {
			if (rateStretchOn()) {
				held.current = null;
				setRateStretchTool(false);
				return;
			}
			held.current = trigger === "keypress" ? performance.now() : null;
			setRateStretchTool(true);
		},
		undefined,
	);
	// another tool taken: this one is let go
	const leave = () => {
		held.current = null;
		useRateStretchTool.getState().setOn(false);
	};
	useActionHandler("tool-select", leave, undefined);
	useActionHandler("tool-split", leave, undefined);
	useActionHandler("tool-trim", leave, undefined);

	useEffect(() => {
		// Split or Trim chosen by any other way (the toolbar's list)
		const stopStore = useTimelineStore.subscribe((state) => {
			if (state.tool !== "select" && rateStretchOn()) useRateStretchTool.getState().setOn(false);
		});
		// on the window, capturing: the editor's key listener stops the release of every key it handled
		const up = (event: KeyboardEvent) => {
			const since = held.current;
			if (since === null) return;
			const { keybindings, getKeybindingString } = useKeybindingsStore.getState();
			const key = getKeybindingString(event);
			if (!key || keybindings.get(key) !== "tool-rate-stretch") return;
			held.current = null;
			if (performance.now() - since >= HOLD_MS && rateStretchOn()) useRateStretchTool.getState().setOn(false);
		};
		const forget = () => {
			held.current = null;
		};
		window.addEventListener("keyup", up, { capture: true });
		window.addEventListener("blur", forget);
		if (!document.getElementById(STYLE_ID)) {
			const style = document.createElement("style");
			style.id = STYLE_ID;
			style.textContent = RATE_STRETCH_CSS;
			document.head.appendChild(style);
		}
		return () => {
			stopStore();
			window.removeEventListener("keyup", up, { capture: true });
			window.removeEventListener("blur", forget);
			// the editor closed with the tool on: the next one opens with Select
			useRateStretchTool.getState().setOn(false);
		};
	}, []);

	useEffect(() => {
		document.documentElement.toggleAttribute("data-rate-stretch", on);
		if (!on) return;
		// Esc leaves the tool — but with an edge in the hand it only ends that drag (the drag has its own canceller), and
		// Esc clears every canceller it ran, so this one comes back.
		let stop = () => {};
		let alive = true;
		const arm = () => {
			if (!alive) return;
			stop = registerCanceller({
				fn: () => {
					if (isStretching()) queueMicrotask(arm);
					else useRateStretchTool.getState().setOn(false);
				},
			});
		};
		arm();
		return () => {
			alive = false;
			stop();
			document.documentElement.removeAttribute("data-rate-stretch");
		};
	}, [on]);
}
