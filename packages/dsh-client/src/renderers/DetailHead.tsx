/**
 * 详情**头部** —— 标题行 / meta 行 / 动作行 / 墓碑横幅。
 *
 * ## 三行是**三个兄弟 div**，不是一个 flex-wrap 容器
 *
 * 用户 `2026-11-15`：
 * > 「标题独占一行」
 *
 * 旧版 `header.js:69-108` 里标题已经是独立的一行（`detail__head-row`），
 * 但**关系按钮藏在第三行的右端小按钮里**（用户第 2 条：「太隐蔽」）。
 * ⇒ 本组件的结构：
 *
 * ```
 * detail-head
 *  ├ detail-title-row    h2 标题 ……………… ⧉ ×   ← 只有标题 + 图标按钮
 *  ├ detail-meta-row     固定宽度状态列 │ 编号 │ 类别 领域 模板
 *  ├ RelationPanel       卡头行：关系 N │ 父任务 chip … + 派生子任务（可展开）
 *  └ detail-banner       墓碑说明（有才显示）
 * ```
 *
 * ## 关系面板接在哪（`2026-11-20`）
 *
 * 传了 `relations`（`relationsOf()` 的产物）时，第三行**整体**换成
 * `RelationPanel` —— 它的卡头行就是原版 `header.js:94-99` 那一行
 * （`▸ 关系 N` + 父任务 chip + `+ 派生子任务`），展开的正文接在下面。
 * 没传时退回旧的按钮行，老预览不受影响。
 *
 * 标题和 meta **不在同一个父容器的同一行**里 —— 这是结构保证，
 * 不是「CSS 让它看起来像两行」。CDP 断言会量两者的矩形是否纵向重叠。
 *
 * ## ⚠ 状态在最左，是**固定宽度列**（用户 `2026-11-18`）
 *
 * > 「状态需要放在最左边。可交互的东西被 label 顺位放在右边是不合理的。
 * >  如果 label 太长，那么状态按钮的位置甚至会变化。所以他至少放在 label 的左边。
 * >  但我希望他放在编号的左边。」
 *
 * 根因是**「label 太长，状态按钮的位置会变化」**。所以光把它挪到 label 左边
 * 不够 —— 它必须在**不受 label 宽度影响**的容器里。
 *
 * ⇒ `.detail-status-col` 是 `flex: 0 0 92px`（固定宽度），是 meta 行的**第一个**
 *   子元素。它的 left 只由容器的 padding 决定，和后面几个 label 多宽完全无关。
 *   两条 CDP 断言钉住：① status.left < id.left ② 超长 label 下 status.left 不变。
 *
 * ⚠ 结构上还有一道保险：状态是 `head.status`（独立字段），**不在 `head.meta` 数组里**
 *   ⇒ 本文件里只有一个地方能画它，想把它混进 label 行得先改类型。
 *
 * ## 只 map `pure/card-detail.ts` 的表
 *
 * 这里没有「meta 该显示哪几格」「哪个按钮重要」的判断 ——
 * 那些在 `headOf()` / `actionsOf()`，有 55 条单测钉着。
 * 组件只做两件机械的事：
 *
 * 1. `DetailMetaItem.kind` → 交给**一个标签**组件（`MetaLabel`）：`switch` 只决定
 *    「这一格是哪种外形、什么颜色键、有没有悬停提示」，DOM 由 `MetaLabel` 画；
 * 2. `DetailAction.kind` → 一个回调。
 *
 * ## 标签为什么是 `MetaLabel`，而「三个标签」不是组件（用户 `2026-12-01`）
 *
 * > 「状态按钮右边的三个 label，颜色可能不一样。颜色需要外部数据。所以 label 是组件。
 * >  但三个 label 不需要再做一个组件。按钮和三个 label 的这一个行也不用做组件。
 * >  他们只是拼装，让卡面组件引用他们三就行了。」
 *
 * ⇒ 本文件把 `MetaLabel` **引用四次**（编号 / 类别 / 领域 / 模板 —— 模板也是同一个
 *   标签，只是多了 `title`），**没有** `MetaLabelRow`、**没有** `StatusRow`。
 *   颜色表在 `MetaLabelProps`，本文件只把 pure 给的 `tone` 传下去：
 *   领域 / 模板两格 pure 没带 `tone`，因为它们的颜色键**就是它们的名字**
 *   （`badge--domain` / `badge--template`，`styles.ts:424-425`）。
 */

