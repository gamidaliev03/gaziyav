import { afterEach, expect, test } from "bun:test";
import { uploadOnce } from "../api";

const g = globalThis as unknown as { studioApp?: unknown; XMLHttpRequest?: unknown; fetch: typeof fetch };
const previous = { app: g.studioApp, xhr: g.XMLHttpRequest, fetch: g.fetch };
afterEach(() => {
	g.studioApp = previous.app;
	g.XMLHttpRequest = previous.xhr;
	g.fetch = previous.fetch;
});

/** Synthetic local transport, no provider/account/network. Same display metadata, different bytes. */
function file(bytes: string) {
	return new File([bytes], "same.mp4", { type: "video/mp4", lastModified: 1234 });
}
function transport() {
	g.studioApp = { pathForFile: () => "" };
	g.fetch = (async () => { throw new Error("External network forbidden in fixture"); }) as unknown as typeof fetch;
	const requests: Array<{ source: File; accept: (id: string) => void; reject: () => void }> = [];
	g.XMLHttpRequest = class {
		upload = {};
		status = 200;
		responseText = "";
		onload?: () => void;
		onerror?: () => void;
		open() {}
		setRequestHeader() {}
		send(source: File) {
			requests.push({ source, accept: fileId => {
				this.responseText = JSON.stringify({ fileId, duration: 3, hasAudio: true, hasVideo: true });
				this.onload?.();
			}, reject: () => this.onerror?.() });
		}
	};
	return requests;
}

test("AI upload of relinked media with the same asset ID and metadata uses the newly chosen File", async () => {
	const requests = transport();
	const a = file("red"), b = file("blu");
	const key = "media:synthetic-relinked-id";
	const first = uploadOnce(key, a);
	expect(uploadOnce(key, a)).toBe(first);
	requests[0]!.accept("local-red");
	expect((await first).fileId).toBe("local-red");
	expect((await uploadOnce(key, a)).fileId).toBe("local-red");
	expect(requests.length).toBe(1);
	const replaced = uploadOnce(key, b);
	// An actual File change must produce another local upload, not a stale accepted fileId.
	if (requests[1]) requests[1].accept("local-blue");
	expect((await replaced).fileId).toBe("local-blue");
	expect(requests.length).toBe(2);
	expect(await requests[0]!.source.text()).toBe("red");
	expect(await requests[1]!.source.text()).toBe("blu");
	const again = uploadOnce(key, b);
	expect(uploadOnce("voice:alias", b)).toBe(again);
	expect((await again).fileId).toBe("local-blue");
	expect(requests.length).toBe(2);
});

test("one in-flight failed upload cannot invalidate a different File sharing its media key", async () => {
	const requests = transport();
	const a = file("aaa"), b = file("bbb"), key = "media:synthetic-relink-during-upload";
	const old = uploadOnce(key, a);
	const next = uploadOnce(key, b);
	expect(uploadOnce(key, b)).toBe(next);
	const oldRejected = old.catch(() => "rejected");
	const nextSettled = next.then(x => x.fileId, () => "rejected");
	requests[0]!.reject();
	if (requests[1]) requests[1].accept("local-new");
	expect(await oldRejected).toBe("rejected");
	expect(await nextSettled).toBe("local-new");
	expect((await uploadOnce(key, b)).fileId).toBe("local-new");
	expect(requests.length).toBe(2);
	// The failed File remains retryable when explicitly chosen again.
	const retried = uploadOnce(key, a);
	requests[2]!.accept("local-old-retry");
	expect((await retried).fileId).toBe("local-old-retry");
});
