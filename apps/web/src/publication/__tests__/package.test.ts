import { expect, test } from "bun:test";
import type { SceneTracks } from "@/timeline";
import { coverSize, publicationSeed, publicationZip } from "../package";

test("publication seeds use only visible title text in scene order, never file names", () => {
	const text = (content: string, startTime: number, hidden = false) => ({
		type: "text", startTime, name:"/tmp/private.mov", duration: 5, params:{content},hidden,
	});
	const group = {
		overlay:[
			{ type: "text", hidden: false, elements:[text("Пляж",20),text(" Вечер\nу моря ",1),text("secret",3,true),text("Пляж",27)] },
			{ type: "text", hidden: true, elements:[text("not shared",0)] },
			{ type: "video", hidden:false, elements:[text("private",0)] },
		],
	} as unknown as SceneTracks;
	expect(publicationSeed(group)).toBe("Вечер у моря\n\nПляж");
	expect(publicationSeed()).toBe("");
});
test("the cover keeps the source ratio and never upscales", () => {
	expect(coverSize({width: 1920,height:1080})).toEqual({width:1920,height:1080});
	expect(coverSize({width:2160,height:3840})).toEqual({width:1080,height:1920});
	expect(coverSize({width:640,height:480})).toEqual({width:640,height:480});
});
test("the store-only ZIP includes UTF-8 text, two CRC protected payloads and a directory", () => {
	const source = new TextEncoder().encode("123456789");
	const bytes = publicationZip(source, "  Закат 🌊  ");
	const v = new DataView(bytes);
	expect(v.getUint32(0,true)).toBe(0x04034b50);
	expect(v.getUint32(14,true)).toBe(0xcbf43926);
	expect(v.getUint32(bytes.byteLength - 22,true)).toBe(0x06054b50);
	expect(v.getUint16(bytes.byteLength - 12,true)).toBe(2);
	const central = v.getUint32(bytes.byteLength - 6,true);
	expect(v.getUint32(central,true)).toBe(0x02014b50);
	const text = new TextDecoder().decode(bytes);
	expect(text).toContain("cover.png123456789");
	expect(text).toContain("post.txtЗакат 🌊\n");
	expect(() => publicationZip(new Uint8Array(),"a")).toThrow();
});
