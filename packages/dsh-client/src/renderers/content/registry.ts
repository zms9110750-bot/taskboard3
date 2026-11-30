/**
 * 内置 action 的 **清单 → 定义** 映射表 —— 本文件**只做映射，不含任何实现**。
 *
 * ## 一个 action 一个目录（issue #73 / #84）
 *
 * ```
 * renderers/content/
 * ├─ text/index.tsx        textAction: ActionDefinition<TextPayload, 'text'>
 * ├─ markdown/index.tsx    markdownAction: ActionDefinition<MarkdownPayload, 'markdown'>
 * ├─ ask/index.tsx         askAction: ActionDefinition<AskPayload, 'ask'>
 * └─ registry.ts           ← 本文件：清单 → 定义，只此一张表
 * ```
 *
 * 每个 action 定义**五样东西**（见 `render-registry.ts` 的 `ActionDefinition`）：
 * `type` / `capabilities(phase)` / `validate(raw)` / `ui` / `text`。
 * 少一样都是**编译错误**。
 *
 * ## 新增一个 action 要做几步
 *
 * 1. 新建 `content/<type>/index.tsx`，导出
 *    - `xxxAction: ActionDefinition<XxxPayload, '<type>'>`（五样东西齐全）
 *    - `isXxxPayload(view): view is XxxPayload`（注册表收窄用）
 * 2. 在下面 `ACTION_BY_TYPE` 加**一行**（`asSectionAction(isXxxPayload, xxxAction)`）
 * 3. 在 `builtin-types.ts` 的 `BUILTIN_TYPES` 加同一个 type
 *
 * ⇒ **不用碰 `Section.tsx`**（它只查表、只搭外壳），也不用碰 `init-renderers.ts`
 *   （它遍历 `builtinActionEntries()`）。漏了第 1/2 步是**编译错误**，不是运行时才发现。
 *
 * ## 为什么用 `satisfies` + 映射类型，而不是类型标注
 *
 * 见 AGENTS.md §3.7：类型标注 + `Object.freeze` 只保证「少一个键」会红，「多一个键」不会；
 * `satisfies` 两个方向都红。而这里的目标类型是
 * `{ readonly [K in BuiltinType]: { readonly type: K } }` —— 它不只数键，
 * 还要求**每个 action 自己声明的 `type` 等于它在表里的键**（防「注册的 type 和清单漂了」）：
 *
 * | 谁改了什么 | `tsc` |
 * |---|---|
 * | `BUILTIN_TYPES` 加了新 type | 这里缺键 ⇒ **红** |
 * | 这里加了实现但 `BUILTIN_TYPES` 没有它 | 多余的键 ⇒ **红** |
 * | 表里的键与 action 的 `type` 不一致 | 值类型不满足 `{ type: K }` ⇒ **红** |
 * | 某个 action 漏了 `ui` / `text` / `capabilities` / `validate` | 那个文件的 `ActionDefinition` 标注 ⇒ **红** |
 */

import { asSectionAction, type RegisteredAction } from '../../render-registry.ts';
import { BUILTIN_TYPES, type BuiltinType } from '../builtin-types.ts';
import { askAction, isAskPayload } from './ask/index.tsx';
import { isMarkdownPayload, markdownAction } from './markdown/index.tsx';
import { isTextPayload, textAction } from './text/index.tsx';

/**
 * 清单 → action 定义。
 *
 * 每项做两件事：把具体 payload 类型的 action 接到「章节视图联合」上
 * （`asSectionAction` 的谓词收窄），然后注册表只认这一个联合类型。
 *
 * ⚠ **`type` 字段是唯一真值**：注册表按 `action.type` 上键，不另传一份键 ——
 *   少一个「键和 type 漂移」的口子。表里的键只用于 `satisfies` 编译期数键。
 */
const ACTION_BY_TYPE = {
	text: asSectionAction(isTextPayload, textAction),
	markdown: asSectionAction(isMarkdownPayload, markdownAction),
	ask: asSectionAction(isAskPayload, askAction),
} satisfies { readonly [K in BuiltinType]: { readonly type: K } };

/**
 * 导出给 `initRenderers()` 遍历用。
 *
 * ⚠ 遍历的是 `BUILTIN_TYPES`（**同一个清单**），不是 `Object.entries` ——
 * 后者会把键类型擦成 `string`，要靠断言才能还原；而这里一个断言都不需要，
 * 键集也仍然由上面那张表的 `satisfies` 在编译期数着。
 *
 * @returns 形如 `[textAction, markdownAction, askAction]` 的数组
 */
export function builtinActionEntries(): readonly RegisteredAction[] {
	return BUILTIN_TYPES.map((type) => ACTION_BY_TYPE[type]);
}
