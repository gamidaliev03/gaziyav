// Sandboxed loader of DeepSeek's own components: compiled (sucrase, on the server) CommonJS evaluated with a
// whitelist of modules. A broken component never breaks the preview or the export — it renders nothing and
// reports "[montage-error] …" (the agent's still check reads these and fixes the code before the user sees it).
import React from "react";
import * as Remotion from "remotion";
import * as Noise from "@remotion/noise";
import * as Paths from "@remotion/paths";
import * as Shapes from "@remotion/shapes";
import { Lottie, Picture, useFont } from "./assets";
import { E, env, mix, prog } from "./ease";
import { emojiFont, font } from "./fonts";
import {
	findForbiddenSandboxPattern,
	guardLoops,
	instrumentComputedAccess,
	SAFE_HOST_TAGS,
	safeKey,
	SandboxViolationError,
	sanitizeElementProps,
} from "./sandbox";

/** Explicit frozen allowlist of safe Remotion APIs (omits IFrame, prefetch, Internals, Video/Audio, watchStaticFile). */
const SAFE_REMOTION = Object.freeze({
	AbsoluteFill: Remotion.AbsoluteFill,
	Sequence: Remotion.Sequence,
	Series: Remotion.Series,
	Loop: Remotion.Loop,
	Freeze: Remotion.Freeze,
	Img: Remotion.Img,
	useCurrentFrame: Remotion.useCurrentFrame,
	useVideoConfig: Remotion.useVideoConfig,
	interpolate: Remotion.interpolate,
	interpolateColors: Remotion.interpolateColors,
	spring: Remotion.spring,
	measureSpring: Remotion.measureSpring,
	Easing: Remotion.Easing,
	random: Remotion.random,
	delayRender: Remotion.delayRender,
	continueRender: Remotion.continueRender,
	cancelRender: Remotion.cancelRender,
});

const SAFE_NOISE = Object.freeze({ ...Noise });
const SAFE_PATHS = Object.freeze({ ...Paths });
const SAFE_SHAPES = Object.freeze({ ...Shapes });
const SAFE_KIT = Object.freeze({
	E: Object.freeze({ ...E }),
	env,
	mix,
	prog,
	font,
	emojiFont,
	Lottie,
	Picture,
	useFont,
});

const SERIES_SEQUENCE = (Remotion.Series as { Sequence?: unknown }).Sequence;
const SHAPE_COMPONENTS = (Object.values(SAFE_SHAPES) as unknown[]).filter(
	(v): v is object => Boolean(v && typeof v === "object" && "$$typeof" in v),
);

/** Explicit set of host-provided React components allowed as element `type` without per-render wrapping. */
const KNOWN_SAFE_COMPONENTS = new Set<unknown>([
	React.Fragment,
	SAFE_REMOTION.AbsoluteFill,
	SAFE_REMOTION.Sequence,
	SAFE_REMOTION.Series,
	...(SERIES_SEQUENCE ? [SERIES_SEQUENCE] : []),
	SAFE_REMOTION.Loop,
	SAFE_REMOTION.Freeze,
	SAFE_REMOTION.Img,
	...SHAPE_COMPONENTS,
	Lottie,
	Picture,
]);

// Freeze mutable forwardRef/module objects exposed to sandboxed code so `.render` / `.Sequence` cannot be hijacked.
for (const item of [
	SAFE_REMOTION.AbsoluteFill,
	SAFE_REMOTION.Sequence,
	SAFE_REMOTION.Series,
	SERIES_SEQUENCE,
	SAFE_REMOTION.Img,
	SAFE_REMOTION.Easing,
	...SHAPE_COMPONENTS,
]) {
	if (item && (typeof item === "object" || typeof item === "function")) {
		Object.freeze(item);
	}
}

const WRAPPED_COMPONENTS = new WeakSet<object>();
const WRAPPER_CACHE = new WeakMap<Function, React.FC<any>>();

function isTrustedComponentType(type: unknown): boolean {
	if (typeof type === "string") return SAFE_HOST_TAGS.has(type);
	if (KNOWN_SAFE_COMPONENTS.has(type)) return true;
	if ((typeof type === "function" || (typeof type === "object" && type !== null)) && WRAPPED_COMPONENTS.has(type)) {
		return true;
	}
	return false;
}

