// Shared hardened sandbox validation, lexical loop guarding, and runtime computed-member
// instrumentation for custom AI-generated Remotion components.
// Used on the server during TSX compilation (montage/server/plan.ts) and at load/render time
// (montage/remotion/custom.tsx, montage/remotion/composition.tsx) so persisted props.js is always re-verified.

export class SandboxViolationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "SandboxViolationError";
	}
}

export const ALLOWED_SANDBOX_MODULES = new Set([
	"react",
	"react/jsx-runtime",
	"remotion",
	"@remotion/noise",
	"@remotion/shapes",
	"@remotion/paths",
	"./kit",
]);

/** Visual HTML/SVG host tags permitted inside custom Remotion components (strict allowlist). */
export const SAFE_HOST_TAGS = new Set([
	// Layout & text HTML
	"div",
	"span",
	"p",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"section",
	"article",
	"header",
	"footer",
	"main",
	"aside",
	"nav",
	"figure",
	"figcaption",
	"strong",
	"em",
	"b",
	"i",
	"u",
	"s",
	"small",
	"sub",
	"sup",
	"mark",
	"code",
	"pre",
	"blockquote",
	"br",
	"hr",
	"ul",
	"ol",
	"li",
	"dl",
	"dt",
	"dd",
	"table",
	"thead",
	"tbody",
	"tfoot",
	"tr",
	"th",
	"td",
	"time",
	"label",
	// Visual media
	"img",
	"picture",
	"source",
	"video",
	"audio",
	"canvas",
	// SVG graphics (explicitly excluding foreignObject, script, a, animate, set, handler)
	"svg",
	"g",
	"path",
	"rect",
	"circle",
	"ellipse",
	"line",
	"polyline",
	"polygon",
	"defs",
	"linearGradient",
	"radialGradient",
	"stop",
	"clipPath",
	"mask",
	"pattern",
	"text",
	"tspan",
	"textPath",
	"use",
	"symbol",
	"marker",
	"title",
	"desc",
	"filter",
	"feGaussianBlur",
	"feDropShadow",
	"feColorMatrix",
	"feOffset",
	"feBlend",
	"feComposite",
	"feFlood",
	"feImage",
	"feMerge",
	"feMergeNode",
	"feMorphology",
	"feTurbulence",
	"feDisplacementMap",
]);

const FORBIDDEN_HOST_TAGS_LOWER = new Set([
	"script",
	"iframe",
	"foreignobject",
	"object",
	"embed",
	"applet",
	"meta",
	"link",
	"base",
	"style",
	"portal",
	"template",
	"form",
]);