import { useRef } from 'react';
import type { ReactNode } from 'react';

import type { DetailAction, DetailHeadView, DetailMetaItem } from '../pure/card-detail.ts';
import type { RelationsView } from '../pure/relations-block.ts';
import { MetaLabel } from './MetaLabel.tsx';
import { RelationPanel, type RelationDeriveAction } from './RelationPanel.tsx';
import { StatusButton } from './StatusButton.tsx';
import { taskStateOf } from './status-button-model.ts';

/** 组件属性。 */
export interface DetailHeadProps {
	/** `headOf()` 的产物 —— 全部显示决定。 */
	readonly head: DetailHeadView;
	/** 点「关系 N」。 */
	readonly onAddRelation: () => void;
	/** 点「+ 派生子任务」。 */
	readonly onDerive: () => void;
	/**
	 * 关系面板数据（`relationsOf()` 的产物）。
	 *
	 * 传了 ⇒ 动作行由 `RelationPanel` 接管（它的卡头行就是原版
	 * `header.js:94-99` 那一行：关系 N + 父任务 + 派生子任务），
	 * 不再渲染旧的「关系」按钮。
	 * 不传 ⇒ 退回旧的按钮行（`dev/preview/carddetail/` 那种老场景仍然可渲染）。
	 *
	 * 类型是「必选但可为 undefined」，和 `onClose` 同一个理由
	 * （`exactOptionalPropertyTypes` 下可选属性不能显式传 `undefined`）。
	 */
	readonly relations: RelationsView | undefined;
	/** 点关系卡 / 父任务卡。`undefined` = 面板里的卡不跳转。 */
	readonly onJumpRelation: ((cardId: string) => void) | undefined;
	/** 点「×」；`undefined` = 不显示这个按钮。 */
	readonly onClose: (() => void) | undefined;
	/** 点「⧉」（放大）；`undefined` = 不显示这个按钮。 */
	readonly onExpand: (() => void) | undefined;
	/** 兄弟归组面板（用户 2026-11-24：放在关系区里点选成组）。 */
	readonly siblingGroups: ReactNode | undefined;
	/**
	 * 点状态按钮 —— 打开状态菜单。
	 *
	 * 参数是**锚点元素**（状态格 `<span class="detail-status-col">`）：
	 * 菜单是 `position: fixed` 浮层，`StatusMenu` 要拿它量坐标。
	 * `undefined` ⇒ 状态渲染成不可点（预览 / 回归场景），带 `disabledReason`。
	 *
	 * ⚠ 必选但可为 `undefined`（`exactOptionalPropertyTypes` 下不能用 `?:` 传
	 *   一个「可能 undefined」的值，理由同 `onClose`）。
	 */
	readonly onStatusOpen: ((anchor: HTMLElement) => void) | undefined;
}

/**
 * 详情头部。
 *
 * ⚠ `onClose` / `onExpand` 的类型是 `(() => void) | undefined` 而**不是** `?: () => void`
 *   —— `exactOptionalPropertyTypes: true` 下，往可选属性上显式传一个「可能 undefined」
 *   的值会报错（历史上 `size={undefined}` 就是这么被抓住的）。
 *   写成「必选但可为 undefined」就不用条件展开，调用点也不会传错。
 *
 * @param props 见 `DetailHeadProps`
 */
