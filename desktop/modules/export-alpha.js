"use strict";
const { spawn } = require("node:child_process");

function alphaArguments(options, output, audio) {
	const { codec, width, height, rate, frames, hardware } = options ?? {};
	const positive = (n) => Number.isSafeInteger(n) && n > 0;
	if (!["prores_4444", "prores_4444xq", "rle"].includes(codec) || !positive(width) || !positive(height) ||
		width > 16384 || height > 16384 || !positive(rate?.numerator) || !positive(rate?.denominator) ||
		rate.numerator > 2147483647 || rate.denominator > 2147483647 || !positive(frames) || typeof hardware !== "boolean") {
		throw new Error("Invalid alpha export settings.");
	}
	const args = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-f", "rawvideo", "-pixel_format", "rgba",
		"-video_size", `${width}x${height}`, "-framerate", `${rate.numerator}/${rate.denominator}`, "-i", "pipe:0"];
	if (audio) args.push("-f", "wav", "-i", audio);
	args.push("-map", "0:v:0");
	if (audio) args.push("-map", "1:a:0", "-c:a", "copy");
	const rec709 = "color_primaries=bt709:color_trc=bt709";
	if (codec === "rle") {
		args.push("-vf", `setparams=range=pc:${rec709}:colorspace=gbr`, "-c:v", "qtrle", "-pix_fmt", "argb");
	} else {
		// Convert to Rec. 709 YUV explicitly. VideoToolbox's implicit BGRA conversion varied with the frame size.
		args.push("-vf", `scale=out_color_matrix=bt709:out_range=tv,setparams=range=tv:${rec709}:colorspace=bt709`);
		if (hardware && process.platform === "darwin") {
			args.push("-c:v", "prores_videotoolbox", "-allow_sw", "1", "-profile:v", codec === "prores_4444" ? "4444" : "xq", "-pix_fmt", "ayuv64le");
		} else {
			args.push("-c:v", "prores_ks", "-profile:v", codec === "prores_4444" ? "4" : "5", "-pix_fmt", "yuva444p10le", "-alpha_bits", "16");
		}
	}
	return [...args, "-movflags", "+write_colr", "-f", "mov", output];
}

/** A frame write completes only after the encoder pipe has accepted all its bytes. */
function startAlphaEncoder(binary, output, options, audio) {
	const child = spawn(binary, alphaArguments(options, output, audio), { stdio: ["pipe", "ignore", "pipe"] });
	let detail = "";
	let inputError;
	let writing = false;
	let ended = false;
	let count = 0;
	child.stderr.on("data", (bytes) => { detail = (detail + bytes).slice(-2048); });
	child.stdin.on("error", (error) => { inputError = error; });
	const done = new Promise((resolve, reject) => {
		child.once("error", reject);
		child.once("close", (code) => {
			ended = true;
			if (code === 0) resolve();
			else reject(new Error(detail.trim() || inputError?.message || "Alpha encoder stopped."));
		});
	});
	// A codec may fail before the renderer has submitted its first frame.
	done.catch(() => {});
	return {
		async write(frame) {
			if (ended) {
				await done;
				throw new Error("The alpha encoder is already closed.");
			}
			if (writing || count >= options.frames || !(frame instanceof Uint8Array) || frame.byteLength !== options.width * options.height * 4) {
				throw new Error("Unexpected alpha export frame.");
			}
			writing = true;
			try {
				await new Promise((resolve, reject) => child.stdin.write(frame, (error) => error ? reject(error) : resolve()));
				count++;
			} catch (error) {
				if (error?.code === "EPIPE") await done;
				throw error;
			} finally { writing = false; }
		},
		async finish() {
			if (writing || count !== options.frames) throw new Error("Alpha export is missing frames.");
			ended = true;
			child.stdin.end();
			await done;
		},
		cancel() {
			ended = true;
			child.kill("SIGKILL");
			return done.catch(() => {});
		},
	};
}
module.exports = { startAlphaEncoder };
