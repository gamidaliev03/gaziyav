import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
	type BrowserSession,
	findChromeExecutable,
	withBrowserFixture,
} from "@/components/ui/__tests__/_browser-harness";

const WEB_ROOT = path.resolve(import.meta.dir, "../../..");
const hasChrome = Boolean(findChromeExecutable());
const stubs: Record<string, string> = {
	"@/components/ui/icon": `export * from ${JSON.stringify(path.join(WEB_ROOT, "src/components/ui/icon.tsx"))};`,
	"@hugeicons/core-free-icons": `export * from ${JSON.stringify(Bun.resolveSync("@hugeicons/core-free-icons", WEB_ROOT))};`,
	"@/demo/flag":
		"export const DEMO = false; export const scopedStorageKey = (key) => key;",
	"@/components/ui/tooltip": "export const Hint = ({children}) => children;",
	"@/jobs/store":
		"export const jobCenter = { markSeen: () => {}, update: () => {} }; export const useJobsStore = Object.assign((s) => s({ jobs: [] }), { getState: () => ({ jobs: [] }) }); export const signalFor = () => null;",
	"@/editor/use-editor": `
    const editor = {
      project: { getActiveOrNull: () => ({ metadata: { id: "fixture" } }), getSessionRevision: () => 1, subscribe: () => () => {} },
      scenes: { getActiveSceneOrNull: () => ({ id: "scene" }), returnTo: () => true, subscribe: () => () => {} },
      playback: { getCurrentTime: () => 0 },
      diagnostics: { getActive: () => [] },
      timeline: { dragSource: { begin: () => {}, end: () => {} } }
    };
    export const useEditor = (select) => select ? select(editor) : editor;
  `,
	"@/core":
		"export const EditorCore = { getInstance: () => ({ project: { getActive: () => ({ metadata: { id: 'fixture' } }) } }) };",
	"@/silence/components/remove-pauses":
		"export const RemovePauses = () => null;",
	"@/transcribe/prefs":
		'export const loadLanguage = () => "auto"; export const loadWordsPerLine = () => 3; export const MAX_WORDS_PER_LINE = 6; export const saveLanguage = () => {}; export const saveWordsPerLine = () => {};',
	"@/transcribe/timeline":
		'export const selectedSpeechClip = () => ({ id: "voice" }); export const speechTargetLabel = () => "Interview with a long filename.mp4";',
	"@/transcribe/captions": `
    export const generateLocalCaptions = ({ signal, onStep }) => {
      window.__starts = (window.__starts || 0) + 1;
      window.__captionStage = onStep;
      return new Promise((resolve, reject) => {
        window.__finishCaption = () => resolve([{ text: "A caption", startTime: 0, duration: 1 }]);
        signal.addEventListener("abort", () => {
          window.__aborts = (window.__aborts || 0) + 1;
          reject(new DOMException("Cancelled", "AbortError"));
        }, { once: true });
      });
    };
  `,
	"@/media/mediabunny":
		"export const extractTimelineAudio = async () => new Blob();",
	"@/media/audio":
		"export const decodeAudioToFloat32 = async () => ({ samples: new Float32Array() });",
	"@/transcription/diagnostics":
		'export const TRANSCRIPTION_DIAGNOSTICS_SCOPE = "transcription";',
	"@/services/transcription/service":
		"export const transcriptionService = { transcribe: async () => ({ segments: [] }) };",
	"@/subtitles/translate":
		'export const TRANSLATE_LANGUAGES = ["English", "Russian", "Spanish"]; export const translateCaptionTrack = async () => 0;',
	"@/subtitles/insert":
		'export const insertCaptionChunksAsTextTrack = () => { window.__inserts = (window.__inserts || 0) + 1; return "track"; };',
	"../insert":
		'export const insertCaptionChunksAsTextTrack = () => { window.__inserts = (window.__inserts || 0) + 1; return "track"; };',
	"@/subtitles/chunk": "export const spreadPhraseWords = () => [];",
	"@/subtitles/styles":
		'export const getCaptionStyle = () => ({name: "Clean"}); export const useCaptionStyleStore = (s) => s({styleId: "clean"});',
	"./caption-styles":
		'export const TEMPLATE_GROUPS = [{key:"tpl-punchy", label:"Trending"}]; export const CaptionStyleGallery = () => null;',
	"../lyrics": `
    export const hasMusic = () => true;
    export const generateLyrics = ({ signal, onStep }) => {
      window.__lyricStarts = (window.__lyricStarts || 0) + 1;
      window.__lyricStage = onStep;
      return new Promise((resolve, reject) => {
        window.__finishLyric = () => resolve([{ text: "A lyric", startTime: 0, duration: 1 }]);
        signal.addEventListener("abort", () => {
          window.__lyricAborts = (window.__lyricAborts || 0) + 1;
          reject(new DOMException("Cancelled", "AbortError"));
        }, {once: true});
      });
    };
  `,
	"../inspector": "",
	"@/effects/components/tile-selection": "export const TileHint = () => null;",
	"@/wasm": "export const TICKS_PER_SECOND = 1000000;",
};
const productionSkin =
	fs.readFileSync(path.join(WEB_ROOT, "src/app/skin.css"), "utf8") +
	"\n" +
	fs.readFileSync(path.join(WEB_ROOT, "src/themes/themes.css"), "utf8");
