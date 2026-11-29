// Exact strings: English → Russian. Patterns: a RegExp for the English with its Russian ($1, $2… are the parts in brackets).
export const RU_1127_TIMELINE: Record<string, string> = {
	// The Rate stretch tool (R): the shortcuts table and ⌘K (the action's name), the toolbar's tool button
	"Rate stretch tool (drag a clip's edge to change its speed)": "Растягивание по скорости (тяните край клипа — меняется его скорость)",
	"Rate stretch tool": "Растягивание по скорости",
	"Rate stretch tool: drag a clip's edge to change its speed": "Растягивание по скорости: тяните край клипа — меняется его скорость",
	// The retime bar on a clip: the handle at its end
	"Drag to change the speed": "Тяните — меняется скорость",
};

export const RU_1127_TIMELINE_PATTERNS: Array<[RegExp, string]> = [];
