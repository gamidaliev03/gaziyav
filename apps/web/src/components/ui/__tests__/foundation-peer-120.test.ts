import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_STATE, themeCss } from "@/themes/engine";
import { findChromeExecutable, withBrowserFixture } from "./_browser-harness";

const web = path.resolve(import.meta.dir, "../../../..");
const evidence = process.env.PEER_FOUNDATION_120_EVIDENCE;
const looks = (["minimal", "glass"] as const).flatMap((family) =>
	["#ffff00", "#000000", "#00ffff", "#ff00ff"].map((accent) => ({
		family, accent, css: themeCss({ ...DEFAULT_STATE, family, accent }),
	})),
);
const css = ["src/app/skin.css", "src/themes/themes.css"]
	.map((file) => fs.readFileSync(path.join(web, file), "utf8")).join("\n");
export const fixture = {
	width: 1024, height: 720,
	stubs: {
		"@/components/ui/icon": "export * from " + JSON.stringify(path.join(web,"src/components/ui/icon.tsx")) + ";",
		"@hugeicons/core-free-icons": "export * from " + JSON.stringify(Bun.resolveSync("@hugeicons/core-free-icons",web)) + ";",
	},
	bodyHtml: "<style>"+css+"</style><style id=\"peer-theme\"></style><div id=\"root\"></div><script>window.process={env:{}};</script>",
	entrySource: `
import React,{useState} from "react";
import {createRoot} from "react-dom/client";
import {Button} from "@/components/ui/button";
import {ToolWindow} from "@/components/ui/tool-window";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogBody,DialogFooter} from "@/components/ui/dialog";
import {TooltipProvider} from "@/components/ui/tooltip";
import {Progress} from "@/components/ui/progress";
import {setLanguage,useLang} from "@/i18n";
window.__errors=[];window.__calls=[];window.__down=[];
window.addEventListener("error",e=>window.__errors.push(e.message));
window.addEventListener("unhandledrejection",e=>window.__errors.push(String(e.reason)));
const looks=__LOOKS__;
window.__theme=(index,dark,motion="system",font=16)=>{
 const look=looks[index];document.querySelector("#peer-theme").textContent=look.css;
 const h=document.documentElement;h.dataset.gzTheme=look.family;h.dataset.gzMaterial=look.family;h.dataset.gzMotion=motion;h.classList.toggle("dark",dark);h.style.fontSize=font+"px";
};
document.documentElement.style.width="100vw";document.documentElement.style.height="100vh";document.body.style.width="100%";document.body.style.height="100%";
window.__theme(0,true);setLanguage("ru");useLang.setState({lang:"ru",choice:"ru",code:"ru"});
document.addEventListener("pointerdown",e=>{const b=e.target.closest("button,a");if(!b)return;const s=getComputedStyle(b);window.__down.push({id:b.id,active:b.matches(":active"),transform:s.transform,transition:s.transitionProperty,filter:s.filter,image:s.backgroundImage})},true);
function App(){
 const [tool,setTool]=useState(false),[dialog,setDialog]=useState(false),[active,setActive]=useState(true),[progress,setProgress]=useState(10);
 window.__active=setActive;window.__progress=setProgress;
 const call=id=>window.__calls.push(id);
 return <TooltipProvider><main className="panel flex min-h-screen flex-col gap-4 p-4">
  <h1 className="text-base font-semibold">Проверка общего визуального слоя</h1>
  <div className="flex flex-wrap items-center gap-3 p-3">
   <Button id="peer-start" variant="ghost">Назад</Button>
   <Button id="peer-flex" className="h-auto min-h-9 max-w-64 whitespace-normal py-2" onClick={()=>call("flex")}>Создать ролик с голосом и субтитрами</Button>
   <Button id="peer-disabled" disabled onClick={()=>call("disabled")}>Недоступно</Button>
   <Button id="peer-secondary" variant="secondary">Просмотр</Button>
   <Button id="peer-danger" variant="destructive">Удалить</Button>
   <Button asChild><a id="peer-link" href="#preview" onClick={e=>{e.preventDefault();call("link")}}>Открыть</a></Button>
   <Button asChild><a id="peer-disabled-link" aria-disabled="true" href="#preview" onClick={e=>e.preventDefault()}>Недоступная ссылка</a></Button>
   <button id="peer-raw" type="button" className="bg-primary text-primary-foreground h-9 rounded-md px-4 text-sm">Экспорт</button>
  </div>
  <div className="panel flex flex-wrap gap-3 rounded-md border p-4" id="peer-nested">
   <Button id="peer-nested-fill">Вложенная панель</Button>
   <Button id="peer-ai" className="h-auto min-h-9 bg-[var(--gz-ai-fill)] text-[var(--gz-ai-fg)]">ИИ действие</Button>
  </div>
  <div data-timeline-tracks-scroll className="flex gap-3 rounded-md border p-4">
   <Button id="peer-timeline" className="h-auto min-h-9">Клип</Button>
   <Button id="peer-timeline-outline" variant="outline">Граница</Button>
   <button id="peer-timeline-raw" type="button" className="bg-primary text-primary-foreground h-9 rounded-md px-4">Клип 2</button>
  </div>
  <Button id="peer-open" variant="outline" onClick={()=>setTool(true)}>Открыть инструмент</Button>
 </main>
 {tool&&<ToolWindow id="peer-foundation-120" title="Голос · предварительный просмотр" minSize={{w:260,h:220}} defaultRect={v=>({x:24,y:48,w:Math.min(600,v.w-48),h:Math.min(390,v.h-72)})} stack={{layer:120,active,activate:()=>setActive(true)}} onClose={()=>setTool(false)}>
  <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
   <label className="flex flex-col gap-2 text-xs">Имя файла<input id="peer-tool-input" className="bg-background border rounded-md h-8 px-2" defaultValue="Клиентская версия"/></label>
   <Progress id="peer-progress" value={progress} aria-label="Подготовка"/>
   <Button id="peer-open-dialog" variant="outline" onClick={()=>setDialog(true)}>Параметры результата</Button>
  </div>
  <div className="border-t p-3"><Button id="peer-tool-action" className="h-auto min-h-9" onClick={()=>call("tool")}>Сохранить результат</Button></div>
 </ToolWindow>}
 <Dialog open={dialog} onOpenChange={setDialog}><DialogContent inset="compact" data-peer-dialog="">
  <DialogHeader><DialogTitle>Параметры результата</DialogTitle><DialogDescription>Сохраните название и продолжите работу.</DialogDescription></DialogHeader>
  <DialogBody><label className="flex flex-col gap-2 text-xs">Название<input id="peer-dialog-input" className="bg-background rounded-md border h-8 px-2" defaultValue="Очень длинное название результата для клиента"/></label></DialogBody>
  <DialogFooter><Button id="peer-dialog-cancel" variant="outline" onClick={()=>setDialog(false)}>Отмена</Button><Button id="peer-dialog-action" className="h-auto min-h-9 whitespace-normal py-2">Сохранить результат</Button></DialogFooter>
 </DialogContent></Dialog></TooltipProvider>;
}
createRoot(document.getElementById("root")).render(<App/>);window.__ready=true;
`.replace("__LOOKS__",JSON.stringify(looks)),
};

