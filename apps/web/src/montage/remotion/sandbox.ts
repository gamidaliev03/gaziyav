// Shared spec-compliant Acorn AST sandbox validator, loop instrumenter, and runtime computed-member
// guard for custom AI-generated Remotion components.
// Used on the server during TSX compilation (montage/server/plan.ts) and at load/render time
// (montage/remotion/custom.tsx, montage/remotion/composition.tsx) so persisted props.js is always re-verified.
import { parse, type Node as AcornNode } from "acorn";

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
	// DOM escape & Remotion dangerous export identifiers
	"ownerDocument",
	"defaultView",
	"contentWindow",
	"contentDocument",
	"innerHTML",
	"outerHTML",
	"insertAdjacentHTML",
	"shadowRoot",
	"getRootNode",
	"parentNode",
	"parentElement",
	"closest",
	"IFrame",
	"prefetch",
	// V8 stack-trace hook & dangerous browser/runtime globals
	"prepareStackTrace",
	"WebAssembly",
	"BroadcastChannel",
	"MessageChannel",
	"queueMicrotask",
	"cookieStore",
	"history",
	"Image",
	"Audio",
]);

/** Runtime-blocked property keys enforced by `__safeKey()` on every computed member/property access. */
const BLOCKED_DYNAMIC_KEYS = new Set([
	...CORE_FORBIDDEN_IDENTS,
	"self",
	"top",
	"parent",
	"frames",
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
 * `createElement`, `cloneElement`, `jsx`, and `jsxs` call, and by `validateRenderedTree`.
 * - Rejects `ref` unconditionally for ALL element types (host tags AND React/forwardRef components).
 * - Rejects non-string values on URL-bearing props (`href`, `src`, `xlinkHref`, `xlink:href`, `action`, `formAction`, `poster`).
 * - Materializes own properties once into a clean plain object so stateful getters cannot TOCTOU-bypass checks.
 */
export function sanitizeElementProps(
	type: unknown,
	props: Record<string, unknown> | null | undefined,
	opts: { skipSpecialKey?: boolean; rejectAccessors?: boolean } = {},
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
		if (opts.rejectAccessors) {
			const desc = Object.getOwnPropertyDescriptor(props, key);
			if (desc && (desc.get || desc.set)) {
				throw new SandboxViolationError(`accessor prop "${key}" is not allowed in components`);
			}
		}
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
		if (key === "ref" && val != null) {
			throw new SandboxViolationError('prop "ref" is not allowed in components');
		}
		if (UNSAFE_URL_PROPS.has(key) || lower === "xlink:href") {
			if (val != null) {
				if (typeof val !== "string") {
					throw new SandboxViolationError(`prop "${key}" must be a string`);
				}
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

function stripSucrasePrologueWithOffset(source: string): { body: string; offset: number } {
	let pos = 0;
	while (pos < source.length && /\s/.test(source[pos])) pos++;
	let changed = true;
	while (changed) {
		changed = false;
		const slice = source.slice(pos);
		for (const re of SUCRASE_PROLOGUE_PATTERNS) {
			const m = re.exec(slice);
			if (m && m[0].length > 0) {
				pos += m[0].length;
				changed = true;
			}
		}
	}
	return { body: source.slice(pos), offset: pos };
}

// ───────────────────────── Generic Acorn AST Walker ─────────────────────────

type AnyNode = AcornNode & Record<string, any>;

function isAstNode(v: unknown): v is AnyNode {
	return Boolean(v && typeof v === "object" && typeof (v as AnyNode).type === "string" && typeof (v as AnyNode).start === "number");
}

function walkAst(
	node: AnyNode,
	visit: (node: AnyNode, parent: AnyNode | null, parentKey: string | null) => boolean | void,
	parent: AnyNode | null = null,
	parentKey: string | null = null,
): boolean {
	if (visit(node, parent, parentKey) === true) return true;
	for (const key of Object.keys(node)) {
		if (key === "type" || key === "start" || key === "end" || key === "loc" || key === "range") continue;
		const val = node[key];
		if (Array.isArray(val)) {
			for (let i = 0; i < val.length; i++) {
				if (isAstNode(val[i]) && walkAst(val[i], visit, node, key)) return true;
			}
		} else if (isAstNode(val)) {
			if (walkAst(val, visit, node, key)) return true;
		}
	}
	return false;
}

function parseScriptStrict(js: string): AnyNode {
	return parse(js, {
		ecmaVersion: "latest",
		sourceType: "script",
		allowReturnOutsideFunction: false,
		allowHashBang: false,
	}) as unknown as AnyNode;
}

// ───────────────────────── Spec-Compliant AST Validator ─────────────────────────

const WINDOW_ALIASES = new Set(["self", "top", "parent", "frames"]);

function validateJsAst(source: string): string | null {
	const { body } = stripSucrasePrologueWithOffset(source);
	let ast: AnyNode;
	try {
		ast = parseScriptStrict(body);
	} catch {
		return "invalid syntax";
	}

	let found: string | null = null;
	const fail = (reason: string): true => {
		found = reason;
		return true;
	};

	walkAst(ast, (node, parent, parentKey) => {
		switch (node.type) {
			case "WithStatement":
				return fail("with");
			case "DebuggerStatement":
				return fail("debugger");
			case "ImportExpression":
				return fail("import(");
			case "MetaProperty":
				return fail("meta property");
			case "WhileStatement":
				return fail("while");
			case "DoWhileStatement":
				return fail("do");
			case "PrivateIdentifier":
				if (typeof node.name === "string" && CORE_FORBIDDEN_IDENTS.has(node.name)) {
					return fail(node.name);
				}
				return;
			case "Literal": {
				if (typeof node.value === "string") {
					const s = node.value;
					if (/https?:\/\//i.test(s)) return fail("http://");
					if (UNSAFE_URL_SCHEME_RE.test(s.replace(/[\u0000-\u0020]+/g, ""))) return fail("javascript:");
				}
				return;
			}
			case "TemplateElement": {
				const s = String(node.value?.cooked ?? node.value?.raw ?? "");
				if (/https?:\/\//i.test(s)) return fail("http://");
				if (UNSAFE_URL_SCHEME_RE.test(s.replace(/[\u0000-\u0020]+/g, ""))) return fail("javascript:");
				return;
			}
			case "Identifier": {
				const name = String(node.name);
				if (CORE_FORBIDDEN_IDENTS.has(name)) return fail(name);

				if (name === "__loopGuard") {
					const okCall =
						parent?.type === "CallExpression" &&
						parentKey === "callee" &&
						Array.isArray(parent.arguments) &&
						parent.arguments.length === 0;
					if (!okCall) return fail("__loopGuard");
					return;
				}

				if (name === "require") {
					const okReq =
						parent?.type === "CallExpression" &&
						parentKey === "callee" &&
						Array.isArray(parent.arguments) &&
						parent.arguments.length === 1 &&
						parent.arguments[0]?.type === "Literal" &&
						typeof parent.arguments[0].value === "string" &&
						ALLOWED_SANDBOX_MODULES.has(parent.arguments[0].value);
					if (!okReq) return fail("require");
					return;
				}

				if (WINDOW_ALIASES.has(name)) {
					const isNonComputedMemberProp =
						parent?.type === "MemberExpression" && parentKey === "property" && !parent.computed;
					const isCssTopKey =
						name === "top" &&
						parent?.type === "Property" &&
						parentKey === "key" &&
						!parent.computed &&
						!parent.shorthand &&
						parent.kind === "init";
					if (!isNonComputedMemberProp && !isCssTopKey) {
						return fail(name);
					}
				}
				return;
			}
			case "MemberExpression": {
				if (
					!node.computed &&
					node.object?.type === "Identifier" &&
					node.object.name === "Math" &&
					node.property?.type === "Identifier" &&
					node.property.name === "random"
				) {
					return fail("Math.random");
				}
				if (node.computed && node.property?.type === "Literal" && typeof node.property.value === "string") {
					const propStr = node.property.value;
					if (BLOCKED_DYNAMIC_KEYS.has(propStr) || EVENT_HANDLER_CI_RE.test(propStr)) {
						return fail(propStr);
					}
				}
				return;
			}
			case "Property":
			case "MethodDefinition":
			case "PropertyDefinition": {
				const key = node.key;
				if (!node.computed) {
					const keyName =
						key?.type === "Identifier"
							? String(key.name)
							: key?.type === "Literal" && typeof key.value === "string"
								? key.value
								: null;
					if (keyName) {
						if (CORE_FORBIDDEN_IDENTS.has(keyName)) return fail(keyName);
						if (node.type === "Property" && (keyName === "transition" || keyName === "animation")) {
							return fail(`${keyName}:`);
						}
						if (EVENT_HANDLER_NAME_RE.test(keyName)) return fail(keyName);
					}
				} else if (key?.type === "Literal" && typeof key.value === "string") {
					if (BLOCKED_DYNAMIC_KEYS.has(key.value) || EVENT_HANDLER_CI_RE.test(key.value)) {
						return fail(key.value);
					}
				}
				return;
			}
			case "CallExpression": {
				const callee = node.callee;
				const calleeName =
					callee?.type === "Identifier"
						? String(callee.name)
						: callee?.type === "MemberExpression" && !callee.computed && callee.property?.type === "Identifier"
							? String(callee.property.name)
							: null;
				if (
					(calleeName === "createElement" || calleeName === "cloneElement") &&
					Array.isArray(node.arguments) &&
					node.arguments[0]?.type === "Literal" &&
					typeof node.arguments[0].value === "string"
				) {
					const tag = node.arguments[0].value;
					if (FORBIDDEN_HOST_TAGS_LOWER.has(tag.toLowerCase())) {
						return fail(`${calleeName}("${tag}"`);
					}
				}
				return;
			}
		}
	});

	return found;
}

// Lightweight TSX pre-check for direct `"tsx"` callers (e.g. unit tests & composition.tsx `props.code` defense-in-depth).
// All actual compilation & execution paths ALWAYS run Sucrase → Acorn AST validation (`validateJsAst`).
const DANGEROUS_TAGS_JSX_RE = /<\s*(?:script|iframe|foreignobject|object|embed|meta|link|base|style|portal|template)\b/i;
const DOM_EVENT_ATTR_RE = /\bon[a-zA-Z]{2,}\s*=/;
const TSX_CORE_FORBIDDEN_RE = new RegExp(`\\b(${[...CORE_FORBIDDEN_IDENTS].map((s) => s.replace(/\$/g, "\\$")).join("|")}|while|require)\\b`);

function stripCommentsForTsx(source: string): string {
	let out = "";
	let i = 0;
	const len = source.length;
	while (i < len) {
		const ch = source[i];
		const next = source[i + 1] ?? "";
		if (ch === "/" && next === "/") {
			while (i < len && source[i] !== "\n" && source[i] !== "\r") i++;
			continue;
		}
		if (ch === "/" && next === "*") {
			i += 2;
			while (i < len && !(source[i] === "*" && source[i + 1] === "/")) i++;
			i = Math.min(len, i + 2);
			out += " ";
			continue;
		}
		out += ch;
		i++;
	}
	return out;
}

function validateTsxQuick(source: string): string | null {
	const decoded = source.includes("\\u") || source.includes("\\x") ? decodeJsEscapes(source) : source;
	const clean = stripCommentsForTsx(decoded);

	const jsxTag = DANGEROUS_TAGS_JSX_RE.exec(clean);
	if (jsxTag) return jsxTag[0];
	const evAttr = DOM_EVENT_ATTR_RE.exec(clean);
	if (evAttr) return evAttr[0];
	if (/\bdo\s*\{/.test(clean)) return "do";
	if (/\bimport\s*\(/.test(clean)) return "import(";
	if (/\bMath\s*\.\s*random\b/.test(clean)) return "Math.random";
	if (/\b(?:transition|animation)\s*:/.test(clean)) return "transition:";
	if (/https?:\/\//i.test(clean)) return "http://";
	if (UNSAFE_URL_SCHEME_RE.test(clean.replace(/[\u0000-\u0020]+/g, ""))) return "javascript:";

	const core = TSX_CORE_FORBIDDEN_RE.exec(clean);
	if (core) return core[1];

	// Window aliases (`self`, `top`, `parent`, `frames`) outside dot access and CSS `{ top: 0 }`
	const aliasRe = /(?<![.\w$])(self|top|parent|frames)\b/g;
	for (;;) {
		const m = aliasRe.exec(clean);
		if (!m) break;
		const name = m[1];
		const after = clean.slice(m.index + name.length);
		if (name === "top" && /^\s*:/.test(after)) {
			const before = clean.slice(0, m.index).trimEnd();
			const prevChar = before[before.length - 1];
			if (prevChar === "{" || prevChar === ",") continue;
		}
		return name;
	}
	return null;
}

/**
 * Returns the first forbidden token/pattern found in `source`, or `null` when clean.
 * - `mode === "js"`: parses compiled JS with spec-compliant Acorn AST (failing closed on syntax error).
 * - `mode === "tsx"`: runs decoded pre-check (all execution paths also compile with Sucrase and validate via Acorn AST).
 */
export function findForbiddenSandboxPattern(source: string, mode: "tsx" | "js"): string | null {
	if (typeof source !== "string") return "invalid source";
	const maxLen = mode === "tsx" ? 24_000 : 48_000;
	if (source.length > maxLen) return "source too long";
	return mode === "js" ? validateJsAst(source) : validateTsxQuick(source);
}

// ───────────────────────── Span Edit Applier ─────────────────────────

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

// ───────────────────────── Acorn AST Loop Guarding ─────────────────────────

const LOOP_NODE_TYPES = new Set([
	"ForStatement",
	"ForInStatement",
	"ForOfStatement",
	"WhileStatement",
	"DoWhileStatement",
]);

function isAlreadyGuardedBlock(block: AnyNode): boolean {
	const first = Array.isArray(block.body) ? block.body[0] : null;
	return Boolean(
		first?.type === "ExpressionStatement" &&
			first.expression?.type === "CallExpression" &&
			first.expression.callee?.type === "Identifier" &&
			first.expression.callee.name === "__loopGuard" &&
			Array.isArray(first.expression.arguments) &&
			first.expression.arguments.length === 0,
	);
}

/**
 * Spec-compliant Acorn AST loop guard: injects `__loopGuard();` at the start of every
 * `for`, `for..in`, `for..of`, `while`, and `do..while` loop body. Never touches strings,
 * template literals, comments, or regex literals. Idempotent if already guarded.
 */
export function guardLoops(js: string): string {
	let ast: AnyNode;
	try {
		ast = parseScriptStrict(js);
	} catch {
		return js;
	}

	const edits: TextEdit[] = [];
	let seq = 0;

	walkAst(ast, (node) => {
		if (!LOOP_NODE_TYPES.has(node.type)) return;
		const body = node.body as AnyNode | undefined;
		if (!body) return;
		if (body.type === "BlockStatement") {
			if (!isAlreadyGuardedBlock(body)) {
				edits.push({ pos: body.start + 1, order: seq++, text: " __loopGuard();" });
			}
		} else {
			edits.push({ pos: body.start, order: seq++, text: "{ __loopGuard(); " });
			edits.push({ pos: body.end, order: -(seq++), text: " }" });
		}
	});

	return applyEdits(js, edits);
}

// ───────────────────────── Acorn AST Computed-Member Instrumentation ─────────────────────────

/**
 * Spec-compliant Acorn AST rewriter: wraps every computed member access (`MemberExpression.property`
 * when `computed: true`) and every computed property/method/field key (`Property`, `MethodDefinition`,
 * `PropertyDefinition` when `computed: true`) in `__safeKey((...))`.
 * Covers `function(){}[k]`, `async function(){}[k]`, `class{}[k]`, optional chaining `a?.[k]`,
 * object/destructuring `{ [k]: x }`, and arbitrary nested expressions with zero lexer heuristics.
 */
export function instrumentComputedAccess(js: string): string {
	let ast: AnyNode;
	try {
		ast = parseScriptStrict(js);
	} catch {
		throw new SandboxViolationError("invalid syntax in component");
	}

	const { offset: prologueLen } = stripSucrasePrologueWithOffset(js);
	const edits: TextEdit[] = [];
	let seq = 0;

	walkAst(ast, (node) => {
		if (node.start < prologueLen) return;

		if (node.type === "MemberExpression" && node.computed === true && isAstNode(node.property)) {
			const prop = node.property;
			edits.push({ pos: prop.start, order: seq++, text: "__safeKey((" });
			edits.push({ pos: prop.end, order: -(seq++), text: "))" });
			return;
		}

		if (
			(node.type === "Property" || node.type === "MethodDefinition" || node.type === "PropertyDefinition") &&
			node.computed === true &&
			isAstNode(node.key)
		) {
			const key = node.key;
			edits.push({ pos: key.start, order: seq++, text: "__safeKey((" });
			edits.push({ pos: key.end, order: -(seq++), text: "))" });
		}
	});

	return applyEdits(js, edits);
}
