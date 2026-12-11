import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
	type BrowserSession,
	findChromeExecutable,
	withBrowserFixture,
} from "@/components/ui/__tests__/_browser-harness";
import { DEFAULT_STATE, themeCss } from "@/themes/engine";
import { activityFixture119 } from "./_activity-fixture-119";

const WEB_ROOT = path.resolve(import.meta.dir, "../../..");
const fullSkin = ["src/app/skin.css", "src/themes/themes.css"]
	.map((name) => fs.readFileSync(path.join(WEB_ROOT, name), "utf8"))
	.join("\n");
const fixture = {
	width: 320,
	height: 240,
	stubs: activityFixture119.stubs,
	bodyHtml: `<style>${fullSkin}\n${themeCss(DEFAULT_STATE)}</style><div id="root"></div>`,
	entrySource: `
    import React from "react";
    import { createRoot } from "react-dom/client";
    import { JobsChip } from "@/jobs/components/jobs-chip";
    import { jobCenter, useJobsStore } from "@/jobs/store";
    import { setLanguage, useLang } from "@/i18n";
    window.__errors=[];window.__calls=[];
    window.addEventListener("error",e=>window.__errors.push(e.message));
    window.addEventListener("unhandledrejection",e=>window.__errors.push(String(e.reason)));
    document.documentElement.classList.add("dark");
    document.documentElement.dataset.gzTheme="minimal";
    document.documentElement.dataset.gzMaterial="minimal";
    document.documentElement.dataset.gzMotion="reduced";
    document.documentElement.style.width="100vw";
    document.documentElement.style.height="100vh";
    document.body.style.width="100%"; document.body.style.height="100%";
    window.__lang=(lang)=>{setLanguage(lang);useLang.setState({lang,choice:lang,code:lang});};
    window.__lang("ru");
    const title="Презентация_клиенту_итоговый_монтаж_финальная_версия_2026_очень_длинное_название_";
    const base={kind:"export",title,status:"running",startedAt:Date.now()-12000,seen:true};
    const run=(id)=>({...base,id,stage:"Rendering frames",progress:0.38,cancel:()=>window.__calls.push({kind:"cancel",id})});
    const failed=(id)=>({...base,id,status:"error",message:"Couldn't export "+title+id+".mp4",
      retry:()=>window.__calls.push({kind:"retry",id,existed:useJobsStore.getState().jobs.some(j=>j.id===id)})});
    window.__seed=(target="cancel")=> {
      window.__calls=[];
      const jobs=[
        {...base,id:"browser",status:"done",verification:"written-unchecked",progress:1,message:"Download started for "+title+".mp4",messageDetail:"2 MB",endedAt:Date.now()},
        {...base,id:"verified",status:"done",verification:"verified",progress:1,message:title+".mp4",endedAt:Date.now(),reveal:()=>window.__calls.push({kind:"reveal",id:"verified"})},
        {...base,id:"verifying",stage:"Checking the file",verification:"verifying",progress:1},
        {...base,id:"inconclusive",status:"done",verification:"inconclusive",runId:"proof-run",message:"Saved (not verified)",retryLabel:"Retry verification",endedAt:Date.now(),
          retry:()=>{window.__calls.push({kind:"retry",id:"inconclusive",existed:useJobsStore.getState().jobs.some(j=>j.id==="inconclusive")});jobCenter.update("inconclusive",{status:"running",verification:"verifying",stage:"Checking the file"});}},
        failed("failed-neighbor"),
        ...Array.from({length:12},(_,i)=>run("run-"+i)),
        target==="cancel" ? run("target-last") : failed("target-last"),
      ];
      useJobsStore.setState({jobs});
    };
    window.__mutate=()=> {
      jobCenter.start(run("arrived-one"));
      jobCenter.start(failed("arrived-error"));
      jobCenter.remove("run-4");
      jobCenter.update("run-7",{stage:"Encoding frames",progress:0.76});
    };
    window.__removeAll=()=>{for(const j of useJobsStore.getState().jobs)jobCenter.remove(j.id);};
    window.__jobIds=()=>useJobsStore.getState().jobs.map(j=>j.id);
    window.__seed();
    createRoot(document.getElementById("root")).render(<main style={{position:"fixed",top:16,left:16,right:16,display:"flex",justifyContent:"flex-end"}}><JobsChip/></main>);
    window.__ready=true;
  `,
};

