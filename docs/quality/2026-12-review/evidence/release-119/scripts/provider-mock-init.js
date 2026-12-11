(() => {
const original = globalThis.fetch.bind(globalThis);
const log = globalThis.__qaProviderMock = {active:true,mode:"native UI / provider status mocked / AI writes blocked",requests:[],blocked:[]};
const json = (body,status=200) => new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json"}});
globalThis.fetch = async (input,init) => {
 const req = input instanceof Request ? input : null;
 const url = new URL(req ? req.url : String(input),location.href);
 const method = String(init?.method || req?.method || "GET").toUpperCase();
 if(url.origin===location.origin && url.pathname.startsWith("/api/")){
  log.requests.push({path:url.pathname,method});
  if(url.pathname==="/api/cloud/status") return json({configured:true,connected:true,backend:"wavespeed",name:"WaveSpeed",account:"isolated-native-qa",balances:{wavespeed:null,kie:null}});
  if(url.pathname==="/api/fal/status") {const r=await original(input,init);const b=await r.json();return json({...b,key:true,modal:true,backend:"modal",hint:"isolated-native-qa"});}
  if(url.pathname==="/api/cloud/estimate" || url.pathname==="/api/cloud/estimate-variant") return json({cost:0.05,exact:false,account:"isolated-native-qa"});
  if(url.pathname!=="/api/studio/upload" && method!=="GET" && method!=="HEAD" && /^\/api\/(cloud|fal|studio)\//.test(url.pathname)) {
   log.blocked.push({path:url.pathname,method});
   return json({error:"Isolated UI QA: AI execution is disabled."},503);
  }
 }
 return original(input,init);
};
})();