export function DetailHead(props: DetailHeadProps): ReactNode {
	const head = props.head;

	/*
	 * 状态按钮的锚点 —— 菜单是 fixed 浮层，`StatusMenu` 要拿这个格子的矩形定位。
	 * 用 ref 而不是事件对象：`StatusButton` 的回调只上报「被点了」（不传 DOM），
	 * 这样组件本身仍然不认识菜单 / 定位。
	 */
	const statusColRef = useRef<HTMLSpanElement>(null);
	const onStatusOpen = props.onStatusOpen;

	/** `DetailAction.kind` → 回调。**唯一**的机械映射（没有第二个判据）。 */
	const runAction = (action: DetailAction): void => {
		if (action.disabled) return;
		if (action.kind === 'relations') {
			props.onAddRelation();
			return;
		}
		props.onDerive();
	};

	/*
	 * 动作行接进 RelationPanel 时透传的两个展示决定（仍由 pure 判）：
	 *   · derive 的 label / disabled / title；
	 *   · 「+ 添加关系」是否禁用（卡已删除）。
	 * 找不到就省略对应 prop（`exactOptionalPropertyTypes` 下不能传 undefined）。
	 */
	const deriveAction = deriveActionOf(head.actions);
	const relationsAction = relationsActionOf(head.actions);

	return (
		<div className="detail-head">
			{/* ① 标题独占一行：这一行里**没有** meta、没有徽章、没有编号 */}
			<div className="detail-title-row">
				<h2 className="detail-title" data-detail-title>
					{head.title}
				</h2>
				<span className="detail-title-row__spacer" />
				{props.onExpand === undefined ? null : (
					<button
						type="button"
						className="icon-btn"
						data-detail-expand
						title="放大详情"
						onClick={props.onExpand}
					>
						⧉
					</button>
				)}
				{props.onClose === undefined ? null : (
					<button
						type="button"
						className="icon-btn"
						data-detail-close
						title="关闭详情"
						onClick={props.onClose}
					>
						×
					</button>
				)}
			</div>

			{/*
			 * ② meta 行：**状态在最左的固定宽度列**，然后是四格。
			 *
			 * ⚠ 状态**不在** `head.meta` 里（它是 `head.status`）——
			 *   这是类型级保证：本文件里只有这一处能画状态。
			 *   `.detail-status-col` 的 `flex: 0 0 92px` 保证它的 left
			 *   不随后面 label 变宽而漂移（用户 `2026-11-18` 的根因）。
			 */}
			<div className="detail-meta" data-detail-meta>
				<span ref={statusColRef} className="detail-status-col" data-meta="status">
					{onStatusOpen === undefined ? (
						/* 预览 / 回归场景：没接菜单 ⇒ 只读态（仍是按钮外形 + 原因） */
						<StatusButton
							status={taskStateOf(head.status.status)}
							size="md"
							interactive={false}
							disabledReason="当前场景没有接状态菜单"
						/>
					) : (
						<StatusButton
							status={taskStateOf(head.status.status)}
							size="md"
							onOpen={() => {
								const anchor = statusColRef.current;
								if (anchor !== null) onStatusOpen(anchor);
							}}
						/>
					)}
				</span>
				{head.meta.map((item) => (
					<MetaItem key={item.kind} item={item} />
				))}
			</div>

			{/*
			 * ③ 动作行：关系（折叠面板头）+ 派生子任务。
			 *
			 * 传了 `relations` ⇒ **整个动作行由 `RelationPanel` 接管**：
			 * 面板的卡头行就是原版 `header.js:94-99` 那一行
			 * （`关系 N` + 父任务 chip + `+ 派生子任务`），
			 * 展开后正文接在下面。这也是用户 `2026-11-11`
			 * 「父任务栏要在外面（卡头那一行）」的结构保证 ——
			 * 关系和父任务不是浮层里的东西。
			 *
			 * 没传 `relations` ⇒ 退回旧的按钮行（老预览 / 回归场景）。
			 * 两种情况下「派生子任务」**都在**（任务书：不许删）。
			 */}
			{props.relations === undefined ? (
				<div className="detail-actions" data-detail-actions>
					{head.actions.map((action) => (
						<button
							key={action.kind}
							type="button"
							className={[
								'ghost-btn',
								'detail-action',
								action.emphasis === 'primary' ? 'is-primary' : '',
							]
								.filter((one) => one !== '')
								.join(' ')}
							data-action-kind={action.kind}
							data-emphasis={action.emphasis}
							disabled={action.disabled}
							title={action.title}
							onClick={() => runAction(action)}
						>
							<span className="detail-action__label">{action.label}</span>
							{action.badge === null ? null : (
								<span className="detail-action__badge">{action.badge}</span>
							)}
						</button>
					))}
				</div>
			) : (
				<RelationPanel
					variant="a"
					relations={props.relations}
					onJump={props.onJumpRelation ?? noop}
					onAddRelation={props.onAddRelation}
					onDerive={props.onDerive}
					{...(deriveAction === null ? {} : { derive: deriveAction })}
					{...(relationsAction === null ? {} : { addRelationDisabled: relationsAction.disabled })}
					{...(props.siblingGroups === undefined ? {} : { siblingGroups: props.siblingGroups })}
				/>
			)}

			{/* ④ 墓碑横幅：`banner` 为 null 时不渲染（pure 判的） */}
			{head.banner === null ? null : (
				<div className="detail-banner" data-detail-banner>
					{head.banner}
				</div>
			)}
		</div>
	);
}

