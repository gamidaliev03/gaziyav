import { expect, test } from "bun:test";
import { VideoCache } from "../service";

test("closing a project drops prior media revision bookkeeping without reviving an old request",()=>{
 const cache=new VideoCache();
 const f=cache as unknown as {
  generations:Map<string,number>; mediaRevisions:Map<string,number>;
  snapshotRevision(key:string):unknown;isRevisionStale(key:string,snap:unknown):boolean;
 };
 const before=f.snapshotRevision("same-id");
 for(let i=0;i<1000;i++)cache.clearVideo({mediaId:"synthetic-"+i});
 cache.clearVideo({mediaId:"same-id"});
 expect(f.generations.size).toBeGreaterThan(1000);
 expect(f.mediaRevisions.size).toBeGreaterThan(1000);
 cache.clearAll();
 expect(f.generations.size).toBe(0);expect(f.mediaRevisions.size).toBe(0);
 expect(f.isRevisionStale("same-id",before)).toBe(true);
 const current=f.snapshotRevision("same-id");
 expect(f.isRevisionStale("same-id",current)).toBe(false);
 cache.clearVideo({mediaId:"same-id"});
 expect(f.isRevisionStale("same-id",current)).toBe(true);
});