type Bounds = {
	left: number;
	right: number;
	top: number;
	bottom: number;
	width: number;
	height: number;
};
type Measure = {
	popup: Bounds;
	list: Bounds;
	header: Bounds;
	target: Bounds | null;
	hit: boolean | null;
	scrollTop: number;
	scrollHeight: number;
	clientHeight: number;
	scrollWidth: number;
	clientWidth: number;
	activeId: string | null;
	focusVisible: boolean;
	errors: string[];
};

const measure = `(() => {
  const popup=document.querySelector("[data-gz-surface=popover]");
  const header=popup.firstElementChild, list=popup.lastElementChild;
  const target=document.querySelector('[data-job="target-last"] [data-job-retry]') || document.querySelector('[data-job="target-last"] [data-job-close]');
  const rect=(n)=>{if(!n)return null;const r=n.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};
  const r=target?.getBoundingClientRect();
  return {popup:rect(popup),list:rect(list),header:rect(header),target:rect(target),hit:target ? target.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)) : null,scrollTop:list.scrollTop,scrollHeight:list.scrollHeight,clientHeight:list.clientHeight,scrollWidth:popup.scrollWidth,clientWidth:popup.clientWidth,activeId:document.activeElement?.closest("[data-job]")?.getAttribute("data-job")??null,focusVisible:document.activeElement?.matches(":focus-visible"),errors:window.__errors};
})()`;

async function record({
	session,
	name,
	data,
}: {
	session: BrowserSession;
	name: string;
	data: unknown;
}) {
	const folder = process.env.JOBS_PEER_119_EVIDENCE;
	if (!folder) return;
	fs.mkdirSync(folder, { recursive: true });
	fs.writeFileSync(
		path.join(folder, name + ".json"),
		JSON.stringify(data, null, 2),
	);
	fs.writeFileSync(
		path.join(folder, name + ".png"),
		Buffer.from(await session.captureScreenshot(), "base64"),
	);
}
async function open(session: BrowserSession) {
	await session.wait(140);
	await session.evaluate(
		'document.querySelector("[data-testid=jobs-chip]").focus()',
	);
	await session.pressKey("Enter", "Enter", 13, 200);
	expect(
		await session.evaluate(
			'Boolean(document.querySelector("[data-gz-surface=popover]"))',
		),
	).toBe(true);
}
function contained(state: Measure) {
	expect(state.errors).toEqual([]);
	expect(state.list.top).toBeGreaterThanOrEqual(state.header.bottom - 1);
	expect(state.list.bottom).toBeLessThanOrEqual(state.popup.bottom + 1);
	expect(state.scrollWidth).toBeLessThanOrEqual(state.clientWidth + 1);
	expect(state.clientHeight).toBeGreaterThan(40);
}
async function pointer({
	session,
	selector,
}: {
	session: BrowserSession;
	selector: string;
}) {
	const p = await session.evaluate<{
		x: number;
		y: number;
		hit: boolean;
	}>(`(() => {
    const el=document.querySelector(${JSON.stringify(selector)});el.scrollIntoView({block:"nearest",inline:"nearest"});const r=el.getBoundingClientRect();const x=r.left+r.width/2,y=r.top+r.height/2;return {x,y,hit:el.contains(document.elementFromPoint(x,y))};
  })()`);
	expect(p.hit).toBe(true);
	await session.clickMouse(p.x, p.y);
	await session.wait(80);
}
async function tabTo({
	session,
	selector,
}: {
	session: BrowserSession;
	selector: string;
}) {
	for (let i = 0; i < 65; i++) {
		if (
			await session.evaluate(
				`document.activeElement===document.querySelector(${JSON.stringify(selector)})`,
			)
		)
			return;
		await session.pressKey("Tab", "Tab", 9, 12);
	}
	throw new Error("Keyboard did not reach " + selector);
}

