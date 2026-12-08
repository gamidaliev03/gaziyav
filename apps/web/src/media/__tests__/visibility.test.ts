import { expect, test } from "bun:test";
import { isMediaPoolAsset } from "../visibility";
const step = { key:"result", label:"result", params:{}, sourceId:"source", originalId:"source", offset:0 };
test("library and pickers list original and explicitly made media, hiding each clip's working copies", () => {
	expect(isMediaPoolAsset({})).toBe(true);
	expect(isMediaPoolAsset({neural:{...step,effect:"ai.cleanup",scope:"clip"}})).toBe(false);
	expect(isMediaPoolAsset({neural:{...step,effect:"ai.quality"}})).toBe(false);
	expect(isMediaPoolAsset({neural:{...step,effect:"ai.separate"}})).toBe(true);
	expect(isMediaPoolAsset({neural:{...step,effect:"ai.separate",scope:"clip"}})).toBe(false);
	expect(isMediaPoolAsset({neural:{...step,effect:"ai.quality",scope:"media"}})).toBe(true);
	expect(isMediaPoolAsset({motionProxy:{of:"original",a:0,b:4,m:1,fps:25}})).toBe(false);
	expect(isMediaPoolAsset({editingOriginalOf:"editing-copy"})).toBe(false);
	expect(isMediaPoolAsset({ephemeral:true})).toBe(false);
});
