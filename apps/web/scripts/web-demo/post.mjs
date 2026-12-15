// Gaziyav in the browser — the site around the static export (script/web-demo.sh site):
//   node post.mjs <next out dir> <site dir> <apps/web/scripts/web-demo dir> <docs assets dir> <connect-hosts.json> [<apps/web>]
// Makes <site>/: the landing page (index.html English, ru/index.html Russian), editor/ (the export, every path made
// relative so the site works under any /<repo>/), the sample media, a service worker that keeps the site's own files
// for offline use, the web-app manifest, a strict Content-Security-Policy in every page (inline scripts by hash),
// 404.html, .nojekyll — then checks it: no file over 50 MB, no symlinks, no private or family words, sizes.
import { buildCheck } from "./check/build.mjs";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const [outDir, site, here, docs, hostsFile, webArg] = process.argv.slice(2);
const webDir = webArg ?? path.join(here, "../..");
if (!outDir || !site || !here) throw new Error("usage: post.mjs <out> <site> <here> <docs> <hosts>");
// Explicit owner/repo supports source archives and forks. CI supplies GITHUB_REPOSITORY by default.
function pagesRepository() {
	let name = process.env.GZ_PAGES_REPOSITORY || process.env.GITHUB_REPOSITORY;
	if (!name) {
		try {
			const url = execFileSync("git", ["-C", webDir, "remote", "get-url", "origin"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
			name = url.match(/^(?:https?:\/\/(?:[^/@]+@)?github\.com\/|ssh:\/\/(?:git@)?github\.com\/|git@github\.com:)([^/]+\/[^/]+?)\/?$/i)?.[1]?.replace(/\.git$/i, "");
		} catch {}
	}
	const match = name?.match(/^([a-z\d](?:[a-z\d-]{0,37}[a-z\d])?)\/([a-z\d_.-]{1,100})$/i);
	if (!match || match[2] === "." || match[2] === "..") throw new Error("Set GZ_PAGES_REPOSITORY=owner/repo or configure a GitHub origin.");
	const [, owner, repo] = match;
	const base = `https://${owner.toLowerCase()}.github.io/${repo.toLowerCase() === owner.toLowerCase()+".github.io" ? "" : repo+"/"}`;
	return text => text.replaceAll("https://{{OWNER}}.github.io/{{REPO}}/", base).replaceAll("{{OWNER}}", owner).replaceAll("{{REPO}}", repo);
}
const stampPages = pagesRepository();
const PREFIX = "/__GZDEMO__/";
// public/ folders the browser edition never uses (motion graphics, sticker packs, voice samples…); the sound pack
// (sfx/, 1.4 MB) stays: it is the Sounds tab of the browser edition
const PRUNE = new Set(["stickers", "montage-bundle", "montage-fonts", "faces", "samples", "open-graph", "icons", "logos", "landing-page-dark.png", "_headers", "browserconfig.xml", "manifest.json", "favicon.ico", "404.html", "404"]);
const PRUNE_DEEP = ["trending/voices", "mograph/covers", "mograph/tiles", "mograph/lottie"];
// public/ folders the editor's code names by absolute path: made relative to the page (always <site>/editor/)
const PUBLIC_DIRS = ["fonts", "effects", "text-tiles", "text-scenes", "trending", "shapes", "platform-guides", "brand", "mograph"];
const TEXT = new Set([".html", ".js", ".css", ".json", ".txt", ".webmanifest", ".svg", ".map"]);

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const rel = (from, to) => {
	const r = path.relative(from, to).split(path.sep).join("/");
	return r ? `${r}/` : "./";
};
const sha = (s) => `'sha256-${crypto.createHash("sha256").update(s).digest("base64")}'`;
const hosts = (() => {
	try {
		return JSON.parse(fs.readFileSync(hostsFile, "utf8")).connect ?? [];
	} catch {
		return [];
	}
})().map((h) => (h.startsWith("http") ? h : `https://${h}`));
fs.rmSync(site, { recursive: true, force: true });
const editor = path.join(site, "editor");
fs.mkdirSync(editor, { recursive: true });

// 1. the editor: the export without what the browser edition never uses
for (const entry of fs.readdirSync(outDir)) {
	if (PRUNE.has(entry)) continue;
	fs.cpSync(path.join(outDir, entry), path.join(editor, entry), { recursive: true, dereference: true });
}
// Tie every lazy-loaded palette asset to the licensed public source projection.
const resources = JSON.parse(fs.readFileSync(new URL("./editor-assets.json", import.meta.url), "utf8"));
const blobHash = (data) => crypto.createHash("sha1").update(`blob ${data.length}\0`).update(data).digest("hex");
const crlfAssets = new Set(["fonts/font-atlas.json", "fonts/bundled/licenses/oswald-OFL.txt"]);
for (const [name, digest] of Object.entries(resources)) {
	let data = fs.readFileSync(path.join(webDir, "public", name));
	// A Git text checkout may use LF. Reconstruct these two original CRLF blobs before the existing digest check.
	if (crlfAssets.has(name) && blobHash(data) !== digest) data = Buffer.from(data.toString("utf8").replace(/\r?\n/g, "\r\n"));
	if (blobHash(data) !== digest) throw new Error(`Unexpected browser asset: ${name}`);
	fs.mkdirSync(path.dirname(path.join(editor, name)), { recursive: true });
	fs.writeFileSync(path.join(editor, name), data);
}
fs.copyFileSync(new URL("./sound-library.json", import.meta.url), path.join(editor, "sound-library.json"));
for (const p of PRUNE_DEEP) fs.rmSync(path.join(editor, p), { recursive: true, force: true });
fs.cpSync(path.join(webDir, "src/demo/static/demo-boot.js"), path.join(editor, "demo-boot.js"));
const sampleDir = path.join(editor, "sample");
fs.mkdirSync(sampleDir, { recursive: true });
for (const name of ["clip-1.mp4", "clip-2.mp4", "clip-3.mp4", "music.m4a", "voice-en.m4a", "voice-ru.m4a"]) {
	fs.copyFileSync(path.join(here, "sample", name), path.join(sampleDir, name));
}
// 2. every path relative: the export's prefix, and the public folders the code names from the site's root.
// Worker scripts come out as «.ts» (GitHub Pages would serve them as MPEG video): renamed «.js».
const renamed = [];
const media = path.join(editor, "_next", "static", "media");
fs.rmSync(path.join(editor, "studio", "h3-sample.mp4"), { force: true });
// The bundled speech runtime is served once, from /ort/; skip the duplicated media asset.
if (fs.existsSync(media)) for (const f of fs.readdirSync(media)) if (/^ort-wasm.*\.wasm$/.test(f)) fs.rmSync(path.join(media, f));
if (fs.existsSync(media))
	for (const f of fs.readdirSync(media))
		if (f.endsWith(".ts")) {
			fs.renameSync(path.join(media, f), path.join(media, `${f.slice(0, -3)}.js`));
			renamed.push(f);
		}
// In scripts the prefix becomes the editor's folder worked out at run time — from the page (…/editor/) or from a
// worker inside it (…/editor/_next/…) — so chunks and workers load under any /<repo>/.
// In the page it stays «./» (the runtime matches its chunks by the page's own relative script paths); in a worker it is
// the absolute folder (a worker's «./» would be its own folder).
// A blob worker of the runtime (its chunks are TURBOPACK_WORKER_LOCATION + this path) also keeps «./».
const BASE_EXPR = `(typeof document!=="undefined"||/^blob:/.test(self.location.href)?"./":(function(h){var i=h.indexOf("/_next/");return i>=0?h.slice(0,i+1):new URL("./",h).href})(self.location.href))`;
const publicRe = new RegExp(`(["'\`(])/(${PUBLIC_DIRS.join("|")})/`, "g");
for (const file of walk(editor)) {
	if (!TEXT.has(path.extname(file))) continue;
	let s = fs.readFileSync(file, "utf8");
	const before = s;
	const dir = path.dirname(file);
	if (file.endsWith(".js")) {
		// scripts run in the page at <site>/editor/: their paths are the page's
		s = s.replace(/"\/__GZDEMO__\/([^"]*)"/g, (_m, rest) => `(${BASE_EXPR}+${JSON.stringify(rest)})`);
		s = s.split(PREFIX).join("./").split(PREFIX.slice(0, -1)).join(".");
		s = s.replace(publicRe, "$1./$2/");
		for (const f of renamed) s = s.split(f).join(`${f.slice(0, -3)}.js`);
		// the runtime's blob workers load chunks from the site's origin + the page's chunk path: from the editor's folder
		s = s.split("self.TURBOPACK_WORKER_LOCATION = ${JSON.stringify(location.origin)}").join('self.TURBOPACK_WORKER_LOCATION = ${JSON.stringify(new URL("./", location.href).href)}');
		// Worker bootstrap uses location.origin, which loses the Pages repo and editor
		// directories. Keep normal chunk identifiers relative for Next's hydration.
		if (path.basename(file).startsWith("turbopack-")) {
			const root = path.basename(file).startsWith("turbopack-worker-")
				? 'new URL("../../../",location.href).href' : 'location.href';
			s = s.replace(/new URL\(([^,]{1,60}),location\.origin\)/g, (_, name) => `new URL(${name},${root})`);
		}
		// The worker runtime keys its pending imports by URL. After rewriting to the Pages
		// subdirectory, register the same resolved URLs that importScripts receives.
		if (path.basename(file).startsWith("turbopack-worker-")) {
			const entry = /(\w+)\.reverse\(\),importScripts\.apply\(self,(\w+)\)/;
			if (!entry.test(s)) throw new Error("Worker bootstrap changed. Check lazy chunks and speech recognition.");
			s = s.replace(entry, "self.TURBOPACK_NEXT_CHUNK_URLS=$2.slice().reverse(),importScripts.apply(self,$2)");
		}
		// the caption style «karaoke» reads «word highlight» in Russian here (the public edition's word list)
		s = s.replace(/\u041a\u0430\u0440\u0430\u043e\u043a\u0435/g, "\u041f\u043e\u0434\u0441\u0432\u0435\u0442\u043a\u0430 \u0441\u043b\u043e\u0432").replace(/\u043a\u0430\u0440\u0430\u043e\u043a\u0435/g, "\u043f\u043e\u0434\u0441\u0432\u0435\u0442\u043a\u0430 \u0441\u043b\u043e\u0432");
	} else if (file.endsWith(".css")) {
		s = s.split(PREFIX).join(rel(dir, editor));
		s = s.replace(/url\((["']?)\/(fonts|effects|shapes|brand)\//g, (_m, q, d) => `url(${q}${rel(dir, editor)}${d}/`);
	} else {
		s = s.split(PREFIX).join(rel(dir, editor)).split(PREFIX.slice(0, -1)).join(rel(dir, editor).replace(/\/$/, ""));
		s = s.replace(publicRe, "$1./$2/");
	}
	if (s !== before) fs.writeFileSync(file, s);
}

// 3. the page: manifest, Content-Security-Policy with the hashes of its inline scripts
const connect = ["'self'", "blob:", "data:", ...hosts].join(" ");
function cspFor(html, { editorPage }) {
	const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => sha(m[1]));
	return [
		"default-src 'self'",
		// the editor: its WebAssembly engine, and the sound meters' audio worklet (a module the page writes itself, as a blob)
		`script-src 'self' ${[...new Set(inline)].join(" ")}${editorPage ? " 'wasm-unsafe-eval' blob:" : ""}`,
		"style-src 'self' 'unsafe-inline'",
		"img-src 'self' blob: data:",
		// the library's files play straight from where they live (Hugging Face, Mixkit: connect-hosts.json)
		`media-src ${connect}`,
		"font-src 'self' blob: data:",
		`connect-src ${connect}`,
		"worker-src 'self' blob:",
		"manifest-src 'self'",
		"frame-src 'none'",
		"object-src 'none'",
		"base-uri 'self'",
		"form-action 'none'",
	].join("; ");
}
// Let the start screen discover the renderer alongside the editor scripts on demand.
// A future build with several WASM files falls back to the bundler's normal discovery.
const chunksDir = path.join(editor, "_next", "static", "chunks");
const renderers = fs.readdirSync(chunksDir).filter((name) => /^[a-z\d_~.-]+\.wasm$/i.test(name));
const renderer = renderers.length === 1 ? `<meta name="gz-renderer" content="./_next/static/chunks/${renderers[0]}">` : "";
const editorHtml = path.join(editor, "index.html");
{
	let html = fs.readFileSync(editorHtml, "utf8");
	html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/g, "");
	// (an export made before the icon moved named ../favicon.png; the site's icon is icons/icon-32.png)
	html = html.split("../favicon.png").join("../icons/icon-32.png");
	const head = `<meta http-equiv="Content-Security-Policy" content="${cspFor(html, { editorPage: true })}"><meta name="referrer" content="no-referrer"><link rel="manifest" href="manifest.webmanifest"><link rel="apple-touch-icon" href="../icons/icon-180.png">`;
	const cover = stampPages("https://{{OWNER}}.github.io/{{REPO}}/og-170-en.jpg");
	const preview = `<meta property="og:type" content="website"><meta property="og:title" content="Gaziyav · Edit in your browser"><meta property="og:description" content="Bring your clips and music. Describe your cut and shape it on the timeline."><meta property="og:image" content="${cover}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="720"><meta property="og:image:alt" content="Gaziyav browser studio at sunset"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${cover}">`;
	html = html.replace(/<head>/, `<head>${head}${preview}${renderer}`);
	fs.writeFileSync(editorHtml, html);
}
fs.writeFileSync(
	path.join(editor, "manifest.webmanifest"),
	JSON.stringify(
		{
			name: "Gaziyav",
			short_name: "Gaziyav",
			description: "A free, open-source video editor that runs in your browser.",
			start_url: "./",
			scope: "./",
			display: "standalone",
			background_color: "#0b0a09",
			theme_color: "#0b0a09",
			icons: [
				{ src: "../icons/icon-192.png", sizes: "192x192", type: "image/png" },
				{ src: "../icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
			],
		},
		null,
		"\t",
	),
);

// 4. the landing page in two languages
const S = path.join(here, "site");
const TOUR = path.join(S, "tour");
fs.mkdirSync(path.join(site, "icons"));
for (const size of [32, 180, 192, 512]) {
	const name = `icon-${size}.png`;
	fs.copyFileSync(path.join(S, "icons", name), path.join(site, "icons", name));
}
fs.cpSync(path.join(S, "site.css"), path.join(site, "site.css"));
fs.cpSync(path.join(S, "site.js"), path.join(site, "site.js"));
const licenseBundle = ["LICENSE", "THIRD-PARTY-NOTICES.md"]
	.map((file) => `=== ${file} ===\n\n${fs.readFileSync(path.join(webDir, "../..", file), "utf8")}`)
	.join("\n");
fs.writeFileSync(path.join(site, "THIRD-PARTY-NOTICES.txt"), licenseBundle);
buildCheck(path.join(site, "subtitles", "index.html"));
fs.cpSync(path.join(S, "review"), path.join(site, "review"), { recursive: true });
for (const name of ["h3-sample-poster.webp", "h3-sample.mp4", "h3-timeline.webp", "hero-coast.mp4", "hero-coast.webp"]) {
	fs.copyFileSync(path.join(here, "coast", name), path.join(site, name));
}
for (const name of ["scene-coast.webp", "scene-tape.webp", "scene-circus.webp", "studio-ru.webp", "studio-en.webp"]) {
	fs.copyFileSync(path.join(here,"coast",name), path.join(site,name));
}
const TEXTS = JSON.parse(fs.readFileSync(path.join(S, "texts.json"), "utf8"));
const template = fs.readFileSync(path.join(S, "landing.html"), "utf8");
// Only Gaziyav’s own landing pages refer to the separate commission service.
const isOfficial = stampPages("{{OWNER}}/{{REPO}}").toLowerCase() === "gamidaliev03/gaziyav";
for (const lang of ["en", "ru"]) {
	const t = TEXTS[lang];
	const base = lang === "en" ? "./" : "../";
	// Use the actual browser studio for shared links, including forks and localized pages.
	fs.copyFileSync(path.join(here, "coast", `share-${lang}.jpg`), path.join(site, `og-170-${lang}.jpg`));
	const vars = {
		lang,
		base,
		path: lang === "en" ? "" : "ru/",
		homePath: lang === "en" ? "" : "ru/",
		ogLocale: lang === "en" ? "en_US" : "ru_RU",
		otherLang: lang === "en" ? "ru" : "en",
		otherName: lang === "en" ? "Русский" : "English",
		otherHref: lang === "en" ? "ru/" : "../",
		studioLink: isOfficial
			? `<aside class="commission" id="commission"><span>${t.t_commission}</span><a rel="noreferrer" href="https://gaziyav-studio.nicechaff9.chatgpt.site/?lang=${lang}">${t.t_commission_go} <span aria-hidden="true">↗</span></a></aside>`
			: "",
		tourLink: fs.existsSync(path.join(TOUR, `${lang}.html`)) ? `<a href="${base}tour/${lang}.html">${t.t_tour}</a>` : "",
		tourHero: fs.existsSync(path.join(TOUR, `${lang}.html`)) ? ` <a class="plain" href="${base}tour/${lang}.html" data-tour>${t.t_tour} →</a>` : "",
		...Object.fromEntries(Object.entries(t).map(([k, v]) => [k.startsWith("t_") ? k : k, v])),
	};
	let html = stampPages(template).replace(/\{\{(\w+)\}\}/g, (m, k) => k === "csp" ? m : (vars[k] ?? m));
	html = html.replace("{{csp}}", cspFor(html, { editorPage: false }));
	const dir = lang === "en" ? site : path.join(site, "ru");
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, "index.html"), html);
}
// the feature tour (the docs' deck, static pages + PDFs, kept in site/tour/), as it is, when it is there
if (fs.existsSync(path.join(TOUR, "index.html"))) {
	const dest = path.join(site, "tour");
	fs.cpSync(TOUR, dest, { recursive: true, dereference: true });
	for (const file of walk(dest).filter(name => name.endsWith(".html"))) {
		const html = stampPages(fs.readFileSync(file, "utf8"));
		for (const [, image] of html.matchAll(/\bsrc="(img\/[^"]+)"/g)) {
			if (!fs.existsSync(path.join(path.dirname(file), image))) throw new Error(`Missing tour image ${image} for ${path.basename(file)}`);
		}
		fs.writeFileSync(file, html);
	}
}

// 5. the old address, 404, .nojekyll
fs.mkdirSync(path.join(site, "demo"), { recursive: true });
fs.writeFileSync(path.join(site, "demo", "index.html"), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=../editor/"><title>Gaziyav</title></head><body><a href="../editor/">Gaziyav</a></body></html>\n`);
{
	const home = new URL(stampPages("https://{{OWNER}}.github.io/{{REPO}}/")).pathname;
	const script = `var home=document.querySelector("a");location.replace((location.pathname+"/").startsWith(home.pathname)?home.href:"/");`;
	const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src ${sha(script)}"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Gaziyav</title></head><body><p><a href="${home}">Gaziyav</a></p><script>${script}</script></body></html>\n`;
	fs.writeFileSync(path.join(site, "404.html"), html);
	// The exported error page has no Studio to finish demo-boot. Use the same way home.
	const missing = path.join(editor, "_not-found", "index.html");
	if (fs.existsSync(missing)) fs.writeFileSync(missing, html);
}
fs.writeFileSync(path.join(site, ".nojekyll"), "");

for (const file of walk(site).filter(name => name.endsWith(".html"))) {
	const unresolved = fs.readFileSync(file, "utf8").match(/\{\{(?:OWNER|REPO|[a-z][a-zA-Z0-9_]*)\}\}/);
	if (unresolved) throw new Error(`Unresolved placeholder ${unresolved[0]} in ${path.relative(site, file)}`);
}

// 6. the service worker: the site's own files, kept for offline use (cache first; a new version replaces them all)
{
	const files = walk(site)
		.map((f) => path.relative(site, f).split(path.sep).join("/"))
		.filter((f) => !f.startsWith(".") && f !== "h3-sample.mp4" && f !== "hero-coast.mp4" && f !== "sw.js" && f !== "404.html" && !f.startsWith("og-") && !f.startsWith("tour/") && !f.startsWith("editor/ort/") && !f.endsWith(".onnx")); // the tour (slides, PDFs) is read online, not kept; the speech runtime (21 MB) is kept after its first use
	const worker = fs.readFileSync(path.join(S, "sw.template.js"), "utf8");
	const digest = crypto.createHash("sha256").update(worker);
	const integrity = [];
	for (const file of files.sort()) {
		const hash = crypto.createHash("sha256").update(fs.readFileSync(path.join(site, file))).digest();
		digest.update(file).update("\0").update(hash);
		// Bind the app shell, code and data to this build. Media may be fetched as byte ranges.
		integrity.push(/\.(?:html|m?js|css|json|txt|wasm|webmanifest)$/.test(file) ? `sha256-${hash.toString("base64")}` : "");
	}
	const version = digest.digest("hex").slice(0, 12);
	const list = files.map((f) => (f.endsWith("/index.html") ? f.slice(0, -"index.html".length) : f === "index.html" ? "./" : f));
	const script = worker
		.replace("__VERSION__", version)
		.replace("__FILES__", JSON.stringify(list))
		.replace("__INTEGRITY__", JSON.stringify(integrity));
	fs.writeFileSync(path.join(site, "sw.js"), script);
}

// 7. checks: sizes, no symlinks, no file over 50 MB (the words are the leak scan's: GZ_LEAK_SCAN=<leak-scan.mjs>)
const all = walk(site);
let total = 0;
const big = [];
const bad = [];
for (const f of all) {
	const st = fs.lstatSync(f);
	if (st.isSymbolicLink()) bad.push(`symlink ${f}`);
	total += st.size;
	if (st.size > 50 * 1024 * 1024) big.push(f);
}
const first = ["index.html", "site.css", "site.js", "icons/icon-32.png"].map((f) => path.join(site, f)).filter((f) => fs.existsSync(f)).reduce((n, f) => n + fs.statSync(f).size, 0);
const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;
console.log(`SITE ${site}: ${all.length} files, ${mb(total)}; landing first screen ${(first / 1024).toFixed(0)} KB; editor ${mb(walk(editor).reduce((n, f) => n + fs.statSync(f).size, 0))}`);
if (big.length) console.log(`OVER 50 MB: ${big.join(", ")}`);
if (bad.length) console.log(`SYMLINKS:\n  ${bad.join("\n  ")}`);
let leak = 0;
if (process.env.GZ_LEAK_SCAN) {
	try {
		execFileSync("node", [process.env.GZ_LEAK_SCAN, site], { stdio: "inherit", env: { ...process.env, LEAK_ANY: "1" } });
	} catch {
		leak = 1;
	}
}
process.exitCode = big.length || bad.length || leak ? 1 : 0;
