/**
 * 工具与档位的路由组：工具清单（转给 agent-guard）/ 模板授权 / 工具组图 / 两条轴的档位。
 *
 * | 方法 | 路径（`ROUTE_PREFIX` 之后） | 用途 |
 * |---|---|---|
 * | `GET` | `/api/tools` | 工具清单 —— **由 `@taskboard/dsh-agent-guard` 的处理器实现** |
 * | `GET/PUT` | `/api/tool-policy` | 「模板授权」页（`issue #66`） |
 * | `GET/PUT` | `/api/tool-graph` | 工具组图（`issue #66`） |
 * | `GET/POST` | `/api/permission` | 两条正交轴的档位 + 总闸 |
 *
 * ## 为什么选项表都从别处来
 *
 * ⚠ **选项表来自 core**（`CARD_ACTION_OPTIONS`）与 agent-guard（`TOOL_GUARD_OPTIONS`），
 * 本文件不硬编码第二份 —— 第二份清单一旦漂移就是「UI 显示一个存不进去的档」，
 * 而且不报错。core 的选项表本身有 `satisfies` + 「每档恰好出现一次」的
 * 编译期断言（AGENTS 3.7）。
 *
 * ⚠ `@taskboard/dsh-agent-guard` 是**包级硬依赖**：本文件顶部静态 import 了它的
 *   公开导出（档位选项表 / 解析与读写函数）。「关掉插件行不会崩」靠的是服务用
 *   `ctx.get()` 运行时探测（见 `src/index.ts` 的 `guardService`），不是靠不 import。
 *
 * ⚠ 行为**逐字**来自拆分前的 `src/http.ts` —— 路径、方法、状态码、字段、错误码都不许动。
 */

import type { PermissionView, ToolPolicyView } from '@taskboard/contracts';
import type { CardActionLevel, Taskboard, ToolPolicyScopeInput } from '@taskboard/core';
import { BASE_TOOLS, CARD_ACTION_OPTIONS } from '@taskboard/core';
import type { ToolGuardKv, ToolGuardLevel } from '@taskboard/dsh-agent-guard';
import {
	TOOL_GUARD_OPTIONS,
	parseToolGuardLevel,
	readToolGuardLevelOf,
	writeToolGuardLevel,
} from '@taskboard/dsh-agent-guard';
import { ErrorCode, failure } from '@taskboard/protocol';

import type { RouteContext } from './context.ts';
import { sendFailure, sendMethodNotAllowed, sendOk } from './envelope.ts';
import { optionalStringList, rawField, readJson, str } from './request.ts';

/**
 * 只读集合 → JSON 数组。
 *
 * 纯复制：**不改内容、不排序、不去重** —— 只把 core 的 `readonly` 集合摊成能
 * `JSON.stringify` 的数组。`GET /api/tool-policy` 有 8 处同形摊平，收敛到这里。
 */
function toArrays<T>(items: readonly T[]): T[] {
	return [...items];
}

/*
 * 「模板授权」页的数据形状来自 `@taskboard/contracts` 的 `ToolPolicyView` ——
 * **GET 与 PUT 成功后的回声共用一份**，本文件不再声明第二份。
 */

/**
 * 组装「模板授权」页的视图：**所有真值都从 core 来**。
 *
 * - `effective` 由 `taskboard.effectiveToolsOf()` 算（BASE ∪ 未领取 ∪ common ∪
 *   命中的组 ∪ 独立档；有组图时组的工具集是**包含闭包**）
 * - 各档增量原样摊平（客户端要按来源分组展示，光有生效集拆不出来）
 */
