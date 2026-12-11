import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
const root="/Users/comp/Development/gaziyav-review-117/ai-layout120";
const require=createRequire(root+"/package.json");
const {ESLint}=require("eslint");
const eslint=new ESLint({cwd:root});
const files=["apps/web/src/cloud/components/video-composer.tsx","apps/web/src/generate/components/generate-view.tsx","apps/web/src/generate/components/tool-layout.tsx"];
const results=[];
for(const file of files){
 const base=execFileSync("git",["-C",root,"show","b637cb9774fb036fb79e0f6da2ec1dcb9af77248:"+file],{encoding:"utf8"});
 const [before]=await eslint.lintText(base,{filePath:root+"/"+file});
 const [after]=await eslint.lintText(fs.readFileSync(root+"/"+file,"utf8"),{filePath:root+"/"+file});
 const current=fs.readFileSync(root+"/"+file,"utf8");
 // React compiler diagnostics embed shifted source locations. Compare the diagnostic prose, exact source line and column instead.
 const fingerprint=(m,source)=>JSON.stringify([m.ruleId,m.severity,m.message.split("\n\n"+root)[0],source.split("\n")[m.line-1]?.trim(),m.column]);
 const remaining=before.messages.map(m=>fingerprint(m,base));
 const added=after.messages.filter(m=>{const at=remaining.indexOf(fingerprint(m,current));if(at<0)return true;remaining.splice(at,1);return false});
 results.push({file,before:{errors:before.errorCount,warnings:before.warningCount},after:{errors:after.errorCount,warnings:after.warningCount},added});
}
fs.writeFileSync("/tmp/gaziyav-ai-layout120-lint-comparison.json",JSON.stringify(results,null,2)+"\n");
console.log(JSON.stringify(results,null,2));
if(results.some(r=>r.added.length))process.exitCode=1;
