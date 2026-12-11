// Mounted browser regression suite for legacy ToolLayout (AI Image/Video), adaptive ToolLayout (Voice/Lipsync),
// and GenStage 2-take compare lifecycle in real React 19 + real CSS Modules + Tailwind CSS.
import React, { Component, useContext, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ToolFormGrid, ToolLayout } from "../tool-layout";
import { GenScope, type GenScopeStore, type StageItem, useStageItem } from "../gen-stage";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

const host = document.getElementById("root")!;
const root = createRoot(host);

const consoleErrors: string[] = [];
const pageErrors: string[] = [];
window.addEventListener("error", (event) => {
	pageErrors.push(event.message || String(event.error));
});
const origConsoleError = console.error;
console.error = (...args: unknown[]) => {
	consoleErrors.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(" ").slice(0, 600));
	origConsoleError(...args);
};

let currentScope: GenScopeStore | null = null;
const counters = { mounts: 0, unmounts: 0 };

class ErrorTrap extends Component<{ children: React.ReactNode }, { error: string | null }> {
	state = { error: null as string | null };
	static getDerivedStateFromError(error: unknown) {
		return { error: error instanceof Error ? error.message : String(error) };
	}
	render() {
		if (this.state.error) return <div data-fixture-crashed>{this.state.error}</div>;
		return this.props.children;
	}
}

type TakeSpec = { id: string; kind: StageItem["kind"]; name: string; meta: string; url: string };

function SyntheticTake({ take }: { take: TakeSpec }) {
	const scope = useContext(GenScope);
	currentScope = scope;
	useEffect(() => {
		counters.mounts++;
		return () => {
			counters.unmounts++;
		};
	}, []);
	useStageItem({
		id: take.id,
		kind: take.kind,
		url: take.url,
		name: take.name,
		meta: take.meta,
		peaks: "",
		onAdd: () => {},
		onReveal: () => {},
		download: { url: take.url, name: `${take.id}.bin` },
	});
	return (
		<div data-gen-card data-gen-take={take.id} data-fixture-card={take.id} className="border-border bg-card mb-2 rounded-lg border p-2">
			<div className="truncate text-xs font-medium">{take.name}</div>
			<div className="text-muted-foreground truncate text-[11px]">{take.meta}</div>
			<audio data-fixture-media={take.id} src="/tone.wav" controls preload="auto" className="mt-1 h-8 w-full" />
		</div>
	);
}

type LegacyMode = "empty-welcome" | "empty-default" | "populated" | "custom-visible" | "no-results";

function LegacyFixture({
	mode,
	takes,
	inToolWindow = false,
	tallForm = false,
	tallFooter = false,
}: {
	mode: LegacyMode;
	takes: TakeSpec[];
	inToolWindow?: boolean;
	tallForm?: boolean;
	tallFooter?: boolean;
}) {
	const [prompt, setPrompt] = useState("Cinematic neon alley in the rain");
	const form = (
		<div className="flex min-w-0 shrink-0 grow flex-col gap-3 p-3" data-point-form>
			<label className="flex min-w-0 flex-col gap-1 text-xs">
				<span>Prompt</span>
				<Textarea
					data-fixture-prompt
					value={prompt}
					onChange={(e) => setPrompt(e.target.value)}
					className="min-h-24 resize-none text-xs"
				/>
			</label>
			<div className="border-border bg-card/50 rounded-lg border p-2 text-xs">Model settings · 16:9 · 2K</div>
			{tallForm && (
				<>
					<div className="border-border bg-card/50 rounded-lg border p-2 text-xs">Reference image slot</div>
					<div className="border-border bg-card/50 rounded-lg border p-2 text-xs">Negative prompt: blur, watermark</div>
					<div className="border-border bg-card/50 rounded-lg border p-2 text-xs">Seed: 421980 · Guidance: 7.5</div>
					<button
						type="button"
						data-fixture-bottom-field
						className="border-border bg-card/60 h-9 rounded-lg border px-3 text-left text-xs"
					>
						Bottom Form Control (must stay reachable)
					</button>
				</>
			)}
		</div>
	);
	const foot = (
		<div className="bg-background/95 flex shrink-0 flex-col gap-2 border-t p-3" data-point-footer>
			{tallFooter && (
				<div className="border-amber-500/40 bg-amber-500/10 rounded-lg border p-2 text-xs" data-fixture-problem>
					Show missing reference — add a start frame before generating
				</div>
			)}
			<Button data-fixture-action type="button" className="h-9 w-full">
				Generate · ≈ $0.08
			</Button>
		</div>
	);
	const results =
		mode === "no-results"
			? undefined
			: mode === "populated"
				? (
					<div className="p-2" data-point-results>
						{takes.map((take) => (
							<SyntheticTake key={take.id} take={take} />
						))}
					</div>
				)
				: mode === "custom-visible"
					? <div className="p-2 text-xs" data-custom-results>Custom result status</div>
					: null;
	const layout = (
		<ToolLayout
			form={form}
			foot={foot}
			results={results}
			emptyStage={
				mode === "empty-welcome" || mode === "populated" ? (
					<div className="my-auto flex shrink-0 flex-col items-center gap-2 p-4 text-center" data-fixture-welcome>
						<span className="text-sm font-semibold">Studio Welcome</span>
						<span className="text-muted-foreground text-xs">Drop a reference or start fresh</span>
					</div>
				) : undefined
			}
			customResultsVisible={mode === "custom-visible"}
		/>
	);
	return (
		<ErrorTrap>
			{inToolWindow ? <div data-tool-window className="h-full w-full">{layout}</div> : layout}
		</ErrorTrap>
	);
}

