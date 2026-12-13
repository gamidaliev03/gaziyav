// The editor honours these ceilings while the touch layout is mounted. Limits are
// per cache. Background and pressure signals may shrink them further.
import type { CacheName } from "@/platform/memory-budget";

const MB = 1 << 20;
const PHONE_COLUMN: Record<CacheName, number> = {
	"video.decoders": 2,
	"video.back": 0,
	thumbnails: 16 * MB,
	waveforms: 8 * MB,
	"audio.decoded": 64 * MB,
	"audio.prepared": 32 * MB,
};

export function phoneBudget(): Record<CacheName, number> {
	return { ...PHONE_COLUMN };
}
