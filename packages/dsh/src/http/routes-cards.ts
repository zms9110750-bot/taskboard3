/**
 * 卡的路由组：卡的 CRUD / 状态转移 / 已读 / 搜索 / 未读概览。
 *
 * | 方法 | 路径（`ROUTE_PREFIX` 之后） | 用途 |
 * |---|---|---|
 * | `GET` | `/api/search` | 条件搜索 |
 * | `GET` | `/api/updates` | 双向未读计数（`ai` / `user`） |
 * | `POST` | `/api/cards/:id/seen` | 标记已读（HTTP 通道固定 `user`） |
 * | `POST` | `/api/cards` | 建卡 |
 * | `GET/PATCH/DELETE` | `/api/cards/:id` | 读 / 改 / 删 |
 * | `POST` | `/api/cards/:id/action` | 状态转移 / 采纳 |
 *
 * ⚠ 行为**逐字**来自拆分前的 `src/http.ts` —— 路径、方法、状态码、字段、错误码都不许动。
 */

import type { SearchCondition } from '@taskboard/core';
import { isAdoptTransition } from '@taskboard/core';
import { ErrorCode, TaskState, failure, isTaskState, judgeTransition } from '@taskboard/protocol';

import type { RouteContext } from './context.ts';
import { sendFailure, sendMethodNotAllowed, sendOk } from './envelope.ts';
import { multi, rawField, readJson, str } from './request.ts';

