// Assemble Windows x64 portable folder from an official, pinned Electron distribution and an exact Pages checkout.
// Usage: node package.cjs <electron-dist> <pages-tree> <new-output-dir> <version> <source-sha> <pages-sha>
const fs=require("node:fs"),path=require("node:path"),{collectSite,verifySite,assertPublishedEditor}=require("./server.cjs");
const [runtime,siteArg,out,version,sourceCommit,pagesCommit]=process.argv.slice(2);
if(!runtime||!siteArg||!out||!/^\d+\.\d+\.\d+$/.test(version??"")||![sourceCommit,pagesCommit].every(x=>/^[a-f0-9]{40}$/.test(x??""))) throw Error("Explicit runtime, site, new output, version and immutable Git commit IDs required");
const site=fs.realpathSync(siteArg),dest=path.resolve(out),dist=fs.realpathSync(runtime);
if(fs.existsSync(dest)||[site,dist].some(dir=>dest.startsWith(dir+path.sep)||dest===dir)) throw Error("Choose a new output directory outside the inputs.");
if(!fs.existsSync(path.join(dist,"electron.exe"))) throw Error("Expected the Windows Electron x64 distribution.");
// The runtime is copied unchanged except for its launcher filename; preserve Electron and Chromium notices.
const runtimeExe=fs.readFileSync(path.join(dist,"electron.exe"));
const pe=runtimeExe.readUInt32LE(0x3c);
if(runtimeExe.toString("ascii",0,2)!=="MZ"||runtimeExe.toString("ascii",pe,pe+4)!=="PE\0\0"||runtimeExe.readUInt16LE(pe+4)!==0x8664) throw Error("Electron launcher is not a Windows x86-64 PE executable.");
const runtimePackage=require(path.join(__dirname,"..","package.json"));
if(runtimePackage.version!==version) throw Error("Version differs from this source revision: "+runtimePackage.version);
const pinned="44.9.1";
if(fs.readFileSync(path.join(dist,"version"),"utf8").trim().replace(/^v/,"")!==pinned) throw Error("Expected Electron "+pinned);
const files=collectSite(site);
const manifest={schema:1,version,sourceCommit,pagesCommit,electron:pinned,files};
verifySite(site,manifest);
assertPublishedEditor(site);
fs.mkdirSync(dest);
fs.cpSync(dist,dest,{recursive:true});
fs.renameSync(path.join(dest,"electron.exe"),path.join(dest,"Gaziyav.exe"));
const appDir=path.join(dest,"resources","app");
fs.mkdirSync(appDir,{recursive:true});
for(const name of ["main.cjs","server.cjs"]) fs.copyFileSync(path.join(__dirname,name),path.join(appDir,name));
fs.writeFileSync(path.join(appDir,"package.json"),JSON.stringify({name:"gaziyav-windows",productName:"Gaziyav",version,main:"main.cjs",private:true},null,2));
fs.writeFileSync(path.join(appDir,"site-manifest.json"),JSON.stringify(manifest,null,2));
fs.copyFileSync(path.join(__dirname,"README.md"),path.join(dest,"README-Windows.md"));
fs.copyFileSync(path.join(__dirname,"..","..","LICENSE"),path.join(dest,"GAZIYAV-LICENSE.txt"));
fs.copyFileSync(path.join(__dirname,"..","..","THIRD-PARTY-NOTICES.md"),path.join(dest,"GAZIYAV-THIRD-PARTY-NOTICES.md"));
const bundledSite=path.join(appDir,"site");
for(const {name} of files){const target=path.join(bundledSite,...name.split("/"));fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(site,...name.split("/")),target);}
verifySite(bundledSite,manifest);
console.log(JSON.stringify({version,sourceCommit,pagesCommit,assets:files.length,bytes:files.reduce((n,f)=>n+f.bytes,0),dest},null,2));
