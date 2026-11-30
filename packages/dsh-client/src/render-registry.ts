/**
 * UI 侧的 **action → 渲染器** 注册表，以及「渲染器」这一层的形状（issue #84）。
 *
 * ## 这一轮改了什么（用户否决了 #74 的三阶段三函数）
 *
 * ```ts
 * // ❌ #74 的形状：一个 action 三个函数
 * interface ContentRenderer<P> {
 *   edit?(props): ReactNode
 *   interact?(props): ReactNode
 *   freeze(props): ReactNode
 * }
 *
 * // ✅ 现在的形状：一个 render，参数是阶段，返回值是画出来的东西或 UNSUPPORTED
 * interface UiRenderer<P> { render(props: RendererProps<P>): ReactNode | UNSUPPORTED }
 * ```
 *
 * 用户原话（讨论 #83 第 3 条）：
 * > 「文本渲染器和ui渲染器都改接口定义。参数是阶段。然后有一个返回值。
 * >   返回值为未知的，就调用降级的错误渲染器。不再用三个函数进行要求。」
 *
 * ⇒ 「支持哪些阶段」不再是**函数存不存在**，而是 **action 的 `capabilities(phase)` 声明**；
 *   渲染器对某个阶段没辙时**返回 `UNSUPPORTED`**，调用方（`Section`）画降级块。
 *
 * ## 为什么 `UiRenderer` 在这里、`TextRenderer` 在契约包
 *
 * `ReactNode` 来自 `react`，契约包是零依赖的（见 `packages/contracts/src/renderer.ts`
 * 文件头）⇒ 带 React 的那一半只能留在客户端。两边共享契约包里的
 * `RenderPhase` / `UNSUPPORTED` / `RendererProps` / `TextRenderer`。
 *
 * ## 一个 action 是一个**接口对象**（用户：「action自己也要是接口」）
 *
 * | 成员 | 回答什么问题 | 谁读 |
 * |---|---|---|
 * | `type` | 我是哪个 `$type` | 注册表 / 诊断日志 |
 * | `capabilities(phase)` | 我在这个阶段支持什么（可编辑？可作答？） | `Section` 决定传不传回调 |
 * | `validate(raw)` | 一份原始 JSON 是不是我的（自带校验架构） | AI tool 侧 |
 * | `ui` | 这一阶段画成什么 React | 卡片正文 |
 * | `text` | 这一阶段画成什么纯文本 | AI tool 的交互处 |
 *
 * ## 为什么注册表必须显式 `initRenderers()`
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

import {
	UNSUPPORTED,
	type ActionCapabilities,
	type ActionValidation,
	type RenderPhase,
	type RendererProps,
	type TextAction,
	type TextRenderer,
} from '@taskboard/contracts';

import type { AskAction, SectionView } from './pure/section.ts';

/* ══════════════════════════════════════════════════════════
   契约：UI 渲染器 / action 定义
   ══════════════════════════════════════════════════════════ */

/**
 * UI 渲染器的入参 —— 契约包的 `RendererProps`，把 `onAsk` 的动作收窄成 `AskAction`。
 *
 * 契约包不能 import `AskAction`（它属于 `pure/section.ts`，且契约包零 `@taskboard/*`
 * 依赖）⇒ 那边默认 `action: unknown`，这里把第二个类型参数填实。
 * **形状完全相同**，只是动作的类型更具体（不用断言收窄）。
 */
export type UiRendererProps<P> = RendererProps<P, AskAction>;

/**
 * **UI 渲染器**：参数是阶段，返回 ReactNode 或 `UNSUPPORTED`。
 *
 * 返回 `UNSUPPORTED` ⇒ 调用方（`Section`）渲染降级块，**不是**抛异常。
 * 语义见契约包 `TextRenderer`（同一个哨兵、同一套 props）。
 */
export interface UiRenderer<P> {
	/**
	 * 按 `props.phase` 画这一帧。
	 *
	 * @param props payload / phase / sectionId / 回调
	 * @returns 画出来的 React 节点；`UNSUPPORTED` = 这个阶段 / 这份输入不支持
	 */
	render(props: UiRendererProps<P>): ReactNode | typeof UNSUPPORTED;
}

/**
 * **一个 action 的完整定义**（用户：「action自己也要是接口」）。
 *
 * 继承契约包的 `TextAction`（能力表 + 校验 + 文本渲染），再加上 UI 侧的两样东西：
 * `type` 与 `ui`。这样 UI 与 tool 两侧问的是**同一个对象**，不是两份各自维护的清单。
 *
 * @typeParam P 渲染载荷（内置三件都是 `SectionView` 的分支）
 * @typeParam TType `$type` 的字面量类型 —— 内置三件写成 `'text'` / `'markdown'` / `'ask'`，
 *   于是 `content/registry.ts` 的表可以用映射类型检查「键 === 自己的 type」
 * @typeParam 由 `TextAction` 固定 `AskAction` 作动作类型
 */
