/**
 * UI 专用路由组：界面态（组 / 折叠 / 展开）与渲染器自检。
 *
 * | 方法 | 路径（`ROUTE_PREFIX` 之后） | 用途 |
 * |---|---|---|
 * | `GET/PUT` | `/api/ui-state` | 科技树的「组」与「折叠态」 |
 * | `POST` | `/api/render-check` | UI 报告它能渲染什么，Host 比对模板需求 |
 *
 * ## 为什么这两条在这里
 *
 * 它们的消费者**只有界面**：不进 `/api/state`（那个通道模型也会看），
 * 也没有任何 AI 工具暴露它们 ⇒ MCP 和别的 agent 读不到。
 *
 * ⚠ 行为**逐字**来自拆分前的 `src/http.ts` —— 路径、方法、状态码、字段、错误码都不许动。
 */

import { missingRenderers } from '@taskboard/core';
import { ErrorCode, failure } from '@taskboard/protocol';

import {
	parseExpanded,
	parseFolded,
	parseUiGroups,
	serializeExpanded,
	serializeFolded,
	serializeUiGroups,
	uiExpandedKeyOf,
	uiFoldedKeyOf,
	uiGroupsKeyOf,
	validateUiStateBody,
} from '../ui-state.ts';
import type { RouteContext } from './context.ts';
import { sendFailure, sendMethodNotAllowed, sendOk } from './envelope.ts';
import { rawField, readJson } from './request.ts';

/** 界面态与渲染器自检这两个端点。 */
export async function handleUi(context: RouteContext): Promise<boolean> {
	const { deps, taskboard, req, res, method, query, tail, resolveWorkspace } = context;

	/*
	 * ── GET / PUT /api/ui-state?workspace=<id> ──
	 *
	 * 科技树的「组」与「折叠态」。**UI 专用**：不进 `/api/state`（那个通道模型也会看），
	 * 也没有任何 AI 工具暴露它 ⇒ MCP 和别的 agent 读不到。
	 *
	 * 用户 `2026-11-24`：「组的数据在 dsh 里面共享。但是不共享别的 agent 和 mcp。」
	 *
	 * ⚠ 存的是 `taskboard3Store` 的 kv（SQLite，可改、可删单键）——
	 *   不用 DSH 自己的 jsonl 存储（用户明确否掉：「他用的是 jsonl。不能用这个」）。
	 */
	if (tail === '/ui-state') {
		if (method === 'GET') {
			const workspaceId = await resolveWorkspace(query.get('workspace'));
			sendOk(res, {
				groups: parseUiGroups(deps.kv.kvGet(uiGroupsKeyOf(workspaceId))),
				folded: parseFolded(deps.kv.kvGet(uiFoldedKeyOf(workspaceId))),
				expanded: parseExpanded(deps.kv.kvGet(uiExpandedKeyOf(workspaceId))),
			});
			return true;
		}
		if (method === 'PUT') {
			const body = await readJson(req);
			const checked = validateUiStateBody(body);
			if (!checked.ok) {
				sendFailure(
					res,
					failure(ErrorCode.FIELD_REQUIRED, checked.message, {
						issues: [{ path: checked.path, message: checked.message }],
					}),
					400,
				);
				return true;
			}
			// TODO(审查): [②] groups / folded / expanded 写三个 kv 键（紧接着的三行），**非原子**：第三个失败时前两个已落库，GET 会读到半套状态。
			//   要原子就得合成单键存一份 JSON（数据迁移，需用户点头）；否则请在文档里写明「允许半写」。
			await deps.kv.kvSet(uiGroupsKeyOf(checked.value.workspace), serializeUiGroups(checked.value.groups));
			await deps.kv.kvSet(uiFoldedKeyOf(checked.value.workspace), serializeFolded(checked.value.folded));
			await deps.kv.kvSet(uiExpandedKeyOf(checked.value.workspace), serializeExpanded(checked.value.expanded));
			sendOk(res, { saved: true });
			return true;
		}
		sendMethodNotAllowed(res, 'GET, PUT');
		return true;
	}

	/* ── POST /api/render-check —— UI 报告它能渲染什么，Host 比对模板需求 ── */
	if (tail === '/render-check') {
		if (method !== 'POST') {
			sendMethodNotAllowed(res, 'POST');
			return true;
		}

		const body = await readJson(req);
		/*
		 * 请求体 `{ registered: string[] }`。
		 *
		 * ⚠ 不信 UI 传的任何东西的语义 —— 它只提供「我能画哪些 type」这一个事实，
		 *   判定（缺了什么）在 Host 侧算。反过来让 UI 自己算就等于让它自证清白。
		 *
		 * ⚠ 非字符串项**静默滤掉**而不是报错：UI 版本不一致时多传一个怪值，
		 *   不该让整个检查失败（那会让 ① 完全失效）。
		 */
		const raw = rawField(body, 'registered');
		const registered = Array.isArray(raw)
			? raw.filter((one): one is string => typeof one === 'string')
			: [];

		const required = taskboard.requiredActions();
		const missing = missingRenderers(required, registered);

		/*
		 * ① 的警告 —— **Host 侧一份**。
		 *
		 * 为什么不在这里抛：这是**预防性检查**，不阻塞任何东西。
		 * 面板照常能用，只是那几个 action 的章节会走 ③（红块 + JSON 兜底）。
		 */
		if (missing.length > 0) {
			console.warn(
				`[taskboard3] 有 ${String(missing.length)} 个 action 没有注册渲染器，` +
					`相关章节会降级成 JSON：${missing.join('、')}`,
			);
		}

		sendOk(res, { required, missing });
		return true;
	}

	return false;
}
