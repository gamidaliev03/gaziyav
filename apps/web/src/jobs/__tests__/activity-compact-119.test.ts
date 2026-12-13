import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	withBrowserFixture,
	findChromeExecutable,
} from "@/components/ui/__tests__/_browser-harness";
import { activityFixture119 } from "./_activity-fixture-119";
const evidence = process.env.ACTIVITY_119_EVIDENCE;
const phase = process.env.ACTIVITY_119_PHASE ?? "after";

const measure = `(() => {
 const pop=document.querySelector('[data-gz-surface=popover]');
 const list=document.querySelector('[data-job=last]').parentElement;
 const last=document.querySelector('[data-job=last] [data-job-close]');
 const head=pop.firstElementChild;
 const rect=(el)=>{const r=el.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,height:r.height,width:r.width};};
 const r=last.getBoundingClientRect();const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
 return {pop:rect(pop),list:rect(list),head:rect(head),last:rect(last),scrollHeight:list.scrollHeight,clientHeight:list.clientHeight,scrollTop:list.scrollTop,scrollWidth:pop.scrollWidth,clientWidth:pop.clientWidth,hittable:last.contains(hit),inside:r.top>=pop.getBoundingClientRect().top&&r.bottom<=pop.getBoundingClientRect().bottom,motion:document.documentElement.dataset.gzMotion??'system',animation:getComputedStyle(pop).animationName,errors:window.__errors};
})()`;

test.skipIf(!findChromeExecutable())(
	"119 activity: compact task list keeps its final Cancel and Retry controls reachable",
	async () => {
		if (evidence) mkdirSync(evidence, { recursive: true });
		const result = await withBrowserFixture(
			activityFixture119,
			async (session) => {
				await session.evaluate(
					"document.querySelector('[data-testid=jobs-chip]').focus()",
				);
				await session.pressKey("Enter", "Enter", 13, 100);
				await session.wait(120);
				await session.evaluate(
					`(()=>{const list=document.querySelector('[data-job=last]').parentElement;list.scrollTop=list.scrollHeight;})()`,
				);
				await session.wait(70);
				const compact = await session.evaluate<any>(measure);
				if (evidence)
					writeFileSync(
						join(evidence, `${phase}-compact.png`),
						Buffer.from(await session.captureScreenshot(), "base64"),
					);
				const results: any[] = [compact];
				for (const [width, height, lang] of [
					[360, 240, "ru"],
					[512, 320, "en"],
					[1024, 768, "ru"],
				] as const) {
					await session.resize(width, height);
					await session.evaluate(
						`window.__lang("${lang}");document.documentElement.dataset.gzMotion="${height === 240 ? "reduced" : "system"}"`,
					);
					await session.wait(100);
					await session.evaluate(
						`(()=>{const list=document.querySelector('[data-job=last]').parentElement;list.scrollTop=list.scrollHeight;})()`,
					);
					await session.wait(60);
					results.push(await session.evaluate<any>(measure));
				}
				await session.resize(512, 240);
				await session.evaluate("window.__lang('en')");
				await session.wait(100);
				await session.evaluate(
					`(()=>{const list=document.querySelector('[data-job=last]').parentElement;list.scrollTop=list.scrollHeight;})()`,
				);
				await session.wait(60);
				const beforeCancel = await session.evaluate<any>(measure);
				await session.clickMouse(
					beforeCancel.last.left + beforeCancel.last.width / 2,
					beforeCancel.last.top + beforeCancel.last.height / 2,
				);
				await session.wait(60);
				const cancelled = await session.evaluate<any>(
					"({calls:window.__cancelled,removed:!window.__hasJob('last')})",
				);
				// A clipped pointer target can dismiss the popover instead. Preserve that baseline evidence
				// and let the geometry assertion fail before attempting dependent keyboard operations.
				if (!beforeCancel.hittable) {
					return {
						results,
						cancelled,
						retry: null,
						closed: null,
						errors: await session.evaluate("window.__errors"),
					};
				}
				await session.evaluate(
					"document.querySelector('[data-job=failed] [data-job-retry]').focus()",
				);
				await session.pressKey("Enter", "Enter", 13, 60);
				const retry = await session.evaluate<any>(
					"({calls:window.__retried,removed:!window.__hasJob('failed')})",
				);
				// The synthetic retry only removes its row; focus the persistent header before checking dismissal.
				await session.evaluate(
					"document.querySelector('[data-gz-surface=popover] button').focus()",
				);
				await session.pressKey("Escape", "Escape", 27, 300);
				const closed = await session.evaluate<any>(
					"({open:!!document.querySelector('[data-gz-surface=popover]'),focus:document.activeElement?.getAttribute('data-testid')})",
				);
				return {
					results,
					cancelled,
					retry,
					closed,
					errors: await session.evaluate("window.__errors"),
				};
			},
		);
		if (evidence)
			writeFileSync(
				join(evidence, `${phase}-layout.json`),
				JSON.stringify(result, null, 2),
			);
		for (const row of result.results) {
			expect(row.errors).toEqual([]);
			expect(row.list.bottom).toBeLessThanOrEqual(row.pop.bottom);
			expect(row.list.top).toBeGreaterThanOrEqual(row.head.bottom);
			expect(row.inside).toBe(true);
			expect(row.hittable).toBe(true);
			expect(row.scrollHeight).toBeGreaterThan(row.clientHeight);
			expect(row.scrollWidth).toBe(row.clientWidth);
			if (row.motion === "reduced") expect(row.animation).toBe("none");
		}
		expect(result.cancelled).toEqual({ calls: 1, removed: true });
		expect(result.retry).toEqual({ calls: 1, removed: true });
		expect(result.closed).toEqual({ open: false, focus: "jobs-chip" });
		expect(result.errors).toEqual([]);
	},
	30000,
);
