/**
 * `ask` action 的渲染器 —— **一个 action 一个目录**（issue #73 / #84，从
 * `renderers/AskSection.tsx` 原样迁入，只保留这一份实现）。
 *
 * ## 目录（issue #46 的子任务：按用户 2026-12-01 的判据拆）
 *
 * > 用户原话：「ask 的选项行，问题组，都要拆。」
 *
 * 判据（用户）：「一个东西有**由参数决定的多种表现形式** ⇒ 拆成组件」。
 *
 * | 文件 | 职责 | 参数 → 形态 |
 * |---|---|---|
 * | `index.tsx`（本文件）| 章节壳 `AskSection` + 按阶段分派 + 文本渲染 + 校验 + `askAction` | readonly / empty / onAsk |
 * | `AskQuestionGroup.tsx` | 一个问题组：问题行 + 选项集 + 自填行（**草稿在这里**）| index / group / readonly / onAsk |
 * | `AskOptionRow.tsx` | 一个选项行：标记（○ / □ / ✓）+ label + 说明 | option / multiSelect / readonly / onPick |
 * | `AskCustomRow.tsx` | 自填行：「自己填：」+ 受控输入 + 草稿叠加 | group / picked / draft / readonly / onDraft / onAsk |
 * | `ask-css.ts` | `.tb3-ask*` 的 CSS 真值（建卡编辑态也用这一套）| — |
 *
 * 每个组件文件头都有一张「参数 → 形态」表 —— 那是**以后判断该不该再拆**的依据
 * （表里还是「一个参数改一种看得见的东西」⇒ 该拆；只是同一个形态换取值 ⇒ 不该拆）。
 *
 * ## 数据流（单向，全受控）
 *
 * ```
 * payload(picked / custom) → view → 组件渲染
 * 用户动作 → onAsk(AskAction) → 父层写 payload → 新 view 灌回来
 * ```
 *
 * **选中态是 `AskGroupView.picked` / `.customActive`（答案字段）**，只能从 payload
 * 来、往 payload 去。唯一的例外是**自填框草稿**（`AskQuestionGroup` 里的一个
 * `useState<AskCustomDraft | undefined>`，issue #61「输入即选中」）：
 *
 * ```
 * 草稿 ──askDraftViewOf()──▶ 这一帧画的东西（打上字 ⇒ 自填选中 / 同组选项取消 / 未选择熄灭）
 * 草稿 ──askCustomCommitOf()─▶ 失焦那一次 PATCH（同样只认「打过字且有文字」）
 * ```
 *
 * **两条判据严格互逆**（lead `2026-11-28`：显示选中 = 会保存的选中）：屏幕上「自填被
 * 选中」⇔ 失焦后会落库为选中。所以只聚焦 / 没打字 / 只打空白 ⇒ 两边都不认，界面
 * 保持原样。草稿**不落库**，所以「一次编辑一次 PATCH」的既有节奏不变；两个判决都在
 * `src/pure/section.ts`，组件只调用。
 *
 * ⚠ **整份 ask 的答案仍是一个 payload**（`items[index]` 的 `picked` / `custom`）：
 *   拆出来的三个组件全是纯受控的，谁都不自己存答案；组件级 state 只有那一个草稿。
 *
 * > 用户 2026-11-21：「重构这个组件。还继续细分组件的就细分。不要写胶水代码。
 * > 拿来那么多奇奇怪怪的逻辑。这个组件很难写吗？公开几个参数然后保证内部状态，
 * > 保持逻辑一致性。」
 *
 * ## 一个 `render`，参数是阶段（#84 的契约）
 *
 * | 阶段 | 画什么 | `capabilities` |
 * |---|---|---|
 * | `edit` | **可作答**（和 `interact` 同一套 `AskSection`）| `editable: false` / `interactive: true` |
 * | `interact` | 可作答：能点选项、能填自填框 | 同上 |
 * | `freeze` | 只读：不画圆圈、不画输入框，「未选择」按钮消失、显示已选状态 | 两个都 false |
 *
 * ⚠ 建卡期的**问卷结构编辑**是另一条路径（`create/SectionEditorAsk.tsx`），不经过本文件；
 *   本文件在 `edit` 阶段只负责「作答」，所以 `editable: false`（不可改结构）
 *   而 `interactive: true`（可以答题）。
 *
 * ⚠ 三阶段**不各写一套**：`AskSection` 本来就只靠一个 `readonly` 开关，
 *   本文件只是按阶段把它拧到两端（`AskSectionProps` 一个字没改）。
 *
 *
 * ## 契约
 *
 * - `askCompose`（create）走另一条渲染路径，不经过本文件。
 * - 字段以 `packages/core/src/template/actions.ts` 的 `askItemSchema` 为准：
 *   `picked` / `custom`，**没有** `custom_active`。
 * - 单选组任一时刻只有一处「已选」：点选项 ⇒ 自填行取消；点自填 ⇒ 清掉选项。
 *   这条规则由父层应用 `AskAction` 时保证（本文件只上报动作）；输入草稿的叠加
 *   由 `askDraftViewOf()` 保证**同一帧**一致。
 */

