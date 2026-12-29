import { beforeAll, expect, test } from "bun:test";
import { Input } from "mediabunny";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { AudioClipSource } from "@/media/audio";

beforeAll(installOpenCutWasm);

function wave(): File {
 const samples = 4800;
 const bytes = new Uint8Array(44 + samples * 2);
 const view = new DataView(bytes.buffer);
 const label = (offset: number, text: string) => bytes.set(new TextEncoder().encode(text), offset);
 label(0, "RIFF"); view.setUint32(4, bytes.length - 8, true);
 label(8, "WAVE"); label(12, "fmt "); view.setUint32(16, 16, true);
 view.setUint16(20, 1, true); view.setUint16(22, 1, true);
 view.setUint32(24, 48000, true); view.setUint32(28, 96000, true);
 view.setUint16(32, 2, true); view.setUint16(34, 16, true);
 label(36, "data"); view.setUint32(40, samples * 2, true);
 return new File([bytes], "synthetic-silence.wav", { type: "audio/wav" });
}

test("failed opening of a shared audio sink releases the input and can retry", async () => {
 const { AudioManager } = await import("../audio-manager");
 const manager = Object.create(AudioManager.prototype) as InstanceType<typeof AudioManager>;
 const inputs = new Map(), sinks = new Map(), pendingSinks = new Map();
 Object.assign(manager, { inputs, sinks, pendingSinks, sinkGeneration: 0 });
 const clip = { file: wave(), sourceKey: "synthetic" } as AudioClipSource;
 const open = (manager as unknown as { getAudioSink(args: { clip: AudioClipSource }): Promise<unknown> }).getAudioSink.bind(manager);
 const originalGet = Input.prototype.getPrimaryAudioTrack;
 const originalDispose = Input.prototype.dispose;
 let attempts = 0;
 const disposed = new Set<Input>();
 Input.prototype.getPrimaryAudioTrack = async function () {
   if (++attempts === 1) throw new Error("synthetic temporary read failure");
   return originalGet.call(this);
 };
 Input.prototype.dispose = function () { disposed.add(this); return originalDispose.call(this); };
 try {
   expect(await Promise.all([open({ clip }), open({ clip })])).toEqual([null, null]);
   expect(attempts).toBe(1);
   expect(inputs.size).toBe(0); expect(sinks.size).toBe(0); expect(pendingSinks.size).toBe(0);
   expect(disposed.size).toBe(1);
   const retried = await open({ clip });
   expect(retried).not.toBeNull(); expect(attempts).toBe(2);
   expect(await open({ clip })).toBe(retried);
   expect(attempts).toBe(2); expect(inputs.size).toBe(1);
 } finally {
   for (const input of inputs.values()) input.dispose();
   Input.prototype.getPrimaryAudioTrack = originalGet;
   Input.prototype.dispose = originalDispose;
 }
});

test("obsolete and no-track opens dispose their inputs exactly once", async () => {
 const { AudioManager } = await import("../audio-manager");
 const manager = Object.create(AudioManager.prototype) as InstanceType<typeof AudioManager>;
 const inputs = new Map(), sinks = new Map(), pendingSinks = new Map();
 Object.assign(manager, { inputs, sinks, pendingSinks, sinkGeneration: 0 });
 const clip = { file: wave(), sourceKey: "synthetic" } as AudioClipSource;
 const open = (manager as unknown as { getAudioSink(args: { clip: AudioClipSource }): Promise<unknown> }).getAudioSink.bind(manager);
 const originalGet = Input.prototype.getPrimaryAudioTrack;
 const originalDispose = Input.prototype.dispose;
 const disposed: Input[] = [];
 let ready!: () => void;
 let release!: () => void;
 const entered = new Promise<void>(resolve => ready = resolve);
 const gate = new Promise<void>(resolve => release = resolve);
 Input.prototype.getPrimaryAudioTrack = async function () { ready(); await gate; return originalGet.call(this); };
 Input.prototype.dispose = function () { disposed.push(this); return originalDispose.call(this); };
 try {
   const stale = open({ clip });
   await entered;
   Object.assign(manager, { sinkGeneration: 1 });
   pendingSinks.clear();
   release();
   expect(await stale).toBeNull();
   expect(disposed).toHaveLength(1); expect(inputs.size).toBe(0); expect(sinks.size).toBe(0);
   Input.prototype.getPrimaryAudioTrack = async () => null;
   expect(await open({ clip })).toBeNull();
   expect(disposed).toHaveLength(2); expect(new Set(disposed).size).toBe(2);
   expect(pendingSinks.size).toBe(0);
 } finally {
   Input.prototype.getPrimaryAudioTrack = originalGet;
   Input.prototype.dispose = originalDispose;
 }
});
