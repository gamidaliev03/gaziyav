import { expect, test } from "bun:test";
import path from "node:path";
import { findChromeExecutable, withBrowserFixture } from "@/components/ui/__tests__/_browser-harness";

const browserTest = test.skipIf(!findChromeExecutable());
const WEB_ROOT = path.resolve(import.meta.dir, "../../..");

// Only unrelated settings sections/integration effects are stubbed. The dialog, Edit rows, NumberField,
// preference/draft stores, parser, language runtime and UI controls all come from production source.
const STUBS = {
 "@/components/ui/icon": "export const HugeiconsIcon = () => null; export const fold = () => null;",
 "@hugeicons/core-free-icons": `export * from ${JSON.stringify(Bun.resolveSync("@hugeicons/core-free-icons", WEB_ROOT))};`,
 "@/timeline/creation": "export const setStillSeconds = () => {};",
 "./project-defaults": "export const ProjectDefaultsSync = () => null;",
 "./ai-section": "export const AiSection = () => null;",
 "./ondevice-slot": "export const OndeviceSlot = () => null;",
 "@/mcp/claude-section": "export const ClaudeSection = () => null;",
 "@/mcp/codex-section": "export const CodexSection = () => null;",
 "@/share/components/share-settings": "export const ShareSettings = () => null;",
 "@/ondevice/components/ondevice-dialogs": "export const LibraryRow = () => null;",
 "@/export/build/cache-client": "export const clearContentCache=async()=>{}, clearExportCache=async()=>{}, readContentCacheInfo=async()=>null, readExportCacheInfo=async()=>null;",
 "@/export/build/switch": "export const buildExportOn = () => false;",
 "@/themes/appearance-section": "export const AppearanceSection = () => null;",
};

const FIXTURE = `
import React, { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { SettingsDialog, useDraft } from "@/settings/settings-dialog";
import { useSettingsStore } from "@/settings/settings-store";
import { setLanguage } from "@/i18n";

useSettingsStore.setState({ open: true, section: "edit" });
function Harness() {
 useEffect(() => {
  (window as any).__fixture = {
   language: setLanguage,
   drafts: () => useDraft.getState().rawNumbers,
   edit: (id, value) => {
    const input = document.querySelector('[data-setting="' + id + '"]') as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
   },
  };
  (window as any).__ready = true;
 }, []);
 return <SettingsDialog />;
}
createRoot(document.getElementById("root")!).render(<Harness />);
`;

type FieldState = {
 id: string;
 name: string;
 labelId: string;
 helpIds: string[];
 description: string;
 value: string;
 invalid: string | null;
 labelInRow: boolean;
};

const READ_FIELDS = `["step-frames", "image-duration"].map((id) => {
 const input = document.querySelector('[data-setting="' + id + '"]');
 const labelId = input.getAttribute("aria-labelledby");
 const label = labelId ? document.getElementById(labelId) : null;
 const helpIds = (input.getAttribute("aria-describedby") || "").split(/\\s+/).filter(Boolean);
 return {
  id, name: label?.textContent || "", labelId,
  helpIds, description: helpIds.map(id => document.getElementById(id)?.textContent || "").join(" "),
  value: input.value, invalid: input.getAttribute("aria-invalid"),
  labelInRow: !!label && label.closest("[data-setting-row]") === input.closest("[data-setting-row]"),
 };
})`;

browserTest("VSHELL-111-02: both actual Edit number fields keep visible names and separate help/errors in EN and RU", async () => {
 await withBrowserFixture({
  entrySource: FIXTURE, stubs: STUBS,
  bodyHtml: `<div id="root"></div><script>window.process={env:{}}; window.__fixtureErrors=[]; addEventListener("error", e=>{window.__fixtureErrors.push(e.message); window.__ready=true}); addEventListener("unhandledrejection", e=>{window.__fixtureErrors.push(String(e.reason)); window.__ready=true});</script>`,
 }, async (page) => {
  expect(await page.evaluate("window.__fixtureErrors")).toEqual([]);
  const fields = () => page.evaluate<FieldState[]>(READ_FIELDS);
  const original = await fields();
  expect(original.map((field) => field.name)).toEqual(["Step forward or back many", "Image duration"]);
  expect(original.map((field) => field.value)).toEqual(["10", "5"]);
  expect(new Set(original.map((field) => field.labelId)).size).toBe(2);
  for (const field of original) {
   expect(field.labelInRow).toBe(true);
   expect(field.helpIds).toHaveLength(1);
   expect(field.helpIds).not.toContain(field.labelId);
   expect(field.description.length).toBeGreaterThan(20);
   expect(field.invalid).toBeNull();
  }

  await page.evaluate('window.__fixture.language("ru")');
  await page.wait(80);
  const russian = await fields();
  expect(russian.map((field) => field.name)).toEqual(["Большой шаг вперёд или назад", "Длительность картинки"]);
  expect(russian.map((field) => field.labelId)).toEqual(original.map((field) => field.labelId));
  expect(russian[0].description).toContain("Большой шаг курсора");
  expect(russian[1].description).toContain("Сколько длится");

  await page.evaluate('window.__fixture.edit("step-frames", "0"); window.__fixture.edit("image-duration", "bad")');
  await page.wait(80);
  expect(await page.evaluate("window.__fixture.drafts()")).toEqual({ "step-frames": "0", "image-duration": "bad" });
  const invalid = await fields();
  for (let i = 0; i < invalid.length; i++) {
   expect(invalid[i].name).toBe(russian[i].name);
   expect(invalid[i].invalid).toBe("true");
   expect(invalid[i].helpIds).toHaveLength(2);
   expect(invalid[i].helpIds).not.toContain(invalid[i].labelId);
   expect(invalid[i].description).toContain(i === 0 ? "100" : "60");
  }

  // Mount another actual tab, then return: raw drafts and both label relationships survive.
  await page.evaluate('document.querySelector("[data-settings-section=general]").click()');
  await page.wait(50);
  await page.evaluate('document.querySelector("[data-settings-section=edit]").click()');
  await page.wait(50);
  const remounted = await fields();
  expect(remounted.map((field) => field.name)).toEqual(russian.map((field) => field.name));
  expect(remounted.map((field) => field.value)).toEqual(["0", "bad"]);
  expect(remounted.every((field) => field.labelInRow)).toBe(true);

  for (const id of ["step-frames", "image-duration"]) {
   await page.evaluate(`document.querySelector('[data-setting-revert="${id}"]').click()`);
   await page.wait(40);
   expect(await page.evaluate("document.activeElement?.getAttribute('data-setting')")).toBe(id);
  }
  const reverted = await fields();
  expect(reverted.map((field) => field.value)).toEqual(["10", "5"]);
  expect(reverted.every((field) => field.invalid === null && field.helpIds.length === 1)).toBe(true);
  await page.evaluate('window.__fixture.language("en")');
  await page.wait(60);
  expect((await fields()).map((field) => field.name)).toEqual(original.map((field) => field.name));
 });
}, 60000);
