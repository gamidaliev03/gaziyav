// writes the origin («http_127.0.0.1_47821») into IndexedDB's own keys, so a copied folder alone shows no projects.
// readLevelDB() reads every live entry (tables with Snappy blocks, then the log, newest sequence wins);
// writeLevelDB() writes them into a fresh database as one log (LevelDB replays it on open and compacts by itself).
"use strict";
const fs = require("node:fs");
const path = require("node:path");

// ---------- varints, CRC-32C ----------
function varint(buf, pos) {
	let result = 0;
	let shift = 0;
	for (;;) {
		const b = buf[pos++];
		result += (b & 0x7f) * 2 ** shift;
		if (b < 0x80) return [result, pos];
		shift += 7;
	}
}
function putVarint(n) {
	const out = [];
	while (n >= 0x80) {
		out.push((n % 0x80) | 0x80);
		n = Math.floor(n / 0x80);
	}
	out.push(n);
	return Buffer.from(out);
}
const CRC = new Uint32Array(256).map((_, i) => {
	let c = i;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0x82f63b78 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
function crc32c(buf) {
	let c = 0xffffffff;
	for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}
const mask = (c) => ((((c >>> 15) | (c << 17)) >>> 0) + 0xa282ead8) >>> 0;

// ---------- Snappy (decompression only) ----------
function unsnappy(src) {
	let [length, pos] = varint(src, 0);
	const out = Buffer.alloc(length);
	let o = 0;
	while (pos < src.length) {
		const tag = src[pos++];
		const kind = tag & 3;
		if (kind === 0) {
			let len = (tag >>> 2) + 1;
			if (len > 60) {
				const bytes = len - 60;
				len = 0;
				for (let i = 0; i < bytes; i++) len |= src[pos++] << (8 * i);
				len += 1;
			}
			src.copy(out, o, pos, pos + len);
			pos += len;
			o += len;
			continue;
		}
		let len;
		let offset;
		if (kind === 1) {
			len = ((tag >>> 2) & 7) + 4;
			offset = ((tag >>> 5) << 8) | src[pos++];
		} else if (kind === 2) {
			len = (tag >>> 2) + 1;
			offset = src[pos] | (src[pos + 1] << 8);
			pos += 2;
		} else {
			len = (tag >>> 2) + 1;
			offset = src.readUInt32LE(pos);
			pos += 4;
		}
		for (let i = 0; i < len; i++, o++) out[o] = out[o - offset];
	}
	return out;
}

// ---------- tables ----------
function readBlock(file, offset, size) {
	const raw = file.subarray(offset, offset + size);
	const type = file[offset + size];
	if (type === 0) return raw;
	if (type === 1) return unsnappy(raw);
	throw new Error(`unknown block compression ${type}`);
}
function blockEntries(block) {
	const restarts = block.readUInt32LE(block.length - 4);
	const end = block.length - 4 - restarts * 4;
	const out = [];
	let pos = 0;
	let last = Buffer.alloc(0);
	while (pos < end) {
		let shared;
		let nonShared;
		let valueLen;
		[shared, pos] = varint(block, pos);
		[nonShared, pos] = varint(block, pos);
		[valueLen, pos] = varint(block, pos);
		const key = Buffer.concat([last.subarray(0, shared), block.subarray(pos, pos + nonShared)]);
		pos += nonShared;
		out.push([key, block.subarray(pos, pos + valueLen)]);
		pos += valueLen;
		last = key;
	}
	return out;
}
function readTable(file, add) {
	const footer = file.subarray(file.length - 48);
	let pos = 0;
	[, pos] = varint(footer, pos); // metaindex offset
	[, pos] = varint(footer, pos); // metaindex size
	let indexOffset;
	let indexSize;
	[indexOffset, pos] = varint(footer, pos);
	[indexSize, pos] = varint(footer, pos);
	for (const [, handle] of blockEntries(readBlock(file, indexOffset, indexSize))) {
		let p = 0;
		let offset;
		let size;
		[offset, p] = varint(handle, p);
		[size, p] = varint(handle, p);
		for (const [ikey, value] of blockEntries(readBlock(file, offset, size))) {
			const user = ikey.subarray(0, ikey.length - 8);
			const tag = ikey.readBigUInt64LE(ikey.length - 8);
			add(user, Number(tag >> 8n), Number(tag & 0xffn), Buffer.from(value));
		}
	}
}

// ---------- logs ----------
function logRecords(file) {
	const out = [];
	let pending = null;
	for (let block = 0; block < file.length; block += 32768) {
		let pos = block;
		const end = Math.min(block + 32768, file.length);
		while (pos + 7 <= end) {
			const len = file.readUInt16LE(pos + 4);
			const type = file[pos + 6];
			if (type === 0 && len === 0) break;
			const data = file.subarray(pos + 7, pos + 7 + len);
			pos += 7 + len;
			if (type === 1) out.push(Buffer.from(data));
			else if (type === 2) pending = [Buffer.from(data)];
			else if (type === 3 && pending) pending.push(Buffer.from(data));
			else if (type === 4 && pending) {
				pending.push(Buffer.from(data));
				out.push(Buffer.concat(pending));
				pending = null;
			}
		}
	}
	return out;
}
function readLog(file, add) {
	for (const rec of logRecords(file)) {
		if (rec.length < 12) continue;
		let seq = Number(rec.readBigUInt64LE(0));
		const count = rec.readUInt32LE(8);
		let pos = 12;
		for (let i = 0; i < count && pos < rec.length; i++, seq++) {
			const type = rec[pos++];
			let kl;
			[kl, pos] = varint(rec, pos);
			const key = rec.subarray(pos, pos + kl);
			pos += kl;
			let value = Buffer.alloc(0);
			if (type === 1) {
				let vl;
				[vl, pos] = varint(rec, pos);
				value = rec.subarray(pos, pos + vl);
				pos += vl;
			}
			add(Buffer.from(key), seq, type, Buffer.from(value));
		}
	}
}

/** Every live entry of the database in `dir`: Map(key hex → { key, value }). */
function readLevelDB(dir) {
	const best = new Map();
	const add = (key, seq, type, value) => {
		const k = key.toString("hex");
		const known = best.get(k);
		if (!known || seq >= known.seq) best.set(k, { key, seq, type, value });
	};
	const files = fs.readdirSync(dir);
	for (const f of files.filter((n) => /\.(ldb|sst)$/.test(n)).sort()) readTable(fs.readFileSync(path.join(dir, f)), add);
	for (const f of files.filter((n) => n.endsWith(".log")).sort()) readLog(fs.readFileSync(path.join(dir, f)), add);
	const live = new Map();
	for (const [k, e] of best) if (e.type === 1) live.set(k, { key: e.key, value: e.value });
	return live;
}

/** A fresh database in `dir` (must not exist) holding `entries` ([key, value] Buffers), with LevelDB's `comparator`. */
function writeLevelDB(dir, entries, comparator) {
	fs.mkdirSync(dir, { recursive: true });
	const chunks = [];
	let blockLeft = 32768;
	const physical = (type, data) => {
		const head = Buffer.alloc(7);
		head.writeUInt32LE(mask(crc32c(Buffer.concat([Buffer.from([type]), data]))), 0);
		head.writeUInt16LE(data.length, 4);
		head[6] = type;
		chunks.push(head, data);
		blockLeft -= 7 + data.length;
	};
	const record = (data) => {
		let pos = 0;
		let first = true;
		do {
			if (blockLeft < 7) {
				if (blockLeft > 0) chunks.push(Buffer.alloc(blockLeft));
				blockLeft = 32768;
			}
			const room = blockLeft - 7;
			const piece = data.subarray(pos, pos + room);
			pos += piece.length;
			const last = pos >= data.length;
			physical(first && last ? 1 : first ? 2 : last ? 4 : 3, piece);
			first = false;
		} while (pos < data.length);
	};
	let seq = 1;
	let batch = [];
	let batchBytes = 0;
	const flush = () => {
		if (!batch.length) return;
		const head = Buffer.alloc(12);
		head.writeBigUInt64LE(BigInt(seq), 0);
		head.writeUInt32LE(batch.length, 8);
		record(Buffer.concat([head, ...batch]));
		seq += batch.length;
		batch = [];
		batchBytes = 0;
	};
	for (const [key, value] of entries) {
		const rec = Buffer.concat([Buffer.from([1]), putVarint(key.length), key, putVarint(value.length), value]);
		batch.push(rec);
		batchBytes += rec.length;
		if (batch.length >= 500 || batchBytes > 1 << 20) flush();
	}
	flush();
	fs.writeFileSync(path.join(dir, "000003.log"), Buffer.concat(chunks));
	// The manifest: comparator, log number 3, next file 4, last sequence.
	const cmp = Buffer.from(comparator);
	const edit = Buffer.concat([Buffer.from([1]), putVarint(cmp.length), cmp, Buffer.from([2]), putVarint(3), Buffer.from([3]), putVarint(4), Buffer.from([4]), putVarint(Math.max(0, seq - 1))]);
	const head = Buffer.alloc(7);
	head.writeUInt32LE(mask(crc32c(Buffer.concat([Buffer.from([1]), edit]))), 0);
	head.writeUInt16LE(edit.length, 4);
	head[6] = 1;
	fs.writeFileSync(path.join(dir, "MANIFEST-000002"), Buffer.concat([head, edit]));
	fs.writeFileSync(path.join(dir, "CURRENT"), "MANIFEST-000002\n");
	fs.writeFileSync(path.join(dir, "LOCK"), "");
}

/** Every `from` byte sequence in `buf` replaced by `to` (any lengths). */
function swap(buf, from, to) {
	let i = buf.indexOf(from);
	if (i < 0) return buf;
	const parts = [];
	let last = 0;
	while (i >= 0) {
		parts.push(buf.subarray(last, i), to);
		last = i + from.length;
		i = buf.indexOf(from, last);
	}
	parts.push(buf.subarray(last));
	return Buffer.concat(parts);
}

const utf16be = (text) => Buffer.from(text, "utf16le").swap16();

/** The comparator a database was made with (its manifest), e.g. «idb_cmp1» for IndexedDB. */
function comparatorOf(dir) {
	try {
		const current = fs.readFileSync(path.join(dir, "CURRENT"), "utf8").trim();
		const m = /(idb_cmp1|leveldb\.BytewiseComparator)/.exec(fs.readFileSync(path.join(dir, current), "latin1"));
		if (m) return m[1];
	} catch {}
	return "leveldb.BytewiseComparator";
}

/**
 * Copies a LevelDB database from `src` into `dest` (which must not exist), every `from` string (UTF-8 and UTF-16BE, as
 * IndexedDB writes its strings) replaced by `to` in keys and values. Returns the number of entries.
 */
function copyLevelDB(src, dest, from, to) {
	// IndexedDB keeps the origin as a length-prefixed UTF-16BE string («http_127.0.0.1_47821@1», the length in
	// characters first): the prefix changes with it when the new origin is longer or shorter. Plain UTF-8 and UTF-16
	// occurrences (values) are swapped as they are.
	const id = (o) => `${o}@1`;
	const pairs = [
		[Buffer.concat([Buffer.from([id(from).length]), utf16be(id(from))]), Buffer.concat([Buffer.from([id(to).length]), utf16be(id(to))])],
		[utf16be(from), utf16be(to)],
		[Buffer.from(from, "utf8"), Buffer.from(to, "utf8")],
	];
	const out = [];
	for (const { key, value } of readLevelDB(src).values()) {
		let k = key;
		let v = value;
		for (const [a, b] of pairs) {
			k = swap(k, a, b);
			v = swap(v, a, b);
		}
		out.push([k, v]);
	}
	writeLevelDB(dest, out, comparatorOf(src));
	return out.length;
}

module.exports = { readLevelDB, writeLevelDB, copyLevelDB, comparatorOf };
