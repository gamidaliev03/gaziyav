// The kernel on the page: the same function the strip worklet runs (dsp/chain.ts), made once. The player asks it for
// a chain's latency (delay compensation); the panels for the curves they draw (response, curve), so what is drawn is
// what is heard.
import { type ChainCore, type ChainSpec, chainCore } from "../dsp/chain";
import { core } from "../dsp/offline";

let made: ChainCore | null = null;

export function pageKernel(): ChainCore {
	made ??= chainCore(core);
	return made;
}

/** A chain's latency at a rate, samples (0 when the kernel cannot say). */
export function chainLatency(spec: ChainSpec, rate: number): number {
	if (spec.inserts.length === 0) return 0;
	try {
		const n = pageKernel().latency(spec, rate);
		return Number.isFinite(n) && n > 0 ? n : 0;
	} catch {
		return 0;
	}
}