import type { ReactNode } from 'react';

import type { ActionValidation } from '@taskboard/contracts';

import {
	askStateLabelOf,
	isRecord,
	sectionViewOf,
	type AskAction,
	type AskGroupView,
	type AskSectionView,
	type SectionView,
} from '../../../pure/section.ts';
import type { ActionDefinition, UiRendererProps } from '../../../render-registry.ts';
import { AskQuestionGroup } from './AskQuestionGroup.tsx';

/* ══════════════════════════════════════════════════════════
   ① 章节壳
   ══════════════════════════════════════════════════════════ */

/** `AskSection` 的属性。 */
export interface AskSectionProps {
	/** 章节 id（回调原样带回）。 */
	readonly sectionId: string;
	/** pure 已经翻好的 ask 视图。 */
	readonly view: { readonly groups: readonly AskGroupView[]; readonly empty: boolean };
	/** 只读：只显示，不给点、不给填。 */
	readonly readonly: boolean;
	/**
	 * 一次作答动作。省略 = 只读。
	 *
	 * 带 `groupIndex`：答案要写进 `items[groupIndex]`，父层必须知道改哪一组。
	 */
	readonly onAsk?: (sectionId: string, groupIndex: number, action: AskAction) => void;
}

/**
 * 一个 ask 章节 = 若干问题组。
 *
 * ## 参数 → 形态
 *
 * | 参数 | 形态 |
 * |---|---|
 * | `view.empty` | `true` ⇒ 不画任何组，只画一行灰字「这一章没有可显示的问题。」 |
 * | `readonly` / `onAsk` | 两者都就绪 ⇒ `data-ask-interactive="true"`、每组可作答；否则整章 `data-ask-readonly="true"`、每组按冻结态画 |
 *
 * ⚠ 阶段（edit / interact / freeze）不各写一套：本组件只认一个 `readonly` 开关，
 *   由下面的 `AskInteract` / `AskFreeze` 按阶段拧到两端。
 *
 * @param props 见 `AskSectionProps`
 */
export function AskSection(props: AskSectionProps): ReactNode {
	const interactive = !props.readonly && props.onAsk !== undefined;

	if (props.view.empty) {
		return (
			<div className="tb3-ask" data-ask-empty="1" data-ask-interactive="false">
				<div className="tb3-sec__placeholder">这一章没有可显示的问题。</div>
			</div>
		);
	}

	return (
		<div className="tb3-ask" data-ask-readonly={String(!interactive)} data-ask-interactive={String(interactive)}>
			{props.view.groups.map((group, index) => (
				<AskQuestionGroup
					key={index}
					index={index}
					group={group}
					readonly={!interactive}
					{...(interactive && props.onAsk !== undefined
						? {
								onAsk: (groupIndex: number, action: AskAction) => {
									props.onAsk?.(props.sectionId, groupIndex, action);
								},
							}
						: {})}
				/>
			))}
		</div>
	);
}

