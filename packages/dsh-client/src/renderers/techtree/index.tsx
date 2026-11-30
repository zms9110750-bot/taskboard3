/**
 * 科技树（V1）—— **外壳**：筛选 / 折叠 / 布局编排 + 滚动 + 命中 + 图例 / 页脚。
 *
 * ## 坐标 / 路径全部来自已定稿的 `pure/tree-layout.ts`
 *
 * | 要画什么 | 谁算的 |
 * |---|---|
 * | 每张卡的列 / 行 | `layoutTree()` |
 * | 每列的纵向排版（含折叠组占位） | `lanePlansOf()` → `foldPlanOf()`（`../pure/tree-layout.ts` / `tree-plans.ts`） |
 * | 父子拱弧 / 任意两卡连线的 `d` | `TreeEdgeLayer.tsx` 的 `buildEdges()`（底层仍是 `parentEdgePathsOf` / `linkCurve`） |
 * | 画布尺寸 | `canvasSizeOf()` |
 *
 * 本文件**不重算任何坐标** —— 布局那 990 行有 29 条测试钉着，重算等于换一套真值。
 * 这里只有「画」的决定：卡片尺寸、颜色、箭头、hover 淡化、图例、空态。
 *
 * ## 文件地图（#46 组件拆分）
 *
 * | 文件 | 负责 | 参数 → 形态 |
 * |---|---|---|
 * | `index.tsx`（本文件） | 外壳：编排 + 滚动 + 空态 + 页脚 | — |
 * | `TreeLayerGroup.tsx` | **一层**：层名 + 1..2 个物理列、该层所有卡 / 组块 | `columns.length` → 1 列 / 2 列（**同一个组件**） |
 * | `TreeColumn.tsx` | 目录内私有：一个物理列 | 列内 items / banners |
 * | `TreeGroupBlock.tsx` | 组块 | 展开 / 收起 |
 * | `TreeEdgeLayer.tsx` | 连线层（图例 + 几何 + SVG，无状态） | edges / active / dim |
 * | `tree-plans.ts` | 排版编排（纯函数） | 布局 + 折叠组 → 每列坐标 |
 * | `tree-css.ts` | CSS 真值转发 + 与 CSS 同步的几何常量 + 注入 | — |
 * | `../TreeCard.tsx` | 一张卡（已独立，有自己的预览） | 状态色 / 未读 / 选中 |
 *
 * ## 用户 `2026-11-19` 要的交互，逐条落在哪
 *
 * | # | 交互 | 实现位置 |
 * |---|---|---|
 * | 1 | 科技树视图（一列一层） | `layoutTree()` 的 `column` → 每列排版 → 卡片绝对定位 |
 * | 2 | 箭头，尖端贴目标卡边 | `TreeEdgeLayer` 的 `<marker refX=9 orient=auto>`；路径终点就是盒子边 |
 * | 3 | hover 时**无关的边淡到 25%**，相连的加粗加深 | `activeId = hoverId ?? selectedId`；`.is-dim` / `.is-active` + 光晕 |
 * | 4 | 筛选后不匹配的卡**隐藏**（不是变淡） | `visibleCardIds()` 决定画不画；隐藏卡**不进布局、不出 DOM** |
 * | 5 | 搜索后不匹配的卡**隐藏** | 同上（`TreeFilterCriteria.search`） |
 * | 6 | 搜索回车 / 点「前往」→ 打开指定编号详情 | 由**外层**用 `jumpTargetOf()` + `onSelect` 完成（本组件受控，不持搜索框） |
 *
 * ⚠ 第 3 与第 4/5 是**两种不同处理**：hover 只改 SVG 线层的 class（卡还在），
 * 筛选/搜索直接让卡从渲染树里消失。
 *
 * ## 受控
 *
 * 卡片数据 / 选中 / hover / 筛选条件全部由外面给；本组件不拉数据、不发请求。
 * `hoverId` 特意做成**受控 prop**（而不是内部 `useState`）—— 这样「无关边淡到
 * 25%」这个效果在 SSR 里也能断言（传 `hoverId="DC01"` 直接出静态 HTML）。
 *
 * ## 样式在哪
 *
 * `TECHTREE_CSS` 真值在 `pure/techtree-css.ts`，本目录的 `tree-css.ts` 转发它、
 * 并提供 `injectTechTreeStyles()` 给预览注入。卡片里的圆点 / 徽章 / 编号沿用
 * `styles.ts` 已有的 `.dot` / `.badge` / `.card-id` 类名，所以颜色**只有一份真值**。
 */

