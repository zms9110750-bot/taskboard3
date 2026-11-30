/**
 * 科技树的**一列**（一个物理列）—— `techtree/` 目录内私有：不从这里对外导出。
 *
 * ## ⚠ 它 ≠ 用户说的「列」
 *
 * 用户 `2026-12-01`：
 * > 「11条分两列装的时候。这个两列是一个组件。……而不是分两列以后要两个组件」
 *
 * ⇒ 「一层排 1 列还是 2 列」是 **`TreeLayerGroup`** 的形态；
 *   本文件只是它内部画**一个物理列**的砖 —— 一层有 2 列时，它被同一个
 *   `TreeLayerGroup` 调两次，而不是变成两个「列组件」。
 *
 * ## 列自己管理自己的纵向排版
 *
 * 用户 `2026-11-24`：
 * > 「让列成为一个组件。内部管理。」
 * > 「一个横幅的占位（包括间距），让他变成0.5卡高。也就是说两个横幅=1卡（包括间距）」
 *
 * 坐标由 `lanePlansOf()` / `foldPlanOf()` 按列独立算（纯函数，和主组件共用同一份
 * —— 主组件只用它给连线拿矩形）。本组件不写任何 y 计算：拿到 `lane.items`
 * （含 top/height）与组横幅的 `span`（含 pillTop）直接画。
 *
 * ## 为什么用 Fragment 而不是包一层 `<div>`
 *
 * 卡片 / 横幅都是相对 `.tb3t-stage` 绝对定位的，多包一层会改掉定位基准和点击层级；
 * 列只是「渲染单元」，不是一个盒子。
 */

import { memo } from 'react';
import type { ReactNode } from 'react';

import type { TreeLane, TreeMetrics } from '../../pure/tree-layout.ts';
import { TreeCard } from '../TreeCard.tsx';
import { TreeGroupBlock } from './TreeGroupBlock.tsx';
import { TREE_HEADER_HEIGHT } from './tree-css.ts';
import type { BannerView, CardItem } from './tree-plans.ts';

/* ══════════════════════════════════════════════════════════════
 * 一、卡片层（memo —— hover 时不重建）
 * ══════════════════════════════════════════════════════════════ */

/** 卡片层属性。 */
export interface CardsLayerProps {
	/** 这一层要画的卡（组内成员由组块自己传，坐标已经是相对矩形内容区）。 */
	readonly items: readonly CardItem[];
	readonly metrics: TreeMetrics;
	readonly selectedId: string | null;
	readonly kindLabelOf: (kind: string) => string;
	/** 模板显示名；`undefined` = 不画模板 badge（产品当前就是这种，见 TreeCard 文件头）。 */
	readonly templateLabelOf: ((ref: string) => string) | undefined;
	readonly onSelect: (cardId: string) => void;
	readonly onHoverChange: ((cardId: string | null) => void) | undefined;
	/** 可以折叠的节点（有子卡）。 */
	readonly foldable: ReadonlySet<string>;
	/** 当前折叠的节点。 */
	readonly folded: ReadonlySet<string>;
	/** 「N 张」的数量查询。 */
	readonly badgeCountOf: (id: string) => number;
	readonly onToggleFold: (id: string, folded: boolean) => void;
	/**
	 * 卡片坐标的额外顶边偏移。
	 *
	 * 画布层 = `TREE_HEADER_HEIGHT`（列头占用）；组内层 = `0`（已经在矩形内容坐标里）。
	 */
	readonly topOffset: number;
}

/**
 * 卡片层 —— 只是把布局算好的位置套到 `TreeCard` 上。
 *
 * ⚠ `memo` 的意义：`hoverId` **不在**它的 props 里 ⇒ hover 只重画 SVG 线层，
 *   卡片 DOM 不重建（设计图 ③）。默认浅比较即可 —— 调用方要保证回调 / 卡片数组
 *   的引用稳定。
 *
 * ⚠ 卡片本体在 `../TreeCard.tsx`（独立组件，有独立预览 `dev/preview/treecard/`）。
 *   这里只负责：把 `node` 的层号 / 警告 / 盒子翻译成 `TreeCard` 的 props。
 */
