/**
 * HTTP 路由 —— 浏览器与 Host 之间的数据通道。**组装与分派**。
 *
 * ## 为什么是裸 handler 而不是 `resource`
 *
 * `dsh-host-webserver` 的 `resource(request, peer)` **只接 `GET` / `HEAD`**，
 * 其它方法直接被 405。任务板有写操作（建卡、改卡、转移状态）⇒ 只能用
 * 裸 `handler(req, res)`，并自己完成鉴权。
 *
 * ## 鉴权
 *
 * `ctx.connection.requestRejection(req)` —— 见 `envelope.ts` 的 `rejected()`，
 * 它先于任何路径判断执行（未通过时连路径都不看）。
 *
 * ## 模块分工
 *
 * | 文件 | 内容 |
 * |---|---|
 * | `context.ts` | 前缀 / `RouteDeps` / 单次请求上下文 `RouteContext` |
 * | `envelope.ts` | 应答与错误信封（`sendOk` / `sendFailure` / `statusOf` / 405） |
 * | `request.ts` | 读 body / 拆 URL / 取字段 |
 * | `routes-cards.ts` | 卡的 CRUD / 转移 / 已读 / 搜索 / 未读概览 |
 * | `routes-workspace.ts` | 空间 CRUD / 归档 / 全量状态 / 模板 |
 * | `routes-tools.ts` | 工具清单 / 模板授权 / 工具组图 / 两条轴的档位 |
 * | `routes-ui.ts` | 界面态（组 / 折叠 / 展开）+ 渲染器自检 |
 * | `routes-bus.ts` | `GET /api/events`（SSE，原型期脚手架） |
 * | `index.ts` | 本文件：组装 handler、按前缀分派、错误映射 |
 *
 * ## 分派顺序为什么不影响行为
 *
 * 各模块的**尾串集合两两不相交**（精确匹配的 tail 互不相同；四条正则
 * `/^\/workspaces\/([^/]+)\/(archive|unarchive)$/`、`/^\/cards\/([^/]+)\/seen$/`、
 * `/^\/cards\/([^/]+)\/action$/`、`/^\/cards\/([^/]+)$/` 也互不重叠）⇒
 * 「第一个认领的模块处理」与拆分前「一条 if 链」等价。
 *
 * ⚠ **加新端点时必须自己确认没和已有的尾串撞**。撞了就会变成「谁先谁赢」，
 *   那正是拆分前那条 if 链靠顺序维持的东西。
 */

import { ErrorCode, failure } from '@taskboard/protocol';

import type { OutgoingLike, ReadableIncoming, WebServerLike } from '../types.ts';
import type { RouteContext, RouteDeps, RouteHandler } from './context.ts';
import { ROUTE_PREFIX } from './context.ts';
import { rejected, sendFailure } from './envelope.ts';
import { parseUrl } from './request.ts';
import { handleBus } from './routes-bus.ts';
import { handleCards } from './routes-cards.ts';
import { handleTools } from './routes-tools.ts';
import { handleUi } from './routes-ui.ts';
import { handleWorkspace } from './routes-workspace.ts';

export { ROUTE_PREFIX };
export type { RouteContext, RouteDeps, RouteHandler };

/**
 * 分派表 —— **顺序即原 `http.ts` 里 if 链的顺序**（改动前请读上面的「尾串不相交」）。
 */
const HANDLERS: readonly RouteHandler[] = [
	handleTools,
	handleWorkspace,
	handleUi,
	handleCards,
	handleBus,
];

/**
 * 建一个**单一路由 handler**，由 `webServer.register({ kind: 'prefix' })` 挂上。
 *
 * 用一条 prefix 路由而不是每端点一条：路径前缀相同、鉴权逻辑一致，
 * 拆成多条只是把同一个 `rejected` 调用抄 N 遍。
 */