function wrapSandboxComponent(fn: Function, label?: string): React.FC<any> {
	if ((fn as { prototype?: { isReactComponent?: unknown } }).prototype?.isReactComponent) {
		throw new SandboxViolationError("class components are not allowed in components");
	}
	if (WRAPPED_COMPONENTS.has(fn)) return fn as React.FC<any>;
	const cached = WRAPPER_CACHE.get(fn);
	if (cached) return cached;

	const displayLabel = label || fn.name || "child";
	const wrapped: React.FC<any> = function SandboxedComponent(props: any) {
		try {
			const out = (fn as React.FC<any>)(props);
			validateRenderedTree(out, new WeakMap<object, boolean>(), 0, true);
			return out;
		} catch (error) {
			if (error instanceof SandboxViolationError) {
				console.error(`[montage-error] ${displayLabel} blocked: ${error.message}`);
				return null;
			}
			throw error;
		}
	};
	Object.freeze(wrapped);
	WRAPPER_CACHE.set(fn, wrapped);
	WRAPPED_COMPONENTS.add(wrapped);
	return wrapped;
}

function resolveSafeType(type: unknown): any {
	if (typeof type === "string") {
		if (!SAFE_HOST_TAGS.has(type)) {
			throw new SandboxViolationError(`element <${type}> is not allowed in components`);
		}
		return type;
	}
	if (KNOWN_SAFE_COMPONENTS.has(type)) return type;
	if ((typeof type === "function" || (typeof type === "object" && type !== null)) && WRAPPED_COMPONENTS.has(type)) {
		return type;
	}
	if (typeof type === "function") {
		return wrapSandboxComponent(type);
	}
	throw new SandboxViolationError("element type is not allowed in components");
}

function safeCreateElement(type: any, props: any, ...children: any[]) {
	const resolvedType = resolveSafeType(type);
	const cleanProps = sanitizeElementProps(resolvedType, props);
	return React.createElement(resolvedType, cleanProps, ...children);
}

function safeCloneElement(element: any, props?: any, ...children: any[]) {
	if (!React.isValidElement(element)) {
		throw new SandboxViolationError("invalid element passed to cloneElement");
	}
	validateRenderedTree(element, new WeakMap<object, boolean>(), 0, true);
	const resolvedType = resolveSafeType(element.type);
	const cleanProps = sanitizeElementProps(resolvedType, props);
	return React.cloneElement(element, cleanProps ?? undefined, ...children);
}

function safeJsx(type: any, props: any, key?: React.Key) {
	const resolvedType = resolveSafeType(type);
	const cleanProps = sanitizeElementProps(resolvedType, props);
	if (key !== undefined) {
		return React.createElement(resolvedType, { ...(cleanProps ?? {}), key });
	}
	return React.createElement(resolvedType, cleanProps);
}

function safeMemo(type: any, compare?: any) {
	let inner: any;
	if (typeof type === "function") {
		inner = KNOWN_SAFE_COMPONENTS.has(type) ? type : wrapSandboxComponent(type);
	} else if (KNOWN_SAFE_COMPONENTS.has(type) || (typeof type === "object" && type !== null && WRAPPED_COMPONENTS.has(type))) {
		inner = type;
	} else {
		throw new SandboxViolationError("React.memo requires a valid component");
	}
	if (compare !== undefined && typeof compare !== "function") {
		throw new SandboxViolationError("React.memo compare argument must be a function");
	}
	const memoized = Object.freeze(React.memo(inner, compare));
	WRAPPED_COMPONENTS.add(memoized);
	return memoized;
}

const SAFE_CHILDREN = Object.freeze({
	map: React.Children.map,
	forEach: React.Children.forEach,
	count: React.Children.count,
	only: React.Children.only,
	toArray: React.Children.toArray,
});

/** Explicit frozen React facade (omits Component, PureComponent, forwardRef, lazy, createContext, createRef, useRef, internals). */
const SAFE_REACT = Object.freeze({
	Fragment: React.Fragment,
	createElement: safeCreateElement,
	cloneElement: safeCloneElement,
	isValidElement: React.isValidElement,
	Children: SAFE_CHILDREN,
	useMemo: React.useMemo,
	useCallback: React.useCallback,
	useState: React.useState,
	useId: React.useId,
	memo: safeMemo,
});

const SAFE_JSX_RUNTIME = Object.freeze({
	Fragment: React.Fragment,
	jsx: safeJsx,
	jsxs: safeJsx,
	jsxDEV: safeJsx,
});

