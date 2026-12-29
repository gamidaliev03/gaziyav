import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { AudioClipSource } from "@/media/audio";

beforeAll(installOpenCutWasm);

test("rejected prepared retime is contained rather than escaping playback", async () => {
 const { AudioManager } = await import("../audio-manager");
 const manager = Object.create(AudioManager.prototype) as InstanceType<typeof AudioManager>;
 const clip = { id: "fixture", startTime: 0, duration: 3, sourceKey: "fixture" } as AudioClipSource;
 let attempts = 0;
 Object.assign(manager,{
   ensureAudioContext: () => ({ currentTime: 0 }),
   getPreparedClipBuffer: async () => { attempts++; throw new Error("synthetic temporary OfflineAudioContext failure"); },
   editor: { playback: { getIsPlaying: () => true } },
   playbackSessionId: 1,
 });
 const prepared=(manager as unknown as { schedulePreparedClip(x:{clip:AudioClipSource;startTime:number;sessionId:number}):Promise<void> }).schedulePreparedClip.bind(manager);
 await expect(prepared({clip,startTime:0,sessionId:1})).resolves.toBeUndefined();
 expect(attempts).toBe(1);
});