import { useId, useMemo } from 'react';
import type { ReactNode } from 'react';

import { TASK_STATES } from '@taskboard/protocol';

import { isEndedStatus, stateLabel, unreadSides } from '../../pure/card-view.ts';
import type { GroupableCard } from '../../pure/sibling-groups.ts';
import { badgeCountOf, treeFoldOf } from '../../pure/tree-fold.ts';
import { isFiltering, treeCardsOf, visibleCardIds } from '../../pure/tree-filter.ts';
import type { TreeFilterCriteria } from '../../pure/tree-filter.ts';
import { canvasSizeOf, lanePlansOf, layoutTree } from '../../pure/tree-layout.ts';
import type { TreeGroup } from '../../pure/ui-state.ts';
import type { Card } from '../../types.ts';
import { useUiState } from '../../use-ui-state.ts';
import { StatusDot } from '../StatusDot.tsx';
import { TreeEdgeLayer, buildEdges } from './TreeEdgeLayer.tsx';
import type { EdgeView } from './TreeEdgeLayer.tsx';
import { TreeLayerGroup } from './TreeLayerGroup.tsx';
import type { BandView, ColumnPlan } from './TreeLayerGroup.tsx';
import { TREE_HEADER_HEIGHT, TREE_METRICS } from './tree-css.ts';
import { foldPlanOf } from './tree-plans.ts';
import type { BannerView, CardItem } from './tree-plans.ts';

/*
 * 视觉规格 / CSS 真值 / 注入 —— 都从 `tree-css.ts` 转发。
 * 旧路径（`renderers/TechTree.tsx`）的 import 方拿到的仍是同一批符号。
 */
export {
	GROUP_BANNER_HEIGHT,
	GROUP_BANNER_PITCH,
	TECHTREE_CSS,
	TECHTREE_STYLE_ID,
	TREE_DIM_OPACITY,
	TREE_HEADER_HEIGHT,
	TREE_METRICS,
	injectTechTreeStyles,
} from './tree-css.ts';

/* 关系图例（画在工具栏，不在画布里）—— 连线层持有「关系 → 颜色/线型/箭头」的真值。 */
export { TREE_LEGEND, TreeLegend } from './TreeEdgeLayer.tsx';
export type { TreeLegendItem } from './TreeEdgeLayer.tsx';

/* ══════════════════════════════════════════════════════════════
 * 一、组件属性
 * ══════════════════════════════════════════════════════════════ */

