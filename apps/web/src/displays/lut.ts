// A monitor's calibration LUT: the .cube format (Adobe / Resolve; DisplayCAL, LightSpace and Calman write it).
// A 3D LUT is taken as it is; a 1D LUT becomes a 3D one of 33 points (each channel through its own curve), so the
// output has one path. Values are in the display's signal domain (see colour.ts: applied last, before light).

export interface Lut3d {
	size: number;
	/** RGB triples, red fastest (the .cube order), `size³` of them, after DOMAIN_MIN / MAX are taken out. */
	data: Float32Array;
	domainMin: [number, number, number];
	domainMax: [number, number, number];
	title: string;
}

export function parseCube(text: string): Lut3d | null {
	let size3 = 0;
	let size1 = 0;
	let title = "";
	let min: [number, number, number] = [0, 0, 0];
	let max: [number, number, number] = [1, 1, 1];
	const values: number[] = [];
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line || line.startsWith("#")) continue;
		const head = line.split(/\s+/)[0].toUpperCase();
		if (head === "TITLE") {
			title = line.slice(5).trim().replace(/^"|"$/g, "");
			continue;
		}
		if (head === "LUT_3D_SIZE") {
			size3 = Number(line.split(/\s+/)[1]) | 0;
			continue;
		}
		if (head === "LUT_1D_SIZE") {
			size1 = Number(line.split(/\s+/)[1]) | 0;
			continue;
		}
		if (head === "DOMAIN_MIN" || head === "DOMAIN_MAX") {
			const v = line.split(/\s+/).slice(1, 4).map(Number) as [number, number, number];
			if (v.length === 3 && v.every(Number.isFinite)) head === "DOMAIN_MIN" ? (min = v) : (max = v);
			continue;
		}
		if (/^[A-Z_]+/.test(head) && !/^[-+.\d]/.test(head)) continue; // an unknown keyword
		const parts = line.split(/\s+/);
		if (parts.length < 3) return null;
		for (let i = 0; i < 3; i++) {
			const n = Number(parts[i]);
			if (!Number.isFinite(n)) return null;
			values.push(n);
		}
	}
	if (size3 >= 2 && size3 <= 129 && values.length === size3 ** 3 * 3) return { size: size3, data: Float32Array.from(values), domainMin: min, domainMax: max, title };
	if (size1 >= 2 && values.length === size1 * 3) return from1d(values, size1, min, max, title);
	return null;
}

function from1d(values: number[], n: number, min: [number, number, number], max: [number, number, number], title: string): Lut3d {
	const curve = (channel: number, x: number) => {
		const t = Math.min(1, Math.max(0, (x - min[channel]) / (max[channel] - min[channel] || 1))) * (n - 1);
		const i = Math.min(n - 2, Math.floor(t));
		const f = t - i;
		return values[i * 3 + channel] * (1 - f) + values[(i + 1) * 3 + channel] * f;
	};
	const size = 33;
	const data = new Float32Array(size ** 3 * 3);
	let k = 0;
	for (let b = 0; b < size; b++)
		for (let g = 0; g < size; g++)
			for (let r = 0; r < size; r++) {
				const at = (c: number, i: number) => min[c] + ((max[c] - min[c]) * i) / (size - 1);
				data[k++] = curve(0, at(0, r));
				data[k++] = curve(1, at(1, g));
				data[k++] = curve(2, at(2, b));
			}
	return { size, data, domainMin: min, domainMax: max, title };
}

/** The LUT at one point (trilinear), the same lookup the GPU's filtered 3D texture does — for tests and checks. */
export function sampleLut(lut: Lut3d, rgb: [number, number, number]): [number, number, number] {
	const n = lut.size;
	const pos = rgb.map((v, c) => Math.min(1, Math.max(0, (v - lut.domainMin[c]) / (lut.domainMax[c] - lut.domainMin[c] || 1))) * (n - 1));
	const i0 = pos.map((p) => Math.min(n - 2, Math.floor(p)));
	const f = pos.map((p, c) => p - i0[c]);
	const at = (r: number, g: number, b: number, c: number) => lut.data[((b * n + g) * n + r) * 3 + c];
	const out: [number, number, number] = [0, 0, 0];
	for (let c = 0; c < 3; c++) {
		let v = 0;
		for (let dz = 0; dz < 2; dz++)
			for (let dy = 0; dy < 2; dy++)
				for (let dx = 0; dx < 2; dx++) {
					const w = (dx ? f[0] : 1 - f[0]) * (dy ? f[1] : 1 - f[1]) * (dz ? f[2] : 1 - f[2]);
					v += w * at(i0[0] + dx, i0[1] + dy, i0[2] + dz, c);
				}
		out[c] = v;
	}
	return out;
}

/** float32 → float16 bits (round to nearest), for the rgba16float 3D texture. */
export function toHalf(value: number): number {
	const f = new Float32Array(1);
	const u = new Uint32Array(f.buffer);
	f[0] = value;
	const x = u[0];
	const sign = (x >>> 16) & 0x8000;
	let exp = ((x >>> 23) & 0xff) - 127 + 15;
	let mant = x & 0x7fffff;
	if (exp <= 0) {
		if (exp < -10) return sign;
		mant = (mant | 0x800000) >> (1 - exp);
		return sign | ((mant + 0x1000) >> 13);
	}
	if (exp >= 31) return sign | 0x7c00;
	mant += 0x1000;
	if (mant & 0x800000) {
		mant = 0;
		exp++;
		if (exp >= 31) return sign | 0x7c00;
	}
	return sign | (exp << 10) | (mant >> 13);
}

/** The LUT as rgba16float texels (alpha 1), red fastest: a `size`³ 3D texture's data. */
export function lutTexels(lut: Lut3d): Uint16Array {
	const n = lut.size ** 3;
	const out = new Uint16Array(n * 4);
	const one = toHalf(1);
	for (let i = 0; i < n; i++) {
		out[i * 4] = toHalf(lut.data[i * 3]);
		out[i * 4 + 1] = toHalf(lut.data[i * 3 + 1]);
		out[i * 4 + 2] = toHalf(lut.data[i * 3 + 2]);
		out[i * 4 + 3] = one;
	}
	return out;
}