function toolPolicyViewOf(taskboard: Taskboard): ToolPolicyView {
	const store = taskboard.getToolPolicies();
	const templates = taskboard.listTemplates();
	return {
		baseTools: toArrays(BASE_TOOLS),
		unclaimed: toArrays(store.unclaimed),
		common: toArrays(store.common),
		groups: Object.entries(store.groups).map(([name, tools]) => ({ name, tools: toArrays(tools) })),
		groupMembers: Object.entries(store.groupMembers).map(([group, refs]) => ({
			group,
			templates: toArrays(refs),
		})),
		templates: Object.entries(store.templates).map(([templateRef, tools]) => ({
			templateRef,
			tools: toArrays(tools),
		})),
		effective: templates.map((one) => ({
			templateRef: one.ref,
			tools: toArrays(taskboard.effectiveToolsOf(one.ref)),
		})),
	};
}

/* ────────────────────────── 两条正交轴的档位 ────────────────────────── */

/*
 * `GET /api/permission` 的 `data` 形状来自 `@taskboard/contracts` 的
 * `PermissionView`（快照 + 总闸），本文件不再声明第二份。
 */

/** 读两条轴的当前档位 + 总闸 + 选项表。 */
function permissionStateOf(taskboard: Taskboard, kv: ToolGuardKv): PermissionView {
	return {
		cardActionLevel: taskboard.getCardActionLevel(),
		/*
		 * ⚠ agent 侧档位**不归 core**（用户 `2026-11-23`）：它由
		 *   `@taskboard/dsh-agent-guard` 的 `tool-guard.ts` 拥有，这里只借 store 的 kv
		 *   读出来给 UI 渲染。
		 */
		toolGuardLevel: readToolGuardLevelOf(kv),
		cardActionOptions: CARD_ACTION_OPTIONS,
		toolGuardOptions: TOOL_GUARD_OPTIONS,
		aiStateChangeAllowed: taskboard.getAiStateChangeAllowed(),
	};
}

/**
 * 把 body 里的原始值解析成 UI 轴档位。
 *
 * @returns `undefined` = 不是合法档位（判据是 core 的选项表本身）
 */
function asCardActionLevel(value: unknown): CardActionLevel | undefined {
	return CARD_ACTION_OPTIONS.find((one) => one.value === value)?.value;
}

/**
 * 把 body 里的原始值解析成宿主轴档位。
 *
 * @returns `undefined` = 不是合法档位（判据是 agent-guard 的选项表本身）
 */
function asToolGuardLevel(value: unknown): ToolGuardLevel | undefined {
	return parseToolGuardLevel(value);
}

/**
 * 把 body 里的原始值解析成布尔。
 *
 * 只认**真布尔**，不认 `'true'` / `1` —— 这个开关是安全边界，
 * 宽松解析会让「前端传错类型」变成「静默关掉/打开」。
 */
function asBoolean(value: unknown): boolean | undefined {
	return typeof value === 'boolean' ? value : undefined;
}

