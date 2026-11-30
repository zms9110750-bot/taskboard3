/**
 * `markdown` action —— **一个 action 一个文件**（issue #73 / #84）。
 *
 * ## 一个 `render`，参数是阶段（#84 的契约）
 *
 * | 阶段 | 画什么 | `capabilities` |
 * |---|---|---|
 * | `edit` | 源码框 + 「查看预览」按钮（只在**建卡 / 草稿**期出现） | `editable: true` |
 * | `interact` | 只读渲染（交互期 markdown 不开放编辑） | 两个都 false |
 * | `freeze` | 只读渲染（`<Markdown>`；空则显示灰字占位） | 两个都 false |
 *
 * ⚠ 只有 **`edit`** 可编辑（契约 `02-action.md:263-265`：create = 源码框 + 查看预览；
 *   active / ended 都是**只读渲染**）。这条不靠「有没有 onChange」实现 ——
 *   `capabilities('interact').editable === false` ⇒ 调用方**不会传** `onChange`，
 *   渲染器照声明画只读。三重一致：能力表 / 回调 / 画出来的 DOM。
 *
 * ## markdown 走 `renderers/Markdown.tsx`
 *
 * 只把源码交给 `<Markdown source={…} />`；解析（marked + GFM）与白名单净化在
 * `pure/markdown-tokens.ts`（用户 `2026-11-10` 要求「找正规的 md 渲染器」）。
 * **本文件永远不用 `dangerouslySetInnerHTML`** —— 文字一律走子节点，结构上没有注入这条路。
 */

import { useState, type ReactNode } from 'react';

import { isRecord, sectionViewOf, type MarkdownSectionView, type SectionView } from '../../../pure/section.ts';
import type { ActionValidation } from '@taskboard/contracts';
import type { ActionDefinition, UiRendererProps } from '../../../render-registry.ts';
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
 * 只读渲染 —— `interact` / `freeze` 用，`edit` 的预览分支也用它（同一套渲染，不抄两遍）。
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
function MarkdownEdit(props: UiRendererProps<MarkdownPayload>): ReactNode {
	const view = props.payload;
	const change = props.onChange;
	const [preview, setPreview] = useState(false);

	/* 本阶段不可编辑（父层没接线 / action 声明不支持）⇒ 和冻结态同一个只读形状。 */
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
 * 只读期（交互期 / 终结态）：只读渲染。
 *
 * @param props payload
 */
function MarkdownFreeze(props: UiRendererProps<MarkdownPayload>): ReactNode {
	return <MarkdownReadOnly view={props.payload} />;
}

/**
 * 按阶段分派 —— 交互期与冻结期是同一个只读渲染（契约没要求不同）。
 *
 * ⚠ 返回**元素**（不是直接调子组件）：`MarkdownEdit` 里有 `useState`，
 *   阶段切换时必须作为一个独立组件重挂，而不是把 hooks 挂到 `Section` 上。
 *
 * @param props 渲染入参
 */
function renderUi(props: UiRendererProps<MarkdownPayload>): ReactNode {
	switch (props.phase) {
		case 'edit':
			return <MarkdownEdit {...props} />;
		case 'interact':
		case 'freeze':
			return <MarkdownFreeze {...props} />;
	}
}

/* ══════════════════════════════════════════════════════════
   文本渲染器 / 校验（AI tool 侧）
   ══════════════════════════════════════════════════════════ */

/**
 * 文本渲染器：markdown 的源码本身就是纯文本（不在这里再解析一遍）。
 *
 * 空源码 ⇒ 灰字；灰字也没有 ⇒ `（空）`。
 *
 * @param props 渲染入参
 */
function renderText(props: UiRendererProps<MarkdownPayload>): string {
	const view = props.payload;
	if (view.source !== '') return view.source;
	return view.placeholder !== '' ? view.placeholder : '（空）';
}

/**
 * `markdown` payload 的**最小手写校验**。
 *
 * ## 为什么不用 core 的 zod schema
 *
 * core 的 `markdownSchema` 是 `template/actions.ts` 的模块私有常量（只通过
 * `ActionDef.payloadSchema` 暴露），而 `dsh-client/src` 不能 import `@taskboard/core`
 * （devDependency；import 会把 zod 拖进浏览器 bundle）。⇒ 按 core 那份 schema
 * 的形状手写最小校验，规则逐条对齐（`strictObject` ⇒ 多余字段也拒）：
 *
 * | 字段 | 规则 |
 * |---|---|
 * | `$type` | 必须是 `'markdown'` |
 * | `value` / `placeholder` | 可省略；给了必须是字符串 |
 * | 其它字段 | 拒绝 |
 *
 * ⚠ **权威校验仍在 core**（`ContentSchemaCache.validate`）。这一份只给 AI tool
 *   在调用前挡脏数据。
 *
 * @param raw AI 给的原始 JSON
 */
export function validateMarkdown(raw: unknown): ActionValidation<MarkdownPayload> {
	if (!isRecord(raw)) {
		return { ok: false, message: 'markdown 的 payload 必须是对象，形如 { $type: "markdown", value?: string }。' };
	}
	if (raw['$type'] !== 'markdown') {
		return { ok: false, message: 'markdown 的 payload 里 $type 必须是 "markdown"。' };
	}
	const allowed = new Set(['$type', 'value', 'placeholder']);
	for (const key of Object.keys(raw)) {
		if (!allowed.has(key)) {
			return { ok: false, message: `markdown 的 payload 不认识字段「${key}」；只认 $type / value / placeholder。` };
		}
	}
	for (const key of ['value', 'placeholder'] as const) {
		const field = raw[key];
		if (field !== undefined && typeof field !== 'string') {
			return { ok: false, message: `markdown 的 ${key} 必须是字符串（现在给的是 ${typeof field}）。` };
		}
	}

	const view = sectionViewOf(raw);
	if (!isMarkdownPayload(view)) {
		return { ok: false, message: 'markdown 的 payload 解释不出富文本视图（这是本文件的 bug，不是数据问题）。' };
	}
	return { ok: true, payload: view };
}

/**
 * `markdown` 的 action 定义 —— 注册表里 `markdown` 这一项。
 *
 * 注意 `interact` 与 `freeze` **行为相同**（都是只读渲染）—— 但它们在能力表里
 * 是分别声明的，没有靠「阶段下沉」猜。
 */
export const markdownAction: ActionDefinition<MarkdownPayload, 'markdown'> = {
	type: 'markdown',
	capabilities: (phase) => {
		/* 只有建卡 / 草稿期可编辑源码。 */
		if (phase === 'edit') return { editable: true, interactive: false };
		return { editable: false, interactive: false };
	},
	validate: validateMarkdown,
	ui: { render: renderUi },
	text: { render: renderText },
};