const entry = `
  import React from "react";
  import { createRoot } from "react-dom/client";
  import { setLanguage } from "@/i18n";
  import { DEFAULT_STATE, themeCss } from "@/themes/engine";
  import { CaptionsTab } from "@/subtitles/components/captions-tab";
  import { TabBar, SubTabs } from "@/components/editor/panels/assets/tabbar";
  import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
  import { PanelSectionTabsContext } from "@/components/editor/panels/assets/views/base-panel";
  const style = document.createElement("style");
  style.textContent = ${JSON.stringify(productionSkin)} + themeCss(DEFAULT_STATE);
  document.head.append(style);
  document.documentElement.setAttribute("data-gz-theme", "minimal");
  document.documentElement.setAttribute("data-gz-material", "minimal");
  document.documentElement.setAttribute("data-gz-motion", "system");
  document.documentElement.style.width = "100vw";
  document.documentElement.style.height = "100vh";
  document.body.style.width = "100%";
  document.body.style.height = "100%";
  document.documentElement.classList.add("dark");
  setLanguage("ru");
  useAssetsPanelStore.setState({activeTab:"captions", sections:{captions:"auto"}});
  window.__setLanguage = setLanguage;
  createRoot(document.getElementById("root")).render(
    <div data-assets-panel className="panel bg-background relative flex h-full flex-col rounded-sm border overflow-hidden">
      <TabBar />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <PanelSectionTabsContext.Provider value={<SubTabs />}>
          <div className="relative min-h-0 flex-1 overflow-hidden"><CaptionsTab /></div>
        </PanelSectionTabsContext.Provider>
      </div>
    </div>
  );
  window.__ready = true;
`;
const metrics = `(() => {
  const form = document.querySelector("[data-captions-auto]") || document.querySelector("[data-captions-lyrics]");
  const footer = form.querySelector("[data-captions-footer]");
  const generate = footer.querySelector("[data-captions-generate], [data-lyrics-generate]");
  const cancel = footer.querySelector("[data-captions-cancel], [data-lyrics-cancel]");
  const rect = (node) => node ? (() => { const r = node.getBoundingClientRect(); return {left:r.left, top:r.top, right:r.right, bottom:r.bottom, width:r.width, height:r.height}; })() : null;
  const hit = (node) => { if (!node) return null; const r=node.getBoundingClientRect(); return node.contains(document.elementFromPoint(r.left+r.width/2, r.top+r.height/2)); };
  const status = form.querySelector("[data-captions-status]");
  return { form: rect(form), footer: rect(footer), generate: rect(generate), cancel: rect(cancel), generateText: generate.textContent.trim(), cancelHit: hit(cancel), formScroll: form.scrollWidth, formWidth: form.clientWidth, footerScroll: footer.scrollWidth, footerWidth: footer.clientWidth, status: status?.textContent.trim() ?? null, statusRect: rect(status), statusScroll: status?.scrollWidth ?? 0, statusWidth: status?.clientWidth ?? 0, statusRole: status?.getAttribute("role") ?? null, statusCount: form.querySelectorAll('[data-captions-status]').length, generateDisabled: generate.disabled, statusAnimation: status ? getComputedStyle(status).animationName : null, spinnerAnimation: status ? getComputedStyle(status.querySelector("svg")).animationName : null };
})()`;
type Bounds = {
	left: number;
	right: number;
	top: number;
	bottom: number;
	width: number;
	height: number;
};
type Metrics = {
	form: Bounds;
	footer: Bounds;
	generate: Bounds;
	cancel: Bounds | null;
	generateText: string;
	cancelHit: boolean | null;
	formScroll: number;
	formWidth: number;
	footerScroll: number;
	footerWidth: number;
	status: string | null;
	statusRect: Bounds | null;
	statusScroll: number;
	statusWidth: number;
	statusRole: string | null;
	statusCount: number;
	generateDisabled: boolean;
	statusAnimation: string | null;
	spinnerAnimation: string | null;
};

