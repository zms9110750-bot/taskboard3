/**
 * `text` action —— **一个 action 一个文件**（issue #73 / #84）。
 *
 * ## 一个 `render`，参数是阶段（#84 的契约）
 *
 * ```ts
 * ui.render({ payload, phase, sectionId, onChange? }) → ReactNode | UNSUPPORTED
 * text.render(同一套 props)                          → string    | UNSUPPORTED
 * ```
 *
 * | 阶段 | 画什么 | `capabilities` |
 * |---|---|---|
 * | `edit` | 正文框 + 灰字（声明）的可折叠区 | `editable: true` |
 * | `interact` | 单框，灰字 = HTML `placeholder` | `editable: true`（进行时也能改正文）|
 * | `freeze` | 只读 `textarea`（保留框形状） | 两个都 false |
 *
 * ⇒ 「哪些阶段可编辑」由本文件的 `capabilities()` 说，**不是**由 `Section` 猜；
 *   渲染器只在 `phase` 上分派。缺某个阶段不再是「函数没写」，
 *   而是**明确返回 `UNSUPPORTED`**（调用方画降级块）。
 *
 * ## 提交口径（lead `2026-11-28` 裁定）
 *
 * **输入框失焦才提交**，不在每次按键时回写 —— 一次编辑一次 PATCH。
 * 本地草稿只活在当前阶段里；`payload.value` 因服务端回声变化时同步回来，
 * 但**正在输入的那一格不被覆盖**（否则保存回来的旧值会打断打字）。
 *
 * ⚠ 阶段是三个组件：切换阶段会**重挂**，打字打到一半的草稿随之丢弃
 *   （旧版一个组件里 `if` 分支时草稿跨相位保留；重挂是更诚实的语义）。
 *
 * ## 文本渲染器（AI tool 侧）
 *
 * `text.render()` 输出正文；空则输出灰字（没有灰字就 `（空）`）。
 * 这是「tool 交互处也是一个渲染器，不过是纯文本」的落点。
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';

import { isRecord, sectionViewOf, type SectionView, type TextSectionView } from '../../../pure/section.ts';
import type { ActionValidation } from '@taskboard/contracts';
import type { ActionDefinition, UiRendererProps } from '../../../render-registry.ts';

/**
 * `text` 的 payload —— 就是 `sectionViewOf()` 对 text payload 的渲染决定。
 *
 * 不是卡上的原始 payload：脏数据怎么解释只有 `pure/section.ts` 一处真值。
 */
export type TextPayload = TextSectionView;

/**
 * 这个 view 是不是 text 的。
 *
 * 注册表靠它把「章节视图联合」收窄回 `TextPayload`（`asSectionAction` 用），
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
 * @param onPatch 要合并进 payload 的字段（`undefined` = 父层没接线 / 本阶段不可编辑，失焦不写）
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
	props: UiRendererProps<TextPayload>,
): ((fields: Readonly<Record<string, unknown>>) => void) | undefined {
	const change = props.onChange;
	if (change === undefined) return undefined;
	return (fields) => {
		change(props.sectionId, fields);
	};
}

/* ══════════════════════════════════════════════════════════
   三个阶段（组件 —— 阶段切换时 React 会重挂，草稿不跨相位）
   ══════════════════════════════════════════════════════════ */

/**
 * 可编辑期（草稿 / 建卡）：正文框 + 灰字折叠区（候选 3）。
 *
 * @param props payload / sectionId / onChange
 */
