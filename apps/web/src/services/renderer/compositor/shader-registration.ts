import { hasEffectShader, registerEffectShader } from "opencut-wasm";
import { getShaderSource } from "@/effects/shader-sources";
import type { EffectPass } from "@/effects/types";
import { IncompleteRenderError, type RenderIssue } from "./types";

/**
 * Built-in engine shaders compiled directly into the Rust/WASM binary rather than
 * registered through `getShaderSource`.
 */
const BUILTIN_SHADERS: ReadonlySet<string> = new Set(["gaussian-blur"]);

export interface ShaderRegistrationFailure {
	shader: string;
	reason: "unknown" | "compile-failed";
	error?: string;
}

/**
 * Registers runtime WGSL shaders with the wasm engine the first time a frame
 * (or an effect thumbnail) references them.
 *
 * Failures are keyed by the FULL WGSL source string (not `source.length`), so a
 * corrected shader of equal string length compiles cleanly (FX-10).
 */
const registered = new Map<string, string>();
const failed = new Map<string, { source: string; error: string }>();

function isKnownBuiltinOrRegisteredInWasm(id: string): boolean {
	if (BUILTIN_SHADERS.has(id)) return true;
	try {
		return typeof hasEffectShader === "function" && hasEffectShader(id);
	} catch {
		return false;
	}
}

export function resetShaderRegistrationState(): void {
	registered.clear();
	failed.clear();
}

/** Clears cached registration failures for explicit bounded user retry (RF-05). */
export function clearFailedShaderRegistration(shaderIds: readonly string[]): void {
	for (const id of shaderIds) {
		failed.delete(id);
	}
}

export function getShaderRegistrationFailure(id: string): ShaderRegistrationFailure | null {
	const source = getShaderSource(id);
	if (!source) {
		return isKnownBuiltinOrRegisteredInWasm(id) ? null : { shader: id, reason: "unknown" };
	}
	const fail = failed.get(id);
	if (fail && fail.source === source) {
		return { shader: id, reason: "compile-failed", error: fail.error };
	}
	return null;
}

export function ensureShaderRegistered(id: string): boolean {
	if (BUILTIN_SHADERS.has(id)) return true;
	const source = getShaderSource(id);
	if (!source) {
		return isKnownBuiltinOrRegisteredInWasm(id);
	}
	if (registered.get(id) === source) return true;
	const prevFail = failed.get(id);
	if (prevFail && prevFail.source === source) return false;
	try {
		registerEffectShader(id, source);
		failed.delete(id);
		registered.set(id, source);
		return true;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		failed.set(id, { source, error: message });
		console.error(`Shader «${id}» failed to compile:`, error);
		return false;
	}
}

export function ensurePassShadersRegistered(
	groups: EffectPass[][],
	options: { strict?: boolean; register?: (id: string) => boolean } = {},
): ShaderRegistrationFailure[] {
	const register = options.register ?? ensureShaderRegistered;
	const failures: ShaderRegistrationFailure[] = [];
	const seen = new Set<string>();
	for (const group of groups) {
		for (const pass of group) {
			const ok = register(pass.shader);
			if (!ok && !seen.has(pass.shader)) {
				seen.add(pass.shader);
				const detail = getShaderRegistrationFailure(pass.shader) ?? {
					shader: pass.shader,
					reason: "compile-failed" as const,
				};
				failures.push(detail);
			}
		}
	}
	if (options.strict && failures.length > 0) {
		const issues: RenderIssue[] = failures.map((f) => ({
			kind: "shader-compile-failed",
			shader: f.shader,
			message: f.error
				? `Active shader «${f.shader}» failed to register: ${f.error}`
				: `Active shader «${f.shader}» is unavailable (${f.reason})`,
		}));
		throw new IncompleteRenderError(issues[0].message, issues);
	}
	return failures;
}
