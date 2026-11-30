/**
 * action → 渲染组件 的注册表（**UI 侧**）。
 *
 * ## 为什么在 `src/` 而不是 `dev/`
 *
 * `dev/` 不在 `packages/dsh-client/tsconfig.json` 的 `include` 里（只有 `src/**`）。
 * 而 `src/client.tsx` 的 `apply()` 要在建 React 树**之前**调本文件 —— `src/` 里
 * import `dev/` 直接 `TS6059`（不在 `rootDir` 下）。
 *
 * 本文件是**纯数据结构，零组件 import**（只 import 类型 + 一个不进 React 的纯函数），
 * 放 `src/` 没有任何代价。
 *
 * ## 它解决什么问题
 *
 * `core` 知道模板需要哪些 action（`SectionDef.action`），`UI` 知道每个 action 怎么画。
 * 两边**必须对得上**，但它们在两个进程里、编译单元也不同。
 *
 * 设计见 `docs/渲染注册表.md`。四个时刻：
 *
 * | 时刻 | 谁 | 做什么 |
 * |---|---|---|
 * | ① 接通 | core | 比对模板需要的 vs 本文件注册的 ⇒ **警告**（不阻塞）|
 * | ② 平常 | — | 什么也不做 |
 * | ③ 真渲染到没注册的 | UI | **报错** + 红块 + JSON 兜底（这是 bug）|
 * | ④ 兜底 | core | 只读格式化 JSON，永不白屏 |
 *
 * ## 为什么必须显式 `initRenderers()` 而不是「import 即注册」
 *
 * 模块级副作用的问题：`package.json` 一旦加 `"sideEffects": false`（很常见的优化），
 * 或 bundler 判定那个 import 没用 ⇒ **注册静默消失**，界面只是全体降级成 JSON，
 * **没有任何报错**。
 *
 * ⚠ 现状：本包**恰好**没有 `sideEffects` 字段（默认「有副作用」），所以模块级
 * 今天能用。但那是**巧合不是设计** —— `packages/core/package.json` 已经有
 * `"sideEffects": false` 了。谁照着给本包也加一条，模块级注册就全灭。
 *
 * 而这个注册表**存在的意义就是让「缺渲染器」可见**。用一个会静默失效的机制
 * 去实现它，是自相矛盾的。
 *
 * ⇒ 显式 `init()` 的失效方式是「忘了调 ⇒ 零注册」，后果是**吵得要命**
 *   （①报全缺、③每章都红），不会有人上线。
 *
 * ## `sealRegistry()` 为什么必要
 *
 * ① 的结论基于「接通那一刻的注册表」。如果之后还能偷偷注册，
 * ① 的结果就过期了 —— 警告漏报、或者报了一个已经补上的。
 *
 * 封盘后禁止再注册，保证 ① 与 ③ 看到的是**同一份**清单。
 */

import type { ReactNode } from 'react';

import type { AskAction, SectionView } from './pure/section.ts';

/* ══════════════════════════════════════════════════════════
   契约：一个 action 的渲染器 = 三个生命周期的函数
   ══════════════════════════════════════════════════════════ */

/**
 * 一个 action 渲染器收到的 props —— **payload 是具体类型 `P`，不是 `unknown`**。
 *
 * ## `payload` 是「归一后的渲染 payload」，不是卡上的原始 payload
 *
 * 卡上的 payload 是 `unknown`：core 的模板校验把 `default` **不校验**就塞进卡
 * （`template/schema.ts` 的 `defaultsOf`），第三方模板能给出任意形状。
 * 「任意 `unknown` 怎么画」的判决只有一处 —— `pure/section.ts` 的 `sectionViewOf()`。
 * ⇒ 注册表把**它的结论**交给渲染器（`TextSectionView` / `MarkdownSectionView` /
 *   `AskSectionView`）。这样每个 action 不必再解释一遍脏数据 —— 那会变成第二套真值。
 *
 * ## ⚠ `editable` / `interactive` 是**客户端上下文**，不是 payload 的一部分
 *
 * 「用户现在在不在可编辑期 / 能不能交互」由父层决定（卡状态 + 权限 + 视图模式），
 * `core` 不知道。所以它们是 prop，不是 payload 字段。
 */