function TextEdit(props: UiRendererProps<TextPayload>): ReactNode {
	const view = props.payload;
	const onPatch = patchHandlerOf(props);
	const drafts = useTextDrafts(view, onPatch);

	/* 本阶段不可编辑（父层没接线 / action 声明不支持）⇒ 和冻结态同一个只读形状。 */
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
function TextInteract(props: UiRendererProps<TextPayload>): ReactNode {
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
 * 冻结期（终结态 / 父层只读）：只读 `textarea`（候选 2）。
 *
 * @param props payload
 */
function TextFreeze(props: UiRendererProps<TextPayload>): ReactNode {
	return <ReadOnlyText view={props.payload} phase="ended" />;
}

/* ══════════════════════════════════════════════════════════
   自带校验架构（AI tool 侧）
   ══════════════════════════════════════════════════════════ */

/**
 * `text` payload 的**最小手写校验**。
 *
 * ## 为什么不用 core 的 zod schema（issue #84 验收第 4 条允许的情况）
 *
 * core 的 `textSchema` 是 `template/actions.ts` 的**模块私有常量**，只通过
 * `ActionDef.payloadSchema` 暴露；而 `dsh-client` 的 `src/` **不能 import
 * `@taskboard/core`**（它是 devDependency，不是产品依赖；import 会把 zod 拖进
 * 浏览器 bundle）。⇒ 这里按 core 那份 schema 的**形状**手写一份最小校验，
 * 规则与它逐条对齐（`strictObject` ⇒ 多余字段也拒）：
 *
 * | 字段 | 规则 |
 * |---|---|
 * | `$type` | 必须是 `'text'` |
 * | `value` / `placeholder` | 可省略；给了必须是字符串 |
 * | 其它字段 | 拒绝（core 是 `strictObject`） |
 *
 * ⚠ **权威校验仍在 core**（`ContentSchemaCache.validate`，模板章节那一层）。
 *   这一份只给 AI tool 在调用前挡脏数据，不替代 core。
 *
 * @param raw AI 给的原始 JSON
 * @returns 成功给归一后的渲染 payload（`sectionViewOf()` 判的）；失败给一句人话
 */
export function validateText(raw: unknown): ActionValidation<TextPayload> {
	if (!isRecord(raw)) {
		return { ok: false, message: 'text 的 payload 必须是对象，形如 { $type: "text", value?: string }。' };
	}
	if (raw['$type'] !== 'text') {
		return { ok: false, message: 'text 的 payload 里 $type 必须是 "text"。' };
	}
	const allowed = new Set(['$type', 'value', 'placeholder']);
	for (const key of Object.keys(raw)) {
		if (!allowed.has(key)) {
			return { ok: false, message: `text 的 payload 不认识字段「${key}」；只认 $type / value / placeholder。` };
		}
	}
	for (const key of ['value', 'placeholder'] as const) {
		const field = raw[key];
		if (field !== undefined && typeof field !== 'string') {
			return { ok: false, message: `text 的 ${key} 必须是字符串（现在给的是 ${typeof field}）。` };
		}
	}

	const view = sectionViewOf(raw);
	if (!isTextPayload(view)) {
		return { ok: false, message: 'text 的 payload 解释不出文本视图（这是本文件的 bug，不是数据问题）。' };
	}
	return { ok: true, payload: view };
}

/* ══════════════════════════════════════════════════════════
   注册表里的那个 action
   ══════════════════════════════════════════════════════════ */

/**
 * 按阶段分派 —— **唯一入口**（用户：参数是阶段，然后有一个返回值）。
 *
 * ⚠ 返回的是**元素**而不是直接调用子组件：`TextEdit` / `TextInteract` 里有 hooks，
 *   直接当函数调会把它们的 hooks 挂在 `Section` 上，阶段切换时 hook 顺序变化会炸。
 *   返回 `<TextEdit … />` 让 React 把每个阶段当成独立组件 —— 切换 = 重挂（既有语义）。
 *
 * @param props 渲染入参（payload / phase / sectionId / onChange）
 */
function renderUi(props: UiRendererProps<TextPayload>): ReactNode {
	switch (props.phase) {
		case 'edit':
			return <TextEdit {...props} />;
		case 'interact':
			return <TextInteract {...props} />;
		case 'freeze':
			return <TextFreeze {...props} />;
	}
}

/**
 * 文本渲染器 —— `text` 的纯文本形态（AI tool 用）。
 *
 * 空正文 ⇒ 灰字（声明）；灰字也没有 ⇒ `（空）`（和界面上「空框显示灰字」一致）。
 *
 * @param props 渲染入参
 */
function renderText(props: UiRendererProps<TextPayload>): string {
	const view = props.payload;
	if (view.value !== '') return view.value;
	return view.placeholder !== '' ? view.placeholder : '（空）';
}

/**
 * `text` 的 action 定义 —— 注册表里 `text` 这一项。
 *
 * 缺 `ui` / `text` / `capabilities` / `validate` 任一成员都是**编译错误**
 * （`ActionDefinition` 的必填字段）。
 */
export const textAction: ActionDefinition<TextPayload, 'text'> = {
	type: 'text',
	capabilities: (phase) => {
		switch (phase) {
			/* 建卡 / 草稿：能写正文，也能改灰字。 */
			case 'edit':
				return { editable: true, interactive: false };
			/* 进行 / 搁置：正文仍能改（契约：进行时编辑内容），灰字只在空框里显示。 */
			case 'interact':
				return { editable: true, interactive: false };
			/* 终结态：只读。 */
			case 'freeze':
				return { editable: false, interactive: false };
		}
	},
	validate: validateText,
	ui: { render: renderUi },
	text: { render: renderText },
};
