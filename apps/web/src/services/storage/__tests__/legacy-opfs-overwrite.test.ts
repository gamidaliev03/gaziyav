import { expect, test } from "bun:test";
import path from "node:path";

/** Run against the real adapter and writer in a child process: the worker-backed
 * branch caches its Worker, so a fake browser must not leak into other tests. */
test("non-atomic media replacement never truncates an old file; new and atomic writes still work", () => {
	const adapter = path.resolve(import.meta.dir, "../opfs-adapter.ts");
	const program = `
import { OPFSAdapter } from ${JSON.stringify(adapter)};
const files = new Map();
let atomic = false, fail = false, workerWrites = 0, atomicWrites = 0, aborts = 0;
const byName = (name,text) => new File([text],name);
const directory = {
 async getFileHandle(name, opts) {
  if(!files.has(name)) {
   if(!opts?.create) throw new DOMException("Not found","NotFoundError");
   files.set(name, byName(name,""));
  }
  const handle = {name, getFile:async()=>files.get(name)};
  if(atomic) handle.createWritable=async()=>{
   let pending;
   return {
    async write(value){atomicWrites++; pending=value;if(fail)throw Error("atomic write interrupted");},
    async close(){files.set(name,new File([pending],name));},
    async abort(){aborts++;}
   };
  };
  return handle;
 }
};
globalThis.navigator={storage:{getDirectory:async()=>({getDirectoryHandle:async()=>directory})}};
globalThis.Worker=class {
 onmessage;
 postMessage({id,name,parts}){
  // Model the old Safari sync access handle: truncate first, then write.
  workerWrites++;
  files.set(name,byName(name,""));
  if(fail) {
   files.set(name,byName(name,"partial"));
   queueMicrotask(()=>this.onmessage({data:{id,ok:false,message:"legacy worker interrupted"}}));
  } else {
   files.set(name,new File(parts,name));
   queueMicrotask(()=>this.onmessage({data:{id,ok:true}}));
  }
 }
};
const fs=new OPFSAdapter("synthetic");
const save=(name,text)=>fs.set({key:name,value:byName(name,text)});
const read=async name=>(await fs.get(name))?.text();
const trace={};
files.set("old",byName("old","camera original"));
fail=true;
try{await save("old","proxy")}catch(e){trace.legacyError=String(e);}
trace.old=await read("old");trace.oldWorkerWrites=workerWrites;
fail=false;
files.set("empty",byName("empty",""));
await save("empty","recovered");
await save("new","imported");
trace.empty=await read("empty");trace.fresh=await read("new");trace.legacyWrites=workerWrites-trace.oldWorkerWrites;
atomic=true;
await save("old","atomic copy");
trace.atomicCopy=await read("old");
fail=true;
try{await save("old","bad copy")}catch(e){trace.atomicFailure=String(e);}
trace.afterAbort=await read("old");trace.atomicWrites=atomicWrites;trace.aborts=aborts;
console.log(JSON.stringify(trace));`;
	const run = Bun.spawnSync([process.execPath, "-e", program], { stdout: "pipe", stderr: "pipe" });
	expect(run.exitCode, run.stderr.toString()).toBe(0);
	const trace = JSON.parse(run.stdout.toString());
	expect(trace.old).toBe("camera original");
	expect(trace.oldWorkerWrites).toBe(0);
	expect(trace.legacyError).toContain("safely replace");
	expect(trace.empty).toBe("recovered");
	expect(trace.fresh).toBe("imported");
	expect(trace.legacyWrites).toBe(2);
	expect(trace.atomicCopy).toBe("atomic copy");
	expect(trace.afterAbort).toBe("atomic copy");
	expect(trace.atomicWrites).toBe(2);
	expect(trace.aborts).toBe(1);
});
