/**
 * 科技树的「画」的真值 —— **CSS 文本 + 与 CSS 必须同步的几何常量 + 注入**。
 *
 * ## 为什么 CSS 本体不在这里
 *
 * `TECHTREE_CSS` 的字符串真值在 `src/pure/techtree-css.ts`，本文件只**转发**。
 * 原因不是洁癖：`src/styles.ts`（产品注入用）也必须 import 同一份，而
 * `styles.ts` **不能 import `.tsx`** —— `node --test` 直接跑 TS 源码时，Node 的类型
 * 剥离只认 `.ts`，`styles.ts` 一 import `.tsx` 就会 `ERR_UNKNOWN_FILE_EXTENSION`，
 * 连带 `create-layout.test.ts` 这类「从 styles.ts 拿 CSS」的测试一起挂。
 *
 * ⇒ 真值只能待在纯 `.ts` 里；本文件是**视图侧**的入口：转发 CSS、持有那些
 *   「JS 里算出来的值必须与 CSS 一致」的常量、并提供幂等注入。
 *
 * ⚠ 改了这里的常量，先看 `pure/techtree-css.ts` 里对应的规则（反之亦然）。
 */

import { FOLD_PILL_HEIGHT } from '../../pure/tree-layout.ts';
import type { TreeMetrics } from '../../pure/tree-layout.ts';
import { TECHTREE_CSS } from '../../pure/techtree-css.ts';

export { TECHTREE_CSS };

/* ══════════════════════════════════════════════════════════════
 * 一、视觉规格（**视图的事**，布局算法只收参数不写死）
 * ══════════════════════════════════════════════════════════════ */

/**
 * 卡片尺寸与间距。
 *
 * | 值 | 来由 |
 * |---|---|
 * | 180 × 78 | 设计图（`view-1-tech-tree.svg`）里卡片就是 180×78（现宽 190，见下） |
 * | 列距 56 / 行距 14 / 留白 24 | 旧版用户 `2026-11-10` 的视觉裁决（`tree-layout.ts` 文件头引用） |
 *
 * ⚠ 这些是**视图参数**：`tree-layout.ts` 的路径函数收 `TreeMetrics`，不写死。
 */
export const TREE_METRICS = {
	/*
	 * 宽度按最坏内容算（用户 2026-11-20：「编号默认是双字母的。卡不够长。
	 * 要保证 4 字母。3 个 label 都是 4 个字。状态也是 4 个字的时候可以显示完整」）：
	 * LT01（4 字符）+ 3 个 4 字 label + 4 字状态 ≈ 224px 内容 + padding。
	 */
	cardWidth: 190,
	cardHeight: 78,
	columnGap: 56,
	rowGap: 14,
	padding: 24,
} satisfies TreeMetrics;

/** 列头（「第 0 层 · 根卡」）占的高度；卡片/连线整体下移这么多。 */
export const TREE_HEADER_HEIGHT = 34;

/**
 * 折叠胶囊的高度（用户 `2026-11-24` 要「很矮的横幅」，`2026-11-28` 裁定两态都是胶囊）。
 *
 * 数值真值在 `pure/tree-layout.ts`（布局与 CSS 共用同一套常量），这里只做转发。
 */
export const GROUP_BANNER_HEIGHT = FOLD_PILL_HEIGHT;

/**
 * 收起态的槽位步进（含与下一项的间距）。
 *
 * 用户 `2026-11-24`：
 * > 「让列成为一个组件。内部管理。」
 * > 「一个横幅的占位（包括间距），让他变成0.5卡高。也就是说两个横幅=1卡（包括间距）」
 *
 * 卡槽 = 78 + 14 = 92 ⇒ 横幅槽 = 46（**两个横幅正好一个卡槽**）。
 */
export const GROUP_BANNER_PITCH = (TREE_METRICS.cardHeight + TREE_METRICS.rowGap) / 2;

/** 无关的边在 hover 时淡到多少（用户 `2026-11-19`：「淡到 25%」）。 */
export const TREE_DIM_OPACITY = 0.25;

/* ══════════════════════════════════════════════════════════════
 * 二、注入（幂等）
 * ══════════════════════════════════════════════════════════════ */

/** 注入用的 `<style>` id（幂等，同 `styles.ts` 的手法）。 */
export const TECHTREE_STYLE_ID = 'taskboard3-techtree-styles';

/**
 * 把科技树样式插进文档（幂等）。
 *
 * ⚠ 合并时应改成 `styles.ts` 的 `injectStyles()` 里拼上 `TECHTREE_CSS`；
 *   这个函数留在这里是为了让预览（没有宿主样式注入）也能用同一份 CSS。
 */
export function injectTechTreeStyles(): void {
	if (typeof document === 'undefined') return;
	if (document.getElementById(TECHTREE_STYLE_ID) !== null) return;
	const element = document.createElement('style');
	element.id = TECHTREE_STYLE_ID;
	element.textContent = TECHTREE_CSS;
	document.head.appendChild(element);
}
