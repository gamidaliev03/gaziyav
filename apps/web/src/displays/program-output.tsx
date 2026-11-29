"use client";

// The program's picture on a second display («Монитор», «Цвет»): the compositor's frame, right after it is drawn
// (services/renderer/canvas-renderer.ts onCompositorFrame — the same tap the scopes and the workspace viewers use),
// copied once into a float texture and drawn through the display's viewing standard (./colour.ts, ./wgsl.ts) into a
// WebGPU canvas configured for that display: rgba16float, srgb or display-p3, extended range (EDR) for HDR. Nothing
// is rendered a second time and the export never passes here. Black around the picture; the picture fits the screen at
// the project's aspect (a vertical video fills a screen turned upright; a wide one on it fits by width).
// Over it, quiet and off by default: the safe-area guides, the timecode.
import type { FrameRate } from "opencut-wasm";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { drawingAside, fitBox, usePlayheadTime } from "@/components/ui/workspace-viewer";
import { useEditor } from "@/editor/use-editor";
import { formatFrameTimecode } from "@/fps/timecode";
import { useT } from "@/i18n";
import { VERTICAL_UNION } from "@/preview/components/markup-geometry";
import { onCompositorFrame, requestCompositorRedraw } from "@/services/renderer/canvas-renderer";
import { type OutputPlan, outputPlan, type ProgramEncoding, projectEncoding, resolveStandard, shade } from "./colour";
import { lutTexels, parseCube, type Lut3d } from "./lut";
import { shellBridge } from "./store";
import type { DisplayFact, DisplaySettings, Placement } from "./types";
import { OUTPUT_WGSL, uniformData, UNIFORM_BYTES } from "./wgsl";

const GPU_USAGE = { COPY_SRC: 0x1, COPY_DST: 0x2, TEXTURE_BINDING: 0x4, RENDER_ATTACHMENT: 0x10 } as const;
const BUF = { MAP_READ: 0x1, COPY_DST: 0x8, UNIFORM: 0x40 } as const;


// biome-ignore lint/suspicious/noExplicitAny: WebGPU types are not in this tree's lib
type Gpu = any;

interface Engine {
	device: Gpu;
	ctx: Gpu;
	pipeline: Gpu;
	sampler: Gpu;
	uniforms: Gpu;
	src: Gpu | null;
	srcSize: [number, number];
	lut: Gpu;
	lutSize: number;
	lutMin: number[];
	lutMax: number[];
	bind: Gpu | null;
	configured: string;
	frames: number;
}

/** A device of its own per output (an adapter gives one device only: a second requestDevice on it is refused). */
async function device(): Promise<Gpu> {
	const gpu = (navigator as unknown as { gpu?: Gpu }).gpu;
	if (!gpu) throw new Error("no WebGPU");
	const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
	if (!adapter) throw new Error("no GPU adapter");
	const dev = await adapter.requestDevice();
	if (!dev) throw new Error("no GPU device");
	return dev;
}

function dummyLut(dev: Gpu): Gpu {
	const tex = dev.createTexture({ size: [2, 2, 2], dimension: "3d", format: "rgba16float", usage: GPU_USAGE.TEXTURE_BINDING | GPU_USAGE.COPY_DST });
	return tex;
}

function lutTexture(dev: Gpu, lut: Lut3d): Gpu {
	const n = lut.size;
	const tex = dev.createTexture({ size: [n, n, n], dimension: "3d", format: "rgba16float", usage: GPU_USAGE.TEXTURE_BINDING | GPU_USAGE.COPY_DST });
	dev.queue.writeTexture({ texture: tex }, lutTexels(lut), { bytesPerRow: n * 8, rowsPerImage: n }, [n, n, n]);
	return tex;
}

export interface OutputReport {
	standard: string;
	auto: boolean;
	canvas: { format: string; colorSpace: string; toneMapping: string } | null;
	lut: string | null;
	overlays: string[];
	frames: number;
	size: [number, number];
	picture: { width: number; height: number; fit: "height" | "width" };
	error?: string;
}

