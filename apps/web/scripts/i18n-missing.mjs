#!/usr/bin/env bun
// Lists the English UI strings of the app that have no Russian line in src/i18n (ru.ts and its parts) and no
// matching RU_PATTERNS entry — t("…") calls, toasts, JSX text, title / aria-label / placeholder / alt attributes and
// label-like object properties (label, title, description, hint …).
//
//   bun scripts/i18n-missing.mjs                 # by file, with line numbers
//   bun scripts/i18n-missing.mjs --keys          # unique strings only, ready to paste into a dictionary
//   bun scripts/i18n-missing.mjs --kinds t,toast # only these kinds: t, toast, attr, jsx, prop
//   bun scripts/i18n-missing.mjs --json          # machine-readable
//   bun scripts/i18n-missing.mjs --strict        # exit 1 when anything is missing
//   bun scripts/i18n-missing.mjs src/components/editor/panels   # one folder or file
//
// The DOM translator (src/i18n/dom.ts) turns every text node and attribute whose trimmed text is a dictionary key
// into Russian, so a string here is "translated" when its exact trimmed text is a key — or when it is only a
// value nobody reads (CSS classes, ids, codes), which the filters below try to leave out.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const { RU, RU_PATTERNS } = await import(join(ROOT, "src/i18n/ru.ts"));

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] : undefined;
};
const KINDS = new Set((option("kinds") ?? "t,toast,attr,jsx,prop,str,same").split(","));
const targets = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--kinds");
const roots = targets.length ? targets.map((p) => join(process.cwd(), p)) : [join(ROOT, "src")];

