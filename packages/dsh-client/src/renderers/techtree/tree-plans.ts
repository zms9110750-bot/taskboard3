/**
 * 科技树的**排版编排** —— 纯函数：把「布局 + 折叠组」变成「每一列的卡片/组块坐标」。
 *
 * ## 为什么单独一个文件
 *
 * 这段逻辑原本在 `TechTree.tsx` 的 `useMemo` 里（约 200 行）：**零 React、零 DOM**
 * （只算数字和对象）。抽成纯 `.ts` 之后：
 *
 * - 主组件只负责「调它 + 把结果传给列组件」，不再被 200 行排版淹没；
 * - 它可以被 `node --test` 直接跑（本仓库规则 6：测试跑源码，不跑产物）。
 *
 * ## 它在整条链里的位置
 *
 * ```text
 * layoutTree()        → 每张卡的 column / row（逻辑层 / 行）
 * lanePlansOf()       → 每列的基础纵向排版（等步进，不含折叠组）
 * foldPlanOf()（本文件）→ 折叠组当一个整体块重新累加 y；输出最终 boxes / items / 组横幅
 * ```
 *
 * ⚠ **列内独立累加**（用户 `2026-11-24`「让列成为一个组件。内部管理。」）：
 *   某一列收起一个组，只有该列后面的 item 上移，别的列纹丝不动。
 *   所以这里按 `lanes` 逐个累加 `cursor`，不存在「全局行表」。
 */

import {
	FOLD_HEADER_ADVANCE,
	FOLD_PILL_HEIGHT,
	foldSpanOf,
	lanePlansOf,
} from '../../pure/tree-layout.ts';
import type {
	FoldSpan,
	TreeBox,
	TreeLane,
	TreeLayoutNode,
	TreeMetrics,
} from '../../pure/tree-layout.ts';
import type { GroupableCard } from '../../pure/sibling-groups.ts';
import { groupLabelOf } from '../../pure/sibling-groups.ts';
import type { TreeGroup } from '../../pure/ui-state.ts';
import type { Card } from '../../types.ts';

/* ══════════════════════════════════════════════════════════════
 * 一、视图数据（列 / 组块 / 卡片层共用）
 * ══════════════════════════════════════════════════════════════ */

/** 一张卡 + 它的位置（布局里已经有坐标，这里只加盒子）。 */
export interface CardItem {
	readonly card: Card;
	readonly node: TreeLayoutNode;
	readonly box: TreeBox;
}

/** 一组折叠加容器的渲染数据（由本文件算好，列只负责画）。 */
export interface BannerView {
	readonly group: TreeGroup;
	readonly label: string;
	readonly open: boolean;
	readonly count: number;
	/** 这个组落在哪个物理列（= `TreeLane.lane`）。 */
	readonly lane: number;
	/** 胶囊与矩形**共用的**左边缘 / 宽度 / 顶边（`foldSpanOf` 的唯一来源）。 */
	readonly span: FoldSpan;
	/** 展开时放进矩形里的成员卡（坐标已换成矩形内容坐标）。 */
	readonly members: readonly CardItem[];
}

/* ══════════════════════════════════════════════════════════════
 * 二、`lanePlansOf()` 的返回类型（不重新定义形状）
 * ══════════════════════════════════════════════════════════════ */

/** 基础列排版的结果（`lanePlansOf()` 的产物，只提供顺序 + 列号 + 列宽）。 */
export type BaseLanePlans = ReturnType<typeof lanePlansOf>;

/* ══════════════════════════════════════════════════════════════
 * 三、排版
 * ══════════════════════════════════════════════════════════════ */

/** `foldPlanOf()` 的输入。 */
export interface FoldPlanInput {
	/** 基础列排版只提供「顺序 + 列号 + 列宽」；纵向 y 在这里统一按折叠块重新累加。 */
	readonly baseLanePlans: BaseLanePlans;
	/** 这个空间里所有还有成员的组（折叠态只决定成员藏不藏、横幅画在哪）。 */
	readonly presentGroups: readonly TreeGroup[];
	/** 用户显式折叠的 id。 */
	readonly foldedIdSet: ReadonlySet<string>;
	/** 全部卡（算组内还有几个成员在）。 */
	readonly groupableCards: readonly GroupableCard[];
	/** id → 卡。 */
	readonly cardById: ReadonlyMap<string, Card>;
	/** 组的定义（`groupLabelOf` 的编号来自它的下标）。 */
	readonly groups: readonly TreeGroup[];
	/** 卡片尺寸 / 间距。 */
	readonly metrics: TreeMetrics;
}

