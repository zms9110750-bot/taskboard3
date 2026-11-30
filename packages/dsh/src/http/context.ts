/**
 * 路由的**共享上下文**：前缀、装配参数、单次请求的上下文。
 *
 * ## 为什么单独一个文件
 *
 * `index.ts` 要 import 各 `routes-*.ts`，各 `routes-*.ts` 又要用同一套类型 ——
 * 类型放 `index.ts` 会形成**循环 import**（虽然 `import type` 不会真跑起来，
 * 但读的人得先判断「这个循环安不安全」）。放这里，依赖是单向的：
 *
 * ```
 * routes-*.ts ──▶ context.ts / envelope.ts / request.ts
 * index.ts    ──▶ routes-*.ts
 * ```
 *
 * ## 路径约定
 *
 * Host 注册用**带前导 `/`** 的绝对路径（`/taskboard3`）。
 * 浏览器 `fetch` 用**不带前导 `/`** 的相对形式 —— 页面可能挂在子路径下，
 * 绝对路径会跳出挂载点。见 `dsh-host-open-in-app/src/shared.ts:10-26`。
 */

import type { StoreInspection } from '@taskboard/contracts';
import type { Taskboard } from '@taskboard/core';
import type { ToolGuardKv } from '@taskboard/dsh-agent-guard';
import type { SseHub } from '../sse.ts';
import type { ConnectionLike, IncomingLike, OutgoingLike, ReadableIncoming } from '../types.ts';

/** 路由前缀（Host 注册用，带前导 `/`）。 */
export const ROUTE_PREFIX = '/taskboard3';

/** 路由装配参数。 */
export interface RouteDeps {
	/** 任务板实例。 */
	readonly taskboard: Taskboard;
	/**
	 * 存储端口。
	 *
	 * 本包只用两件事：`kv`（存 agent 侧档位；那套权限不归 core）和
	 * `StoreInspection` 的**只读探测**（`dbPath` / `countCards`，issue #87）。
	 *
	 * ⚠ 两个字段都是**可选**的：存储实现可以不暴露它们（内存实现就没有路径）。
	 *   ⇒ `GET /api/workspace-info` 缺 `dbPath` 时返回空串、缺 `countCards` 时
	 *   回落到 core 的 `list().length`。**不把它写成必需**，否则「换实现」这条路
	 *   会被一个界面用的字段绑死。
	 */
	readonly kv: ToolGuardKv & StoreInspection;
	/** 鉴权服务。 */
	readonly connection: ConnectionLike;
	/**
	 * 解析「本次请求的默认空间」。
	 *
	 * ⚠ 这是**入口的默认参数策略**，不是 core 的概念。core 只认显式 `workspaceId`。
	 *   用户裁定：「整个激活都只对 dsh 会话有效。mcp 是没法提供的。」
	 */
	readonly defaultWorkspaceId: () => Promise<string>;
	/**
	 * GET /api/tools 的处理器 —— 由 `@taskboard/dsh-agent-guard` 那一行提供。
	 *
	 * ⚠ 本包**不实现**它，只把请求转过去：端点随 agent-guard 那一行开关，
	 *   关掉 ⇒ `undefined` ⇒ 落到 404。
	 *
	 * ⚠ 「不 import 那个包」是**旧注释，已不成立**：`routes-tools.ts` 顶部静态
	 *   import 了它的公开导出（档位选项表 / 解析与读写函数）。那是**包级硬依赖**；
	 *   「关掉插件行不会崩」靠的是服务用 `ctx.get()` 运行时探测
	 *   （见 `src/index.ts` 的 `guardService`），不是靠不 import。
	 *
	 *   用户 `2026-11-23`：「这个访问工具的事情也要在agentguard这个包里。
	 *   因为只有他会用。」
	 */
	readonly agentGuardTools?: (connection: ConnectionLike, req: IncomingLike, res: OutgoingLike) => boolean;
	/**
	 * SSE 连接管理器 —— **原型期脚手架**。
	 *
	 * ⚠ 与 `core/src/bus.ts` 同生共死。拆 `bus.ts` 时删掉本字段与
	 *   `routes-bus.ts` 里的 `GET /api/events` 那一段。见 `src/sse.ts` 文件头。
	 */
	readonly events?: SseHub;
}

/**
 * 一个路由模块拿到的**单次请求上下文**。
 *
 * ⚠ `tail` = 去掉 `/taskboard3/api` 之后剩下的部分（含前导 `/`）。
 *   各模块一律按 `tail` 判路径 —— **不要**在模块里再拼前缀。
 */
export interface RouteContext {
	/** 装配参数（存储端口 / 事件 / agent-guard 处理器）。 */
	readonly deps: RouteDeps;
	/** 任务板实例（= `deps.taskboard`，摊平是为了少写一层）。 */
	readonly taskboard: Taskboard;
	readonly req: ReadableIncoming;
	readonly res: OutgoingLike;
	/** 已大写的 HTTP 方法。 */
	readonly method: string;
	/** 已解析的 query。 */
	readonly query: URLSearchParams;
	/** 去掉 `/taskboard3/api` 之后的路径（含前导 `/`）。 */
	readonly tail: string;
	/**
	 * 解析「本次请求的空间」：显式给的优先，否则回落入口的默认空间策略。
	 *
	 * ⚠ 这是**入口的默认参数策略**，不是 core 概念（core 只认显式 `workspaceId`）。
	 * ⚠ 只统一「取不到时怎么回落」；**传输方式仍按端点分工**（既有契约，别顺手统一）：
	 *   读端点从 `?workspace=` 取，写端点从 body 的 `workspaceId` 取。
	 */
	readonly resolveWorkspace: (explicit: string | null | undefined) => Promise<string>;
}

/**
 * 一个路由模块的入口形状。
 *
 * @returns `true` = 本模块认领了这条请求（响应已写）；`false` = 不是我的，交给下一个
 */
export type RouteHandler = (context: RouteContext) => Promise<boolean>;
