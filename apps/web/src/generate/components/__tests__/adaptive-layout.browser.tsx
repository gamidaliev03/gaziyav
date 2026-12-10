// Mounted layout contract, with synthetic fields/media and no service calls.
// The layout, CSS, ResizeObserver, stage registration and stage media are production code.
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ToolFormGrid, ToolLayout } from "../tool-layout";
import { useStageItem } from "../gen-stage";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";

type State = "idle" | "draft" | "running" | "result" | "error";
type Config = { kind: "voice" | "lipsync"; state: State; lang: "en" | "ru"; width: number; height: number; fontSize?: number };
const host = document.getElementById("root")!;
const root = createRoot(host);
const counters = { resultMounts: 0, resultUnmounts: 0 };
const words = "A deliberate draft. Проверяем курсор, выбор голоса и сохранение текста. ".repeat(24);

function Result({ present }: { present: boolean }) {
	useEffect(() => {
		counters.resultMounts++;
		return () => { counters.resultUnmounts++; };
	}, []);
	useStageItem(present ? { id: "fixture-take", kind: "audio", url: "/tone.wav", name: "Synthetic take", meta: "Fixture", peaks: "", take: () => Promise.reject(new Error("No handover in fixture")), onAdd: () => {}, onReveal: () => {}, download: { url: "/tone.wav", name: "tone.wav" } } : null);
	return present ? <div data-gen-card data-fixture-result className="p-3">
		<audio data-fixture-card-audio src="/tone.wav" controls preload="auto" />
		<Button data-fixture-add type="button">Add to timeline · Добавить на таймлайн</Button>
	</div> : null;
}

