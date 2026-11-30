/**
 * 工作空间的路由组：空间 CRUD / 归档 / 全量状态 / 模板清单。
 *
 * | 方法 | 路径（`ROUTE_PREFIX` 之后） | 用途 |
 * |---|---|---|
 * | `GET` | `/api/workspace-info` | 只读的「数据在哪」（issue #87） |
 * | `GET` | `/api/state` | 一次拿全量（卡 + 空间 + 模板 + 类别） |
 * | `GET/POST` | `/api/workspaces` | 列表 / 新建 |
 * | `POST` | `/api/workspaces/:id/archive|unarchive` | 归档 / 取消归档（幂等） |
 * | `GET` | `/api/templates[?ref=]` | 模板清单 / 单个模板元信息 |
 *
 * ⚠ 行为**逐字**来自拆分前的 `src/http.ts` —— 路径、方法、状态码、字段、错误码都不许动。
 */

import type { WorkspaceInfo } from '@taskboard/contracts';
import { ErrorCode, failure } from '@taskboard/protocol';

import type { RouteContext } from './context.ts';
import { sendFailure, sendMethodNotAllowed, sendOk } from './envelope.ts';
import { readJson, str } from './request.ts';

/** 工作空间 / 全量状态 / 模板这几个端点。 */
export async function handleWorkspace(context: RouteContext): Promise<boolean> {
	const { deps, taskboard, req, res, method, query, tail, resolveWorkspace } = context;

	/* ── GET /api/workspace-info?workspace=<id> —— 只读的「数据在哪」 ──
	 *
	 * 来源：讨论 #83 第 7 条 / issue #87。用户要界面上**展示**数据文件与清理线索，
	 * 截图给 AI 看；AI 据此自己去找、自己去执行。
	 *
	 * ## 为什么单独一个端点，不塞进 `/api/state`
	 *
	 * `path` 是**环境事实**（换实现 / 换机器就变），`cardCount` 随每次写入变；
	 * 而 `/api/state` 是「一次拿全量」的数据通道（MCP / 别的 agent 也会读）。
	 * 把这两个塞进去 = 让所有消费者都收一份它们不关心的东西，而且每写一次卡
	 * 都变一次响应形状。**只读、独立、只有 UI 会请求** —— 这是它的边界。
	 *
	 * ## 为什么没有写能力
	 *
	 * 用户裁定「tool 里不存在」：本端点**只有 GET**，没有任何删除/清理入口。
	 * UI 那块只有文字，没有按钮（见 `dsh-client` 的 `WorkspaceMaintenance`）。
	 *
	 * ## 不存在的空间
	 *
	 * 走既有错误信封（`WORKSPACE_NOT_FOUND` ⇒ 404，`statusOf` 统一映射），
	 * 不另造一套。
	 */
	if (tail === '/workspace-info') {
		if (method !== 'GET') {
			sendMethodNotAllowed(res, 'GET');
			return true;
		}
		const workspaceId = await resolveWorkspace(query.get('workspace'));
		if (taskboard.getWorkspace(workspaceId) === undefined) {
			sendFailure(res, failure(ErrorCode.WORKSPACE_NOT_FOUND, `工作空间「${workspaceId}」不存在。`));
			return true;
		}
		/*
		 * 计数**在服务端算**：`countCards` 是存储实现的可选只读探测（SQLite 用
		 * `SELECT COUNT(*)`，不把整库读进内存）；没有它的实现回落到 core 的
		 * `list().length` —— 仍然在服务端，UI 只收一个数字。
		 */
		const cardCount = deps.kv.countCards?.(workspaceId) ?? taskboard.list(workspaceId).length;
		const info: WorkspaceInfo = {
			/* 空串 = 当前实现没有文件路径 ⇒ 客户端显示「没有文件路径」，不猜。 */
			path: deps.kv.dbPath ?? '',
			workspaceId,
			cardCount,
		};
		sendOk(res, info);
		return true;
	}

	/* ── GET /api/state?workspace=<id> ── */
	if (tail === '/state') {
		if (method !== 'GET') {
			sendMethodNotAllowed(res, 'GET');
			return true;
		}
		const workspaceId = await resolveWorkspace(query.get('workspace'));
		sendOk(res, {
			workspaceId,
			workspaces: taskboard.listWorkspaces(true),
			cards: taskboard.list(workspaceId),
			templates: taskboard.listTemplates(),
			templateErrors: taskboard.templateErrors(),
			/*
			 * 类别注册表 —— 客户端显示类别要用中文名 + 编号字母，而那些**只有 core 知道**
			 * （`KindRegistry`，第三方还能注册更多）。
			 *
			 * ⚠ 不许在前端写一份中文表、也不许只发内置四个：那会成为第二份真值。
			 *   这里发的是**注册表本身**（`KindDef` 的公开投影：id/displayName/letter/
			 *   description/reopenable/needsClaim，没有内部字段）。
			 *
			 * 用户 2026-11-24：「模板分类那里要用中文的。并且中文前面要有一个大写的G。」
			 */
			kinds: taskboard.kinds().list(),
		});
		return true;
	}

	/* ── GET / POST / api/workspaces ── */
	if (tail === '/workspaces') {
		if (method === 'GET') {
			sendOk(res, { workspaces: taskboard.listWorkspaces(true) });
			return true;
		}
		if (method === 'POST') {
			const body = await readJson(req);
			const created = await taskboard.createWorkspace(str(body, 'name') ?? '');
			if (!created.ok) {
				sendFailure(res, created);
				return true;
			}
			sendOk(res, { workspace: created.workspace }, 201);
			return true;
		}
		sendMethodNotAllowed(res, 'GET, POST');
		return true;
	}

	/* ── POST /api/workspaces/:id/archive | /unarchive ──
	 *
	 * ## 为什么用路径参数，不用 body 传 id
	 *
	 * 本包对「某个资源的子动作」已经有一个**既定形态**：
	 *
	 * ```
	 * POST /cards/:id/action      → /^\/cards\/([^/]+)\/action$/
	 * ```
	 *
	 * 归档是同一类东西（对已有资源的动作），照抄这个形态比另发明一套
	 * 「body 里放 id」更好 —— 后者会让人看到两种 id 传法，
	 * 读的人得先判断「这次是哪种」。
	 *
	 * ⚠ 归档是**幂等**的：对一个已经归档的空间再归档，
	 *   `core.archiveWorkspace()` 返回 `{ ok: true, changed: false }`，
	 *   **不是错误**。HTTP 也回 200，把 `changed` 透给客户端 ——
	 *   客户端据此决定要不要重拉列表（没变就不用拉）。
	 */
	const archiveMatch = /^\/workspaces\/([^/]+)\/(archive|unarchive)$/.exec(tail);
	if (archiveMatch !== null) {
		if (method !== 'POST') {
			sendMethodNotAllowed(res, 'POST');
			return true;
		}
		const workspaceId = decodeURIComponent(archiveMatch[1] ?? '');
		const action = archiveMatch[2];

		const result =
			action === 'archive'
				? await taskboard.archiveWorkspace(workspaceId)
				: await taskboard.unarchiveWorkspace(workspaceId);
		if (!result.ok) {
			sendFailure(res, result);
			return true;
		}

		/*
		 * 回整张空间（不是只回 changed）——
		 * 客户端归档后常常要立刻用新的 `archived` 标记重画 chip，
		 * 只给 `changed: true` 它还得再拉一次才算得出新状态。
		 */
		const workspace = taskboard.getWorkspace(workspaceId);
		sendOk(res, { changed: result.changed, workspace });
		return true;
	}

	/* ── GET /api/templates[?ref=<ref>] ── */
	if (tail === '/templates') {
		if (method !== 'GET') {
			sendMethodNotAllowed(res, 'GET');
			return true;
		}
		const ref = query.get('ref');
		if (ref === null) {
			sendOk(res, { templates: taskboard.listTemplates(), errors: taskboard.templateErrors() });
			return true;
		}
		const meta = taskboard.templateMeta(ref);
		if (meta === undefined) {
			sendFailure(res, failure(ErrorCode.TEMPLATE_NOT_FOUND, `模板「${ref}」不存在。`), 404);
			return true;
		}
		sendOk(res, { template: meta });
		return true;
	}

	return false;
}