/**
 * 空回调 —— `onJumpRelation` 省略时给 `RelationPanel` 的 `onJump`。
 *
 * 面板必须能独立渲染（用户要单独看），所以 `onJump` 是必选 prop；
 * 接进详情时调用方总会传（`Workspace` 传 `onSelect`）。
 */
function noop(): void {
	/* 故意为空：省略跳转能力的场景（预览 / 回归）点关系卡不做事。 */
}

/**
 * 从动作表里取「+ 派生子任务」的展示决定。
 *
 * 判决在 `pure/card-detail.ts` 的 `actionsOf()`，这里只是**形状转换**：
 * `DetailAction` → `RelationDeriveAction`（面板不依赖 card-detail 的类型）。
 *
 * @param actions `head.actions`
 */
function deriveActionOf(actions: readonly DetailAction[]): RelationDeriveAction | null {
	const found = actions.find((one) => one.kind === 'derive');
	if (found === undefined) return null;
	return { label: found.label, disabled: found.disabled, title: found.title };
}

/**
 * 从动作表里取「关系」那条 —— 只为把 `disabled`（卡已删除）传给面板的
 * 「+ 添加关系」按钮。
 *
 * @param actions `head.actions`
 */
function relationsActionOf(actions: readonly DetailAction[]): DetailAction | null {
	return actions.find((one) => one.kind === 'relations') ?? null;
}

/**
 * 一格 meta —— **只决定「哪种标签」**，DOM 全在 `MetaLabel` 里。
 *
 * `switch` 仍是穷尽的（`DetailMetaItem` 加一个成员，这里 `tsc` 会报
 * `never` 不可赋值）—— 但分支体只剩三个参数：外形 / 颜色键 / 悬停提示。
 *
 * | `item.kind` | 外形 | 颜色键 | `title` |
 * |---|---|---|---|
 * | `id` | `card-id`（等宽，透明底）| pure 给的分类色 | 无 |
 * | `kind` | `badge` | pure 给的分类色 | 无 |
 * | `domain` | `badge` | `'domain'`（领域中性档）| 无 |
 * | `template` | `badge` | `'template'`（模板中性档）| 有（完整模板名）|
 *
 * ⚠ 颜色**不在本文件写死色值**，也不在 `MetaLabel` 里写：`tone` 是 CSS 里
 *   真有的键（`styles.ts:414-425`），`MetaLabelProps` 按外形收窄它。
 *
 * @param props 一格
 */
function MetaItem(props: { readonly item: DetailMetaItem }): ReactNode {
	const item = props.item;

	switch (item.kind) {
		case 'id':
			return (
				<MetaLabel shape="id" meta="id" text={item.text} tone={item.tone} title={undefined} />
			);
		case 'kind':
			return (
				<MetaLabel
					shape="badge"
					meta="kind"
					text={item.text}
					tone={item.tone}
					title={undefined}
				/>
			);
		case 'domain':
			return (
				<MetaLabel shape="badge" meta="domain" text={item.text} tone="domain" title={undefined} />
			);
		case 'template':
			return (
				<MetaLabel shape="badge" meta="template" text={item.text} tone="template" title={item.title} />
			);
		default:
			/* 穷尽检查：加成员时下面的断言编译失败。 */
			return exhaustive(item);
	}
}

/** 穷尽检查的落点（`switch` 漏成员时 `item` 不是 `never`）。 */
function exhaustive(item: never): ReactNode {
	throw new Error(`未处理的 meta 种类: ${JSON.stringify(item)}`);
}
