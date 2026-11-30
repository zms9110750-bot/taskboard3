/**
 * 科技树的**组块** —— 一个兄弟组在画布上的那一个纵向块（胶囊 + 虚线矩形 + 成员）。
 *
 * ## 参数 → 形态
 *
 * | 参数 | 形态 |
 * |---|---|
 * | `open` | 展开 = 胶囊 + 矩形（成员在矩形里）；收起 = **只有胶囊**，矩形在 DOM 里不存在 |
 * | `count` | 胶囊上「N 张」（成员数） |
 * | `span` | 胶囊 / 矩形的左边缘、宽度、顶边、内容高 —— **两态同一个来源** |
 * | `children` | 展开时矩形里的成员卡（坐标已由排版换成矩形内容坐标） |
 *
 * ## ⚠ 宽度只有 `span.width` 一个来源
 *
 * 收起时非锚点成员根本不在 DOM 里；如果展开时按成员重新算宽度，两态就会差几像素
 * （旧实现左右各外扩 6px）。⇒ 胶囊和矩形都只读 `span.width`，物理上不可能各写一遍。
 *
 * ## 成员为什么由调用方传 `children`
 *
 * 成员是「卡片层」渲染出来的（`CardsLayer`，带折叠角标 / 选中 / hover），
 * 组块不重复实现那套槽位逻辑；它只负责「套进矩形的内容区」。
 * ⇒ `TreeGroupBlock` 不 import 卡片层，也就没有 `列 ↔ 组块` 的循环依赖。
 *
 * 纵向位置 / 矩形高度**不是本组件算的**：`span` 来自 `foldSpanOf()`（纯函数，
 * 与 CSS 里的 `height:32px` / `margin-top:-16px` / `padding-top:24px` 同一套常量）。
 */

import type { ReactNode } from 'react';

import type { FoldSpan } from '../../pure/tree-layout.ts';
import { FoldPill, FoldRect } from '../FoldPill.tsx';
import { TREE_HEADER_HEIGHT } from './tree-css.ts';

/** 组块属性。 */
export interface TreeGroupBlockProps {
	/** 组 id（`data-fold-group`，断言 / 点击用）。 */
	readonly groupId: string;
	/** 胶囊文字（`groupLabelOf` 给的「组 1」）。 */
	readonly label: string;
	/** 展开 = true；收起 = false（矩形在 DOM 里不存在）。 */
	readonly open: boolean;
	/** 成员数（胶囊右侧「N 张」）。 */
	readonly count: number;
	/** 胶囊 / 矩形共用的几何（`foldSpanOf()` 的唯一产物）。 */
	readonly span: FoldSpan;
	/** 点胶囊切换折叠态。 */
	readonly onToggle: () => void;
	/** 展开时矩形里的成员卡（坐标相对矩形内容区）。 */
	readonly children?: ReactNode;
}

/**
 * 一个组块。
 *
 * @param props 见 `TreeGroupBlockProps`
 */
export function TreeGroupBlock(props: TreeGroupBlockProps): ReactNode {
	const span = props.span;
	return (
		<div
			className="tb3-fold-group"
			data-fold-group={props.groupId}
			style={{
				left: span.left,
				top: TREE_HEADER_HEIGHT + span.pillTop,
				width: span.width,
			}}
		>
			{/*
			 * 胶囊两态都在；容器矩形收起时由 FoldRect 直接返回 null。
			 * 两者只读同一个 span.width —— 不存在「各写一遍宽度」的入口。
			 */}
			<FoldPill
				open={props.open}
				label={props.label}
				count={props.count}
				countSuffix=" 张"
				tone="plain"
				width={span.width}
				onToggle={props.onToggle}
			/>
			<FoldRect open={props.open} width={span.width}>
				<div className="tb3-fold-rect__body" style={{ height: span.contentHeight }}>
					{props.children}
				</div>
			</FoldRect>
		</div>
	);
}