/** `foldPlanOf()` 的输出。 */
export interface FoldPlan {
	/** 每列（含折叠后的最终 item 序列）。 */
	readonly lanes: readonly TreeLane[];
	/** 节点 id → 最终矩形（画边用）。 */
	readonly boxes: ReadonlyMap<string, TreeBox>;
	/** 画布高（最高列的底边 + 下留白）。 */
	readonly stageHeight: number;
	/** 全部组横幅（按列、再按 top 排序）。 */
	readonly views: readonly BannerView[];
	/** 画布层的卡（包含组内成员 —— 主组件会再剔一遍）。 */
	readonly items: readonly CardItem[];
}

/**
 * 算折叠展开的纵向占位。
 *
 * ## 为什么不是「横幅绝对定位盖在卡上」
 *
 * 用户 `2026-11-28`（#49）：展开**不能上移、不能覆盖上方内容**，只能向下推后续内容。
 * ⇒ 组是**一个纵向块**：从胶囊 top 开始占 `span.height`，块内成员卡从
 *   `FOLD_HEADER_ADVANCE = 40px` 处开始连续排；块后面的普通卡整体后移。
 *   40 = 胶囊 32 + 矩形 padding-top 24 − 顶边重叠 16 —— 扣掉重叠才不会多出 16。
 *
 * ## 两态宽度同源
 *
 * 胶囊与矩形都只读 `foldSpanOf()` 返回的 `span.width`；宽度从**锚点卡的列宽**来，
 * 不按展开后的成员重新外扩（旧实现左右各加 6px，两态差 12px）。
 *
 * @param input 见 `FoldPlanInput`
 */
