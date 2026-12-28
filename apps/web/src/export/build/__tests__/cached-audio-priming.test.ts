import { expect, test } from "bun:test";
import { BuildExporter } from "../exporter";
import type { BuildCache } from "../cache-client";
import type { EntryHead } from "../entry";
import { KEY_VERSION } from "../key";

const cached = (overrides: Partial<EntryHead> = {}) => ({
  key: "mix",
  head: { v: KEY_VERSION, kind: "audio", key: "mix", codec: "mp4a.40.2",
    description: "", sampleRate: 48_000, channels: 2, primingSamples: 2112,
    samples: 192_000, made: 1, ...overrides } as EntryHead,
  packets: [],
});

function exporter(master = false) {
  return new BuildExporter({
    width: 16, height: 16, fps: { numerator: 30, denominator: 1 },
    format: "mp4", quality: "high", audio: null, segments: [],
    cache: {} as BuildCache, kept: new Map(), master,
  });
}

test("reused AAC preserves the exact mix length, including cover lead", async () => {
  expect((await exporter()["prepareSound"](cached(), 0)).priming).toEqual({
    primingSamples: 2112, sampleRate: 48_000, samples: 192_000,
  });
  expect((await exporter()["prepareSound"](cached(), 0.5)).priming).toEqual({
    primingSamples: 2112, sampleRate: 48_000, samples: 216_000,
  });
});

test("server master retains all AAC packets, as on a fresh encode", async () => {
  expect((await exporter(true)["prepareSound"](cached(), 0.5)).priming).toEqual({
    primingSamples: 2112, sampleRate: 48_000,
  });
});

test("missing or invalid length on a reused AAC mix fails closed", async () => {
  for (const samples of [undefined, 0, -1, 3.5, Infinity]) {
    await expect(exporter()["prepareSound"](cached({ samples }), 0)).rejects.toThrow();
  }
});
