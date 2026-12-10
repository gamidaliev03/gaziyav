/** A 3D color LUT: `size`³ entries, red fastest, then green, then blue (.cube order). */
export interface Cube {
	size: number;
	data: Float32Array; // r,g,b triples in 0..1
}

export const LUT_SIZE = 33;

export function buildCube(fn: (r: number, g: number, b: number) => [number, number, number], size = LUT_SIZE): Cube {
	const data = new Float32Array(size * size * size * 3);
	let i = 0;
	for (let b = 0; b < size; b++) {
		for (let g = 0; g < size; g++) {
			for (let r = 0; r < size; r++) {
				const out = fn(r / (size - 1), g / (size - 1), b / (size - 1));
				data[i++] = clamp01(out[0]);
				data[i++] = clamp01(out[1]);
				data[i++] = clamp01(out[2]);
			}
		}
	}
	return { size, data };
}

export function clamp01(v: number): number {
	return v < 0 ? 0 : v > 1 ? 1 : Number.isFinite(v) ? v : 0;
}

/** Trilinear lookup (CPU) — used for thumbnails and resampling. */
export function sampleCube(cube: Cube, r: number, g: number, b: number): [number, number, number] {
	const n = cube.size - 1;
	const x = clamp01(r) * n;
	const y = clamp01(g) * n;
	const z = clamp01(b) * n;
	const x0 = Math.floor(x);
	const y0 = Math.floor(y);
	const z0 = Math.floor(z);
	const x1 = Math.min(x0 + 1, n);
	const y1 = Math.min(y0 + 1, n);
	const z1 = Math.min(z0 + 1, n);
	const fx = x - x0;
	const fy = y - y0;
	const fz = z - z0;
	const s = cube.size;
	const at = (xi: number, yi: number, zi: number, c: number) => cube.data[((zi * s + yi) * s + xi) * 3 + c];
	const out: [number, number, number] = [0, 0, 0];
	for (let c = 0; c < 3; c++) {
		const c00 = at(x0, y0, z0, c) * (1 - fx) + at(x1, y0, z0, c) * fx;
		const c10 = at(x0, y1, z0, c) * (1 - fx) + at(x1, y1, z0, c) * fx;
		const c01 = at(x0, y0, z1, c) * (1 - fx) + at(x1, y0, z1, c) * fx;
		const c11 = at(x0, y1, z1, c) * (1 - fx) + at(x1, y1, z1, c) * fx;
		out[c] = (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz;
	}
	return out;
}

/**
 * Parses an Adobe/Resolve `.cube` file (LUT_3D_SIZE, optional DOMAIN_MIN/MAX;
 * LUT_1D_SIZE is expanded to 3D). Throws an English message on bad input.
 */
export function parseCube(text: string): Cube {
	let size3 = 0;
	let size1 = 0;
	let domainMin = [0, 0, 0];
	let domainMax = [1, 1, 1];
	const values: number[] = [];
	for (const rawLine of text.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line || line.startsWith("#")) continue;
		const parts = line.split(/\s+/);
		const key = parts[0].toUpperCase();
		if (key === "LUT_3D_SIZE") size3 = Number.parseInt(parts[1], 10);
		else if (key === "LUT_1D_SIZE") size1 = Number.parseInt(parts[1], 10);
		else if (key === "DOMAIN_MIN") domainMin = parts.slice(1, 4).map(Number);
		else if (key === "DOMAIN_MAX") domainMax = parts.slice(1, 4).map(Number);
		else if (/^[-+0-9.]/.test(parts[0]) && parts.length >= 3) {
			values.push(Number(parts[0]), Number(parts[1]), Number(parts[2]));
		}
	}
	// DOMAIN_MIN / DOMAIN_MAX describe the input range the LUT was built for (log footage often uses 0..2).
	// Bad or missing values fall back to the unit range instead of dividing by zero.
	const safeMin = [0, 1, 2].map((c) => (Number.isFinite(domainMin[c]) ? domainMin[c] : 0));
	const safeMax = [0, 1, 2].map((c) => {
		const max = Number.isFinite(domainMax[c]) ? domainMax[c] : 1;
		return max > safeMin[c] ? max : safeMin[c] + 1;
	});
	const unitDomain = safeMin.every((value) => value === 0) && safeMax.every((value) => value === 1);
	/** Input 0..1 of the picture → 0..1 inside the LUT's own domain. */
	const inDomain = (value: number, c: number) => clamp01((value - safeMin[c]) / (safeMax[c] - safeMin[c]));
	if (size3 >= 2 && size3 <= 128) {
		if (values.length < size3 * size3 * size3 * 3) {
			throw new Error("The .cube file is incomplete (fewer values than LUT_3D_SIZE³).");
		}
		const source: Cube = { size: size3, data: Float32Array.from(values.slice(0, size3 ** 3 * 3)) };
		if (size3 === LUT_SIZE && unitDomain) return source;
		return buildCube((r, g, b) => sampleCube(source, inDomain(r, 0), inDomain(g, 1), inDomain(b, 2)));
	}
	if (size1 >= 2) {
		if (values.length < size1 * 3) throw new Error("The .cube file is incomplete (1D LUT).");
		const lookup = (v: number, c: number) => {
			const x = clamp01(v) * (size1 - 1);
			const i0 = Math.floor(x);
			const i1 = Math.min(i0 + 1, size1 - 1);
			const f = x - i0;
			return values[i0 * 3 + c] * (1 - f) + values[i1 * 3 + c] * f;
		};
		// The domain maps the input; the LUT's values are the output already (normalizing them again darkened
		// every imported LUT whose domain was not 0..1).
		return buildCube((r, g, b) => [lookup(inDomain(r, 0), 0), lookup(inDomain(g, 1), 1), lookup(inDomain(b, 2), 2)]);
	}
	throw new Error("Not a .cube LUT: LUT_3D_SIZE is missing.");
}

