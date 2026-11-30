/**
 * `@taskboard/contracts` —— 任务板跨包契约。
 *
 * 四类东西：
 *
 * 1. **DI 服务名**（`services.ts`）：8 个 Cordis 服务名的唯一真值，
 *    `provide` / `inject` 双方共用（字符串拼错不再静默失配）。
 * 2. **wire DTO**（`wire.ts`）：跨 HTTP 边界的 JSON 形状，服务端与浏览器共用
 *    （客户端 re-export，旧导入路径不变；服务端用它标注应答）。
 *    同类的还有**消息类型**（`message.ts` 的 `TaskboardMessage`）：总线 / SSE 的形状。
 * 3. **端口形状**（`validation.ts`）：`ValidationPort` —— 校验能力的接口面，
 *    实现留在 core，换实现靠 `provide('taskboard3Validation', …)`（issue #6 第 3 项）。
 * 4. **渲染器 / action 契约**（`renderer.ts`）：`RenderPhase` + `UNSUPPORTED` +
 *    两种渲染器共用的 `RendererProps` + 纯文本的 `TextRenderer` / `TextAction`
 *    （issue #84）。UI 那一半（`UiRenderer`）在 `dsh-client` —— `ReactNode` 不能进
 *    零依赖的契约包，见该文件头。
 *
 * ⚠ **消息相关的东西按簇分开放，不要合并成一个「消息包」**（讨论 #8 §5）：
 *   消息类型在这里（契约），`Bus` 在 `core`（卡层），`SseHub` 在 `dsh`（传输层），
 *   toast 在 `dsh-client`（UI）。各文件头都写了这条边界。
 *
 * ## 硬约束（不要破坏）
 *
 * - **零运行时依赖、零 `@taskboard/*` 依赖**：`tsconfig.json` 的
 *   `references: []` + `package.json` 的 `dependencies` 为空是机械保证。
 *   一旦 import core / protocol，契约包就变成了实现包的附庸（还会把
 *   `node:sqlite` / zod / yaml 拖进客户端 bundle）。
 * - **不放实现**：默认实现、校验逻辑、端口门面都不在这里。
 * - **状态词表 / 分组名仍留在 `@taskboard/protocol`**：那是领域词汇，
 *   不是「跨包接口形状」，搬过来会让 protocol 与 contracts 互相重复。
 */

export { SERVICES } from './services.ts';
export type { ServiceKey, ServiceName } from './services.ts';

export type {
	ContentValidationFailure,
	ContentValidationResult,
	TemplateDefinitionResult,
	ValidationPort,
} from './validation.ts';

/*
 * 渲染器 / action 契约（issue #84）。
 *
 * ⚠ `UNSUPPORTED` 是**运行时值**（一个 unique symbol），不是类型 —— 它必须
 *   真的能 `===` 比较，所以这里用 `export {}` 而不是 `export type {}`。
 */
export { UNSUPPORTED } from './renderer.ts';
export type {
	ActionCapabilities,
	ActionValidation,
	RenderPhase,
	RendererProps,
	TextAction,
	TextRenderer,
} from './renderer.ts';

export type {
	ArchiveResult,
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
	PermissionAxisOption,
	PermissionLevels,
	PermissionSnapshot,
	PermissionView,
	RelationEntry,
	Relations,
	RenderCheckResult,
	StateData,
	TemplateRef,
	TemplateSummary,
	ToolPolicyView,
	Workspace,
	WorkspaceInfo,
} from './wire.ts';

/*
 * 存储实现的只读检查面（issue #87）。
 *
 * ⚠ **不是** `CardStore` 端口的一部分 —— 路径是存储实现细节，不是领域概念。
 *   生产方 `@taskboard/store` 在自己的返回值上暴露；消费方 `@taskboard/dsh`
 *   用交叉类型探测，缺字段就降级。
 */
export type { StoreInspection } from './store-inspection.ts';

/*
 * 消息类型（讨论 #8 §5：消息类型属契约，总线属卡层，SSE 属传输层）。
 * 总线与 SSE 自己 re-export / import 这一份，不各写一遍。
 */
export type { TaskboardMessage } from './message.ts';
