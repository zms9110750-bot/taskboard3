/**
 * **一个问题组** = 问题行（标题 + 灰字说明 + 未选择 / 状态徽章）+ 选项集 + 自填行。
 *
 * ## 参数 → 形态
 *
 * | 参数 | 形态 |
 * |---|---|
 * | `group.multiSelect` | `false` ⇒ **单选**：点一个清同组其它（互斥由父层按 `AskAction` 保证），行首圆点；`true` ⇒ **多选**：可共存，行首方框 |
 * | `readonly` | `false` ⇒ **作答态**：画「未选择」按钮、选项可点、自填行有输入框、左边框随选中亮起；`true` ⇒ **冻结态**：按钮消失、改画状态徽章（未选择 / 都不要 / 已选 N）、未选中行降级成一行文字、行首只画 ✓ |
 * | `group.empty` | `true` ⇒ **空态**：整组只剩一行灰字 `还没有选项。`（不画问题行、不画选项集、不画自填行）|
 * | `group.pickedState` | `unset` / `none` / `picked` 三态 —— 决定「未选择」按钮是否亮起、状态徽章的文字、以及整组左侧 3px 竖线（`data-ask-active`，仅作答态）|
 * | `index` | **问题组序号**。⚠ 不改变任何视觉：组间距是 CSS 的 `.tb3-ask__group + .tb3-ask__group` 管的。它的唯一用途是把作答动作带回 `items[index]` —— 答案是一份 payload，父层必须知道改哪一组 |
 * | `onAsk` | 省略 ⇒ **不画「未选择」按钮、选项不可点、自填框不提交**。⚠ 它和 `readonly` 是两个开关：`readonly={false}` 但没接 `onAsk` 时，标记仍画成「可答」形状（圆点 / 方框），只是点不动 —— 这是拆分前就有的现状，行为等价，没有借机改 |
 *
 * ## 唯一的组件级 state：自填框草稿
 *
 * 「输入即选中」（issue #61）要求**同一帧**里三件事一起发生：自填行选中、
 * 同组其它选项取消、`未选择` 熄灭。选中态只能从 payload 来，而 payload 要等失焦
 * 才写 ⇒ 这里存一份**不落库的草稿**，渲染时用 `askDraftViewOf()` 叠上去：
 *
 * ```
 * draft ──askDraftViewOf()──▶ shown（这一帧真正画的东西）
 * draft ──askCustomCommitOf()─▶ 失焦那一次 PATCH
 * ```
 *
 * **两条判据互逆**（lead `2026-11-28`：显示选中 = 会保存的选中）：只有「已落库的
 * 选中」或「打过字且真有文字」才画选中；只聚焦 / 全空白 ⇒ 什么都不画、也什么都不写。
 * 规则一条都不在这里判：单选清同组、多选共存、空白不算文字，全在 pure 里。
 *
 * ⚠ **整份 ask 的答案仍然是一个 payload**：本组件只持有「正在输入的那一帧」的
 *   草稿，选中态一律从 `props.group`（三态 / picked / customActive）来，
 *   子组件（`AskOptionRow` / `AskCustomRow`）都是纯受控的 —— 谁都不自己存答案。
 */

import { useState, type ReactNode } from 'react';

import {
	askDraftViewOf,
	askStateLabelOf,
	type AskAction,
	type AskCustomDraft,
	type AskGroupView,
} from '../../../pure/section.ts';
import { AskCustomRow } from './AskCustomRow.tsx';
import { AskOptionRow } from './AskOptionRow.tsx';

/* ══════════════════════════════════════════════════════════
   ① 问题行（组内的私有件）
   ══════════════════════════════════════════════════════════ */

/**
 * 问题 + 「未选择」按钮 / 状态徽章。
 *
 * 「未选择」按钮当前就是未选择时**亮起**（黑底白字），点它回到这个状态。
 *
 * 参数 → 形态（不单独成文件：它只是问题组的头部，没有独立用法）：
 *
 * | 参数 | 形态 |
 * |---|---|
 * | `group.question` | `''` ⇒ 不画标题行；非空 ⇒ 粗体标题 |
 * | `group.header` | `''` ⇒ 不画灰字；非空 ⇒ 标题右侧的灰字小字 |
 * | `onClear` | 省略 ⇒ 不画「未选择」按钮（冻结态就是这样）；给 ⇒ 画，且 `pickedState === 'unset'` 时亮起 |
 * | `readonly` | `true` ⇒ 追加状态徽章（`askStateLabelOf` 的三态文案）；`false` ⇒ 不画 |
 *
 * @param props group / readonly / onClear
 */
