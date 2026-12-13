import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const folder = fileURLToPath(new URL("./", import.meta.url));
const source = name => fs.readFileSync(path.join(folder, name), "utf8");

// One portable HTML file. Use the same parser in the editor and the offline worker.
export function buildCheck(output) {
	const worker = execFileSync("bun", ["build", "worker.js", "--target=browser", "--format=iife", "--minify"], { cwd: folder, encoding: "utf8" });
	const script = source("page.js").replace("__WORKER__", () => worker).replace(/<\/script/gi, "<\\/script");
	const hash = crypto.createHash("sha256").update(script).digest("base64");
	const page = source("index.html").replace("__HASH__", "'sha256-" + hash + "'").replace("__CODE__", () => script);
	fs.mkdirSync(path.dirname(output), { recursive: true });
	fs.writeFileSync(output, page);
}
