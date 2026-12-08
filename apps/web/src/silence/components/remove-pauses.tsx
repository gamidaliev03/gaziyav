"use client";
// «Remove pauses»: one click finds silences (and "uh/um") in the whole edit with the local recognizer and
// cuts them out as one undoable step. The list shows what was removed; unticking an item puts it back.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import { Section, SectionContent, SectionHeader, SectionTitle } from "@/components/section";
import { useEditor } from "@/editor/use-editor";
import { engineStatus } from "@/transcribe/client";
import { transcribeTimeline } from "@/transcribe/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { type Cut, DEFAULT_MIN_PAUSE, findCuts, totalLength } from "../detect";
import { applyCuts, captureCutTimeline, type CutReview, isCutTimelineCurrent, requireCutTimeline, reviseCuts, undoReviewedCuts } from "../remove";
import { useT } from "@/i18n";

type State =
	| { phase: "idle"; error?: string; note?: string }
	| { phase: "working"; stage: string; progress?: number }
	| { phase: "applied"; cuts: Cut[]; enabled: boolean[]; review: CutReview };

const fmtTime = (s: number) => {
	const m = Math.floor(s / 60);
	return `${m}:${(s - m * 60).toFixed(1).padStart(4, "0")}`;
};
const fmtLen = (s: number) => `${s.toFixed(1)} s`;