const SKIP_DIRS = new Set(["__tests__", "node_modules", "i18n"]);
const SKIP_FILE = /\.(test|spec|stories)\.[jt]sx?$|\.d\.ts$/;
/** Not the interface: text drawn inside the video (remotion), the MCP tool descriptions the agent reads (and Claude's production desk: its presets, recipes and review text), servers, the site, the Share recipes (they match YouTube / Instagram / TikTok's own button texts). */
const SKIP_PATHS = [/^src\/montage\/remotion\//, /^src\/agent\/tools\.ts$/, /^src\/agent\/vision\.ts$/, /^src\/agent\/hear-tools\.ts$/, /^src\/hear\/music\.ts$/, /^src\/agent\/produce-tools\.ts$/, /^src\/production\//, /^src\/studio\/server\//, /^src\/montage\/server\//, /^src\/app\/api\//, /^src\/site\//, /^src\/blog\//, /^src\/changelog\//, /^src\/gradients\/parser\.ts$/, /^src\/mcp\//, /^src\/templates\/catalog\.ts$/, /^src\/share\/sites\//];

function* files(path) {
	const st = statSync(path);
	if (st.isFile()) {
		if (/\.[jt]sx?$/.test(path) && !SKIP_FILE.test(path)) yield path;
		return;
	}
	for (const name of readdirSync(path)) {
		if (SKIP_DIRS.has(name)) continue;
		yield* files(join(path, name));
	}
}

/** English that stays English on purpose: brands, products, codecs, formats, the fonts' and voices' own names, key
 *  caps, languages in their own spelling, demo text drawn inside effect tiles. */
const KEEP = new Set([
	"HeyGen ↗", "Sync Lipsync", "Tiny Voca · RU", "U²-Netp", "DeepSeek V4.1 Flash", "DeepSeek V4.1 Flash · WaveSpeed",
	"WaveSpeed",
	// 1.0.74: service and model names shown as they are, and the meter word «RMS» (as in every Russian DAW)
	"Vast.ai", "→ kie.ai", "VEED Lipsync 2", "DeepSeek V4 Flash", "Qwen 3.8 Flash", "RMS",
	"Gaziyav AI", "Gaziyav", "Gaziyav Modal", "Modal", "Qwen3 TTS", "ArgoLink", "OpenCut", "CapCut", "Final Cut Pro", "Claude", "Claude Code",
	"WaveSpeed API", "WaveSpeed ·", "Google Gemini", "xAI Grok", "YouTube", "TikTok", "Telegram", "RuTube", "Reels", "Shorts", "Instagram", "Wikimedia Commons",
	"Google Noto Emoji Animation", "Kadr", "Android", "api",
	// the phone layout (15.11): the way back to the site by the product's name, and two frame shapes named by the place they are for
	"‹ Gaziyav", "9:16 · Reels", "16:9 · YouTube",
	"AAC", "WAV", "FLAC", "MP3", "SRT", "TXT", "GIF", "PNG", "HEVC", "RLE", "HEX", "RGB", "HSL", "HSV", "Aa", "3D", "VHS", "VHS Play",
	"Apple ProRes 422", "Apple ProRes 422 LT", "Apple ProRes 422 HQ", "Apple ProRes 4444", "Apple ProRes 4444XQ", "Apple ProRes Proxy",
	"Rec. 709 SDR", "Rec. 2020 HLG", "Rec. 2100 PQ", "Large v3 Turbo",
	"Deutsch", "Español", "Français", "Italiano", "Português", "Türkçe",
	"Ryan", "Aiden", "Eric", "Dylan", "Uncle Fu", "Vivian", "Serena", "Sohee",
	// ElevenLabs' voices on fal by their own names, its models and its route's group (21.11)
	"Rachel", "Aria", "Sarah", "Laura", "Jessica", "Matilda", "Alice", "Charlotte", "Lily", "River", "Roger", "Charlie", "George", "Callum", "Liam", "Will", "Chris", "Brian", "Daniel", "Bill",
	"ElevenLabs Turbo v2.5", "ElevenLabs Multilingual v2", "ElevenLabs v3", "ElevenLabs · fal.ai",
	"Hormozi", "Y2K", "Super 8", "Gold 200", "End", "PgUp", "PgDn", "Esc", "Space",
	"Marble", "Data Buddy", "Square Plus", "Lisbon, Portugal", "Summer 1979", "THE END?", "PLAYER 1", "HIGH SCORE", "SYSTEM BREACH",
	"ERROR", "SIGNAL LOST · RECONNECTING · DATA CORRUPTED · RETRYING", "NO SIGNAL", "GLITCH", "TikTok ≈", "TikTok ·", "Reels ≈", "Shorts ≈", "SHA-256:",
	// fal.ai's models by their own names (Gaziyav's Settings → AI and the pickers), and the clone call's sample text.
	"LatentSync", "VEED Lipsync", "Sync 1.9", "Sync lipsync-2", "Sync lipsync-2 Pro", "Kling LipSync", "Qwen3 TTS 1.7B",
	"MiniMax Speech 2.8 Turbo", "MiniMax Speech 2.8 HD", "MiniMax Speech-02 Turbo", "MiniMax Speech-02 HD", "MiniMax Voice Clone",
	"Seedream 4.0", "FLUX.1 schnell", "Nano Banana", "Seedance 1.0 Pro Fast", "Kling 2.1 Standard", "PixVerse Swap",
	"Gemini 2.5 Flash", "Claude Sonnet 4.5", "GPT-5 mini", "DeepSeek V3", "Ok.",
	// AI video's models (src/fal/video.ts) and MiniMax H3's own way of naming the pictures in a prompt.
	"Seedance 1.5 Pro", "Seedance 2.0 Fast", "Seedance 2.0 Mini", "MiniMax H3", "Kling 3.0 Standard", "Kling 3.0 Pro", "Kling 2.6 Pro",
	"Kling O3 Standard", "Kling O3 Edit", "Kling 2.6 Motion Standard", "Kling 2.6 Motion Pro", "Kling 3.0 Motion Standard", "Kling 3.0 Motion Pro",
	"Kling AI Avatar 2", "Kling AI Avatar 2 Pro", "Veo 3.1 Fast", "Wan 2.6", "Wan 2.7 Edit", "Vidu Q4", "Lucy Restyle", "OmniHuman 2", "OmniHuman 1.5",
	"VEED Fabric 1.0", "Image {n}",
	// kie.ai's models by their own names (src/kie/catalog.ts, src/fal/models.ts) and the way two of them name a picture in a prompt.
	"[Image {n}]", "ByteDance Lip Sync", "ElevenLabs Multilingual 2", "ElevenLabs Turbo 2.5", "FLUX.2 Pro", "GPT Image 2", "Grok Imagine", "Hailuo 2.3", "Hailuo 2.3 Pro", "HappyHorse 1.1", "InfiniteTalk", "Kling 2.6 Motion", "Kling 3.0", "Kling 3.0 Motion", "Kling 3.0 Omni", "Kling 3.0 Turbo", "Kling 4.0", "Kling 4.0 Flash", "Kling AI Avatar", "Kling AI Avatar Pro", "Lite", "Nano Banana 2", "Nano Banana Pro", "OmniHuman 2.0", "PixVerse V6", "Qwen Image 2.1", "Seedance 1.0 Lite", "Seedance 1.0 Pro", "Seedance 2.0", "Seedance 2.5", "Seedream 4.5", "Seedream 5.0 Pro", "Veo 3.1 Lite", "Wan 2.7", "Wan 3.0",
	"TikTok, Reels, Shorts", "Reels, TikTok, Shorts", "Gaziyav AI · {name}", "OpenCut Logo", "OpenCut, All Rights Reserved", "OpenCut video editor landing page background",
]);

/** Where the Russian would come from, or null when nothing in the dictionary covers the text. */
function translated(text) {
	const key = text.trim();
	if (!key) return "empty";
	if (KEEP.has(key) || /^[А-Яа-яЁё]/.test(key)) return "keep";
	if (RU[key] !== undefined) return "key";
	for (const [re, ru] of RU_PATTERNS) {
		if (re.test(key)) {
			const out = typeof ru === "string" ? key.replace(re, ru) : key.replace(re, ru);
			if (out !== key) return "pattern";
		}
	}
	return null;
}

// quotes and backslashes allowed: a Tailwind arbitrary value («after:content-['']») is still a class, not text
const CLASS_TOKEN = /^@?-?[a-z0-9]+(?:[-:/.[\]%!#_()@&,='"]+[a-zA-Z0-9[\]%!#_()@&,=.'"\\-]*)*$/;
/** Text a person reads, as opposed to classes, ids, paths, codes, mime types and the like. */
function looksLikeUiText(s, kind) {
	if (!/[A-Za-z]{2}/.test(s)) return false;
	if (kind === "t") return true;
	const text = s.trim();
	if (/^(https?:|data:|mailto:|file:|\/|\.|#|@|--|\$|0x)/.test(text)) return false;
	if (/^[A-Z0-9_]{2,}$/.test(text) && !/^[A-Z]{2,}$/.test(text)) return false; // CONSTANT_CASE
	if (/^[a-z]+[A-Z][A-Za-z0-9]*$/.test(text)) return false; // camelCase
	if (/^[a-z][a-z0-9]*([._:/-][a-z0-9]+)+$/.test(text)) return false; // kebab / dotted / paths / mime
	if (/^[a-z0-9]+$/.test(text)) return false; // one lowercase word: a value, an id
	if (/^[\w.-]+@[\w.-]+$/.test(text)) return false;
	if (/\.(png|jpg|jpeg|webp|svg|gif|mp4|mp3|wav|json|ts|tsx|js|cube|ttf|woff2?)$/i.test(text)) return false;
	if (/^[%$€£]|^\d/.test(text) && !/[a-z]{3,}/i.test(text)) return false;
	const tokens = text.split(/\s+/);
	if (tokens.length > 1 && tokens.every((t) => CLASS_TOKEN.test(t))) return false; // "flex items-center gap-2"
	if (tokens.length === 1 && /[-:[\]/]/.test(text) && !/^[A-Z]/.test(text)) return false;
	return true;
}

const STRING = `${String.raw`"((?:\\.|[^"\\\n])*)"|'((?:\\.|[^'\\\n])*)'|`}\`((?:\\\\.|[^\`\\\\$])*)\``;
const RE = {
	t: new RegExp(String.raw`(?<![\w.$])(?:t|tr|ru)\(\s*(?:${STRING})`, "g"),
	toast: new RegExp(String.raw`\btoast(?:\.(?:success|error|info|warning|message|loading))?\(\s*(?:${STRING})`, "g"),
	attr: new RegExp(String.raw`\b(?:aria-label|title|placeholder|alt|aria-description|label|hint|tooltip|description|heading|subtitle|[a-z]+(?:Label|Title|Text|Placeholder|Hint|Description|Tooltip|Message))=(?:\{\s*)?(?:${STRING})`, "g"),
	prop: new RegExp(String.raw`(?<![\w$])(?:label|title|description|hint|tooltip|placeholder|heading|subtitle|summary|caption|help|detail|message|tip|note|text|name|group|category|section|empty|[a-z]+(?:Label|Title|Text|Placeholder|Hint|Description|Tooltip|Message|Name|Caption|Summary|Note))\s*:\s*(?:${STRING})`, "g"),
	// sentences a component returns or picks in a ternary — «Sign in», «Edited just now» (.tsx only)
	str: new RegExp(String.raw`(?<=(?:\breturn|[?:])\s*)(?:${STRING})`, "g"),
};
/** JSX text: what stands between a `>` and the next `<` or `{`, or between a `}` and the next `<` or `{`. */
const JSX_TEXT = /(?<=[>}])([^<>{}]+)(?=[<{])/g;

/** The source with comments blanked (and, with `templates`, the inside of strings and template literals too) — same length,
 *  same line breaks, so indexes still point at the right line. */
function strip(src, templates) {
	const out = src.split("");
	const n = src.length;
	const stack = [];
	let mode = "code";
	let braces = 0;
	let i = 0;
	while (i < n) {
		const c = src[i];
		const d = src[i + 1];
		if (mode === "code") {
			if (c === "/" && d === "/") {
				mode = "line";
				out[i] = " ";
				i++;
				continue;
			}
			if (c === "/" && d === "*") {
				mode = "block";
				out[i] = out[i + 1] = " ";
				i += 2;
				continue;
			}
			if (c === "`") {
				mode = "tpl";
				i++;
				continue;
			}
			if (c === '"' || c === "'") {
				i++;
				while (i < n && src[i] !== c && src[i] !== "\n") {
					if (templates) out[i] = " ";
					if (src[i] === "\\") {
						if (templates) out[i + 1] = " ";
						i += 2;
					} else i++;
				}
				i++;
				continue;
			}
			if (stack.length) {
				if (c === "{") braces++;
				else if (c === "}") {
					if (braces === 0) {
						mode = "tpl";
						braces = stack.pop();
					} else braces--;
				}
			}
			i++;
		} else if (mode === "line") {
			if (c === "\n") mode = "code";
			else out[i] = " ";
			i++;
		} else if (mode === "block") {
			if (c === "*" && d === "/") {
				mode = "code";
				out[i] = out[i + 1] = " ";
				i += 2;
				continue;
			}
			if (c !== "\n") out[i] = " ";
			i++;
		} else {
			// inside a template literal
			if (c === "\\") {
				if (templates) out[i] = out[i + 1] = " ";
				i += 2;
				continue;
			}
			if (c === "`") {
				mode = "code";
				i++;
				continue;
			}
			if (c === "$" && d === "{") {
				stack.push(braces);
				braces = 0;
				mode = "code";
				i += 2;
				continue;
			}
			if (templates && c !== "\n") out[i] = " ";
			i++;
		}
	}
	return out.join("");
}

function unquote(raw) {
	return raw.replace(/\\(["'`\\])/g, "$1").replace(/\\n/g, "\n");
}
function lineOf(src, index) {
	let line = 1;
	for (let i = 0; i < index; i++) if (src.charCodeAt(i) === 10) line++;
	return line;
}

const found = []; // { file, line, kind, text }
for (const root of roots) {
	for (const file of files(root)) {
		const rel = relative(ROOT, file);
		if (SKIP_PATHS.some((re) => re.test(rel))) continue;
		const raw = readFileSync(file, "utf8");
		const src = strip(raw, false);
		const seen = new Set();
		const add = (kind, raw, index) => {
			void file;
			if (!KINDS.has(kind)) return;
			const text = unquote(raw).replace(/\s+/g, " ").trim();
			if (!text || text.includes("${")) return;
			if (!looksLikeUiText(text, kind)) return;
			if (kind === "str") {
				if (!/\.tsx$/.test(file)) return;
				if (!/^[A-Z][a-z].* [a-z]|…/.test(text) || /:$/.test(text)) return;
				const lineText = src.slice(src.lastIndexOf("\n", index) + 1, src.indexOf("\n", index));
				if (/console\.|Error\(|throw |invariant\(|assert\(|\.log\(/.test(lineText)) return;
			}
			const mark = `${kind}\u0000${text}`;
			if (seen.has(mark)) return;
			seen.add(mark);
			if (translated(text)) return;
			found.push({ file: rel, line: lineOf(src, index), kind, text });
		};
		for (const kind of ["t", "toast", "attr", "prop", "str"]) {
			for (const m of src.matchAll(RE[kind])) add(kind, m[1] ?? m[2] ?? m[3] ?? "", m.index);
		}
		if (KINDS.has("jsx") && /\.tsx$/.test(file)) {
			// text between tags; a piece between `{…}` is its own text node, so its own key
			const jsxSrc = strip(raw, true);
			const source = ts.createSourceFile(file, raw, ts.ScriptTarget.Latest);
			const textNodes = new Map();
			function walk(node) {
				if (ts.isJsxText(node)) textNodes.set(node.pos, node.end);
				ts.forEachChild(node, walk);
			}
			walk(source);
			for (const m of jsxSrc.matchAll(JSX_TEXT)) {
				const piece = m[1];
				if (textNodes.get(m.index) !== m.index + piece.length) continue;
				if (!/[A-Za-z]{2}/.test(piece)) continue;
				// only text that sits right after a tag or an expression and before the next one — not code around
				// generics (`Array<T> (x)`), arrow bodies or type annotations
				const text = piece.trim();
				if (/^[(=,);[.|&?!<>+*/-]/.test(text)) continue;
				if (/[;="'`$]|=>|&&|\|\||\?\?|\?\./.test(text)) continue;
				// keywords in a code position («new Foo(», «for (», «as Partial») — not the English words new, for, as
				if (
					/\b(const|let|var)\s+\w|\breturn\b|\bfunction\b|\b(import|export)\s+[{*\w]|\btype\s+[A-Z]\w*|\?:|\b(interface|extends|typeof|await|throw|class)\s+\w|\bnew\s+[A-Z]|\b(if|for|while|switch|catch|async)\s*\(|\b(else|try|finally|do)\s*\{|\bcase\s+[\w"']|\b(as|satisfies)\s+[A-Z{]|\b(Promise|Array|Record|Partial|Readonly|Pick|Omit|Map|Set|React)\s*[<.]|^(void|null|undefined|true|false|finally|else|React|Promise|Array|Record)$/.test(
						text,
					)
				)
					continue;
				if (/\(.*\).*:|:\s*[A-Za-z]+\s*[,)]|\($|,$|\s\?$|&$|\w\(|\[/.test(text)) continue;
				if (/^:\s*[A-Z][\w.<>]*$/.test(text)) continue;
				if ((text.match(/\(/g) ?? []).length !== (text.match(/\)/g) ?? []).length) continue;
				add("jsx", piece, m.index);
			}
		}
	}
}

// The own card's catalog (wish: «every own-card model … in Russian»): its rows' descriptions are shown as notes (t(m.note))
// and its table rows' titles as «<name> · own card» — data, not source literals, so read from the bundled manifest itself.
if (KINDS.has("prop")) {
	try {
		const bundled = JSON.parse(readFileSync(join(ROOT, "src/owngpu/models.bundled.json"), "utf8"));
		for (const row of Array.isArray(bundled) ? bundled : (bundled.models ?? [])) {
			for (const text of [row.description, typeof row.name === "string" ? `${row.name} · own card` : null]) {
				if (typeof text === "string" && text.trim() && !translated(text)) found.push({ file: "src/owngpu/models.bundled.json", line: 0, kind: "prop", text: text.trim() });
			}
		}
	} catch {}
}

if (KINDS.has("same")) {
	for (const [key, value] of Object.entries(RU)) {
		if (key === value && /[A-Za-z]{2}/.test(key) && !KEEP.has(key) && !/^[\d\s₽%−-]+$/.test(key)) found.push({ file: "src/i18n (Russian = English)", line: 0, kind: "same", text: key });
	}
}
found.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
const unique = [...new Set(found.map((f) => f.text))];

if (flag("json")) {
	console.log(JSON.stringify({ missing: found, unique }, null, 2));
} else if (flag("keys")) {
	for (const text of unique.sort((a, b) => a.localeCompare(b))) console.log(`\t${JSON.stringify(text)}: "",`);
	console.error(`${unique.length} strings without Russian`);
} else {
	let file = "";
	for (const f of found) {
		if (f.file !== file) {
			file = f.file;
			console.log(`\n${file}`);
		}
		console.log(`  ${String(f.line).padStart(5)}  ${f.kind.padEnd(5)}  ${JSON.stringify(f.text)}`);
	}
	const byKind = {};
	for (const f of found) byKind[f.kind] = (byKind[f.kind] ?? 0) + 1;
	console.log(`\n${found.length} places, ${unique.length} strings without Russian (${Object.entries(byKind).map(([k, n]) => `${k} ${n}`).join(", ")})`);
}
if (flag("strict") && found.length) process.exit(1);
