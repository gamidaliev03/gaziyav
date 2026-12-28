const {test}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),http=require("node:http");
const {validName,verifySite,resolveRequest,byteRange,createStaticServer,listen,sha,collectSite,assertPublishedEditor}=require("./server.cjs");
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"gaziyav-win-static-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const files=[];
  for(const [name,data] of Object.entries({"index.html":"site","editor/index.html":"editor","editor/demo-boot.js":"boot","sw.js":"worker","editor/ort/runtime.wasm":Buffer.from([1,2,3,4,5]),"editor/sample.mp4":Buffer.from([0,1,2,3,4,5,6,7,8,9])})){
    const file=path.join(root,...name.split("/")),content=Buffer.from(data);
    fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,content);
    files.push({name,bytes:content.length,sha256:sha(content)});
  }
  return {root,manifest:{schema:1,files}};
}
test("only compatible exact paths can enter the static allowlist",()=>{
  for(const key of ["editor/_next/static/chunks/a-7~z.js","editor/font.avif","tour/index.html"]) assert(validName(key));
  for(const key of ["../x.js","editor/./a.js","editor//a.js","editor/a.exe","editor/BAD .js","editor/.secret.json","editor/aux.js","editor/NUL.txt","editor/com1.json","editor/x:other.js","/x.js","editor/a\\b.js"]) assert(!validName(key),key);
});
test("verified bytes, case-insensitive collisions and tampering",t=>{
  const {root,manifest}=fixture(t),paths=verifySite(root,manifest);assert.equal(paths.size,6);
  assert.throws(()=>verifySite(root,{...manifest,files:[...manifest.files,{...manifest.files[0],name:"INDEX.html"}]}),/ambiguous/);
  assert.throws(()=>verifySite(root,{...manifest,files:manifest.files.slice(1)}),/Missing browser entry/);
  fs.writeFileSync(path.join(root,"editor/index.html"),"change");
  assert.throws(()=>verifySite(root,manifest),/Damaged bundled asset/);
});
test("a linked directory outside the package is not bundled",t=>{
  const {root,manifest}=fixture(t),outside=fs.mkdtempSync(path.join(os.tmpdir(),"gaziyav-win-outside-"));
  t.after(()=>fs.rmSync(outside,{recursive:true,force:true}));
  fs.writeFileSync(path.join(outside,"other.js"),"outside");
  fs.symlinkSync(outside,path.join(root,"redirected"),"junction");
  assert.throws(()=>verifySite(root,{...manifest,files:[...manifest.files,{name:"redirected/other.js",bytes:7,sha256:sha("outside")}]}),/Unexpected bundled file|escaped its own name/);
});
test("raw static paths and single byte ranges",()=>{
  const files=new Map([["index.html",{}],["editor/index.html",{}],["editor/runtime.wasm",{}]]);
  for(const [raw,key] of [["/","index.html"],["/editor/","editor/index.html"],["/editor/runtime.wasm?v=1","editor/runtime.wasm"]]) assert.equal(resolveRequest(raw,files),key);
  for(const raw of ["/editor","/unknown.txt","/EDITOR/","//editor/","/./editor/","/%2e%2e/index.html","/editor%2fruntime.wasm","/editor/%ZZ.js","/editor/runtime.wasm#x","/editor/runtime.wasm:other"]) assert.equal(resolveRequest(raw,files),null,raw);
  for(const [raw,result] of [["bytes=0-2",{start:0,end:2}],["bytes=4-",{start:4,end:9}],["bytes=-3",{start:7,end:9}],["bytes=-100",{start:0,end:9}],["bytes=9-100",{start:9,end:9}],["bytes=10-",null],["bytes=-0",null],["bytes=2-1",null],["bytes=1-2,3-4",null],["bytes=9999999999999999999999-",null]]) assert.deepEqual(byteRange(raw,10),result);
});
test("actual local HTTP accepts only published data, correct MIME and byte ranges; occupied port fails",async t=>{
  const {root,manifest}=fixture(t);
  const net=require("node:net"), p=await new Promise(resolve=>{const s=net.createServer().listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>resolve(p));});});
  const server=createStaticServer(verifySite(root,manifest),p);await listen(server,p);
  t.after(()=>new Promise(r=>server.close(r)));
  const req=(requestPath,headers={},method="GET")=>new Promise((resolve,reject)=>{
    const req=http.request({hostname:"127.0.0.1",port:p,path:requestPath,headers,method},res=>{const data=[];res.on("data",b=>data.push(b));res.on("end",()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(data)}));});
    req.on("error",reject);req.end();
  });
  const page=await req("/editor/");
  assert.equal(page.status,200);assert.equal(page.body.toString(),"editor");assert.equal(page.headers["x-frame-options"],"DENY");
  const wasm=await req("/editor/ort/runtime.wasm");assert.equal(wasm.headers["content-type"],"application/wasm");assert.equal(wasm.headers["x-content-type-options"],"nosniff");
  const range=await req("/editor/sample.mp4",{Range:"bytes=2-5"});assert.equal(range.status,206);assert.equal(range.headers["content-range"],"bytes 2-5/10");assert.deepEqual([...range.body],[2,3,4,5]);
  const head=await req("/editor/sample.mp4",{},"HEAD");assert.equal(head.headers["content-length"],"10");assert.equal(head.body.length,0);
  assert.equal((await req("/editor/sample.mp4",{Range:"bytes=20-"})).status,416);
  assert.equal((await req("/editor/",{Host:"not-local.test:"+p})).status,403);
  assert.equal((await req("/editor/",{},"POST")).status,405);
  assert.equal((await req("/api/nonexistent")).status,404);
  assert.equal((await req("/sw.js")).status,410);
  const second=createStaticServer(verifySite(root,manifest),p);await assert.rejects(listen(second,p),{code:"EADDRINUSE"});
});

test("packager ignores only root Pages metadata and rejects test-provider HTML",t=>{
  const {root}=fixture(t);
  fs.mkdirSync(path.join(root,".git"));fs.writeFileSync(path.join(root,".git","config"),"not a public asset");
  fs.writeFileSync(path.join(root,".nojekyll"),"");
  assert.equal(collectSite(root).length,6);
  assert.throws(()=>assertPublishedEditor(root),/Expected the published browser site/);
  const editor=path.join(root,"editor/index.html");
  const html=s=>`<meta http-equiv="Content-Security-Policy" content="object-src 'none'; frame-src 'none'; connect-src 'self'${s}">`;
  fs.writeFileSync(editor,html(" http://127.0.0.1:10000"));assert.throws(()=>assertPublishedEditor(root),/test provider/);
  fs.writeFileSync(editor,html(" https://api.wavespeed.ai"));assert.doesNotThrow(()=>assertPublishedEditor(root));
  fs.writeFileSync(path.join(root,"private.env"),"not a public asset");assert.throws(()=>collectSite(root),/Unsupported/);
});
