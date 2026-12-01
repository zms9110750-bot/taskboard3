/**
 * **章节头** —— 序号圆点 + 标题 + 类型（徽章或选择控件）。
 *
 * ## 为什么它是组件（用户判据）
 *
 * 用户 `2026-12-01`（讨论 #75 已批准）：
 *
 * > 「一个东西有「由参数决定的多种表现形式」⇒ 它是一个组件。」
 *
 * 章节头有：**有没有标题**（空 label 不画标题行）、**右端是徽章还是控件**、
 * 三种阶段 —— 三个轴都由参数决定 ⇒ 它是一个组件，从 `SectionShell` 的内联
 * `<header>` 里拆出来。拆到「章节头」为止：**没有**再拆「序号 / 标题 / 徽章」，
 * 它们没有各自的参数轴，只是这一行里的拼装。
 *
 * ## 参数 → 形态
 *
 * | 参数 | 取值 | 形态 |
 * |---|---|---|
 * | `index` | 1 起的序号 | 圆点里的数字（`aria-hidden`，读屏不念）|
 * | `title` | 非空 | 画 `.tb3-sec__title` 的标题 span |
 * | | `''` | ⭐ **不画标题 span**（用户 `2026-11-15`：没有作用的东西不要画，见 `Section.tsx:174`）|
 * | `typeLabel` | 有 | 画 `.tb3-sec__type` 徽章（类型中文名）|
 * | | `undefined` | 不画徽章 |
 * | `typeControl` | 有 | 同一块位置放**控件**（建卡页的内容类型 `<select>`）—— 优先于 `typeLabel` |
 * | | `undefined` | 走 `typeLabel` 那条 |
 *
 * ### 组合起来只有两个「整行缺席」规则
 *
 * 1. `title === ''` ⇒ **只省标题 span**，序号 / 类型照旧画
 *    （例：空 label + 有类型 ⇒ `<header>` 里是 index + type 两个 span）。
 * 2. `title === ''` **且**没有 `typeLabel` / `typeControl` ⇒ **整个 `<header>` 不画**。
 *    这是 `Section` 的常见路径：`Section.tsx:174-175` 在 label 为空时**连类型徽章
 *    都不传**，于是三个轴全空 ⇒ 不画头，只剩正文（用户 `2026-11-15` 的要求）。
 *
 * ## ⚠ 阶段（`edit` / `interact` / `freeze`）**不进这个组件**
 *
 * 查过三处调用点，徽章文案与阶段无关：
 *
 * | 调用点 | 类型那块 | 随阶段变吗 |
 * |---|---|---|
 * | `Section.tsx:175`（详情）| `KIND_LABEL[view.kind]`（文本 / 富文本 / 选项 / 未知）| ❌ 不随 `renderPhaseOf()` 变 |
 * | `create/SectionFormItem.tsx:80`（建卡）| `<select>` 控件 | ❌ 永远 `mode="edit"` |
 *
 * ⇒ 本组件**不收** `mode` / `phase`：收一个不参与任何判定的参数，正是「第二套
 *   没人维护的真值」。阶段影响的是**整章**的可交互性（`SectionShell` 的
 *   `data-section-mode` / `.tb3-sec--readonly`），不是标题行的形态。
 *
 * ## ⚠ class 名与 DOM 结构**逐字保持**
 *
 * ```
 * header.tb3-sec__head
 *  ├ span.tb3-sec__index[aria-hidden="true"]  序号
 *  ├ span.tb3-sec__title                      标题（空 label ⇒ 没有这个节点）
 *  └ span.tb3-sec__type                       徽章 / 控件（都没有 ⇒ 没有这个节点）
 * ```
 *
 * `dev/preview/section-shell/verify.mjs` 有一条第 164 行的**原文断言**
 * （整段 `<header>` 字符串），另有 `dev/preview/section/` 的 CDP 断言钉
 * 「空 label ⇒ 不画标题行」。拆组件时这两条都不许动 ⇒ 本文件的输出与
 * 拆分前的内联 JSX 逐字节相同。
 */

import type { ReactNode } from 'react';

/** 组件属性。 */
export interface SectionHeadProps {
	/** 章节序号（圆点里的数字，1 起）。 */
	readonly index: number;
	/** 章节名（模板给的 `label`）。`''` ⇒ 不画标题 span。 */
	readonly title: string;
	/**
	 * 内容类型徽章的文字（「选项」「富文本」…）。
	 *
	 * `undefined` = 这一格没有徽章（**不是**画一个空的）。
	 * ⚠ 必选但可为 `undefined`（`exactOptionalPropertyTypes`，理由同
	 *   `DetailHeadProps.onClose`）—— 调用点必须显式表态。
	 */
	readonly typeLabel: string | undefined;
	/**
	 * 建卡页用：内容类型**选择控件**。传了就替换 `typeLabel` 徽章 ——
	 * 同一块位置，两种内容（见 `create/SectionFormItem.tsx`）。
	 */
	readonly typeControl: ReactNode | undefined;
}

/**
 * 章节头。
 *
 * @param props 见 `SectionHeadProps`
 */
export function SectionHead(props: SectionHeadProps): ReactNode {
	const hasType = props.typeControl !== undefined || props.typeLabel !== undefined;

	/* 空 label 且没有类型 ⇒ 整个标题行不画（用户 `2026-11-15`）。 */
	if (props.title === '' && !hasType) return null;

	return (
		<header className="tb3-sec__head">
			<span className="tb3-sec__index" aria-hidden="true">
				{props.index}
			</span>
			{/* 空 label 只省这一个 span —— 序号 / 类型照旧。 */}
			{props.title === '' ? null : <span className="tb3-sec__title">{props.title}</span>}
			{props.typeControl !== undefined ? (
				<span className="tb3-sec__type">{props.typeControl}</span>
			) : props.typeLabel === undefined ? null : (
				<span className="tb3-sec__type">{props.typeLabel}</span>
			)}
		</header>
	);
}
