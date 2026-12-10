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
	safeKey,
	SandboxViolationError,
	sanitizeElementProps,
} from "./sandbox";

function safeCreateElement(type: any, props: any, ...children: any[]) {
	const cleanProps = sanitizeElementProps(type, props);
	return React.createElement(type, cleanProps, ...children);
}

function safeCloneElement(element: any, props?: any, ...children: any[]) {
	const cleanProps = sanitizeElementProps(element?.type, props);
	return React.cloneElement(element, cleanProps ?? undefined, ...children);
}

function safeJsx(type: any, props: any, key?: React.Key) {
	const cleanProps = sanitizeElementProps(type, props);
	if (key !== undefined && cleanProps) {
		return React.createElement(type, { ...cleanProps, key });
	}
	return React.createElement(type, cleanProps);
}

/** Hardened React facade: enforces strict host tag allowlist & strips/rejects dangerous props and URLs. */
const SAFE_REACT = Object.freeze({
	...React,
	createElement: safeCreateElement,
	cloneElement: safeCloneElement,
});

const SAFE_JSX_RUNTIME = Object.freeze({
	Fragment: React.Fragment,
	jsx: safeJsx,
	jsxs: safeJsx,
	jsxDEV: safeJsx,
});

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

const KIT = Object.freeze({ E, env, mix, prog, font, emojiFont, Lottie, Picture, useFont });
const MODULES: Record<string, unknown> = Object.freeze(
	Object.assign(Object.create(null), {
		react: SAFE_REACT,
		"react/jsx-runtime": SAFE_JSX_RUNTIME,
		remotion: SAFE_REMOTION,
		"@remotion/noise": Noise,
		"@remotion/paths": Paths,
		"@remotion/shapes": Shapes,
		"./kit": KIT,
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

function validateRenderedTree(node: unknown, seen = new WeakSet<object>(), depth = 0): void {
	if (!node || typeof node !== "object" || depth > 64) return;
	if (seen.has(node)) return;
	seen.add(node);
	if (Array.isArray(node)) {
		for (let i = 0; i < node.length; i++) validateRenderedTree(node[i], seen, depth + 1);
		return;
	}
	const rec = node as Record<string, unknown>;
	if (React.isValidElement(node) || "$$typeof" in rec) {
		const refDesc = Object.getOwnPropertyDescriptor(rec, "ref");
		if (refDesc && !refDesc.get && refDesc.value != null) {
			throw new SandboxViolationError('prop "ref" is not allowed in components');
		}
		sanitizeElementProps(rec.type, rec.props as Record<string, unknown> | null | undefined, { skipSpecialKey: true });
		const props = rec.props as Record<string, unknown> | null | undefined;
		if (props && typeof props === "object") {
			for (const k of Object.getOwnPropertyNames(props)) {
				if (k === "key") continue;
				const v = props[k];
				if (v && typeof v === "object") validateRenderedTree(v, seen, depth + 1);
			}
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
			Object.values(exp).find((v) => typeof v === "function");
		if (typeof found === "function") {
			const rawComp = found as React.FC<any>;
			comp = function SandboxedComponent(props: any) {
				try {
					const out = rawComp(props);
					validateRenderedTree(out);
					return out;
				} catch (error) {
					if (error instanceof SandboxViolationError) {
						console.error(`[montage-error] ${name} blocked: ${error.message}`);
						return null;
					}
					throw error;
				}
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
