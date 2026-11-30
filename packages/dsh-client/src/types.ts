/**
 * 本包的**数据形状入口** —— 跨 HTTP 边界的 wire DTO 已迁到 `@taskboard/contracts`。
 *
 * ## 为什么搬走
 *
 * 这些形状不只是客户端读：服务端（`@taskboard/dsh`）也写它们。以前两份手抄，
 * 已真实漂移过两处（`HistoryEntry` 缺 `actor`、`TemplateSummary` 缺 `codePrefix`）。
 * ⇒ 现在真值在契约包：服务端用同一份类型标注应答，客户端 re-export 保持旧导入
 * 路径（`./types.ts` / `../types.ts`）不变。
 *
 * ## 为什么这里还留着 `CardAction` / `ActionRequest` / `ActionResult`
 *
 * `CardAction` 的 `transition.to` 是 `@taskboard/protocol` 的 `TaskState`。
 * 契约包**零 `@taskboard` 依赖**（否则会把 protocol 拖进它的依赖图），而把
 * `TaskState` 写成 `string` 只会让 `pure/card-action.ts` 多一次 `as TaskState`
 * 断言、并放非法状态进编译期。⇒ 按钮动作代数留在客户端；它也不是 DTO 投影，
 * 是「点哪个按钮」的领域类型。
 *
 * ## 客户端为什么不直接 import core
 *
 * `core` 会 `import 'node:sqlite'` —— 那是 Node 内置模块，浏览器里不存在。
 * 一旦本包 import core，bundler 会尝试解析 `node:sqlite`，客户端 bundle 直接炸。
 * ⇒ wire 形状是 core 领域形状的**结构投影**，一致性由
 * `test/schema-parity.test.ts`（编译期双向键集 + 运行期固定样例）钉住。
 */

import type { Card } from '@taskboard/contracts';
import type { TaskState } from '@taskboard/protocol';

export type {
	Card,
	CardHolder,
	CardSection,
	CardUnread,
	Envelope,
	FailEnvelope,
	HistoryActor,
	HistoryEntry,
	KindSummary,
	OkEnvelope,
	RelationEntry,
	Relations,
	StateData,
	TemplateRef,
	TemplateSummary,
	Workspace,
	WorkspaceInfo,
} from '@taskboard/contracts';

/**
 * 一次转移请求的动作。
 *
 * `transition.to` 用的是 `@taskboard/protocol` 的 `TaskState`（**纯类型导入**，
 * 不进 bundle）—— 源头 `ButtonAction.to` 本来就是它，写成 `string` 只会让
 * `pure/card-action.ts` 多一次 `as TaskState` 断言，并放非法状态进编译期。
 */
export type CardAction =
	/** 采纳草稿。 */
	| { readonly kind: 'adopt' }
	/** 领取：提交 → 处理中。 */
	| { readonly kind: 'claim' }
	/** 搁置：处理中 → 提交。 */
	| { readonly kind: 'release' }
	/** 普通转移。 */
	| { readonly kind: 'transition'; readonly to: TaskState };

/** 点击一个按钮要发的东西。 */
export interface ActionRequest {
	readonly cardId: string;
	readonly action: CardAction;
}

/** 转移成功后的返回。 */
export interface ActionResult {
	readonly card: Card;
	/** 沿树重算后跟着变了的卡（UI 要就地替换）。 */
	readonly recomputed: readonly Card[];
}
