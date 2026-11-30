/**
 * **自填行** —— 「其它（自己填）」= `AskRow` + 受控输入框。
 *
 * ## 参数 → 形态
 *
 * | 参数 | 形态 |
 * |---|---|
 * | `readonly` | `true` ⇒ **不画输入框、不画「自己填：」标签**，只显示已落库的文字（空 ⇒ `（未填写）`）；`false` ⇒ 「自己填：」标签 + 输入框 |
 * | `picked` | `true` ⇒ 行加 `is-picked`（蓝边框 + 淡蓝底）+ 标记填实。⚠ 这个值可能来自**草稿叠加**（见下），不一定是 payload |
 * | `draft` | `undefined` ⇒ 输入框显示答案字段 `group.custom[0]`；有值 ⇒ 显示 `draft.text`（输入中即时跟手） |
 * | `group.placeholder` | `''` ⇒ 输入框灰字用兜底 `其它（自己填）…`；非空 ⇒ 用它 |
 * | `group.multiSelect` | `false` ⇒ 行首圆点（单选：自填与选项互斥）；`true` ⇒ 方框（多选：自填与选项共存）|
 * | `onDraft` / `onAsk` | 省略 ⇒ 这一行不可作答（也不会有草稿）；给 ⇒ 能聚焦 / 输入 / 点 |
 *
 * ## 行为（一条都不许改 —— issue #61 的测试钉在这里）
 *
 * - 文字：输入中显示 `draft.text`（**组件级草稿**，见 `AskQuestionGroup`），
 *   不在输入时显示 `group.custom[0]`（答案字段）
 * - **输入即选中**（issue #61）：`onFocus` / `onInput` 都上报草稿，但**只有打上字**
 *   才显示选中（叠加规则在 `askDraftViewOf()`：已落库的选中 / 打过字且有文字 ⇒ 画；
 *   只聚焦 / 空白 ⇒ 不画）
 * - **落库节奏不变**：只有「真的打过字」的那一轮，才在失焦时发一次 `custom-input`
 *   （lead `2026-11-28`：一次编辑一次 PATCH；否则每敲一个字都写一次库）
 * - **显示选中 = 会保存的选中**（lead `2026-11-28` 裁定）：上面两条是同一枚硬币的
 *   两面，所以屏幕上「自填被选中」⇔ 失焦后会落库，没有「看起来选了其实没保存」
 *   的欺骗态；只聚焦 / 只打空白 ⇒ 界面一个像素不动，也不写库
 *   （用户 `2026-11-21`：「点输入框不是选择（可能只是想刮取/看文字）」）
 * - 点整行 / 点「自己填：」⇒ 上报 `custom-toggle`，父层决定互斥
 * - 点输入框本身**不是 toggle**（不会把已选中的自填取消掉）
 *
 * ⚠ 本组件**自己不存状态**：草稿由 `AskQuestionGroup` 持有（整组的答案是一个
 *   payload，草稿是它上面的一层叠加），这里只收 `draft` + 回调。
 */

import type { ReactNode } from 'react';

import {
	askCustomCommitOf,
	type AskAction,
	type AskCustomDraft,
	type AskGroupView,
} from '../../../pure/section.ts';
import { AskRow } from './AskOptionRow.tsx';

/**
 * 「其它（自己填）」行。
 *
 * @param props group / picked / draft / readonly / onDraft / onAsk
 */
export function AskCustomRow(props: {
	/** 真值视图（`stored` 文字 / 多选标记）。 */
	readonly group: AskGroupView;
	/** 这一行当前是否选中 —— 可能是草稿叠加后的结果。 */
	readonly picked: boolean;
	/** 输入中的草稿；`undefined` = 没在输入。 */
	readonly draft: AskCustomDraft | undefined;
	readonly readonly: boolean;
	/** 草稿变化（`undefined` = 结束输入）。省略 = 这一行不可作答。 */
	readonly onDraft?: (next: AskCustomDraft | undefined) => void;
	readonly onAsk?: (action: AskAction) => void;
}): ReactNode {
	const stored = props.group.custom[0] ?? '';
	const placeholder = props.group.placeholder === '' ? '其它（自己填）…' : props.group.placeholder;
	/** 输入框该显示什么：输入中用草稿，否则用答案里的文字。 */
	const value = props.draft?.text ?? stored;

	/**
	 * 结束输入：先把草稿清掉（回到「跟着答案走」），再按 pure 的判决落库。
	 */
	const commit = (): void => {
		const action = askCustomCommitOf(props.group, props.draft);
		props.onDraft?.(undefined);
		if (action !== undefined) props.onAsk?.(action);
	};

	return (
		<AskRow
			kind="custom"
			picked={props.picked}
			multiSelect={props.group.multiSelect}
			readonly={props.readonly}
			{...(props.onAsk === undefined ? {} : { onSelect: () => props.onAsk?.({ type: 'custom-toggle' }) })}
		>
			{props.readonly ? (
				<span className="tb3-ask__option-body">
					<span className="tb3-ask__option-label">{stored === '' ? '（未填写）' : stored}</span>
				</span>
			) : (
				<>
					{/*
					 * 「自己填：」是**可点的选中入口**（用户 2026-11-21 第 2 条）。
					 * 没有它的话整行都是输入框，只能往里打字、没法「选」这一行。
					 */}
					<button
						type="button"
						className="tb3-ask__custom-label"
						data-ask-custom-label
						onClick={(event) => {
							/* 别冒泡到 AskRow —— 否则会 toggle 两次（选中又取消）。 */
							event.stopPropagation();
							props.onAsk?.({ type: 'custom-toggle' });
						}}
					>
						自己填：
					</button>
					<input
						type="text"
						className="tb3-ask__custom"
						data-ask-custom
						value={value}
						/* 占位符就是空框里的灰字；不再重复「自己填」 */
						placeholder={placeholder}
						/*
						 * 点输入框不 toggle（stopPropagation 阻止外层选中）——
						 * 它只是聚焦；**聚焦本身就等于选中这一行**（issue #61）。
						 */
						onClick={(event) => event.stopPropagation()}
						onMouseDown={(event) => event.stopPropagation()}
						onFocus={() => {
							/*
							 * 聚焦也上报草稿（`edited: false`），但 `askDraftViewOf()` 不画
							 * 选中 —— 只聚焦不写库，界面就不许显示「选了」（lead 2026-11-28：
							 * 显示选中 = 会保存的选中）。真正切到 custom 发生在下一次按键。
							 */
							props.onDraft?.({ text: value, edited: false });
						}}
						onChange={(event) => {
							/* 每次按键更新草稿（`edited: true`）⇒ 选中态立刻跟着走，但仍不落库。 */
							props.onDraft?.({ text: event.target.value, edited: true });
						}}
						onBlur={commit}
						onKeyDown={(event) => {
							/* 别让回车冒泡到父层（比如关详情）。 */
							if (event.key === 'Enter') event.stopPropagation();
						}}
					/>
				</>
			)}
		</AskRow>
	);
}
