/**
 * 三个内置 action 的**注册表条目** —— `text` / `markdown` / `ask`。
 *
 * ## #74 之后这里注册的是「类型」不是「函数组件」
 *
 * 契约在 `render-registry.ts`：`ContentRenderer<P>` = `{ edit?, interact?, freeze }`
 * 三个生命周期函数。⇒ 本文件不再是「三个薄适配组件」，而是
 * **一张清单 → 实现 的表**：
 *
 * ```
 * SectionFrame / SectionContent
 *   └─ rendererOf(payload 判出的 kind)    ← 唯一查表
 *        ├─ 'text'     → textRenderer      （实现住在 Section.tsx，等 #73 搬走）
 *        ├─ 'markdown' → markdownRenderer  （同上）
 *        ├─ 'ask'      → askRenderer       （薄适配到 AskSection）
 *        └─ 第三方 registerRenderer('foo', …)
 * ```
 *
 * ## 为什么不再是「包装整个 Section」
 *
 * 旧版把 `Section` 注册成三个 kind 的渲染器 —— 那会**环形**：
 *
 * ```
 * Section → SectionContent → rendererOf('text') → KindRenderer → <Section> → …
 * ```
 *
 * ⇒ 现在注册的是**内容渲染器**（不带章节外壳），`Section` 只管外壳。
 *   外层一次查表、内层一次查表，各自职责单一，没有环。
 *
 * ## ⚠ #73 会把 `text` / `markdown` 的实现搬去 `renderers/content/`
 *
 * 那时本文件会被 `content/registry.ts` 取代（同样只有一张表）。
 */

import type { ReactNode } from 'react';

import type { AskSectionView, SectionView } from '../pure/section.ts';
import {
	asSectionRenderer,
	type ContentRenderer,
	type ContentRendererProps,
	type RegisteredRenderer,
} from '../render-registry.ts';
import { AskSection } from './AskSection.tsx';
import { BUILTIN_TYPES, type BuiltinType } from './builtin-types.ts';
import { isMarkdownPayload, isTextPayload, markdownRenderer, textRenderer } from './Section.tsx';

/* ══════════════════════════════════════════════════════════
   ask：薄适配到 AskSection
   ══════════════════════════════════════════════════════════ */

/** `ask` 的 payload —— `sectionViewOf()` 对 ask payload 的渲染决定。 */
export type AskPayload = AskSectionView;

/**
 * 这个 view 是不是 ask 的。
 *
 * @param view 章节视图（纯函数判完的）
 */
export function isAskPayload(view: SectionView): view is AskPayload {
	return view.kind === 'ask';
}

/**
 * 交互期（进行 / 搁置 / 草稿）：能点选项、能填自填框。
 *
 * 「有没有作答回调」决定只读与否 —— 父层没接线时和冻结态一样，
 * 这正是 `AskSection` 自己的判据（`!readonly && onAsk`），这里不再重复判一遍。
 */
function AskInteract(props: ContentRendererProps<AskPayload>): ReactNode {
	const onAsk = props.onAsk;
	return (
		<AskSection
			sectionId={props.sectionId}
			view={props.payload}
			readonly={onAsk === undefined}
			{...(onAsk === undefined ? {} : { onAsk })}
		/>
	);
}

/** 冻结期（终结态 / 父层只读）：只读展示。 */
function AskFreeze(props: ContentRendererProps<AskPayload>): ReactNode {
	return <AskSection sectionId={props.sectionId} view={props.payload} readonly />;
}

/**
 * `ask` 的渲染器 —— 注册表里 `ask` 这一项。
 *
 * 注意**没有 `edit`**：建卡期的问卷编辑走 `create/SectionEditorAsk.tsx` 那条路径
 * （和作答视图的语义不同，见该文件头）。阶段选择在草稿期会下沉到 `interact`。
 */
const askRenderer: ContentRenderer<AskPayload> = {
	interact: AskInteract,
	freeze: AskFreeze,
};

/* ══════════════════════════════════════════════════════════
   清单 → 实现
   ══════════════════════════════════════════════════════════ */

/**
 * 清单 → 渲染器。
 *
 * 每一项做两件事：把具体 payload 类型的渲染器接到「章节视图联合」上
 * （`asSectionRenderer` 的谓词收窄），然后注册表只认这一个联合类型。
 *
 * ⚠ 用 `satisfies` 而不是类型注解 —— 三个方向都会红（见 AGENTS.md §3.7）：
 *
 * | 谁改了什么 | `tsc` |
 * |---|---|
 * | `BUILTIN_TYPES` 加了新 type | 这里缺键 ⇒ **红** |
 * | 这里加了实现但 `BUILTIN_TYPES` 没有它 | 多余的键 ⇒ **红** |
 * | 这里漏写一个实现 | 缺键 ⇒ **红** |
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
 * 后者会把键类型擦成 `string`，要靠断言才能还原；而这里一个断言都不需要。
 *
 * @returns 形如 `[['text', textRenderer], …]` 的条目数组
 */
export function builtinRendererEntries(): readonly (readonly [BuiltinType, RegisteredRenderer])[] {
	return BUILTIN_TYPES.map((type) => [type, RENDERER_BY_TYPE[type]] as const);
}
