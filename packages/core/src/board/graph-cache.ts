/**
 * 启动时读工具组图（kv `toolGraph:v1`）—— 坏值只**记着**不动（issue #66）。
 *
 * 纯搬家自 `index.ts`。判定复用 `tool-graph-doc.ts`；三种情况的处理见
 * `readToolGraphCache` 上方的表格。**这里不写任何东西** —— 坏值原样留在主键里，
 * 等用户第一次保存时先备份再覆盖（见 `board/tool-policy.ts` 的 `saveToolGraph`）。
 */

import {
	EMPTY_TOOL_GRAPH,
	TOOL_GRAPH_KEY,
	toolGraphCorruptKeyOf,
	validateToolGraphDoc,
	type ToolGraphDoc,
} from '../tool-graph-doc.ts';

/** 启动时读组图的结果。 */
export interface ToolGraphCache {
	/** 可用的图（判据见 `tool-graph-doc.ts`）。 */
	readonly doc: ToolGraphDoc;
	/** 坏值的原样 + 备份键；`undefined` = kv 里没有坏值。 */
	readonly corrupt?: { readonly raw: string; readonly backupKey: string };
}

/**
 * 从**不可信**的 kv 值读组图（issue #66）。
 *
 * | 情况 | 结果 |
 * |---|---|
 * | 键不存在 | 空图，**不告警**（旧 profile 的正常状态） |
 * | 不是合法 JSON | 空图 + **warn**，原值记下来等备份 |
 * | 不是合法图（成环 / 形状错） | 空图 + **warn**，原值记下来等备份 |
 *
 * ⚠ 这里**不写任何东西**：坏值原样留在主键里，等用户第一次保存时
 *   先备份到 `toolGraph:corrupt:<时间戳>` 再覆盖（见 `saveToolGraph`）。
 *   启动就改 kv 会让「只是打开了一次页面」变成一次数据丢失。
 */
export function readToolGraphCache(raw: string | undefined, nowMs: number): ToolGraphCache {
	if (raw === undefined) return { doc: EMPTY_TOOL_GRAPH };

	const corrupt = (reason: string): ToolGraphCache => {
		const backupKey = toolGraphCorruptKeyOf(nowMs);
		console.warn(
			`[taskboard3-core] kv「${TOOL_GRAPH_KEY}」不是合法的工具组图（${reason}），` +
				`已按空图启动；原值会在下次写入前备份到「${backupKey}」，不会被直接覆盖。`,
		);
		return { doc: EMPTY_TOOL_GRAPH, corrupt: { raw, backupKey } };
	};

	let parsed: unknown;
	try {
		parsed = JSON.parse(raw) as unknown;
	} catch {
		return corrupt('不是合法 JSON');
	}

	const checked = validateToolGraphDoc(parsed);
	if (!checked.ok) return corrupt(checked.message);
	return { doc: checked.doc };
}
