/**
 * `@taskboard/contracts` —— 任务板跨包契约。
 *
 * 三类东西：
 *
 * 1. **DI 服务名**（`services.ts`）：8 个 Cordis 服务名的唯一真值，
 *    `provide` / `inject` 双方共用（字符串拼错不再静默失配）。
 * 2. **wire DTO**（`wire.ts`）：跨 HTTP 边界的 JSON 形状，服务端与浏览器共用
 *    （客户端 re-export，旧导入路径不变；服务端用它标注应答）。
 * 3. **端口形状**（`validation.ts`）：`ValidationPort` —— 校验能力的接口面，
 *    实现留在 core，换实现靠 `provide('taskboard3Validation', …)`（issue #6 第 3 项）。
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
} from './wire.ts';
