import type { SceneTracks } from "@/timeline";

// Only explicit visible text on the active scene can seed a post.
// Never turn a local filename, bin name, hidden caption or project path into public copy.
export function publicationSeed(tracks?: SceneTracks) {
	const titles = (tracks?.overlay ?? [])
		.flatMap(t => t.type === "text" && !t.hidden ? t.elements : [])
		.filter(e => !e.hidden && e.duration > 0)
		.sort((a,b) => a.startTime - b.startTime);
	const lines = new Set<string>();
	for (const element of titles) {
		const text = element.params.content;
		if (typeof text !== "string") continue;
		const line = text.trim().replace(/\s+/g, " ");
		if (line) lines.add(line);
		if (lines.size === 5) break;
	}
	return [...lines].join("\n\n").slice(0, 1600);
}

export function coverSize(frame: { width: number; height: number }) {
	const scale = Math.min(1, 1920 / Math.max(1, frame.width, frame.height));
	return { width: Math.max(1, Math.round(frame.width * scale)), height: Math.max(1, Math.round(frame.height * scale)) };
}

const table = Uint32Array.from({ length: 256 }, (_, i) => {
	let value = i;
	for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
	return value;
});
function crc32(bytes: Uint8Array) {
	let value = 0xffffffff;
	for (const b of bytes) value = table[(value ^ b) & 255] ^ (value >>> 8);
	return (value ^ 0xffffffff) >>> 0;
}

// ZIP method 0 avoids compressing the PNG twice. Exactly two named local files,
// no executable items, paths, metadata about the owner, video or timeline data.
export function publicationZip(cover: Uint8Array, post: string) {
	const utf = new TextEncoder();
	const items = [
		{ name: utf.encode("cover.png"), body: cover },
		{ name: utf.encode("post.txt"), body: utf.encode(post.trim() + "\n") },
	];
	const size = items.reduce((n, i) => n + 76 + 2 * i.name.length + i.body.length, 22);
	if (!cover.length || size > 40 * 1024 * 1024) throw new Error("size");
	const data = new Uint8Array(size);
	const view = new DataView(data.buffer);
	let offset = 0;
	const u16 = (v: number) => { view.setUint16(offset, v, true); offset += 2; };
	const u32 = (v: number) => { view.setUint32(offset, v, true); offset += 4; };
	const append = (a: Uint8Array) => { data.set(a, offset); offset += a.length; };
	const records = items.map(({ name, body }) => {
		const start = offset;
		u32(0x04034b50);
		u16(20); u16(0x800); u16(0); u16(0); u16(33);
		u32(crc32(body)); u32(body.length); u32(body.length);
		u16(name.length); u16(0);
		append(name); append(body);
		return { start, name };
	});
	const directory = offset;
	for (const { start, name } of records) {
		u32(0x02014b50); u16(20);
		append(data.subarray(start + 4, start + 30));
		u16(0); u16(0); u16(0); u32(0); u32(start); append(name);
	}
	const length = offset - directory;
	u32(0x06054b50); u16(0); u16(0);
	u16(records.length); u16(records.length); u32(length); u32(directory); u16(0);
	return data.buffer;
}
