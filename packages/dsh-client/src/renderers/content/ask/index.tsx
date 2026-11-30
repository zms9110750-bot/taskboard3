/**
 * `ask` action 的渲染器 —— **一个 action 一个文件**（issue #73：从
 * `renderers/AskSection.tsx` 原样迁入，只保留这一份实现）。
 *
 * 拆成 7 个小件，每个只干一件事。
 *
 * ## 数据流（单向，全受控）
 *
 * ```
 * payload(picked / custom) → view → 组件渲染
 * 用户动作 → onAsk(AskAction) → 父层写 payload → 新 view 灌回来
 * ```
 *
 * **选中态是 `AskGroupView.picked` / `.customActive`（答案字段）**，只能从 payload
 * 来、往 payload 去。唯一的例外是**自填框草稿**（`AskGroupCard` 里的一个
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
 * > 用户 2026-11-21：「重构这个组件。还继续细分组件的就细分。不要写胶水代码。
 * > 拿来那么多奇奇怪怪的逻辑。这个组件很难写吗？公开几个参数然后保证内部状态，
 * > 保持逻辑一致性。」
 *
 * ## 组件
 *
 * | 组件 | 职责 | 参数 |
 * |---|---|---|
 * | `AskMark` | 画标记（圆圈 / 方框 / 勾）| picked, multiSelect, readonly |
 * | `AskRow` | 行外壳：标记 + body + 整行点击 | picked, multiSelect, readonly, onSelect?, children |
 * | `AskOptionRow` | 普通选项 = AskRow + 标题/说明 | option, multiSelect, readonly, onPick? |
 * | `AskCustomRow` | 自填行 = AskRow + 输入框 | group, picked, draft, readonly, onDraft?, onAsk? |
 * | `AskGroupHead` | 问题行：问题 + 未选择按钮 | group, readonly, onClear? |
 * | `AskGroupCard` | 问题页 = Head + 若干 Row（**草稿在这里**）| group, readonly, onAsk? |
 * | `AskSection` | 章节 = 若干 GroupCard | sectionId, view, readonly, onAsk? |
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

import { useState, type ReactNode } from 'react';

import type { ActionValidation } from '@taskboard/contracts';

import {
	askCustomCommitOf,
	askDraftViewOf,
	askStateLabelOf,
	isRecord,
	sectionViewOf,
	type AskAction,
	type AskCustomDraft,
	type AskGroupView,
	type AskOptionView,
	type AskSectionView,
	type SectionView,
} from '../../../pure/section.ts';
import type { ActionDefinition, UiRendererProps } from '../../../render-registry.ts';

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
 * 一行可选项。
 *
 * 普通选项和自填行的**唯一差别是 body**：这里只负责
 * 标记 / `is-picked` / 整行热区 —— 两者行为完全一致。
 *
 * 用 `div` + `role="button"` 而不是 `<button>`：自填行的 body 里有 `<input>`，
 * `button` 不能嵌交互控件。用同一种元素就能让两者走完全相同的代码路径。
 */
function AskRow(props: {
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
 * 一个普通选项。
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

/* ══════════════════════════════════════════════════════════
   ④ 自填行
   ══════════════════════════════════════════════════════════ */

/**
 * 「其它（自己填）」行 = `AskRow` + 受控输入框。
 *
 * - 文字：输入中显示 `draft.text`（**组件级草稿**，见 `AskGroupCard`），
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

/* ══════════════════════════════════════════════════════════
   ⑤ 问题行
   ══════════════════════════════════════════════════════════ */

/**
 * 问题 + 「未选择」按钮。
 *
 * 「未选择」按钮当前就是未选择时**亮起**（黑底白字），点它回到这个状态。
 *
 * @param props group / readonly / onClear
 */
export function AskGroupHead(props: {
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
   ⑥ 问题页
   ══════════════════════════════════════════════════════════ */

/**
 * 一个问题页 = 问题行 + 选项行们 + 自填行。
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
 * @param props sectionId / group / readonly / onAsk
 */
export function AskGroupCard(props: {
	readonly sectionId: string;
	readonly group: AskGroupView;
	readonly readonly: boolean;
	readonly onAsk?: (sectionId: string, action: AskAction) => void;
}): ReactNode {
	const group = props.group;
	const ask = props.onAsk === undefined ? undefined : (action: AskAction) => props.onAsk?.(props.sectionId, action);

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
			<AskGroupHead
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

/* ══════════════════════════════════════════════════════════
   ⑦ 章节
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
 * 一个 ask 章节。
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
				<AskGroupCard
					key={index}
					sectionId={props.sectionId}
					group={group}
					readonly={!interactive}
					{...(interactive && props.onAsk !== undefined
						? {
								onAsk: (sectionId: string, action: AskAction) => {
									props.onAsk?.(sectionId, index, action);
								},
							}
						: {})}
				/>
			))}
		</div>
	);
}

/* ══════════════════════════════════════════════════════════
   ⑧ 按阶段分派 / 文本渲染 / 校验 / action 定义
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
 * ⚠ 返回**元素**（不是直接调子组件）：`AskGroupCard` 里有 `useState`（自填草稿），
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

