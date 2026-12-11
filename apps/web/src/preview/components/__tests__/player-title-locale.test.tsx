import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { withBrowserFixture } from "../../../components/ui/__tests__/_browser-harness";

const INDEX_PATH = join(import.meta.dir, "..", "index.tsx");
const PLAYER_TITLE_PATH = join(import.meta.dir, "..", "player-title.tsx");

describe("P3 PlayerTitle live locale subscription (RU↔EN without reload)", () => {
	test("production PlayerTitle subscribes via useT() while PreviewCanvas stays unsubscribed during playback", () => {
		const titleSrc = readFileSync(PLAYER_TITLE_PATH, "utf8");
		const indexSrc = readFileSync(INDEX_PATH, "utf8");
		expect(titleSrc).toContain("useT()");
		expect(titleSrc).toContain('data-player-title-text=""');
		expect(titleSrc).toContain('("Player")');
		expect(indexSrc).toContain('from "./player-title"');
		expect(indexSrc).not.toContain("useT(");
	});

	test("production PlayerTitle updates live RU→EN and EN→RU in both normal (sr-only) and fullscreen modes in Headless Chromium", async () => {
		const entrySource = `
import React from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { setLanguage } from "@/i18n";
import { PlayerTitle } from "@/preview/components/player-title";

function Harness() {
	const [fs, setFs] = React.useState(false);
	return (
		<div>
			{fs ? (
				<div className="studio-titlebar flex h-9 items-center px-3 text-sm font-medium" data-player-title="" data-mode="fullscreen">
					<PlayerTitle />
				</div>
			) : (
				<div className="sr-only" data-player-title="" data-mode="normal">
					<PlayerTitle />
				</div>
			)}
			<button id="toggle-fs" onClick={() => setFs((v) => !v)}>fs</button>
			<button id="set-ru" onClick={() => setLanguage("ru")}>ru</button>
			<button id="set-en" onClick={() => setLanguage("en")}>en</button>
		</div>
	);
}

const root = createRoot(document.getElementById("root")!);
flushSync(() => root.render(<Harness />));
(window as unknown as { __ready?: boolean }).__ready = true;
`;
		await withBrowserFixture({ entrySource, width: 720, height: 400 }, async ({ evaluate, wait }) => {
			const readState = async () =>
				evaluate<{ mode: string | null; text: string; visible: boolean }>(`(() => {
					const wrap = document.querySelector("[data-player-title]");
					const span = document.querySelector("[data-player-title-text]");
					const rect = wrap?.getBoundingClientRect();
					return {
						mode: wrap?.getAttribute("data-mode") ?? null,
						text: span?.textContent ?? "",
						visible: Boolean(rect && rect.width > 10 && rect.height > 10),
					};
				})()`);

			await evaluate(`document.getElementById("set-ru").click()`);
			await wait(30);
			expect(await readState()).toEqual({ mode: "normal", text: "Плеер", visible: false });

			await evaluate(`document.getElementById("set-en").click()`);
			await wait(30);
			expect(await readState()).toEqual({ mode: "normal", text: "Player", visible: false });

			await evaluate(`document.getElementById("set-ru").click()`);
			await wait(30);
			expect(await readState()).toEqual({ mode: "normal", text: "Плеер", visible: false });

			await evaluate(`document.getElementById("toggle-fs").click()`);
			await wait(30);
			expect(await readState()).toEqual({ mode: "fullscreen", text: "Плеер", visible: true });

			await evaluate(`document.getElementById("set-en").click()`);
			await wait(30);
			expect(await readState()).toEqual({ mode: "fullscreen", text: "Player", visible: true });

			await evaluate(`document.getElementById("set-ru").click()`);
			await wait(30);
			expect(await readState()).toEqual({ mode: "fullscreen", text: "Плеер", visible: true });
		});
	});
});
