import { expect, test } from "bun:test";
import { findChromeExecutable, withBrowserFixture } from "@/components/ui/__tests__/_browser-harness";

const browserTest = test.skipIf(!findChromeExecutable());

const FIXTURE = `
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { handleDialogEnter } from "@/keyboard/navigation";

let counts = { confirm: 0, cancel: 0, alternate: 0, submit: 0, inner: 0, kept: 0 };
const defaults = { lang: "en", disabled: false, kind: "default", nested: "none" };
function Harness() {
 const [config, setConfig] = useState(defaults);
 const [open, setOpen] = useState(true);
 const [name, setName] = useState("Audit-only voice draft 54321");
 const [nestedOpen, setNestedOpen] = useState(false);
 const close = () => { counts.cancel++; setOpen(false); setName(""); };
 const ru = config.lang === "ru";
 (window as any).__fixture = {
  configure: (patch = {}) => {
   counts = { confirm: 0, cancel: 0, alternate: 0, submit: 0, inner: 0, kept: 0 };
   const next = { ...defaults, ...patch };
   setConfig(next); setName("Audit-only voice draft 54321"); setOpen(true);
   setNestedOpen(next.nested !== "none");
  },
  snapshot: () => ({ ...counts, open, name, nestedOpen }),
 };
 useEffect(() => {
  const onKey = (event: KeyboardEvent) => handleDialogEnter(event);
  document.addEventListener("keydown", onKey, true);
  (window as any).__ready = true;
  return () => document.removeEventListener("keydown", onKey, true);
 }, []);
 const footer = <DialogFooter>
  <Button variant="outline" data-testid="cancel" onClick={close}>{ru ? "Отмена" : "Cancel"}</Button>
  {config.kind === "two-primary" && <Button data-testid="alternate" onClick={() => counts.alternate++}>Earlier action</Button>}
  {config.kind === "explicit" && <button type="submit" data-testid="alternate" onClick={() => counts.alternate++}>Fallback</button>}
  {config.kind === "native-submit"
   ? <button type="submit" data-testid="confirm" disabled={config.disabled}>{ru ? "Сохранить" : "Save"}</button>
   : <Button
     data-testid="confirm"
     data-variant="untrusted-override"
     variant={config.kind === "destructive" || config.kind === "cancel-only" ? "destructive" : config.kind === "explicit" ? "outline" : "default"}
     data-dialog-confirm={config.kind === "explicit" || config.kind === "cancel-only" ? "" : undefined}
     data-dialog-cancel={config.kind === "cancel-only" ? "" : undefined}
     disabled={config.disabled}
     onClick={config.kind === "cancel-only" ? close : () => counts.confirm++}
    >{config.kind === "cancel-only" ? (ru ? "Отменить сканирование" : "Cancel scan") : ru ? "Добавить голос" : "Add voice"}</Button>}
 </DialogFooter>;
 return <>
  <Dialog open={open} onOpenChange={setOpen}>
   <DialogContent data-testid="outer-dialog" aria-describedby={undefined}>
    <DialogHeader><DialogTitle>Enter regression</DialogTitle></DialogHeader>
    <form onSubmit={(event) => { event.preventDefault(); counts.submit++; }}>
     <input data-testid="name" value={name} onChange={(event) => setName(event.target.value)} />
     <textarea data-testid="multiline" defaultValue="" />
     <input data-testid="keep" data-keep-enter="" onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); counts.kept++; } }} />
     <input data-testid="picker" role="combobox" aria-expanded="false" />
     <div data-testid="editable" contentEditable suppressContentEditableWarning>Notes</div>
     {footer}
    </form>
   </DialogContent>
  </Dialog>
  <Dialog open={nestedOpen} onOpenChange={setNestedOpen}>
   <DialogContent data-testid="inner-dialog" aria-describedby={undefined}>
    <DialogHeader><DialogTitle>Nested dialog</DialogTitle></DialogHeader>
    <input data-testid="inner-name" defaultValue="Inner draft" />
    {config.nested !== "no-footer" && <DialogFooter>
     <Button disabled={config.nested === "disabled"} onClick={() => counts.inner++}>Nested primary</Button>
    </DialogFooter>}
   </DialogContent>
  </Dialog>
 </>;
}
createRoot(document.getElementById("root")!).render(<Harness />);
`;

type Snapshot = {
 confirm: number; cancel: number; alternate: number; submit: number; inner: number; kept: number;
 open: boolean; name: string; nestedOpen: boolean;
};

