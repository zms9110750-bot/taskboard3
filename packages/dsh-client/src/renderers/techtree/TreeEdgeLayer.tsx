/**
 * 科技树的**连线层** —— 关系图例 + 连线几何（纯函数）+ SVG 绘制（无状态）。
 *
 * ## 这个文件收进来的三件事
 *
 * | 东西 | 为什么是「连线」的事 |
 * |---|---|
 * | 六种关系的图例（`TREE_LEGEND` / `TreeLegend`） | 颜色 / 线型 / 箭头**只有连线**用 |
 * | `buildEdges()`：父子拱弧 + `links` 边（含同对多条边的 bend 错开） | 纯几何，不碰 DOM |
 * | `<svg>` 本体：`<defs>` 箭头、光晕、淡化、hover 关系名 | 只按传入的 `edges` / `active` / `dim` 画 |
 *
 * ## 无状态
 *
 * 这一层**不持有任何状态**：hover / 选中由外壳（`index.tsx`）算成
 * `{ edge, active, dim }[]` 传进来（顺序也是外壳排好的 —— 无关的先画、相连的后画）。
 * `markerPrefix` 由外壳用 `useId()` 给出并传进来：箭头 id 必须整棵树唯一，
 * 但它属于「外壳的一次渲染」，不是连线层自己的状态。
 *
 * ## 几何的唯一真值在 `pure/tree-layout.ts`
 *
 * 父子边直接用 `parentEdgePathsOf()`（方向自适应已在该文件测过）；
 * `links` 边用 `linkCurve()` + `toPathData()`。本文件**不重算任何坐标**，
 * 只决定「哪条边、什么颜色、什么时候淡」。
 */

import type { ReactNode } from 'react';

import { RELATION_KINDS, isLinkKindId } from '@taskboard/protocol';
import type { RelationKindId } from '@taskboard/protocol';

import {
	linkCurve,
	parentEdgePathsOf,
	toPathData,
} from '../../pure/tree-layout.ts';
import type { TreeBox, TreeCurve, TreeLayout } from '../../pure/tree-layout.ts';
import type { Card } from '../../types.ts';
import { TREE_HEADER_HEIGHT } from './tree-css.ts';

/* ══════════════════════════════════════════════════════════════
 * 一、关系图例（连线用到的词表；颜色 / 线型在 `pure/techtree-css.ts`）
 * ══════════════════════════════════════════════════════════════ */

/** 图例一项。 */
export interface TreeLegendItem {
	/** 关系 id（`derives` / `dependsOn` / …）。同时是 CSS 的 `data-rel`。 */
	readonly rel: string;
	/** 中文名（来自 `protocol` 的 `RELATION_KINDS`，不在这里编）。 */
	readonly label: string;
	/** 悬停说明。 */
	readonly title: string;
}

/**
 * 六种关系的悬停说明。
 *
 * ⚠ 用 `satisfies Record<RelationKindId, string>`：protocol 的词汇表多/少一种关系时
 *   **这里直接编译失败**，而不是图例静默少一项。
 */
const RELATION_TITLES = {
	derives: '父任务 → 子任务（实线拱弧）',
	dependsOn: '这张卡依赖目标卡（必须先完成）',
	supersedes: '这张卡取代了旧卡',
	constrains: '这张卡限制了目标卡',
	related: '同一条线的工作（无向）',
	references: '只是引用，不是依赖',
} satisfies Record<RelationKindId, string>;

/**
 * 图例六项 —— 顺序和文案都来自 `protocol` 的 `RELATION_KINDS`（单一真值）。
 *
 * 颜色/线型在 `TECHTREE_CSS` 里按 `data-rel` 选：
 * 派生实线灰弧、依赖棕、取代紫、约束红、相关绿虚线、参考灰虚线（设计图 toolbar）。
 */
export const TREE_LEGEND: readonly TreeLegendItem[] = RELATION_KINDS.map((one) => ({
	rel: one.id,
	label: one.displayName,
	title: RELATION_TITLES[one.id],
}));

/**
 * 关系图例（工具栏用）。
 *
 * 单独导出是因为它画在**工具栏**（`Workspace` 的 chrome 区），不在画布里；
 * 但「六项都在」这个断言要能 SSR 到，所以做成组件而不是散在外层的 JSX。
 */
