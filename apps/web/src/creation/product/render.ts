import { AudioBufferSource, BufferTarget, CanvasSource, getFirstEncodableAudioCodec, getFirstEncodableVideoCodec, Mp4OutputFormat, Output, WebMOutputFormat } from "mediabunny";
import { cutoutLocal } from "@/web/local/cutout";
import type { Update } from "../generation";
import type { Shot } from "../models";
import { framePainter } from "./set";

const fps = 24;
const sampleRate = 48000;

function sonicLogo(seconds:number,codec:string) {
	// The last chord has faded by this point. Leave room for AAC priming and
	// a final packet so the audio track never extends the last video frame.
	const padding = codec==="aac" ? 4096 : codec==="opus" ? 960 : 0;
	const length=sampleRate*seconds-padding;
	const track = new AudioBuffer({length,numberOfChannels:2,sampleRate});
	const tau=2*Math.PI;
	const wave = (hz:number,s:number) => Math.sin(hz*s*tau);
	for(let ch=0; ch<2;ch++) {
		const samples=track.getChannelData(ch);
		for(let i=0;i<samples.length;i++) {
			const t=i/sampleRate;
			const lead=t-.06;
			const sweep = wave(110+12*t,t)*Math.exp(-((t/seconds-.27)**2)*75);
			let tone = .07*sweep + (lead < 0 ? 0 : .26*Math.sin(tau*(55*lead+4*(1-Math.exp(-lead*22))))*Math.exp(-lead*3));
			for(const [offset,hz] of [[.44,146.83],[.5,220],[.54,329.63],[.61,440]]) {
				const x=t-seconds*offset-ch*.006;
				if(x<=0) continue;
				tone+=.13*(wave(hz,x)+.24*wave(hz*2.007,x))*Math.min(1,x*60)*Math.exp(-x*2.2);
			}
			samples[i]=tone*Math.min(1,(samples.length-i)/sampleRate*5);
		}
	}
	return track;
}

export async function productFilm(shot: Shot,signal: AbortSignal,update:Update) {
	const { values } = shot;
	const file=shot.refs.image?.[0]?.file;
	if (!file) throw Error("input");
	const seconds=Number(values.duration);
	if (![4,6,8].includes(seconds)) throw Error("input");
	const [width,height]=values.aspect==="16:9" ? [1280,720] : values.aspect==="9:16" ? [720,1280] : [960,960];
	const bitrate=4_500_000;
	update("Checking video encoder…");
	const codec=await getFirstEncodableVideoCodec(["avc","vp9","vp8"],{width,height,bitrate});
	if (!codec) throw Error("codec");
	const mp4=codec==="avc";
	const audioOptions={sampleRate,numberOfChannels:2,bitrate:128000};
	const audioCodec=values.sound ? await getFirstEncodableAudioCodec(mp4 ? ["aac","opus","pcm-s16"] : ["opus"],audioOptions) : null;
	if (values.sound && !audioCodec) throw Error("audioCodec");
	signal.throwIfAborted();
	const stages = {read:"Opening photo…",model:"Preparing the model…",cut:"Removing background…",encode:"Preparing the set…"};
	const png=await cutoutLocal(file,{signal,progress:(_,phase) => update(stages[phase])});
	signal.throwIfAborted();
	const subject=await createImageBitmap(png);
	const canvas=document.createElement("canvas");
	canvas.width=width; canvas.height=height;
	const target=new BufferTarget();
	const output=new Output({target,format:mp4?new Mp4OutputFormat({fastStart:"in-memory"}):new WebMOutputFormat()});
	try {
		const draw=framePainter(canvas,subject,shot.prompt,String(values.backdrop));
		const source=new CanvasSource(canvas,{codec,bitrate,keyFrameInterval:1});
		output.addVideoTrack(source,{frameRate:fps});
		const audio=audioCodec ? new AudioBufferSource({codec:audioCodec,bitrate:audioOptions.bitrate}) : null;
		if(audio) output.addAudioTrack(audio);
		signal.throwIfAborted();
		await output.start();
		if (audio) {
			update("Recording the soundtrack…");
			await audio.add(sonicLogo(seconds,audioCodec!));audio.close();
		}
		const count=seconds*fps;
		let lastPaint=performance.now();
		for (let i=0;i<count;i++) {
			signal.throwIfAborted();
			draw(i/(count-1));
			await source.add(i/fps,1/fps);
			if (i===0 || performance.now()-lastPaint>55) {
				update("Rendering frames…",(i+1)/count);
				await new Promise<void>(resolve => setTimeout(resolve,0));
				lastPaint=performance.now();
			}
		}
		source.close();
		update("Writing video…");
		signal.throwIfAborted();
		await output.finalize();
		signal.throwIfAborted();
		if (!target.buffer?.byteLength) throw Error("format");
		return new File([target.buffer],"Gaziyav."+(mp4?"mp4":"webm"),{type:mp4?"video/mp4":"video/webm"});
	} catch (error) {
		if (output.state === "started") await output.cancel().catch(() => {});
		throw error;
	} finally {
		subject.close(); canvas.width=canvas.height=1;
	}
}
