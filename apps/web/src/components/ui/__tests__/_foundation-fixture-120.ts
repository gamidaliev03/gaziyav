import fs from "node:fs";
import path from "node:path";
import { DEFAULT_STATE, themeCss } from "@/themes/engine";

const WEB_ROOT = path.resolve(import.meta.dir, "../../../..");
const skins = ["src/app/skin.css", "src/themes/themes.css"]
	.map((name) => fs.readFileSync(path.join(WEB_ROOT, name), "utf8"))
	.join("\n");
const looks = {
	minimal: { family: "minimal", css: themeCss(DEFAULT_STATE) },
	glass: {
		family: "glass",
		css: themeCss({ ...DEFAULT_STATE, family: "glass" }),
	},
	gold: {
		family: "minimal",
		css: themeCss({ ...DEFAULT_STATE, accent: "#d19a38" }),
	},
};

export const foundationFixture120 = {
	width: 960,
	height: 720,
	stubs: {
		"@/components/ui/icon": `export * from ${JSON.stringify(path.join(WEB_ROOT, "src/components/ui/icon.tsx"))};`,
		"@hugeicons/core-free-icons": `export * from ${JSON.stringify(Bun.resolveSync("@hugeicons/core-free-icons", WEB_ROOT))};`,
	},
	bodyHtml: `<style>${skins}</style><style id="fixture-theme">${looks.minimal.css}</style><div id="root"></div><script>window.process={env:{}};window.__errors=[];addEventListener("error",e=>{window.__errors.push(e.message);window.__ready=true});</script>`,
	entrySource: `
import React,{useRef,useState} from "react";
import {createRoot} from "react-dom/client";
import {Button} from "@/components/ui/button";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogBody,DialogFooter} from "@/components/ui/dialog";
import {ToolWindow} from "@/components/ui/tool-window";
import {WorkspaceWindow} from "@/components/ui/workspace-window";
import {TooltipProvider} from "@/components/ui/tooltip";
import {Progress} from "@/components/ui/progress";
import {HugeiconsIcon} from "@/components/ui/icon";
import {SparklesIcon,Upload04Icon,Tick02Icon} from "@hugeicons/core-free-icons";
import {setLanguage,useLang} from "@/i18n";
window.__errors=[];window.__calls=[];window.__pointer=[];
addEventListener("error",e=>window.__errors.push(e.message));
addEventListener("unhandledrejection",e=>window.__errors.push(String(e.reason)));
document.documentElement.style.width="100vw";
document.documentElement.style.height="100vh";
document.body.style.width="100%";document.body.style.height="100%";
const looks=${JSON.stringify(looks)};
window.__setTheme=(name,dark=true,motion="system",font=16)=>{
 const look=looks[name];document.querySelector("#fixture-theme").textContent=look.css;
 document.documentElement.dataset.gzTheme=look.family;
 document.documentElement.dataset.gzMaterial=look.family;
 document.documentElement.dataset.gzMotion=motion;
 document.documentElement.classList.toggle("dark",dark);
 document.documentElement.style.fontSize=font+"px";
};
window.__language=(lang)=>{setLanguage(lang);useLang.setState({lang,choice:lang,code:lang});};
window.__language("en");window.__setTheme("minimal");
document.addEventListener("pointerdown",e=>{
 const button=e.target.closest("button,a");if(!button)return;
 const s=getComputedStyle(button);
 window.__pointer.push({id:button.id,active:button.matches(":active"),transform:s.transform,transition:s.transitionProperty,filter:s.filter,background:s.backgroundImage});
},true);
function App(){
 const ru=useLang(s=>s.lang==="ru");
 const [tool,setTool]=useState(false),[dialog,setDialog]=useState(false),[workspace,setWorkspace]=useState(false),[active,setActive]=useState(true),[progress,setProgress]=useState(38);
 const linkRef=useRef(null);
 window.__linkRef=()=>linkRef.current?.tagName;
 window.__active=setActive;window.__progress=setProgress;
 const call=(id)=>window.__calls.push(id);
 const title=ru?"Новый клип · голос и субтитры":"New clip · voice and captions";
 const text=ru?"Финальный_монтаж_интервью_очень_длинное_название_2026.mp4":"Interview_final_edit_with_a_very_long_filename_2026.mp4";
 const body=<>
  <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4" data-foundation-body>
   <div className="flex min-w-0 items-start gap-3 rounded-lg border bg-background p-3">
    <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]"><HugeiconsIcon icon={SparklesIcon} className="size-4"/></div>
    <div className="min-w-0"><p className="truncate text-sm font-medium" title={text}>{text}</p><p className="text-muted-foreground text-xs">{ru?"Голос · 00:24 · 1920 × 1080":"Voice · 00:24 · 1920 × 1080"}</p></div>
   </div>
   <label className="flex flex-col gap-1.5 text-xs">{ru?"Название":"Name"}<input id="tool-name" className="bg-background border rounded-md h-8 px-2 text-sm" defaultValue={ru?"Версия для клиента":"Client version"}/></label>
   <div className="flex flex-wrap gap-2"><Button variant="secondary" size="sm" onClick={()=>call("voice")}><HugeiconsIcon icon={Upload04Icon}/>{ru?"Выбрать голос":"Choose voice"}</Button><Button variant="outline" size="sm" onClick={()=>call("captions")}><HugeiconsIcon icon={Tick02Icon}/>{ru?"Субтитры":"Captions"}</Button></div>
   <div className="flex flex-col gap-1.5"><div className="flex items-center justify-between gap-2 text-xs"><span className="text-muted-foreground">{ru?"Подготовка клипа":"Preparing clip"}</span><span className="tabular-nums">{progress}%</span></div><Progress id="fixture-progress" value={progress} aria-label={ru?"Подготовка клипа":"Preparing clip"}/></div>
  </div>
  <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t p-3" data-foundation-actions><Button id="tool-cancel" variant="outline" onClick={()=>{call("cancel");setTool(false);setWorkspace(false)}}>{ru?"Отмена":"Cancel"}</Button><Button id="tool-primary" className="h-auto min-h-9 whitespace-normal py-2" onClick={()=>call("create")}><HugeiconsIcon icon={SparklesIcon}/>{ru?"Создать клип":"Create clip"}</Button></div>
 </>;
 return <TooltipProvider delayDuration={700}>
 <main className="flex min-h-screen flex-col gap-4 p-4" id="fixture-canvas">
  <section className="panel flex flex-col gap-3 rounded-sm border p-4">
   <div><h1 className="text-base font-semibold">{ru?"Окна и действия":"Windows and actions"}</h1><p className="text-muted-foreground text-xs">{ru?"Минимум отвлечений, ясный следующий шаг":"A clear next step, with calm supporting controls"}</p></div>
   <div className="flex flex-wrap items-center gap-3" data-foundation-buttons>
    <Button id="focus-start" variant="ghost" onClick={()=>call("start")}>{ru?"Назад":"Back"}</Button>
    <Button id="primary-static" onClick={()=>call("primary-static")}>{ru?"Создать":"Create"}</Button>
    <Button id="primary-wrap" className="h-auto min-h-9 max-w-60 whitespace-normal py-2" onClick={()=>call("primary-wrap")}>{ru?"Создать клип с голосом и субтитрами":"Create a clip with voice and captions"}</Button>
    <Button id="secondary" variant="secondary" onClick={()=>call("secondary")}>{ru?"Просмотр":"Preview"}</Button>
    <Button id="outline" variant="outline" onClick={()=>call("outline")}>{ru?"Отмена":"Cancel"}</Button>
    <Button id="disabled" disabled onClick={()=>call("disabled")}>{ru?"Создать":"Create"}</Button>
    <Button id="destructive" variant="destructive" onClick={()=>call("delete")}>{ru?"Удалить":"Delete"}</Button>
    <Button id="custom-primary" className="h-auto min-h-9 bg-[var(--gz-ai-fill)] text-[var(--gz-ai-fg)]" onClick={()=>call("custom")}>{ru?"ИИ":"AI"}</Button>
    <Button asChild ref={linkRef}><a id="button-link" href="#local-result" onClick={event=>{event.preventDefault();call("link")}}>{ru?"Открыть":"Open"}</a></Button>
    <Button asChild><a id="disabled-link" href="#local-result" aria-disabled="true" onClick={event=>event.preventDefault()}>{ru?"Недоступно":"Unavailable"}</a></Button>
    <button id="legacy-primary" type="button" className="bg-primary text-primary-foreground h-9 rounded-md px-4 text-sm" onClick={()=>call("legacy")}>{ru?"Экспорт":"Export"}</button>
   </div>
   <div className="flex flex-wrap gap-2"><Button id="open-tool" variant="outline" onClick={()=>setTool(true)}>{ru?"Открыть инструмент":"Open tool"}</Button><Button id="open-dialog" variant="outline" onClick={()=>setDialog(true)}>{ru?"Открыть диалог":"Open dialog"}</Button><Button id="open-workspace" variant="outline" onClick={()=>setWorkspace(true)}>{ru?"Открыть микшер":"Open workspace"}</Button></div>
  </section>
  <section data-timeline-tracks-scroll className="border rounded-md p-3"><p className="text-muted-foreground mb-2 text-xs">{ru?"Проверка точного редактирования":"Precision editing guard"}</p><Button id="timeline-control" onClick={()=>call("timeline")}>{ru?"Клип":"Clip"}</Button></section>
 </main>
 {tool&&<ToolWindow id="foundation-120" title={title} minSize={{w:260,h:180}} defaultRect={view=>({x:24,y:64,w:Math.min(640,view.w-48),h:Math.min(440,view.h-88)})} stack={{layer:120,active,activate:()=>setActive(true)}} onClose={()=>setTool(false)}>{body}</ToolWindow>}
 {workspace&&<WorkspaceWindow id="foundation-workspace" title={ru?"Микшер":"Mixer"} minSize={{w:280,h:220}} onClose={()=>setWorkspace(false)}>{body}</WorkspaceWindow>}
 <Dialog open={dialog} onOpenChange={setDialog}><DialogContent inset="compact" data-testid="foundation-dialog">
  <DialogHeader><DialogTitle>{ru?"Создать новый клип":"Create a new clip"}</DialogTitle><DialogDescription>{ru?"Голос, субтитры и готовый результат в одном окне.":"Voice, captions and the finished result in one window."}</DialogDescription></DialogHeader>
  <DialogBody><label className="flex flex-col gap-1.5 text-xs">{ru?"Название":"Name"}<input id="dialog-name" className="bg-background rounded-md border h-8 px-2 text-sm" defaultValue={ru?"Версия для клиента":"Client version"}/></label><div className="rounded-lg border bg-background p-3"><p className="truncate text-sm font-medium" title={text}>{text}</p><p className="text-muted-foreground mt-1 text-xs">{ru?"Исходный файл сохранён":"Original file retained"}</p></div></DialogBody>
  <DialogFooter><Button id="dialog-cancel" variant="outline" onClick={()=>setDialog(false)}>{ru?"Отмена":"Cancel"}</Button><Button id="dialog-primary" onClick={()=>call("dialog-create")}>{ru?"Создать клип":"Create clip"}</Button></DialogFooter>
 </DialogContent></Dialog>
 </TooltipProvider>;
}
createRoot(document.getElementById("root")).render(<App/>);
window.__ready=true;
`,
};