/**
 * A cube as an Adobe / Resolve `.cube` file (the format of the "Cube LUT Specification 1.0", Adobe 2013): a title,
 * LUT_3D_SIZE, the unit domain, then one "r g b" line per entry, red fastest — what `parseCube` reads back.
 */
export function formatCube(cube: Cube, title: string): string {
	const lines = [`TITLE "${title.replace(/["\r\n]/g, " ").trim() || "Gaziyav"}"`, `LUT_3D_SIZE ${cube.size}`, "DOMAIN_MIN 0.0 0.0 0.0", "DOMAIN_MAX 1.0 1.0 1.0"];
	const f = (v: number) => clamp01(v).toFixed(6);
	for (let i = 0; i < cube.data.length; i += 3) lines.push(`${f(cube.data[i])} ${f(cube.data[i + 1])} ${f(cube.data[i + 2])}`);
	return `${lines.join("\n")}\n`;
}

/** 8-bit RGBA strip: width = size², height = size; slice b starts at x = b·size. */
export function cubeToStrip(cube: Cube): Uint8ClampedArray {
	const s = cube.size;
	const pixels = new Uint8ClampedArray(s * s * s * 4);
	for (let b = 0; b < s; b++) {
		for (let g = 0; g < s; g++) {
			for (let r = 0; r < s; r++) {
				const src = ((b * s + g) * s + r) * 3;
				const dst = (g * s * s + b * s + r) * 4;
				pixels[dst] = Math.round(cube.data[src] * 255);
				pixels[dst + 1] = Math.round(cube.data[src + 1] * 255);
				pixels[dst + 2] = Math.round(cube.data[src + 2] * 255);
				pixels[dst + 3] = 255;
			}
		}
	}
	return pixels;
}

/** Compact project storage for imported LUTs: 8-bit, base64. */
export function encodeCube(cube: Cube): string {
	const bytes = new Uint8Array(cube.data.length);
	for (let i = 0; i < bytes.length; i++) bytes[i] = Math.round(clamp01(cube.data[i]) * 255);
	let binary = "";
	for (let i = 0; i < bytes.length; i += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	}
	return btoa(binary);
}

