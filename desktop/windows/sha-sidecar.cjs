// A platform-independent GNU shasum-compatible sidecar: ASCII, two spaces, file basename and a single LF.
const fs=require("node:fs"),crypto=require("node:crypto"),path=require("node:path");
async function writeShaSidecar(file){
  const sha=crypto.createHash("sha256");
  for await(const chunk of fs.createReadStream(file)) sha.update(chunk);
  const basename=path.basename(file);
  if(!/^[A-Za-z0-9_.-]+$/.test(basename)) throw Error("Unsafe archive filename");
  const hex=sha.digest("hex");
  fs.writeFileSync(file+".sha256",hex+"  "+basename+"\n",{encoding:"ascii",flag:"wx"});
  return hex;
}
if(require.main===module) writeShaSidecar(process.argv[2]).then(console.log).catch(error=>{console.error(error);process.exitCode=1;});
module.exports={writeShaSidecar};
