/**
 * `text` action 的渲染器 —— **一个 action 一个文件**（issue #73）。
 *
 * ## 三个阶段各一个函数（#74 的契约）
 *
 * | 阶段 | 谁 | 画什么 |
 * |---|---|---|
 * | `edit` | 草稿 / 建卡 | 正文框 + 灰字（声明）的可折叠区（候选 3） |
 * | `interact` | 进行 / 搁置 | 单框，灰字 = HTML `placeholder`（候选 1） |
 * | `freeze` | 终结态 | 只读 `textarea`（保留框形状，候选 2） |
 *
 * ⇒ 编辑期与冻结期几乎是两套 DOM，写成三个函数之后**漏写某个阶段只有函数签名能查出来**。
 *
 * ## 提交口径（lead `2026-11-28` 裁定）
 *
 * **输入框失焦才提交**，不在每次按键时回写 —— 一次编辑一次 PATCH。
 * 本地草稿只活在当前阶段里；`payload.value` 因服务端回声变化时同步回来，
 * 但**正在输入的那一格不被覆盖**（否则保存回来的旧值会打断打字）。
 *
 * ⚠ 阶段是三个组件：切换阶段（例如卡从草稿变成进行）会**重挂**，打字打到一半的草稿
 *   随之丢弃。旧版一个组件里 `if` 分支，草稿跨相位保留 —— 但那正好会让「草稿属于
 *   哪个相位」变得含糊；重挂是更诚实的语义（`CardDetail` 的 `key` 也带 `card.id`）。
 *
 * ## 新增一个 action 怎么做
 *
 * 新建 `content/<type>/index.tsx`，导出
 * ① `XxxRenderer: ContentRenderer<XxxPayload>`、② `isXxxPayload` 谓词；
 * 然后在 `content/registry.ts` 加**一行**。`Section.tsx` 一个字都不用动。
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';

import type { SectionView, TextSectionView } from '../../../pure/section.ts';
import type { ContentRenderer, ContentRendererProps } from '../../../render-registry.ts';

/**
 * `text` 的 payload —— 就是 `sectionViewOf()` 对 text payload 的渲染决定。
 *
 * 不是卡上的原始 payload：脏数据怎么解释只有 `pure/section.ts` 一处真值（见
 * `render-registry.ts` 里 `ContentRendererProps.payload` 的说明）。
 */
export type TextPayload = TextSectionView;

/**
 * 这个 view 是不是 text 的。
 *
 * 注册表靠它把「章节视图联合」收窄回 `TextPayload`（`asSectionRenderer` 用），
 * 所以它是**类型谓词**而不是布尔判断。
 *
 * @param view 章节视图（纯函数判完的）
 */
export function isTextPayload(view: SectionView): view is TextPayload {
	return view.kind === 'text';
}

/* ══════════════════════════════════════════════════════════
   三个阶段的共用件
   ══════════════════════════════════════════════════════════ */

/** 父层没接线 / 冻结期共用的只读形状 —— **保留框**（候选 2）。 */
function ReadOnlyText(props: {
	readonly view: TextPayload;
	/** 这一帧属于哪个阶段（`data-section-phase`，预览/测试用的稳定钩子）。 */
	readonly phase: 'create' | 'active' | 'ended';
}): ReactNode {
	return (
		<div className="tb3-sec__field">
			<textarea
				className="tb3-sec__textarea is-readonly"
				value={props.view.value}
				placeholder={props.view.placeholder}
				rows={Math.max(2, props.view.value.split('\n').length)}
				readOnly
				data-section-phase={props.phase}
			/>
		</div>
	);
}

/** 正文 / 灰字的本地草稿句柄（`edit` 与 `interact` 各持一份，互不影响）。 */
interface TextDrafts {
	/** 正文框当前文字。 */
	readonly value: string;
	/** 灰字输入框当前文字。 */
	readonly placeholder: string;
	readonly onValueFocus: () => void;
	readonly onValueChange: (next: string) => void;
	readonly onValueBlur: () => void;
	readonly onPlaceholderFocus: () => void;
	readonly onPlaceholderChange: (next: string) => void;
	readonly onPlaceholderBlur: () => void;
}

/**
 * 受控草稿：服务端回声会同步进草稿，但**正在输入的那一格不被覆盖**。
 *
 * @param view 这一帧的 payload
 * @param onPatch 要合并进 payload 的字段（`undefined` = 父层没接线，失焦不写）
 */