/** 工具清单 / 模板授权 / 工具组图 / 档位这四个端点。 */
export async function handleTools(context: RouteContext): Promise<boolean> {
	const { deps, taskboard, req, res, method, tail } = context;

	/* ── GET /api/tools —— 交给 `@taskboard/dsh-agent-guard` 那一行 ── */
	if (tail === '/tools' && deps.agentGuardTools !== undefined) {
		/*
		 * ⚠ 这是本包与 `@taskboard/dsh-agent-guard` 之间**唯一的运行时边界**，
		 *   ⇒ 返回值与异常都必须留痕，不许静默当作「已处理」：
		 *
		 *   · 抛错 ⇒ 500 + `console.error`（别让异常冒到 `createHandler` 被笼统答成 400）；
		 *   · 返回 `false`（按契约 = 没接这条请求）⇒ `console.warn` 后落 404 ——
		 *     与「没装那一行」同一形状，客户端拿到「没有这个资源」而不是空响应。
		 *
		 * `await` 是为将来那边把契约改成异步留的余地：现在签名是同步 `=> boolean`。
		 */
		let handled = false;
		try {
			handled = await deps.agentGuardTools(deps.connection, req, res);
		} catch (error) {
			console.error('[taskboard3] agent-guard 的 /api/tools 处理器抛错：', error);
			sendFailure(res, failure(ErrorCode.INTERNAL_ERROR, '工具清单端点异常。'), 500);
			return true;
		}
		if (!handled) {
			console.warn('[taskboard3] agent-guard 的 /api/tools 处理器未处理该请求，按 404 兜底。');
			sendFailure(res, failure(ErrorCode.INTERNAL_ERROR, '工具清单端点未处理该请求。'), 404);
		}
		return true;
	}

	/* ── GET / PUT /api/tool-policy —— 工具权限策略（「模板授权」页） ──
	 *
	 * 用户 `2026-11-24`：「什么模板对应什么工具可用还没有界面。」
	 * 用户 `2026-11-28`（issue #66）：读**和写**都要有 —— 页面要能选中 / 编辑。
	 *
	 * ## 为什么 `effective` 由服务端算
	 *
	 * 并集规则是 core 的**唯一一份真值**（`effectiveToolsOf`：BASE ∪ 未领取 ∪ common ∪
	 * 命中的组 ∪ 独立档）。让客户端再算一遍就是第二份真值 —— 将来 core 改了并集语义，
	 * 前端会静静地对不上（AGENTS 3.6 明令禁止的形态）。
	 * ⇒ 这里直接调 core 的方法，客户端只负责**按来源分组展示**。
	 *
	 * ## 为什么把各档的增量也一起返回
	 *
	 * 「这个模板的工具里，哪些来自 BASE、哪些来自通用档 / 组档 / 独立档」——
	 * 这需要每个档的原始增量，光有 `effective` 拆不出来。
	 *
	 * ## 写入（PUT，issue #66）
	 *
	 * body = `{ tier? | templateRef?, allow?, remove? }`，与 AI 工具
	 * `taskboard_tool_policy` **同语义、同一条 core 路径**
	 * （`taskboard.setToolPolicyScope`）：
	 *
	 * - 二选一（`tier` / `templateRef`）由 core 判；
	 * - BASE 硬底线、并集 / 交集语义也在 core；
	 * - 这里只做 JSON → 入参的搬运 + 形状校验（`allow` / `remove` 必须是字符串数组）。
	 *
	 * ⇒ 成功回**更新后的视图**（与 GET 同形），客户端不用再拉一次。
	 *
	 * ⚠ 不进 `/api/state`：那是 AI / MCP 也会看的通道；这是 UI 专用视图。
	 */
	if (tail === '/tool-policy') {
		if (method === 'GET') {
			/* 鉴权已经在 `index.ts` 的 `route()` 开头统一做过（`rejected()` 先于任何路径判断）。 */
			sendOk(res, toolPolicyViewOf(taskboard));
			return true;
		}
		if (method === 'PUT') {
			const body = await readJson(req);

			const allow = optionalStringList(rawField(body, 'allow'));
			const remove = optionalStringList(rawField(body, 'remove'));
			for (const [key, parsed] of [
				['allow', allow],
				['remove', remove],
			] as const) {
				if (parsed.ok) continue;
				sendFailure(
					res,
					failure(ErrorCode.FIELD_REQUIRED, `${key} 必须是字符串数组。`, {
						issues: [{ path: `/${key}`, message: '必须是字符串数组' }],
					}),
					400,
				);
				return true;
			}

			const tierRaw = rawField(body, 'tier');
			const templateRef = str(body, 'templateRef');
			/*
			 * `tier` 的**取值范围不在这里校验** —— core 的 `setToolPolicyScope`
			 * 是唯一一处（连「只能是 unclaimed / claimed」的文案都在那边）。
			 * 这里只做 JSON → 类型的搬运，所以这个断言不会掩盖「值非法」：
			 * 非法值 core 会拒绝。
			 */
			const input: ToolPolicyScopeInput = {
				...(tierRaw === undefined ? {} : { tier: tierRaw as 'unclaimed' | 'claimed' }),
				...(templateRef === undefined ? {} : { templateRef }),
				...(allow.ok && allow.value !== undefined ? { allow: allow.value } : {}),
				...(remove.ok && remove.value !== undefined ? { remove: remove.value } : {}),
			};

			const changed = await taskboard.setToolPolicyScope(input);
			if (!changed.ok) {
				sendFailure(res, changed);
				return true;
			}

			sendOk(res, toolPolicyViewOf(taskboard));
			return true;
		}
		sendMethodNotAllowed(res, 'GET, PUT');
		return true;
	}

	/* ── GET / PUT /api/tool-graph —— 工具组图（组 / 组包含组） ──
	 *
	 * 用户 `2026-11-28`（issue #66）：组图从「UI 的内存状态」升级成
	 * **后端真值**（落 kv `toolGraph:v1`），刷新 / 重开页面改动还在。
	 *
	 * ## 校验在 core，不在本文件
	 *
	 * 路由只把 JSON body 原样交给 `taskboard.setToolGraph()`：形状 / 组名重复 /
	 * 非组出边 / 自环 / 重复边 / **成环（带环路径）** / 悬空组引用全部由 core 判
	 * —— 复用 `tool-graph.ts` 那一份环检测。将来 AI 工具写图走同一个方法，
	 * 不会出现「路由拒了、工具放行」。
	 *
	 * ## 400 的形状
	 *
	 * 信封仍是统一的 `Failure`（`{ ok:false, code, message, issues?, detail? }`），
	 * **图的判定码落在 `detail.code`**（`CYCLE` / `SELF_LOOP` / `DUPLICATE` /
	 * `NOT_GROUP` / `MISSING_NODE` / `BAD_SHAPE` / `DUPLICATE_GROUP`）；
	 * 成环时 `detail.cycle` 是首尾闭合的环路径。
	 *
	 * ⚠ 为什么不写 `{ error: { code } }`：`@taskboard/protocol` 的 `Failure`
	 *   明确禁止那个形状（见 `error.ts` 文件头），且 `code` 是**闭集合**、
	 *   没有 `CYCLE` 这类图错误码 —— 所以判定码进 `detail`，不另造一套信封。
	 */
	if (tail === '/tool-graph') {
		if (method === 'GET') {
			sendOk(res, taskboard.getToolGraph());
			return true;
		}
		if (method === 'PUT') {
			const body = await readJson(req);
			const saved = await taskboard.setToolGraph(body);
			if (!saved.ok) {
				sendFailure(
					res,
					failure(ErrorCode.FIELD_REQUIRED, saved.message, {
						issues: [{ path: saved.path, message: saved.message }],
						detail: {
							code: saved.code,
							...(saved.cycle === undefined ? {} : { cycle: saved.cycle }),
						},
					}),
					400,
				);
				return true;
			}
			/* 回**落库后的图**（规范化过：组名 trim、column 缺省补 0）。 */
			sendOk(res, saved.doc);
			return true;
		}
		sendMethodNotAllowed(res, 'GET, PUT');
		return true;
	}

	/* ── GET / POST /api/permission —— 读写两条正交轴的档位 ──
	 *
	 * | 轴 | 取值 | 谁定 |
	 * |---|---|---|
	 * | `cardActionLevel` | no-claim / claim / adopt | 用户（任务板 UI） |
	 * | `toolGuardLevel` | off / manage / manage-edit | 宿主（DSH） |
	 *
	 * ⚠ 与旧的 `GET /api/policy-edit` **不是一件事**：那是「能不能改四档策略」的
	 *   内存开关，已被用户否掉。这里读写的只是**两个档位**，策略本身仍走
	 *   `/api/tool-policy` 与 AI 工具（`taskboard_tool_policy_*`）。
	 *
	 * ⚠ 选项表从 core / agent-guard 来（见 `permissionStateOf`），不在本文件硬编码。
	 */
	if (tail === '/permission') {
		if (method === 'GET') {
			sendOk(res, permissionStateOf(taskboard, deps.kv));
			return true;
		}
		if (method === 'POST') {
			const body = await readJson(req);
			const cardRaw = rawField(body, 'cardActionLevel');
			const guardRaw = rawField(body, 'toolGuardLevel');
			const switchRaw = rawField(body, 'aiStateChangeAllowed');
			/*
			 * 先解析成类型化变量，**只判一次** —— 后面的写直接用解析结果。
			 *
			 * ⚠ 不要写成「校验时判一次、写之前再判一次」：第二次判定是兜底，
			 *   第一次校验哪天被改掉，第二次会静默跳过 —— 返回 200 但什么都没写。
			 */
			const cardLevel = cardRaw === undefined ? undefined : asCardActionLevel(cardRaw);
			const guardLevel = guardRaw === undefined ? undefined : asToolGuardLevel(guardRaw);
			const switchValue = switchRaw === undefined ? undefined : asBoolean(switchRaw);

			if (cardRaw === undefined && guardRaw === undefined && switchRaw === undefined) {
				sendFailure(
					res,
					failure(
						ErrorCode.FIELD_REQUIRED,
						'至少要给 cardActionLevel / toolGuardLevel / aiStateChangeAllowed 之一。',
						{ issues: [{ path: '', message: 'body 里没有任何档位或开关字段' }] },
					),
					400,
				);
				return true;
			}

			/*
			 * 三条字段校验**殊途同归**（都返回 FIELD_REQUIRED + 400 + 同形 issues）
			 * ⇒ 查表 + 一循环。表序 = 原有校验顺序（card → guard → switch），
			 * `for...of` + `return` 保持逐字段短路；文案与 path 逐字搬进表项。
			 */
			const levelChecks: readonly {
				readonly name: string;
				readonly raw: unknown;
				readonly parsed: string | boolean | undefined;
				readonly path: string;
				readonly issue: string;
				readonly detail: string;
			}[] = [
				{
					name: 'cardActionLevel',
					raw: cardRaw,
					parsed: cardLevel,
					path: '/cardActionLevel',
					issue: '不是合法档位',
					detail: `可用：${CARD_ACTION_OPTIONS.map((one) => one.value).join(' / ')}。`,
				},
				{
					name: 'toolGuardLevel',
					raw: guardRaw,
					parsed: guardLevel,
					path: '/toolGuardLevel',
					issue: '不是合法档位',
					detail: `可用：${TOOL_GUARD_OPTIONS.map((one) => one.value).join(' / ')}。`,
				},
				{
					name: 'aiStateChangeAllowed',
					raw: switchRaw,
					parsed: switchValue,
					path: '/aiStateChangeAllowed',
					issue: '不是布尔',
					detail: '必须是布尔 true / false。',
				},
			];
			for (const check of levelChecks) {
				if (check.raw === undefined || check.parsed !== undefined) continue;
				sendFailure(
					res,
					failure(
						ErrorCode.FIELD_REQUIRED,
						`${check.name} 非法：${String(check.raw)}。${check.detail}`,
						{ issues: [{ path: check.path, message: check.issue }] },
					),
					400,
				);
				return true;
			}

			/*
			 * 两个写各自落 kv（core 负责持久化 + 更新缓存）。
			 * 只改传了的那个；没传的保持原值 —— 这是 PATCH 语义，
			 * 但 HTTP 方法用 POST（与其它写端点一致，且 body 是完整声明）。
			 */
			if (cardLevel !== undefined) await taskboard.setCardActionLevel(cardLevel);
			if (guardLevel !== undefined) await writeToolGuardLevel(deps.kv, guardLevel);
			if (switchValue !== undefined) await taskboard.setAiStateChangeAllowed(switchValue);

			sendOk(res, permissionStateOf(taskboard, deps.kv));
			return true;
		}
		sendMethodNotAllowed(res, 'GET, POST');
		return true;
	}

	return false;
}