export function RemovePauses({ language = "auto" }: { language?: string }) {
	const t = useT();
	const editor = useEditor();
	const [state, setState] = useState<State>({ phase: "idle" });
	const [minPause, setMinPause] = useState(DEFAULT_MIN_PAUSE);
	const [fillers, setFillers] = useState(true);
	const [more, setMore] = useState(false);
	const controller = useRef<AbortController | null>(null);
	// Opening the Captions tab warms the recognizer up, so the first «Generate captions» is fast.
	useEffect(() => {
		void engineStatus();
		return () => {
			const active = controller.current;
			controller.current = null;
			active?.abort();
		};
	}, []);

	const timelineIsCurrent = useEditor((e) => state.phase === "applied" && isCutTimelineCurrent(e, state.review.timeline), ["project", "scenes"]);
	const subscribeHistory = useCallback((subscribe: () => void) => editor.command.subscribeHistory(subscribe), [editor]);
	const latestCommand = useCallback(() => editor.command.latestCommand(), [editor]);
	const head = useSyncExternalStore(subscribeHistory, latestCommand, latestCommand);
	const canReview = state.phase === "applied" && timelineIsCurrent && state.review.head === head;
	useEffect(() => {
		if (state.phase === "applied" && !canReview) setState({ phase: "idle" });
	}, [canReview, state.phase]);

	const run = async () => {
		if (controller.current) return;
		const target = captureCutTimeline(editor);
		if (!target) return;
		const ac = new AbortController();
		controller.current = ac;
		setState({ phase: "working", stage: "Listening for pauses" });
		try {
			const transcript = await transcribeTimeline({
				editor,
				language,
				wholeTimeline: true,
				signal: ac.signal,
				title: "Finding pauses",
				onProgress: (stage, progress) => {
					if (controller.current === ac && !ac.signal.aborted) setState({ phase: "working", stage, progress });
				},
			});
			if (controller.current !== ac) return;
			requireCutTimeline(editor, target, ac.signal);
			const cuts = findCuts({ words: transcript.words, speech: transcript.speech, duration: transcript.to, minPause, fillers });
			if (cuts.length === 0) {
				setState({ phase: "idle", note: `No pauses longer than ${minPause.toFixed(2)} s.` });
				return;
			}
			const review = applyCuts(editor, cuts, TICKS_PER_SECOND);
			setState(review ? { phase: "applied", cuts, enabled: cuts.map(() => true), review } : { phase: "idle" });
		} catch (error) {
			if (controller.current !== ac) return;
			if ((error as Error)?.name === "AbortError") setState({ phase: "idle" });
			else setState({ phase: "idle", error: (error as Error)?.message || "Could not remove pauses. Try again." });
		} finally {
			if (controller.current === ac) controller.current = null;
		}
	};

	const toggle = (index: number) => {
		if (state.phase !== "applied") return;
		const enabled = state.enabled.map((v, i) => (i === index ? !v : v));
		const chosen = state.cuts.filter((_, i) => enabled[i]);
		const review = reviseCuts(editor, state.review, chosen, TICKS_PER_SECOND);
		setState(review ? { ...state, enabled, review } : { phase: "idle" });
	};

	const restore = () => {
		if (state.phase === "applied") undoReviewedCuts(editor, state.review);
		setState({ phase: "idle" });
	};

	const cancel = () => {
		const active = controller.current;
		controller.current = null;
		active?.abort();
		setState({ phase: "idle" });
	};

	const working = state.phase === "working";
	const chosen = state.phase === "applied" ? state.cuts.filter((_, i) => state.enabled[i]) : [];

	return (
		<Section showTopBorder showBottomBorder={false}>
			<SectionHeader>
				<SectionTitle>Pauses</SectionTitle>
			</SectionHeader>
			<SectionContent className="flex flex-col gap-3">
				<div className="flex gap-2">
					<Button type="button" variant="outline" className="flex-1" onClick={run} disabled={working}>
						{working && <Spinner className="mr-1" />}
						{working
							? `${state.stage}${state.progress != null && state.progress > 0 ? ` ${Math.round(state.progress * 100)}%` : ""}`
							: "Remove pauses"}
					</Button>
					{working && (
						<Button type="button" variant="ghost" onClick={cancel}>
							Cancel
						</Button>
					)}
				</div>

				<button
					type="button"
					className="text-muted-foreground hover:text-foreground min-h-6 self-start text-xs"
					onClick={() => setMore((v) => !v)}
				>
					{more ? "Less" : "More"}
				</button>
				{more && (
					<div className="flex flex-col gap-3">
						<div className="flex flex-col gap-1.5">
							<div className="flex justify-between text-xs">
								<span>Pauses longer than</span>
								<span className="text-muted-foreground">{minPause.toFixed(2)} s</span>
							</div>
							<Slider aria-label={t("Pauses longer than")} min={0.2} max={1.5} step={0.05} resetValue={DEFAULT_MIN_PAUSE} value={[minPause]} onValueChange={([v]) => setMinPause(v)} />
						</div>
						<label className="flex items-center gap-2 text-xs">
							<Checkbox checked={fillers} onCheckedChange={(v) => setFillers(v === true)} />
							Also cut “uh”, “um”, “э”
						</label>
					</div>
				)}

				{state.phase === "idle" && state.error && (
					<div className="bg-destructive/10 border-destructive/20 rounded-md border p-3">
						<p className="text-destructive text-sm">{state.error}</p>
					</div>
				)}
				{state.phase === "idle" && state.note && <p className="text-muted-foreground text-xs">{state.note}</p>}

				{state.phase === "applied" && (
					<div className="flex flex-col gap-2">
						<div className="flex items-center justify-between text-xs">
							<span>
								{t("Removed {n} of {total} · {length}", { n: chosen.length, total: state.cuts.length, length: fmtLen(totalLength(chosen)) })}
							</span>
							<Button type="button" variant="ghost" size="sm" onClick={restore}>
									{chosen.length > 0 ? t("Undo") : t("Done")}
							</Button>
						</div>
						<ul className="max-h-48 overflow-y-auto rounded-md border text-xs" data-testid="pause-list">
							{state.cuts.map((c, i) => (
								<li key={`${c.start}-${c.end}`} className="flex items-center gap-2 border-b px-2 py-1 last:border-b-0">
									<Checkbox checked={state.enabled[i]} onCheckedChange={() => toggle(i)} />
									<span className="text-muted-foreground w-12 tabular-nums">{fmtTime(c.start)}</span>
									<span className="flex-1">{c.kind === "filler" ? `“${c.text ?? "uh"}”` : "Pause"}</span>
									<span className="text-muted-foreground tabular-nums">{fmtLen(c.end - c.start)}</span>
								</li>
							))}
						</ul>
					</div>
				)}
			</SectionContent>
		</Section>
	);
}
