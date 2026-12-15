// The same pinned WebAssembly runtime for the Mac bundle and the static editor.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const web = resolve(dirname(fileURLToPath(import.meta.url)),"..");
const name = "ort-wasm-simd-threaded.jsep.";
const from = [web,resolve(web,"../..")].map(dir => resolve(dir,"node_modules/@huggingface/transformers/dist"))
	.find(dir => existsSync(resolve(dir,name+"wasm")));
if (!from) throw Error("Install @huggingface/transformers before building Gaziyav.");
const out = resolve(web,"public/ort");
mkdirSync(out,{recursive:true});
for (const ext of ["mjs","wasm"]) copyFileSync(resolve(from,name+ext),resolve(out,name+ext));

copyFileSync(resolve(web,"scripts/web-demo/coast/h3-sample.mp4"),resolve(web,"public/studio/h3-sample.mp4"));
