/**
 * 一个**选项行** —— `.tb3-ask__option` 这个盒子 + 行首的标记。
 *
 * ## 参数 → 形态（判据：一个东西有「由参数决定的多种表现形式」⇒ 它就该是组件）
 *
 * | 参数 | 形态 |
 * |---|---|
 * | `readonly` | **可答**：行首画空心圆 / 方框（示意「能选」）；**冻结**：行首只画 `✓`（选中）或空占位（未选），不画任何「可选中」的形状 |
 * | `multiSelect` | 可答时 `false` ⇒ **圆**（单选，点了清同组其它）；`true` ⇒ **方框**（多选，可与其它共存）|
 * | `option.picked` | `true` ⇒ 行加 `is-picked`（蓝边框 + 淡蓝底）+ 标记填实；`false` ⇒ 素行 |
 * | `option.description` | `''` ⇒ 只有一行 label；非空 ⇒ label + 灰字说明两行 |
 * | `option.label` | 长文字**自然折行**（label 是 `width:100%` 的块级 flex 子项），不截断、不省略 |
 * | `onPick` | 省略 ⇒ 这一行**不可点**（不挂 role / tabIndex / onClick）；给 ⇒ 整行可点 + Enter / Space |
 *
 * ⇒ 冻结 / 可答单选 / 可答多选 × 选中 / 未选 = **6 种可见形态**，另有
 *   「有没有说明」「能不能点」两个正交开关。每个参数都在改看得见的东西，
 *   这就是它必须是一个组件、而不是一堆同形状 props 的理由。
 *
 * ## 为什么行外壳（`AskRow`）和标记（`AskMark`）也住在这个文件
 *
 * 普通选项行和自填行（`AskCustomRow`）的**唯一差别是 body**：标记、`is-picked`、
 * 整行热区、`is-readonly` 全都一样。所以外壳只写一份，自填行 import 它 ——
 * issue #59 / #60 的教训就是「同一个盒子写两套，然后漂了」。
 *
 * 外壳自己也有参数形态（`kind` = option / custom、`picked` / `readonly` /
 * 可不可点），但那正是**上面那张表**的同一组开关；等它长出第三种 body 或
 * 第二种标记时再独立成 `AskRow.tsx`，现在独立只会多一层空壳。
 *
 * 用 `div` + `role="button"` 而不是 `<button>`：自填行的 body 里有 `<input>`，
 * `button` 不能嵌交互控件。用同一种元素两者才能走完全相同的代码路径。
 */

import type { ReactNode } from 'react';

import type { AskOptionView } from '../../../pure/section.ts';

/* ══════════════════════════════════════════════════════════
   ① 标记
   ══════════════════════════════════════════════════════════ */

/**
 * 选中标记。
 *
 * | 相位 | 单选 | 多选 |
 * |---|---|---|
 * | 可作答 | ○ / ● | □ / ■ |
 * | 冻结 | ✓（选中时）| ✓（选中时）|
 *
 * @param props picked / multiSelect / readonly
 */
function AskMark(props: {
	readonly picked: boolean;
	readonly multiSelect: boolean;
	readonly readonly: boolean;
}): ReactNode {
	if (props.readonly) {
		/*
		 * 冻结态：**只有选中项画 ✓**，未选中什么都不画。
		 *
		 * 用户 2026-11-21：「冻结的未选中不需要圆点啊。我什么时候说过要了？
		 * 冻结都不给你动了，你要一个示意"可选择"的东西做什么？
		 * 所以这里的已选择是勾，跟可选择态的圆圈不一样了啊。暗示不可交互」
		 *
		 * ⇒ 空 span 保留只为**占位对齐**（14px），不画任何形状。
		 */
		return (
			<span className="tb3-ask__mark tb3-ask__mark--check" aria-hidden="true">
				{props.picked ? '✓' : ''}
			</span>
		);
	}
	/* 可交互：圆圈（单选）/ 方框（多选） */
	return (
		<span
			className="tb3-ask__mark tb3-ask__mark--box"
			data-multi={String(props.multiSelect)}
			aria-hidden="true"
		/>
	);
}

/* ══════════════════════════════════════════════════════════
   ② 行外壳（普通选项和自填**共用**这一个）
   ══════════════════════════════════════════════════════════ */

/**
 * 一行可选项的外壳。
 *
 * 普通选项和自填行的**唯一差别是 body**：这里只负责
 * 标记 / `is-picked` / 整行热区 —— 两者行为完全一致。
 *
 * @param props kind / optionLabel / picked / multiSelect / readonly / onSelect / children
 */
export function AskRow(props: {
	/** 行的种类 —— 测试/样式用的稳定钩子，不参与行为判断。 */
	readonly kind: 'option' | 'custom';
	/** 选项文字 —— 只用于 `data-ask-option`（预览/测试的稳定钩子），不参与行为。 */
	readonly optionLabel?: string;
	readonly picked: boolean;
	readonly multiSelect: boolean;
	readonly readonly: boolean;
	readonly onSelect?: () => void;
	readonly children: ReactNode;
}): ReactNode {
	const className = ['tb3-ask__option'];
	if (props.kind === 'custom') className.push('tb3-ask__option--custom');
	if (props.picked) className.push('is-picked');
	if (props.readonly) className.push('is-readonly');

	const interactive = !props.readonly && props.onSelect !== undefined;

	return (
		<div
			className={className.join(' ')}
			data-row-kind={props.kind}
			data-picked={String(props.picked)}
			{...(props.optionLabel === undefined ? {} : { 'data-ask-option': props.optionLabel })}
			{...(interactive
				? {
						role: 'button',
						tabIndex: 0,
						onClick: props.onSelect,
						onKeyDown: (event: React.KeyboardEvent) => {
							if (event.key !== 'Enter' && event.key !== ' ') return;
							event.preventDefault();
							props.onSelect?.();
						},
					}
				: {})}
		>
			<AskMark picked={props.picked} multiSelect={props.multiSelect} readonly={props.readonly} />
			{props.children}
		</div>
	);
}

/* ══════════════════════════════════════════════════════════
   ③ 普通选项行
   ══════════════════════════════════════════════════════════ */

/**
 * 一个普通选项（= `AskRow` + 标题 / 说明）。
 *
 * @param props option / multiSelect / readonly / onPick
 */
export function AskOptionRow(props: {
	readonly option: AskOptionView;
	readonly multiSelect: boolean;
	readonly readonly: boolean;
	readonly onPick?: (label: string) => void;
}): ReactNode {
	const label = props.option.label;

	return (
		<AskRow
			kind="option"
			optionLabel={label}
			picked={props.option.picked}
			multiSelect={props.multiSelect}
			readonly={props.readonly}
			{...(props.onPick === undefined ? {} : { onSelect: () => props.onPick?.(label) })}
		>
			<span className="tb3-ask__option-body">
				<span className="tb3-ask__option-label">{label}</span>
				{props.option.description === '' ? null : (
					<span className="tb3-ask__option-desc">{props.option.description}</span>
				)}
			</span>
		</AskRow>
	);
}
