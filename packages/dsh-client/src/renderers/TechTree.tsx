/**
 * 科技树的**兼容入口** —— 实现已拆到 `./techtree/`（#46 子任务）。
 *
 * ## 为什么保留这个文件
 *
 * 产品（`Workspace.tsx`）、预览（`dev/preview/techtree/`、`dev/preview/treecard/`）
 * 和测试都从 `renderers/TechTree.tsx` import。拆组件不该顺手改一圈 import ——
 * 那是**两个改动混在一起**，出问题时分不清是「拆错了」还是「引用改错了」。
 *
 * ⇒ 本文件只做**转发**：零逻辑、零 JSX、零状态。真正的实现地图见
 * `./techtree/index.tsx` 文件头（外壳 / 层 / 列 / 组块 / 连线 / 排版 / CSS）。
 *
 * ## 「一列还是两列」在哪
 *
 * `./techtree/TreeLayerGroup.tsx` —— 一层 = 一个组件，内部按 `columns`（1..2）
 * 决定排一列还是两列（用户 `2026-12-01`：「这个两列是一个组件」）。
 */

export {
	GROUP_BANNER_HEIGHT,
	GROUP_BANNER_PITCH,
	TECHTREE_CSS,
	TECHTREE_STYLE_ID,
	TREE_DIM_OPACITY,
	TREE_HEADER_HEIGHT,
	TREE_LEGEND,
	TREE_METRICS,
	TechTree,
	TreeLegend,
	injectTechTreeStyles,
} from './techtree/index.tsx';

export type { TechTreeProps, TreeLegendItem } from './techtree/index.tsx';