export function createHandler(deps: RouteDeps): (req: ReadableIncoming, res: OutgoingLike) => Promise<void> {
	return async (req, res) => {
		try {
			await route(req, res, deps);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (message === 'BODY_TOO_LARGE') {
				sendFailure(res, failure(ErrorCode.FIELD_REQUIRED, '请求体过大。'), 413);
				return;
			}
			if (message === 'BODY_INVALID_JSON') {
				sendFailure(res, failure(ErrorCode.FIELD_REQUIRED, '请求体不是合法 JSON。'), 400);
				return;
			}
			/* 路由内部异常绝不能退出进程（`host-webserver` 会把 handler 异常答成 400 并警告）。 */
			console.error('[taskboard3] 路由异常：', error);
			sendFailure(res, failure(ErrorCode.INTERNAL_ERROR, '内部错误。'), 500);
		}
	};
}

/** 真正的路由分派：鉴权 → 拆路径 → 交给各路由组。 */
async function route(req: ReadableIncoming, res: OutgoingLike, deps: RouteDeps): Promise<void> {
	const { connection } = deps;

	/* ① 鉴权先于一切 —— 未通过时连路径都不看。 */
	if (rejected(connection, req, res)) return;

	const method = (req.method ?? 'GET').toUpperCase();
	const { path, query } = parseUrl(req.url);
	const prefix = `${ROUTE_PREFIX}/api`;

	// TODO(审查): [⑤] 未知路径也用 `INTERNAL_ERROR` 报 404（此处与文件末尾的兜底两处）⇒ 与鉴权拒绝那处同一个问题：错误码在撒谎。
	if (path !== prefix && !path.startsWith(`${prefix}/`)) {
		sendFailure(res, failure(ErrorCode.INTERNAL_ERROR, `未知路径：${path}`), 404);
		return;
	}
	const tail = path.slice(prefix.length);

	const context: RouteContext = {
		deps,
		taskboard: deps.taskboard,
		req,
		res,
		method,
		query,
		tail,
		/*
		 * 解析「本次请求的空间」：显式给的优先，否则回落入口的默认空间策略。
		 *
		 * ⚠ 只统一「取不到时怎么回落」；**传输方式仍按端点分工**（既有契约，别顺手统一）：
		 *   读端点从 `?workspace=` 取，写端点从 body 的 `workspaceId` 取。
		 */
		resolveWorkspace: async (explicit) => explicit ?? (await deps.defaultWorkspaceId()),
	};

	for (const handler of HANDLERS) {
		if (await handler(context)) return;
	}

	/*
	 * ── 旧「权限编辑开关」端点已删除 ──
	 *
	 * 用户 `2026-11-14`：
	 *
	 * > 能不能只留三个权限。开发者权限由dsh自己的完全权限去操作？
	 * > 没有必要为此就让我们再开一个新的权限。
	 *
	 * ⇒ 没有一个「改权限」的内存开关。现在的形态是两条正交轴（`2026-11-19`）：
	 *   · **档位**读写 → `GET/POST /api/permission`（`routes-tools.ts`）；
	 *   · **四档策略** → `GET/PUT /api/tool-policy`（同上，UI 用）
	 *     与 AI 工具 `taskboard_tool_policy`（只由宿主轴 `manage-edit` 放行）——
	 *     两边**同一个 core 方法**（`setToolPolicyScope`），不是两套规则。
	 *   · **工具组图** → `GET/PUT /api/tool-graph`（同上）。
	 *
	 * 所以原来的 `GET /api/policy-edit` 与 `POST /api/policy-edit/toggle`
	 * 两个端点连同 core 的内存开关一起删掉了。不要往回加。
	 */
	sendFailure(res, failure(ErrorCode.INTERNAL_ERROR, `未知路径：${path}`), 404);
}

/** 把路由挂到宿主；返回 disposer。 */
export function mountRoutes(webServer: WebServerLike, deps: RouteDeps): () => void {
	return webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler: createHandler(deps) });
}
