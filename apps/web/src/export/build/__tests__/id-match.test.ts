import { expect, test } from "bun:test";
import { makeLiteralIdMatcher } from "../id-match";
const expected=(ids:string[],text:string)=>[...new Set(ids)].filter(x=>text.includes(x));
test("literal matches retain exact input order, duplicates, overlaps, empty and UTF-16 IDs",async()=>{
 const ids=["ab","abc","bc","", "a","ab","💡","\uD83D","💡x","x",".","a-b","ABC"];
 const match=makeLiteralIdMatcher(ids);
 for(const text of ["","abc 💡x.a-bABC","Abc\uD83D","a","bcabc", "foo"])expect(await match(text)).toEqual(expected(ids,text));
});
test("large groups and mixed lengths exactly match includes for all generated canonical strings",async()=>{
 const ids=Array.from({length:1400},(_,i)=>`asset-${i.toString(36).padStart(8,'0')}`).concat(["asset","", "foo", "-0000","💡"]);
 const match=makeLiteralIdMatcher(ids);
 for(let i=0;i<100;i++){const str=JSON.stringify({id:ids[i*13],source:ids[i*11],title:"foo 💡 asset-0000000a"});expect(await match(str)).toEqual(expected(ids,str));}
});
test("large scans propagate cancellation rather than returning a partial match set",async()=>{
 const ids=Array.from({length:1600},(_,i)=>`asset-${i.toString(36).padStart(8,'0')}`);
 const match=makeLiteralIdMatcher(ids,()=>Promise.reject(new DOMException("stop","AbortError")));
 await expect(match("x".repeat(3000))).rejects.toMatchObject({name:"AbortError"});
});