function AskQuestionHead(props: {
	readonly group: AskGroupView;
	readonly readonly: boolean;
	readonly onClear?: () => void;
}): ReactNode {
	const unset = props.group.pickedState === 'unset';

	return (
		<div className="tb3-ask__qrow">
			{props.group.question === '' ? null : (
				<div className="tb3-ask__question">{props.group.question}</div>
			)}
			{props.group.header === '' ? null : (
				<div className="tb3-ask__header">{props.group.header}</div>
			)}
			{props.onClear === undefined ? null : (
				<button
					type="button"
					className={`ghost-btn tb3-ask__state-btn${unset ? ' is-on' : ''}`}
					title="把这一题重置成「未选择」"
					onClick={props.onClear}
				>
					未选择
				</button>
			)}
			{props.readonly ? (
				<span className="tb3-ask__state-text">{askStateLabelOf(props.group)}</span>
			) : null}
		</div>
	);
}

/* ══════════════════════════════════════════════════════════
   ② 问题组
   ══════════════════════════════════════════════════════════ */

/**
 * 一个问题组 = 问题行 + 选项行们 + 自填行。
 *
 * @param props index / group / readonly / onAsk
 */
export function AskQuestionGroup(props: {
	/** 问题组序号（0 起）—— 作答动作原样带回，父层据此写 `items[index]`。 */
	readonly index: number;
	readonly group: AskGroupView;
	readonly readonly: boolean;
	/** 一次作答动作；`index` 是**这一组**的序号。省略 = 不可作答。 */
	readonly onAsk?: (index: number, action: AskAction) => void;
}): ReactNode {
	const group = props.group;
	const ask = props.onAsk === undefined ? undefined : (action: AskAction) => props.onAsk?.(props.index, action);

	/**
	 * 自填框的输入草稿；`undefined` = 没在输入（一切跟着答案走）。
	 *
	 * ⚠ 草稿是**纯视觉**的：它不写 payload。只有「真的打过字」的那一轮才在失焦时
	 * 落一次 `custom-input` ⇒ 「一次编辑一次 PATCH」的节奏不变。
	 */
	const [draft, setDraft] = useState<AskCustomDraft | undefined>(undefined);

	if (group.empty) {
		return (
			<div className="tb3-ask__group" data-ask-group-empty="1">
				<div className="tb3-sec__placeholder">还没有选项。</div>
			</div>
		);
	}

	/* 没接作答回调 / 冻结态 ⇒ 没有草稿这回事。 */
	const shown = askDraftViewOf(group, props.readonly || ask === undefined ? undefined : draft);

	return (
		<div
			className="tb3-ask__group"
			data-ask-multi={String(shown.multiSelect)}
			data-ask-state={shown.pickedState}
			/*
			 * 选择态：只要**不是未选择**（`picked` / `none`）⇒ 整个问题页左边打边框。
			 * 冻结态不打整页，改打选中选项（见 `AskRow` 的 `is-readonly` + CSS）。
			 */
			data-ask-active={String(!props.readonly && shown.pickedState !== 'unset')}
		>
			<AskQuestionHead
				group={shown}
				readonly={props.readonly}
				{...(ask === undefined ? {} : { onClear: () => ask({ type: 'clear' }) })}
			/>

			<div className="tb3-ask__options">
				{shown.options.map((option) => (
					<AskOptionRow
						key={option.label}
						option={option}
						multiSelect={shown.multiSelect}
						readonly={props.readonly}
						{...(ask === undefined ? {} : { onPick: (label) => ask({ type: 'pick', label }) })}
					/>
				))}
				<AskCustomRow
					group={group}
					picked={shown.customActive}
					/*
					 * 草稿原样给它 —— 即使叠加结果「没有可见变化」（多选 + 空文字：
					 * 比如把「还有配色」删空），输入框也必须跟着草稿显示空串。
					 */
					draft={draft}
					readonly={props.readonly}
					{...(ask === undefined ? {} : { onAsk: ask, onDraft: setDraft })}
				/>
			</div>
		</div>
	);
}
