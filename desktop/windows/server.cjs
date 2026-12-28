// The desktop wrapper serves only the verified, packaged browser edition.
// No user media, profile files, API routes or filesystem access are exposed by HTTP.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const HOST = "127.0.0.1";
const PORT = 47931; // Never pick another port/version: IndexedDB & OPFS use the origin as identity.
const TYPES = {
  ".html":"text/html; charset=utf-8", ".js":"text/javascript; charset=utf-8", ".mjs":"text/javascript; charset=utf-8",
  ".css":"text/css; charset=utf-8", ".json":"application/json", ".txt":"text/plain; charset=utf-8",
  ".md":"text/plain; charset=utf-8", ".map":"application/json", ".webmanifest":"application/manifest+json",
  ".wasm":"application/wasm", ".svg":"image/svg+xml", ".png":"image/png", ".jpg":"image/jpeg", ".jpeg":"image/jpeg",
  ".gif":"image/gif", ".webp":"image/webp", ".avif":"image/avif", ".ico":"image/x-icon", ".ttf":"font/ttf",
  ".woff":"font/woff", ".woff2":"font/woff2", ".otf":"font/otf", ".mp4":"video/mp4", ".m4a":"audio/mp4",
  ".wav":"audio/wav", ".mp3":"audio/mpeg", ".ogg":"audio/ogg", ".opus":"audio/ogg", ".pdf":"application/pdf",
};
const sha = data => crypto.createHash("sha256").update(data).digest("hex");
const isWindowsSegment = s => /^[A-Za-z0-9_.~-]+$/.test(s) && !s.startsWith(".") && !s.endsWith(".") &&
  !/^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\.|$)/i.test(s);

function validName(name) {
  return typeof name === "string" && name.split("/").every(isWindowsSegment) && Object.hasOwn(TYPES,path.extname(name));
}

function assertPlainFile(root, key) {
  if (!validName(key)) throw Error("Invalid bundled path: " + key);
  let p = root;
  const parts = key.split("/");
  for (let i=0;i<parts.length;i++) {
    p=path.join(p,parts[i]);
    const st=fs.lstatSync(p);
    if (st.isSymbolicLink() || !(i === parts.length-1 ? st.isFile() : st.isDirectory()))
      throw Error("Unexpected bundled file type: " + key);
  }
  const real=fs.realpathSync(p);
  // Detect symlink/junction/reparse points even if the host's stat did not classify them as symlinks.
  if (path.relative(root,real).split(path.sep).join("/") !== key) throw Error("Bundled path escaped its own name: " + key);
  return real;
}

// This is corruption detection, not proof of the publisher's identity (an attacker who changes both manifest
// and content could also replace the executable). Release SHA-256 covers the whole ZIP separately.
function verifySite(root, manifest) {
  const clean=fs.realpathSync(root);
  if (fs.lstatSync(root).isSymbolicLink() || !fs.statSync(clean).isDirectory()) throw Error("Invalid packaged site directory");
  if (manifest.schema!==1 || !Array.isArray(manifest.files)) throw Error("Invalid asset manifest");
  const paths=new Map(), insensitive=new Set();
  for (const entry of manifest.files) {
    const {name,bytes,sha256}=entry;
    if (!validName(name) || insensitive.has(name.toLowerCase()) ||
        !Number.isSafeInteger(bytes) || bytes<0 || !/^[a-f0-9]{64}$/.test(sha256))
      throw Error("Invalid or ambiguous asset in manifest: " + name);
    const file=assertPlainFile(clean,name);
    const content=fs.readFileSync(file);
    if (content.length!==bytes || sha(content)!==sha256) throw Error("Damaged bundled asset: " + name);
    paths.set(name,{file,bytes});
    insensitive.add(name.toLowerCase());
  }
  for (const name of ["index.html","editor/index.html","editor/demo-boot.js","sw.js"]) {
    if (!paths.has(name)) throw Error("Missing browser entry point: " + name);
  }
  return paths;
}

