// Run after staging Next's standalone server, static assets and public folder, before signing.
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [web, staged] = process.argv.slice(2);
if (!web || !staged || resolve(web) === resolve(staged)) {
	throw new Error("Usage: bun stage-narration.mjs <apps/web> <staged Resources/web/apps/web>");
}
const manifest = resolve(web, "src/web/local/tts-models.ts");
const { LOADER, WASM } = await import(pathToFileURL(manifest).href);
// speakLines resolves ./ort/ against the production editor's /editor/<project_id> URL.
const out = resolve(staged, "public/editor/ort");
const media = resolve(staged, ".next/static/media");
const packages = [web, resolve(web, "../..")].map(root => join(root, "node_modules/@huggingface/transformers/dist"));

function matches(file, expected) {
	const stat = statSync(file, { throwIfNoEntry: false });
	return stat?.isFile() && stat.size === expected.bytes &&
		createHash("sha256").update(readFileSync(file)).digest("hex") === expected.sha256;
}

// Reuse Next's content-hashed WASM when byte-identical. The relative link travels with the app.
const existingWasm = readdirSync(media).filter(name => name.endsWith(".wasm"))
	.map(name => join(media, name)).find(file => matches(file, WASM));
mkdirSync(out, { recursive: true });
for (const item of [LOADER, WASM]) {
	const existing = item === WASM && existingWasm;
	const source = existing || packages.map(dir => join(dir, item.url)).find(file => matches(file, item));
	if (!source) throw new Error(`Missing or mismatched narration runtime: ${item.url} (see ${manifest})`);
	const target = join(out, item.url);
	rmSync(target, { force: true });
	if (existing) symlinkSync(relative(out, existing), target);
	else copyFileSync(source, target);
	if (!matches(target, item)) throw new Error(`Invalid staged narration asset: ${target}`);
}