test.skipIf(!findChromeExecutable())(
	"peer 119: full CSS short RU/EN list has a fixed header and preserves export state semantics",
	async () => {
		await withBrowserFixture(fixture, async (session) => {
			await open(session);
			const samples = [];
			for (const spec of [
				{ width: 320, height: 240, lang: "ru", dark: true, font: 16 },
				{ width: 360, height: 220, lang: "en", dark: false, font: 16 },
				{ width: 320, height: 240, lang: "ru", dark: false, font: 20 },
				{ width: 720, height: 600, lang: "en", dark: true, font: 16 },
			]) {
				await session.resize(spec.width, spec.height);
				await session.evaluate(
					`window.__lang(${JSON.stringify(spec.lang)});document.documentElement.classList.toggle("dark",${spec.dark});document.documentElement.style.fontSize="${spec.font}px";document.querySelector("[data-gz-surface=popover]").lastElementChild.scrollTop=0;`,
				);
				await session.wait(100);
				const top = await session.evaluate<Measure>(measure);
				await session.evaluate(
					'document.querySelector("[data-gz-surface=popover]").lastElementChild.scrollTop=99999',
				);
				await session.wait(70);
				const bottom = await session.evaluate<Measure>(measure);
				await record({
					session,
					name: `peer-${spec.width}x${spec.height}-${spec.lang}-${spec.font}`,
					data: { spec, top, bottom },
				});
				contained(bottom);
				expect(bottom.header.top).toBeCloseTo(top.header.top, 1);
				expect(bottom.header.bottom).toBeCloseTo(top.header.bottom, 1);
				expect(bottom.scrollTop).toBeGreaterThan(0);
				expect(bottom.hit).toBe(true);
				expect(bottom.target!.top).toBeGreaterThanOrEqual(bottom.list.top - 1);
				expect(bottom.target!.bottom).toBeLessThanOrEqual(
					bottom.list.bottom + 1,
				);
				samples.push({ spec, top, bottom });
			}
			const states = await session.evaluate(`(() => {
      const read=(id)=>{const row=document.querySelector('[data-job="'+id+'"]');return {tone:row.dataset.jobTone,done:!!row.querySelector("[data-job-done-badge]"),download:!!row.querySelector("[data-job-download-badge]"),verifying:!!row.querySelector("[data-job-verifying]"),percent:row.querySelector("[data-job-percent]")?.textContent??null,retry:!!row.querySelector("[data-job-retry]")};};
      return {browser:read("browser"),verified:read("verified"),verifying:read("verifying"),inconclusive:read("inconclusive"),failed:read("failed-neighbor"),measured:read("run-0")};
    })()`);
			expect(states).toEqual({
				browser: {
					tone: "primary",
					done: false,
					download: true,
					verifying: false,
					percent: null,
					retry: false,
				},
				verified: {
					tone: "done",
					done: true,
					download: false,
					verifying: false,
					percent: null,
					retry: false,
				},
				verifying: {
					tone: "caution",
					done: false,
					download: false,
					verifying: true,
					percent: null,
					retry: false,
				},
				inconclusive: {
					tone: "caution",
					done: false,
					download: false,
					verifying: false,
					percent: null,
					retry: true,
				},
				failed: {
					tone: "error",
					done: false,
					download: false,
					verifying: false,
					percent: null,
					retry: true,
				},
				measured: {
					tone: "primary",
					done: false,
					download: false,
					verifying: false,
					percent: "38%",
					retry: false,
				},
			});
			// Exercise pointer actions in the short RU popup as well as keyboard traversal below.
			await session.resize(320, 240);
			await session.evaluate(
				'window.__lang("ru");document.documentElement.classList.add("dark");document.documentElement.style.fontSize="16px";',
			);
			await session.wait(100);
			await pointer({
				session,
				selector: '[data-job="target-last"] [data-job-close]',
			});
			expect(await session.evaluate("window.__calls")).toEqual([
				{ kind: "cancel", id: "target-last" },
			]);
			expect(
				await session.evaluate('window.__jobIds().includes("target-last")'),
			).toBe(false);
			expect(
				await session.evaluate('window.__jobIds().includes("run-11")'),
			).toBe(true);
			await pointer({
				session,
				selector: '[data-job="inconclusive"] [data-job-retry]',
			});
			expect(await session.evaluate("window.__calls")).toEqual([
				{ kind: "cancel", id: "target-last" },
				{ kind: "retry", id: "inconclusive", existed: true },
			]);
			expect(
				await session.evaluate('window.__jobIds().includes("inconclusive")'),
			).toBe(true);
			expect(
				await session.evaluate(
					'document.querySelector("[data-job=inconclusive]").getAttribute("data-job-tone")',
				),
			).toBe("caution");
			expect(
				await session.evaluate(
					'Boolean(document.querySelector("[data-job=inconclusive] [data-job-verifying]"))',
				),
			).toBe(true);
			await record({
				session,
				name: "peer-semantics-and-actions",
				data: {
					states,
					samples,
					calls: await session.evaluate("window.__calls"),
				},
			});
			await session.evaluate('window.__seed("retry")');
			await session.wait(80);
			await pointer({
				session,
				selector: '[data-job="target-last"] [data-job-retry]',
			});
			expect(await session.evaluate("window.__calls")).toEqual([
				{ kind: "retry", id: "target-last", existed: false },
			]);
			expect(
				await session.evaluate('window.__jobIds().includes("failed-neighbor")'),
			).toBe(true);
			await pointer({
				session,
				selector: "[data-gz-surface=popover] > div:first-child button",
			});
			expect(
				await session.evaluate(
					'window.__studioJobs.store.getState().jobs.every(job=>job.status==="running")',
				),
			).toBe(true);
			expect(
				await session.evaluate('window.__jobIds().includes("run-11")'),
			).toBe(true);
			expect(
				await session.evaluate(
					'Boolean(document.querySelector("[data-gz-surface=popover] > div:first-child button"))',
				),
			).toBe(false);
			await record({
				session,
				name: "peer-clear-finished",
				data: {
					ids: await session.evaluate("window.__jobIds()"),
					calls: await session.evaluate("window.__calls"),
				},
			});
			await session.pressKey("Escape", "Escape", 27, 320);
			expect(
				await session.evaluate(
					'document.activeElement?.getAttribute("data-testid")',
				),
			).toBe("jobs-chip");
		});
	},
	30000,
);

