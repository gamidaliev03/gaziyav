// The one engine the window talks to: the page's real engine (../run: the runner table bound to the store, the spend
// rule of the panels). Importing ../run also puts window.__gzNodes on the page for the harness.
import { nodeEngine as pageEngine, nodeHooks } from "../run";
import type { EngineHooks, NodeEngine } from "../types";

export const engineHooks: EngineHooks = nodeHooks;

let engine: NodeEngine | null = null;

export function nodeEngine(): NodeEngine {
	return engine ?? pageEngine;
}

/** Tests: put another engine in (null = the page's engine again). */
export function setNodeEngine(next: NodeEngine | null): void {
	engine = next;
}