function AdaptiveFixture({ kind, takes }: { kind: "voice" | "lipsync"; takes: TakeSpec[] }) {
	const [draft, setDraft] = useState("Voice-over draft preserved on resize");
	return (
		<ErrorTrap>
			<ToolLayout
				adaptive={kind}
				resultsState={takes.length ? "populated" : "empty"}
				form={
					<ToolFormGrid
						kind={kind}
						input={
							<Textarea
								data-fixture-prompt
								value={draft}
								onChange={(e) => setDraft(e.target.value)}
							/>
						}
						controls={<div className="text-xs">Voice controls</div>}
					/>
				}
				results={
					<div className="p-2">
						{takes.map((take) => (
							<SyntheticTake key={take.id} take={take} />
						))}
					</div>
				}
				foot={
					<div className="bg-background border-t p-2">
						<Button data-fixture-action type="button" className="h-9 w-full">
							Create
						</Button>
					</div>
				}
			/>
		</ErrorTrap>
	);
}

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const settle = async (n = 4) => {
	for (let i = 0; i < n; i++) await frame();
};
const setViewport = async (width: number, height: number, fontSize = 16) => {
	document.documentElement.style.fontSize = `${fontSize}px`;
	host.style.width = `${width}px`;
	host.style.height = `${height}px`;
	await settle(5);
};
const rectOf = (selector: string) => {
	const el = document.querySelector<HTMLElement>(selector);
	if (!el) return null;
	const r = el.getBoundingClientRect();
	return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
};
const isVisible = (selector: string) => {
	const el = document.querySelector<HTMLElement>(selector);
	if (!el) return false;
	const style = getComputedStyle(el);
	const r = el.getBoundingClientRect();
	return style.display !== "none" && style.visibility !== "hidden" && r.width > 0 && r.height > 0;
};

const IMAGE_TAKES: TakeSpec[] = [
	{ id: "take-a", kind: "image", name: "Take A", meta: "1024x1024", url: "/portrait.svg#a" },
	{ id: "take-b", kind: "image", name: "Take B", meta: "1024x1024", url: "/portrait.svg#b" },
	{ id: "take-c", kind: "image", name: "Take C", meta: "1024x1024", url: "/portrait.svg#c" },
];
const VIDEO_TAKES: TakeSpec[] = [
	{ id: "vid-a", kind: "video", name: "Clip A", meta: "1280x720 · 2s", url: "/landscape.mp4#a" },
	{ id: "vid-b", kind: "video", name: "Clip B", meta: "1280x720 · 2s", url: "/landscape.mp4#b" },
];
const AUDIO_TAKES: TakeSpec[] = [
	{ id: "aud-a", kind: "audio", name: "Voice A", meta: "10s", url: "/tone.wav#a" },
	{ id: "aud-b", kind: "audio", name: "Voice B", meta: "10s", url: "/tone.wav#b" },
];

