/**
 * **渲染器与 action 的统一契约** —— 参数是阶段，返回值是「画出来的东西」或「我不支持」。
 *
 * ## 用户原话（讨论 #83 第 3 条，2026-11-30）
 *
 * > 「文本渲染器和ui渲染器都改接口定义。参数是阶段。然后有一个返回值。
 * >   返回值为未知的，就调用降级的错误渲染器。不再用三个函数进行要求。」
 * >
 * > 「对ai tool进行编辑的，让action自己提供验证架构。ai的tool也要做成接口。
 * >   并且action自己也要是接口。至少提供自己在哪个阶段的信息。
 * >   tool交互处也作为一个渲染器实现，不过是纯文本交互的渲染器。」
 *
 * ⇒ 这一份契约**同时**服务 UI 与 AI tool 两侧：
 *
 * | 出口 | 在哪 | 返回什么 | 谁用 |
 * |---|---|---|---|
 * | `TextRenderer` | **本文件**（零依赖） | `string` / `UNSUPPORTED` | AI tool 的交互文本 |
 * | `UiRenderer` | `@taskboard/dsh-client` 的 `render-registry.ts` | `ReactNode` / `UNSUPPORTED` | 卡片正文的章节 |
 *
 * ## ⚠ 为什么 `UiRenderer` 不在这里（ReactNode 不能进契约包）
 *
 * 契约包的硬约束是**零运行时依赖、零 `@taskboard/*` 依赖**（`package.json` 的
 * `dependencies` 为空 + `tsconfig.json` 的 `references: []` 是机械保证，见 `index.ts`
 * 文件头）。`ReactNode` 来自 `react` ⇒ 放进这里就等于把 React 拖进一条
 * 「零依赖」的契约边界，而且 tool 侧（Host 进程）根本不需要它。
 *
 * ⇒ 拆成两半：**纯文本/阶段/哨兵/公共 props 在这里，ReactNode 那一半在客户端**。
 *   两边共享 `RendererProps` / `RenderPhase` / `UNSUPPORTED` 的**同一个类型来源**。
 *
 * ## ⚠ 为什么「未知」是 `unique symbol` 而不是 `undefined`
 *
 * `undefined` 是**合法的 ReactNode**（React 允许组件返回 `undefined`，表示什么都不画）。
 * 用它当哨兵的话，「我不支持这个阶段」和「这个阶段就是什么都不画」在类型上、
 * 在运行时都区分不了 —— 调用方只能靠约定，而那正是这一轮要清掉的东西。
 *
 * `unique symbol` 是 TypeScript 里唯一「每个声明都互不兼容」的原始类型：
 * 只有 `UNSUPPORTED` 这一个值能赋给它，别的 symbol / undefined / null 都不行。
 * 于是 `render()` 的返回值判断是**穷尽的**（`=== UNSUPPORTED` 一侧是哨兵，
 * 另一侧就是真的画出来的东西）。
 */

/**
 * 渲染阶段 —— **渲染器的唯一参数轴**（用户：参数是阶段）。
 *
 * | 阶段 | 生命周期 | 语义 |
 * |---|---|---|
 * | `edit` | 建卡 / 草稿 | 可编辑（能不能改由 action 的 `capabilities` 说） |
 * | `interact` | 进行 / 搁置 | 可交互（能点能填，但不一定可编辑） |
 * | `freeze` | 终结 / 父层判只读 | 只读展示 |
 *
 * ⚠ 它和 `Section` 的 `phase` prop（`create` / `active` / `ended`）**不是一回事**：
 *   后者是生命周期，前者是「这一帧按哪个阶段画」。两者的换算只在
 *   `@taskboard/dsh-client` 的 `renderPhaseOf()` 里做一次。
 */
export type RenderPhase = 'edit' | 'interact' | 'freeze';

/**
 * 「我不支持这个阶段 / 这份输入」的**哨兵**。
 *
 * 渲染器返回它 ⇒ **调用方降级到错误渲染器**（UI：降级块；tool：一句降级文本）。
 * 它不是异常：**返回它是合法结局**，不是 `throw`。
 *
 * 用 `unique symbol` 的理由见文件头（`undefined` 是合法 ReactNode，区分不了）。
 */
export const UNSUPPORTED: unique symbol = Symbol('taskboard3.renderer.unsupported');

/**
 * 两种渲染器**共用**的入参。
 *
 * ## `payload` 是「归一后的渲染载荷」，不是卡上的原始 JSON
 *
 * UI 侧填的是 `pure/section.ts` 的 `sectionViewOf()` 的结论（`TextSectionView` 等）；
 * tool 侧填的是 `action.validate()` 的产物。两边都保证「渲染器只认自己那份形状」。
 *
 * ## `phase` 是必填的
 *
 * 用户要的「参数是阶段」就是这个字段 —— 不需要三个函数、也不需要
 * `editable` / `interactive` 两个布尔（那属于 action 的 `capabilities()`）。
 *
 * ## 回调由**调用方按 action 的能力表**决定给不给
 *
 * 例：`ask` 在 `edit` 阶段 `capabilities().editable === false` ⇒ 调用方不会传
 * `onChange`。渲染器不必自己判断「这个阶段该不该可编辑」。
 *
 * @typeParam P 渲染载荷（UI 是章节视图，tool 是校验后的 payload）
 * @typeParam A 作答动作的类型 —— 契约包不能 import `AskAction`（零依赖），
 *   所以默认 `unknown`，由客户端把它收窄成 `AskAction`。
 */