const fixture = {
	width: 360,
	height: 320,
	bodyHtml: '<div id="root" style="width:100%;height:100%"></div>',
	stubs,
	entrySource: entry,
};

async function click({
	session,
	selector,
}: {
	session: BrowserSession;
	selector: string;
}) {
	const point = await session.evaluate<{
		x: number;
		y: number;
		hit: boolean;
	}>(`(() => {
    const node=document.querySelector(${JSON.stringify(selector)});
    node.scrollIntoView({block:"nearest",inline:"nearest"});
    const r=node.getBoundingClientRect();
    const x=r.left+r.width/2, y=r.top+r.height/2;
    return {x,y,hit:node.contains(document.elementFromPoint(x,y))};
  })()`);
	expect(point.hit).toBe(true);
	await session.clickMouse(point.x, point.y);
	await session.wait(60);
}

async function record({
	session,
	name,
	value,
}: {
	session: BrowserSession;
	name: string;
	value: unknown;
}) {
	const dir = process.env.GZ_ASSETS_EVIDENCE_DIR;
	if (!dir) return;
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(
		path.join(dir, name + ".json"),
		JSON.stringify(value, null, 2),
	);
	fs.writeFileSync(
		path.join(dir, name + ".png"),
		Buffer.from(await session.captureScreenshot(), "base64"),
	);
}

function within({ bounds, parent }: { bounds: Bounds; parent: Bounds }) {
	expect(bounds.left).toBeGreaterThanOrEqual(parent.left - 1);
	expect(bounds.right).toBeLessThanOrEqual(parent.right + 1);
	expect(bounds.top).toBeGreaterThanOrEqual(parent.top - 1);
	expect(bounds.bottom).toBeLessThanOrEqual(parent.bottom + 1);
}

function checkRunning(result: Metrics) {
	expect(result.cancelHit).toBe(true);
	expect(result.formScroll).toBeLessThanOrEqual(result.formWidth + 1);
	expect(result.footerScroll).toBeLessThanOrEqual(result.footerWidth + 1);
	within({ bounds: result.footer, parent: result.form });
	within({ bounds: result.generate, parent: result.form });
	within({ bounds: result.cancel!, parent: result.form });
	expect(result.statusCount).toBe(1);
	expect(result.statusRole).toBe("status");
	expect(result.statusScroll).toBeLessThanOrEqual(result.statusWidth + 1);
	within({ bounds: result.statusRect!, parent: result.form });
	expect(result.generateDisabled).toBe(true);
}