export interface ActionDefinition<P, TType extends string = string> extends TextAction<P, AskAction> {
	/** 这个 action 的 `$type`（注册表的键就是它）。 */
	readonly type: TType;
	/** 这一阶段的 UI 渲染器。 */
	readonly ui: UiRenderer<P>;
}

/**
 * 注册表里存的动作 —— payload 擦到「章节视图」这一层联合。
 *
 * 为什么不是 `ActionDefinition<unknown>`：`payload` 在**参数**位置，
 * `ActionDefinition<TextPayload>` 赋给 `ActionDefinition<unknown>` 会因逆变而报错
 * （这不是保守，是真实的类型关系：实现只认自己的 payload）。
 * `SectionView` 是三种 payload 的联合 ⇒ 用 `asSectionAction()` 逐项收窄回去。
 */
export type RegisteredAction = ActionDefinition<SectionView>;

/**
 * 把「payload 是具体类型 P 的 action」接到「章节视图联合」上。
 *
 * 注册表是 `Map<string, RegisteredAction>` —— 异构表天然丢 payload 类型
 * （TypeScript 没有 existential type）。这里**不写断言**：`isMine` 是真的类型谓词，
 * 收窄之后再交给实现；不是我的 payload ⇒ `UNSUPPORTED`（让调用方走降级块）。
 *
 * @param isMine 这个 view 是不是我的（如 `view.kind === 'text'`）
 * @param impl 具体 payload 类型的 action 定义
 */
export function asSectionAction<P extends SectionView, TType extends string>(
	isMine: (view: SectionView) => view is P,
	impl: ActionDefinition<P, TType>,
): ActionDefinition<SectionView, TType> {
	/** 公共 props 的 payload 收窄成 P；不是我的 ⇒ `undefined`。 */
	const mineOf = (props: UiRendererProps<SectionView>): UiRendererProps<P> | undefined => {
		if (!isMine(props.payload)) return undefined;
		return { ...props, payload: props.payload };
	};

	return {
		type: impl.type,
		capabilities: (phase) => impl.capabilities(phase),
		validate: (raw) => impl.validate(raw),
		ui: {
			render: (props) => {
				const mine = mineOf(props);
				return mine === undefined ? UNSUPPORTED : impl.ui.render(mine);
			},
		},
		text: {
			render: (props) => {
				const mine = mineOf(props);
				return mine === undefined ? UNSUPPORTED : impl.text.render(mine);
			},
		},
	};
}

/* ══════════════════════════════════════════════════════════
   渲染器入参的组装：能力表决定给不给回调
   ══════════════════════════════════════════════════════════ */

/**
 * 一次渲染要传给渲染器的 props（**调用方唯一该用的组装入口**）。
 *
 * ## 「不可编辑 ⇒ UI 不给交互」是这里实现的
 *
 * 用户：「在ui渲染，不可编辑的不给交互。」但「哪些内容不可编辑」只有 action 自己
 * 说得清（JSON 分不出来）⇒ action 在 `capabilities(phase)` 里声明，这里照办：
 *
 * | 能力 | 回调 | 结果 |
 * |---|---|---|
 * | `editable: false` | **不传** `onChange` | 渲染器走「父层没接线」的只读形状 |
 * | `interactive: false` | **不传** `onAsk` | 点不动、填不了 |
 *
 * ⚠ 回调**本来就没有**（父层没接线）时也不传 —— 两者的结果都是只读，
 *   但原因不同：一个是 action 声明不支持，一个是父层没提供。
 *
 * @param action 命中的 action
 * @param base 调用方手上的原始输入（view / 阶段 / 章节 id / 两个回调）
 */
export function renderPropsOf(
	action: RegisteredAction,
	base: {
		readonly view: SectionView;
		readonly phase: RenderPhase;
		readonly sectionId: string;
		readonly onChange?: (sectionId: string, patch: Readonly<Record<string, unknown>>) => void;
		readonly onAsk?: (sectionId: string, groupIndex: number, action: AskAction) => void;
	},
): UiRendererProps<SectionView> {
	const capabilities: ActionCapabilities = action.capabilities(base.phase);
	const change = base.onChange;
	const ask = base.onAsk;

	return {
		payload: base.view,
		phase: base.phase,
		sectionId: base.sectionId,
		...(change !== undefined && capabilities.editable ? { onChange: change } : {}),
		...(ask !== undefined && capabilities.interactive ? { onAsk: ask } : {}),
	};
}

/**
 * **文本渲染 + 降级**：`text.render()` 返回 `UNSUPPORTED` ⇒ 一句明确的降级文本。
 *
 * 用户：「返回值为未知的，就调用降级的错误渲染器。」UI 侧的降级渲染器是
 * 降级块（`MissingRendererBlock`）；tool 侧没有 UI，降级就是**一句话**：
 *
 * ```
 * [不支持的 action: markdown / interact]
 * ```
 *
 * ⚠ 这句话要能被 AI 读懂并继续：带 `type` 与 `phase`，不含 stack、不含英文缩写。
 *
 * @param action 命中的 action
 * @param props 渲染入参（`renderPropsOf()` 的产物）
 */