(window as any).runLegacyAndCompareChecks = async () => {
	const checks: { name: string; pass: boolean; detail?: unknown }[] = [];
	const check = (name: string, pass: boolean, detail?: unknown) => {
		checks.push({ name, pass, detail });
	};

	// =========================================================================
	// 1. Legacy ToolLayout visual geometry, empty states, short height, & zoom
	// =========================================================================
	const matrixViewports: Array<[number, number, number]> = [
		[320, 600, 16],
		[400, 800, 16], // portrait narrow
		[719, 600, 16],
		[720, 600, 16],
		[721, 600, 16],
		[720, 1200, 16], // portrait wide
		[1179, 600, 16],
		[1180, 600, 16],
		[1181, 600, 16],
		[1200, 720, 16], // landscape stage
		[1902, 900, 16], // maximized
		[719, 421, 16],
		[719, 420, 16],
		[719, 419, 16], // short
		[719, 360, 16], // very short
		[721, 360, 16], // wide + short
		[1181, 360, 16], // stage + short
		[720, 600, 20], // 125% zoom
		[1180, 800, 20], // 125% zoom stage
		[1440, 900, 20], // 125% zoom
		[720, 600, 24], // 150% zoom
		[1180, 800, 24], // 150% zoom stage
		[1902, 900, 24], // 150% zoom maximized
	];

	for (const mode of ["empty-welcome", "empty-default", "populated", "custom-visible", "no-results"] as const) {
		root.render(<LegacyFixture key={`matrix-${mode}`} mode={mode} takes={mode === "populated" ? IMAGE_TAKES : []} />);
		await settle();
		for (const [w, h, fs] of matrixViewports) {
			await setViewport(w, h, fs);
			const tag = `legacy/${mode}/${w}x${h}@${fs}px`;
			const nodes = [...document.querySelectorAll<HTMLElement>("[data-tool-layout], [data-tool-form], [data-tool-footer], [data-tool-results], [data-tool-stage]")];
			const overflow = nodes
				.filter((n) => getComputedStyle(n).display !== "none" && n.scrollWidth > n.clientWidth + 1)
				.map((n) => ({ attr: n.outerHTML.slice(0, 120), scroll: n.scrollWidth, client: n.clientWidth }));
			check(`${tag}: no horizontal overflow`, overflow.length === 0, overflow);

			const action = rectOf("[data-fixture-action]")!;
			const bounds = rectOf("[data-tool-layout]")!;
			const hit = document.elementFromPoint(action.x + action.width / 2, action.y + action.height / 2);
			const reachable = action.height >= 24 && action.bottom <= bounds.bottom + 1 && action.y >= bounds.y - 1 && !!hit?.closest("[data-fixture-action]");
			check(`${tag}: Generate action reachable`, reachable, { action, bounds });

			const layoutEl = document.querySelector<HTMLElement>("[data-tool-layout]")!;
			const expectedWide = w >= 720 && mode !== "no-results";
			const expectedShort = h < 420;
			check(`${tag}: data-tool-layout matches`, layoutEl.getAttribute("data-tool-layout") === (expectedWide ? "wide" : "narrow"));
			check(`${tag}: data-tool-short matches`, layoutEl.hasAttribute("data-tool-short") === expectedShort);

			if (mode === "no-results") {
				const formRect = rectOf("[data-tool-form]")!;
				check(`${tag}: form spans full width without results`, Math.abs(formRect.width - w) <= 2, { formRect, w });
			} else if (expectedWide) {
				const formRect = rectOf("[data-tool-form]")!;
				const resultsRect = rectOf("[data-tool-results]")!;
				check(`${tag}: wide form sits left of results`, formRect.right <= resultsRect.x + 1, { formRect, resultsRect });
				if (mode === "populated" && w >= 1180) {
					const stageRect = rectOf("[data-tool-stage]")!;
					check(`${tag}: stage sits between form and results`, isVisible("[data-tool-stage]") && formRect.right <= stageRect.x + 1 && stageRect.right <= resultsRect.x + 1 && stageRect.width >= 80, { formRect, stageRect, resultsRect });
				} else {
					check(`${tag}: stage hidden when not staged`, !isVisible("[data-tool-stage]"));
				}
				if (mode === "empty-welcome") {
					check(`${tag}: emptyStage welcome visible in wide`, isVisible('[data-tool-results-empty="stage"]'));
				} else if (mode === "empty-default") {
					check(`${tag}: default No takes yet visible in wide`, isVisible('[data-tool-results-empty="default"]'));
				} else if (mode === "populated") {
					check(`${tag}: empty state hidden when populated`, !isVisible("[data-tool-results-empty]"));
				}
			} else {
				// narrow
				check(`${tag}: stage hidden in narrow`, !isVisible("[data-tool-stage]"));
				if (mode === "empty-welcome" || mode === "empty-default") {
					check(`${tag}: empty results drawer hidden in narrow`, !isVisible("[data-tool-results]"));
				} else if (mode === "custom-visible") {
					check(`${tag}: customResultsVisible shows results in narrow`, isVisible("[data-tool-results]"));
				} else if (mode === "populated") {
					check(`${tag}: populated results visible in narrow`, isVisible("[data-tool-results]"));
					const resRect = rectOf("[data-tool-results]")!;
					if (!expectedShort) {
						check(`${tag}: narrow results drawer capped at 50%`, resRect.height <= h * 0.5 + 2, { resRect, h });
						check(`${tag}: narrow heading visible when !short`, isVisible("[data-tool-results-heading]"));
					} else {
						check(`${tag}: narrow+short hides results heading`, !isVisible("[data-tool-results-heading]"));
					}
				}
			}
		}
	}

	// Tool window guard: inside [data-tool-window] at height < 420px, short must NOT activate
	root.render(<LegacyFixture key="tool-window-guard" mode="populated" takes={IMAGE_TAKES} inToolWindow />);
	await setViewport(600, 380, 16);
	check("legacy inside [data-tool-window] at 380px height keeps data-tool-short unset", !document.querySelector("[data-tool-layout]")?.hasAttribute("data-tool-short"));

	// =========================================================================
	// 2. Legacy ToolLayout resize survival: DOM identity, playback, chosen, focus (UIST-111-02)
	// =========================================================================
	await setViewport(719, 600, 16);
	root.render(<LegacyFixture key="legacy-survival" mode="populated" takes={IMAGE_TAKES} />);
	await settle();
	const legacyBefore = { ...counters };
	currentScope!.getState().choose("take-b");
	await settle();

	const promptEl = document.querySelector<HTMLTextAreaElement>("[data-fixture-prompt]")!;
	promptEl.focus();
	promptEl.setSelectionRange(10, 20);
	const initialPrompt = promptEl.value;

	const cardAudio = document.querySelector<HTMLAudioElement>('[data-fixture-media="take-b"]')!;
	cardAudio.muted = true;
	await cardAudio.play();
	await new Promise<void>((resolve) => {
		cardAudio.addEventListener("seeked", () => resolve(), { once: true });
		cardAudio.currentTime = 1.5;
	});
	await settle();
	let prevTime = cardAudio.currentTime;
	check("legacy baseline: playing before resize", !cardAudio.paused && prevTime >= 1.49 && currentScope!.getState().chosen === "take-b", { paused: cardAudio.paused, prevTime, chosen: currentScope!.getState().chosen });

	const survivalSteps: Array<[string, number, number, number]> = [
		["720 boundary", 720, 600, 16],
		["721 wide", 721, 600, 16],
		["1179 below stage", 1179, 600, 16],
		["1180 stage boundary", 1180, 600, 16],
		["1181 stage", 1181, 600, 16],
		["maximize 1902x900", 1902, 900, 16],
		["restore 719x600", 719, 600, 16],
		["421 above short", 719, 421, 16],
		["420 short boundary", 719, 420, 16],
		["419 short", 719, 419, 16],
		["360 very short", 719, 360, 16],
		["wide+short 721x360", 721, 360, 16],
		["stage+short 1181x360", 1181, 360, 16],
		["125% zoom 1280x800", 1280, 800, 20],
		["150% zoom 1280x800", 1280, 800, 24],
		["return 719x600", 719, 600, 16],
	];

	for (const [label, w, h, fs] of survivalSteps) {
		await setViewport(w, h, fs);
		const nowAudio = document.querySelector<HTMLAudioElement>('[data-fixture-media="take-b"]');
		const nowPrompt = document.querySelector<HTMLTextAreaElement>("[data-fixture-prompt]");
		const state = currentScope!.getState();
		const sameCardMedia = nowAudio === cardAudio;
		const samePrompt = nowPrompt === promptEl && document.activeElement === promptEl && promptEl.selectionStart === 10 && promptEl.selectionEnd === 20 && promptEl.value === initialPrompt;
		const playing = !!nowAudio && !nowAudio.paused && nowAudio.currentTime >= prevTime;
		const deltaMounts = counters.mounts - legacyBefore.mounts;
		const deltaUnmounts = counters.unmounts - legacyBefore.unmounts;
		check(`legacy survival [${label}]: sameCardMedia & 0 unmounts`, sameCardMedia && deltaMounts === 0 && deltaUnmounts === 0, { sameCardMedia, deltaMounts, deltaUnmounts });
		check(`legacy survival [${label}]: chosen="take-b" & playback continues`, state.chosen === "take-b" && playing, { chosen: state.chosen, paused: nowAudio?.paused, time: nowAudio?.currentTime, prevTime });
		check(`legacy survival [${label}]: form draft & cursor focus preserved`, samePrompt, { active: document.activeElement?.tagName, start: nowPrompt?.selectionStart, end: nowPrompt?.selectionEnd });
		if (nowAudio) prevTime = nowAudio.currentTime;
	}
	check("legacy survival: currentTime strictly advanced across resize cycle", cardAudio.currentTime > 1.7, { finalTime: cardAudio.currentTime });
	cardAudio.pause();

	// =========================================================================
	// 3. Adaptive ToolLayout control (voice & lipsync) across same boundaries
	// =========================================================================
	for (const adaptiveKind of ["voice", "lipsync"] as const) {
		await setViewport(719, 600, 16);
		root.render(<AdaptiveFixture key={`adaptive-${adaptiveKind}`} kind={adaptiveKind} takes={AUDIO_TAKES} />);
		await settle();
		const adaptiveBefore = { ...counters };
		currentScope!.getState().choose("aud-b");
		await settle();
		const media = document.querySelector<HTMLAudioElement>('[data-fixture-media="aud-b"]')!;
		media.muted = true;
		await media.play();
		await new Promise<void>((resolve) => {
			media.addEventListener("seeked", () => resolve(), { once: true });
			media.currentTime = 1.2;
		});
		await settle();
		let t0 = media.currentTime;
		for (const [w, h, fs] of [[721, 600, 16], [1181, 600, 16], [1902, 900, 16], [719, 419, 16], [1280, 800, 24], [719, 600, 16]] as const) {
			await setViewport(w, h, fs);
			const next = document.querySelector<HTMLAudioElement>('[data-fixture-media="aud-b"]');
			const deltaUnmounts = counters.unmounts - adaptiveBefore.unmounts;
			check(`adaptive/${adaptiveKind} [${w}x${h}@${fs}px]: survives resize`, next === media && deltaUnmounts === 0 && currentScope!.getState().chosen === "aud-b" && !media.paused && media.currentTime >= t0, { same: next === media, deltaUnmounts, chosen: currentScope!.getState().chosen, paused: media.paused, time: media.currentTime });
			t0 = media.currentTime;
		}
		check(`adaptive/${adaptiveKind}: currentTime strictly advanced`, media.currentTime > 1.35, { finalTime: media.currentTime });
		media.pause();
	}

	// =========================================================================
	// 4. GenStage 2-take compare lifecycle (UIST-111-01) in real React 19
	// =========================================================================
	await setViewport(1200, 600, 16);
	let liveTakes = IMAGE_TAKES.map((t) => ({ ...t }));
	root.render(<LegacyFixture key="compare-image" mode="populated" takes={liveTakes} />);
	await settle();
	const compareBefore = { ...counters };

	// 0 -> 1 -> 2 -> 3 -> 2
	check("compare image [0 selected]: single stage", !document.querySelector('[data-gen-stage="compare"]') && !!document.querySelector('[data-gen-stage="take-a"]'));

	currentScope!.getState().pick({ id: "take-a", how: "one" });
	await settle();
	check("compare image [1 selected]: single stage", !document.querySelector('[data-gen-stage="compare"]') && !!document.querySelector('[data-gen-stage="take-a"]'));

	currentScope!.getState().pick({ id: "take-b", how: "toggle" });
	await settle();
	check("compare image [2 selected]: compare renders 2 stages without crash", !document.querySelector("[data-fixture-crashed]") && !!document.querySelector('[data-gen-stage="compare"]') && document.querySelectorAll('[data-gen-stage="compare"] > [data-gen-stage]').length === 2);

	currentScope!.getState().pick({ id: "take-c", how: "toggle" });
	await settle();
	check("compare image [3 selected]: exits compare to single stage", !document.querySelector('[data-gen-stage="compare"]') && !!document.querySelector('[data-gen-stage="take-a"]'));

	currentScope!.getState().pick({ id: "take-c", how: "toggle" });
	await settle();
	check("compare image [back to 2 selected]: re-enters compare with 2 stages", !!document.querySelector('[data-gen-stage="compare"]') && document.querySelectorAll('[data-gen-stage="compare"] > [data-gen-stage]').length === 2);

	// Change chosen take while comparing
	currentScope!.getState().choose("take-b");
	await settle();
	check("compare image [change chosen]: stays in compare with chosen=take-b", currentScope!.getState().chosen === "take-b" && !!document.querySelector('[data-gen-stage="compare"]'));

	// Update metadata on a selected take (must NOT drop selection or exit compare!)
	liveTakes = liveTakes.map((t) => (t.id === "take-b" ? { ...t, name: "Take B · Refined", meta: "2048x2048 · updated" } : t));
	root.render(<LegacyFixture key="compare-image" mode="populated" takes={liveTakes} />);
	await settle();
	const compareText = document.querySelector('[data-gen-stage="compare"]')?.textContent ?? "";
	check("compare image [metadata update]: stays in compare with updated metadata and 0 unmounts", counters.unmounts - compareBefore.unmounts === 0 && currentScope!.getState().chosen === "take-b" && compareText.includes("Take B · Refined") && compareText.includes("2048x2048 · updated"), { deltaUnmounts: counters.unmounts - compareBefore.unmounts, selected: currentScope!.getState().selected, chosen: currentScope!.getState().chosen });

	// Resize while in compare mode across narrow/wide/stage & zoom
	for (const [w, h, fs] of [[719, 600, 16], [721, 600, 16], [1181, 600, 16], [1280, 800, 20], [1180, 800, 24], [1902, 900, 16], [719, 419, 16], [1200, 600, 16]] as const) {
		await setViewport(w, h, fs);
		const s = currentScope!.getState();
		const stageEl = document.querySelector<HTMLElement>("[data-tool-stage]")!;
		const stageOverflow = isVisible("[data-tool-stage]") && stageEl.scrollWidth > stageEl.clientWidth + 1;
		check(`compare image [resize ${w}x${h}@${fs}px]: preserves pair & no overflow`, counters.unmounts - compareBefore.unmounts === 0 && s.selected.length === 2 && !stageOverflow, { deltaUnmounts: counters.unmounts - compareBefore.unmounts, selected: s.selected, stageOverflow });
	}
	check("compare image [after resize]: 2 stages still visible", isVisible('[data-gen-stage="compare"]') && document.querySelectorAll('[data-gen-stage="compare"] > [data-gen-stage]').length === 2);

	// Delete one selected take (real unmount of take-a card)
	liveTakes = liveTakes.filter((t) => t.id !== "take-a");
	root.render(<LegacyFixture key="compare-image" mode="populated" takes={liveTakes} />);
	await settle();
	check("compare image [delete selected take]: drops cleanly to surviving take-b", counters.unmounts - compareBefore.unmounts === 1 && !document.querySelector('[data-gen-stage="compare"]') && !!document.querySelector('[data-gen-stage="take-b"]') && currentScope!.getState().selected.length === 1, { deltaUnmounts: counters.unmounts - compareBefore.unmounts, selected: currentScope!.getState().selected });

	// Video 2-take compare
	await setViewport(1200, 600, 16);
	root.render(<LegacyFixture key="compare-video" mode="populated" takes={VIDEO_TAKES} />);
	await settle();
	currentScope!.getState().pick({ id: "vid-a", how: "one" });
	currentScope!.getState().pick({ id: "vid-b", how: "toggle" });
	await settle();
	check("compare video [2 selected]: renders 2 video stages", !document.querySelector("[data-fixture-crashed]") && document.querySelectorAll('[data-gen-stage="compare"] video').length === 2);

	// Audio 2-take selection: must NOT crash and falls back to ChosenStage
	await setViewport(1200, 600, 16);
	root.render(<LegacyFixture key="compare-audio" mode="populated" takes={AUDIO_TAKES} />);
	await settle();
	currentScope!.getState().pick({ id: "aud-a", how: "one" });
	currentScope!.getState().pick({ id: "aud-b", how: "toggle" });
	await settle();
	check("compare audio [2 selected]: falls back gracefully to ChosenStage without crash", !document.querySelector("[data-fixture-crashed]") && !document.querySelector('[data-gen-stage="compare"]') && !!document.querySelector('[data-gen-stage="aud-a"]'));

	// =========================================================================
	// 5. Hidden GenStage must pause video & audio on resize < 1180px (no ghost audio!)
	// =========================================================================
	const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

	// 5a. Single video in GenStage: 1400x700 -> 846x600 (wide, hidden) -> 1400x700 (resumable)
	await setViewport(1400, 700, 16);
	root.render(<LegacyFixture key="ghost-video" mode="populated" takes={VIDEO_TAKES} />);
	await settle();
	const stageVideo = document.querySelector<HTMLVideoElement>("[data-tool-stage] video")!;
	stageVideo.muted = true;
	await stageVideo.play();
	await sleep(180);
	check("ghost-video: plays while stage is visible at 1400x700", !stageVideo.paused && stageVideo.currentTime > 0.05, { paused: stageVideo.paused, time: stageVideo.currentTime });
	await setViewport(846, 600, 16);
	const videoTimeAtHide = stageVideo.currentTime;
	const videoPausedOnHide = stageVideo.paused;
	await sleep(320);
	const videoTimeAfterWait = stageVideo.currentTime;
	check(
		"ghost-video: pauses immediately & stops advancing when stage hides at 846x600",
		!isVisible("[data-tool-stage]") && videoPausedOnHide && stageVideo.paused && Math.abs(videoTimeAfterWait - videoTimeAtHide) < 0.02,
		{ stageVisible: isVisible("[data-tool-stage]"), videoPausedOnHide, pausedNow: stageVideo.paused, videoTimeAtHide, videoTimeAfterWait },
	);
	await setViewport(1400, 700, 16);
	check("ghost-video: remains paused & playable on return to 1400x700", isVisible("[data-tool-stage]") && stageVideo.paused);
	await stageVideo.play();
	await sleep(120);
	check("ghost-video: resumes cleanly when user presses play at 1400x700", !stageVideo.paused && stageVideo.currentTime > videoTimeAfterWait);
	stageVideo.pause();

	// 5b. Compare 2 videos: both pause immediately when shrinking below 1180px
	currentScope!.getState().pick({ id: "vid-a", how: "one" });
	currentScope!.getState().pick({ id: "vid-b", how: "toggle" });
	await settle();
	const compareVideos = [...document.querySelectorAll<HTMLVideoElement>('[data-gen-stage="compare"] video')];
	for (const v of compareVideos) {
		v.muted = true;
		await v.play();
	}
	await sleep(120);
	await setViewport(846, 600, 16);
	const compareTimesBefore = compareVideos.map((v) => v.currentTime);
	await sleep(320);
	const compareTimesAfter = compareVideos.map((v) => v.currentTime);
	check(
		"ghost-compare-videos: both compare videos pause & freeze when stage hides at 846x600",
		compareVideos.length === 2 && compareVideos.every((v, i) => v.paused && Math.abs(compareTimesAfter[i] - compareTimesBefore[i]) < 0.02),
		{ paused: compareVideos.map((v) => v.paused), compareTimesBefore, compareTimesAfter },
	);

	// 5c. Audio in GenStage: 1400x700 -> 719x600 (narrow, hidden) pauses immediately
	await setViewport(1400, 700, 16);
	root.render(<LegacyFixture key="ghost-audio" mode="populated" takes={AUDIO_TAKES} />);
	await settle();
	const stageAudio = document.querySelector<HTMLAudioElement>("[data-tool-stage] audio")!;
	stageAudio.muted = true;
	await stageAudio.play();
	await sleep(180);
	check("ghost-audio: plays while stage is visible at 1400x700", !stageAudio.paused && stageAudio.currentTime > 0.05, { paused: stageAudio.paused, time: stageAudio.currentTime });
	await setViewport(719, 600, 16);
	const audioTimeAtHide = stageAudio.currentTime;
	const audioPausedOnHide = stageAudio.paused;
	await sleep(320);
	const audioTimeAfterWait = stageAudio.currentTime;
	check(
		"ghost-audio: pauses immediately & stops advancing when stage hides at 719x600",
		!isVisible("[data-tool-stage]") && audioPausedOnHide && stageAudio.paused && Math.abs(audioTimeAfterWait - audioTimeAtHide) < 0.02,
		{ audioPausedOnHide, pausedNow: stageAudio.paused, audioTimeAtHide, audioTimeAfterWait },
	);

	// 5d. Adaptive mode: transitioning resultsState populated -> empty hides stage & pauses stage audio
	await setViewport(1200, 600, 16);
	root.render(<AdaptiveFixture key="ghost-adaptive" kind="voice" takes={AUDIO_TAKES} />);
	await settle();
	const adaptiveStageAudio = document.querySelector<HTMLAudioElement>("[data-tool-stage] audio")!;
	adaptiveStageAudio.muted = true;
	await adaptiveStageAudio.play();
	await sleep(150);
	root.render(<AdaptiveFixture key="ghost-adaptive" kind="voice" takes={[]} />);
	await settle();
	check("ghost-adaptive: hides stage and leaves no playing hidden audio when takes clear", !isVisible("[data-tool-stage]") && (adaptiveStageAudio.paused || !adaptiveStageAudio.isConnected));

	// =========================================================================
	// 6. Narrow + short (719x380): scrollIntoView clears tall sticky footer (0px overlap) & hidden scrollbar
	// =========================================================================
	await setViewport(719, 380, 16);
	root.render(<LegacyFixture key="narrow-short-overlap" mode="populated" takes={IMAGE_TAKES} tallForm tallFooter />);
	await settle(6);
	const shortRoot = document.querySelector<HTMLElement>("[data-tool-layout]")!;
	const bottomField = document.querySelector<HTMLElement>("[data-fixture-bottom-field]")!;
	const shortFooter = document.querySelector<HTMLElement>("[data-tool-footer]")!;
	const shortAction = document.querySelector<HTMLElement>("[data-fixture-action]")!;
	bottomField.scrollIntoView({ block: "nearest", behavior: "auto" });
	await settle(4);
	const fieldRect = bottomField.getBoundingClientRect();
	const footerRect = shortFooter.getBoundingClientRect();
	const actionRect = shortAction.getBoundingClientRect();
	const rootRect = shortRoot.getBoundingClientRect();
	const overlapPx = Math.max(0, fieldRect.bottom - footerRect.top);
	const fieldHit = document.elementFromPoint(fieldRect.x + fieldRect.width / 2, fieldRect.y + fieldRect.height / 2);
	const actionHit = document.elementFromPoint(actionRect.x + actionRect.width / 2, actionRect.y + actionRect.height / 2);
	check(
		"narrow+short 719x380: scrollIntoView clears tall sticky footer with 0px overlap",
		overlapPx <= 0.5 && fieldRect.top >= rootRect.top - 1 && !!fieldHit?.closest("[data-fixture-bottom-field]"),
		{ overlapPx, fieldRect, footerRect, fieldHit: fieldHit?.outerHTML.slice(0, 120) },
	);
	check(
		"narrow+short 719x380: Generate action remains visible & clickable after scroll",
		actionRect.bottom <= rootRect.bottom + 1 && !!actionHit?.closest("[data-fixture-action]"),
		{ actionRect, rootRect },
	);
	check(
		"narrow+short 719x380: native scrollbar hidden (no white gutter)",
		getComputedStyle(shortRoot).scrollbarWidth === "none" && shortRoot.clientWidth === shortRoot.offsetWidth,
		{ scrollbarWidth: getComputedStyle(shortRoot).scrollbarWidth, clientWidth: shortRoot.clientWidth, offsetWidth: shortRoot.offsetWidth },
	);

	// =========================================================================
	// 7. Compare stage action buttons wrap cleanly at 1180x700 @ 150% zoom (no text bleed)
	// =========================================================================
	await setViewport(1180, 700, 24);
	root.render(<LegacyFixture key="compare-150-wrap" mode="populated" takes={IMAGE_TAKES} />);
	await settle();
	currentScope!.getState().pick({ id: "take-a", how: "one" });
	currentScope!.getState().pick({ id: "take-b", how: "toggle" });
	await settle();
	const stageCols = [...document.querySelectorAll<HTMLElement>('[data-gen-stage="compare"] > [data-gen-stage]')];
	const actionButtons = [...document.querySelectorAll<HTMLElement>('[data-gen-stage="compare"] [data-gen-stage-actions] > *')];
	const bleedingButtons = actionButtons
		.filter((btn) => {
			const col = btn.closest<HTMLElement>('[data-gen-stage]')!;
			const btnRect = btn.getBoundingClientRect();
			const colRect = col.getBoundingClientRect();
			return btn.scrollWidth > btn.clientWidth + 1 || btnRect.right > colRect.right + 1 || getComputedStyle(btn).whiteSpace !== "normal";
		})
		.map((btn) => ({ text: btn.textContent?.trim(), scrollWidth: btn.scrollWidth, clientWidth: btn.clientWidth, whiteSpace: getComputedStyle(btn).whiteSpace }));
	check(
		"compare 1180x700@150%: action buttons wrap cleanly with zero text bleed",
		stageCols.length === 2 && actionButtons.length >= 6 && bleedingButtons.length === 0,
		{ stageCols: stageCols.length, buttons: actionButtons.length, bleedingButtons },
	);

	check("zero console errors across entire suite", consoleErrors.length === 0, consoleErrors);
	check("zero uncaught page errors across entire suite", pageErrors.length === 0, pageErrors);

	return {
		pass: checks.filter((c) => c.pass).length,
		fail: checks.filter((c) => !c.pass).length,
		failures: checks.filter((c) => !c.pass),
		consoleErrors,
		pageErrors,
	};
};