// Independently calculate sRGB ratios from resolved browser paints, not promised theme tokens.
export const read = String.raw`(() => {
 const rgba=s=>{const n=s.match(/[\d.]+/g)?.map(Number);if(!n||n.length<3)throw new Error("Unexpected computed paint "+s);return [n[0],n[1],n[2],n[3]??1]};
 const over=(a,b)=>[0,1,2].map(i=>a[i]*a[3]+b[i]*(1-a[3])).concat(1);
 const luminance=a=>a.slice(0,3).map(v=>{v/=255;return v<=0.04045?v/12.92:Math.pow((v+0.055)/1.055,2.4)}).reduce((s,v,i)=>s+v*[0.2126,0.7152,0.0722][i],0);
 const ratio=(a,b)=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)};
 const background=el=>{const a=[];for(let n=el;n;n=n.parentElement){const c=rgba(getComputedStyle(n).backgroundColor);a.push(c);if(c[3]===1)break}return a.reverse().reduce((b,c)=>over(c,b),[255,255,255,1])};
 const rect=el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom}};
 const paint=el=>{if(!el)return null;const s=getComputedStyle(el),bg=background(el),fg=rgba(s.color);const stops=[...s.backgroundImage.matchAll(/rgba?\([^)]*\)/g)].map(m=>over(rgba(m[0]),bg));
  const samples=stops.length?stops.flatMap((a,i)=>i?[a,a.map((v,k)=>(v+stops[i-1][k])/2)]:[a]):[bg];
  return {id:el.id,text:el.textContent,rect:rect(el),fg:s.color,bg:s.backgroundColor,image:s.backgroundImage,filter:s.filter,shadow:s.boxShadow,outline:s.outlineColor,outlineWidth:s.outlineWidth,outlineOffset:s.outlineOffset,outlineStyle:s.outlineStyle,focus:el.matches(":focus-visible"),contrast:Math.min(...samples.map(b=>ratio(fg,b))),ringContrast:ratio(rgba(s.outlineColor),background(el.parentElement)),transform:s.transform,transition:s.transitionProperty,duration:s.transitionDuration,animation:s.animationName,animationDuration:s.animationDuration};
 };
 const root=document.querySelector("[data-peer-dialog]")||document.querySelector("[data-tool-window]");
 const header=root?.querySelector("[data-dialog-header],[data-tool-window-title]");
 const title=header?.querySelector("[data-dialog-title],h2,span");
 const headerStyle=header?getComputedStyle(header):null;
 const headerPaint=header?paint(header):null;
 if(headerPaint&&title){const fg=rgba(getComputedStyle(title).color),base=background(header),stops=[...headerStyle.backgroundImage.matchAll(/rgba?\([^)]*\)/g)].map(m=>over(rgba(m[0]),base));headerPaint.titleContrast=Math.min(...[base,...stops].map(b=>ratio(fg,b)))}
 const buttons=Object.fromEntries([...document.querySelectorAll("[id^=peer-]")].filter(el=>el.matches("button,a")).map(el=>[el.id,paint(el)]));
 return {buttons,window:paint(root),header:headerPaint,active:root?.getAttribute("data-tool-window-active"),focus:document.activeElement?.id,errors:window.__errors,animations:document.getAnimations().filter(a=>a.playState==="running").map(a=>a.animationName??a.transitionProperty),width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth};
})()`;