export interface RendererProps<P, A = unknown> {
	/** 这一帧的渲染载荷。 */
	readonly payload: P;
	/** 这一帧按哪个阶段画。 */
	readonly phase: RenderPhase;
	/** 章节 id（`Card.sections` 的 key）—— 回调原样带回它。 */
	readonly sectionId: string;
	/** 内容改回（章节 id + 要合并进 payload 的字段）。 */
	readonly onChange?: (sectionId: string, patch: Readonly<Record<string, unknown>>) => void;
	/** 作答（章节 id + 组下标 + 动作）。 */
	readonly onAsk?: (sectionId: string, groupIndex: number, action: A) => void;
}

/**
 * **文本渲染器** —— 给 AI tool 的交互处用（用户：「tool交互处也作为一个渲染器实现，
 * 不过是纯文本交互的渲染器」）。
 *
 * 和 UI 渲染器同一套 `RendererProps`、同一个哨兵；只把返回值换成 `string`。
 * 返回 `UNSUPPORTED` ⇒ 调用方给一句明确的降级文本（`renderTextOf()`）。
 */
export interface TextRenderer<P, A = unknown> {
	/**
	 * 把这一帧画成纯文本。
	 *
	 * @param props 见 `RendererProps`
	 * @returns 人读的纯文本；`UNSUPPORTED` = 这个阶段 / 这份输入不支持
	 */
	render(props: RendererProps<P, A>): string | typeof UNSUPPORTED;
}

/**
 * **action 在这一阶段支持什么** —— 用户要的「至少提供自己在哪个阶段的信息」。
 *
 * | 字段 | 决定什么 | 渲染器里的落点 |
 * |---|---|---|
 * | `editable` | 能不能改内容（写回 `onChange`） | 不可编辑 ⇒ 调用方不传 `onChange` ⇒ 渲染器画只读形状 |
 * | `interactive` | 能不能作答 / 点选（`onAsk`） | 不可交互 ⇒ 调用方不传 `onAsk` |
 *
 * ⚠ 这是 **action 自己的声明**，不是调用方的判断：JSON 分不出「哪些内容不可编辑」，
 *   统一裁决不了（用户：「只能靠各个action自行实现」）。
 */
export interface ActionCapabilities {
	/** 这一阶段能改内容吗。 */
	readonly editable: boolean;
	/** 这一阶段能作答 / 点选吗。 */
	readonly interactive: boolean;
}

/**
 * action **自带的校验架构**的结果（用户：「让action自己提供验证架构」）。
 *
 * 形状刻意贴着契约包已有的 `ValidationPort`（`validation.ts`）：
 * `ok: true` 带校验后的 payload，`ok: false` 带一句能直接展示给人 / AI 的话。
 * 不用 `Failure` 是因为契约包没有 `ErrorCode`（零依赖）——
 * tool 侧收到失败后自己包成协议错误。
 *
 * @typeParam P 校验通过后的 payload（= 该 action 的渲染载荷）
 */
export type ActionValidation<P> =
	| { readonly ok: true; readonly payload: P }
	| { readonly ok: false; readonly message: string };

/**
 * **AI tool 侧的 action 接口** —— 「ai的tool也要做成接口；并且action自己也要是接口」。
 *
 * 它是 UI 侧 `ActionDefinition`（`@taskboard/dsh-client`）去掉 `type` / `ui` 之后的那一半：
 * tool 只知道「这个阶段支持什么、怎么校验、文本画成什么」，不需要 React。
 *
 * ## 为什么 `validate` 在 action 上而不是一个全局校验器
 *
 * 用户原话：「由于技术上可以编辑和不可以编辑的东西都是json。无法区分，校验，裁决。
 * 只能靠各个action自行实现。」⇒ 每种 payload 的形状知识归它自己的 action，
 * 上层不写 `switch ($type)`。
 *
 * @typeParam P 载荷类型
 * @typeParam A 作答动作类型（默认 `unknown`，见 `RendererProps`）
 */
export interface TextAction<P, A = unknown> {
	/**
	 * 这一阶段支持什么。
	 *
	 * @param phase 要问的阶段
	 */
	readonly capabilities: (phase: RenderPhase) => ActionCapabilities;

	/**
	 * 校验一份**原始** JSON（AI tool 的入参）。
	 *
	 * @param raw 任意未知数据（可能来自模型，不保证形状）
	 * @returns 成功给归一后的 payload，失败给一句人话
	 */
	readonly validate: (raw: unknown) => ActionValidation<P>;

	/** 同一套 props 的纯文本渲染。 */
	readonly text: TextRenderer<P, A>;
}