/* ══════════════════════════════════════════════════════════
   ② 按阶段分派 / 文本渲染 / 校验 / action 定义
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
 * 作答期（进行 / 搁置 / 草稿）：能点选项、能填自填框。
 *
 * 「有没有作答回调」决定只读与否 —— 父层没接线、或本阶段 `interactive: false`
 * （冻结）时都读不到 `onAsk`，和冻结态一样。这正是 `AskSection` 自己的判据
 * （`!readonly && onAsk`），这里不再重复判一遍。
 *
 * @param props payload / sectionId / onAsk
 */
function AskInteract(props: UiRendererProps<AskPayload>): ReactNode {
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

/**
 * 冻结期（终结态 / 父层只读）：只读展示。
 *
 * @param props payload / sectionId
 */
function AskFreeze(props: UiRendererProps<AskPayload>): ReactNode {
	return <AskSection sectionId={props.sectionId} view={props.payload} readonly />;
}

/**
 * 按阶段分派 —— 作答期（`edit` / `interact`）与冻结期两端。
 *
 * ⚠ 返回**元素**（不是直接调子组件）：`AskQuestionGroup` 里有 `useState`（自填草稿），
 *   阶段切换时必须作为独立组件重挂，而不是把 hooks 挂到 `Section` 上。
 *
 * @param props 渲染入参
 */
function renderUi(props: UiRendererProps<AskPayload>): ReactNode {
	switch (props.phase) {
		case 'edit':
		case 'interact':
			return <AskInteract {...props} />;
		case 'freeze':
			return <AskFreeze {...props} />;
	}
}

/* ══════════════════════════════════════════════════════════
   文本渲染器（AI tool 侧）
   ══════════════════════════════════════════════════════════ */

/**
 * 文本渲染器：把每个问题组画成「问题 / 选项 / 自填 / 状态」的纯文本。
 *
 * 已选打 `[x]`，未选 `[ ]` —— 这是纯文本里唯一能表达「三态」的方式
 * （单选 / 多选、未选择 / 都不要 / 选了，由末尾的状态行说清楚）。
 *
 * @param props 渲染入参
 */
function renderText(props: UiRendererProps<AskPayload>): string {
	const view = props.payload;
	if (view.empty) return '（这一章没有可显示的问题。）';

	const lines: string[] = [];
	for (const group of view.groups) {
		if (group.header !== '') lines.push(group.header);
		if (group.question !== '') lines.push(group.question);
		for (const option of group.options) {
			const mark = option.picked ? '[x]' : '[ ]';
			const desc = option.description === '' ? '' : ` —— ${option.description}`;
			lines.push(`${mark} ${option.label}${desc}`);
		}
		if (group.customActive || group.custom.length > 0) {
			lines.push(`自填：${group.custom[0] ?? ''}`);
		}
		lines.push(`状态：${askStateLabelOf(group)}`);
		lines.push('');
	}
	return lines.join('\n').trimEnd();
}

/* ══════════════════════════════════════════════════════════
   自带校验架构（AI tool 侧）
   ══════════════════════════════════════════════════════════ */

/** 字符串数组（`picked` / `custom` 的形状）。 */
function isStringArray(value: unknown): value is readonly string[] {
	return Array.isArray(value) && value.every((one) => typeof one === 'string');
}

/**
 * `ask` payload 的**最小手写校验**。
 *
 * ## 为什么不用 core 的 zod schema
 *
 * core 的 `askSchema` / `askItemSchema` / `askOptionSchema` 是 `template/actions.ts`
 * 的模块私有常量（只通过 `ActionDef.payloadSchema` 暴露），而 `dsh-client/src`
 * 不能 import `@taskboard/core`（devDependency；会把 zod 拖进浏览器 bundle）。
 * ⇒ 按 core 那三份 schema 的形状手写最小校验，规则逐条对齐：
 *
 * | 层 | 规则（与 core 的 `strictObject` 一致）|
 * |---|---|
 * | 顶层 | 只有 `$type`（必须是 `'ask'`）、`items`（非空数组）；多余字段拒绝 |
 * | 每项 | 只有 `header` / `question` / `options` / `multi_select` / `picked` / `custom` / `placeholder`；`options` **必填**且是数组 |
 * | 选项 | 只有 `label`（必填字符串）/ `description`（可选字符串）|
 * | 类型 | `multi_select` 布尔；`picked` / `custom` 字符串数组；其余字符串 |
 *
 * ⚠ **权威校验仍在 core**（`ContentSchemaCache.validate`）。这一份只给 AI tool
 *   在调用前挡脏数据、把错误说清楚（带 `items[i].options[j].label` 这类路径）。
 *
 * @param raw AI 给的原始 JSON
 */
export function validateAsk(raw: unknown): ActionValidation<AskPayload> {
	const bad = (message: string): ActionValidation<AskPayload> => ({ ok: false, message });

	if (!isRecord(raw)) {
		return bad('ask 的 payload 必须是对象，形如 { $type: "ask", items: [...] }。');
	}
	if (raw['$type'] !== 'ask') {
		return bad('ask 的 payload 里 $type 必须是 "ask"。');
	}
	for (const key of Object.keys(raw)) {
		if (key !== '$type' && key !== 'items') {
			return bad(`ask 的 payload 不认识字段「${key}」；只认 $type / items。`);
		}
	}

	const items = raw['items'];
	if (!Array.isArray(items) || items.length === 0) {
		return bad('ask 的 items 必须是非空数组（最小合法形态是「一个空问题组」：items: [{ options: [] }]）。');
	}

	const ITEM_KEYS = new Set(['header', 'question', 'options', 'multi_select', 'picked', 'custom', 'placeholder']);
	const OPTION_KEYS = new Set(['label', 'description']);

	for (const [index, item] of items.entries()) {
		if (!isRecord(item)) return bad(`ask.items[${index}] 必须是对象。`);
		for (const key of Object.keys(item)) {
			if (!ITEM_KEYS.has(key)) {
				return bad(`ask.items[${index}] 不认识字段「${key}」；只认 ${[...ITEM_KEYS].join(' / ')}。`);
			}
		}
		for (const key of ['header', 'question', 'placeholder'] as const) {
			const field = item[key];
			if (field !== undefined && typeof field !== 'string') {
				return bad(`ask.items[${index}].${key} 必须是字符串（现在给的是 ${typeof field}）。`);
			}
		}
		if (item['multi_select'] !== undefined && typeof item['multi_select'] !== 'boolean') {
			return bad(`ask.items[${index}].multi_select 必须是布尔值。`);
		}
		for (const key of ['picked', 'custom'] as const) {
			const field = item[key];
			if (field !== undefined && !isStringArray(field)) {
				return bad(`ask.items[${index}].${key} 必须是字符串数组。`);
			}
		}

		const options = item['options'];
		if (!Array.isArray(options)) {
			return bad(`ask.items[${index}].options 必须是数组（可以为空）。`);
		}
		for (const [optionIndex, option] of options.entries()) {
			const where = `ask.items[${index}].options[${optionIndex}]`;
			if (!isRecord(option)) return bad(`${where} 必须是对象。`);
			for (const key of Object.keys(option)) {
				if (!OPTION_KEYS.has(key)) return bad(`${where} 不认识字段「${key}」；只认 label / description。`);
			}
			if (typeof option['label'] !== 'string') return bad(`${where}.label 必须是字符串（必填）。`);
			const description = option['description'];
			if (description !== undefined && typeof description !== 'string') {
				return bad(`${where}.description 必须是字符串。`);
			}
		}
	}

	const view = sectionViewOf(raw);
	if (!isAskPayload(view)) {
		return bad('ask 的 payload 解释不出问卷视图（这是本文件的 bug，不是数据问题）。');
	}
	return { ok: true, payload: view };
}

/**
 * `ask` 的 action 定义 —— 注册表里 `ask` 这一项。
 *
 * `editable: false` 在三个阶段都成立：**改结构**（加删问题 / 选项）是建卡另一条路径，
 * 不是本章渲染器的事；`interactive` 只在作答期（`edit` / `interact`）为 true。
 */
export const askAction: ActionDefinition<AskPayload, 'ask'> = {
	type: 'ask',
	capabilities: (phase) => {
		if (phase === 'freeze') return { editable: false, interactive: false };
		return { editable: false, interactive: true };
	},
	validate: validateAsk,
	ui: { render: renderUi },
	text: { render: renderText },
};