describe("Captions progress keeps the next action reachable", () => {
	test.if(hasChrome)(
		"actual CaptionsTab keeps RU running status inside its narrow form",
		async () => {
			const result = await withBrowserFixture(fixture, async (session) => {
				await session.wait(160);
				const before = await session.evaluate<Metrics>(metrics);
				await record({
					session,
					name: "captions-360x320-ru-idle",
					value: before,
				});
				await session.evaluate(
					'document.querySelector("[data-captions-generate]").focus()',
				);
				await session.pressKey("Enter", "Enter", 13);
				await session.evaluate(
					'window.__captionStage("Downloading the speech model 67%")',
				);
				await session.wait(180);
				const running = await session.evaluate<Metrics>(metrics);
				await record({
					session,
					name: "captions-360x320-ru-running",
					value: {
						before,
						running,
					},
				});
				console.log("CAPTIONS_GEOMETRY " + JSON.stringify({ before, running }));
				return { before, running };
			});
			checkRunning(result.running);
			expect(result.running.generateText).toBe(result.before.generateText);
			expect(result.running.generate.width).toBeCloseTo(
				result.before.generate.width,
				1,
			);
			expect(result.running.generate.right).toBeCloseTo(
				result.before.generate.right,
				1,
			);
			expect(result.running.generate.bottom).toBeCloseTo(
				result.before.generate.bottom,
				1,
			);
			expect(result.running.status).toBe("Downloading the speech model 67%");
		},
		30_000,
	);

	test.if(hasChrome)(
		"Captions and lyrics stay contained through narrow/short/high-font RU and EN resize",
		async () => {
			await withBrowserFixture(fixture, async (session) => {
				await session.wait(120);
				for (const kind of ["captions", "lyrics"] as const) {
					if (kind === "lyrics")
						await click({ session, selector: '[data-nav-item="lyrics"]' });
					await click({
						session,
						selector:
							kind === "captions"
								? "[data-captions-generate]"
								: "[data-lyrics-generate]",
					});
					const stageHook =
						kind === "captions" ? "__captionStage" : "__lyricStage";
					for (const scenario of [
						{
							width: 320,
							height: 320,
							scale: 1,
							lang: "ru",
							dark: true,
							motion: "system",
						},
						{
							width: 360,
							height: 240,
							scale: 1,
							lang: "ru",
							dark: false,
							motion: "reduced",
						},
						{
							width: 420,
							height: 320,
							scale: 1.25,
							lang: "ru",
							dark: true,
							motion: "system",
						},
						{
							width: 320,
							height: 360,
							scale: 1.5,
							lang: "ru",
							dark: false,
							motion: "reduced",
						},
						{
							width: 720,
							height: 600,
							scale: 1,
							lang: "en",
							dark: false,
							motion: "system",
						},
						{
							width: 360,
							height: 320,
							scale: 1,
							lang: "en",
							dark: true,
							motion: "reduced",
						},
						{
							width: 360,
							height: 320,
							scale: 1,
							lang: "ru",
							dark: true,
							motion: "system",
						},
					]) {
						await session.resize(scenario.width, scenario.height);
						await session.evaluate(`(() => {
            document.documentElement.style.fontSize="${16 * scenario.scale}px";
            document.documentElement.classList.toggle("dark",${scenario.dark});
            document.documentElement.setAttribute("data-gz-motion",${JSON.stringify(scenario.motion)});
            window.__setLanguage(${JSON.stringify(scenario.lang)});
            window.${stageHook}("Extracting audio...");
          })()`);
						await session.wait(180);
						const state = await session.evaluate<Metrics>(metrics);
						const name = `${kind}-${scenario.width}x${scenario.height}-${scenario.lang}-${scenario.dark ? "dark" : "light"}-${Math.round(scenario.scale * 100)}`;
						await record({ session, name: name, value: state });
						console.log(
							"CAPTIONS_MATRIX " + name + " " + JSON.stringify(state),
						);
						checkRunning(state);
						expect(state.generateText).toBe(
							scenario.lang === "ru" ? "Сгенерировать" : "Generate",
						);
						expect(state.status).toBe(
							scenario.lang === "ru"
								? "Извлекаем звук…"
								: "Extracting audio...",
						);
						if (scenario.motion === "reduced") {
							expect(state.spinnerAnimation).toBe("none");
							expect(state.statusAnimation).toBe("none");
						}
					}
					await click({
						session,
						selector:
							kind === "captions"
								? "[data-captions-cancel]"
								: "[data-lyrics-cancel]",
					});
					const idle = await session.evaluate<Metrics>(metrics);
					expect(idle.status).toBeNull();
					expect(idle.generateDisabled).toBe(false);
				}
				expect(await session.evaluate("window.__aborts")).toBe(1);
				expect(await session.evaluate("window.__lyricAborts")).toBe(1);
				expect(await session.evaluate("window.__inserts || 0")).toBe(0);
			});
		},
		30_000,
	);

	test.if(hasChrome)(
		"keyboard cancel, second run and completion preserve settings and add once",
		async () => {
			await withBrowserFixture(fixture, async (session) => {
				await session.wait(120);
				await click({ session, selector: "[data-captions-replace]" });
				expect(
					await session.evaluate(
						'document.querySelector("[data-captions-replace]").getAttribute("aria-checked")',
					),
				).toBe("true");
				await session.evaluate(
					'document.querySelector("[data-captions-generate]").focus()',
				);
				await session.pressKey("Enter", "Enter", 13);
				await session.evaluate(
					'window.__captionStage("Extracting audio..."); document.querySelector("[data-captions-cancel]").focus()',
				);
				await session.pressKey("Tab", "Tab", 9);
				await session.evaluate(
					'document.querySelector("[data-captions-cancel]").focus()',
				);
				expect(
					await session.evaluate(
						'document.querySelector("[data-captions-cancel]").matches(":focus-visible")',
					),
				).toBe(true);
				await session.pressKey("Enter", "Enter", 13);
				expect(await session.evaluate("window.__aborts")).toBe(1);
				expect((await session.evaluate<Metrics>(metrics)).status).toBeNull();
				await click({ session, selector: "[data-captions-generate]" });
				await session.evaluate('window.__captionStage("Preparing audio...")');
				await session.wait(60);
				checkRunning(await session.evaluate<Metrics>(metrics));
				await session.evaluate("window.__finishCaption()");
				await session.wait(80);
				const finished = await session.evaluate<Metrics>(metrics);
				expect(finished.status).toBeNull();
				expect(finished.generateDisabled).toBe(false);
				expect(await session.evaluate("window.__starts")).toBe(2);
				expect(await session.evaluate("window.__inserts")).toBe(1);
				expect(
					await session.evaluate(
						'document.querySelector("[data-captions-replace]").getAttribute("aria-checked")',
					),
				).toBe("true");
				await record({
					session,
					name: "captions-finished-settings",
					value: finished,
				});
			});
		},
		30_000,
	);

	test.if(hasChrome)(
		"system motion preference reaches the status and its spinner",
		async () => {
			await withBrowserFixture(fixture, async (session) => {
				await session.wait(120);
				await click({ session, selector: "[data-captions-generate]" });
				await session.evaluate('window.__captionStage("Extracting audio...")');
				await session.wait(180);
				const state = await session.evaluate<Metrics>(metrics);
				const osReduced = await session.evaluate<boolean>(
					'window.matchMedia("(prefers-reduced-motion: reduce)").matches',
				);
				if (process.env.GZ_ASSETS_OS_REDUCED) expect(osReduced).toBe(true);
				checkRunning(state);
				expect(state.spinnerAnimation).toBe(osReduced ? "none" : "spin");
				expect(state.statusAnimation).toBe(osReduced ? "none" : "enter");
				await record({
					session,
					name: "captions-os-motion",
					value: { osReduced, state },
				});
			});
		},
		30_000,
	);

	test.if(hasChrome)(
		"a long unbroken status cannot widen the form or remove its actions",
		async () => {
			await withBrowserFixture(fixture, async (session) => {
				await session.wait(120);
				await click({ session, selector: "[data-captions-generate]" });
				await session.evaluate(
					'window.__captionStage("model-" + "x".repeat(180) + ".bin 67%")',
				);
				await session.wait(180);
				const long = await session.evaluate<Metrics>(metrics);
				await record({ session, name: "captions-long-stage", value: long });
				checkRunning(long);
				expect(long.statusRect!.height).toBeLessThanOrEqual(64);
				await click({ session, selector: "[data-captions-cancel]" });
				expect(await session.evaluate("window.__aborts")).toBe(1);
			});
		},
		30_000,
	);
});