/** Decodes JS \uHHHH, \u{H+}, and \xHH escape sequences so obfuscated identifiers/strings cannot bypass checks. */
export function decodeJsEscapes(source: string): string {
	return source
		.replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (_, hex: string) => {
			const cp = Number.parseInt(hex, 16);
			return cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
		})
		.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
		.replace(/\\x([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

/** Forbidden identifier tokens everywhere in untrusted component code. */
const CORE_FORBIDDEN_IDENTS = new Set([
	"fetch",
	"XMLHttpRequest",
	"WebSocket",
	"EventSource",
	"eval",
	"Function",
	"AsyncFunction",
	"GeneratorFunction",
	"AsyncGeneratorFunction",
	"localStorage",
	"sessionStorage",
	"indexedDB",
	"cookie",
	"window",
	"document",
	"globalThis",
	"global",
	"process",
	"navigator",
	"opener",
	"location",
	"importScripts",
	"Worker",
	"SharedWorker",
	"setTimeout",
	"setInterval",
	"setImmediate",
	"requestAnimationFrame",
	"postMessage",
	"Reflect",
	"Proxy",
	"with",
	"getPrototypeOf",
	"setPrototypeOf",
	"defineProperty",
	"defineProperties",
	"getOwnPropertyDescriptor",
	"getOwnPropertyDescriptors",
	"getOwnPropertyNames",
	"getOwnPropertySymbols",
	"studioApp",
	"gaziyavAI",
	"openfilmNative",
	"dangerouslySetInnerHTML",
	"srcDoc",
	"srcdoc",
	"constructor",
	"__proto__",
	"prototype",
	"__defineGetter__",
	"__defineSetter__",
	"__lookupGetter__",
	"__lookupSetter__",
	"caller",
	"callee",
	"arguments",
	"debugger",
	"Symbol",
	"$$typeof",
	"__safeKey",
]);

/** Runtime-blocked property keys enforced by `__safeKey()` on every computed member/property access. */
const BLOCKED_DYNAMIC_KEYS = new Set([
	...CORE_FORBIDDEN_IDENTS,
	"self",
	"top",
	"parent",
	"frames",
	"ownerDocument",
	"defaultView",
	"contentWindow",
	"contentDocument",
	"innerHTML",
	"outerHTML",
	"prepareStackTrace",
	"__loopGuard",
]);

const EVENT_HANDLER_NAME_RE =
	/^on(?:[A-Z][A-Za-z]+|abort|blur|cancel|change|click|close|contextmenu|copy|cut|dblclick|drag\w*|drop|ended|error|focus\w*|input|invalid|key\w+|load\w*|mouse\w*|paste|pause|play\w*|pointer\w*|progress|reset|resize|scroll|seek\w*|select|submit|toggle|touch\w*|transition\w*|wheel)$/;

const EVENT_HANDLER_CI_RE = /^on[a-z]{2,}$/i;

/**
 * Runtime guard for every computed property access (`obj[__safeKey((expr))]`) and computed property key.
 * Always returns a primitive (`number` or `string`) so custom `.toString()` / `.valueOf()` objects cannot
 * trigger TOCTOU mismatches between validation and property lookup.
 */
export function safeKey(key: unknown): string | number {
	if (typeof key === "symbol") {
		throw new SandboxViolationError("symbol property access is not allowed in components");
	}
	if (typeof key === "number") {
		if (!Number.isFinite(key)) {
			const s = String(key);
			if (BLOCKED_DYNAMIC_KEYS.has(s)) throw new SandboxViolationError(`"${s}" is not allowed in components`);
			return s;
		}
		return key;
	}
	const s = typeof key === "string" ? key : String(key);
	if (BLOCKED_DYNAMIC_KEYS.has(s) || EVENT_HANDLER_CI_RE.test(s)) {
		throw new SandboxViolationError(`"${s}" is not allowed in components`);
	}
	return s;
}

const UNSAFE_URL_PROPS = new Set(["href", "src", "xlinkHref", "action", "formAction", "poster"]);
const UNSAFE_URL_SCHEME_RE = /^(?:javascript|vbscript):|^data:\s*text\/html/i;

/**
 * Runtime element & prop validator/sanitizer invoked by the hardened `SAFE_REACT` facade on every
 * `createElement`, `cloneElement`, `jsx`, and `jsxs` call.
 * Materializes own properties once into a clean plain object so stateful getters cannot TOCTOU-bypass checks.
 */
export function sanitizeElementProps(
	type: unknown,
	props: Record<string, unknown> | null | undefined,
	opts: { skipSpecialKey?: boolean } = {},
): Record<string, unknown> | null | undefined {
	if (typeof type === "string") {
		if (!SAFE_HOST_TAGS.has(type)) {
			throw new SandboxViolationError(`element <${type}> is not allowed in components`);
		}
	}
	if (props == null) return props;
	if (typeof props !== "object") {
		throw new SandboxViolationError("invalid element props");
	}
	const out: Record<string, unknown> = {};
	const keys = Object.getOwnPropertyNames(props);
	for (const key of keys) {
		if (opts.skipSpecialKey && key === "key") continue;
		const lower = key.toLowerCase();
		if (
			key === "__proto__" ||
			key === "constructor" ||
			key === "prototype" ||
			key === "dangerouslySetInnerHTML" ||
			lower === "srcdoc" ||
			EVENT_HANDLER_CI_RE.test(key)
		) {
			throw new SandboxViolationError(`prop "${key}" is not allowed in components`);
		}
		const val = props[key];
		if (typeof type === "string" && key === "ref" && val != null) {
			throw new SandboxViolationError(`prop "ref" is not allowed on <${type}> in components`);
		}
		if (UNSAFE_URL_PROPS.has(key) || lower === "xlink:href") {
			if (typeof val === "string") {
				const cleaned = val.replace(/[\u0000-\u0020]+/g, "");
				if (UNSAFE_URL_SCHEME_RE.test(cleaned)) {
					throw new SandboxViolationError(`unsafe URL in prop "${key}"`);
				}
			}
		}
		out[key] = val;
	}
	return out;
}

// ───────────────────────── JS / TSX Tokenizer ─────────────────────────

export type JsTokenKind = "ident" | "number" | "string" | "template" | "regex" | "punct" | "comment" | "ws";

export interface JsToken {
	kind: JsTokenKind;
	start: number;
	end: number;
	value: string;
	decoded: string;
}

const REGEX_PREV_KEYWORDS = new Set([
	"return",
	"throw",
	"case",
	"in",
	"of",
	"instanceof",
	"typeof",
	"void",
	"delete",
	"await",
	"yield",
	"new",
	"else",
	"do",
	"export",
	"default",
]);

const MEMBER_FORBIDDEN_PREV_KEYWORDS = new Set([
	...REGEX_PREV_KEYWORDS,
	"const",
	"let",
	"var",
	"from",
	"as",
	"extends",
]);

const OBJECT_LITERAL_PREV_PUNCT = new Set([
	"(",
	"[",
	"=",
	",",
	":",
	"?",
	"&&",
	"||",
	"??",
	"!",
	"+",
	"-",
	"~",
	"==",
	"===",
	"!=",
	"!==",
	"+=",
	"-=",
	"??=",
	"||=",
	"&&=",
]);

const MULTI_CHAR_PUNCTS = [
	">>>=",
	"===",
	"!==",
	">>>",
	"**=",
	"<<=",
	">>=",
	"&&=",
	"||=",
	"??=",
	"...",
	"=>",
	"?.",
	"==",
	"!=",
	"<=",
	">=",
	"&&",
	"||",
	"??",
	"++",
	"--",
	"**",
	"<<",
	">>",
	"+=",
	"-=",
	"*=",
	"/=",
	"%=",
	"&=",
	"|=",
	"^=",
];

function isIdentStart(ch: string): boolean {
	return (
		(ch >= "a" && ch <= "z") ||
		(ch >= "A" && ch <= "Z") ||
		ch === "_" ||
		ch === "$" ||
		ch.charCodeAt(0) >= 0x80
	);
}

function isIdentPart(ch: string): boolean {
	return isIdentStart(ch) || (ch >= "0" && ch <= "9");
}

function canStartRegex(prevSig: JsToken | null): boolean {
	if (!prevSig) return true;
	if (prevSig.kind === "number" || prevSig.kind === "string" || prevSig.kind === "regex") return false;
	if (prevSig.kind === "template") return !prevSig.value.endsWith("`");
	if (prevSig.kind === "punct") {
		return prevSig.value !== ")" && prevSig.value !== "]" && prevSig.value !== "++" && prevSig.value !== "--";
	}
	if (prevSig.kind === "ident") return REGEX_PREV_KEYWORDS.has(prevSig.decoded);
	return true;
}

function scanTemplateChunk(source: string, start: number, templateDepthStack: number[]): number {
	let i = start;
	while (i < source.length) {
		const ch = source[i];
		if (ch === "\\") {
			i += 2;
			continue;
		}
		if (ch === "`") {
			return i + 1;
		}
		if (ch === "$" && source[i + 1] === "{") {
			templateDepthStack.push(0);
			return i + 2;
		}
		i++;
	}
	return source.length;
}

/** Tokenizes JS/TSX accurately across strings, template literals (including `${...}`), comments, and regexes. */
export function tokenizeJs(source: string, mode: "tsx" | "js" = "js"): JsToken[] {
	const tokens: JsToken[] = [];
	const templateDepthStack: number[] = [];
	let prevSig: JsToken | null = null;
	let i = 0;
	const len = source.length;

	const push = (kind: JsTokenKind, start: number, end: number, decoded?: string) => {
		const value = source.slice(start, end);
		const tok: JsToken = { kind, start, end, value, decoded: decoded ?? value };
		tokens.push(tok);
		if (kind !== "ws" && kind !== "comment") prevSig = tok;
	};

	while (i < len) {
		const ch = source[i];
		const next = source[i + 1] ?? "";

		// Whitespace
		if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === "\f" || ch === "\v") {
			const start = i;
			while (i < len && /\s/.test(source[i])) i++;
			push("ws", start, i);
			continue;
		}

		// Line comment
		if (ch === "/" && next === "/") {
			const start = i;
			i += 2;
			while (i < len && source[i] !== "\n" && source[i] !== "\r") i++;
			push("comment", start, i);
			continue;
		}

		// Block comment
		if (ch === "/" && next === "*") {
			const start = i;
			i += 2;
			while (i < len && !(source[i] === "*" && source[i + 1] === "/")) i++;
			i = Math.min(len, i + 2);
			push("comment", start, i);
			continue;
		}

		// Single or double quoted string
		if (ch === "'" || ch === '"') {
			const start = i;
			const quote = ch;
			i++;
			while (i < len) {
				if (source[i] === "\\") {
					i += 2;
					continue;
				}
				if (source[i] === quote) {
					i++;
					break;
				}
				i++;
			}
			const raw = source.slice(start, i);
			const inner = raw.length >= 2 && raw[raw.length - 1] === quote ? raw.slice(1, -1) : raw.slice(1);
			push("string", start, i, decodeJsEscapes(inner));
			continue;
		}

		// Template literal head (`...` or `...${)
		if (ch === "`") {
			const start = i;
			i = scanTemplateChunk(source, i + 1, templateDepthStack);
			const raw = source.slice(start, i);
			push("template", start, i, decodeJsEscapes(raw));
			continue;
		}

		// Template expression closing brace `}` -> resume template tail
		if (ch === "}" && templateDepthStack.length > 0) {
			const top = templateDepthStack[templateDepthStack.length - 1];
			if (top === 0) {
				templateDepthStack.pop();
				const start = i;
				i = scanTemplateChunk(source, i + 1, templateDepthStack);
				const raw = source.slice(start, i);
				push("template", start, i, decodeJsEscapes(raw));
				continue;
			}
			templateDepthStack[templateDepthStack.length - 1] = top - 1;
			push("punct", i, i + 1);
			i++;
			continue;
		}

		if (ch === "{" && templateDepthStack.length > 0) {
			templateDepthStack[templateDepthStack.length - 1]++;
			push("punct", i, i + 1);
			i++;
			continue;
		}

		// TSX closing/self-closing tag punctuators so `</div` never triggers regex scanning
		if (mode === "tsx" && ((ch === "<" && next === "/") || (ch === "/" && next === ">"))) {
			push("punct", i, i + 2);
			i += 2;
			continue;
		}

		// Regex literal vs division operator
		if (ch === "/" && next !== "/" && next !== "*" && mode === "js" && canStartRegex(prevSig)) {
			const start = i;
			i++;
			let inClass = false;
			while (i < len) {
				const c = source[i];
				if (c === "\\") {
					i += 2;
					continue;
				}
				if (c === "[") inClass = true;
				else if (c === "]") inClass = false;
				else if (c === "/" && !inClass) {
					i++;
					while (i < len && /[a-z]/i.test(source[i])) i++;
					break;
				} else if (c === "\n" || c === "\r") {
					break;
				}
				i++;
			}
			push("regex", start, i);
			continue;
		}

		// Numbers
		if ((ch >= "0" && ch <= "9") || (ch === "." && next >= "0" && next <= "9")) {
			const start = i;
			if (ch === "0" && (next === "x" || next === "X" || next === "b" || next === "B" || next === "o" || next === "O")) {
				i += 2;
				while (i < len && /[0-9a-fA-F_]/.test(source[i])) i++;
			} else {
				while (i < len && /[0-9_]/.test(source[i])) i++;
				if (source[i] === "." && source[i + 1] !== ".") {
					i++;
					while (i < len && /[0-9_]/.test(source[i])) i++;
				}
				if (source[i] === "e" || source[i] === "E") {
					i++;
					if (source[i] === "+" || source[i] === "-") i++;
					while (i < len && /[0-9_]/.test(source[i])) i++;
				}
			}
			if (source[i] === "n") i++;
			push("number", start, i);
			continue;
		}

		// Identifiers (including Unicode escape sequences like \u0063onstructor or \u{66}etch)
		if (isIdentStart(ch) || (ch === "\\" && next === "u")) {
			const start = i;
			while (i < len) {
				if (source[i] === "\\" && source[i + 1] === "u") {
					if (source[i + 2] === "{") {
						const close = source.indexOf("}", i + 3);
						if (close > i + 3 && close - i <= 10) {
							i = close + 1;
							continue;
						}
					} else if (/^[0-9a-fA-F]{4}/.test(source.slice(i + 2, i + 6))) {
						i += 6;
						continue;
					}
					break;
				}
				if (isIdentPart(source[i])) {
					i++;
					continue;
				}
				break;
			}
			const raw = source.slice(start, i);
			const decoded = raw.includes("\\u") ? decodeJsEscapes(raw) : raw;
			push("ident", start, i, decoded);
			continue;
		}

		// Punctuators / operators
		let matchedPunct: string | null = null;
		for (const p of MULTI_CHAR_PUNCTS) {
			if (source.startsWith(p, i)) {
				matchedPunct = p;
				break;
			}
		}
		if (matchedPunct) {
			push("punct", i, i + matchedPunct.length);
			i += matchedPunct.length;
			continue;
		}

		push("punct", i, i + 1);
		i++;
	}

	return tokens;
}

// ───────────────────────── Sucrase Prologue Stripping ─────────────────────────

// Exact anchored Sucrase CJS helpers emitted only at the very start of compiled JS
// (including legacy `_optionalChain` / `_nullishCoalesce` so already-saved user projects still render).
const SUCRASE_PROLOGUE_PATTERNS: RegExp[] = [
	/^(?:"use strict";\s*)?Object\.defineProperty\(exports,\s*"__esModule",\s*\{\s*value:\s*true\s*\}\);\s*/,
	/^function _interopRequireDefault\(obj\) \{\s*return obj && obj\.__esModule \? obj : \{ default: obj \};\s*\}\s*/,
	/^function _interopRequireWildcard\(obj\) \{\s*if \(obj && obj\.__esModule\) \{\s*return obj;\s*\} else \{\s*var newObj = \{\};\s*if \(obj != null\) \{\s*for \(var key in obj\) \{\s*(?:__loopGuard\(\);\s*)?if \(Object\.prototype\.hasOwnProperty\.call\(obj, key\)\) \{\s*newObj\[key\] = obj\[key\];\s*\}\s*\}\s*\}\s*newObj\.default = obj;\s*return newObj;\s*\}\s*\}\s*/,
	/^function _nullishCoalesce\(lhs, rhsFn\) \{\s*if \(lhs != null\) \{\s*return lhs;\s*\} else \{\s*return rhsFn\(\);\s*\}\s*\}\s*/,
	/^function _optionalChain\(ops\) \{\s*let lastAccessLHS = undefined;\s*let value = ops\[0\];\s*let i = 1;\s*while \(i < ops\.length\) \{\s*(?:__loopGuard\(\);\s*)?const op = ops\[i\];\s*const fn = ops\[i \+ 1\];\s*i \+= 2;\s*if \(\(op === 'optionalAccess' \|\| op === 'optionalCall'\) && value == null\) \{\s*return undefined;\s*\}\s*if \(op === 'access' \|\| op === 'optionalAccess'\) \{\s*lastAccessLHS = value;\s*value = fn\(value\);\s*\} else if \(op === 'call' \|\| op === 'optionalCall'\) \{\s*value = fn\(\(\.\.\.args\) => value\.call\(lastAccessLHS, \.\.\.args\)\);\s*lastAccessLHS = undefined;\s*\}\s*\}\s*return value;\s*\}\s*/,
];

function stripSucrasePrologue(text: string): string {
	let cur = text.trimStart();
	let changed = true;
	while (changed) {
		changed = false;
		for (const re of SUCRASE_PROLOGUE_PATTERNS) {
			const next = cur.replace(re, "");
			if (next !== cur) {
				cur = next;
				changed = true;
			}
		}
	}
	return cur;
}

// ───────────────────────── Static Token-Aware Validator ─────────────────────────

const WINDOW_ALIASES = new Set(["self", "top", "parent", "frames"]);
const DANGEROUS_TAGS_JSX_RE = /<\s*(?:script|iframe|foreignobject|object|embed|meta|link|base|style|portal|template)\b/i;
const DOM_EVENT_ATTR_RE = /\bon[a-zA-Z]{2,}\s*=/;

/**
 * Returns the first forbidden token/pattern found in `source`, or `null` when clean.
 * Uses a real JS/TSX lexer so strings/comments are handled accurately while catching Unicode escapes,
 * prototype escapes, global aliases, dangerous JSX tags/props, and disallowed requires.
 */
export function findForbiddenSandboxPattern(source: string, mode: "tsx" | "js"): string | null {
	if (typeof source !== "string") return "invalid source";
	const maxLen = mode === "tsx" ? 24_000 : 48_000;
	if (source.length > maxLen) return "source too long";

	const text = mode === "js" ? stripSucrasePrologue(source) : source;
	const tokens = tokenizeJs(text, mode);
	const sig = tokens.filter((t) => t.kind !== "ws" && t.kind !== "comment");

	// Quick TSX JSX literal checks on comments-stripped TSX
	if (mode === "tsx") {
		const jsxTag = DANGEROUS_TAGS_JSX_RE.exec(text);
		if (jsxTag) return jsxTag[0];
		const evAttr = DOM_EVENT_ATTR_RE.exec(text);
		if (evAttr) return evAttr[0];
	}

	for (let i = 0; i < sig.length; i++) {
		const tok = sig[i];
		const prev = i > 0 ? sig[i - 1] : null;
		const next = i + 1 < sig.length ? sig[i + 1] : null;
		const next2 = i + 2 < sig.length ? sig[i + 2] : null;

		if (tok.kind === "string" || tok.kind === "template") {
			const decoded = tok.decoded;
			if (/https?:\/\//i.test(decoded)) return "http://";
			if (UNSAFE_URL_SCHEME_RE.test(decoded.replace(/[\u0000-\u0020]+/g, ""))) return "javascript:";
			// Direct literal bracket access to forbidden property names (e.g. `obj["constructor"]`, `obj["\u0063onstructor"]`)
			if (prev?.kind === "punct" && prev.value === "[" && next?.kind === "punct" && next.value === "]") {
				if (BLOCKED_DYNAMIC_KEYS.has(decoded) || EVENT_HANDLER_CI_RE.test(decoded)) {
					return decoded;
				}
			}
			continue;
		}

		if (tok.kind !== "ident") continue;
		const name = tok.decoded;

		if (CORE_FORBIDDEN_IDENTS.has(name)) return name;

		if (name === "while" || name === "do") {
			// Allow member property names like `obj.do` only after `.`
			if (!(prev?.kind === "punct" && prev.value === ".")) return name;
		}

		if (name === "__loopGuard") {
			if (mode === "tsx") return "__loopGuard";
			const isBareCall =
				next?.kind === "punct" &&
				next.value === "(" &&
				next2?.kind === "punct" &&
				next2.value === ")" &&
				!(prev?.kind === "ident" && (prev.decoded === "function" || prev.decoded === "var" || prev.decoded === "let" || prev.decoded === "const"));
			if (!isBareCall) return "__loopGuard";
		}

		// Global window aliases: allow member access `obj.top` and CSS object key `{ top: 0 }` / `, top: 0`
		if (WINDOW_ALIASES.has(name)) {
			const isPropAfterDot = prev?.kind === "punct" && (prev.value === "." || prev.value === "?.");
			const isCssTopKey =
				name === "top" &&
				next?.kind === "punct" &&
				next.value === ":" &&
				prev?.kind === "punct" &&
				(prev.value === "{" || prev.value === ",");
			if (!isPropAfterDot && !isCssTopKey) return name;
		}

		// `Math.random`
		if (name === "Math" && next?.kind === "punct" && next.value === "." && next2?.kind === "ident" && next2.decoded === "random") {
			return "Math.random";
		}

		// CSS transitions/animations don't interpolate deterministically in frame-by-frame Remotion renders
		if ((name === "transition" || name === "animation") && next?.kind === "punct" && next.value === ":") {
			return `${name}:`;
		}

		// Dynamic import(...)
		if (name === "import" && next?.kind === "punct" && next.value === "(") {
			return "import(";
		}

		// `require` checks
		if (name === "require") {
			if (mode === "tsx") return "require";
			const arg = next?.kind === "punct" && next.value === "(" ? next2 : null;
			const close = i + 3 < sig.length ? sig[i + 3] : null;
			const okReq =
				arg?.kind === "string" &&
				ALLOWED_SANDBOX_MODULES.has(arg.decoded) &&
				close?.kind === "punct" &&
				close.value === ")";
			if (!okReq) return "require";
		}

		// Compiled `createElement("script" | "iframe" | ...)`
		if ((name === "createElement" || name === "cloneElement") && next?.kind === "punct" && next.value === "(" && next2?.kind === "string") {
			if (FORBIDDEN_HOST_TAGS_LOWER.has(next2.decoded.toLowerCase())) {
				return `${name}("${next2.decoded}"`;
			}
		}

		// Object literal DOM event handler keys `{ onClick: ... }`
		if (
			EVENT_HANDLER_NAME_RE.test(name) &&
			next?.kind === "punct" &&
			next.value === ":" &&
			prev?.kind === "punct" &&
			(prev.value === "{" || prev.value === ",")
		) {
			return name;
		}
	}

	return null;
}

// ───────────────────────── Lexical Loop Guarding ─────────────────────────

function findMatchingToken(sig: JsToken[], openIdx: number, openVal: string, closeVal: string): number {
	let depth = 0;
	for (let j = openIdx; j < sig.length; j++) {
		if (sig[j].kind === "punct") {
			if (sig[j].value === openVal) depth++;
			else if (sig[j].value === closeVal && --depth === 0) return j;
		}
	}
	return -1;
}

function findSingleStatementEnd(sig: JsToken[], startIdx: number): number {
	let paren = 0;
	let bracket = 0;
	let brace = 0;
	for (let j = startIdx; j < sig.length; j++) {
		const t = sig[j];
		if (t.kind === "punct") {
			if (t.value === "(") paren++;
			else if (t.value === ")") paren = Math.max(0, paren - 1);
			else if (t.value === "[") bracket++;
			else if (t.value === "]") bracket = Math.max(0, bracket - 1);
			else if (t.value === "{") brace++;
			else if (t.value === "}") {
				if (brace === 0) return j - 1;
				brace--;
				if (brace === 0 && paren === 0 && bracket === 0) {
					const next = sig[j + 1];
					if (next?.kind === "ident" && next.decoded === "else") continue;
					return j;
				}
			} else if (t.value === ";" && paren === 0 && bracket === 0 && brace === 0) {
				const next = sig[j + 1];
				if (next?.kind === "ident" && next.decoded === "else") continue;
				return j;
			}
		}
	}
	return sig.length - 1;
}

interface TextEdit {
	pos: number;
	order: number;
	text: string;
}

function applyEdits(source: string, edits: TextEdit[]): string {
	if (edits.length === 0) return source;
	const sorted = [...edits].sort((a, b) => a.pos - b.pos || a.order - b.order);
	let out = "";
	let cursor = 0;
	for (const e of sorted) {
		out += source.slice(cursor, e.pos) + e.text;
		cursor = e.pos;
	}
	return out + source.slice(cursor);
}

/**
 * Lexically-aware, whitespace-agnostic loop guard: injects `__loopGuard();` at the start of every
 * real `for (...)`, `while (...)`, and `do { ... }` loop body while never modifying string literals,
 * template text, comments, or regex literals. Idempotent if already guarded.
 */
export function guardLoops(js: string): string {
	const tokens = tokenizeJs(js, "js");
	const sig = tokens.filter((t) => t.kind !== "ws" && t.kind !== "comment");
	const doWhileAt = new Set<number>();
	const edits: TextEdit[] = [];
	let seq = 0;

	const alreadyGuardedAfter = (braceIdx: number): boolean => {
		const a = sig[braceIdx + 1];
		const b = sig[braceIdx + 2];
		const c = sig[braceIdx + 3];
		return (
			a?.kind === "ident" &&
			a.decoded === "__loopGuard" &&
			b?.kind === "punct" &&
			b.value === "(" &&
			c?.kind === "punct" &&
			c.value === ")"
		);
	};

	for (let i = 0; i < sig.length; i++) {
		const tok = sig[i];
		if (tok.kind !== "ident") continue;
		const prev = i > 0 ? sig[i - 1] : null;
		if (prev?.kind === "punct" && (prev.value === "." || prev.value === "?.")) continue;

		if (tok.decoded === "while" && doWhileAt.has(i)) continue;

		if (tok.decoded === "do") {
			const openBrace = sig[i + 1];
			if (openBrace?.kind === "punct" && openBrace.value === "{") {
				const closeBraceIdx = findMatchingToken(sig, i + 1, "{", "}");
				if (closeBraceIdx > i + 1) {
					const maybeWhile = sig[closeBraceIdx + 1];
					if (maybeWhile?.kind === "ident" && maybeWhile.decoded === "while") {
						doWhileAt.add(closeBraceIdx + 1);
					}
				}
				if (!alreadyGuardedAfter(i + 1)) {
					edits.push({ pos: openBrace.end, order: seq++, text: " __loopGuard();" });
				}
			}
			continue;
		}

		if (tok.decoded === "for" || tok.decoded === "while") {
			let openParenIdx = i + 1;
			if (tok.decoded === "for" && sig[openParenIdx]?.kind === "ident" && sig[openParenIdx].decoded === "await") {
				openParenIdx++;
			}
			if (sig[openParenIdx]?.kind !== "punct" || sig[openParenIdx].value !== "(") continue;
			const closeParenIdx = findMatchingToken(sig, openParenIdx, "(", ")");
			if (closeParenIdx < 0) continue;
			const bodyStartIdx = closeParenIdx + 1;
			const bodyStart = sig[bodyStartIdx];
			if (!bodyStart) continue;

			if (bodyStart.kind === "punct" && bodyStart.value === "{") {
				if (!alreadyGuardedAfter(bodyStartIdx)) {
					edits.push({ pos: bodyStart.end, order: seq++, text: " __loopGuard();" });
				}
			} else {
				const stmtEndIdx = findSingleStatementEnd(sig, bodyStartIdx);
				const stmtEnd = sig[Math.max(bodyStartIdx, stmtEndIdx)];
				edits.push({ pos: bodyStart.start, order: seq++, text: "{ __loopGuard(); " });
				edits.push({ pos: stmtEnd.end, order: seq++, text: " }" });
			}
		}
	}

	return applyEdits(js, edits);
}

// ───────────────────────── Runtime Computed-Member Instrumentation ─────────────────────────

/**
 * Rewrites every computed member access (`obj[expr]`, `obj?.[expr]`) and computed property key
 * (`{ [expr]: val }`, `const { [expr]: v } = obj`) in compiled JS into `[__safeKey((expr))]` so
 * runtime string concatenation / template / `String.fromCharCode` escapes can never reach
 * `constructor`, `__proto__`, `prototype`, event handlers, or dangerous DOM properties.
 */
export function instrumentComputedAccess(js: string): string {
	const tokens = tokenizeJs(js, "js");
	const sig = tokens.filter((t) => t.kind !== "ws" && t.kind !== "comment");
	const braceKindStack: Array<"object" | "block"> = [];
	const edits: TextEdit[] = [];
	let seq = 0;

	const isObjectBrace = (prev: JsToken | null): boolean => {
		if (!prev) return false;
		if (prev.kind === "punct") return OBJECT_LITERAL_PREV_PUNCT.has(prev.value);
		if (prev.kind === "ident") {
			return (
				REGEX_PREV_KEYWORDS.has(prev.decoded) ||
				prev.decoded === "const" ||
				prev.decoded === "let" ||
				prev.decoded === "var"
			);
		}
		return false;
	};

	const isComputedBracket = (idx: number, lastClosedBraceKind: "object" | "block" | null): boolean => {
		const prev = idx > 0 ? sig[idx - 1] : null;
		if (!prev) return false;

		// Case 1: Member access `expr[key]` or `expr?.[key]`
		if (prev.kind === "punct") {
			if (prev.value === "?." || prev.value === ")" || prev.value === "]") return true;
			if (prev.value === "}" && lastClosedBraceKind === "object") return true;
		} else if (prev.kind === "number" || prev.kind === "string" || prev.kind === "regex") {
			return true;
		} else if (prev.kind === "template" && prev.value.endsWith("`")) {
			return true;
		} else if (prev.kind === "ident" && !MEMBER_FORBIDDEN_PREV_KEYWORDS.has(prev.decoded)) {
			return true;
		}

		// Case 2: Computed property key `{ [key]: val }`, `{ [key]() {} }`, `const { [key]: v } = obj`
		const inObjectOrBinding = braceKindStack[braceKindStack.length - 1] === "object";
		const prevAllowsComputedKey =
			(prev.kind === "punct" && (prev.value === "{" || prev.value === ",")) ||
			(prev.kind === "ident" && (prev.decoded === "get" || prev.decoded === "set" || prev.decoded === "async" || prev.decoded === "static"));
		if (inObjectOrBinding && prevAllowsComputedKey) {
			const closeIdx = findMatchingToken(sig, idx, "[", "]");
			const afterClose = closeIdx > idx ? sig[closeIdx + 1] : null;
			if (afterClose?.kind === "punct" && (afterClose.value === ":" || afterClose.value === "(")) {
				return true;
			}
		}

		return false;
	};

	let lastClosedBraceKind: "object" | "block" | null = null;

	for (let i = 0; i < sig.length; i++) {
		const tok = sig[i];
		const prev = i > 0 ? sig[i - 1] : null;
		if (tok.kind === "punct" && tok.value === "{") {
			braceKindStack.push(isObjectBrace(prev) ? "object" : "block");
			lastClosedBraceKind = null;
			continue;
		}
		if (tok.kind === "punct" && tok.value === "}") {
			lastClosedBraceKind = braceKindStack.pop() ?? "block";
			continue;
		}
		if (tok.kind === "punct" && tok.value === "[") {
			const closeIdx = findMatchingToken(sig, i, "[", "]");
			if (closeIdx > i + 1 && isComputedBracket(i, lastClosedBraceKind)) {
				edits.push({ pos: tok.end, order: seq++, text: "__safeKey((" });
				edits.push({ pos: sig[closeIdx].start, order: -seq++, text: "))" });
			}
		}
		lastClosedBraceKind = null;
	}

	return applyEdits(js, edits);
}
