/**
 * **一个标签** —— 详情头部 meta 行里的一格（编号 / 类别 / 领域 / 模板）。
 *
 * ## 为什么它是组件（用户判据）
 *
 * 用户 `2026-12-01`（讨论 #75 三级树，已批准）：
 *
 * > 「一个东西有「由参数决定的多种表现形式」⇒ 它是一个组件。」
 * > 「状态按钮右边的三个 label，颜色可能不一样。颜色需要外部数据。所以 label 是组件。
 * >  但三个 label 不需要再做一个组件。按钮和三个 label 的这一个行也不用做组件。
 * >  他们只是拼装，让卡面组件引用他们三就行了。」
 *
 * ⇒ 拆到「**一个标签**」为止：**没有** `MetaLabelRow`、**没有** `StatusRow`。
 *   卡面组件（`DetailHead`）直接把本组件**引用三次**（外加模板那一格，共四次 ——
 *   模板也是同一个标签，只是多了 `title`）。
 *
 * ## 颜色：**只有一个真值来源**，而且不在本文件里
 *
 * 用户：「颜色需要外部数据」。⇒ 本文件里**没有**任何颜色表、没有 `switch (kind)`、
 * 没有默认色 —— 只有一个 `tone` 键，写进 class 的 `--{tone}` 后缀：
 *
 * ```
 * shape='id'    + tone='design'  →  class="card-id card-id--design"
 * shape='badge' + tone='design'  →  class="badge badge--design"
 * shape='badge' + tone='domain'  →  class="badge badge--domain"
 * shape='badge' + tone=undefined →  class="badge"        ← 无色（裸外形）
 * ```
 *
 * `tone` 的值是 **CSS 里真有规则的键**（`styles.ts:414-425`），不是自由字符串：
 * 类型按 `shape` 收窄（`MetaLabelProps` 的可辨识联合），所以
 * 「`card-id--domain`」这种**没有规则、也永远不会报错**的组合编译不过。
 *
 * ⚠ 这是 AGENTS 3.5 的教训：颜色表如果抄成两份（pure 一份、组件一份），
 *   改一处漏一处，而且**编译器不会说话**。所以这里一份都没有。
 *
 * ## 参数 → 形态
 *
 * | 参数 | 取值 | 形态 |
 * |---|---|---|
 * | `text` | 任意文字 | 标签内容（纯子节点，**不**用 `dangerouslySetInnerHTML`）|
 * | `shape` | `'id'` | 等宽编号：`.card-id`（透明底，只有字色）|
 * | | `'badge'` | 徽章：`.badge`（浅底色胶囊）|
 * | `tone` | 四个分类（`goal`/`design`/`work`/`record`）| 分类色（编号族 / 徽章族都支持）|
 * | | `'domain'` / `'template'`（仅徽章族）| 领域 / 模板的中性档 |
 * | | `undefined` | **不涂色**：只留裸外形，颜色继承容器 |
 * | `title` | 有 | 挂 `title`（悬停出完整说明）—— **长文案的兜底** |
 * | | `undefined` | 不挂 `title` 属性（DOM 里**没有**这个属性）|
 * | `meta` | 稳定钩子 | 挂 `data-meta`（预览 / CDP 断言按它找格子）|
 *
 * ## ⚠ 「长文字折行」不是本组件的参数 —— 它归 CSS
 *
 * 长文案的两种表现都由**容器**决定，不是标签自己决定：
 *
 * - meta 行：`.detail-meta > *` 是 `max-width:220px` + `text-overflow:ellipsis`
 *   + `white-space:nowrap`（`styles.ts:460`）⇒ 超长**截断**，不折行；
 * - 卡片行里的徽章：`.task-card__line .badge` 同样截断（`styles.ts:444`）。
 *
 * 标签**永远不折行**（`.badge` / `.card-id` 都是 `white-space:nowrap`）。
 * ⇒ 本组件不提供 `wrap` 参数：加了就得配一条新 CSS（那会改变 DOM / 外观，
 *   和「行为与 DOM 完全等价」冲突），而现产品没有任何一处折行的标签。
 *   完整文案由 `title` 兜住（这也是用户列的第三个形态）。
 *
 * ## DOM
 *
 * ```
 * span[class="card-id card-id--{tone}" | "badge badge--{tone}"]  [data-meta]  [title]
 *  └ 文字
 * ```
 *
 * 与拆分前的内联 `switch` **逐字节相同**（属性顺序：`class` → `data-meta` → `title`）——
 * 由 `dev/preview/section-shell/` 的 SSR 逐字节对比钉住。
 */