export function ProgramOutput({ placement, display, settings, onReport }: { placement: Placement; display: DisplayFact | null; settings: DisplaySettings; onReport?: (r: OutputReport) => void }) {
	const t = useT();
	const wrap = useRef<HTMLDivElement>(null);
	const canvas = useRef<HTMLCanvasElement>(null);
	const engine = useRef<Engine | null>(null);
	const [size, setSize] = useState({ w: 0, h: 0, dpr: 1 });
	const [error, setError] = useState<string | null>(null);
	const [frames, setFrames] = useState(0);
	const [ready, setReady] = useState(0);
	const canvasSize = useEditor((e) => e.project.getActiveOrNull()?.settings.canvasSize ?? null, ["project"]);
	const fps = useEditor((e) => e.project.getActiveOrNull()?.settings.fps ?? null, ["project"]);
	const encoding = useEditor((e) => projectEncoding(e.project.getActiveOrNull()?.settings ?? null), ["project"]);
	const [lut, setLut] = useState<Lut3d | null>(null);
	const pw = canvasSize?.width ?? 1920;
	const ph = canvasSize?.height ?? 1080;
	const standard = resolveStandard(settings.standard, display, { hdr: encoding }, placement.autoStandard);
	const plan: OutputPlan = outputPlan(standard, display, encoding ?? "sdr");
	const planRef = useRef(plan);
	planRef.current = plan;
	const settingsRef = useRef(settings);
	settingsRef.current = settings;

	// the element's size in the display's own pixels
	useLayoutEffect(() => {
		const el = wrap.current;
		if (!el) return;
		const view = el.ownerDocument.defaultView ?? window;
		const read = () => setSize((o) => {
			const next = { w: el.clientWidth, h: el.clientHeight, dpr: view.devicePixelRatio || 1 };
			return o.w === next.w && o.h === next.h && o.dpr === next.dpr ? o : next;
		});
		read();
		const ro = new (view as Window & typeof globalThis).ResizeObserver(read);
		ro.observe(el);
		view.addEventListener("resize", read);
		return () => {
			ro.disconnect();
			view.removeEventListener("resize", read);
		};
	}, []);
	const devW = Math.max(1, Math.round(size.w * size.dpr));
	const devH = Math.max(1, Math.round(size.h * size.dpr));
	const box = fitBox(devW, devH, pw / ph);

	// the calibration LUT of this display
	useEffect(() => {
		let gone = false;
		if (!settings.lut) {
			setLut(null);
			return;
		}
		void (shellBridge()?.invoke("gz:displays-lut", { key: placement.key, op: "read" }) as Promise<{ text: string } | null> | undefined)?.then((r) => {
			if (!gone) setLut(r?.text ? parseCube(r.text) : null);
		});
		return () => {
			gone = true;
		};
	}, [placement.key, settings.lut]);

	// the GPU: once per canvas
	useEffect(() => {
		let gone = false;
		const el = canvas.current;
		if (!el) return;
		void (async () => {
			try {
				const dev = await device();
				if (gone) return;
				const ctx = (el as unknown as { getContext(kind: string): Gpu }).getContext("webgpu");
				const module = dev.createShaderModule({ code: OUTPUT_WGSL });
				// a shader that does not compile draws nothing at all: said, never a silent black screen
				const info = await module.getCompilationInfo?.();
				const bad = (info?.messages ?? []).filter((m: { type: string }) => m.type === "error");
				if (bad.length) throw new Error(`the output shader: ${bad[0].message}`);
				const pipeline = dev.createRenderPipeline({ layout: "auto", vertex: { module, entryPoint: "vs" }, fragment: { module, entryPoint: "fs", targets: [{ format: "rgba16float" }] }, primitive: { topology: "triangle-list" } });
				engine.current = {
					device: dev,
					ctx,
					pipeline,
					sampler: dev.createSampler({ magFilter: "linear", minFilter: "linear" }),
					uniforms: dev.createBuffer({ size: UNIFORM_BYTES, usage: BUF.UNIFORM | BUF.COPY_DST }),
					src: null,
					srcSize: [0, 0],
					lut: dummyLut(dev),
					lutSize: 2,
					lutMin: [0, 0, 0],
					lutMax: [1, 1, 1],
					bind: null,
					configured: "",
					frames: 0,
				};
				setError(null);
				setReady((n) => n + 1);
				requestCompositorRedraw();
			} catch (e) {
				setError(String((e as Error)?.message ?? e));
			}
		})();
		return () => {
			gone = true;
			engine.current?.device.destroy?.();
			engine.current = null;
		};
	}, []);

	// the LUT on the GPU
	useEffect(() => {
		const e = engine.current;
		if (!e) return;
		e.lut.destroy?.();
		if (lut) {
			e.lut = lutTexture(e.device, lut);
			e.lutSize = lut.size;
			e.lutMin = lut.domainMin;
			e.lutMax = lut.domainMax;
		} else {
			e.lut = dummyLut(e.device);
			e.lutSize = 2;
		}
		e.bind = null;
		requestCompositorRedraw();
	}, [lut]);

	const lutRef = useRef(lut);
	lutRef.current = lut;
	const boxRef = useRef(box);
	boxRef.current = box;

	/** Configures the canvas for the plan (when it changed) and draws the source texture through it. */
	const draw = (e: Engine) => {
		const p = planRef.current;
		const conf = `${p.canvas.colorSpace}:${p.canvas.toneMapping}:${devW}x${devH}`;
		const el = canvas.current;
		if (!el || !e.src) return;
		if (e.configured !== conf) {
			el.width = devW;
			el.height = devH;
			e.ctx.configure({ device: e.device, format: "rgba16float", colorSpace: p.canvas.colorSpace, toneMapping: { mode: p.canvas.toneMapping }, alphaMode: "opaque", usage: GPU_USAGE.RENDER_ATTACHMENT | GPU_USAGE.COPY_SRC });
			e.configured = conf;
		}
		const s = settingsRef.current;
		e.device.queue.writeBuffer(e.uniforms, 0, uniformData(p, { lutOn: !!lutRef.current, lutSize: e.lutSize, lutMin: e.lutMin, lutMax: e.lutMax, falseColor: s.falseColor, zebra: s.zebra }));
		e.bind ??= e.device.createBindGroup({
			layout: e.pipeline.getBindGroupLayout(0),
			entries: [
				{ binding: 0, resource: { buffer: e.uniforms } },
				{ binding: 1, resource: e.src.createView() },
				{ binding: 2, resource: e.sampler },
				{ binding: 3, resource: e.lut.createView({ dimension: "3d" }) },
				{ binding: 4, resource: e.sampler },
			],
		});
		const enc = e.device.createCommandEncoder();
		const pass = enc.beginRenderPass({ colorAttachments: [{ view: e.ctx.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } }] });
		const b = boxRef.current;
		if (b.width > 0 && b.height > 0) {
			pass.setViewport(b.left, b.top, b.width, b.height, 0, 1);
			pass.setPipeline(e.pipeline);
			pass.setBindGroup(0, e.bind);
			pass.draw(3);
		}
		pass.end();
		e.device.queue.submit([enc.finish()]);
		e.frames++;
	};
	const drawRef = useRef(draw);
	drawRef.current = draw;

	// every frame of the player: copied into the source texture and drawn (in the same task: a WebGPU canvas can be
	// read only until the browser presents it)
	useEffect(() => {
		const untap = onCompositorFrame((frame) => {
			const e = engine.current;
			if (!e || frame.exporting || drawingAside()) return;
			const w = frame.canvas.width;
			const h = frame.canvas.height;
			if (!w || !h) return;
			if (!e.src || e.srcSize[0] !== w || e.srcSize[1] !== h) {
				e.src?.destroy?.();
				e.src = e.device.createTexture({ size: [w, h], format: "rgba16float", usage: GPU_USAGE.TEXTURE_BINDING | GPU_USAGE.COPY_DST | GPU_USAGE.RENDER_ATTACHMENT });
				e.srcSize = [w, h];
				e.bind = null;
			}
			e.device.queue.copyExternalImageToTexture({ source: frame.canvas }, { texture: e.src }, [w, h]);
			drawRef.current(e);
		});
		const timer = setInterval(() => setFrames(engine.current?.frames ?? 0), 250);
		requestCompositorRedraw();
		return () => {
			untap();
			clearInterval(timer);
		};
	}, []);
	// a new size, standard or overlay: draw the last frame again
	// biome-ignore lint/correctness/useExhaustiveDependencies: these are what change the picture
	useEffect(() => {
		if (engine.current) engine.current.bind = null;
		requestCompositorRedraw();
	}, [devW, devH, plan.standard, plan.canvas.colorSpace, plan.canvas.toneMapping, settings.falseColor, settings.zebra]);

	// the test hook: a ramp of known light through this very pipeline, read back from the canvas (test/displays.mjs)
	useEffect(() => {
		const w = window as unknown as { __gzDisplayProbe?: Record<string, (a: { nits: number[]; source?: ProgramEncoding; standard?: string }) => Promise<unknown>> };
		w.__gzDisplayProbe ??= {};
		w.__gzDisplayProbe[placement.key] = (a) => probe(a);
		return () => {
			if (w.__gzDisplayProbe) delete w.__gzDisplayProbe[placement.key];
		};
	});
	const probe = async ({ nits, source = "pq", standard: forced, sample }: { nits: number[]; source?: ProgramEncoding; standard?: string; sample?: boolean }) => {
		const e = engine.current;
		const el = canvas.current;
		if (!e || !el) return { error: "no engine" };
		if (sample) {
			// the program's last frame drawn again as it is shown, and the middle of the picture read back
			if (!e.src) return { error: "no frame yet" };
			drawRef.current(e);
			const b = boxRef.current;
			const at = [Math.floor(b.left + b.width / 2), Math.floor(b.top + b.height / 2)];
			const out = e.device.createBuffer({ size: 256, usage: BUF.COPY_DST | BUF.MAP_READ });
			const enc = e.device.createCommandEncoder();
			enc.copyTextureToBuffer({ texture: e.ctx.getCurrentTexture(), origin: [at[0], at[1], 0] }, { buffer: out, bytesPerRow: 256 }, [1, 1, 1]);
			e.device.queue.submit([enc.finish()]);
			await out.mapAsync(1);
			const px = new Uint16Array(out.getMappedRange().slice(0, 8));
			out.unmap();
			const h = (x: number) => {
				const sg = x >> 15 ? -1 : 1;
				const ex = (x >> 10) & 31;
				const m = x & 1023;
				return sg * (ex === 0 ? (m / 1024) * 2 ** -14 : 2 ** (ex - 15) * (1 + m / 1024));
			};
			return { pixel: [h(px[0]), h(px[1]), h(px[2])], at, standard: planRef.current.standard };
		}
		const keep = { src: e.src, size: e.srcSize, plan: planRef.current, bind: e.bind };
		const { pqEncode, hlgOetf } = await import("./colour");
		const std = (forced as OutputPlan["standard"]) ?? planRef.current.standard;
		const p = outputPlan(std, display, source);
		const codes = nits.map((n) => (source === "pq" ? pqEncode(n) : source === "hlg" ? hlgOetf(n / 1000) : (n / 100) ** (1 / 2.4)));
		const { toHalf } = await import("./lut");
		const texels = new Uint16Array(codes.length * 4);
		codes.forEach((c, i) => texels.set([toHalf(c), toHalf(c), toHalf(c), toHalf(1)], i * 4));
		const tex = e.device.createTexture({ size: [codes.length, 1], format: "rgba16float", usage: GPU_USAGE.TEXTURE_BINDING | GPU_USAGE.COPY_DST | GPU_USAGE.RENDER_ATTACHMENT });
		e.device.queue.writeTexture({ texture: tex }, texels, { bytesPerRow: codes.length * 8 }, [codes.length, 1]);
		e.src = tex;
		e.bind = null;
		planRef.current = p;
		const savedBox = boxRef.current;
		boxRef.current = { left: 0, top: 0, width: devW, height: devH };
		drawRef.current(e);
		// read the canvas's own texture at the middle of each patch
		const current = e.ctx.getCurrentTexture();
		const buf = e.device.createBuffer({ size: 256 * codes.length, usage: BUF.COPY_DST | BUF.MAP_READ });
		const enc = e.device.createCommandEncoder();
		codes.forEach((_, i) => enc.copyTextureToBuffer({ texture: current, origin: [Math.floor(((i + 0.5) / codes.length) * devW), Math.floor(devH / 2), 0] }, { buffer: buf, offset: 256 * i, bytesPerRow: 256 }, [1, 1, 1]));
		e.device.queue.submit([enc.finish()]);
		await buf.mapAsync(1);
		const raw = new Uint16Array(buf.getMappedRange().slice(0));
		buf.unmap();
		const half = (x: number) => {
			const s = x >> 15 ? -1 : 1;
			const ex = (x >> 10) & 31;
			const m = x & 1023;
			return s * (ex === 0 ? (m / 1024) * 2 ** -14 : 2 ** (ex - 15) * (1 + m / 1024));
		};
		const got = codes.map((_, i) => half(raw[(256 / 2) * i]));
		const expected = codes.map((c) => shade([c, c, c], p)[0]);
		// back to the program
		tex.destroy?.();
		e.src = keep.src;
		e.srcSize = keep.size;
		e.bind = null;
		planRef.current = keep.plan;
		boxRef.current = savedBox;
		requestCompositorRedraw();
		const view = el.ownerDocument.defaultView ?? window;
		return { got, expected, plan: { standard: p.standard, canvas: p.canvas, headroom: p.headroom, canvasWhite: p.canvasWhite }, configured: e.ctx.getConfiguration?.() ?? null, dynamicRangeHigh: view.matchMedia("(dynamic-range: high)").matches, gamutP3: view.matchMedia("(color-gamut: p3)").matches, dpr: view.devicePixelRatio };
	};

	// what is drawn there, for the shell (the Claude connector's status, the test)
	const overlays = [settings.guides !== "off" ? `guides ${settings.guides}` : "", settings.falseColor ? "false colour" : "", settings.zebra ? `zebra ${settings.zebra}%` : "", settings.timecode ? "timecode" : ""].filter(Boolean);
	const fit: "height" | "width" = box.height >= devH - 1 ? "height" : "width";
	const reportKey = JSON.stringify([plan.standard, plan.canvas, settings.lut?.name, overlays, devW, devH, error, frames > 0, box.width, box.height, ready]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: the report goes out when what it says changes
	useEffect(() => {
		onReport?.({
			standard: plan.standard,
			auto: settings.standard === "auto",
			canvas: engine.current ? { format: "rgba16float", ...plan.canvas } : null,
			lut: lut ? (settings.lut?.name ?? "LUT") : null,
			overlays,
			frames,
			size: [devW, devH],
			picture: { width: box.width, height: box.height, fit },
			...(error ? { error } : {}),
		});
	}, [reportKey, lut]);

	const css = { left: box.left / size.dpr, top: box.top / size.dpr, width: box.width / size.dpr, height: box.height / size.dpr };
	const portrait = size.h > size.w;
	return (
		<div ref={wrap} className="absolute inset-0 overflow-hidden bg-black" data-display-output={placement.key} data-display-standard={plan.standard} data-display-frames={frames} data-display-fit={fit}>
			<canvas ref={canvas} className="absolute inset-0 block size-full" data-display-canvas="" />
			{box.width > 0 && settings.guides !== "off" && <Guides kind={settings.guides} box={css} vertical={ph > pw} />}
			{settings.timecode && fps && <Timecode fps={fps} />}
			{portrait && pw > ph && box.width > 0 && (
				<div className="pointer-events-none absolute inset-x-0 bottom-3 text-center text-[12px] text-white/45" data-display-note="wide-on-portrait">
					{t("A wide project on an upright screen: fitted to its width")}
				</div>
			)}
			{error && (
				<div className="absolute inset-0 flex items-center justify-center text-[13px] text-white/60" data-display-error="">
					{t("The picture could not be shown on this screen")}
				</div>
			)}
		</div>
	);
}