export function TreeLegend(): ReactNode {
	return (
		<div className="tb3t-legend" data-legend>
			{TREE_LEGEND.map((item) => (
				<span className="tb3t-legend__item" key={item.rel} data-rel={item.rel} title={item.title}>
					<svg className="tb3t-legend__svg" width="26" height="14" viewBox="0 0 26 14" aria-hidden="true">
						<path
							className="tb3t-legend__path"
							d={item.rel === 'derives' ? 'M 2 11 Q 11 2, 20 7' : 'M 2 7 L 20 7'}
						/>
						<path className="tb3t-legend__head" d="M 19 3.5 L 25 7 L 19 10.5 Z" />
					</svg>
					<span>{item.label}</span>
				</span>
			))}
		</div>
	);
}

/* ══════════════════════════════════════════════════════════════
 * 二、连线几何（纯函数）
 * ══════════════════════════════════════════════════════════════ */

/** 一条要画的线（几何 + 关系 + 悬停标签位置）。 */
export interface EdgeGeometry {
	readonly key: string;
	readonly from: string;
	readonly to: string;
	/** 关系 id：`derives` 或五种 link id。 */
	readonly rel: string;
	/** 中文名（hover 时画在线上）。 */
	readonly label: string;
	/** `true` = `links` 里的边；`false` = 父子派生边。 */
	readonly isLink: boolean;
	readonly d: string;
	/** 三次贝塞尔中点（标签位置）；父子边不画标签 ⇒ `null`。 */
	readonly labelAt: { readonly x: number; readonly y: number } | null;
}

/** 一条线的绘制态（`active` / `dim` 由外壳按 hover / 选中算好）。 */
export interface EdgeView {
	readonly edge: EdgeGeometry;
	readonly active: boolean;
	readonly dim: boolean;
}

/**
 * 关系标签 → 关系 id。
 *
 * 真实数据里 `relations.links[].label` 是 **LinkKindId**（`'dependsOn'` 这种）；
 * 但预览 / 旧数据里也出现过中文显示名（`'依赖'`）。两种都认，
 * 都不认的回落 `references`（灰虚线）—— **画错颜色比不画线好，但别丢线**。
 *
 * @param label 卡上的关系标签
 */
function resolveLinkRel(label: string): string {
	if (isLinkKindId(label)) return label;
	const byName = RELATION_KINDS.find((one) => one.displayName === label);
	return byName?.id ?? 'references';
}

/**
 * 关系 id → 中文名。
 *
 * @param rel 关系 id
 */
function relationLabel(rel: string): string {
	const hit = RELATION_KINDS.find((one) => one.id === rel);
	return hit?.displayName ?? rel;
}

/**
 * 三次贝塞尔在 `t=0.5` 的点（hover 时关系名标签的位置）。
 *
 * @param curve 曲线
 */
function midPointOf(curve: TreeCurve): { readonly x: number; readonly y: number } {
	return {
		x: (curve.start.x + 3 * curve.c1.x + 3 * curve.c2.x + curve.end.x) / 8,
		y: (curve.start.y + 3 * curve.c1.y + 3 * curve.c2.y + curve.end.y) / 8,
	};
}

/**
 * 一对节点的**无向**键（`related` 是双向的，两个方向要当成同一对来错开）。
 *
 * @param a 一端
 * @param b 另一端
 */
