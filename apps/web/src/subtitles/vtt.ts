const VTT_MARKUP = /<\/?(?:c|v|lang|ruby|rt)(?=[. \t>])[^<>\n]*>|<\d{2,3}:[\d:.]+>/gi;

export function isVttMetadata(line: string): boolean {
	return /^(?:NOTE(?:[ \t]|$)|STYLE$|REGION$)/.test(line.trim());
}

// Strip WebVTT markup before SRT entity decoding. A tag-only line must not split the cue.
export function vttCueText(body: string): string {
	return body.replace(VTT_MARKUP, "")
		.replace(/&lrm;/g, "\u200e").replace(/&rlm;/g, "\u200f")
		.trim().replace(/\n{2,}/g, "\n");
}
