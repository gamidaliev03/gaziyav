import { describe, expect, test } from "bun:test";
import { isSameColor, resolveTypedColor } from "../color-picker";

// H2-14 / H2-15: a typed hex committed twice (Enter + the blur after it) or committed an unchanged colour
// (empty undo steps), and an unreadable hex ("zzzz") stayed in the field.
describe("colour picker: typed colours", () => {
	test("spellings of one colour are the same colour", () => {
		expect(isSameColor({ a: "FFFFFF", b: "#ffffff" })).toBe(true);
		expect(isSameColor({ a: "fff", b: "FFFFFF" })).toBe(true);
		expect(isSameColor({ a: "FFFFFFFF", b: "ffffff" })).toBe(true);
		expect(isSameColor({ a: "ff000080", b: "FF0000" })).toBe(false);
		expect(isSameColor({ a: "00FF00", b: "00ff01" })).toBe(false);
	});

	test("a new colour is applied (keeping the current opacity)", () => {
		expect(resolveTypedColor({ input: "FF0000", format: "hex", current: "FFFFFF", alpha: 1 })).toBe("FF0000");
		expect(resolveTypedColor({ input: "#00ff00", format: "hex", current: "FFFFFF", alpha: 1 })).toBe("00ff00");
		expect(resolveTypedColor({ input: "000000", format: "hex", current: "FFFFFF80", alpha: 0.5 })).toBe("00000080");
	});

	test("the current colour, typed again, commits nothing", () => {
		expect(resolveTypedColor({ input: "ffffff", format: "hex", current: "FFFFFF", alpha: 1 })).toBeNull();
		expect(resolveTypedColor({ input: "FFF", format: "hex", current: "FFFFFF", alpha: 1 })).toBeNull();
	});

	test("an explicit Mixed same-color edit is accepted, but malformed input is not", () => {
		expect(resolveTypedColor({ input: "FFFFFF", format: "hex", current: "FFFFFF", alpha: 1, allowSameColor: true })).toBe("FFFFFF");
		expect(resolveTypedColor({ input: "zzzz", format: "hex", current: "FFFFFF", alpha: 1, allowSameColor: true })).toBeNull();
	});

	test("an unreadable value commits nothing", () => {
		expect(resolveTypedColor({ input: "zzzz", format: "hex", current: "FF0000", alpha: 1 })).toBeNull();
		expect(resolveTypedColor({ input: "", format: "hex", current: "FF0000", alpha: 1 })).toBeNull();
	});

	test("other formats and CSS text still work", () => {
		expect(resolveTypedColor({ input: "0, 0, 255", format: "rgb", current: "FFFFFF", alpha: 1 })).toBe("0000ff");
		expect(resolveTypedColor({ input: "color: #123456;", format: "hex", current: "FFFFFF", alpha: 1 })).toBe("123456");
	});
});

describe("colour picker: hexadecimal alpha and validity", () => {
	const base={format:"hex" as const,current:"FFFFFF80",alpha:128/255};
	test("explicit alpha replaces, rather than appends the old one",()=>{
		expect(resolveTypedColor({...base,input:"11223340"})).toBe("11223340");
		expect(resolveTypedColor({...base,input:"112233FF"})).toBe("112233FF");
		expect(resolveTypedColor({...base,input:"1234"})).toBe("11223344");
	});
	test("explicit CSS alpha 1 is opaque, RGB-only CSS inherits the current alpha",()=>{
		expect(resolveTypedColor({...base,input:"color: rgba(17, 34, 51, 1);"})).toBe("112233ff");
		expect(resolveTypedColor({...base,input:"color: #112233;"})).toBe("11223380");
	});
	test("short RGB expands before inheriting existing alpha",()=>{
		expect(resolveTypedColor({...base,input:"ABC"})).toBe("AABBCC80");
	});
	test("five or seven hex digits and misplaced hash are invalid drafts",()=>{
		for(const input of ["12345","1234567","12#3"])expect(resolveTypedColor({...base,input})).toBeNull();
	});
});
