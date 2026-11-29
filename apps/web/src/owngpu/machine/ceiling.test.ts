import { expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FAKE_VAST_KEY, startFakeVast } from "../../../../../../GaziyavShell/test/fake-vast.mjs";
import { HostBook } from "../host/hostbook";
import { VastHost } from "../host/vast";
import { hello, send, sendJson } from "../transport/client";
import { download, upload } from "../transport/files";
import { realClock } from "./clock";
import { Controller, DEFAULT_PREFS } from "./controller";
import { Ledger } from "./ledger";
test("no fast card under its ceiling: the light card's build is taken; none under either: one sentence with the cheapest price, nothing rented", async () => {
	const fake = await startFakeVast();
	fake.mode.bootMs = 100;
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ceil-"));
	const f = path.join(dir, "w.tgz");
	fs.writeFileSync(f, crypto.randomBytes(100));
	const np = () => null;
	const c = new Controller({ host: new VastHost({ key: () => FAKE_VAST_KEY, base: fake.base, pollGapMs: 50 }), ledger: new Ledger(path.join(dir, "l.json")), book: new HostBook(path.join(dir, "b.json")), clock: realClock,
		road: { hello: (a, t, o) => hello(a, t, { ...o, proxy: np }), json: (l, m, p, b, o) => sendJson(l, m, p, b, { ...o, proxy: np }), send: (l, m, p, o) => send(l, m, p, { ...o, proxy: np }), upload: (l, fl, s, o) => upload(l, fl, s, { ...o, proxy: np }), download: (l, j, n, d, o) => download(l, j, n, d, { ...o, proxy: np }) },
		bundle: () => ({ file: f, sha256: crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex"), image: "i", boot: "x" }), prefs: () => ({ ...DEFAULT_PREFS, capUsdHour: { light: 0.6, fast: 0.1, big: 2.5 } }) });
	const e = await c.ensureMachine({ model: "own/z-image-turbo", cls: "fast", packs: [], downloadGb: 1, also: ["light"] }).catch((x) => x);
	expect(e).toBeUndefined();
	expect(c.cls).toBe("light");
	expect([...fake.instances.values()].map((x) => x.offer.gpu_name)).toEqual(["RTX 4090"]);
	await c.release("user");
	const c2 = new Controller({ ...c.d, prefs: () => ({ ...DEFAULT_PREFS, capUsdHour: { light: 0.1, fast: 0.1, big: 2.5 } }) });
	const e2 = await c2.ensureMachine({ model: "own/z-image-turbo", cls: "fast", packs: [], downloadGb: 1, also: ["light"] }).catch((x) => x);
	expect(String(e2?.message)).toMatch(/^No card under \$0\.10 an hour right now; the cheapest is \$[\d.]+ an hour\.$/);
	expect(fake.instances.size).toBe(0);
	await fake.close();
}, 60000);
