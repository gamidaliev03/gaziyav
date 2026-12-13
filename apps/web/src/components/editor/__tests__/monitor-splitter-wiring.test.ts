import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "bun:test";
import {
	createSourceTransportController,
	type SourceMediaElementLike,
} from "../panels/assets/source/source-controller";

// JSX wiring contracts that need a browser DOM for an interaction test, plus behavioral controller guards
// covering media pause events during reverse shuttle and pending playback.
const sourceMonitor = readFileSync(fileURLToPath(new URL("../panels/assets/source/source-monitor.tsx", import.meta.url)), "utf8");
const editorPage = readFileSync(fileURLToPath(new URL("../../../app/editor/[project_id]/page.tsx", import.meta.url)), "utf8");

function makeMockMedia(playImpl?: () => Promise<void>): SourceMediaElementLike {
	let paused = true;
	const media: SourceMediaElementLike = {
		currentTime: 2,
		duration: 10,
		get paused() {
			return paused;
		},
		playbackRate: 1,
		play: () => {
			if (playImpl) return playImpl();
			paused = false;
			return Promise.resolve();
		},
		pause: () => {
			paused = true;
		},
	};
	return media;
}

describe("Source monitor pause & splitter wiring", () => {
	test("Source video and audio both wire onPause through controllerRef.current?.onMediaPause(requestToken)", () => {
		const pauseHooks = sourceMonitor.match(/onPause=\{\(\) => controllerRef\.current\?\.onMediaPause\(requestToken\)\}/g);
		expect(pauseHooks).toHaveLength(2);
		expect(sourceMonitor).toMatch(/<video[\s\S]*?onPause=\{\(\) => controllerRef\.current\?\.onMediaPause\(requestToken\)\}/);
		expect(sourceMonitor).toMatch(/<audio[\s\S]*?onPause=\{\(\) => controllerRef\.current\?\.onMediaPause\(requestToken\)\}/);
	});

	test("onMediaPause ignores pause events during reverse shuttle and pending play, while stopping forward playback", async () => {
		let resolvePlay!: () => void;
		let pendingPromise: Promise<void> | null = null;
		const media = makeMockMedia(() => {
			pendingPromise = new Promise<void>((resolve) => {
				resolvePlay = resolve;
			});
			return pendingPromise;
		});
		const scheduled = new Map<number, (ts: number) => void>();
		let nextRaf = 1;
		const controller = createSourceTransportController({
			asset: { id: "asset-pause-test", name: "clip.mp4", type: "video", duration: 10, fps: 30 },
			hasSourceUrl: true,
			getMedia: () => media,
			raf: (cb) => {
				const id = nextRaf++;
				scheduled.set(id, cb);
				return id;
			},
			caf: (id) => {
				scheduled.delete(id);
			},
			now: () => 1000,
		});

		try {
			// 1. Reverse shuttle pauses the HTML element and drives currentTime via rAF: onMediaPause must NOT stop it.
			controller.shuttle(-1);
			expect(controller.getSnapshot().mode).toBe("reverse");
			expect(controller.getSnapshot().playing).toBe(true);
			controller.onMediaPause(controller.getRequestToken());
			expect(controller.getSnapshot().mode).toBe("reverse");
			expect(controller.getSnapshot().playing).toBe(true);

			// 2. Pending forward play (play() promise unresolved): onMediaPause must NOT abort pending playback.
			controller.stop();
			controller.play();
			expect(controller.getSnapshot().mode).toBe("pending");
			controller.onMediaPause(controller.getRequestToken());
			expect(controller.getSnapshot().mode).toBe("pending");

			// 3. Once forward playback is active, a stale token is ignored, while a matching token stops playback.
			resolvePlay();
			await pendingPromise;
			expect(controller.getSnapshot().mode).toBe("forward");
			expect(controller.getSnapshot().playing).toBe(true);

			controller.onMediaPause(controller.getRequestToken() - 1);
			expect(controller.getSnapshot().mode).toBe("forward");
			expect(controller.getSnapshot().playing).toBe(true);

			controller.onMediaPause(controller.getRequestToken());
			expect(controller.getSnapshot().mode).toBe("stopped");
			expect(controller.getSnapshot().playing).toBe(false);
		} finally {
			controller.dispose();
		}
	});

	test("double-click reset rebuilds the compact top panel group at its defaultSize", () => {
		// react-resizable-panels reads defaultSize on mount. Without revision in this key resetGroup only changed the store;
		// the already-mounted group kept the very split the double-click was meant to reset.
		expect(editorPage).toContain('key={`compact-top:${revision}:${folded ? "folded" : "open"}`}');
	});
});
