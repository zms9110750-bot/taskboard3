/**
 * 内置 action 的 **清单 → 实现** 映射表 —— 本文件**只做映射，不含任何实现**。
 *
 * ## 一个 action 一个目录
 *
 * ```
 * renderers/content/
 * ├─ text/index.tsx        ContentRenderer<TextPayload>
 * ├─ markdown/index.tsx    ContentRenderer<MarkdownPayload>
 * ├─ ask/index.tsx         ContentRenderer<AskPayload>
 * └─ registry.ts           ← 本文件：清单 → 实现，只此一张表
 * ```
 *
 * ## 新增一个 action 要做几步
 *
 * 1. 新建 `content/<type>/index.tsx`，导出
 *    - `xxxRenderer: ContentRenderer<XxxPayload>`（三阶段，`freeze` 必填）
 *    - `isXxxPayload(view): view is XxxPayload`
 * 2. 在下面 `RENDERER_BY_TYPE` 加**一行**（`asSectionRenderer(isXxxPayload, xxxRenderer)`）
 * 3. 在 `builtin-types.ts` 的 `BUILTIN_TYPES` 加同一个 type
 *
 * ⇒ **不用碰 `Section.tsx`**（它只查表、只搭外壳），也不用碰 `init-renderers.ts`
 *   （它遍历 `builtinRendererEntries()`）。漏了第 1/2 步是**编译错误**，不是运行时才发现。
 *
 * ## 为什么用 `satisfies` 而不是类型标注
 *
 * 见 AGENTS.md §3.7：类型标注 + `Object.freeze` 只保证「少一个键」会红，「多一个键」不会；
 * `satisfies` 两个方向都红。三个方向都有守护：
 *
 * | 谁改了什么 | `tsc` |
 * |---|---|
 * | `BUILTIN_TYPES` 加了新 type | 这里缺键 ⇒ **红** |
 * | 这里加了实现但 `BUILTIN_TYPES` 没有它 | 多余的键 ⇒ **红** |
 * | 这里漏写一个实现 | 缺键 ⇒ **红** |
 */

import type { RegisteredRenderer } from '../../render-registry.ts';
import { asSectionRenderer } from '../../render-registry.ts';
import { BUILTIN_TYPES, type BuiltinType } from '../builtin-types.ts';
import { askRenderer, isAskPayload } from './ask/index.tsx';
import { isMarkdownPayload, markdownRenderer } from './markdown/index.tsx';
import { isTextPayload, textRenderer } from './text/index.tsx';

/**
 * 清单 → 渲染器。
 *
 * 每一项做两件事：把具体 payload 类型的渲染器接到「章节视图联合」上
 * （`asSectionRenderer` 的谓词收窄），然后注册表只认这一个联合类型。
 */
const RENDERER_BY_TYPE = {
	text: asSectionRenderer(isTextPayload, textRenderer),
	markdown: asSectionRenderer(isMarkdownPayload, markdownRenderer),
	ask: asSectionRenderer(isAskPayload, askRenderer),
} satisfies Record<BuiltinType, RegisteredRenderer>;

/**
 * 导出给 `initRenderers()` 遍历用。
 *
 * ⚠ 遍历的是 `BUILTIN_TYPES`（**同一个清单**），不是 `Object.entries` ——
 * 后者会把键类型擦成 `string`，要靠断言才能还原；而这里一个断言都不需要，
 * 键集也仍然由上面那张表的 `satisfies` 在编译期数着。
 *
 * @returns 形如 `[['text', textRenderer], …]` 的条目数组
 */
export function builtinRendererEntries(): readonly (readonly [BuiltinType, RegisteredRenderer])[] {
	return BUILTIN_TYPES.map((type) => [type, RENDERER_BY_TYPE[type]] as const);
}
