/**
 * 任务板实例 —— 工厂 + 全部公开方法。
 *
 * ## 三条不变量
 *
 * ① **所有方法显式带 `workspaceId`。** 没有会话概念，没有「激活」。
 *   用户 `2026-11-13`：「整个激活都只对 dsh 会话有效。mcp 是没法提供的。」
 *   ⇒ 默认空间是**各个入口自己的策略**，不是 core 的字段。
 *
 * ② **core 不认识 dsh。** 不 import 任何 `@deepseek-ai/*`。
 *   ⇒ dsh 入口与 mcp 入口都能用它，各自提供自己的收口。
 *
 * ③ **校验在 core，不在调用方。** 用户裁定：「就在 core 里面验证就好了。
 *   因为用户从 ui 里面创建卡，也是走数据给 core 的。」
 *
 *
 * ## 文件怎么分了（`board/`）
 *
 * 拆分前本文件 2376 行：既装「工厂 + 全部公开方法」，又装「对外 re-export」。
 * 现在它只剩**装配 + re-export**，方法按「同一次改动会不会一起变」落到 `board/`：
 *
 * | 文件 | 装什么 |
 * |---|---|
 * | `board/api.ts` | `Taskboard` 接口 + 写操作结果形状 |
 * | `board/options.ts` | `TaskboardOptions` / `CommonOptions` |
 * | `board/context.ts` | 各簇共享的依赖面 `BoardContext` |
 * | `board/setup.ts` | `createBoardContext`（注册表 / 校验端口 / 写卡收口 / `close`） |
 * | `board/workspaces.ts` | 工作空间门面 |
 * | `board/reads.ts` | `list` / `get` / `search` / `updates` / `markSeen` |
 * | `board/writes.ts` | `create` / `update` / `replaceContentAt` / `remove`（含取代级联） |
 * | `board/status.ts` | `adopt` / `claim` / `release` / `transition` / `recomputeUpward` / `transitionAdvice` |
 * | `board/blockers.ts` | 依赖不成功的阻碍卡（issue #85） |
 * | `board/tool-policy.ts` | 工具权限四档 + 组图（issue #66） |
 * | `board/ui-permission.ts` | UI 权限档位 + AI 改状态总闸 |
 * | `board/templates.ts` | 模板 / 类别 / 领域 / action 注册面 |
 * | `board/policy-kv.ts` | 不可信 kv 值的清洗 / 档位读取 |
 * | `board/graph-cache.ts` | 启动时读组图（坏值备份的前半） |
 *
 * ## 为什么只剩这两件事
 *
 * · `createTaskboard` 是**装配**：造 context、把各簇的 `Pick<Taskboard, …>` 拼成实例；
 * · 下面的 re-export 是**下游唯一入口**（`package.json` 的 `exports` 只有 `"."`）。
 *
 * ⚠ 「公开 API 一个都不许少」有编译期守卫：`keyof Taskboard` 与各簇 `Pick` 的并集
 *   差集必须为空（见文件末尾的 `_ALL_TASKBOARD_KEYS_COVERED`）。
 */

import type { Taskboard } from './board/api.ts';
import type { BoardContext } from './board/context.ts';
import type { TaskboardOptions } from './board/options.ts';
import { createReadApi } from './board/reads.ts';
import { createBoardContext } from './board/setup.ts';
import { createStatusApi } from './board/status.ts';
import { createTemplateApi } from './board/templates.ts';
import type { ToolPolicyOps } from './board/tool-policy.ts';
import type { UiPermissionOps } from './board/ui-permission.ts';
import { createWorkspaceApi } from './board/workspaces.ts';
import { createWriteApi } from './board/writes.ts';

/**
 * 建一个任务板实例。
 *
 * 装配只有两步：造 context（`createBoardContext`）→ 把各簇的公开面拼起来。
 * 方法体全在 `board/*.ts`，本函数不碰任何领域逻辑。
 *
 * @throws 存储打不开（这是装配错误，不该静默降级）
 */
export function createTaskboard(options: TaskboardOptions): Taskboard {
	const ctx: BoardContext = createBoardContext(options);

	/*
	 * ⚠ 每个簇返回的是 `Pick<Taskboard, …>`（不是 `Partial`）：方法名 / 签名写错在簇里
	 *   就编译失败，不会等到这里才发现。
	 */
	const board: Taskboard = {
		...createWorkspaceApi(ctx),
		...createReadApi(ctx),
		...ctx.toolPolicy.api,
		...ctx.uiPermission.api,
		...createWriteApi(ctx),
		...createStatusApi(ctx),
		...createTemplateApi(ctx),
		close: ctx.close,
	};

	return board;
}

/*
 * ── 编译期守卫：`Taskboard` 的每个键都必须被某个簇覆盖 ──
 *
 * `Exclude<…>` 不是 `never` ⇒ 模板参数约束 `T extends never` 不满足 ⇒ 编译失败。
 * 这是「公开 API 一个都不许少」的机器守卫（不是注释约定）。
 */