/** 科技树属性 —— 数据、选中、hover、筛选全部由外面给。 */
export interface TechTreeProps {
	/** 本空间的全部卡（**不是**筛过的 —— 筛选在本组件内做，才能 SSR 断言「隐藏」）。 */
	readonly cards: readonly Card[];
	/** 选中的卡（右栏详情由外层渲染；这里只画选中框）。`null` = 没选。 */
	readonly selectedId: string | null;
	/**
	 * 正在 hover 的卡。**受控**：省略 = 没有 hover。
	 *
	 * ⚠ 做成受控是为了让「无关的边淡到 25%」能被 SSR 断言 —— 传一个 id 直接出静态 HTML。
	 */
	readonly hoverId?: string | null;
	/** 筛选 / 搜索条件；省略 = 不过滤。 */
	readonly filter?: TreeFilterCriteria;
	/** 类别中文名（从模板清单查；不传显示英文 id —— 不编中文）。 */
	readonly kindLabelOf?: (kind: string) => string;
	/**
	 * 模板显示名（从模板清单查）。
	 *
	 * 省略 = 卡片上**不画**模板 badge（科技树设计图的卡片只有类别 + 领域，
	 * 产品当前就是这个形态）；传了 = 多一个 `badge--template`
	 * （列表行 `CardRow` 那种「类别 / 领域 / 模板」三个 label）。
	 */
	readonly templateLabelOf?: (ref: string) => string;
	/**
	 * 用户显式**折叠**的 id；省略 = 读本组件正在看的空间（`workspaceId`）的 UI 状态。
	 *
	 * ⚠ 省略时本组件自己订阅 store —— 那是预览 / SSR 直接渲染本组件的形态；
	 *   产品里 `Workspace` 会把**它那个入口正在看的空间**的那一份显式传进来。
	 */
	readonly foldedIds?: readonly string[];
	/** 用户显式**展开**的 id；省略 = 读本组件正在看的空间（`workspaceId`）。 */
	readonly expandedIds?: readonly string[];
	/** 点折叠三角；省略 = 写本组件正在看的空间（`workspaceId`）。 */
	readonly onToggleFold?: (id: string, folded: boolean) => void;
	/**
	 * 组的定义；省略 = 读本组件正在看的空间（`workspaceId`）的 UI 状态。
	 *
	 * 组只影响**布局**：折叠的组把成员藏起来、在原位置画一个组节点。
	 */
	readonly groups?: readonly TreeGroup[];
	/**
	 * 本组件正在看的空间 id（裁定 B-8；lead `2026-11-28`）。
	 *
	 * 只在上面四个 prop 省略时才用得上：折叠态 / 组从**这个空间**读、也写回**这个空间**。
	 * 省略（`''`）= 不加载、不保存、**操作被忽略**（没有空间可归属 —— 旧实现同样如此）。
	 * 产品里由 `Workspace` 把四个 prop 显式传好，不依赖这个默认。
	 */
	readonly workspaceId?: string;
	/** 点最左「根卡」窄列；省略 = 不渲染那一列（预览 / 测试）。 */
	readonly onRootColumnClick?: () => void;
	/** 根卡关系视图是否正开着（给窄列高亮）。 */
	readonly rootColumnOpen?: boolean;
	/** 点一张卡。 */
	readonly onSelect: (cardId: string) => void;
	/** hover 变化（离开时传 `null`）。省略 = 不响应 hover（仍可点选）。 */
	readonly onHoverChange?: (cardId: string | null) => void;
}

/* ══════════════════════════════════════════════════════════════
 * 二、主组件
 * ══════════════════════════════════════════════════════════════ */

/**
 * 科技树画布。
 *
 * @param props 见 `TechTreeProps`
 */