function Fixture({ config }: { config: Config }) {
	const { kind, state, lang } = config;
	const ru = lang === "ru";
	const [draft, setDraft] = useState(words);
	const [voice, setVoice] = useState("voice-two");
	const running = state === "running";
	const input = <div data-voice-editor={kind === "voice" ? "" : undefined} data-lipsync-input={kind === "lipsync" ? "" : undefined}>
		{kind === "lipsync" && <div className="flex gap-2"><Button type="button">{ru ? "Текст" : "Words"}</Button><Button type="button">{ru ? "Запись" : "Recording"}</Button></div>}
		<Textarea data-fixture-input data-generate-prompt={kind === "voice" ? "voice" : undefined} data-lipsync-text={kind === "lipsync" ? "" : undefined} value={draft} onChange={(event) => setDraft(event.target.value)} aria-label={ru ? "Текст озвучки" : "Voice-over text"} />
		<div className="flex flex-wrap justify-between gap-2 text-xs"><button type="button">{ru ? "Сбросить форму" : "Reset form"}</button><span>{draft.length} {ru ? "символов" : "characters"}</span></div>
	</div>;
	const controls = <>
		<label className="flex min-w-0 flex-col gap-1 text-xs">{ru ? "Модель озвучки" : "Voice model"}<select className="h-8 min-w-0 w-full"><option>Qwen3 TTS · Modal</option></select></label>
		<div data-voice-style-row className="flex min-w-0 gap-2"><input className="h-8 min-w-0 flex-1 border px-2" placeholder={ru ? "Необязательный стиль: спокойно, с волнением, шёпотом" : "Style: calm, excited, whisper"} /><Button className="h-8" type="button">{ru ? "Написать с Gaziyav AI" : "Write with Gaziyav AI"}</Button></div>
		<label className="flex min-w-0 flex-col gap-1 text-xs">{ru ? "Голос" : "Voice"}<select data-fixture-voice className="h-8 min-w-0 w-full" value={voice} onChange={(event) => setVoice(event.target.value)}><option value="voice-one">Ryan</option><option value="voice-two">Long selected voice · Выбранный голос</option></select></label>
		<label className="flex min-w-0 flex-col gap-1 text-xs">{ru ? "Язык" : "Language"}<select className="h-8 min-w-0 w-full"><option>{ru ? "Автоматически — язык текста" : "Automatic — text language"}</option></select></label>
		{kind === "lipsync" && <><button className="text-left text-xs" type="button">{ru ? "Меньше настроек" : "Fewer settings"}</button><label className="flex min-w-0 flex-col gap-1 text-xs">{ru ? "Куда поместить результат" : "Result destination"}<select className="h-8 min-w-0 w-full"><option>{ru ? "Вставить и сдвинуть следующие клипы" : "Insert and shift following clips"}</option></select></label><p className="text-xs">{ru ? "Длина клипа подстраивается под голос; следующие фрагменты смещаются." : "The clip follows the voice; later clips move with it."}</p></>}
	</>;
	const source = kind === "lipsync" ? <>
		<div className="bg-card flex min-w-0 items-center gap-2.5 rounded-lg border p-2" data-testid="clip-card">
			<div className="w-24 shrink-0" data-lipsync-clip-preview><video data-testid="clip-preview" src="/portrait.mp4" poster="/portrait.svg" className="aspect-video h-auto w-full object-contain" controls preload="metadata" /></div>
			<div className="flex min-w-0 flex-1 flex-col"><span className="truncate text-xs">Synthetic portrait clip · Синтетический исходник</span><span className="text-xs">0:00–0:06 · Whole clip</span></div>
		</div><select className="h-8 min-w-0 w-full"><option>{ru ? "Исходное видео для синхронизации губ" : "Source video for lipsync"}</option></select>
	</> : undefined;
	return <ToolLayout adaptive={kind} resultsState={state === "result" ? "populated" : "empty"}
		form={<ToolFormGrid kind={kind} source={source} input={input} controls={controls} status={state === "error" ? <div role="alert" className="rounded border p-2 text-sm"><p>{ru ? "Не удалось обработать запись. Проверьте исходный файл и повторите попытку." : "The recording could not be prepared. Check the source and try again."}</p><Button data-fixture-retry type="button">{ru ? "Повторить" : "Retry"}</Button></div> : undefined} />}
		results={<Result present={state === "result"} />}
		foot={<div className="bg-background flex flex-col gap-2 border-t p-2" data-voice-create={kind === "voice" ? "" : undefined} data-lipsync-footer={kind === "lipsync" ? "" : undefined}>{running && <p className="text-xs">{ru ? "Подготовка дорожки — шаг 2 из 4" : "Preparing the track — step 2 of 4"}</p>}<Button data-fixture-action type="button">{running ? (ru ? "Остановить" : "Stop") : (ru ? "Создать · предварительная стоимость $0,08" : "Create · estimated cost $0.08")}</Button></div>}
	/>;
}

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
async function settle() { await frame(); await frame(); await frame(); }
async function render(config: Config) {
	(window as any).fixtureLang = config.lang;
	document.documentElement.style.fontSize = `${config.fontSize ?? 16}px`;
	host.style.width = `${config.width}px`;
	host.style.height = `${config.height}px`;
	root.render(<Fixture key={config.kind} config={config} />);
	await settle();
}
const rect = (selector: string) => {
	const r = document.querySelector(selector)!.getBoundingClientRect();
	return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
};