export function foldPlanOf(input: FoldPlanInput): FoldPlan {
	const { baseLanePlans, metrics } = input;
	const baseBoxes = baseLanePlans.boxes;
	interface BaseItem {
		readonly node: TreeLayoutNode;
		readonly box: TreeBox;
		readonly lane: number;
	}
	const baseItemById = new Map<string, BaseItem>();
	for (const lane of baseLanePlans.lanes) {
		for (const item of lane.items) {
			const box = baseBoxes.get(item.node.id);
			if (box !== undefined) {
				baseItemById.set(item.node.id, { node: item.node, box, lane: lane.lane });
			}
		}
	}

	/*
	 * 组的成员必须先收成「一个块」：组内卡按行序连续排，别的卡不能插在中间。
	 * 否则一个组 [A, C] 中间夹着非成员 B 时，矩形会把 B 也圈进去。
	 */
	interface GroupMeta {
		readonly group: TreeGroup;
		readonly open: boolean;
		readonly lane: number;
		readonly memberIds: readonly string[];
		readonly anchorId: string;
	}
	const groupByMember = new Map<string, GroupMeta>();
	for (const group of input.presentGroups) {
		const ids = group.memberIds.filter((id) => baseItemById.has(id));
		const firstId = ids[0];
		if (firstId === undefined) continue;
		const first = baseItemById.get(firstId);
		if (first === undefined) continue;
		ids.sort(
			(a, b) =>
				(baseItemById.get(a)?.node.row ?? 0) - (baseItemById.get(b)?.node.row ?? 0),
		);
		const anchorId = ids[0];
		if (anchorId === undefined) continue;
		const meta: GroupMeta = {
			group,
			open: !input.foldedIdSet.has(group.id),
			lane: first.lane,
			memberIds: ids,
			anchorId,
		};
		for (const id of ids) groupByMember.set(id, meta);
	}

	const boxes = new Map<string, TreeBox>();
	const itemById = new Map<string, CardItem>();
	const views: BannerView[] = [];
	const presentIds = new Set(input.groupableCards.map((card) => card.id));

	const lanes = baseLanePlans.lanes.map((lane) => {
		let cursor = metrics.padding;
		const laneItems: { node: TreeLayoutNode; top: number; height: number }[] = [];
		const emittedGroups = new Set<string>();

		for (const baseItem of lane.items) {
			const node = baseItem.node;
			const card = input.cardById.get(node.id);
			const baseBox = baseBoxes.get(node.id);
			if (card === undefined || baseBox === undefined) continue;

			const meta = groupByMember.get(node.id);
			if (meta !== undefined) {
				if (emittedGroups.has(meta.group.id)) continue;
				emittedGroups.add(meta.group.id);

				const members = meta.memberIds
					.map((id) => {
						const base = baseItemById.get(id);
						const memberCard = input.cardById.get(id);
						if (base === undefined || memberCard === undefined) return undefined;
						return { base, card: memberCard, node: base.node };
					})
					.filter((one): one is { base: BaseItem; card: Card; node: TreeLayoutNode } => one !== undefined);
				if (members.length === 0) continue;

				const anchor = members[0];
				if (anchor === undefined) continue;
				const pillTop = cursor;
				const memberBoxes: TreeBox[] = [];
				if (meta.open) {
					/* 展开：成员卡从矩形内容顶边开始，一张接一张（组内连续）。 */
					let top = pillTop + FOLD_HEADER_ADVANCE;
					for (const member of members) {
						const box: TreeBox = {
							left: member.base.box.left,
							top,
							right: member.base.box.right,
							bottom: top + metrics.cardHeight,
							midX: member.base.box.midX,
							midY: top + metrics.cardHeight / 2,
						};
						memberBoxes.push(box);
						boxes.set(member.card.id, box);
						itemById.set(member.card.id, { card: member.card, node: member.node, box });
						top += metrics.cardHeight + metrics.rowGap;
					}
				} else {
					/* 收起：只留锚点的槽（胶囊），成员卡不画。 */
					const box: TreeBox = {
						left: anchor.base.box.left,
						top: pillTop,
						right: anchor.base.box.right,
						bottom: pillTop + FOLD_PILL_HEIGHT,
						midX: anchor.base.box.midX,
						midY: pillTop + FOLD_PILL_HEIGHT / 2,
					};
					memberBoxes.push(box);
					boxes.set(anchor.card.id, box);
					itemById.set(anchor.card.id, { card: anchor.card, node: anchor.node, box });
				}

				const span = foldSpanOf({
					open: meta.open,
					anchor: {
						left: anchor.base.box.left,
						right: anchor.base.box.right,
						top: pillTop,
					},
					members: memberBoxes,
					gap: metrics.rowGap,
				});
				const relativeMembers = members.map((member, index) => {
					const box = memberBoxes[index];
					if (box === undefined) throw new Error('折叠成员矩形缺失');
					return {
						card: member.card,
						node: member.node,
						box: {
							left: box.left - span.left,
							top: box.top - span.contentTop,
							right: box.right - span.left,
							bottom: box.bottom - span.contentTop,
							midX: box.midX - span.left,
							midY: box.midY - span.contentTop,
						},
					};
				});
				const index = input.groups.indexOf(meta.group);
				views.push({
					group: meta.group,
					label: groupLabelOf(meta.group, index < 0 ? 0 : index),
					open: meta.open,
					count: meta.group.memberIds.filter((id) => presentIds.has(id)).length,
					lane: lane.lane,
					span,
					members: relativeMembers,
				});
				laneItems.push({ node, top: pillTop, height: span.height });
				cursor += span.height + metrics.rowGap;
				continue;
			}

			/* 普通卡：按列内顺序连续排（和 `lanePlansOf` 的旧行为一致）。 */
			const box: TreeBox = {
				left: baseBox.left,
				top: cursor,
				right: baseBox.right,
				bottom: cursor + metrics.cardHeight,
				midX: baseBox.midX,
				midY: cursor + metrics.cardHeight / 2,
			};
			boxes.set(card.id, box);
			itemById.set(card.id, { card, node, box });
			laneItems.push({ node, top: cursor, height: metrics.cardHeight });
			cursor += metrics.cardHeight + metrics.rowGap;
		}

		const last = laneItems[laneItems.length - 1];
		const bottom = last === undefined ? metrics.padding : last.top + last.height;
		return { ...lane, items: laneItems, bottom };
	});

	views.sort((a, b) => a.lane - b.lane || a.span.pillTop - b.span.pillTop);

	let stageHeight = metrics.padding;
	for (const lane of lanes) {
		const candidate = lane.bottom + metrics.padding;
		if (candidate > stageHeight) stageHeight = candidate;
	}
	if (lanes.length === 0) stageHeight = metrics.padding * 2;

	return {
		lanes,
		boxes,
		stageHeight,
		views,
		items: [...itemById.values()],
	};
}