/** 卡相关的六个端点。 */
export async function handleCards(context: RouteContext): Promise<boolean> {
	const { taskboard, req, res, method, query, tail, resolveWorkspace } = context;

	/* ── GET /api/search ── */
	if (tail === '/search') {
		if (method !== 'GET') {
			sendMethodNotAllowed(res, 'GET');
			return true;
		}
		const workspaceId = await resolveWorkspace(query.get('workspace'));
		const title = query.get('title');
		const status = multi(query, 'status');
		const kind = multi(query, 'kind');
		const domain = multi(query, 'domain');
		const templateRef = multi(query, 'templateRef');
		const condition: SearchCondition = {
			...(title === null ? {} : { title }),
			...(status === undefined ? {} : { status }),
			...(kind === undefined ? {} : { kind }),
			...(domain === undefined ? {} : { domain }),
			...(templateRef === undefined ? {} : { templateRef }),
		};
		/* `core.search` 走自己的搜索端口；这里不重复实现筛法。 */
		sendOk(res, { cards: taskboard.search(workspaceId, condition) });
		return true;
	}

	/* ── GET /api/updates ── */
	if (tail === '/updates') {
		if (method !== 'GET') {
			sendMethodNotAllowed(res, 'GET');
			return true;
		}
		const workspaceId = await resolveWorkspace(query.get('workspace'));
		const updates = await taskboard.updates(workspaceId);
		/*
		 * ⚠ 字段名按「**谁改的**」命名（core 的口径，别搞反）：
		 *   `ai`   —— AI 改过，**用户**还没看过
		 *   `user` —— 用户改过，**AI** 还没看过
		 */
		sendOk(res, { ai: updates.ai, user: updates.user });
		return true;
	}

	/* ── POST /api/cards/:id/seen ── */
	const seenMatch = /^\/cards\/([^/]+)\/seen$/.exec(tail);
	if (seenMatch !== null) {
		if (method !== 'POST') {
			sendMethodNotAllowed(res, 'POST');
			return true;
		}
		const cardId = decodeURIComponent(seenMatch[1] ?? '');
		const body = await readJson(req);
		// TODO(审查): [②] `workspaceId` 的传法前后不一：/cards 建卡、PATCH、action 从 body 取，
		//   而 GET /state、GET cards/:id、DELETE 从 query 取；同一个值两种传法，客户端只能靠背。
		//   （「取不到时回落默认空间」的重复已收敛到 `resolveWorkspace()`；两种传法本身未动 —— 统一属契约变化。）
		const workspaceId = await resolveWorkspace(str(body, 'workspaceId'));
		/*
		 * ⚠ **`reader` 固定 `'user'`，不从 body 取。**
		 *
		 * 浏览器里操作的人是用户 —— 这条通道不可信到能自称「我是 AI」。
		 * AI 的已读由 AI 工具 `taskboard_mark_seen` 自己做（那边有真实 agent 身份）。
		 *
		 * ⚠ 若前端传了 `reader: 'ai'`，忽略并继续 —— 不报错（避免前端猜错时整个打开卡流程坏掉），
		 *   但日志里留一条，便于发现「前端以为自己是 AI」这种误解。
		 */
		const claimed = str(body, 'reader');
		if (claimed !== undefined && claimed !== 'user') {
			console.warn(`[taskboard3] /seen 收到 reader=${claimed}，忽略（HTTP 通道固定 user）。`);
		}
		const result = await taskboard.markSeen(workspaceId, cardId, 'user');
		if (!result.ok) {
			sendFailure(res, result);
			return true;
		}
		/*
		 * 返回标记之后的**未读状态**（`{ ai, user }` 两个 bool）。
		 *
		 * ⚠ 曾经这里返回 `{ at }`（读游标时间）。那个机制已被用户裁定推翻 ——
		 *   未读现在是卡自己的字段（`Card.unread`），不是卡外的 kv 游标。
		 *   见 `core/src/card.ts` 的 `CardUnread` 注释。
		 */
		sendOk(res, { unread: result.unread });
		return true;
	}

	/* ── POST /api/cards ── */
	if (tail === '/cards') {
		if (method !== 'POST') {
			sendMethodNotAllowed(res, 'POST');
			return true;
		}
		const body = await readJson(req);
		const workspaceId = await resolveWorkspace(str(body, 'workspaceId'));
		const content = rawField(body, 'content');
		const relations = rawField(body, 'relations');
		const note = str(body, 'note');
		const kind = str(body, 'kind');
		const domain = str(body, 'domain');
		// TODO(审查): [①] 调用末尾 `} as Parameters<typeof taskboard.create>[0]` 是 AGENTS 3.1 要拆的断言：
		//   `relations` 来自 `rawField()`(unknown) 所以不 cast 编不过。可直接改：给取值器加泛型 `fieldOf<T>()`，断言即可删。
		const created = await taskboard.create({
			workspaceId,
			templateRef: str(body, 'templateRef') ?? '',
			title: str(body, 'title') ?? '',
			/*
			 * ⚠ **显式**标 `'user'`，不靠默认值。
			 *
			 * 默认值让「忘了传」和「故意传 user」变成同一件事 —— 两者都编译通过、
			 * 都不报错。显式传之后 `grep "actor"` 就能确认每个入口都表了态。
			 */
			actor: 'user',
			/* 面板建的卡 ⇒ origin 固定 `'panel'`（派生/导入是别的入口）。 */
			origin: 'panel',
			...(content === undefined ? {} : { content }),
			/*
			 * 关系和备注**必须透传**：不过去的话，用户在建卡页填的关系和备注
			 * 会被静默丢掉（界面上填了、卡上没有）。`taskboard.create()` 内部的
			 * `checkRelations` 会校验关系目标存在性。
			 */
			...(relations === undefined ? {} : { relations }),
			...(note === undefined ? {} : { note }),
			/*
			 * `kind` / `domain` 只对**空模板**有意义（模板没声明分类/领域时
			 * 必须由入参补，否则发号拿不到字母）。模板已声明时传了会被 core 拒绝
			 * （不一致 = 调用方选错模板），所以这里原样透传、由 core 裁决。
			 */
			...(kind === undefined ? {} : { kind }),
			...(domain === undefined ? {} : { domain }),
		} as Parameters<typeof taskboard.create>[0]);
		if (!created.ok) {
			sendFailure(res, created);
			return true;
		}
		sendOk(res, { card: created.card }, 201);
		return true;
	}

	/* ── GET / PATCH / DELETE /api/cards/:id ── */
	const cardMatch = /^\/cards\/([^/]+)$/.exec(tail);
	if (cardMatch !== null) {
		const cardId = decodeURIComponent(cardMatch[1] ?? '');
		if (method === 'GET') {
			const workspaceId = await resolveWorkspace(query.get('workspace'));
			const found = taskboard.get(workspaceId, cardId);
			if (!found.ok) {
				sendFailure(res, found, 404);
				return true;
			}
			sendOk(res, { card: found.card });
			return true;
		}
		if (method === 'PATCH') {
			const body = await readJson(req);
			const workspaceId = await resolveWorkspace(str(body, 'workspaceId'));
			const title = rawField(body, 'title');
			const note = rawField(body, 'note');
			const content = rawField(body, 'content');
			/* 显式 `'user'`：浏览器里操作的人是用户。 */
			const updated = await taskboard.update(
				workspaceId,
				cardId,
				{
					...(title === undefined ? {} : { title: str(body, 'title') ?? '' }),
					...(note === undefined ? {} : { note: str(body, 'note') ?? '' }),
					...(content === undefined ? {} : { content }),
				},
				'user',
			);
			if (!updated.ok) {
				sendFailure(res, updated);
				return true;
			}
			sendOk(res, { card: updated.card });
			return true;
		}
		if (method === 'DELETE') {
			const workspaceId = await resolveWorkspace(query.get('workspace'));
			/* 显式 `'user'`：同上。 */
			const removed = await taskboard.remove(workspaceId, cardId, 'user');
			if (!removed.ok) {
				sendFailure(res, removed);
				return true;
			}
			sendOk(res, { card: removed.card });
			return true;
		}
		sendMethodNotAllowed(res, 'GET, PATCH, DELETE');
		return true;
	}

	/* ── POST /api/cards/:id/action ── */
	const actionMatch = /^\/cards\/([^/]+)\/action$/.exec(tail);
	if (actionMatch !== null) {
		if (method !== 'POST') {
			sendMethodNotAllowed(res, 'POST');
			return true;
		}
		const cardId = decodeURIComponent(actionMatch[1] ?? '');
		const body = await readJson(req);
		const workspaceId = await resolveWorkspace(str(body, 'workspaceId'));
		const to = str(body, 'to') ?? '';

		if (!isTaskState(to)) {
			sendFailure(res, failure(ErrorCode.TRANSITION_REJECTED, `「${to}」不是已知状态。`), 400);
			return true;
		}

		const found = taskboard.get(workspaceId, cardId);
		if (!found.ok) {
			sendFailure(res, found, 404);
			return true;
		}
		const card = found.card;

		/*
		 * ── 领取 / 释放只能由 AI 工具发起 ──
		 *
		 * HTTP 请求**没有 `exec.agent`** —— 浏览器不知道「是哪个 agent 在领」。
		 * 而 claim 的语义是「指派某个 agent 去做」，持有者必须是**可信的** agent 身份。
		 *
		 * ⚠ 让前端传 `?holder=` 是不可行的：那是**自报**，任何页面脚本都能声称自己是
		 *   任意 agent，于是「一次一张」这条约束形同虚设。
		 *
		 * ⇒ 界面点「领取」时，正确做法是让 AI 调 `taskboard_claim` 工具 ——
		 *   工具那边从 `exec.agent` 取**真实**身份（见 `src/holder.ts`）。
		 *
		 * 释放同理：释放的对象是「自己这个持有者」，而 HTTP 说不清「自己」是谁。
		 */
		if (to === TaskState.WORKING) {
			sendFailure(
				res,
				failure(
					ErrorCode.CLAIM_REJECTED,
					'「领取」只能由 AI 工具发起（taskboard_claim），不能从界面直接领 —— 界面无法证明是哪个 agent 在领。',
					{ detail: { reason: 'CLAIM_REQUIRES_AGENT' } },
				),
				409,
			);
			return true;
		}
		if (card.status === TaskState.WORKING && to === TaskState.SUBMITTED) {
			sendFailure(
				res,
				failure(
					ErrorCode.CLAIM_REJECTED,
					'「释放」只能由 AI 工具发起（taskboard_release）—— 界面无法证明「自己」是哪个持有者。',
					{ detail: { reason: 'RELEASE_REQUIRES_AGENT' } },
				),
				409,
			);
			return true;
		}

		/* 判定：人点按钮 ⇒ `trigger: 'button'`。规则全在 protocol 的判定表里。 */
		const verdict = judgeTransition({
			kind: card.template.kind,
			from: card.status,
			to,
			trigger: 'button',
		});
		if (!verdict.ok) {
			sendFailure(
				res,
				failure(ErrorCode.TRANSITION_REJECTED, `不能从「${card.status}」转到「${to}」：${verdict.reason}`, {
					detail: { reason: verdict.reason },
				}),
				409,
			);
			return true;
		}

		/*
		 * ── 采纳走 `adopt()`，不走 `transition()` ──
		 *
		 * 用户点的「采纳」按钮在表里的 `method` 是 `'adopt'`。它和普通转移的
		 * 区别是**要同时写 `adoptedAt`**（`core/src/transition.ts:138`：
		 * 时间必须与 history 里那条 `action:'adopt'` 用同一个 `at`）。
		 *
		 * ⚠ 如果这里走 `transition()`，状态会变但 `adoptedAt` 仍是 `null` ——
		 *   而 `search` 的排序键是 `adoptedAt ?? createdAt` ⇒ **排序错乱**，
		 *   且不报错。这是静默错误，所以必须分开走。
		 *
		 * ⚠ 人点按钮 ⇒ `actor: 'user'`，**不传 `allowAiAdopt`**：
		 *   那个开关只对 AI 有意义（用户本来就有这个按钮）。
		 */
		const adopt = isAdoptTransition(card.template.kind, card.status, to);
		if (adopt) {
			const adopted = await taskboard.adopt(workspaceId, cardId, 'user');
			if (!adopted.ok) {
				sendFailure(res, adopted);
				return true;
			}
			sendOk(res, { card: adopted.card });
			return true;
		}

		/*
		 * 状态转移。
		 *
		 * ⚠ **直接调 `taskboard.transition`，不做可用性探查。**
		 *   core 是我们自己的包，方法必须在编译期确定 ——
		 *   方法名写错应该是**编译错误**，不是运行时静默答 501。
		 *
		 * ⚠ `trigger` 写死 `'button'`（人点界面）。前端不能传这个参数，
		 *   否则能自称是 `ai` 绕过「AI 不能进终结态」的规则。
		 */
		const applied = await taskboard.transition(workspaceId, cardId, to, 'button');
		if (!applied.ok) {
			sendFailure(res, applied);
			return true;
		}
		sendOk(res, { card: applied.card });
		return true;
	}

	return false;
}