/** Safe areas: broadcast (EBU R 95: action 93 %, graphics 90 %) or the vertical platforms' interface (Reels, TikTok, Shorts). */
function Guides({ kind, box, vertical }: { kind: "broadcast" | "social" | "off"; box: { left: number; top: number; width: number; height: number }; vertical: boolean }) {
	const line = "absolute border border-white/45";
	if (kind === "social" && vertical) {
		const z = VERTICAL_UNION;
		return (
			<div className="pointer-events-none absolute" style={box} data-display-guides="social">
				<div className={line} style={{ left: `${z.left * 100}%`, right: `${z.right * 100}%`, top: `${z.top * 100}%`, bottom: `${z.bottom * 100}%`, borderStyle: "dashed" }} />
			</div>
		);
	}
	return (
		<div className="pointer-events-none absolute" style={box} data-display-guides="broadcast">
			<div className={line} style={{ inset: "3.5%" }} />
			<div className={line} style={{ inset: "5%", borderStyle: "dashed" }} />
		</div>
	);
}

function Timecode({ fps }: { fps: FrameRate }) {
	const time = usePlayheadTime();
	return (
		<div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded bg-black/60 px-2 py-0.5 font-mono text-[15px] text-white/90 tabular-nums" data-display-timecode="">
			{formatFrameTimecode({ time, fps })}
		</div>
	);
}
