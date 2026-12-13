#!/usr/bin/env bun
// Reuse Dept02/04's real production host/WASM/CSS; extend only fixture controls,
// localhost API responses and the bounded layout probes.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const repo =
	process.env.GAZIYAV_REPO_ROOT ||
	path.resolve(import.meta.dir, "../../../../..");
let source = fs.readFileSync(
	path.join(
		repo,
		"docs/quality/2026-12-review/evidence/dept02/qa-tools-browser.mjs",
	),
	"utf8",
);
const replace = (needle, replacement) => {
	if (!source.includes(needle))
		throw new Error("Actual host changed: " + needle.slice(0, 90));
	source = source.replace(needle, replacement);
};
const marker =
	"\t// =========================================================================\n\t// PROBE 1 (RISK #8)";
const start = source.indexOf(marker),
	end = source.lastIndexOf("\n} finally {");
if (start < 0 || end < 0) throw new Error("Actual host probe markers changed");
source =
	source.slice(0, start) +
	fs.readFileSync(new URL("./probes.mjs", import.meta.url), "utf8") +
	source.slice(end);
replace(
	'const WASM_DIR = path.join(REPO_ROOT, "rust/wasm/pkg");',
	'const WASM_DIR = fs.existsSync(path.join(REPO_ROOT,"rust/wasm/pkg/opencut_wasm_bg.wasm")) ? path.join(REPO_ROOT,"rust/wasm/pkg") : path.join(REPO_ROOT,"node_modules/opencut-wasm");',
);
replace(
	"const modalFalList = modalTableModels();",
	[
		'const { wsCatalog } = await import(path.join(WEB_ROOT,"src/wavespeed/gen-catalog.ts"));',
		'const { wsRate, wsLimits } = await import(path.join(WEB_ROOT,"src/wavespeed/schema.ts"));',
		'const qaVideoModels = wsCatalog("wavespeed").filter(m=>m.kind==="video").map(m=>({id:m.id,kind:m.kind,api:m.api,title:m.title,maker:m.maker,usd:wsRate(m),mode:m.mode,fields:m.fields,unit:m.unit,limits:wsLimits(m)}));',
		"const modalFalList = modalTableModels();",
	].join("\n"),
);
replace(
	'import { useGenerateStore } from "@/generate/run";',
	'import { useGenerateStore } from "@/generate/run";\nimport { PointView } from "@/cloud/components/point-view";\nimport { LayoutControls } from ' +
		JSON.stringify(path.join(import.meta.dir, "controls.tsx")) +
		";",
);
replace("type ViewId =\n", 'type ViewId =\n\t| "ai-video"\n');
replace("const winKey =\n", 'const winKey = view === "ai-video" ? "video" :\n');
replace(
	'{view === "voice-audio" && (',
	'{view === "ai-video" && (<div className="flex min-h-0 flex-1 flex-col" data-surface="ai-video"><PointView kind="video" /></div>)}\n{view === "voice-audio" && (',
);
replace("<TooltipProvider>", "<TooltipProvider><LayoutControls />");
replace(
	'useAiWindows.setState({ open: opts.windowedVoice ? ["voice"] : [] });',
	[
		'if(opts.view==="ai-video") usePoint.setState({status:{...usePoint.getState().status!,backend:"wavespeed",name:"WaveSpeed"},video:{mode:"text",models:{}}});',
		'useAiWindows.setState({ open: opts.windowedVoice ? ["voice"] : [] });',
	].join("\n"),
);
replace(
	"const p = url.pathname;",
	[
		"const p = url.pathname;",
		'if(p==="/api/cloud/models/video"){const mode=url.searchParams.get("mode");return Response.json({models:qaVideoModels.filter(m=>!mode||mode==="all"||m.mode===mode),service:"wavespeed"});}',
		'if(p==="/api/cloud/estimate"||p==="/api/cloud/estimate-variant"){const body=await request.json();apiLog.push({endpoint:p,body});return Response.json({cost:0.04,exact:true,account:"layout120-local-fixture"});}',
		"// Fail closed before generation/upload. This fixture only edits UI.",
		'if(request.method!=="GET"&&(p.startsWith("/api/cloud/")||p.startsWith("/api/studio/jobs/"))){apiLog.push({endpoint:p,blocked:true});return Response.json({error:"Generation is disabled in this isolated layout fixture",refused:true});}',
	].join("\n"),
);
replace(
	'backend: "modal",\n\t\t\t\tname: "Modal",',
	'backend: "wavespeed",\n\t\t\t\tname: "WaveSpeed",',
);
const temporary = fs.mkdtempSync(
	path.join(os.tmpdir(), "gaziyav-ai-layout120-host-"),
);
const entry = path.join(temporary, "host.mjs");
fs.writeFileSync(entry, source);
try {
	const output = spawnSync(process.execPath, [entry], {
		stdio: "inherit",
		env: {
			...process.env,
			GAZIYAV_REPO_ROOT: repo,
			GAZIYAV_QA_EVIDENCE:
				process.env.GAZIYAV_QA_EVIDENCE || "/tmp/gaziyav-ai-layout120",
		},
	});
	if (output.error) throw output.error;
	process.exitCode = output.status ?? 1;
} finally {
	fs.rmSync(temporary, { recursive: true, force: true });
}
