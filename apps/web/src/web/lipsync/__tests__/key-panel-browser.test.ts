import { expect, test } from "bun:test";
import { findChromeExecutable, withBrowserFixture } from "@/components/ui/__tests__/_browser-harness";

const fixture = `
import React, { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { KeyPanel } from "@/web/lipsync/key-panel";
const originalSet = Storage.prototype.setItem, originalRemove = Storage.prototype.removeItem;
window.__denyWrite = true;
Storage.prototype.setItem = function(k, v) { if(k === "gz-web-wavespeed-key" && window.__denyWrite) throw new Error("Storage disabled"); originalSet.call(this, k, v); };
Storage.prototype.removeItem = function(k) { if(k === "gz-web-wavespeed-key" && window.__denyRemove) throw new Error("Removal denied"); originalRemove.call(this, k); };
window.__successes = [];
window.__connected = 0;
window.__type = () => {
  const input = document.querySelector('[data-web-key-input]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "only-a-fixture-test-value");
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
function Harness() {
  useEffect(() => { window.__ready = true; }, []);
  return <KeyPanel lang="ru" onConnected={() => { window.__connected++; }} />;
}
createRoot(document.getElementById("root")).render(<Harness/>);
`;
const refresh = '() => ({ refresh: async () => {} })';
const stubs = {
  "@/fal/client": "export const useFal = { getState: " + refresh + " };",
  "@/cloud/client": "export const usePoint = { getState: " + refresh + " };",
  "@/studio/client/actions": "export const refreshServer = async () => {};",
  "@hugeicons/core-free-icons": "export const Cancel01Icon=null,ViewIcon=null,ViewOffSlashIcon=null,Tick02Icon=null,ArrowUp01Icon=null,ArrowDown01Icon=null;",
  "./adapter": "export const browserWaveProvider = () => ({checkConnection: async () => ({ok:true,balance:5}), balance: async () => 5});",
  "sonner": "export const toast = { success: text => window.__successes.push(text) };",
};
test.skipIf(!findChromeExecutable())("browser WaveSpeed settings never claim success when storage rejects connect or disconnect", async () => {
  await withBrowserFixture({
    entrySource: fixture, stubs, width: 820, height: 470,
    bodyHtml: '<main style="padding:24px;max-width:800px;margin:auto"><div id="root"></div></main>',
  }, async page => {
    const evidence = async (name: string) => {
      const dir = process.env.GAZIYAV_AI_QA_SCREEN_DIR;
      if (dir) await Bun.write(`${dir}/${name}.png`, Buffer.from(await page.captureScreenshot(), "base64"));
    };
    const waitFor = async (expression: string) => {
      for (let i=0;i<40;i++) {
        if (await page.evaluate(expression)) return;
        await page.wait(25);
      }
      throw new Error("Timed out waiting for the expected settings UI");
    };
    expect(await page.evaluate('document.querySelector("[data-web-key-input]").getAttribute("aria-label")')).toBe("API-ключ WaveSpeed");
    expect(await page.evaluate('document.querySelector("[data-web-llm-select]").getAttribute("aria-label")')).toBe("Модель ИИ-монтажёра");
    await page.evaluate("window.__type()");
    await waitFor('!document.querySelector("[data-web-key-save]").disabled');
    await page.evaluate('document.querySelector("[data-web-key-save]").click()');
    await waitFor('!!document.querySelector("[data-web-key-error]")');
    expect(await page.evaluate('document.querySelector("[data-web-key-error]").textContent')).toContain("не сохранил");
    expect(await page.evaluate("window.__successes")).toEqual([]);
    expect(await page.evaluate('document.querySelector("[data-web-key-input]").value.length > 0')).toBe(true);
    expect(await page.evaluate("window.__connected")).toBe(0);
    await evidence("wavespeed-storage-save-denied");
    await page.evaluate('window.__denyWrite = false; document.querySelector("[data-web-key-save]").click()');
    await waitFor('window.__connected === 1 && !!document.querySelector("[data-web-key-disconnect]")');
    await page.evaluate('window.__denyRemove = true; document.querySelector("[data-web-key-disconnect]").click()');
    await waitFor('!!document.querySelector("[data-web-key-error]")');
    expect(await page.evaluate('document.querySelector("[data-web-key-error]").textContent')).toContain("Не удалось удалить");
    expect(await page.evaluate("window.__successes.length")).toBe(1);
    await evidence("wavespeed-storage-removal-denied");
    expect(await page.evaluate('!!document.querySelector("[data-web-key-disconnect]")')).toBe(true);
    await page.evaluate('window.__denyRemove = false; document.querySelector("[data-web-key-disconnect]").click()');
    await waitFor('!!document.querySelector("[data-web-key-input]") && window.__successes.length === 2');
    expect(await page.evaluate('document.querySelector("[data-web-key-error]")')).toBeNull();
  });
}, 60_000);