type AssertNever<T extends never> = T;
type CoveredApiKeys =
	| keyof ReturnType<typeof createWorkspaceApi>
	| keyof ReturnType<typeof createReadApi>
	| keyof ReturnType<typeof createWriteApi>
	| keyof ReturnType<typeof createStatusApi>
	| keyof ReturnType<typeof createTemplateApi>
	| keyof ToolPolicyOps['api']
	| keyof UiPermissionOps['api']
	| 'close';
type _ALL_TASKBOARD_KEYS_COVERED = AssertNever<Exclude<keyof Taskboard, CoveredApiKeys>>;

/*
 * ── 本模块自己声明过的公开类型（拆分后搬进 `board/`，仍从包根导出） ──
 *
 * ⚠ 这五个名字拆分前就由 `index.ts` 导出（`Taskboard` / `TaskboardOptions` 是
 *   下游与测试直接 import 的入口）⇒ 搬家后必须原样再导出，否则是破坏性变更。
 */
export type { StatusWriteOk, StatusWriteResult, Taskboard } from './board/api.ts';
export type { TaskboardOptions } from './board/options.ts';

/* ────────────────────────── 对外契约（下游 import 这些） ──────────────────────────
 *
 * ## 为什么在这里再导出一次
 *
 * 下面这些名字的实现分散在 `ports.ts` / `card.ts` 等文件，
 * 但**下游只该认一个入口**（`package.json` 的 `exports` 只有 `"."`）。
 * ⇒ 内部怎么分文件是 core 的自由，对外面只暴露这一个面。
 *
 * ⚠ **SQLite 实现不在 core**（用户 `2026-11-23` 的拆分）：
 *   它在持久化那一侧（`2026-11-30` 起是 `@taskboard/store`，原 `io` 包）。
 *   core 只导出 `CardStore` **接口**，
 *   不认识任何具体实现 —— 这才让「换实现」从注释变成事实。
 */

/*
 * ── 广播总线（⚠ 原型期脚手架，整个可删） ──
 *
 * `bus.ts` 的文件头写了拆解步骤。**导出 `createBus` 是为了让入口（dsh / mcp）
 * 能真的造出一个 bus 传给 `createTaskboard({ bus })`** —— 不导出它，入口只能
 * 自己照结构再写一个（dsh 现在就是这么绕的），那正是要避免的「第二份真值」。
 */
export { createBus, type Bus, type TaskboardMessage } from './bus.ts';

/**
 * action 的字符串输出 —— 每个 action 注册一个函数（JSON object → string）。
 *
 * 用户 2026-11-22：「每个 action 要注册一个函数。从 json Object 到 string。」
 */
export {
	createActionTextRegistry,
	DEFAULT_ACTION_TEXT,
	textOfAction,
	type ActionTextFn,
	type ActionTextRegistry,
} from './action-text.ts';


/*
 * ── 搜索（core 强依赖） ──
 *
 * 用户裁定：「就强耦合吧」⇒ 搜索不是端口，`TaskboardOptions` 里没有 `search`。
 * 下面导出的是 core 自己的搜索实现及其零件 —— 供 UI / AI 工具直接复用
 * （比如 UI 在客户端本地筛选时用同一套规则，不另写一份）。
 */
export {
	createSearch,
	includesDrafts,
	titleMatches,
	isStatusGroup,
	STATUS_GROUPS,
	DEFAULT_DRAFT_STATE,
	type SearchCondition,
	type SearchOptions,
	type SearchStrategy,
} from './search.ts';

export type { CardStore } from './ports.ts';

/*
 * ── 校验端口（issue #6 第 3 项 / 讨论 #8 §5） ──
 *
 * 端口**形状**在 `@taskboard/contracts`（`ValidationPort`，零依赖）；
 * 这里是 core 的具体化：模板定义用 `TemplateDef`、失败用 protocol 的 `Failure`。
 * 换实现只要给 `createTaskboard({ validation })` 传一个满足端口的对象 ——
 * **不拆包**，因为现在只有一个实现，拆包换不来可替换性（那是端口给的）。
 */
export { createDefaultValidation, type DefaultValidation } from './validation.ts';
export type { TaskboardValidation } from './validation.ts';

export type {
	Card,
	CardId,
	WorkspaceId,
	CardSection,
	CardHolder,
	HistoryEntry,
	RelationEntry,
	Relations,
	TemplateRef,
} from './card.ts';

/** 持有者工具（多人协作）。 */
export { isHeldBy, holderIdsOf, withHolder, withoutHolder } from './card.ts';

/** 「模板内 JSON」投影（tool contract v2：`{ [sectionKey]: actionPayload }`）。 */
export { contentOfCard } from './content-path.ts';

/** 建卡入参（AI 工具层要构造它；公开面的一部分）。 */
export type { CreateInput, CreateOrigin, CreateResult } from './create.ts';