export interface ContentRendererProps<P> {
	/** 这一章的内容 —— 纯函数判完之后的渲染决定（见上面的说明）。 */
	readonly payload: P;
	/** 章节 id（`Card.sections` 的 key）—— 回调原样带回它。 */
	readonly sectionId: string;
	/** 可编辑期（建卡 / 草稿）：能改结构（加删选项、加删问题组、改灰字）。 */
	readonly editable: boolean;
	/** 交互期：能填能点，但不能改结构。 */
	readonly interactive: boolean;
	/** 内容改回（章节 id + 要合并进 payload 的字段）。 */
	readonly onChange?: (sectionId: string, patch: Readonly<Record<string, unknown>>) => void;
	/** ask 作答（章节 id + 组下标 + 动作）。 */
	readonly onAsk?: (sectionId: string, groupIndex: number, action: AskAction) => void;
}

/**
 * 一个 action 的**内容渲染器** —— 三阶段做成**三个函数**，不是单组件里的 `if`。
 *
 * ## 为什么是三个函数（lead `2026-11-30` 裁定）
 *
 * `text` 的编辑期（正文框 + 可折叠的灰字区）与冻结期（一个只读框）**几乎是两套 DOM**；
 * 写在一个组件里就是 `if (phase === 'create') … else if (phase === 'active') … else …` 三连。
 * 拆成三个函数之后，**漏写某个阶段只有函数签名能查出来**（编译期），而不是靠 review / CDP：
 *
 * | 阶段 | 必填 | 谁需要 |
 * |---|---|---|
 * | `edit` | 否 | 能改结构的（`text` / `markdown`）；`ask` 的编辑走建卡另一条路径 |
 * | `interact` | 否 | 能点能填的（`text` / `ask`）；`markdown` 在交互期就是只读渲染 |
 * | `freeze` | **是** | 所有 action —— 只读展示是唯一对所有 action 都成立的阶段 |
 *
 * ⇒ 阶段选择在调用方（`Section`）：从本期允许的**最高阶段往下沉**
 *   （缺 `edit` 用 `interact`，缺 `interact` 用 `freeze`），`freeze` 永远兜得住。
 *
 * ## 为什么注册的是「对象」而不是「函数组件」
 *
 * 函数组件只能表达「画什么」，表达不了「支持哪几个阶段」。
 * 注册表拿到 `ContentRenderer<P>` 之后，「这个 action 有哪几个阶段」是**类型上的事实**，
 * 不是三个实现各自的自觉。
 */
export interface ContentRenderer<P = unknown> {
	/** 可编辑期（建卡 / 草稿）：能改结构。 */
	readonly edit?: (props: ContentRendererProps<P>) => ReactNode;
	/** 交互期：能填能点，但不能改结构。 */
	readonly interact?: (props: ContentRendererProps<P>) => ReactNode;
	/** 冻结期（终结态）：只读展示。**必填** —— 漏写就编译不过。 */
	readonly freeze: (props: ContentRendererProps<P>) => ReactNode;
}

/**
 * 注册表里存的渲染器 —— payload 擦到「章节视图」这一层联合。
 *
 * 为什么不是 `ContentRenderer<unknown>`：`ContentRenderer<P>` 的 payload 在**参数**位置，
 * `ContentRenderer<TextPayload>` 赋给 `ContentRenderer<unknown>` 会因逆变而报错
 * （这不是保守，是真实的类型关系：实现只认自己的 payload）。
 * `SectionView` 是三种 payload 的联合 ⇒ 用 `asSectionRenderer()` 逐项收窄回去。
 */
export type RegisteredRenderer = ContentRenderer<SectionView>;

/**
 * 把「payload 是具体类型 P 的渲染器」接到「章节视图联合」上。
 *
 * 注册表是 `Map<string, RegisteredRenderer>` —— 异构表天然丢 payload 类型
 * （TypeScript 没有 existential type）。这里**不写断言**：`isMine` 是真的类型谓词，
 * 收窄之后再交给实现；不是我的 payload ⇒ 不画（`null`）。
 *
 * @param isMine 这个 view 是不是我的（如 `view.kind === 'text'`）
 * @param impl 具体 payload 类型的渲染器
 */