(window as any).renderAdaptiveFixture = render;
(window as any).runAdaptiveChecks = async () => {
	const checks: { name: string; pass: boolean; detail?: unknown }[] = [];
	const matrix: unknown[] = [];
	const check = (name: string, pass: boolean, detail?: unknown) => { checks.push({ name, pass, detail }); };
	const widths = [320, 719, 720, 721, 1119, 1120, 1121, 1179, 1180, 1181, 1400, 1902];
	for (const kind of ["voice", "lipsync"] as const) {
		for (const lang of ["en", "ru"] as const) {
			for (const height of [360, 600] as const) {
				for (const state of ["idle", "draft", "running", "result", "error"] as const) {
					for (const width of widths) {
						const config = { kind, lang, height, state, width };
						await render(config);
						const nodes = [...document.querySelectorAll<HTMLElement>("[data-tool-layout], [data-tool-form], [data-tool-composer], [data-tool-controls], [data-tool-footer], [data-tool-results-region]")];
						const overflow = nodes.filter((node) => node.scrollWidth > node.clientWidth + 1).map((node) => ({ tag: node.outerHTML.slice(0, 150), scroll: node.scrollWidth, client: node.clientWidth }));
						const action = rect("[data-fixture-action]");
						const bounds = rect("[data-tool-layout]");
						const hit = document.elementFromPoint(action.x + action.width / 2, action.y + action.height / 2);
						const reached = action.height >= 24 && action.bottom <= bounds.bottom + 1 && action.y >= bounds.y && !!hit?.closest("[data-fixture-action]");
						const name = `${kind}/${lang}/${state}/${width}x${height}`;
						check(`${name}: no horizontal overflow`, overflow.length === 0, overflow);
						check(`${name}: run/stop reachable`, reached, { action, bounds });
						matrix.push({ ...config, mode: document.querySelector("[data-tool-mode]")?.getAttribute("data-tool-mode"), input: rect("[data-fixture-input]"), source: kind === "lipsync" ? rect("[data-testid=clip-preview]") : null, action, overflow });
					}
				}
			}
		}
		const base: Config = { kind, lang: "ru", height: 600, state: "draft", width: 719 };
		await render(base);
		const input = document.querySelector<HTMLTextAreaElement>("[data-fixture-input]")!;
		input.focus(); input.setSelectionRange(17, 47);
		const draft = input.value;
		const before = { ...counters };
		for (const width of [721, 1181, 719]) {
			await render({ ...base, width });
			check(`${kind}: same input/focus/selection at ${width}`, document.querySelector("[data-fixture-input]") === input && document.activeElement === input && input.selectionStart === 17 && input.selectionEnd === 47 && input.value === draft && document.querySelector<HTMLSelectElement>("[data-fixture-voice]")?.value === "voice-two");
		}
		await render({ ...base, state: "result", width: 1181 });
		check(`${kind}: first take preserves input focus/selection`, document.querySelector("[data-fixture-input]") === input && document.activeElement === input && input.selectionStart === 17 && input.selectionEnd === 47);
		const media = document.querySelector<HTMLAudioElement>("[data-tool-stage] audio")!;
		const card = document.querySelector<HTMLAudioElement>("[data-fixture-card-audio]")!;
		media.muted = true;
		await media.play();
		await new Promise<void>((resolve) => {
			media.addEventListener("seeked", () => resolve(), { once: true });
			media.currentTime = 0.5;
		});
		await settle();
		check(`${kind}: audio playing before resize`, !media.paused && media.currentTime >= 0.49, { paused: media.paused, time: media.currentTime, ready: media.readyState, seeking: media.seeking, duration: media.duration });
		for (const width of [1179, 720, 719, 1180, 1902, 719]) {
			await render({ ...base, state: "result", width });
			check(`${kind}: preview/card nodes and playback survive ${width}`, document.querySelector("[data-tool-stage] audio") === media && document.querySelector("[data-fixture-card-audio]") === card && !media.paused && media.currentTime >= 0.49 && card.paused, { sameMedia: document.querySelector("[data-tool-stage] audio") === media, sameCard: document.querySelector("[data-fixture-card-audio]") === card, paused: media.paused, time: media.currentTime, ready: media.readyState, seeking: media.seeking, duration: media.duration, cardPaused: card.paused });
			const stageMedia = document.querySelector("[data-tool-stage] [data-gen-stage] > div")!.getBoundingClientRect();
			check(`${kind}: useful selected preview at ${width}`, stageMedia.height >= 64, { width: stageMedia.width, height: stageMedia.height });
		}
		media.pause();
		const lastAction = document.querySelector<HTMLElement>("[data-tool-stage] [data-gen-stage-actions] > :last-child")!;
		lastAction.focus(); await settle();
		const actionRect = lastAction.getBoundingClientRect();
		check(`${kind}: stage actions remain reachable after short/narrow reflow`, lastAction.contains(document.elementFromPoint(actionRect.x + actionRect.width / 2, actionRect.y + actionRect.height / 2)), { rect: { x: actionRect.x, y: actionRect.y, width: actionRect.width, height: actionRect.height } });
		check(`${kind}: no result registration/unmount cycle`, counters.resultMounts === before.resultMounts && counters.resultUnmounts === before.resultUnmounts, { before, after: { ...counters } });
	}
	await render({ kind: "voice", state: "idle", lang: "en", width: 719, height: 900 });
	const small = rect("[data-fixture-input]");
	await render({ kind: "voice", state: "idle", lang: "en", width: 1902, height: 900 });
	const large = rect("[data-fixture-input]");
	const empty = rect("[data-tool-results-region]");
	check("Voice idle: widening does not shrink the editor", large.width >= small.width, { small, large });
	check("Voice idle: long text uses tall window", large.height > 384, large);
	check("Voice idle: empty history stays compact", empty.height <= 56, empty);
	check("Voice idle: text has a bounded useful line length", large.width < 1100 && large.width > 700, large);
	const controls = rect("[data-tool-controls]");
	check("Voice idle: settings are beside the authoring column", controls.x >= large.right, { large, controls });
	await render({ kind: "lipsync", state: "idle", lang: "ru", width: 1902, height: 600 });
	const source = rect("[data-tool-source]"), script = rect("[data-tool-input]"), settings = rect("[data-tool-controls]");
	check("Lipsync idle: source, script and settings use three useful columns", source.right <= script.x && script.right <= settings.x, { source, script, settings });
	const clip = document.querySelector<HTMLVideoElement>("[data-testid=clip-preview]")!;
	check("Lipsync wide: source preview is useful and preserves proportions", clip.getBoundingClientRect().height >= 160 && getComputedStyle(clip).objectFit === "contain", { rect: rect("[data-testid=clip-preview]"), fit: getComputedStyle(clip).objectFit });
	check("Lipsync source has portrait metadata", clip.videoWidth === 36 && clip.videoHeight === 64, { width: clip.videoWidth, height: clip.videoHeight });
	await new Promise<void>((resolve, reject) => {
		clip.addEventListener("loadedmetadata", () => resolve(), { once: true });
		clip.addEventListener("error", () => reject(new Error("Synthetic landscape clip failed")), { once: true });
		clip.src = "/landscape.mp4";
	});
	check("Lipsync source retains landscape proportions", clip.videoWidth === 128 && clip.videoHeight === 72 && getComputedStyle(clip).objectFit === "contain", { width: clip.videoWidth, height: clip.videoHeight });

	// Scaled UI text (125% = 20px, 150% = 24px): container queries must use rem so multi-column
	// grids never activate when rem-sized tracks + gaps + padding exceed the container width.
	const scaledCases: Array<{ scale: "125%" | "150%"; fontSize: number; viewports: Array<[number, number]> }> = [
		{ scale: "125%", fontSize: 20, viewports: [[899, 800], [900, 800], [1182, 800], [1200, 800], [1280, 800], [1400, 800], [1440, 900], [1474, 900], [1475, 900], [1902, 900]] },
		{ scale: "150%", fontSize: 24, viewports: [[720, 600], [1079, 800], [1080, 800], [1200, 800], [1280, 800], [1422, 900], [1440, 900], [1679, 900], [1680, 900], [1769, 900], [1770, 900], [1902, 900]] },
	];
	for (const { scale, fontSize, viewports } of scaledCases) {
		for (const kind of ["voice", "lipsync"] as const) {
			for (const lang of ["en", "ru"] as const) {
				for (const state of ["draft", "result"] as const) {
					for (const [width, height] of viewports) {
						await render({ kind, lang, state, width, height, fontSize });
						const form = document.querySelector<HTMLElement>("[data-tool-form]")!;
						const composer = document.querySelector<HTMLElement>("[data-tool-composer]")!;
						const nodes = [...document.querySelectorAll<HTMLElement>("[data-tool-layout], [data-tool-form], [data-tool-composer], [data-tool-controls], [data-tool-footer], [data-tool-results-region]")];
						const strictOverflow = [form, composer]
							.filter((node) => node.scrollWidth > node.clientWidth)
							.map((node) => ({ attr: node.hasAttribute("data-tool-form") ? "data-tool-form" : "data-tool-composer", scroll: node.scrollWidth, client: node.clientWidth }));
						const anyOverflow = nodes
							.filter((node) => node.scrollWidth > node.clientWidth + 1)
							.map((node) => ({ tag: node.outerHTML.slice(0, 150), scroll: node.scrollWidth, client: node.clientWidth }));
						const action = rect("[data-fixture-action]");
						const bounds = rect("[data-tool-layout]");
						const hit = document.elementFromPoint(action.x + action.width / 2, action.y + action.height / 2);
						const reached = action.height >= 24 && action.bottom <= bounds.bottom + 1 && action.y >= bounds.y && !!hit?.closest("[data-fixture-action]");
						const name = `${kind}/${lang}/${state}/${width}x${height}@${scale}`;
						check(`${name}: form & composer scrollWidth <= clientWidth`, strictOverflow.length === 0, strictOverflow);
						check(`${name}: no horizontal overflow`, anyOverflow.length === 0, anyOverflow);
						check(`${name}: run/stop reachable`, reached, { action, bounds });
						matrix.push({ kind, lang, state, width, height, fontSize, scale, mode: document.querySelector("[data-tool-mode]")?.getAttribute("data-tool-mode"), overflow: strictOverflow });
					}
				}
			}
		}
	}

	// Positive & negative layout checks at 125% and 150% scale:
	// 1280x800 @ 150% is 53.33rem (>= 45rem, < 73.75rem): Lipsync stays 2-column (source & controls left of input).
	await render({ kind: "lipsync", state: "draft", lang: "en", width: 1280, height: 800, fontSize: 24 });
	const lip150Source = rect("[data-tool-source]"), lip150Script = rect("[data-tool-input]"), lip150Settings = rect("[data-tool-controls]");
	check("Lipsync 1280x800@150%: stays 2-column instead of overflowing 3-column", lip150Source.right <= lip150Script.x + 1 && lip150Settings.right <= lip150Script.x + 1 && lip150Settings.y >= lip150Source.bottom - 1, { lip150Source, lip150Script, lip150Settings });
	// 1902x900 @ 150% is 79.25rem (>= 73.75rem): Lipsync cleanly promotes to 3-column with no overflow.
	await render({ kind: "lipsync", state: "draft", lang: "ru", width: 1902, height: 900, fontSize: 24 });
	const lip150WideSource = rect("[data-tool-source]"), lip150WideScript = rect("[data-tool-input]"), lip150WideSettings = rect("[data-tool-controls]");
	check("Lipsync 1902x900@150%: promotes to 3-column when rem budget fits", lip150WideSource.right <= lip150WideScript.x + 1 && lip150WideScript.right <= lip150WideSettings.x + 1, { lip150WideSource, lip150WideScript, lip150WideSettings });
	// 1440x900 @ 125% is 72rem (>= 70rem): Voice promotes to 2-column; 1440x900 @ 150% is 60rem (< 70rem): Voice stays 1-column.
	await render({ kind: "voice", state: "draft", lang: "ru", width: 1440, height: 900, fontSize: 20 });
	const voice125Input = rect("[data-tool-input]"), voice125Controls = rect("[data-tool-controls]");
	check("Voice 1440x900@125%: promotes to 2-column when rem budget fits", voice125Controls.x >= voice125Input.right - 1, { voice125Input, voice125Controls });
	await render({ kind: "voice", state: "draft", lang: "ru", width: 1440, height: 900, fontSize: 24 });
	const voice150Input = rect("[data-tool-input]"), voice150Controls = rect("[data-tool-controls]");
	check("Voice 1440x900@150%: stays 1-column below 70rem", voice150Controls.y >= voice150Input.bottom - 1, { voice150Input, voice150Controls });

	await render({ kind: "voice", state: "idle", lang: "en", width: 1902, height: 900, fontSize: 16 });
	(window as any).adaptiveResults = { checks, matrix, pass: checks.filter((c) => c.pass).length, fail: checks.filter((c) => !c.pass).length };
	return (window as any).adaptiveResults;
};
