import { expect, test } from "bun:test";
import { decodeEntry, decodeHead, encodeEntry, type EntryHead } from "../entry";
import { KEY_VERSION } from "../key";
const packets=[{key:true,data:new Uint8Array([1,2,3]),timestamp:0,duration:1/30}];
for(const kind of ["video","audio"] as const)test(`current ${kind} cache entry round-trips instead of being silently rejected`,()=>{
 const head:EntryHead={v:KEY_VERSION,kind,key:"0".repeat(64),codec:kind==="video"?"avc1.640028":"mp4a.40.2",description:"AA==",made:1,...(kind==="video"?{width:16,height:16,frames:1}:{sampleRate:48000,channels:2,samples:1600})};
 const packed=encodeEntry(head,packets);expect(decodeHead(packed)?.head).toEqual(head);const result=decodeEntry(packed);expect(result?.head).toEqual(head);expect(result?.packets[0]?.data).toEqual(packets[0].data);expect(decodeEntry(packed.subarray(0,-1))).toBeNull();
 const unknown=encodeEntry({...head,v:3 as EntryHead["v"]},packets);expect(decodeEntry(unknown)).toBeNull();
});