export function asSectionRenderer<P extends SectionView>(
	isMine: (view: SectionView) => view is P,
	impl: ContentRenderer<P>,
): RegisteredRenderer {
	/** 公共 props 的 payload 收窄成 P；不是我的 ⇒ `undefined`。 */
	const mineOf = (
		props: ContentRendererProps<SectionView>,
	): ContentRendererProps<P> | undefined => {
		if (!isMine(props.payload)) return undefined;
		return { ...props, payload: props.payload };
	};

	const bind =
		(stage: (props: ContentRendererProps<P>) => ReactNode) =>
		(props: ContentRendererProps<SectionView>): ReactNode => {
			const mine = mineOf(props);
			return mine === undefined ? null : stage(mine);
		};

	return {
		...(impl.edit === undefined ? {} : { edit: bind(impl.edit) }),
		...(impl.interact === undefined ? {} : { interact: bind(impl.interact) }),
		freeze: bind(impl.freeze),
	};
}

/**
 * type → 渲染器。
 *
 * ⚠ 用 `Map` 而不是普通对象：`$type` 来自不可信的 payload，
 * `{'__proto__': …}` 这种键在普通对象上会污染原型。`Map` 没有这个问题。
 */
const RENDERERS = new Map<string, RegisteredRenderer>();

/** 是否已封盘。封盘后 `registerRenderer` 一律抛。 */
let sealed = false;

/**
 * 降级渲染器的 props —— 拿在手上的是**原始 payload**（还没有人认领它）。
 *
 * ⚠ 它**不是** `ContentRenderer`：三阶段契约的前提是「payload 已经归一」
 *   （`sectionViewOf()` 判完）；降级块恰恰是「归一不了 / 没注册」时画的，
 *   它要的是原始数据本身（`$type` + JSON）。
 */
export interface FallbackRendererProps {
	/** 章节的原始 payload（可能是任意脏数据）。 */
	readonly payload: unknown;
	/** 章节 id。 */
	readonly sectionId: string;
}

/** 降级渲染器 —— 「查不到 type」时画什么。 */
export type FallbackRenderer = (props: FallbackRendererProps) => ReactNode;

/**
 * 降级渲染器 —— 「查不到 type」时画什么。
 *
 * ## 为什么它也是一个「渲染器」（用户 2026-11-22）
 *
 * > 「找不到注册的渲染器，降级的渲染器应该是组件。
 * >   UI 和 tool 的两边都应该如此。」
 *
 * ⇒ 降级不是分发器里的一个内联 if，而是**可替换的渲染器**，
 *   和普通渲染器同等待遇：能在运行时设一次、能被测试替换、封盘后不能再改。
 *
 * ⚠ `null` = 还没设。调用方在没设时只能画个空占位，
 *   所以 `initRenderers()` 必须设它 —— 见 `init-renderers.ts`。
 */
let fallback: FallbackRenderer | null = null;

/**
 * 注册一个 action 渲染器。
 *
 * ## 三条校验都不是"防御性编程"，各挡一个真 bug
 *
 * | 校验 | 挡什么 |
 * |---|---|
 * | 已封盘 | 运行时偷偷注册 ⇒ ① 的结论过期 |
 * | 空 type | 注册成 `''` 的组件会被「payload 缺 `$type`」误命中 —— 那本该走 ③ 报错路径 |
 * | 重复注册 | 两个组件抢同一 type ⇒ 谁生效取决于 import 顺序 = 不可预测 |
 *
 * @param type payload 的 `$type`（如 `'text'` / `'markdown'` / `'ask'`）
 * @param Comp 渲染器（三阶段对象，见 `ContentRenderer`）
 * @throws 已封盘 / type 为空白 / type 重复注册
 */
export function registerRenderer(type: string, Comp: RegisteredRenderer): void {
	if (sealed) {
		throw new Error(
			`渲染器注册表已封盘，不能再注册「${type}」。` +
				'注册表封盘后保证 ① 的检查结果与 ③ 实际用的清单是同一份。',
		);
	}
	if (type.trim() === '') {
		throw new Error(
			'渲染器的 type 不能是空白。' +
				'空 type 会让「payload 没有 $type」的章节误命中一个渲染器，而那种章节应该走 ③ 的报错路径。',
		);
	}
	if (RENDERERS.has(type)) {
		throw new Error(
			`渲染器「${type}」重复注册。` +
				'同一个 type 有两个组件时，谁生效取决于 import 顺序 —— 那是不可预测的行为。',
		);
	}
	RENDERERS.set(type, Comp);
}