import type { ReactNode } from 'react';

import type { KnownKind } from '../pure/card-view.ts';

/**
 * 标签的两种外形 —— 由参数决定，不是两套组件。
 *
 * | 值 | class 基名 | 用在哪 |
 * |---|---|---|
 * | `'id'` | `card-id` | 编号（等宽、透明底）|
 * | `'badge'` | `badge` | 类别 / 领域 / 模板（浅底色胶囊）|
 */
export type MetaLabelShape = 'id' | 'badge';

/** 编号族的色系键 —— 只有四个已知分类有 `.card-id--*` 规则。 */
export type MetaLabelIdTone = KnownKind;

/** 徽章族的色系键 —— 四个分类 + 领域 / 模板两个固定档。 */
export type MetaLabelBadgeTone = KnownKind | 'domain' | 'template';

/** 两个外形共用的部分。 */
interface MetaLabelCommon {
	/** 标签文字。 */
	readonly text: string;
	/**
	 * 悬停提示；`undefined` = **不挂** `title` 属性。
	 *
	 * 长文案的兜底：文字被 CSS 截断时，悬停看得到全文。
	 *
	 * ⚠ 必选但可为 `undefined`（`exactOptionalPropertyTypes` 下不能用 `?:` 传一个
	 *   可能 undefined 的值，理由同 `DetailHeadProps.onClose`）—— 也让调用点
	 *   **必须**显式表态「这一格有没有提示」，而不是默默漏掉一个 prop。
	 */
	readonly title: string | undefined;
	/**
	 * `data-meta` 钩子（预览 / CDP 断言的稳定坐标）。
	 *
	 * 不做成可选：每个标签都必须能被断言到 —— 钩子是它们的身份。
	 */
	readonly meta: string;
}

/**
 * 组件属性 —— 按 `shape` 收窄 `tone` 的**可辨识联合**。
 *
 * ⚠ 收窄不是炫技：`shape='id'` + `tone='domain'` 会生成
 *   `card-id--domain`，而 CSS 里**没有**这条规则 ⇒ 静默无色。
 *   让它在编译期红，是 AGENTS「静默失效比报错更坏」的落点。
 */
export type MetaLabelProps =
	| (MetaLabelCommon & {
			/** 等宽编号。 */
			readonly shape: 'id';
			/** 分类色系；`undefined` = 无色（字色继承容器）。 */
			readonly tone: MetaLabelIdTone | undefined;
	  })
	| (MetaLabelCommon & {
			/** 浅底色徽章。 */
			readonly shape: 'badge';
			/** 色系键；`undefined` = 无色（没有底色、没有字色）。 */
			readonly tone: MetaLabelBadgeTone | undefined;
	  });

/**
 * 一个标签。
 *
 * @param props 见 `MetaLabelProps`
 */
export function MetaLabel(props: MetaLabelProps): ReactNode {
	/* 外形只有一个基名；颜色只有一个后缀 —— 两处都不做第二份表。 */
	const base = props.shape === 'id' ? 'card-id' : 'badge';

	return (
		<span
			className={props.tone === undefined ? base : `${base} ${base}--${props.tone}`}
			data-meta={props.meta}
			title={props.title}
		>
			{props.text}
		</span>
	);
}