const MODULES: Record<string, unknown> = Object.freeze(
	Object.assign(Object.create(null), {
		react: SAFE_REACT,
		"react/jsx-runtime": SAFE_JSX_RUNTIME,
		remotion: SAFE_REMOTION,
		"@remotion/noise": SAFE_NOISE,
		"@remotion/paths": SAFE_PATHS,
		"@remotion/shapes": SAFE_SHAPES,
		"./kit": SAFE_KIT,
	}),
);

const cache = new Map<string, React.FC<any> | null>();
/** Globals a layer never needs; passed as undefined parameters, so the code can't reach them by name. */
const SHADOWED = [
	"window",
	"self",
	"globalThis",
	"global",
	"document",
	"top",
	"parent",
	"frames",
	"opener",
	"location",
	"navigator",
	"fetch",
	"XMLHttpRequest",
	"WebSocket",
	"EventSource",
	"localStorage",
	"sessionStorage",
	"indexedDB",
	"caches",
	"importScripts",
	"Worker",
	"SharedWorker",
	"studioApp",
	"gaziyavAI",
	"openfilmNative",
	"process",
	"Function",
	"eval",
	"Proxy",
	"Reflect",
	"Symbol",
	"postMessage",
	"setTimeout",
	"setInterval",
	"setImmediate",
	"requestAnimationFrame",
	"queueMicrotask",
	"WebAssembly",
	"BroadcastChannel",
	"MessageChannel",
	"Request",
	"Response",
	"Headers",
	"AbortController",
	"Blob",
	"File",
	"FileReader",
	"URL",
	"open",
	"close",
	"alert",
	"confirm",
	"prompt",
	"print",
	"history",
	"Image",
	"Audio",
	"Notification",
	"cookieStore",
	"MutationObserver",
	"ResizeObserver",
	"IntersectionObserver",
	"PerformanceObserver",
	"ReportingObserver",
];

/** Throws when a component's loops spin more than ~3 M times within a second (a runaway loop), never otherwise. */
function loopGuard() {
	let n = 0;
	let since = 0;
	return () => {
		if ((++n & 4095) !== 0) return;
		const now = Date.now();
		if (!since || now - since > 1000) {
			since = now;
			n = 0;
		} else if (n > 3_000_000) {
			n = 0;
			throw new Error("a loop in the component runs too long");
		}
	};
}

function requireOwnDataProp(obj: Record<string, unknown>, key: string): unknown {
	const desc = Object.getOwnPropertyDescriptor(obj, key);
	if (!desc || desc.get || desc.set) {
		throw new SandboxViolationError(`invalid element property "${key}"`);
	}
	return desc.value;
}

function validateRenderedTree(
	node: unknown,
	seen = new WeakMap<object, boolean>(),
	depth = 0,
	inChildPosition = true,
): void {
	if (depth > 128) {
		throw new SandboxViolationError("rendered tree is too deep");
	}
	if (!node || typeof node !== "object") return;
	const prev = seen.get(node);
	if (prev === true || (prev === false && !inChildPosition)) return;
	seen.set(node, inChildPosition);

	if (Array.isArray(node)) {
		for (let i = 0; i < node.length; i++) {
			const desc = Object.getOwnPropertyDescriptor(node, i);
			if (desc && (desc.get || desc.set)) {
				throw new SandboxViolationError("accessor array element is not allowed in components");
			}
			validateRenderedTree(desc ? desc.value : undefined, seen, depth + 1, inChildPosition);
		}
		if (inChildPosition) Object.freeze(node);
		return;
	}

	const rec = node as Record<string, unknown>;
	if (React.isValidElement(node) || "$$typeof" in rec) {
		requireOwnDataProp(rec, "$$typeof");
		const type = requireOwnDataProp(rec, "type");
		const propsVal = requireOwnDataProp(rec, "props");

		if (!isTrustedComponentType(type)) {
			if (typeof type === "string") {
				throw new SandboxViolationError(`element <${type}> is not allowed in components`);
			}
			throw new SandboxViolationError("element type is not allowed in components");
		}

		const refDesc = Object.getOwnPropertyDescriptor(rec, "ref");
		if (refDesc && (refDesc.get || refDesc.set || refDesc.value != null)) {
			throw new SandboxViolationError('prop "ref" is not allowed in components');
		}

		const props = propsVal as Record<string, unknown> | null | undefined;
		sanitizeElementProps(type, props, { skipSpecialKey: true, rejectAccessors: true });

		if (props && typeof props === "object") {
			for (const k of Object.getOwnPropertyNames(props)) {
				if (k === "key") continue;
				const desc = Object.getOwnPropertyDescriptor(props, k);
				if (desc && (desc.get || desc.set)) {
					throw new SandboxViolationError(`accessor prop "${k}" is not allowed in components`);
				}
				const v = desc?.value;
				if (v && typeof v === "object") {
					validateRenderedTree(v, seen, depth + 1, k === "children");
				}
			}
			Object.freeze(props);
		}
		Object.freeze(rec);
		return;
	}

	// Reject non-Array iterables (generators, Set/Map iterators) and thenables in child positions so
	// React cannot lazily pull unvalidated elements out of them during reconciliation.
	if (inChildPosition) {
		const iterDesc = Object.getOwnPropertyDescriptor(rec, Symbol.iterator);
		if (iterDesc?.get || iterDesc?.set || typeof (rec as unknown as Iterable<unknown>)[Symbol.iterator] === "function") {
			throw new SandboxViolationError("iterable children must be converted to arrays before rendering");
		}
		const thenDesc = Object.getOwnPropertyDescriptor(rec, "then");
		if (thenDesc?.get || thenDesc?.set || typeof rec.then === "function") {
			throw new SandboxViolationError("thenable children are not allowed in components");
		}
	}
}