export function decodeCubeBytes(encoded: string): { size: number; bytes: Uint8Array } | null {
	if (!encoded) return null;
	try {
		const binary = atob(encoded);
		const size = Math.round(Math.cbrt(binary.length / 3));
		if (size < 2 || size > 128 || size ** 3 * 3 !== binary.length) return null;
		const bytes = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
		return { size, bytes };
	} catch {
		return null;
	}
}

export function cubeFromBytes(size: number, bytes: Uint8Array): Cube {
	const data = new Float32Array(bytes.length);
	for (let i = 0; i < bytes.length; i++) data[i] = bytes[i] / 255;
	return { size, data };
}

export function decodeCube(encoded: string): Cube | null {
	const decoded = decodeCubeBytes(encoded);
	return decoded ? cubeFromBytes(decoded.size, decoded.bytes) : null;
}

const SHA256_K = new Uint32Array([
	0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
	0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
	0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
	0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
	0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
	0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
	0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
	0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Synchronous FIPS 180-4 SHA-256 over the complete byte buffer (zero dependencies, browser + worker + Bun). */
export function sha256Hex(input: Uint8Array): string {
	const len = input.length;
	const bitLenHi = Math.floor(len / 0x20000000);
	const bitLenLo = (len << 3) >>> 0;
	const paddedLen = ((len + 9 + 63) & ~63);
	const buf = new Uint8Array(paddedLen);
	buf.set(input);
	buf[len] = 0x80;
	const view = new DataView(buf.buffer);
	view.setUint32(paddedLen - 8, bitLenHi, false);
	view.setUint32(paddedLen - 4, bitLenLo, false);

	let h0 = 0x6a09e667;
	let h1 = 0xbb67ae85;
	let h2 = 0x3c6ef372;
	let h3 = 0xa54ff53a;
	let h4 = 0x510e527f;
	let h5 = 0x9b05688c;
	let h6 = 0x1f83d9ab;
	let h7 = 0x5be0cd19;

	const w = new Uint32Array(64);
	for (let offset = 0; offset < paddedLen; offset += 64) {
		for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
		for (let i = 16; i < 64; i++) {
			const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
			const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
			w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
		}
		let a = h0;
		let b = h1;
		let c = h2;
		let d = h3;
		let e = h4;
		let f = h5;
		let g = h6;
		let h = h7;
		for (let i = 0; i < 64; i++) {
			const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
			const ch = (e & f) ^ (~e & g);
			const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
			const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
			const maj = (a & b) ^ (a & c) ^ (b & c);
			const temp2 = (S0 + maj) >>> 0;
			h = g;
			g = f;
			f = e;
			e = (d + temp1) >>> 0;
			d = c;
			c = b;
			b = a;
			a = (temp1 + temp2) >>> 0;
		}
		h0 = (h0 + a) >>> 0;
		h1 = (h1 + b) >>> 0;
		h2 = (h2 + c) >>> 0;
		h3 = (h3 + d) >>> 0;
		h4 = (h4 + e) >>> 0;
		h5 = (h5 + f) >>> 0;
		h6 = (h6 + g) >>> 0;
		h7 = (h7 + h) >>> 0;
	}
	const hex = (n: number) => n.toString(16).padStart(8, "0");
	return `${hex(h0)}${hex(h1)}${hex(h2)}${hex(h3)}${hex(h4)}${hex(h5)}${hex(h6)}${hex(h7)}`;
}

const utf8Encoder = new TextEncoder();

/** Full-content SHA-256 hex digest of a string (never samples). */
export function hashStringFull(value: string): string {
	return sha256Hex(utf8Encoder.encode(value));
}

/**
 * Full-content SHA-256 digest of a decoded LUT payload, binding format, version,
 * color space, cube dimension and every single byte of the table.
 */
export function digestCubeBytes(size: number, bytes: Uint8Array, colorSpace = "srgb"): string {
	const header = utf8Encoder.encode(`cube-u8:v1:${colorSpace}:${size}:`);
	const combined = new Uint8Array(header.length + bytes.length);
	combined.set(header, 0);
	combined.set(bytes, header.length);
	return sha256Hex(combined);
}
