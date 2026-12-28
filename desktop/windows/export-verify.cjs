// Independent verification of the real MP4 file written by the Windows UI smoke.
// No browser state or encoder buffer is used as media evidence.
const fs=require("node:fs"),crypto=require("node:crypto"),path=require("node:path");
const {execFileSync}=require("node:child_process");
const assert=require("node:assert/strict");

function expectedFrames({durationTicks,ticksPerSecond,numerator,denominator}){
  for(const n of [durationTicks,ticksPerSecond,numerator,denominator]) assert(Number.isSafeInteger(n)&&n>0,"Positive exact frame arithmetic required");
  const n=BigInt(durationTicks)*BigInt(numerator),d=BigInt(ticksPerSecond)*BigInt(denominator);
  const frames=Number((n+d-1n)/d);
  assert(Number.isSafeInteger(frames)&&frames>0,"Frame count out of range");
  return frames;
}

function decodeExport({file,ffprobe,ffmpeg,expected}){
  assert(path.isAbsolute(file)&&path.isAbsolute(ffprobe)&&path.isAbsolute(ffmpeg),"Explicit local media and tool paths required");
  const total=fs.statSync(file);
  assert(total.isFile()&&total.size>1000,"Actual MP4 file must exist");
  // A file with only a successful promise, a thumbnail or the wrong container is not an export.
  const opts={encoding:"utf8",maxBuffer:8*1024*1024,timeout:120000,windowsHide:true};
  const probeTool=execFileSync(ffprobe,["-version"],opts).split(/\r?\n/)[0];
  const probed=JSON.parse(execFileSync(ffprobe,["-v","error","-count_frames","-show_entries","format=format_name,duration,size:stream=codec_type,codec_name,width,height,duration,nb_read_frames,avg_frame_rate,sample_rate,channels","-of","json",file],opts));
  assert(probed.format?.format_name?.split(",").includes("mp4"),"Output is not an ISO BMFF MP4");
  assert.equal(Number(probed.format.size),total.size,"File was not complete when read");
  const videos=probed.streams.filter(s=>s.codec_type==="video"),audios=probed.streams.filter(s=>s.codec_type==="audio");
  assert.equal(videos.length,1,"Expected exactly one video stream");
  assert.equal(audios.length,1,"Expected the included audio mix");
  const v=videos[0],a=audios[0];
  assert.equal(v.codec_name,"h264","MP4 export must actually be H.264");
  assert.equal(v.width,expected.width,"Encoded width");
  assert.equal(v.height,expected.height,"Encoded height");
  const want=expectedFrames(expected),got=Number(v.nb_read_frames);
  assert.equal(got,want,"Independently decoded frame count differs from the exact timeline duration");
  assert(Number(a.nb_read_frames)>0&&Number(a.sample_rate)>0&&Number(a.channels)>0,"Audio stream must contain decodable samples");
  const fps=expected.numerator/expected.denominator, seconds=expected.durationTicks/expected.ticksPerSecond;
  const [rateN,rateD]=String(v.avg_frame_rate).split("/").map(Number);
  assert(Number.isFinite(rateN/rateD)&&Math.abs(rateN/rateD-fps)<0.01,"Export frame rate differs from project");
  // The audio edit list can be a fraction of a frame shorter than the video; container padding up to 0.1 s is OK.
  assert(Math.abs(Number(probed.format.duration)-seconds)<=Math.max(1/fps,0.1),"Container duration disagrees with timeline");
  // A demuxed header is insufficient: decode the entire picture+sound, with any decode error made fatal.
  execFileSync(ffmpeg,["-nostdin","-v","error","-xerror","-i",file,"-map","0:v:0","-map","0:a:0","-f","null","-"],opts);
  return {sha256:crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),bytes:total.size,probeTool,
    video:{codec:v.codec_name,width:v.width,height:v.height,decodedFrames:got,expectedFrames:want,fps:v.avg_frame_rate},
    audio:{codec:a.codec_name,decodedFrames:Number(a.nb_read_frames),sampleRate:Number(a.sample_rate),channels:Number(a.channels)},duration:Number(probed.format.duration),expectedDuration:seconds,fullDecode:true};
}
module.exports={expectedFrames,decodeExport};