function collectSite(site) {
  site=fs.realpathSync(site);
  const files=[],seen=new Set();
  function collect(dir,rel=""){
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      if(!rel&&(entry.name===".git"||entry.name===".nojekyll")) continue; // Pages checkout metadata, never served.
      const key=rel+entry.name;
      if(entry.isSymbolicLink()) throw Error("Unexpected site symlink: "+key);
      if(entry.isDirectory()){collect(path.join(dir,entry.name),key+"/");continue;}
      if(!entry.isFile()||!validName(key)||seen.has(key.toLowerCase())) throw Error("Unsupported/ambiguous Windows site asset: "+key);
      seen.add(key.toLowerCase());
      const content=fs.readFileSync(path.join(dir,entry.name));
      files.push({name:key,bytes:content.length,sha256:sha(content)});
    }
  }
  collect(site);files.sort((a,b)=>a.name.localeCompare(b.name,"en"));
  return files;
}
function assertPublishedEditor(site) {
  const entry=fs.readFileSync(path.join(site,"editor/index.html"),"utf8");
  const csp=entry.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1];
  if (!csp || /https?:\/\/(localhost|127\.0\.0\.1)(?::|\/|\s|$)/i.test(csp) ||
      !csp.includes("object-src 'none'") || !csp.includes("frame-src 'none'")) throw Error("Expected the published browser site without the test provider.");
}

function resolveRequest(raw, known) {
  // Parse the raw origin-form target, not URL's normalized pathname (which erases traversal evidence).
  if (typeof raw!=="string" || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("#")) return null;
  let pathname;
  try {
    const encoded=raw.split("?",1)[0];
    if (/%(?:2f|5c)/i.test(encoded)) return null;
    pathname=decodeURIComponent(encoded);
  } catch { return null; }
  if (pathname==="/") return "index.html";
  const name=pathname.slice(1);
  const stem=name.endsWith("/") ? name.slice(0,-1) : name;
  if (!stem.split("/").every(isWindowsSegment)) return null;
  if (name.endsWith("/")) return known.has(name+"index.html") ? name+"index.html" : null;
  return known.has(name) ? name : null;
}

function byteRange(raw,size) {
  if (raw===undefined) return undefined;
  const m=/^bytes=(\d*)-(\d*)$/.exec(raw);
  if (!m || (!m[1]&&!m[2]) || size===0) return null;
  const n=s=>s ? Number(s) : undefined;
  const start=n(m[1]),end=n(m[2]);
  if ([start,end].some(v=>v!==undefined&&!Number.isSafeInteger(v))) return null;
  if (start===undefined) return end>0 ? {start:Math.max(0,size-end),end:size-1} : null;
  if (start>=size || (end!==undefined&&start>end)) return null;
  return {start,end:end===undefined?size-1:Math.min(size-1,end)};
}

function createStaticServer(known, port=PORT) {
  return http.createServer({maxHeaderSize: 16384}, (req,res)=>{
    const headers={"X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Referrer-Policy":"no-referrer","Cache-Control":"no-store"};
    // Exact Host prevents DNS rebinding; there is no CORS and no mutating endpoint.
    if (req.headers.host!==HOST+":"+port) return res.writeHead(403,headers).end();
    if (req.method!=="GET" && req.method!=="HEAD") return res.writeHead(405,{...headers,Allow:"GET, HEAD"}).end();
    const key=resolveRequest(req.url,known);
    if(!key) return res.writeHead(404,headers).end();
    // The browser's worker is redundant in a locally packaged app and could keep a previous version alive.
    // Its registration in demo-boot.js already handles failure. We never clear IndexedDB, OPFS or model caches.
    if (key==="sw.js") return res.writeHead(410,headers).end();
    const {file,bytes}=known.get(key);
    const range=byteRange(req.headers.range,bytes);
    const base={...headers,"Content-Type":TYPES[path.extname(key)],"Accept-Ranges":"bytes"};
    if (range===null) return res.writeHead(416,{...base,"Content-Range":"bytes */"+bytes}).end();
    const length=range ? range.end-range.start+1 : bytes;
    res.writeHead(range?206:200,{...base,"Content-Length":length,...(range?{"Content-Range":"bytes "+range.start+"-"+range.end+"/"+bytes}:{})});
    if(req.method==="HEAD"||length===0) return res.end();
    const stream=fs.createReadStream(file,range??{});
    stream.on("error",()=>res.destroy());
    res.on("close",()=>stream.destroy());
    stream.pipe(res);
  });
}
async function listen(server, port=PORT) {
  await new Promise((resolve,reject)=>{
    server.once("error",reject);server.listen(port,HOST,()=>{server.off("error",reject);resolve();});
  });
}
module.exports={HOST,PORT,TYPES,validName,verifySite,resolveRequest,byteRange,createStaticServer,listen,sha,collectSite,assertPublishedEditor};
