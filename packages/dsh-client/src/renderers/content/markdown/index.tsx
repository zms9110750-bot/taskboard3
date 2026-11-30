/**
 * `markdown` action 的渲染器 —— **一个 action 一个文件**（issue #73）。
 *
 * ## 三个阶段
 *
 * | 阶段 | 画什么 |
 * |---|---|
 * | `edit` | 源码框 + 「查看预览」按钮（只在**建卡 / 草稿**期出现） |
 * | `interact` | **没有** —— 交互期就是只读渲染（阶段选择会下沉到 `freeze`） |
 * | `freeze` | 只读渲染（`<Markdown>`；空则显示灰字占位） |
 *
 * ⚠ 只有 **`edit`** 可编辑（契约 `02-action.md:263-265`：create = 源码框 + 查看预览；
 *   active / ended 都是**只读渲染**）。不能只看「有没有 onChange」—— 那样 active
 *   也会变成源码框，所以「哪个阶段」由注册表（`Section`）判，本文件只负责画。
 *
 * ## markdown 走 `renderers/Markdown.tsx`
 *
 * 只把源码交给 `<Markdown source={…} />`；解析（marked + GFM）与白名单净化在
 * `pure/markdown-tokens.ts`（用户 `2026-11-10` 要求「找正规的 md 渲染器」）。
 * **本文件永远不用 `dangerouslySetInnerHTML`** —— 文字一律走子节点，结构上没有注入这条路。
 */

import { useState, type ReactNode } from 'react';

import type { MarkdownSectionView, SectionView } from '../../../pure/section.ts';
import type { ContentRenderer, ContentRendererProps } from '../../../render-registry.ts';
import { Markdown } from '../../Markdown.tsx';

/** `markdown` 的 payload —— `sectionViewOf()` 对 markdown payload 的渲染决定。 */
export type MarkdownPayload = MarkdownSectionView;

/**
 * 这个 view 是不是 markdown 的。
 *
 * @param view 章节视图（纯函数判完的）
 */
export function isMarkdownPayload(view: SectionView): view is MarkdownPayload {
	return view.kind === 'markdown';
}

/**
 * 只读渲染 —— `freeze` 用，`edit` 的预览分支也用它（同一套渲染，不抄两遍）。
 *
 * @param props 这一帧的 payload
 */
function MarkdownReadOnly(props: { readonly view: MarkdownPayload }): ReactNode {
	if (props.view.empty) {
		return <div className="tb3-sec__placeholder">{props.view.placeholder}</div>;
	}
	return <Markdown source={props.view.source} />;
}

/**
 * 可编辑期（建卡 / 草稿）：源码框 + 「查看预览」。
 *
 * @param props payload / sectionId / onChange
 */
function MarkdownEdit(props: ContentRendererProps<MarkdownPayload>): ReactNode {
	const view = props.payload;
	const change = props.onChange;
	const [preview, setPreview] = useState(false);

	/* 父层没接线 ⇒ 不假装能改，和冻结态同一个只读形状。 */
	if (change === undefined) return <MarkdownReadOnly view={view} />;

	return (
		<div className="tb3-sec__field">
			{preview ? (
				<MarkdownReadOnly view={view} />
			) : (
				<textarea
					className="tb3-sec__textarea is-mono"
					value={view.source}
					placeholder={view.placeholder}
					rows={Math.max(4, view.source.split('\n').length)}
					onChange={(event) => {
						/*
						 * ⚠ 字段名必须是 `value`（markdownSchema 是 `{ value, placeholder }`）。
						 * 之前写的是 `source` —— 那是**渲染视图**的字段名，不是 payload 字段，
						 * 写进去等于丢数据（网页级 DOM 测试抓到的）。
						 */
						change(props.sectionId, { value: event.target.value });
					}}
					data-section-phase="create"
				/>
			)}
			<div className="tb3-sec__actions">
				<button
					type="button"
					className="ghost-btn"
					onClick={() => {
						setPreview(!preview);
					}}
				>
					{preview ? '← 回源码' : '查看预览'}
				</button>
			</div>
		</div>
	);
}

/**
 * 冻结期（终结态 / 交互期）：只读渲染。
 *
 * @param props payload
 */
function MarkdownFreeze(props: ContentRendererProps<MarkdownPayload>): ReactNode {
	return <MarkdownReadOnly view={props.payload} />;
}

/**
 * `markdown` 的渲染器 —— 注册表里 `markdown` 这一项。
 *
 * 注意**没有 `interact`**：交互期 / 终结态都是只读渲染，阶段选择下沉到 `freeze`。
 */
export const markdownRenderer: ContentRenderer<MarkdownPayload> = {
	edit: MarkdownEdit,
	freeze: MarkdownFreeze,
};
