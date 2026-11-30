/**
 * 本包用到的 wire 形状 —— 全部从 `@taskboard/contracts` re-export。
 *
 * ## 为什么不再手抄
 *
 * 以前这里复制了 `TemplateSummary` 与信封两个形状（「浏览器包不 import core」的
 * 同一理由），但它们都是**跨 HTTP 边界**的 DTO ⇒ 真值在契约包，手抄一份就是
 * 第二份真值（已真实漂移过 `HistoryEntry.actor` / `TemplateSummary.codePrefix`）。
 *
 * 旧导入路径（`./types.ts`）保持不变，`wire.ts` 不用改。
 */

export type {
	Envelope,
	FailEnvelope,
	OkEnvelope,
	TemplateSummary,
} from '@taskboard/contracts';