test.skipIf(!findChromeExecutable())(
	"peer 119: live queue changes preserve focused job identity, keyboard Cancel/Retry and Escape focus",
	async () => {
		await withBrowserFixture(fixture, async (session) => {
			for (const kind of ["cancel", "retry"] as const) {
				await session.evaluate(`window.__seed(${JSON.stringify(kind)})`);
				await open(session);
				const selector =
					kind === "cancel"
						? '[data-job="target-last"] [data-job-close]'
						: '[data-job="target-last"] [data-job-retry]';
				await tabTo({ session, selector });
				const before = await session.evaluate<Measure>(measure);
				expect(before.activeId).toBe("target-last");
				expect(before.focusVisible).toBe(true);
				expect(before.hit).toBe(true);
				await session.evaluate("window.__mutate()");
				await session.wait(120);
				const changed = await session.evaluate<Measure>(measure);
				await record({
					session,
					name: "peer-live-queue-" + kind,
					data: {
						before,
						changed,
						ids: await session.evaluate("window.__jobIds()"),
					},
				});
				contained(changed);
				expect(changed.activeId).toBe("target-last");
				expect(changed.hit).toBe(true);
				expect(changed.header.top).toBeCloseTo(before.header.top, 1);
				await session.pressKey("Enter", "Enter", 13, 80);
				expect(await session.evaluate("window.__calls")).toEqual(
					kind === "cancel"
						? [{ kind: "cancel", id: "target-last" }]
						: [{ kind: "retry", id: "target-last", existed: false }],
				);
				expect(
					await session.evaluate('window.__jobIds().includes("target-last")'),
				).toBe(false);
				expect(
					await session.evaluate('window.__jobIds().includes("run-11")'),
				).toBe(true);
				expect(
					await session.evaluate(
						'window.__jobIds().includes("failed-neighbor")',
					),
				).toBe(true);
				expect(
					await session.evaluate(
						'Boolean(document.querySelector("[data-gz-surface=popover]"))',
					),
				).toBe(true);
				// Exercise Escape immediately after the focused row removes itself; no synthetic refocus to the header.
				await session.pressKey("Escape", "Escape", 27, 320);
				expect(
					await session.evaluate(
						'Boolean(document.querySelector("[data-gz-surface=popover]"))',
					),
				).toBe(false);
				expect(
					await session.evaluate(
						'document.activeElement?.getAttribute("data-testid")',
					),
				).toBe("jobs-chip");
			}
			await open(session);
			await session.evaluate("window.__removeAll()");
			await session.wait(100);
			const empty = await session.evaluate<{
				text?: string;
				header?: string;
				errors: string[];
			}>(
				`({text:document.querySelector("[data-empty-line]")?.textContent,header:document.querySelector("[data-gz-surface=popover]")?.firstElementChild.textContent,errors:window.__errors})`,
			);
			expect(empty.text).toBe("Ничего не выполняется");
			expect(empty.errors).toEqual([]);
			await record({ session, name: "peer-empty-queue", data: empty });
		});
	},
	30000,
);
