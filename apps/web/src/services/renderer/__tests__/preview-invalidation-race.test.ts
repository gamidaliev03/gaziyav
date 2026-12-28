import { expect, test } from "bun:test";
import { PreviewFrameScheduler, type PreviewRendererLike, type PreviewSnapshot } from "../preview-scheduler";

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
function harness() {
 let draws = 0;
 let resolveFirst!: (result: boolean) => void;
 const first = new Promise<boolean>(resolve => { resolveFirst = resolve; });
 const scene = {} as PreviewSnapshot["scene"];
 const renderer: PreviewRendererLike = {
  fps: { numerator: 30, denominator: 1 }, lastFrameLate: null,
  showsOwnFrame: () => true, isCompositorBlocked: () => false,
  render: () => (++draws === 1 ? first : Promise.resolve(true)),
 };
 const frames: Array<() => void> = [];
 const scheduler = new PreviewFrameScheduler({
  getRenderer: () => renderer, getSnapshot: () => ({ scene, time: 0, frame: 0, playing: false, scrubbing: false }),
  onCompositorAvailable: () => () => {}, requestFrame: cb => (frames.push(cb), frames.length), cancelFrame: () => {},
 });
 return { scheduler, frames, resolveFirst, draws: () => draws };
}

test("font/GPU invalidation during a pending same-frame render redraws after the old result", async () => {
 const h = harness();
 h.scheduler.tickNow();
 expect(h.draws()).toBe(1);
 h.scheduler.invalidatePresented();
 h.scheduler.schedule();
 h.resolveFirst(true);
 await settle();
 h.frames.shift()?.();
 await settle();
 expect(h.draws()).toBe(2);
 expect(h.scheduler.getPresentedKey()?.frame).toBe(0);
 h.scheduler.dispose();
});

test("clean same-frame result is deduplicated", async () => {
 const h = harness();
 h.scheduler.tickNow(); h.resolveFirst(true); await settle();
 h.scheduler.tickNow(); await settle();
 expect(h.draws()).toBe(1);
 h.scheduler.dispose();
});

test("a synchronous preroll failure clears the in-flight flag and a following frame can render", async () => {
 let calls = 0, draws = 0;
 const renderer: PreviewRendererLike = {
  fps: { numerator: 30, denominator: 1 }, lastFrameLate: null,
  showsOwnFrame: () => true, isCompositorBlocked: () => false,
  render: async () => { draws++; return true; },
 };
 const scene = {} as PreviewSnapshot["scene"];
 const scheduler = new PreviewFrameScheduler({
  getRenderer: () => renderer, getSnapshot: () => ({scene,time:0,frame:0,playing:false,scrubbing:false}),
  onCompositorAvailable: () => () => {}, onBeforeRender: () => {if (++calls === 1) throw Error('synthetic preroll failure');},
  requestFrame: () => 1, cancelFrame: () => {}, retryDelayMs: 2000,
 });
 try {
  expect(() => scheduler.tickNow()).not.toThrow();
  await settle();
  expect(scheduler.getMetrics().failedAttempts).toBe(1);
  scheduler.tickNow(); await settle();
  expect(draws).toBe(1);
  expect(scheduler.getPresentedKey()?.frame).toBe(0);
 } finally {scheduler.dispose();}
});
