const {test}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),crypto=require("node:crypto");
const {expectedFrames,decodeExport}=require("./export-verify.cjs"),{writeShaSidecar}=require("./sha-sidecar.cjs");
const {execFileSync}=require("node:child_process");
function scratch(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"gaziyav-export-gate-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root;
}
test("exact frame count includes a partial last frame, including NTSC",()=>{
  assert.equal(expectedFrames({durationTicks:120000,ticksPerSecond:120000,numerator:30,denominator:1}),30);
  assert.equal(expectedFrames({durationTicks:1200001,ticksPerSecond:120000,numerator:30,denominator:1}),301);
  assert.equal(expectedFrames({durationTicks:1200000,ticksPerSecond:120000,numerator:30000,denominator:1001}),300);
  assert.throws(()=>expectedFrames({durationTicks:0,ticksPerSecond:120000,numerator:30,denominator:1}));
});
test("SHA-256 sidecar has canonical LF bytes and refuses to silently overwrite",async t=>{
  const file=path.join(scratch(t),"Gaziyav-1.0.127-Windows-x64-portable.zip"),data=Buffer.from([0,255,1,7,10,13]);
  fs.writeFileSync(file,data);const hash=crypto.createHash("sha256").update(data).digest("hex");
  assert.equal(await writeShaSidecar(file),hash);
  assert.deepEqual(fs.readFileSync(file+".sha256"),Buffer.from(hash+"  "+path.basename(file)+"\n","ascii"));
  await assert.rejects(writeShaSidecar(file),{code:"EEXIST"});
});
test("Windows PowerShell 5.1 Save As watcher stays ASCII and its localized title allowlist remains exact",()=>{
  const source=fs.readFileSync(path.join(__dirname,"save-dialog.ps1"));
  assert(source.every(byte=>byte<128),"BOM-less PowerShell 5.1 reads source as ANSI: all script bytes must be ASCII");
  const match=source.toString("ascii").match(/\.Name -notmatch '([^']+)'/);
  assert(match,"native chooser title allowlist present");
  const allowed=new RegExp(match[1],"i");
  for(const title of ["Save As","Save","\u0421\u043e\u0445\u0440\u0430\u043d\u0435\u043d\u0438\u0435","\u0421\u043e\u0445\u0440\u0430\u043d\u0438\u0442\u044c \u043a\u0430\u043a"])assert(allowed.test(title),title);
  for(const title of ["Save changes?","Save As warning","Open","Confirm Save As","\u0421\u043e\u0445\u0440\u0430\u043d\u0438\u0442\u044c?",""])assert(!allowed.test(title),title);
});
test("classic Windows PowerShell parses the native chooser script without running it",{skip:process.platform!=="win32"},()=>{
  execFileSync("powershell.exe",["-NoProfile","-NonInteractive","-Command","$tokens=$null; $errors=$null; [void][System.Management.Automation.Language.Parser]::ParseFile($env:GAZIYAV_SAVE_DIALOG_SCRIPT,[ref]$tokens,[ref]$errors); if($errors.Count -gt 0){$errors|Out-String|Write-Error;exit 1}"],{
    env:{...process.env,GAZIYAV_SAVE_DIALOG_SCRIPT:path.join(__dirname,"save-dialog.ps1")},windowsHide:true,timeout:15000,
  });
});
test("Windows portable uses only the local chooser feature switch, never OPFS or a test-only export path",()=>{
  const source=fs.readFileSync(path.join(__dirname,"main.cjs"),"utf8");
  const features=[...source.matchAll(/disableBlinkFeatures:\s*"([^"]+)"/g)].map(match=>match[1]);
  assert.deepEqual(features,["FileSystemAccessLocal"]);
  const smoke=fs.readFileSync(path.join(__dirname,"smoke.mjs"),"utf8");
  assert(!smoke.includes("--disable-blink-features"),"exercise the normal packaged runtime, not a special CI feature switch");
  assert(smoke.includes("settings.picker===false")&&smoke.includes("result.toDisk===false"),"actual ordinary download path is required");
});
const ffmpeg=process.env.GAZIYAV_CI_FFMPEG,ffprobe=process.env.GAZIYAV_CI_FFPROBE;
test("real independent MP4 verification accepts a generated test card and rejects an incorrect count or truncated file",{skip:!ffmpeg||!ffprobe},t=>{
  const root=scratch(t),file=path.join(root,"card.mp4");
  // Synthetic colour and diagnostic tone only; this test does not use any user's media or provider.
  execFileSync(ffmpeg,["-nostdin","-v","error","-f","lavfi","-i","color=c=blue:s=320x180:r=10:d=1","-f","lavfi","-i","sine=f=220:sample_rate=48000:d=1","-c:v","libx264","-pix_fmt","yuv420p","-c:a","aac","-shortest","-movflags","+faststart",file],{timeout:60000,windowsHide:true});
  const expected={durationTicks:120000,ticksPerSecond:120000,numerator:10,denominator:1,width:320,height:180};
  const proof=decodeExport({file,ffprobe,ffmpeg,expected});
  assert.equal(proof.video.decodedFrames,10);assert.equal(proof.audio.codec,"aac");assert(proof.fullDecode);
  assert.throws(()=>decodeExport({file,ffprobe,ffmpeg,expected:{...expected,durationTicks:108000}}),/frame count/);
  fs.truncateSync(file,Math.floor(fs.statSync(file).size/2));
  assert.throws(()=>decodeExport({file,ffprobe,ffmpeg,expected}));
});
