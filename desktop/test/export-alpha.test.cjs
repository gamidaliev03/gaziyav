const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {execFileSync} = require("node:child_process");
const {startAlphaEncoder} = require("../modules/export-alpha");
const bin = process.env.STUDIO_BIN_DIR;
const ffmpeg = bin && path.join(bin, "ffmpeg");
const probe = bin && path.join(bin, "ffprobe");
const options = {width: 96, height: 64, frames: 6, rate: {numerator: 24000, denominator: 1001}};
const frame = Buffer.alloc(options.width * options.height * 4);
for (let i = 0; i < frame.length; i += 4) {
	frame[i] = 160;
	frame[i + 1] = 60;
	frame[i + 2] = 28;
	frame[i + 3] = [0, 135, 255][Math.floor((i / 4 % options.width) / 32)];
}
const cases = [["prores_4444", false], ["prores_4444xq", false], ["rle", false]];
if (process.env.TEST_ALPHA_HARDWARE === "1") cases.push(["prores_4444", true], ["prores_4444xq", true]);
for (const [codec, hardware] of cases) {
	test(`native ${codec} hardware=${hardware} keeps straight alpha, rational rate and PCM`, {skip: !ffmpeg}, async (t) => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gz-alpha-test-"));
		t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
		const audio = path.join(dir,"mix.wav");
		const out = path.join(dir,"export.part");
		execFileSync(ffmpeg, ["-v","error","-f","lavfi","-i","sine=duration=0.25:sample_rate=48000","-c:a","pcm_s24le",audio]);
		const encoder = startAlphaEncoder(ffmpeg, out, {...options,codec,hardware}, audio);
		try {
			for (let i=0; i<options.frames; i++) await encoder.write(frame);
			await encoder.finish();
		} finally {await encoder.cancel();}
		const {streams} = JSON.parse(execFileSync(probe, ["-v","error","-show_streams","-of","json",out]));
		assert.equal(streams[0].nb_frames, String(options.frames));
		assert.equal(streams[0].r_frame_rate, "24000/1001");
		assert.equal(streams[0].color_primaries, "bt709");
		assert.equal(streams[0].color_transfer, "bt709");
		assert.equal(streams[0].color_space, codec === "rle" ? "gbr" : "bt709");
		assert.equal(streams[1].codec_name, "pcm_s24le");
		const decoded = execFileSync(ffmpeg, ["-v","error","-i",out,"-frames:v","1","-vf","alphaextract","-f","rawvideo","-pix_fmt","gray","-an","pipe:1"]);
		const alpha = [16,48,80].map(x => decoded[x]);
		assert.deepEqual(alpha,[0,135,255]);
		const rgba = execFileSync(ffmpeg, ["-v","error","-i",out,"-frames:v","1","-f","rawvideo","-pix_fmt","rgba","-an","pipe:1"]);
		for (const x of [48, 80]) {
			[160, 60, 28].forEach((value, i) => assert.ok(Math.abs(rgba[x * 4 + i] - value) <= 4));
		}
		const pcm = file => execFileSync(ffmpeg, ["-v","error","-i",file,"-map","0:a","-f","s24le","pipe:1"]);
		assert.deepEqual(pcm(out),pcm(audio));
	});
}

test("native IPC hides unfinished MOV, discards only its own work, and publishes a completed retry", { skip: !ffmpeg }, async (t) => {
	const Module = require("node:module");
	const source = require.resolve("../modules/export-ipc");
	const ipc = new Module(source);
	const handlers = new Map();
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gz-alpha-ipc-"));
	const resourcePath = Object.getOwnPropertyDescriptor(process,"resourcesPath");
	Object.defineProperty(process,"resourcesPath",{value:path.dirname(bin),configurable:true});
	t.after(() => {
		if (resourcePath) Object.defineProperty(process,"resourcesPath",resourcePath);
		else delete process.resourcesPath;
		fs.rmSync(dir, {recursive:true,force:true});
	});
	const electron = {
		app: {getPath: () => dir},
		ipcMain: {handle: (name, fn) => handlers.set(name,fn)},
		session: {defaultSession: {on: () => {}}},
	};
	const load = Module.createRequire(source);
	ipc.require = id => id === "electron" ? electron : load(id);
	ipc._compile(fs.readFileSync(source,"utf8"),source);
	const service = ipc.exports.register({fromApp:()=>true, test:true});
	const invoke = (sender, name, ...args) => handlers.get("studio:export-"+name)({sender:{id:sender}},...args);
	const call = (name,...args) => invoke(1,name,...args);
	const src = await call("file-open");
	const wav = execFileSync(ffmpeg, ["-v","error","-f","lavfi","-i","sine=duration=0.25","-c:a","pcm_s24le","-f","wav","pipe:1"]);
	await call("file-write",src,0,wav);
	const settings = {...options,codec:"rle",hardware:false,audioId:src};
	const where = {folder:dir,filename:"Film.mov"};
	const abandoned = await call("file-open",where);
	await assert.rejects(invoke(2,"alpha-start",abandoned,settings));
	await call("alpha-start",abandoned,settings);
	await call("alpha-write",abandoned,frame);
	for (const cmd of ["file-path","file-save","file-move"]) await assert.rejects(call(cmd,abandoned),/unfinished/);
	await invoke(2,"file-discard",abandoned);
	await call("file-discard",abandoned);
	assert.deepEqual(fs.readFileSync(await call("file-path",src)),wav);
	assert.equal(fs.readdirSync(dir).some(n=>n.endsWith(".gaziyav-part")),false);

	const partial = await call("file-open",where);
	await call("alpha-start",partial,settings);
	await assert.rejects(call("alpha-finish",partial),/missing frames/);
	assert.equal(fs.readdirSync(dir).some(n=>n.endsWith(".gaziyav-part")),false);

	const id = await call("file-open",where);
	await call("alpha-start",id,settings);
	for (let i=0;i<options.frames;i++) await call("alpha-write",id,frame);
	const bytes = await call("alpha-finish",id);
	const out = await call("file-move",id,dir,"Film.mov");
	assert.equal(fs.statSync(out).size,bytes);
	await call("file-discard",src);
	const quit = await call("file-open",where);
	await call("alpha-start",quit,{...settings,audioId:undefined});
	service.quit();
	assert.equal(fs.readdirSync(dir).some(n=>n.endsWith(".gaziyav-part")),false);
	assert.ok(fs.existsSync(out));
});
