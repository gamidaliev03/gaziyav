// Build the browser index from the release’s credited public audio catalogs.
//   node sound-library.mjs <catalog root> [output file]
import fs from "node:fs";
import path from "node:path";

const [, , catalog, out = path.join(import.meta.dirname, "sound-library.json")] = process.argv;
if (!catalog) throw new Error("usage: sound-library.mjs <vendor/library-pc> [out]");
const DATASET = "https://huggingface.co/datasets/adsfadfadsfadsf/gaziyav-media/resolve/main";
const gains = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../../src/library/gains.json"), "utf8"));
const enc = (p) => p.split("/").map(encodeURIComponent).join("/");
// The sample is synthesized by sample.sh and ships alongside the page for offline playback.
const items = [{
	id: "km-gaziyav-sample", kind: "music", name: "Gaziyav sample music", cat: "Basic",
	tags: ["offline", "sample"], dur: 12, src: "kadr", url: "./sample/music.m4a", artist: "Gaziyav",
}];
for (const [kind, folder, prefix] of [["sfx", "Sound Effects", "ks-"], ["music", "Music", "km-"]]) {
	for (const r of JSON.parse(fs.readFileSync(path.join(catalog, folder, "library.json"), "utf8"))) {
		if (!r?.file || !r.title || !r.hf || r.testOnly || !r.artist || !r.source || !/^(CC0 1\.0|CC BY 4\.0)(?: —|$)/.test(r.license)) continue;
		if (r.file.split("/").some(part => !part || part === "." || part === "..")) throw new Error("Invalid public sound path");
		const url = `${DATASET}/${enc(`${folder}/${r.file}`)}`;
		const gain = gains[`${folder}/${r.id}`];
		items.push({
			id: `${prefix}${r.id}`,
			kind,
			name: r.title,
			cat: r.group || "Other",
			tags: [r.tag, r.artist].filter((t) => typeof t === "string" && t),
			dur: Number(r.dur) || 0,
			src: "kadr",
			url,
			...(r.peaks ? { peaks: r.peaks } : {}),
			...(r.top ? { top: r.top } : {}),
			...(r.artist ? { artist: r.artist } : {}),
			...(r.license ? { license: r.license } : {}),
			...(gain ? { gain } : {}),
		});
	}
}
fs.writeFileSync(out, "[\n" + items.map(item => JSON.stringify(item)).join(",\n") + "\n]\n");
console.log(`sound-library: ${items.length} items (${items.filter((i) => i.kind === "music").length} music) → ${out}`);