/**
 * 设置降级渲染器 —— 「查不到 type」时画什么。
 *
 * ## 三条校验（和 registerRenderer 同一套理由）
 *
 * | 校验 | 挡什么 |
 * |---|---|
 * | 已封盘 | 运行时偷偷换降级块 ⇒ 用户看到的和测试断言的不是同一个 |
 * | 重复设置 | 两个模块都想当降级块 ⇒ 谁生效取决于 import 顺序 = 不可预测 |
 *
 * ⚠ **允许在封盘前设置一次**。`initRenderers()` 就是这么设的。
 *
 * @param Comp 降级组件
 * @throws 已封盘 / 已经设过
 */
export function setFallbackRenderer(Comp: FallbackRenderer): void {
	if (sealed) {
		throw new Error(
			'渲染器注册表已封盘，不能再换降级渲染器。' +
				'封盘后换它会让用户看到的降级块与测试断言的不是同一个。',
		);
	}
	if (fallback !== null) {
		throw new Error(
			'降级渲染器已经设过了，不能重复设置。' +
				'两个模块抢同一个槽位时，谁生效取决于 import 顺序 —— 那是不可预测的行为。',
		);
	}
	fallback = Comp;
}

/**
 * 取降级渲染器。
 *
 * @returns 降级组件；**还没设时返回 `undefined`**（调用方必须处理，否则白屏）
 */
export function fallbackRenderer(): FallbackRenderer | undefined {
	return fallback ?? undefined;
}

/**
 * 查一个 type 的渲染器。
 *
 * @param type payload 的 `$type`
 * @returns 命中的渲染器；没注册返回 `undefined`（**不抛** —— 由调用方按 ③ 处理）
 */
export function rendererOf(type: string): RegisteredRenderer | undefined {
	return RENDERERS.get(type);
}

/**
 * 已注册的 type 清单（**字母序**）。
 *
 * ## 为什么排序，而不是插入序
 *
 * 这份清单会做两件事，两件都需要**与注册顺序无关**：
 *
 * 1. **① 的比对** —— `core.missingRenderers(required, registered)` 虽是 Set 比对，
 *    但**日志里打印的缺失清单**要和注册顺序无关，否则两次启动日志长得不一样。
 * 2. **测试与快照** —— 插入序取决于 `initRenderers()` 里的书写顺序，
 *    加一个渲染器就会让所有既有快照漂移。
 *
 * 字母序是唯一与「谁先 import」无关的稳定序。
 *
 * @returns 排序后的新数组（调用方改了不影响注册表）
 */
export function registeredTypes(): readonly string[] {
	return [...RENDERERS.keys()].sort();
}

/**
 * 封盘：之后 `registerRenderer` 一律抛。
 *
 * 由 `initRenderers()` 在注册完内置渲染器后调用。
 * **幂等** —— 重复调用不会抛（插件重载时不该报错）。
 */
export function sealRegistry(): void {
	sealed = true;
}

/** 是否已封盘（测试 / 诊断用）。 */
export function isSealed(): boolean {
	return sealed;
}

/**
 * **清空 + 解封** —— 只给测试用。
 *
 * ⚠ 产品代码里调它 = 打破 ① 与 ③ 的一致性保证。
 *
 * 为什么必须能解封：`node --test` 在**同一个进程**里跑整个文件的所有用例。
 * 若封盘不可逆，第二个用例就没法再注册任何东西 —— 只能把所有断言塞进一个
 * `it()` 里，或者在用例之间靠 import 顺序赌运气。两者都是坏测试。
 *
 * 命名带 `__` 前缀和 `ForTest` 后缀，就是为了在 code review 时一眼看见
 * 「这里在绕过产品约束」。
 */
export function __resetRegistryForTest(): void {
	RENDERERS.clear();
	fallback = null;
	sealed = false;
}