export function loadComponent(js: string, name: string): React.FC<any> | null {
	const key = `${name}\u0000${js}`;
	if (cache.has(key)) return cache.get(key) ?? null;
	let comp: React.FC<any> | null = null;
	try {
		const forbidden = findForbiddenSandboxPattern(js, "js");
		if (forbidden) throw new Error(`"${forbidden}" is not allowed in components`);
		const guarded = guardLoops(js);
		const instrumented = instrumentComputedAccess(guarded);
		const module = { exports: {} as Record<string, unknown> };
		const require = (id: string) => {
			if (typeof id !== "string" || !Object.hasOwn(MODULES, id)) throw new Error(`module ${id} is not allowed`);
			return MODULES[id];
		};
		// The page's own objects are shadowed (undefined inside the component), computed property lookups pass
		// through an immutable `__safeKey` guard, and React host elements/props pass through `SAFE_REACT`.
		// Strict mode ensures `this` in plain functions is undefined rather than globalThis.
		// eslint-disable-next-line no-new-func
		new Function(
			"require",
			"exports",
			"module",
			"React",
			"__lg",
			"__sk",
			...SHADOWED,
			`const __loopGuard = __lg;\nconst __safeKey = __sk;\n(function () {\n"use strict";\n${instrumented}\n}).call(undefined);`,
		)(require, module.exports, module, SAFE_REACT, loopGuard(), safeKey);
		const exp = module.exports;
		const found =
			(Object.hasOwn(exp, name) ? exp[name] : undefined) ??
			(Object.hasOwn(exp, "default") ? exp.default : undefined) ??
			Object.values(exp).find(
				(v) => typeof v === "function" || (typeof v === "object" && v !== null && WRAPPED_COMPONENTS.has(v)),
			);
		if (typeof found === "function") {
			comp = wrapSandboxComponent(found, name);
		} else if (typeof found === "object" && found !== null && WRAPPED_COMPONENTS.has(found)) {
			const MemoComp = found as React.ComponentType<any>;
			comp = function SandboxedMemoRoot(props: any) {
				return React.createElement(MemoComp, props);
			};
		} else {
			console.error(`[montage-error] ${name}: the code exports no component`);
		}
	} catch (error) {
		console.error(`[montage-error] ${name} does not load: ${(error as Error)?.message ?? error}`);
	}
	cache.set(key, comp);
	return comp;
}

export class LayerBoundary extends React.Component<{ children: React.ReactNode; name?: string }, { failed: boolean }> {
	state = { failed: false };
	static getDerivedStateFromError() {
		return { failed: true };
	}
	componentDidCatch(error: unknown) {
		console.error(`[montage-error] ${this.props.name ?? "layer"} crashed while rendering: ${(error as Error)?.message ?? error}`);
	}
	render() {
		return this.state.failed ? null : this.props.children;
	}
}