test.if(hasChrome)("browser captions keep a WebKit download failure and retry visible in a 320 px phone sheet", async () => {
	await withBrowserFixture({
		width: 320,
		height: 568,
		bodyHtml: '<div id="root" style="position:absolute;right:0;bottom:65px;width:202px;height:164px"></div>',
		stubs: {
			...stubs,
			"@/demo/flag": "export const DEMO = true; export const scopedStorageKey = (key) => key;",
			"@/mobile/device-class": 'export const deviceClass = () => "phone";',
			"@/transcribe/captions": `
				import { speechDownloadError } from "@/transcribe/browser-model";
				export const generateLocalCaptions = async ({ language, maxWords }) => {
					window.__runs.push([language, maxWords]);
					if (window.__runs.length === 1) {
						await new Promise(done => setTimeout(done, 20));
						throw new Error(speechDownloadError("Load failed"));
					}
					window.__readyModel = "whisper-base";
					return [{text:"Привет",startTime:0,duration:1}];
				};
			`,
			"@/services/transcription/service": "export const transcriptionService = { get loadedModel() { return window.__readyModel; } };",
		},
		entrySource: `
			import React from "react";
			import {createRoot} from "react-dom/client";
			import {setLanguage} from "@/i18n";
			import {Captions} from "@/subtitles/components/assets-view";
			setLanguage("ru");
			window.__runs = [];
			document.documentElement.classList.add("dark");
			const style = document.createElement("style");
			style.textContent = "[data-captions-generate], [data-captions-language] { min-height: 44px }";
			document.head.append(style);
			createRoot(document.getElementById("root")).render(<Captions/>);
			window.__ready = true;
		`,
	}, async session => {
		await session.wait(130);
		const inspect = () => session.evaluate<{ message: string; clipped: boolean; hits: boolean; button: string; checked: string; languageVisible: boolean; focused: boolean; alert: boolean; describedBy: string | null }>(`(() => {
			const footer = document.querySelector("[data-captions-footer]");
			const button = footer.querySelector("[data-captions-generate]");
			const note = footer.querySelector("[data-caption-error], [data-caption-download]");
			const r = button.getBoundingClientRect();
			return {
				message: note?.textContent ?? "",
				describedBy: button.getAttribute("aria-describedby"),
				alert: note?.getAttribute("role") === "alert",
				focused: document.activeElement === button,
				languageVisible: document.querySelector("[data-captions-language]").getBoundingClientRect().bottom <= footer.getBoundingClientRect().top,
				clipped: note && (note.scrollHeight > note.clientHeight || note.scrollWidth > note.clientWidth),
				hits: button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)),
				button: button.textContent,
				checked: footer.querySelector("[data-captions-replace]").getAttribute("aria-checked")
			};
		})()`);
		const initial = await inspect();
		await record({ session, name: "speech-phone-ready", value: initial });
		expect(initial.message).toContain("144 МБ");
		expect(initial.message).toContain("устройстве");
		expect(initial.clipped).toBe(false);
		expect(initial.languageVisible).toBe(true);
		await click({ session, selector: "[data-captions-replace]" });
		await click({ session, selector: "[data-captions-generate]" });
		const failed = await inspect();
		await record({ session, name: "speech-phone-offline", value: failed });
		expect(failed.message).toContain("Проверьте интернет");
		expect(failed.button).toBe("Повторить");
		expect(failed.hits).toBe(true);
		expect(failed.clipped).toBe(false);
		expect(failed.checked).toBe("true");
		expect(failed.alert).toBe(true);
		expect(failed.describedBy).toBe("caption-model-notice");
		expect(failed.focused).toBe(true);
		expect(failed.languageVisible).toBe(true);
		await session.pressKey("Enter", "Enter", 13);
		await session.wait(90);
		expect(await session.evaluate("window.__runs")).toEqual([["auto", 3], ["auto", 3]]);
		expect(await session.evaluate("window.__inserts")).toBe(1);
		const done = await inspect();
		expect(done.message).toBe("");
		expect(done.checked).toBe("true");
	});
}, 30_000);
