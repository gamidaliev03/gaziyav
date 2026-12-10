// Shared hardened sandbox validation and loop guarding for custom AI-generated Remotion components.
// Used on the server during TSX compilation (montage/server/plan.ts) and at load/render time
// (montage/remotion/custom.tsx, montage/remotion/composition.tsx) so persisted props.js is always re-verified.

export const ALLOWED_SANDBOX_MODULES = new Set([
	"react",
	"remotion",
	"@remotion/noise",
	"@remotion/shapes",
	"@remotion/paths",
	"./kit",
]);

/** Decodes JS \uHHHH, \u{H+}, and \xHH escape sequences so obfuscated identifiers cannot bypass regex checks. */
export function decodeJsEscapes(source: string): string {
	return source
		.replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (_, hex: string) => {
			const cp = Number.parseInt(hex, 16);
			return cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
		})
		.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
		.replace(/\\x([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

const CORE_FORBIDDEN =
	/\b(fetch|XMLHttpRequest|WebSocket|EventSource|eval|Function|localStorage|sessionStorage|indexedDB|cookie|window|document|globalThis|global|process|navigator|opener|location|importScripts|Worker|SharedWorker|setTimeout|setInterval|setImmediate|requestAnimationFrame|postMessage|while|Reflect|Proxy|getPrototypeOf|setPrototypeOf|defineProperty|studioApp|gaziyavAI|openfilmNative|dangerouslySetInnerHTML)\b|\bdo\s*\{|Math\.random|\bimport\s*\(|https?:\/\/|\btransition\s*:|\banimation\s*:/;

// Prototype chain and constructor escapes (dot, bracket, destructuring, class constructor).
const PROTO_ESCAPE =
	/(?:\.\s*|\[\s*['"`]\s*)(?:constructor|__proto__|prototype)(?:\b|\s*['"`]\s*\])|\b(?:constructor|__proto__|prototype)\b/;

// Dangerous HTML/SVG tags (both JSX tags and compiled React.createElement calls).
const DANGEROUS_TAGS_JSX = /<\s*(?:script|iframe|foreignobject)\b/i;
const DANGEROUS_TAGS_JS = /\bcreateElement\s*\(\s*['"`](?:script|iframe|foreignobject)['"`]/i;

// DOM event handlers in JSX attributes (`onClick=`, `onerror=`) and compiled JS props (`{ onClick: ... }`).
const DOM_EVENT_ATTR = /\bon[a-zA-Z]{2,}\s*=/;
const DOM_EVENT_PROP =
	/(?:\{|,)\s*['"`]?on(?:[A-Z][A-Za-z]+|abort|blur|cancel|change|click|close|contextmenu|copy|cut|dblclick|drag\w*|drop|ended|error|focus\w*|input|invalid|key\w+|load\w*|mouse\w*|paste|pause|play\w*|pointer\w*|progress|reset|resize|scroll|seek\w*|select|submit|toggle|touch\w*|transition\w*|wheel)['"`]?\s*:/;

// Global window aliases: allow CSS property keys like `{ position: "absolute", top: 0 }` while blocking all value/member access.
const WINDOW_ALIAS_RE = /(?<![.\w$])(self|top|parent|frames)\b/g;

function findWindowAlias(text: string): string | null {
	WINDOW_ALIAS_RE.lastIndex = 0;
	for (;;) {
		const m = WINDOW_ALIAS_RE.exec(text);
		if (!m) return null;
		const name = m[1];
		const after = text.slice(m.index + name.length);
		// Allow CSS/layout object key `top:` ONLY when preceded by `{` or `,` (with optional whitespace).
		if (name === "top" && /^\s*:/.test(after)) {
			const before = text.slice(0, m.index).trimEnd();
			const prevChar = before[before.length - 1];
			if (prevChar === "{" || prevChar === ",") continue;
		}
		return name;
	}
}

const REQUIRE_CALL_RE = /\brequire\s*\(\s*(['"])([^'"]+)\1\s*\)/g;
const ANY_REQUIRE_RE = /\brequire\b/g;

function findDisallowedRequire(text: string, mode: "tsx" | "js"): string | null {
	if (mode === "tsx") {
		return /\brequire\b/.test(text) ? "require" : null;
	}
	// In compiled CJS output, only direct allowlisted require("...") calls emitted by sucrase are permitted.
	const stripped = text.replace(REQUIRE_CALL_RE, (full, _quote, mod: string) =>
		ALLOWED_SANDBOX_MODULES.has(mod) ? " __allowed_req__ " : full,
	);
	return ANY_REQUIRE_RE.test(stripped) ? "require" : null;
}

// Exact Sucrase CJS prologue emitted at the start of compiled JS (never allowed in raw TSX or user JS body).
const SUCRASE_ESM_PROLOGUE =
	/^(?:"use strict";\s*)?Object\.defineProperty\(exports,\s*"__esModule",\s*\{\s*value:\s*true\s*\}\);\s*/;
const SUCRASE_WILDCARD_HELPER =
	/^(?:function _interopRequireDefault\(obj\) \{\s*return obj && obj\.__esModule \? obj : \{ default: obj \};\s*\}\s*)?function _interopRequireWildcard\(obj\) \{\s*if \(obj && obj\.__esModule\) \{\s*return obj;\s*\} else \{\s*var newObj = \{\};\s*if \(obj != null\) \{\s*for \(var key in obj\) \{\s*(?:__loopGuard\(\);\s*)?if \(Object\.prototype\.hasOwnProperty\.call\(obj, key\)\) \{\s*newObj\[key\] = obj\[key\];\s*\}\s*\}\s*\}\s*newObj\.default = obj;\s*return newObj;\s*\}\s*\}\s*/;

function stripSucrasePrologue(text: string): string {
	let s = text.replace(SUCRASE_ESM_PROLOGUE, "");
	s = s.replace(SUCRASE_WILDCARD_HELPER, "");
	return s;
}

/**
 * Returns the first forbidden token/pattern found in `source`, or `null` when clean.
 * Checks both raw source and Unicode/hex-escape-decoded source.
 */
export function findForbiddenSandboxPattern(source: string, mode: "tsx" | "js"): string | null {
	if (typeof source !== "string") return "invalid source";
	const maxLen = mode === "tsx" ? 24_000 : 48_000;
	if (source.length > maxLen) return "source too long";

	const variants = source.includes("\\u") || source.includes("\\x") ? [source, decodeJsEscapes(source)] : [source];
	for (const rawText of variants) {
		const text = mode === "js" ? stripSucrasePrologue(rawText) : rawText;
		const core = CORE_FORBIDDEN.exec(text);
		if (core) return core[0];
		const proto = PROTO_ESCAPE.exec(text);
		if (proto) return proto[0];
		const alias = findWindowAlias(text);
		if (alias) return alias;
		const req = findDisallowedRequire(text, mode);
		if (req) return req;
		const jsxTag = DANGEROUS_TAGS_JSX.exec(text);
		if (jsxTag) return jsxTag[0];
		const jsTag = DANGEROUS_TAGS_JS.exec(text);
		if (jsTag) return jsTag[0];
		const evAttr = DOM_EVENT_ATTR.exec(text);
		if (evAttr) return evAttr[0];
		const evProp = DOM_EVENT_PROP.exec(text);
		if (evProp) return evProp[0];
	}
	return null;
}

const LOOP_HEAD_RE = /\b(?:for|while)\s*\(|\bdo\s*\{/g;

/** Finds matching closing delimiter for `openChar` at `openIdx`, skipping strings and comments. */
function findMatchingDelim(js: string, openIdx: number, openChar: string, closeChar: string): number {
	let depth = 0;
	let quote: string | null = null;
	let lineComment = false;
	let blockComment = false;
	for (let j = openIdx; j < js.length; j++) {
		const ch = js[j];
		const next = js[j + 1] ?? "";
		if (lineComment) {
			if (ch === "\n") lineComment = false;
			continue;
		}
		if (blockComment) {
			if (ch === "*" && next === "/") {
				blockComment = false;
				j++;
			}
			continue;
		}
		if (quote) {
			if (ch === "\\") {
				j++;
				continue;
			}
			if (ch === quote) quote = null;
			continue;
		}
		if (ch === "/" && next === "/") {
			lineComment = true;
			j++;
			continue;
		}
		if (ch === "/" && next === "*") {
			blockComment = true;
			j++;
			continue;
		}
		if (ch === "'" || ch === '"' || ch === "`") {
			quote = ch;
			continue;
		}
		if (ch === openChar) depth++;
		else if (ch === closeChar && --depth === 0) return j;
	}
	return -1;
}

/**
 * Whitespace-agnostic loop guard: injects `__loopGuard();` at the start of every `for (...)`,
 * `while (...)`, and `do { ... }` body (idempotent if already guarded).
 */
export function guardLoops(js: string): string {
	LOOP_HEAD_RE.lastIndex = 0;
	const doWhileAt = new Set<number>();
	let out = "";
	let cursor = 0;
	for (;;) {
		const m = LOOP_HEAD_RE.exec(js);
		if (!m) return out + js.slice(cursor);
		const at = m.index;
		if (at < cursor) continue;
		const prev = at > 0 ? js[at - 1] : " ";
		if (/[\w$.]/.test(prev)) continue;
		const matched = m[0];
		if (matched.startsWith("while") && doWhileAt.has(at)) {
			continue;
		}
		if (matched.startsWith("do")) {
			const braceOpen = at + matched.length - 1;
			const braceClose = findMatchingDelim(js, braceOpen, "{", "}");
			if (braceClose > braceOpen) {
				let w = braceClose + 1;
				while (w < js.length && /\s/.test(js[w])) w++;
				if (/^while\s*\(/.test(js.slice(w))) doWhileAt.add(w);
			}
			const braceEnd = at + matched.length;
			const after = js.slice(braceEnd).trimStart();
			if (after.startsWith("__loopGuard();")) {
				out += js.slice(cursor, braceEnd);
				cursor = braceEnd;
				continue;
			}
			out += `${js.slice(cursor, braceEnd)} __loopGuard();`;
			cursor = braceEnd;
			continue;
		}
		const openParen = at + matched.length - 1;
		const closeParen = findMatchingDelim(js, openParen, "(", ")");
		if (closeParen < 0) return out + js.slice(cursor);
		let k = closeParen + 1;
		while (k < js.length && /\s/.test(js[k])) k++;
		if (js[k] === "{") {
			const after = js.slice(k + 1).trimStart();
			if (after.startsWith("__loopGuard();")) {
				out += js.slice(cursor, k + 1);
				cursor = k + 1;
				LOOP_HEAD_RE.lastIndex = cursor;
				continue;
			}
			out += `${js.slice(cursor, k + 1)} __loopGuard();`;
			cursor = k + 1;
			LOOP_HEAD_RE.lastIndex = cursor;
		} else {
			const end = js.indexOf(";", k);
			if (end < 0) return `${out}${js.slice(cursor, closeParen + 1)} { __loopGuard(); ${guardLoops(js.slice(closeParen + 1))} }`;
			out += `${js.slice(cursor, closeParen + 1)} { __loopGuard(); ${guardLoops(js.slice(closeParen + 1, end + 1))} }`;
			cursor = end + 1;
			LOOP_HEAD_RE.lastIndex = cursor;
		}
	}
}