export function renderTextOf(action: RegisteredAction, props: UiRendererProps<SectionView>): string {
	const rendered = action.text.render(props);
	if (rendered !== UNSUPPORTED) return rendered;
	return `[不支持的 action: ${action.type} / ${props.phase}]`;
}

/* ══════════════════════════════════════════════════════════
   注册表本体
   ══════════════════════════════════════════════════════════ */

/**
 * type → action。
 *
 * ⚠ 用 `Map` 而不是普通对象：`$type` 来自不可信的 payload，
 * `{'__proto__': …}` 这种键在普通对象上会污染原型。`Map` 没有这个问题。
 */
const ACTIONS = new Map<string, RegisteredAction>();

/** 是否已封盘。封盘后 `registerAction` 一律抛。 */
let sealed = false;

/**
 * 降级渲染器的原因 —— 决定界面上说哪句话。
 *
 * | 值 | 什么时候 |
 * |---|---|
 * | `missing`（省略时默认） | `actionOf()` 查不到这个 `$type`（没注册 / 第三方 action 没 UI） |
 * | `unsupported` | 注册了，但 `ui.render()` 返回了 `UNSUPPORTED`（这个阶段没实现） |
 */
export type FallbackReason = 'missing' | 'unsupported';

/**
 * 降级渲染器的 props —— 拿在手上的是**原始 payload**（还没有人认领它）。
 *
 * ⚠ 它**不是** `ActionDefinition`：正常 action 的前提是「payload 已经归一」；
 *   降级块恰恰是「归一不了 / 没注册 / 这一阶段没实现」时画的，
 *   它要的是原始数据本身（`$type` + JSON）。
 */
export interface FallbackRendererProps {
	/** 章节的原始 payload（可能是任意脏数据）。 */
	readonly payload: unknown;
	/** 章节 id。 */
	readonly sectionId: string;
	/**
	 * 为什么走降级。
	 *
	 * 省略 = `missing`（兼容既有调用方）。
	 */
	readonly reason?: FallbackReason;
	/** 走降级时正在画哪个阶段（`unsupported` 时用来写人话）。 */
	readonly phase?: RenderPhase;
	/**
	 * 命中的 action 的 `type`（`unsupported` 时优先用它）。
	 *
	 * 原始 payload 可能没有 `$type`（脏数据 / 旧数据），那时 `payloadTypeOf()` 给空串，
	 * 界面上就说不清是哪个 action 不支持 —— 调用方把 action 的 type 直接传进来。
	 */
	readonly actionType?: string;
}

/** 降级渲染器 —— 「查不到 / 不支持」时画什么。 */
export type FallbackRenderer = (props: FallbackRendererProps) => ReactNode;

/**
 * 降级渲染器 —— 「查不到 type」时画什么。
 *
 * ## 为什么它也是一个「渲染器」（用户 2026-11-22）
 *
 * > 「找不到注册的渲染器，降级的降级渲染器应该是组件。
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
 * 注册一个 action。
 *
 * ## 三条校验都不是"防御性编程"，各挡一个真 bug
 *
 * | 校验 | 挡什么 |
 * |---|---|
 * | 已封盘 | 运行时偷偷注册 ⇒ ① 的结论过期 |
 * | 空 type | 注册成 `''` 的组件会被「payload 缺 `$type`」误命中 —— 那本该走 ③ 报错路径 |
 * | 重复注册 | 两个组件抢同一 type ⇒ 谁生效取决于 import 顺序 = 不可预测 |
 *
 * @param action action 定义（键就是它自己的 `type`，不另传 —— 少一个「键和 type 漂移」的口子）
 * @throws 已封盘 / type 为空白 / type 重复注册
 */
export function registerAction(action: RegisteredAction): void {
	const type = action.type;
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
	if (ACTIONS.has(type)) {
		throw new Error(
			`渲染器「${type}」重复注册。` +
				'同一个 type 有两个组件时，谁生效取决于 import 顺序 —— 那是不可预测的行为。',
		);
	}
	ACTIONS.set(type, action);
}

/**
 * 设置降级渲染器 —— 「查不到 / 不支持」时画什么。
 *
 * ## 三条校验（和 registerAction 同一套理由）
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
 * 查一个 type 的 action。
 *
 * @param type payload 的 `$type`
 * @returns 命中的 action；没注册返回 `undefined`（**不抛** —— 由调用方按 ③ 处理）
 */
export function actionOf(type: string): RegisteredAction | undefined {
	return ACTIONS.get(type);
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
	return [...ACTIONS.keys()].sort();
}

/**
 * 封盘：之后 `registerAction` 一律抛。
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
	ACTIONS.clear();
	fallback = null;
	sealed = false;
}

/*
 * `ActionValidation` 只被 `ActionDefinition` 间接用到（`TextAction.validate` 的返回）。
 * 这里 re-export 一次，让「定义 action 的文件」只 import 一个模块就够。
 */
export type { ActionCapabilities, ActionValidation, RenderPhase, TextRenderer };
