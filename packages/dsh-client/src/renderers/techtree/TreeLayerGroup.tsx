/**
 * 科技树的**一层**（= 同一逻辑深度的所有卡）—— 对外的那个组件。
 *
 * ## 用户原话（`2026-12-01`，本文件的形状就是照这句定的）
 *
 * > 「我说的因为数量多而挤出来的列。意思是，11条分两列装的时候。**这个两列是一个组件**。
 * >   也就是说这个组件内部怎么分，是一列还是两列，就是这个组件的因为参数变化的表现形式。
 * >   **而不是分两列以后要两个组件**」
 *
 * ⇒ 「一层排成 1 列还是 2 列」是本组件的**形态**，不是本组件的**数量**：
 *   两列时 `columns.length === 2`，两列都画在**同一个** `TreeLayerGroup` 里。
 *
 * ## 参数 → 形态
 *
 * | 参数 | 形态 |
 * |---|---|
 * | `columns.length` | 1 = 一层一列（当前布局总是这样）；2 = 因卡多向右分出的两列，仍是一个组件 |
 * | `band` | 有该层的列背景 + 列头（层名）；`undefined` = 不画（当前不会发生） |
 * | `layer` | 层号（列头文字「第 N 层 · 根卡/子卡/…」由本组件翻译） |
 *
 * ## ⚠ 现状：layout 永远给 1 个物理列
 *
 * `pure/tree-layout.ts` 在 `2026-11-24` 已按用户要求**取消自动换列**
 * （「取消那个自动换列的功能。有了组和折叠进行排版。」）⇒ `column === layer`，
 * 一层只有一个 `TreeLane`。本组件仍按 **1..2 个物理列** 设计：
 * 若以后"因数量向右分列"回来（同一个 `layer` 出现两个 `column`），
 * 这里一行都不用改 —— 两列天然落在同一个组件里。
 *
 * ## 列头只有一条（不是每列一条）
 *
 * 原来列头跟着「物理列」画；收进本组件后它跟着**层**画：一封层名 + 该层所有列。
 * 一列时与旧 DOM 逐字节一致；两列时列头横跨两列（宽度 = 首列 left → 末列 right）。
 *
 * ## 连线端点不在这里
 *
 * 连线层是**整块 SVG**（一条边跨两层，`d` 是画布绝对坐标），画在 stage 上、卡片下面。
 * 把它按层切开会让 z-index / 坐标基准都变，属于「改布局」而不是「拆组件」——
 * 所以由 `TreeEdgeLayer.tsx` 统一画，本组件只画卡与组块。
 */

import type { ReactNode } from 'react';

import type { TreeLane, TreeMetrics } from '../../pure/tree-layout.ts';
import { TreeColumn } from './TreeColumn.tsx';
import type { BannerView, CardItem } from './tree-plans.ts';

/* ══════════════════════════════════════════════════════════════
 * 一、类型
 * ══════════════════════════════════════════════════════════════ */

/** 列背景 + 列头的渲染数据（高度由该层所有列的排版结果取最大）。 */
export interface BandView {
	/** 列号（`data-band`；= 该层第一列的 `lane`）。 */
	readonly column: number;
	/** 逻辑层号（列头文字 / `data-layer`）。 */
	readonly layer: number;
	/** 列背景盒高（= 列头高 + 该列内容底边 + 半留白）。 */
	readonly height: number;
}

/** 本层的一个物理列：排版结果 + 该列要画的卡 + 该列的组块。 */
export interface ColumnPlan {
	readonly lane: TreeLane;
	readonly items: readonly CardItem[];
	readonly banners: readonly BannerView[];
}

/** 一层的渲染数据。 */
export interface LayerPlan {
	readonly layer: number;
	readonly band: BandView | undefined;
	/** 1..2 个物理列（见文件头「参数 → 形态」）。 */
	readonly columns: readonly ColumnPlan[];
}

/** 层组件属性。 */
export interface TreeLayerGroupProps {
	/** 逻辑层号。 */
	readonly layer: number;
	/** 列背景 + 列头；`undefined` = 不画（当前不会发生）。 */
	readonly band: BandView | undefined;
	/** 这一层的物理列（1 或 2）。 */
	readonly columns: readonly ColumnPlan[];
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

/* ══════════════════════════════════════════════════════════════
 * 二、层名
 * ══════════════════════════════════════════════════════════════ */

/** 层的中文名（第 5 层往后只显示层号 —— 亲缘词太长，没有信息增量）。 */
const LAYER_NAMES = ['根卡', '子卡', '孙卡', '曾孙卡', '玄孙卡'] as const;

/**
 * 层号 → 列头文字。
 *
 * @param layer 逻辑层号（0 = 根）
 */
function layerLabel(layer: number): string {
	const name = LAYER_NAMES[layer];
	return name === undefined ? `第 ${String(layer)} 层` : `第 ${String(layer)} 层 · ${name}`;
}

/* ══════════════════════════════════════════════════════════════
 * 三、组件
 * ══════════════════════════════════════════════════════════════ */

/**
 * 一层（列头 + 1..2 个物理列的所有卡 / 组块）。
 *
 * @param props 见 `TreeLayerGroupProps`
 */
export function TreeLayerGroup(props: TreeLayerGroupProps): ReactNode {
	const { band, columns } = props;
	const first = columns[0];
	const last = columns[columns.length - 1];

	/*
	 * 列头锚在**首列左边缘**，宽度覆盖到**末列右边缘**：
	 * 一列时 = 旧行为（`left = lane.x`、`width = lane.width`）；
	 * 两列时 = 一条层名横跨两列（不再是「第 N 层 · 第 M 栏」两条）。
	 */
	const bandLeft = first === undefined ? 0 : first.lane.x;
	const bandWidth =
		first === undefined || last === undefined
			? 0
			: last.lane.x + last.lane.width - first.lane.x;

	/*
	 * ────── 本组件的核心：1 列还是 2 列，由 `columns` 决定，画在同一个组件里 ──────
	 *
	 * ⚠ 破坏性验证的落点就是这一行：改成 `props.columns.slice(0, 1)`（永远 1 列）后，
	 *   2 列的夹具必须变红（第二列的卡整列消失）。见报告「破坏性验证」。
	 */
	const shownColumns = props.columns;

	return (
		<>
			{band === undefined || first === undefined ? null : (
				<div
					className="tb3t-band"
					data-band={String(band.column)}
					data-layer={String(props.layer)}
					style={{ left: bandLeft, top: 0, width: bandWidth, height: '2em', marginBottom: 8 }}
				>
					<span className="tb3t-band__title">{layerLabel(props.layer)}</span>
				</div>
			)}

			{shownColumns.map((column) => (
				<TreeColumn
					key={`lane:${String(column.lane.lane)}`}
					lane={column.lane}
					items={column.items}
					banners={column.banners}
					metrics={props.metrics}
					selectedId={props.selectedId}
					kindLabelOf={props.kindLabelOf}
					templateLabelOf={props.templateLabelOf}
					onSelect={props.onSelect}
					onHoverChange={props.onHoverChange}
					foldable={props.foldable}
					folded={props.folded}
					badgeCountOf={props.badgeCountOf}
					onToggleFold={props.onToggleFold}
				/>
			))}
		</>
	);
}