function pairKey(a: string, b: string): string {
	return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

/**
 * 算全部连线。
 *
 * ① 父子边：直接用 `parentEdgePaths()`（方向自适应已经在纯函数里测过）；
 * ② `links` 边：`linkCurve()` + `toPathData()`，同一对节点的多条边用 `bend` 错开
 *    （设计图 ②「同对节点多条边用 bend 错开，不重合」）。
 *
 * ⚠ 两端必须都**在布局里**（= 都可见）。隐藏的卡没有位置，线也不该留着。
 *
 * @param cards 全部卡（顺序决定边顺序，确定性）
 * @param layout 布局结果（只含可见卡）
 * @param boxes 节点 id → 矩形（折叠后的最终坐标）
 */
export function buildEdges(
	cards: readonly Card[],
	layout: TreeLayout,
	boxes: ReadonlyMap<string, TreeBox>,
): readonly EdgeGeometry[] {
	const out: EdgeGeometry[] = [];

	/* ── ① 父子派生边 ── */
	for (const path of parentEdgePathsOf(layout, boxes)) {
		out.push({
			key: `parent:${path.from}>${path.to}`,
			from: path.from,
			to: path.to,
			rel: 'derives',
			label: '派生',
			isLink: false,
			d: path.d,
			labelAt: null,
		});
	}

	/* ── ② links 边：先收集候选，再按「无向对」分配 bend ── */
	interface Candidate {
		readonly from: string;
		readonly to: string;
		readonly rel: string;
		readonly fromBox: TreeBox;
		readonly toBox: TreeBox;
	}
	const candidates: Candidate[] = [];
	for (const card of cards) {
		const fromBox = boxes.get(card.id);
		if (fromBox === undefined) continue;
		for (const link of card.relations.links) {
			const toBox = boxes.get(link.to);
			if (toBox === undefined) continue;
			candidates.push({
				from: card.id,
				to: link.to,
				rel: resolveLinkRel(link.label),
				fromBox,
				toBox,
			});
		}
	}

	const pairCount = new Map<string, number>();
	for (const candidate of candidates) {
		const key = pairKey(candidate.from, candidate.to);
		pairCount.set(key, (pairCount.get(key) ?? 0) + 1);
	}
	const pairSeen = new Map<string, number>();
	for (const candidate of candidates) {
		const key = pairKey(candidate.from, candidate.to);
		const seen = pairSeen.get(key) ?? 0;
		pairSeen.set(key, seen + 1);
		const count = pairCount.get(key) ?? 1;
		/* 居中对齐：n=1 ⇒ 0；n=2 ⇒ ±12；n=3 ⇒ -24/0/+24。 */
		const bend = (seen - (count - 1) / 2) * 24;
		const curve = linkCurve(candidate.fromBox, candidate.toBox, bend);
		out.push({
			key: `link:${candidate.from}>${candidate.to}:${candidate.rel}:${String(seen)}`,
			from: candidate.from,
			to: candidate.to,
			rel: candidate.rel,
			label: relationLabel(candidate.rel),
			isLink: true,
			d: toPathData(curve),
			labelAt: midPointOf(curve),
		});
	}

	return out;
}

/* ══════════════════════════════════════════════════════════════
 * 三、绘制
 * ══════════════════════════════════════════════════════════════ */

/** 连线层属性。 */
export interface TreeEdgeLayerProps {
	/** 要画的线（顺序 = 绘制顺序；外壳已把「无关的」排在前面）。 */
	readonly edges: readonly EdgeView[];
	/** 箭头 marker id 前缀（外壳用 `useId()` 给，整棵树唯一）。 */
	readonly markerPrefix: string;
	/** 画布宽（= `canvasSizeOf().width`）。 */
	readonly width: number;
	/** 画布高（= `canvasSizeOf().height`，不含列头）。 */
	readonly height: number;
}

/**
 * 连线层。
 *
 * @param props 见 `TreeEdgeLayerProps`
 */
export function TreeEdgeLayer(props: TreeEdgeLayerProps): ReactNode {
	const { edges, markerPrefix } = props;
	return (
		<svg
			className="tb3t-links"
			width={props.width}
			height={props.height}
			viewBox={`0 0 ${String(props.width)} ${String(props.height)}`}
			style={{ top: TREE_HEADER_HEIGHT }}
			aria-hidden="true"
			data-links
		>
			<defs>
				{TREE_LEGEND.map((item) => (
					<marker
						key={item.rel}
						id={`${markerPrefix}-arrow-${item.rel}`}
						className={`tb3t-arrow tb3t-arrow--${item.rel}`}
						viewBox="0 0 10 10"
						refX="9"
						refY="5"
						markerWidth="8"
						markerHeight="8"
						markerUnits="userSpaceOnUse"
						orient="auto"
					>
						<path d="M 0 1 L 9 5 L 0 9 z" />
					</marker>
				))}
			</defs>

			{edges.map(({ edge, active, dim }) => (
				<g
					key={edge.key}
					data-edge={edge.rel}
					data-from={edge.from}
					data-to={edge.to}
					data-link={edge.isLink ? 'true' : 'false'}
				>
					{/* 相连的边：宽 10 的低透明度光晕（设计图「加粗 + 加深 + 阴影」） */}
					{active ? (
						<path
							className={`tb3t-edge-glow tb3t-edge--${edge.rel}`}
							d={edge.d}
							data-glow="true"
						/>
					) : null}
					<path
						className={[
							'tb3t-edge',
							`tb3t-edge--${edge.rel}`,
							dim ? 'is-dim' : '',
							active ? 'is-active' : '',
						]
							.filter((one) => one !== '')
							.join(' ')}
						d={edge.d}
						data-dim={dim ? 'true' : 'false'}
						data-active={active ? 'true' : 'false'}
						markerEnd={`url(#${markerPrefix}-arrow-${edge.rel})`}
					/>
					{/* hover 时在相连的 links 边上标关系名（父子边不标） */}
					{active && edge.isLink && edge.labelAt !== null ? (
						<text
							className={`tb3t-edge-label tb3t-edge-label--${edge.rel}`}
							x={edge.labelAt.x}
							y={edge.labelAt.y - 5}
							data-edge-label={edge.rel}
						>
							{edge.label}
						</text>
					) : null}
				</g>
			))}
		</svg>
	);
}
