// ⌘K: the node canvas found by its name (listed by components/editor/tool-search/tools.ts).
import type { Tool } from "@/components/editor/tool-search/tools";
import { openCanvas } from "./open-canvas";

export const NODE_TOOLS: Tool[] = [
	{
		id: "canvas-open",
		title: "Node canvas",
		where: "AI",
		words: ["canvas", "nodes", "node editor", "graph", "pipeline", "workflow", "канвас", "ноды", "нодовый редактор", "узлы", "граф", "цепочка", "схема"],
		primary: ["canvas", "nodes", "канвас", "ноды"],
		target: { kind: "run", run: () => openCanvas() },
	},
];