test.skipIf(!findChromeExecutable() || process.env.PEER_FOUNDATION_120_MODE === "resize")("peer foundation120: real controls preserve contrast, focus and precise/reduced interactions", async () => {
	const report: any = { source: "2013db7a271640a7dd3ef7454fa90309f41ab066", matrix: [], windows: [], pointer: [] };
	try {
		await withBrowserFixture(fixture, async page => {
			await page.wait(160);
			expect(await page.evaluate('document.querySelector("#peer-flex").textContent')).toBe("Создать ролик с голосом и субтитрами");
			const click = async (selector: string) => {
				const p = await page.evaluate<any>("(()=>{const e=document.querySelector("+JSON.stringify(selector)+");e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return {x,y,hit:e.contains(document.elementFromPoint(x,y))}})()");
				expect(p.hit).toBe(true);await page.clickMouse(p.x,p.y);await page.wait(130);
			};
			for (let i=0;i<looks.length;i++) for (const dark of [true,false]) {
				await page.evaluate("window.__theme("+i+","+dark+");document.querySelector('#peer-start').focus()");
				await page.moveMouse(1000,700);await page.pressKey("Tab","Tab",9,130);
				const result = await page.evaluate<any>(read);
				report.matrix.push({ ...looks[i], css: undefined, dark, ...result });
				expect(result.errors).toEqual([]);
				expect(result.focus).toBe("peer-flex");
				const flex=result.buttons["peer-flex"];
				expect(flex.focus).toBe(true);expect(flex.outlineWidth).toBe("2px");expect(flex.outlineStyle).toBe("solid");
				expect(flex.ringContrast).toBeGreaterThanOrEqual(3);
				for (const id of ["peer-flex","peer-link","peer-raw","peer-nested-fill","peer-danger","peer-ai"]) {
					expect(result.buttons[id].contrast).toBeGreaterThanOrEqual(4.5);
				}
				expect(flex.image).toContain("linear-gradient");
				expect(result.buttons["peer-ai"].image).toBe("none");
				expect(result.buttons["peer-disabled"].image).toBe("none");
				expect(result.buttons["peer-disabled-link"].image).toBe("none");
				expect(result.buttons["peer-disabled"].shadow).toBe("none");
				expect(result.buttons["peer-timeline"].image).toBe("none");
				expect(result.buttons["peer-timeline"].transition).toBe("none");
				await page.pressKey("Tab","Tab",9,10);
				expect(await page.evaluate("document.activeElement.id")).toBe("peer-secondary");
				await page.moveMouse(flex.rect.x+flex.rect.w/2,flex.rect.y+flex.rect.h/2);await page.wait(130);
				const hover=await page.evaluate<any>(read);
				expect(hover.buttons["peer-flex"].contrast).toBeGreaterThanOrEqual(4.5);
				expect(hover.buttons["peer-flex"].filter).toBe("none");
				report.matrix.at(-1).hover=hover.buttons["peer-flex"];
			}
			await page.evaluate('window.__theme(0,true);window.__calls=[];document.querySelector("#peer-link").focus()');
			await page.pressKey("Enter","Enter",13,130);
			expect(await page.evaluate("window.__calls")).toEqual(["link"]);
			for(const id of ["peer-timeline","peer-timeline-outline","peer-timeline-raw"]) await click("#"+id);
			report.pointer=await page.evaluate("window.__down");
			for(const pointer of report.pointer.filter((p:any)=>p.id.startsWith("peer-timeline"))) {
				expect(pointer.active).toBe(true);expect(pointer.transform).toBe("none");
			}
			await page.evaluate('document.querySelector("#peer-open").focus()');
			await page.pressKey("Enter","Enter",13,20);
			let s=await page.evaluate<any>(read);
			expect(s.window.animation).toBe("gz-window-in");
			expect(parseFloat(s.window.animationDuration)).toBeLessThanOrEqual(0.18);
			await page.wait(300);
			await page.evaluate('document.querySelector("#peer-tool-action").focus();window.__held=document.activeElement;true');
			s=await page.evaluate<any>(read);
			report.windows.push({name:"active",...s});
			expect(s.header.titleContrast).toBeGreaterThanOrEqual(4.5);
			expect(s.animations).toEqual([]);
			await page.evaluate("window.__active(false)");await page.wait(30);
			const inactive=await page.evaluate<any>(read);
			report.windows.push({name:"inactive",...inactive});
			expect(inactive.active).toBe("false");expect(inactive.window.rect).toEqual(s.window.rect);
			expect(inactive.header.rect).toEqual(s.header.rect);expect(inactive.header.image).not.toBe(s.header.image);
			expect(await page.evaluate("window.__held===document.activeElement")).toBe(true);
			await click("#peer-open-dialog");
			await page.wait(200);
			await page.evaluate('document.querySelector("#peer-dialog-input").focus()');
			await page.pressKey("Tab","Tab",9,20);
			await page.pressKey("Tab","Tab",9,20);
			expect(await page.evaluate("document.activeElement.id")).toBe("peer-dialog-action");
			await page.evaluate('window.__held=document.activeElement;true');
			for(const [index,dark,font,width,height] of [[6,false,20,360,320],[3,true,16,1024,720]]) {
				await page.evaluate("window.__theme("+index+","+dark+",'system',"+font+")");await page.resize(width as number,height as number);await page.wait(180);
				s=await page.evaluate<any>(read);report.windows.push({name:"nested-dialog",...s});
				expect(await page.evaluate("window.__held===document.activeElement")).toBe(true);
				expect(s.buttons["peer-dialog-action"].contrast).toBeGreaterThanOrEqual(4.5);
				expect(s.buttons["peer-dialog-action"].focus).toBe(true);
				expect(s.header.titleContrast).toBeGreaterThanOrEqual(4.5);
				expect(s.window.rect.right).toBeLessThanOrEqual(s.width+1);
				expect(s.window.rect.bottom).toBeLessThanOrEqual(s.height+1);
				// If a retained action needs a scroll after shrinking, record it and verify ordinary keyboard access separately.
				if(s.buttons["peer-dialog-action"].rect.bottom>s.height+1){
					await page.pressKey("Tab","Tab",9,20);
					for(let i=0;i<8 && await page.evaluate("document.activeElement.id")!=="peer-dialog-action";i++) await page.pressKey("Tab","Tab",9,20);
					s=await page.evaluate<any>(read);report.windows.push({name:"keyboard-revealed",...s});
					expect(s.focus).toBe("peer-dialog-action");
				}
				expect(s.buttons["peer-dialog-action"].rect.bottom).toBeLessThanOrEqual(s.height+1);
			}
			if(evidence){fs.mkdirSync(evidence,{recursive:true});fs.writeFileSync(path.join(evidence,"nested-dialog-dark.png"),Buffer.from(await page.captureScreenshot(),"base64"))}
			await page.pressKey("Escape","Escape",27,250);
			expect(await page.evaluate("document.activeElement.id")).toBe("peer-open-dialog");
			await page.evaluate('window.__theme(0,true,"reduced");window.__progress(64)');
			await page.wait(30);
			const progress=await page.evaluate<any>('(()=>{const e=document.querySelector("#peer-progress"),s=getComputedStyle(e.firstElementChild);return {value:e.getAttribute("aria-valuenow"),duration:s.transitionDuration,transition:s.transitionProperty}})()');
			report.progress=progress;expect(progress.value).toBe("64");expect(parseFloat(progress.duration)).toBeLessThanOrEqual(0.001);
			await click("#peer-tool-action");
			const down=await page.evaluate<any>('window.__down.findLast(p=>p.id==="peer-tool-action")');
			expect(down.transform).toBe("none");expect(down.transition).toBe("none");
			await page.pressKey("Escape","Escape",27,250);
			await page.evaluate('document.querySelector("#peer-open").focus()');
			await page.pressKey("Enter","Enter",13,20);
			s=await page.evaluate<any>(read);report.windows.push({name:"reduced-open",...s});
			expect(s.window.animation).toBe("none");expect(s.errors).toEqual([]);
			await page.wait(260);expect((await page.evaluate<any>(read)).animations).toEqual([]);
			if(evidence)fs.writeFileSync(path.join(evidence,"reduced-tool.png"),Buffer.from(await page.captureScreenshot(),"base64"));
		});
	} finally {
		if(evidence){fs.mkdirSync(evidence,{recursive:true});fs.writeFileSync(path.join(evidence,"peer-results.json"),JSON.stringify(report,null,2)+"\n")}
	}
},30000);
