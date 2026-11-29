// The pinned road (docs/OWN-GPU.md §6) against the stand-in worker of GaziyavShell/test/fake-vast.mjs on loopback:
// the keyed handshake, the token never reaching a socket whose certificate is not the pin, ranged resumable upload,
// ranged hash-checked download, and the CONNECT tunnel through a proxy (the app's proxy).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { makeCert, startMiniWorker } from "../../../../../../GaziyavShell/test/fake-vast.mjs";
import { hello, type Link, RoadError, send, sendJson } from "./client";
import { download, sha256File, upload } from "./files";

const TOKEN = crypto.randomBytes(32).toString("hex");
let w: Awaited<ReturnType<typeof startMiniWorker>>;
let link: Link;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-road-"));

beforeAll(async () => {
	w = await startMiniWorker({ env: { GZ_TOKEN: TOKEN, GZ_LEASE_SECONDS: "600" }, mode: { readyMs: 0 } });
});
afterAll(async () => {
	await w.close();
	fs.rmSync(dir, { recursive: true, force: true });
});

describe("handshake", () => {
	test("the right token: the pin is the certificate's sha256", async () => {
		const h = await hello({ host: "127.0.0.1", port: w.port }, TOKEN, { proxy: () => null });
		expect(h.fp).toBe(w.fp);
		link = { addr: { host: "127.0.0.1", port: w.port }, token: TOKEN, fp: h.fp };
		// /hello carried no token
		expect(w.state.requests.filter((r: { path: string; authed: boolean }) => r.path === "/hello" && r.authed).length).toBe(0);
	});
	test("a machine that does not hold the token is refused", async () => {
		expect(hello({ host: "127.0.0.1", port: w.port }, "another-token", { proxy: () => null })).rejects.toThrow(RoadError);
	});
	test("the bundle goes up once, authenticated", async () => {
		const ans = await send(link, "PUT", "/bundle", { body: Buffer.from("bundle bytes"), proxy: () => null });
		ans.body.resume();
		expect(ans.status).toBe(200);
		const health = await sendJson<{ ready: boolean }>(link, "GET", "/v1/health", undefined, { proxy: () => null });
		expect(typeof health.ready).toBe("boolean");
	});
});

describe("the token never goes to an unchecked socket", () => {
	test("a server with another certificate gets no byte after the TLS handshake", async () => {
		const cert = makeCert(path.join(dir, "impostor"));
		const seen: Buffer[] = [];
		const server = tls.createServer({ key: cert.key, cert: cert.cert }, (s) => {
			s.on("data", (c) => seen.push(c));
		});
		await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
		const port = (server.address() as net.AddressInfo).port;
		const bad: Link = { addr: { host: "127.0.0.1", port }, token: TOKEN, fp: w.fp };
		let why = "";
		try {
			await send(bad, "GET", "/v1/health", { proxy: () => null });
		} catch (e) {
			why = (e as RoadError).why;
		}
		await new Promise((r) => setTimeout(r, 100));
		expect(why).toBe("pin");
		expect(Buffer.concat(seen).length).toBe(0);
		server.close();
	});
});

describe("files", () => {
	test("upload resumes after a cut piece and lands whole", async () => {
		const file = path.join(dir, "clip.bin");
		fs.writeFileSync(file, crypto.randomBytes(3 * 1024 * 1024 + 123));
		const sha = await sha256File(file);
		w.mode.dropPut = true;
		const sent = await upload(link, file, sha, { piece: 1024 * 1024, proxy: () => null });
		expect(w.state.whole.has(sha)).toBe(true);
		expect(sent).toBeGreaterThan(0);
		// a second send sends nothing
		expect(await upload(link, file, sha, { proxy: () => null })).toBe(0);
	});
	test("download resumes after a cut and checks the hash", async () => {
		const { id } = await sendJson<{ id: string }>(link, "POST", "/v1/jobs", { model: "own/z-image-turbo", input: { prompt: "a cat" }, key: "k1" }, { proxy: () => null });
		for (;;) {
			const s = await sendJson<{ status: string }>(link, "GET", `/v1/jobs/${id}`, undefined, { proxy: () => null });
			if (s.status === "done") break;
			await new Promise((r) => setTimeout(r, 200));
		}
		w.mode.dropOut = true;
		const dest = path.join(dir, "out.png");
		await download(link, id, 0, dest, { proxy: () => null });
		expect(fs.readFileSync(dest).subarray(1, 4).toString()).toBe("PNG");
		expect(fs.existsSync(`${dest}.part`)).toBe(false);
		// the same key is the same job
		const again = await sendJson<{ id: string }>(link, "POST", "/v1/jobs", { model: "own/z-image-turbo", input: { prompt: "a cat" }, key: "k1" }, { proxy: () => null });
		expect(again.id).toBe(id);
	});
});

describe("through the proxy", () => {
	test("a non-loopback address is reached by CONNECT on the proxy, TLS inside", async () => {
		const tunnels: string[] = [];
		const proxy = http.createServer();
		proxy.on("connect", (req, client, head) => {
			tunnels.push(String(req.url));
			// every target is the stand-in worker (the address asked for is a documentation address)
			const up = net.connect(w.port, "127.0.0.1", () => {
				client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
				up.write(head);
				up.pipe(client);
				client.pipe(up);
			});
			up.on("error", () => client.destroy());
		});
		await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", () => r()));
		const px = `http://127.0.0.1:${(proxy.address() as net.AddressInfo).port}`;
		const remote = { host: "203.0.113.7", port: 41234 };
		const h = await hello(remote, TOKEN, { proxy: () => px });
		expect(h.fp).toBe(w.fp);
		const health = await sendJson<{ v: string }>({ addr: remote, token: TOKEN, fp: h.fp }, "GET", "/v1/health", undefined, { proxy: () => px });
		expect(health.v).toBe("fake-1");
		expect(tunnels.every((t) => t === "203.0.113.7:41234")).toBe(true);
		expect(tunnels.length).toBe(2);
		proxy.close();
	});
	test("a proxy that refuses (the proxy down) fails the request, never goes direct", async () => {
		const proxy = http.createServer();
		proxy.on("connect", (_req, client) => {
			client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
		});
		await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", () => r()));
		const px = `http://127.0.0.1:${(proxy.address() as net.AddressInfo).port}`;
		let why = "";
		try {
			await hello({ host: "203.0.113.7", port: 41234 }, TOKEN, { proxy: () => px });
		} catch (e) {
			why = (e as RoadError).why;
		}
		expect(why).toBe("proxy");
		proxy.close();
	});
});
