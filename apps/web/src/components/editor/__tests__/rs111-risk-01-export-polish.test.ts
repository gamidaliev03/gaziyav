import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
	encodeCoverSource,
	exportScrollBehavior,
	videoRequest,
	type ExportCoverPayload,
} from "@/components/editor/export-button";

const EXPORT_BUTTON_TSX = fs.readFileSync(
	path.resolve(import.meta.dir, "../export-button.tsx"),
	"utf8",
);

const BASE_OPTIONS = {
	format: "mp4",
	quality: "high",
	includeAudio: true,
} as Parameters<typeof videoRequest>[0];

const BASE_DELIVERY: Parameters<typeof videoRequest>[1] = {
	filename: "demo.mp4",
	target: {
		container: "mp4",
		codec: "h264",
		width: 1920,
		height: 1080,
		fps: 30,
		bitrate: 8_000_000,
		color: "sdr",
		bitDepth: 8,
		hardware: false,
	},
	seconds: 5,
	label: "H.264",
};

describe("RS111-RISK-01: large noisy cover persists for restart recovery, stacked 150% layout alignment, and reduced-motion scroll", () => {
	const origDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
	const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

	afterEach(() => {
		if (origDocument) Object.defineProperty(globalThis, "document", origDocument);
		else Reflect.deleteProperty(globalThis, "document");
		if (origWindow) Object.defineProperty(globalThis, "window", origWindow);
		else Reflect.deleteProperty(globalThis, "window");
	});

	test("large noisy 6000x4000 cover exceeding PNG & full-size JPEG caps progressively downscales under 6M chars and persists in videoRequest", () => {
		const attempts: Array<{ width: number; height: number; type: string; quality?: number }> = [];
		const drawn: Array<{ width: number; height: number }> = [];
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: {
				createElement: () => {
					// HTML Living Standard §4.12.5 default canvas size is 300x150
					const canvas = {
						width: 300,
						height: 150,
						getContext: () => ({
							imageSmoothingEnabled: false,
							imageSmoothingQuality: "low",
							drawImage: (_img: unknown, _x: number, _y: number, w: number, h: number) => {
								drawn.push({ width: w, height: h });
							},
						}),
						toDataURL: (type: string, quality?: number) => {
							attempts.push({ width: canvas.width, height: canvas.height, type, quality });
							const pixels = canvas.width * canvas.height;
							// Simulate high-entropy noisy photograph: native PNG (~60M) & 0.95 JPEG (~8.4M) exceed 6M cap,
							// while 1920x1280 JPEG(0.86) (~442K) fits cleanly with high visual quality!
							const charsPerPixel =
								type === "image/png" ? 2.5 : (quality ?? 0.92) >= 0.9 ? 0.35 : (quality ?? 0.8) >= 0.8 ? 0.18 : 0.1;
							return `data:${type};base64,${"A".repeat(Math.round(pixels * charsPerPixel))}`;
						},
					};
					return canvas;
				},
			},
		});

		const largeImage = { width: 6000, height: 4000 } as unknown as {
			width: number;
			height: number;
		} & CanvasImageSource;
		const encoded = encodeCoverSource(largeImage);

		expect(encoded).toBeDefined();
		expect(encoded!.startsWith("data:image/jpeg;base64,")).toBe(true);
		expect(encoded!.length).toBeLessThanOrEqual(6_000_000);
		expect(drawn).toEqual([
			{ width: 6000, height: 4000 },
			{ width: 1920, height: 1280 },
		]);
		// Verified progressive ladder: native PNG -> native JPEG 0.95 -> downscaled 1920x1280 (exact 3:2 ratio) JPEG 0.86
		expect(attempts).toEqual([
			{ width: 6000, height: 4000, type: "image/png", quality: undefined },
			{ width: 6000, height: 4000, type: "image/jpeg", quality: 0.95 },
			{ width: 1920, height: 1280, type: "image/jpeg", quality: 0.86 },
		]);

		// Persisted restart-recovery ExportRequest retains the encoded cover!
		const payload: ExportCoverPayload = {
			blob: new Blob(["synthetic-noisy-photo"], { type: "image/png" }),
			seconds: 0.1,
			dataUrl: encoded,
		};
		const req = videoRequest(BASE_OPTIONS, BASE_DELIVERY, false, undefined, payload);
		expect(req.kind).toBe("video");
		if (req.kind === "video") {
			expect(req.cover).toEqual({ dataUrl: encoded!, seconds: 0.1 });
		}

		// Also verify direct cover path via videoRequest({ ...options, cover })
		const directReq = videoRequest(
			{ ...BASE_OPTIONS, cover: { image: largeImage as unknown as ImageBitmap, seconds: 0.25 } },
			BASE_DELIVERY,
			false,
		);
		expect(directReq.kind).toBe("video");
		if (directReq.kind === "video") {
			expect(directReq.cover?.seconds).toBe(0.25);
			expect(directReq.cover?.dataUrl.length).toBeLessThanOrEqual(6_000_000);
		}
	});

	test("QA-DEPT-C-01: 300x150 cover matching HTML5 default canvas dimensions MUST call drawImage and reject null 2D context", () => {
		let drawImageCalls = 0;
		const drawnDims: Array<{ w: number; h: number }> = [];
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: {
				createElement: () => {
					let hasPixels = false;
					const canvas = {
						width: 300,
						height: 150,
						getContext: () => ({
							imageSmoothingEnabled: false,
							imageSmoothingQuality: "low",
							drawImage: (_img: unknown, _x: number, _y: number, w: number, h: number) => {
								drawImageCalls++;
								drawnDims.push({ w, h });
								hasPixels = true;
							},
						}),
						toDataURL: (type: string) =>
							hasPixels ? `data:${type};base64,DRAWN_300x150` : `data:${type};base64,BLANK_TRANSPARENT`,
					};
					return canvas;
				},
			},
		});

		const img300x150 = { width: 300, height: 150 } as unknown as {
			width: number;
			height: number;
		} & CanvasImageSource;
		const encoded = encodeCoverSource(img300x150);
		expect(drawImageCalls).toBe(1);
		expect(drawnDims).toEqual([{ w: 300, h: 150 }]);
		expect(encoded).toBe("data:image/png;base64,DRAWN_300x150");

		// When getContext("2d") returns null for a 300x150 cover, MUST return undefined (never a blank PNG)
		let toDataUrlCalled = false;
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: {
				createElement: () => ({
					width: 300,
					height: 150,
					getContext: () => null,
					toDataURL: () => {
						toDataUrlCalled = true;
						return "data:image/png;base64,SHOULD_NOT_BE_CALLED";
					},
				}),
			},
		});
		expect(encodeCoverSource(img300x150)).toBeUndefined();
		expect(toDataUrlCalled).toBe(false);
	});

	test("CONTROL normal cover keeps native PNG without downscaling; unencodable/corrupt cover returns undefined and pickCover rejects silently losing recovery", () => {
		const attempts: Array<{ width: number; height: number; type: string }> = [];
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: {
				createElement: () => {
					const canvas = {
						width: 300,
						height: 150,
						getContext: () => ({ drawImage: () => {} }),
						toDataURL: (type: string) => {
							attempts.push({ width: canvas.width, height: canvas.height, type });
							return `data:${type};base64,ZmFrZQ==`;
						},
					};
					return canvas;
				},
			},
		});

		const normal = encodeCoverSource({ width: 1280, height: 720 } as unknown as {
			width: number;
			height: number;
		} & CanvasImageSource);
		expect(normal).toBe("data:image/png;base64,ZmFrZQ==");
		expect(attempts).toEqual([{ width: 1280, height: 720, type: "image/png" }]);

		// Zero / NaN dimensions rejected cleanly
		expect(
			encodeCoverSource({ width: 0, height: 720 } as unknown as { width: number; height: number } & CanvasImageSource),
		).toBeUndefined();
		expect(
			encodeCoverSource({ width: Number.NaN, height: 720 } as unknown as {
				width: number;
				height: number;
			} & CanvasImageSource),
		).toBeUndefined();

		// Unencodable canvas returning empty "data:," rejected cleanly
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: {
				createElement: () => ({
					width: 300,
					height: 150,
					getContext: () => ({ drawImage: () => {} }),
					toDataURL: () => "data:,",
				}),
			},
		});
		expect(
			encodeCoverSource({ width: 1920, height: 1080 } as unknown as {
				width: number;
				height: number;
			} & CanvasImageSource),
		).toBeUndefined();

		// pickCover refuses to silently store a cover when encodeCoverSource returns undefined
		const pickStart = EXPORT_BUTTON_TSX.indexOf("const pickCover = async");
		const pickSlice = EXPORT_BUTTON_TSX.slice(pickStart, pickStart + 900);
		expect(pickSlice).toContain("if (!dataUrl)");
		expect(pickSlice).toContain('throw new Error("cover-unencodable")');
	});

	test("stacked 150% font-scale header aligns scope toggle flush-left beside thumbnail while keeping two-column layout intact", () => {
		expect(EXPORT_BUTTON_TSX).toContain("data-export-preview-actions");
		const actionsMatch = EXPORT_BUTTON_TSX.match(
			/className="[^"]*" data-export-preview-actions/,
		);
		expect(actionsMatch).not.toBeNull();
		expect(actionsMatch![0]).toContain("items-start");
		expect(actionsMatch![0]).toContain("@min-[38rem]/export:items-stretch");

		const toggleMatch = EXPORT_BUTTON_TSX.match(
			/<Button[\s\S]{0,400}data-testid="export-clips-toggle"/,
		);
		expect(toggleMatch).not.toBeNull();
		expect(toggleMatch![0]).toContain("w-fit");
		expect(toggleMatch![0]).toContain("justify-start");
		expect(toggleMatch![0]).toContain("text-left");
		expect(toggleMatch![0]).toContain("@min-[38rem]/export:w-full");
		expect(toggleMatch![0]).toContain("@min-[38rem]/export:justify-center");
		expect(toggleMatch![0]).toContain("@min-[38rem]/export:text-center");
	});

	test("exportScrollBehavior honors prefers-reduced-motion: reduce and More below uses it", () => {
		// Reduced motion ON -> "auto"
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: {
				matchMedia: (q: string) => ({
					matches: q === "(prefers-reduced-motion: reduce)",
				}),
			},
		});
		expect(exportScrollBehavior()).toBe("auto");

		// Reduced motion OFF -> "smooth" (positive control)
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: {
				matchMedia: () => ({ matches: false }),
			},
		});
		expect(exportScrollBehavior()).toBe("smooth");

		// SSR / no window -> "auto"
		Reflect.deleteProperty(globalThis, "window");
		expect(exportScrollBehavior()).toBe("auto");

		// Wiring check in export-button.tsx
		expect(EXPORT_BUTTON_TSX).toContain("behavior: exportScrollBehavior()");
		expect(EXPORT_BUTTON_TSX).not.toContain('behavior: "smooth"');
	});
});