browserTest("VSHELL-111-01: semantic Enter preserves RU/EN drafts and disabled primaries, native Cancel and submit", async () => {
 await withBrowserFixture({ entrySource: FIXTURE }, async (page) => {
  const configure = async (patch: Record<string, unknown> = {}, target = "name") => {
   await page.evaluate(`window.__fixture.configure(${JSON.stringify(patch)})`);
   await page.wait(80);
   await page.evaluate(`document.querySelector('[data-testid="${target}"]').focus()`);
  };
  const snapshot = () => page.evaluate<Snapshot>("window.__fixture.snapshot()");
  for (const lang of ["en", "ru"]) {
   await configure({ lang, disabled: true });
   expect(await page.evaluate("document.querySelector('[data-testid=cancel]').textContent")).toBe(lang === "ru" ? "Отмена" : "Cancel");
   await page.pressKey("Enter", "Enter", 13);
   expect(await snapshot()).toMatchObject({ open: true, name: "Audit-only voice draft 54321", confirm: 0, cancel: 0, submit: 0 });

   await configure({ lang });
   await page.pressKey("Enter", "Enter", 13);
   expect(await snapshot()).toMatchObject({ confirm: 1, cancel: 0, submit: 0 });
   expect(await page.evaluate("document.querySelector('[data-testid=confirm]').dataset.variant")).toBe("default");

   await configure({ lang }, "cancel");
   await page.pressKey("Enter", "Enter", 13);
   expect(await snapshot()).toMatchObject({ open: false, confirm: 0, cancel: 1 });
  }
  for (const kind of ["two-primary", "explicit"]) {
   await configure({ kind, disabled: true, lang: "ru" });
   await page.pressKey("Enter", "Enter", 13);
   expect(await snapshot()).toMatchObject({ confirm: 0, alternate: 0, cancel: 0, submit: 0, open: true });
   // Trusted repeat: a synthetic dispatchEvent does not run native implicit form submission.
   await page.pressKey("Enter", "Enter", 13, 60, { autoRepeat: true });
   expect(await snapshot()).toMatchObject({ confirm: 0, alternate: 0, cancel: 0, submit: 0, open: true });
  }
  for (const kind of ["destructive", "explicit"]) {
   await configure({ kind });
   await page.pressKey("Enter", "Enter", 13);
   expect(await snapshot()).toMatchObject({ confirm: 1, alternate: 0, cancel: 0, submit: 0 });
  }
  await configure({ kind: "cancel-only", lang: "ru" });
  await page.pressKey("Enter", "Enter", 13);
  expect(await snapshot()).toMatchObject({ confirm: 0, cancel: 0, open: true });
  await page.evaluate("document.querySelector('[data-testid=confirm]').focus()");
  await page.pressKey("Enter", "Enter", 13);
  expect(await snapshot()).toMatchObject({ cancel: 1, open: false });

  await configure({ kind: "native-submit" });
  await page.pressKey("Enter", "Enter", 13);
  expect(await snapshot()).toMatchObject({ submit: 1, confirm: 0, cancel: 0 });
  await page.pressKey("Enter", "Enter", 13, 60, { autoRepeat: true });
  expect(await snapshot()).toMatchObject({ submit: 1, confirm: 0, cancel: 0 });
  await configure({ kind: "native-submit", disabled: true });
  await page.pressKey("Enter", "Enter", 13);
  expect(await snapshot()).toMatchObject({ submit: 0, cancel: 0, open: true });

  for (const target of ["multiline", "picker", "editable", "keep"]) {
   await configure({}, target);
   await page.pressKey("Enter", "Enter", 13);
   expect(await snapshot()).toMatchObject({ confirm: 0, cancel: 0, submit: 0 });
   if (target === "multiline") expect(await page.evaluate("document.querySelector('[data-testid=multiline]').value")).toBe("\n");
   if (target === "keep") expect((await snapshot()).kept).toBe(1);
  }
  await configure();
  for (const extra of [{ shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { repeat: true }, { isComposing: true }]) {
   await page.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...${JSON.stringify(extra)} }))`);
  }
  expect(await snapshot()).toMatchObject({ confirm: 0, cancel: 0, submit: 0 });
  await page.evaluate('window.addEventListener("keydown", event => event.preventDefault(), { capture: true, once: true })');
  await page.pressKey("Enter", "Enter", 13);
  expect(await snapshot()).toMatchObject({ confirm: 0, cancel: 0, submit: 0 });
 });
}, 60000);

browserTest("VSHELL-111-01: the topmost nested dialog owns Enter even without a confirm action", async () => {
 await withBrowserFixture({ entrySource: FIXTURE }, async (page) => {
  for (const nested of ["no-footer", "disabled", "enabled"]) {
   await page.evaluate(`window.__fixture.configure({ nested: "${nested}", lang: "ru" })`);
   await page.wait(80);
   await page.evaluate("document.querySelector('[data-testid=inner-name]').focus()");
   await page.pressKey("Enter", "Enter", 13);
   expect(await page.evaluate<Snapshot>("window.__fixture.snapshot()")).toMatchObject({
    confirm: 0, cancel: 0, alternate: 0, submit: 0, inner: nested === "enabled" ? 1 : 0, nestedOpen: true,
   });
  }
 });
}, 60000);