/** 状态转移建议（「接下来能去哪 + 条件目标」，tool contract v2）。 */
export {
	transitionAdviceOf,
	type TransitionAction,
	type TransitionAdvice,
	type TransitionAdviceOptions,
	type TransitionBlocker,
	type TransitionCondition,
	type TransitionTargetAdvice,
} from './advice.ts';

/** 按钮 `method` 判据（「这次转移是不是采纳」；HTTP 用户按钮用，v1 在 dsh/actions.ts）。 */
export { adoptTargetOf, isAdoptTransition } from './actions.ts';

/**
 * 工具权限（BASE 常量 + 四档增量 + UI 权限判定）。
 *
 * ⚠ **agent 侧权限不在这里**（用户 `2026-11-23`）：`ToolGuardLevel` /
 *   `TOOL_GUARD_OPTIONS` / `judgeToolCall` 整套搬到 `@taskboard/dsh-tools`。
 *   core 只留「任务板自己那几个工具的放行表」+「用户授权 AI 做哪个卡动作」。
 */
export {
	BASE_TOOLS,
	POLICY_TOOLS,
	EXECUTION_TOOLS,
	READONLY_TOOLS,
	EMPTY_POLICY_STORE,
	CARD_ACTION_OPTIONS,
	judgeCardAction,
	isBaseTool,
	isPolicyTool,
	effectiveToolsOf,
	extrasOf,
	type CardActionAllowed,
	type CardActionDenied,
	type CardActionLevel,
	type CardActionName,
	type CardActionVerdict,
	type ToolPolicyDelta,
	type ToolPolicyGroup,
	type ToolPolicyScopeChange,
	type ToolPolicyScopeInput,
	type ToolPolicyStore,
} from './permission.ts';

/**
 * 工具组图（纯逻辑：节点 / 包含边 / 环检测 / 拓扑分层布局）。
 *
 * ⚠ **实现只有一份**（issue #66）：UI 的 `@taskboard/dsh-permissions` 从这里
 *   引用（可走子路径 `@taskboard/core/tool-graph`，避免包根把 yaml / node:fs
 *   拖进浏览器包）；服务端写图前的校验也用它。
 */
export {
	addEdge,
	addNode,
	ancestorGroups,
	childrenOf,
	connectedGroupCount,
	cyclePathIfAdded,
	DEFAULT_LAYOUT,
	emptyGraph,
	expandedToolIds,
	firstCycle,
	layoutGraph,
	moveNode,
	nodeOf,
	orthogonalPath,
	parentsOf,
	pathBetween,
	removeEdge,
	removeNode,
	topoLayers,
	type AddEdgeErrorCode,
	type AddEdgeResult,
	type LayoutBox,
	type LayoutOptions,
	type ToolGraph,
	type ToolGraphEdge,
	type ToolGraphNode,
	type TopoError,
	type TopoResult,
} from './tool-graph.ts';

/**
 * 工具组图的**落库文档**（kv `toolGraph:v1`）+ 校验 + 包含闭包（issue #66）。
 *
 * ⚠ 与上面那个模块分开：`tool-graph.ts` 是画布模型（有坐标 / 显示名），
 *   这里才是持久化契约（只有组名 / 列号 / 包含边）。
 */
export {
	EMPTY_TOOL_GRAPH,
	GROUP_PREFIX,
	TOOL_GRAPH_KEY,
	TOOL_PREFIX,
	groupToolClosure,
	hasToolGraph,
	toolGraphCorruptKeyOf,
	toolGraphOf,
	validateToolGraphDoc,
	type ToolGraphDoc,
	type ToolGraphDocErrorCode,
	type ToolGraphDocResult,
	type ToolGraphGroup,
} from './tool-graph-doc.ts';

/** 未读工具（卡上的字段 + 维护它的纯函数）。 */
export {
	UNREAD_NONE,
	clearedUnread,
	unreadAfter,
	type CardUnread,
} from './card.ts';

/** 更新计数（未读是卡的字段，这里只做挑选）。 */
export {
	computeUpdates,
	markCardSeen,
	type UpdateReader,
	type UpdatesResult,
} from './updates.ts';

/** 类别定义（`needsClaim` 由它声明）。 */
export { BUILTIN_KINDS, KindRegistry, type KindDef } from './template/kinds.ts';

/* ── 渲染注册表（core 侧：只比对字符串 / 只算描述，零 React）──
 *
 * 用户 `2026-11-18`：「core看着模板，说我这里需要什么什么……
 * ui在和core接通的时候，core就看ui给的注册。如果没有对应的，就进行警告。
 * ui真用了，而没有注册的时候，就报错。并core提供备用的渲染器：直接渲染只读的格式化json。」
 *
 * ⚠ 这两个是**纯函数**，能不能单测是设计的一部分 —— 所以它们不写日志、不抛。
 */
export {
	missingRenderers,
	jsonPreviewOf,
	JSON_PREVIEW_MAX_ITEMS,
	JSON_PREVIEW_MAX_DEPTH,
	JSON_PREVIEW_MAX_STRING,
	type JsonPreview,
} from './render/registry.ts';