export function TechTree(props: TechTreeProps): ReactNode {
	const metrics = TREE_METRICS;
	const kindLabelOf = props.kindLabelOf ?? ((kind: string): string => kind);

	/* ── ① 筛选 / 搜索：隐藏不匹配的卡（不是变淡） ── */
	const status = props.filter?.status;
	const kind = props.filter?.kind;
	const domain = props.filter?.domain;
	const search = props.filter?.search;
	const unread = props.filter?.unread;

	const filtering = isFiltering(props.filter);

	/*
	 * 折叠态 / 组：省略 props 时读**本组件正在看的空间**（`workspaceId`）那一份。
	 *
	 * 裁定（B-8，lead `2026-11-28`）：三个入口各持自己的 `viewingId`（由 `Workspace`
	 * 传进来 / 显式 props），一处切空间不会改掉另一处正在看的东西。
	 * `workspaceId` 省略（预览 / SSR 直接渲染本组件）⇒ `''` ⇒ 不加载、不保存、
	 * 操作被忽略（没有空间可归属；旧实现同样如此）。
	 */
	const ui = useUiState(props.workspaceId ?? '');
	const foldedIds = props.foldedIds ?? ui.snapshot.folded;
	const expandedIds = props.expandedIds ?? ui.snapshot.expanded;
	const onToggleFold = props.onToggleFold ?? ui.setFolded;

	/*
	 * 子树折叠（用户 2026-11-24）：
	 * 默认判据 = 自己终结 + 后代全终结 + 无用户未读 + 有子卡 + 不在 expanded 里。
	 * 折叠 ⇒ **整棵后代不参与布局**（只留折叠节点自己）。
	 */
	const foldState = useMemo(() => {
		const nodes = props.cards.map((card) => {
			const rawParent = card.relations.parent;
			return {
				id: card.id,
				parent: typeof rawParent === 'string' && rawParent !== '' ? rawParent : null,
				ended: isEndedStatus(card.status),
				userUnread: unreadSides(card.unread).left,
			};
		});
		return treeFoldOf(nodes, foldedIds, expandedIds);
	}, [props.cards, foldedIds, expandedIds]);

	const filteringVisibleIds = useMemo<ReadonlySet<string>>(
		() => visibleCardIds(props.cards, { status, kind, domain, search, unread }),
		[props.cards, status, kind, domain, search, unread],
	);
	/*
	 * 兄弟归组（用户 2026-11-24）：
	 *   折叠中的组 ⇒ 成员不参与布局（和子树折叠同一个隐藏来源）；
	 *   在原位置画一个组节点替代。
	 * 组只影响布局，不碰卡数据。
	 */
	const groups = props.groups ?? ui.snapshot.groups;
	const groupableCards = useMemo<readonly GroupableCard[]>(
		() =>
			props.cards.map((card) => ({
				id: card.id,
				title: card.title,
				parent: card.relations.parent,
			})),
		[props.cards],
	);
	const foldedIdSet = useMemo(() => new Set(foldedIds), [foldedIds]);
	/*
	 * 组的两种状态都要能被点到（用户 2026-11-24「组展开了就收不回来了」）。
	 *
	 * ⇒ 这里**不再只算折叠中的组**，而是算出「这个空间里所有还有成员的组」，
	 *   折叠态只决定两件事：
	 *     ① 折叠 ⇒ 除锚点外的成员藏起来（不参与布局）
	 *     ② 横幅画在哪（折叠 ⇒ 占锚点位置；展开 ⇒ 画在成员区域上方）
	 *
	 * 为什么折叠时留第一个成员当锚点：藏光了就没有 box 可放横幅了，
	 * 而且成员本来就在布局里占位置，留锚点位置不跳。
	 */
	const groupPlan = useMemo(() => {
		const present = new Set(props.cards.map((card) => card.id));
		const presentGroups = groups.filter((group) =>
			group.memberIds.some((id) => present.has(id)),
		);
		const anchors = new Map<string, string>();
		const hidden = new Set<string>();
		for (const group of presentGroups) {
			if (!foldedIdSet.has(group.id)) continue;
			const anchor = group.memberIds.find((id) => present.has(id));
			if (anchor === undefined) continue;
			anchors.set(group.id, anchor);
			for (const id of group.memberIds) {
				if (id !== anchor && present.has(id)) hidden.add(id);
			}
		}
		return { presentGroups, anchors, hidden };
	}, [props.cards, groups, foldedIdSet]);
	const groupHidden = groupPlan.hidden;
	const rootCardCount = useMemo(
		() => groupableCards.filter((card) => card.parent === null).length,
		[groupableCards],
	);
	/* 三个隐藏来源取交集：筛选掉的 + 子树折叠的 + 组折叠的，都不参与布局。 */
	const visibleIds = useMemo<ReadonlySet<string>>(() => {
		if (foldState.hidden.size === 0 && groupHidden.size === 0) return filteringVisibleIds;
		const out = new Set<string>();
		for (const id of filteringVisibleIds) {
			if (foldState.hidden.has(id)) continue;
			if (groupHidden.has(id)) continue;
			out.add(id);
		}
		return out;
	}, [filteringVisibleIds, foldState, groupHidden]);
	const treeCards = useMemo(
		() => treeCardsOf(props.cards, visibleIds),
		[props.cards, visibleIds],
	);

	/* ── ② 布局（已定稿算法，不重算） ── */
	const layout = useMemo(() => layoutTree(treeCards), [treeCards]);

	const cardById = useMemo(
		() => new Map(props.cards.map((card) => [card.id, card])),
		[props.cards],
	);
	/*
	 * 基础列排版只提供「顺序 + 列号 + 列宽」；纵向 y 在 `foldPlanOf()` 里
	 * 统一按折叠块重新累加（组要作为一个整体占位，成员卡不能散落在别的卡之间）。
	 */
	const baseLanePlans = useMemo(() => lanePlansOf(layout, metrics), [layout, metrics]);

	/**
	 * ②.5 折叠展开的纵向占位 —— 纯函数在 `tree-plans.ts`（零 React）。
	 *
	 * 用户 `2026-11-28`（#49）：展开**不能上移、不能覆盖上方内容**，只能向下推后续内容。
	 * 用户 `2026-11-24`：列内独立累加 —— 某列收起一个组，只有该列后面的 item 上移。
	 */
	const foldPlan = useMemo(
		() =>
			foldPlanOf({
				baseLanePlans,
				presentGroups: groupPlan.presentGroups,
				foldedIdSet,
				groupableCards,
				cardById,
				groups,
				metrics,
			}),
		[baseLanePlans, groupPlan.presentGroups, foldedIdSet, groupableCards, cardById, groups, metrics],
	);

	const lanePlans = foldPlan;
	const groupBanners = foldPlan.views;
	const items = foldPlan.items;

	const canvas = useMemo(
		() => ({
			width: canvasSizeOf(layout, metrics).width,
			height: lanePlans.stageHeight,
		}),
		[layout, metrics, lanePlans.stageHeight],
	);

	const edges = useMemo(
		() => buildEdges(props.cards, layout, lanePlans.boxes),
		[props.cards, layout, lanePlans.boxes],
	);

	/*
	 * 组里的所有成员都由 `FoldRect` / `FoldPill` 画（展开在矩形里，收起只剩胶囊）。
	 * 不能再让画布层重复画一遍，否则会从胶囊/矩形下面露出成员卡。
	 */
	const renderItems = useMemo<readonly CardItem[]>(() => {
		if (groupBanners.length === 0) return items;
		const hide = new Set<string>();
		for (const banner of groupBanners) {
			for (const member of banner.members) hide.add(member.card.id);
		}
		return items.filter((item) => !hide.has(item.card.id));
	}, [items, groupBanners]);

	/*
	 * ── ③ 列背景 + 列头（每个**物理栏**一条） ──
	 *
	 * 栏高取该列自己的排版结果（`lanePlans.lanes[].bottom`）——
	 * 列与列独立之后，每列高度可以不同，不再从全局行表推。
	 *
	 * 列头：不折栏之后「一个逻辑层 = 一个物理列」⇒ 一层只有一个列头，
	 * 不再有「第 N 层 · 第 M 栏」这种同层多栏的后缀（`2026-11-24` 取消自动换列）。
	 */
	const bandByLane = useMemo(() => {
		const out = new Map<number, BandView>();
		for (const band of layout.bands) {
			const plan = lanePlans.lanes.find((one) => one.lane === band.column);
			const bottom = plan?.bottom ?? metrics.padding;
			out.set(band.column, {
				column: band.column,
				layer: band.layer,
				height: TREE_HEADER_HEIGHT + bottom + Math.round(metrics.padding / 2),
			});
		}
		return out;
	}, [layout.bands, lanePlans.lanes, metrics.padding]);

	/* 折叠组件按**所在物理栏**分组（列渲染单元只画自己那一列）。 */
	const bannersByLane = useMemo(() => {
		const out = new Map<number, readonly BannerView[]>();
		for (const banner of groupBanners) {
			const list = out.get(banner.lane) ?? [];
			out.set(banner.lane, [...list, banner]);
		}
		return out;
	}, [groupBanners]);

	/*
	 * ── ④ 一层 = 一个 `TreeLayerGroup` ──
	 *
	 * 老实现是「一列一个 TreeColumn」；用户 `2026-12-01` 纠正：**因数量分出来的两列
	 * 是同一个组件**。所以这里先按**逻辑层**聚列（1 列 / 2 列），再交给层组件 ——
	 * 层组件内部决定怎么摆，不再由外壳决定「有几个列组件」。
	 */
	const layers = useMemo(() => {
		interface LayerDraft {
			readonly layer: number;
			band: BandView | undefined;
			readonly columns: ColumnPlan[];
		}
		const byLayer = new Map<number, LayerDraft>();
		for (const lane of lanePlans.lanes) {
			const band = bandByLane.get(lane.lane);
			const layer = band?.layer ?? lane.lane;
			let entry = byLayer.get(layer);
			if (entry === undefined) {
				entry = {
					layer,
					band: band === undefined ? undefined : { ...band },
					columns: [],
				};
				byLayer.set(layer, entry);
			} else if (band !== undefined && entry.band !== undefined && band.height > entry.band.height) {
				/* 同一层有 2 列时，列背景取两列里更高的那个。 */
				entry.band = { ...entry.band, height: band.height };
			}
			entry.columns.push({
				lane,
				items: renderItems.filter((item) => item.node.column === lane.lane),
				banners: bannersByLane.get(lane.lane) ?? [],
			});
		}
		return [...byLayer.values()].sort((a, b) => a.layer - b.layer);
	}, [lanePlans.lanes, bandByLane, renderItems, bannersByLane]);

	/* ── ⑤ hover / 选中 ⇒ 相连的边高亮，无关的淡到 25% ── */
	const nodeIds = useMemo(() => new Set(layout.nodes.map((node) => node.id)), [layout]);
	const rawActiveId = props.hoverId ?? props.selectedId;
	/* hover 到一张被筛掉的卡（状态残留）时不要「全部变淡」—— 当作没有 hover。 */
	const activeId = rawActiveId !== null && rawActiveId !== undefined && nodeIds.has(rawActiveId)
		? rawActiveId
		: null;

	const edgeViews = useMemo<readonly EdgeView[]>(() => {
		if (activeId === null) {
			return edges.map((edge) => ({ edge, active: false, dim: false }));
		}
		return edges.map((edge) => {
			const active = edge.from === activeId || edge.to === activeId;
			return { edge, active, dim: !active };
		});
	}, [edges, activeId]);

	/* 先画无关的（淡），再画相连的（盖在上面）。 */
	const orderedEdgeViews = useMemo<readonly EdgeView[]>(() => {
		if (activeId === null) return edgeViews;
		return [...edgeViews.filter((one) => !one.active), ...edgeViews.filter((one) => one.active)];
	}, [edgeViews, activeId]);

	const markerPrefix = useId().replace(/[^a-zA-Z0-9_-]/g, '');

	/* ── ⑥ 空态：两种要分开说 ── */
	if (props.cards.length === 0) {
		return (
			<div className="tb3t-root" data-view="tech-tree">
				<div className="tb3t-empty" data-empty="space">
					这个空间还没有卡。
				</div>
			</div>
		);
	}
	if (layout.nodes.length === 0) {
		return (
			<div className="tb3t-root" data-view="tech-tree">
				<div className="tb3t-empty" data-empty="filtered">
					没有匹配的卡（共 {String(props.cards.length)} 条被筛选 / 搜索隐藏）。
				</div>
			</div>
		);
	}

	const orphanCount = layout.warnings.filter((one) => one.kind === 'orphan').length;
	const cycleCount = layout.warnings.filter((one) => one.kind === 'cycle').length;
	const stageWidth = canvas.width;
	const stageHeight = canvas.height + TREE_HEADER_HEIGHT;

	return (
		<div
			className="tb3t-root"
			data-view="tech-tree"
			data-filtering={filtering ? 'true' : 'false'}
			data-selected={props.selectedId ?? ''}
		>
			<div className="tb3t-canvas-row">
				{/*
				 * 最左「根卡」窄列（用户 2026-11-24：「加一个列头吧。一个很窄的一个列。
				 * 可以点击。进去以后只有一个关系区作为详情」）。
				 *
				 * ⚠ 它是**装饰层 + 点击热区**，不参与 `layoutTree` 的分层。
				 */}
				{props.onRootColumnClick === undefined ? null : (
					<button
						type="button"
						className={`tb3t-rootcol${props.rootColumnOpen === true ? ' is-open' : ''}`}
						data-root-column
						title="点开根卡关系（成组 / 收纳）"
						onClick={props.onRootColumnClick}
					>
						<span className="tb3t-rootcol__label">根卡</span>
						<span className="tb3t-rootcol__count">{String(rootCardCount)}</span>
					</button>
				)}
				<div className="tb3t-scroll" data-canvas-scroll>
					<div
						className="tb3t-stage"
						data-stage
						data-card-count={String(layout.nodes.length)}
						data-edge-count={String(edges.length)}
						style={{ width: stageWidth, height: stageHeight }}
					>
						{/* SVG 线层：箭头 / 关系色 / hover 淡化都在这层 */}
						<TreeEdgeLayer
							edges={orderedEdgeViews}
							markerPrefix={markerPrefix}
							width={canvas.width}
							height={canvas.height}
						/>

						{/*
						 * 每层一个 `TreeLayerGroup` —— 「一层」是画布上的渲染单元。
						 *
						 * 为什么不是「一列一个」：用户 2026-12-01 明确「因数量分出来的两列是
						 * **一个**组件」。层组件内部按 `columns`（1..2）决定摆一列还是两列。
						 * 层叠靠 CSS 的 z-index：band 0 / svg 1 / 卡 2 / 横幅 3 —— 所以层把
						 * band 和卡画在一起，线仍然在带底色之上、在卡片之下。
						 */}
						{layers.map((plan) => (
							<TreeLayerGroup
								key={`layer:${String(plan.layer)}`}
								layer={plan.layer}
								band={plan.band}
								columns={plan.columns}
								metrics={metrics}
								selectedId={props.selectedId}
								kindLabelOf={kindLabelOf}
								templateLabelOf={props.templateLabelOf}
								onSelect={props.onSelect}
								onHoverChange={props.onHoverChange}
								foldable={foldState.foldable}
								folded={foldState.folded}
								badgeCountOf={(id) => badgeCountOf(foldState, id)}
								onToggleFold={onToggleFold}
							/>
						))}
					</div>
				</div>
			</div>

			{/* 画布下面：状态图例（圆点 + 中文名，不只靠颜色）+ 布局警告 */}
			<div className="tb3t-footer" data-footer>
				<div className="tb3t-footer__states" data-state-legend>
					<span className="tb3t-footer__label">状态圆点</span>
					{TASK_STATES.map((state) => (
						<span className="tb3t-footer__state" key={state} data-state={state}>
							<StatusDot status={state} size={5} />
							<span>{stateLabel(state)}</span>
						</span>
					))}
				</div>
				<div
					className={layout.warnings.length > 0 ? 'tb3t-footer__warn has-warning' : 'tb3t-footer__warn'}
					data-warnings={String(layout.warnings.length)}
					title={
						layout.warnings.length === 0
							? undefined
							: layout.warnings.map((one) => one.detail).join('\n')
					}
				>
					{layout.warnings.length === 0
						? '▲ = 布局警告（孤儿 / 环）'
						: `▲ 布局警告 ${String(layout.warnings.length)} 条（孤儿 ${String(orphanCount)} / 环 ${String(cycleCount)}）`}
				</div>
			</div>
		</div>
	);
}