export const CardsLayer = memo(function CardsLayer(props: CardsLayerProps): ReactNode {
	return (
		<>
			{props.items.map((item) => {
				const isFoldable = props.foldable.has(item.card.id);
				const isFolded = props.folded.has(item.card.id);

				return (
					/*
					 * 卡片槽：TreeCard 自己仍占满这个槽（left/top 归零），
					 * 折叠角标则用 **inset（right/bottom）** 钉在槽的内右下角。
					 *
					 * 为什么需要这层：角标必须相对「卡片矩形」定位才能 `right:10px;bottom:10px`。
					 * 把按钮留在画布层、用 left/top 算「右下」时，它必然骑在 2px 边框上
					 * —— 这正是 #50 的现象（不同文本换行还会漂）。
					 */
					<div
						key={item.card.id}
						className="tb3t-card-slot"
						data-card-slot={item.card.id}
						style={{
							left: item.box.left,
							top: props.topOffset + item.box.top,
							width: props.metrics.cardWidth,
							height: props.metrics.cardHeight,
						}}
					>
						<TreeCard
							card={item.card}
							kindLabel={props.kindLabelOf(item.card.template.kind)}
							templateLabel={props.templateLabelOf?.(item.card.template.ref) ?? ''}
							selected={item.card.id === props.selectedId}
							{...(item.node.warning === undefined ? {} : { warning: item.node.warning })}
							layer={item.node.layer}
							onSelect={props.onSelect}
							onHoverChange={props.onHoverChange}
							style={{
								left: 0,
								top: 0,
								width: props.metrics.cardWidth,
								height: props.metrics.cardHeight,
							}}
						/>
						{/*
						 * ── 折叠控件：有子卡的节点才有（用户 2026-11-24） ──
						 *
						 * 用户原话：「这个箭头，放的不太对。挡住东西了。放在卡的右下角。并且不用三角形。用加号。
						 *   而且还要现实数字。默认数字。鼠标放上去他就变成加号。展开以后就是减号，不显示数字了。」
						 *
						 * ⇒ 一个控件、三态：
						 *   折叠且未 hover  → 数字（后代数）
						 *   折叠且 hover    → ＋
						 *   已展开          → －（不显示数字）
						 * 位置：卡片**内部右下角**，`right:10px;bottom:10px`（#50：不压边框、不随内容漂移）。
						 */}
						{isFoldable ? (
							<button
								type="button"
								className={`tb3t-fold${isFolded ? ' is-folded' : ' is-open'}`}
								data-fold-toggle={item.card.id}
								data-folded={isFolded ? '1' : '0'}
								title={isFolded ? '展开这一棵子树' : '折叠这一棵子树'}
								aria-label={isFolded ? '展开' : '折叠'}
								aria-expanded={!isFolded}
								onClick={(event) => {
									event.stopPropagation();
									props.onToggleFold(item.card.id, !isFolded);
								}}
							>
								{isFolded ? (
									<>
										<span className="tb3t-fold__count">
											{String(props.badgeCountOf(item.card.id))}
										</span>
										<span className="tb3t-fold__plus" aria-hidden="true">
											+
										</span>
									</>
								) : (
									<span className="tb3t-fold__minus" aria-hidden="true">
										−
									</span>
								)}
							</button>
						) : null}
					</div>
				);
			})}
		</>
	);
});

/* ══════════════════════════════════════════════════════════════
 * 二、一列
 * ══════════════════════════════════════════════════════════════ */

/** 列组件的属性。 */
export interface TreeColumnProps {
	/** 这一列的排版结果（y 已经按列独立算好）。 */
	readonly lane: TreeLane;
	/** 这一列要画的卡（组内成员已剔除，改由 FoldRect 包着画）。 */
	readonly items: readonly CardItem[];
	/** 这一列的折叠组（胶囊两态都在，矩形只在展开时存在）。 */
	readonly banners: readonly BannerView[];
	readonly metrics: TreeMetrics;
	readonly selectedId: string | null;
	readonly kindLabelOf: (kind: string) => string;
	readonly templateLabelOf: ((ref: string) => string) | undefined;
	readonly onSelect: (cardId: string) => void;
	readonly onHoverChange: ((cardId: string | null) => void) | undefined;
	readonly foldable: ReadonlySet<string>;
	readonly folded: ReadonlySet<string>;
	readonly badgeCountOf: (id: string) => number;
	readonly onToggleFold: (id: string, folded: boolean) => void;
}

/**
 * 一个物理列（`techtree/` 目录内私有）。
 *
 * @param props 见 `TreeColumnProps`
 */
export function TreeColumn(props: TreeColumnProps): ReactNode {
	const { metrics, items, banners } = props;
	return (
		<>
			<CardsLayer
				items={items}
				metrics={metrics}
				selectedId={props.selectedId}
				kindLabelOf={props.kindLabelOf}
				foldable={props.foldable}
				folded={props.folded}
				badgeCountOf={props.badgeCountOf}
				onToggleFold={props.onToggleFold}
				templateLabelOf={props.templateLabelOf}
				onSelect={props.onSelect}
				onHoverChange={props.onHoverChange}
				topOffset={TREE_HEADER_HEIGHT}
			/>

			{banners.map((banner) => (
				<TreeGroupBlock
					key={`group:${banner.group.id}`}
					groupId={banner.group.id}
					label={banner.label}
					open={banner.open}
					count={banner.count}
					span={banner.span}
					onToggle={() => {
						/* 折叠 → 展开传 false；展开 → 收起传 true。 */
						props.onToggleFold(banner.group.id, banner.open);
					}}
				>
					<CardsLayer
						items={banner.members}
						metrics={metrics}
						selectedId={props.selectedId}
						kindLabelOf={props.kindLabelOf}
						foldable={props.foldable}
						folded={props.folded}
						badgeCountOf={props.badgeCountOf}
						onToggleFold={props.onToggleFold}
						templateLabelOf={props.templateLabelOf}
						onSelect={props.onSelect}
						onHoverChange={props.onHoverChange}
						topOffset={0}
					/>
				</TreeGroupBlock>
			))}
		</>
	);
}