function useTextDrafts(
	view: TextPayload,
	onPatch: ((fields: Readonly<Record<string, unknown>>) => void) | undefined,
): TextDrafts {
	const [draft, setDraft] = useState(view.value);
	const [placeholderDraft, setPlaceholderDraft] = useState(view.placeholder);
	const valueFocused = useRef(false);
	const placeholderFocused = useRef(false);

	useEffect(() => {
		if (!valueFocused.current) setDraft(view.value);
	}, [view.value]);
	useEffect(() => {
		if (!placeholderFocused.current) setPlaceholderDraft(view.placeholder);
	}, [view.placeholder]);

	return {
		value: draft,
		placeholder: placeholderDraft,
		onValueFocus: () => {
			valueFocused.current = true;
		},
		onValueChange: setDraft,
		onValueBlur: () => {
			valueFocused.current = false;
			if (draft !== view.value) onPatch?.({ value: draft });
		},
		onPlaceholderFocus: () => {
			placeholderFocused.current = true;
		},
		onPlaceholderChange: setPlaceholderDraft,
		onPlaceholderBlur: () => {
			placeholderFocused.current = false;
			if (placeholderDraft !== view.placeholder) onPatch?.({ placeholder: placeholderDraft });
		},
	};
}

/**
 * `props.onChange`（章节 id + patch）→ `onPatch`（只有 patch）。
 *
 * @param props 渲染器的 props
 */
function patchHandlerOf(
	props: ContentRendererProps<TextPayload>,
): ((fields: Readonly<Record<string, unknown>>) => void) | undefined {
	const change = props.onChange;
	if (change === undefined) return undefined;
	return (fields) => {
		change(props.sectionId, fields);
	};
}

/* ══════════════════════════════════════════════════════════
   三个阶段
   ══════════════════════════════════════════════════════════ */

/**
 * 可编辑期（草稿 / 建卡）：正文框 + 灰字折叠区（候选 3）。
 *
 * @param props payload / sectionId / onChange
 */
function TextEdit(props: ContentRendererProps<TextPayload>): ReactNode {
	const view = props.payload;
	const onPatch = patchHandlerOf(props);
	const drafts = useTextDrafts(view, onPatch);

	/* 父层没接线（`onChange` 缺省）时不假装能改 —— 和冻结态同一个只读形状。 */
	if (onPatch === undefined) return <ReadOnlyText view={view} phase="create" />;

	return (
		<div className="tb3-sec__field">
			<textarea
				className="tb3-sec__textarea"
				value={drafts.value}
				rows={Math.max(2, drafts.value.split('\n').length)}
				onFocus={drafts.onValueFocus}
				onChange={(event) => {
					drafts.onValueChange(event.target.value);
				}}
				onBlur={drafts.onValueBlur}
				data-section-phase="create"
			/>
			<details className="tb3-sec__decl">
				<summary>
					声明（灰字）：
					{drafts.placeholder === '' ? '（未设置）' : drafts.placeholder}
				</summary>
				<input
					className="tb3-sec__decl-input"
					value={drafts.placeholder}
					placeholder="清空正文后，框里显示这句灰字"
					onFocus={drafts.onPlaceholderFocus}
					onChange={(event) => {
						drafts.onPlaceholderChange(event.target.value);
					}}
					onBlur={drafts.onPlaceholderBlur}
				/>
			</details>
		</div>
	);
}

/**
 * 交互期（进行 / 搁置）：单框 + 灰字 = `placeholder`（候选 1）。
 *
 * @param props payload / sectionId / onChange
 */
function TextInteract(props: ContentRendererProps<TextPayload>): ReactNode {
	const view = props.payload;
	const onPatch = patchHandlerOf(props);
	const drafts = useTextDrafts(view, onPatch);

	if (onPatch === undefined) return <ReadOnlyText view={view} phase="active" />;

	return (
		<div className="tb3-sec__field">
			<textarea
				className="tb3-sec__textarea"
				value={drafts.value}
				placeholder={view.placeholder}
				rows={Math.max(2, drafts.value.split('\n').length)}
				onFocus={drafts.onValueFocus}
				onChange={(event) => {
					drafts.onValueChange(event.target.value);
				}}
				onBlur={drafts.onValueBlur}
				data-section-phase="active"
			/>
		</div>
	);
}

/**
 * 冻结期（终结态）：只读 `textarea`（候选 2）。
 *
 * @param props payload
 */
function TextFreeze(props: ContentRendererProps<TextPayload>): ReactNode {
	return <ReadOnlyText view={props.payload} phase="ended" />;
}

/**
 * `text` 的渲染器 —— 注册表里 `text` 这一项。
 *
 * 类型是 `ContentRenderer<TextPayload>`：payload 具体、三个阶段各自签名，
 * 漏一个阶段（`freeze` 必填）或把 payload 写回 `unknown` 都编译不过。
 */
export const textRenderer: ContentRenderer<TextPayload> = {
	edit: TextEdit,
	interact: TextInteract,
	freeze: TextFreeze,
};
