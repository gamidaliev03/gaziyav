// Native macOS acceptance: STUDIO_APP_BUNDLE=/path/Gaziyav.app node test/motion-proxy-color.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

assert.equal(process.platform, "darwin");
assert.ok(!process.env.STUDIO_REAL_USERDATA, "Use an isolated test profile.");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-motion-color-"));
process.env.STUDIO_TEST_DIR ||= path.join(scratch, "profile");
process.env.STUDIO_TEST_OUT ||= path.join(scratch, "proof");
const { APP, launch, sleep } = await import("./cdp.mjs");
const out = process.env.STUDIO_TEST_OUT;
fs.mkdirSync(out, { recursive: true });
const ffmpeg = path.join(path.dirname(path.dirname(APP)), "Resources", "bin", "ffmpeg");

const swift = path.join(out, "read-alpha.swift");
fs.writeFileSync(swift, `
import AppKit
import AVFoundation
let args = CommandLine.arguments
let generator = AVAssetImageGenerator(asset: AVURLAsset(url: URL(fileURLWithPath: args[1])))
generator.requestedTimeToleranceBefore = .zero
generator.requestedTimeToleranceAfter = .zero
var time = CMTime.zero
let expected = CMTime(value: 18, timescale: 30)
let frame = try generator.copyCGImage(at: expected, actualTime: &time)
precondition(CMTimeCompare(time, expected) == 0)
let png = NSBitmapImageRep(cgImage: frame).representation(using: .png, properties: [:])!
try png.write(to: URL(fileURLWithPath: args[2]))
`);
const readPixels = file => execFileSync(ffmpeg, [
  "-v", "error", "-i", file, "-frames:v", "1", "-pix_fmt", "rgba", "-f", "rawvideo", "-",
], { maxBuffer: 8 << 20 });
const pixel = (frame, width, x, y) => {
  const offset = 4 * (Math.round(y * width / 1280) * width + Math.round(x * width / 1280));
  return [...frame.subarray(offset, offset + 4)];
};
const difference = (actual, expected) => Math.max(...actual.map((channel, i) => Math.abs(channel - expected[i])));
const p = await launch();
try {
  const origin = new URL(await p.eval("location.href")).origin;
  const api = (route, body) => fetch(origin + route, {
    headers: { "X-Studio": "1", "Content-Type": "application/json", Connection: "close" },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(60000),
  });
  const measurements = [];
  for (const [width, height] of [[1280, 720], [640, 360]]) {
    for (const accent of ["#E11D2E", "#1DDBE1"]) {
      const id = `${height}-${accent.slice(1)}`;
      const input = {
        items: [{ id, kind: "MgBreaking", from: 0, dur: 1.2, skip: 0, len: 1.2, props: {
          label: "BREAKING NEWS", headline: "Big story developing right now", text: "Updates every hour", font: "Montserrat", accent,
        } }],
        width, height, fps: 30, durationInFrames: 36, words: [], origin,
      };
      const still = await api("/api/montage/layer-still", { input, frame: 18 });
      assert.equal(still.status, 200, "direct RGBA raster");
      const directPng = path.join(out, id + "-direct.png");
      fs.writeFileSync(directPng, Buffer.from(await still.arrayBuffer()));

      const started = await api("/api/montage/layer-proxy", { input });
      assert.equal(started.status, 200, "transparent export proxy");
      let job = await started.json();
      const until = Date.now() + 90000;
      while (job.status === "running" && Date.now() < until) {
        await sleep(250);
        job = await (await api("/api/montage/jobs/" + job.id)).json();
      }
      assert.equal(job.status, "done", JSON.stringify(job));
      assert.equal(job.result.offset, 0);
      const file = await api("/api/studio/file/" + job.result.fileId);
      assert.equal(file.status, 200);
      const proxyMov = path.join(out, id + ".mov");
      const proxyPng = path.join(out, id + "-proxy.png");
      fs.writeFileSync(proxyMov, Buffer.from(await file.arrayBuffer()));
      execFileSync("/usr/bin/swift", ["-module-cache-path", path.join(out, "swift-cache"), swift, proxyMov, proxyPng], { stdio: "pipe" });

      const direct = readPixels(directPng);
      const proxy = readPixels(proxyPng);
      assert.equal(direct.length, 4 * width * height);
      assert.equal(proxy.length, direct.length);
      let alphaMax = 0;
      for (let i = 3; i < direct.length; i += 4) alphaMax = Math.max(alphaMax, Math.abs(direct[i] - proxy[i]));
      const wanted = pixel(direct, width, 130, 490);
      const actual = pixel(proxy, width, 130, 490);
      const neutral = pixel(proxy, width, 500, 480);
      assert.deepEqual(pixel(proxy, width, 20, 20), [0, 0, 0, 0]);
      assert.ok(difference(neutral, pixel(direct, width, 500, 480)) <= 3, "neutral field changes color");
      assert.ok(alphaMax <= 2, "transparent proxy loses alpha precision");
      const entry = { id, wanted, actual, neutral, alphaMax, maxColorError: difference(actual, wanted) };
      console.log("MEASURE", JSON.stringify(entry));
      measurements.push(entry);
      fs.writeFileSync(path.join(out, "motion-proxy-color.json"), JSON.stringify(measurements, null, 2) + "\n");
    }
  }
  assert.ok(measurements.every(row => row.maxColorError <= 3), "the SDR motion proxy shifts the label color");
  console.log("PASS 720p and 360p Remotion colors, gray control and transparent edges");
} finally {
  console.log("Proof:", out);
  await p.close();
}
