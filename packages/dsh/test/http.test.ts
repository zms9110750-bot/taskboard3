/**
 * HTTP 路由测试。
 *
 * ## 为什么不用真 http server
 *
 * `createHandler` 的入参是**窄接口**（`ReadableIncoming` / `OutgoingLike`），
 * 不是 Cordis 的 `Context`。⇒ 造两个假对象即可，无需起 socket、无需真 Cordis。
 *
 * 这测试的是**路由逻辑**：路径分派、方法判断、鉴权、信封形状、错误码。
 * 真实 HTTP 行为（header、body 流、socket）由 DSH 的 webserver 保证，不在本测试范围。
 */

import assert from 'node:assert/strict';
import { createSqliteStore } from '@taskboard/store';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';

import { createTaskboard, type Taskboard } from '@taskboard/core';
import { TaskState } from '@taskboard/protocol';
import { CARD_ACTION_OPTIONS } from '@taskboard/core';
import {
	TOOL_GUARD_OPTIONS,
	readToolGuardLevelOf,
	writeToolGuardLevel,
} from '@taskboard/dsh-agent-guard';

import { createHandler, ROUTE_PREFIX, type RouteDeps } from '../src/http.ts';
import type { SseHub } from '../src/sse.ts';
import type { OutgoingLike, ReadableIncoming } from '../src/types.ts';

/* ────────────────────────────── 测试替身 ────────────────────────────── */

/** 造一个请求（`IncomingMessage` 的最小替身，可异步迭代读 body）。 */
function makeReq(options: {
	method?: string;
	url?: string;
	body?: unknown;
	headers?: Record<string, string>;
}): ReadableIncoming {
	const chunks: string[] = options.body === undefined ? [] : [JSON.stringify(options.body)];
	return {
		method: options.method ?? 'GET',
		url: options.url ?? '/',
		headers: options.headers ?? { host: '127.0.0.1:3000' },
		async *[Symbol.asyncIterator]() {
			for (const chunk of chunks) yield chunk;
		},
	};
}

/** 造一个响应，记录写出去的东西。 */
function makeRes(): OutgoingLike & {
	readonly status: () => number;
	readonly headers: () => Record<string, string>;
	readonly body: () => string;
	readonly json: () => unknown;
} {
	let statusCode = 200;
	const headers: Record<string, string> = {};
	let body = '';
	const res = {
		get statusCode() {
			return statusCode;
		},
		set statusCode(value: number) {
			statusCode = value;
		},
		setHeader(name: string, value: string) {
			headers[name.toLowerCase()] = value;
			return undefined;
		},
		end(value?: string) {
			body = value ?? '';
			return undefined;
		},
		status: () => statusCode,
		headers: () => headers,
		body: () => body,
		/* 非 JSON 响应（405 等）不要炸 —— 返回 `undefined` 让用例自己判状态。 */
		json: () => {
			try {
				return JSON.parse(body) as unknown;
			} catch {
				return undefined;
			}
		},
	};
	return res;
}

/* ────────────────────────────── 夹具 ────────────────────────────── */

let dataDir = '';
let taskboard: Taskboard;
/**
 * 存储端口 —— 路由要它来读写 **agent 侧档位**（那套权限不归 core，
 * 用户 2026-11-23：core 不干涉 agent 那一侧的注入权限）。
 */
let store: ReturnType<typeof createSqliteStore>;

before(() => {
	dataDir = mkdtempSync(join(tmpdir(), 'tb3-dsh-'));
});

after(async () => {
	await closeTaskboard();
	/* Windows 上 SQLite 句柄释放有延迟 ⇒ 重试几次再失败。 */
	for (let i = 0; i < 10; i += 1) {
		try {
			rmSync(dataDir, { recursive: true, force: true });
			return;
		} catch {
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
	}
});

/** 关掉当前实例（幂等）。 */
async function closeTaskboard(): Promise<void> {
	if (taskboard === undefined) return;
	const closing = taskboard;
	taskboard = undefined as unknown as Taskboard;
	await closing.close();
}

beforeEach(async () => {
	/* 每个用例一个全新实例（内存里；dataDir 共用，用例间用不同空间隔离）。 */
	await closeTaskboard();
	taskboard = createTaskboard({ store: (store = createSqliteStore(dataDir)) });
});

/** 造一份路由依赖；默认放行鉴权。 */
function depsOf(overrides: Partial<RouteDeps> = {}): RouteDeps {
	return {
		taskboard,
		kv: store,
		connection: { requestRejection: () => undefined },
		defaultWorkspaceId: async () => {
			const list = taskboard.listWorkspaces(false);
			return list[0]?.id ?? 'ws-missing';
		},
		...overrides,
	};
}

/* ────────────────────────── 模板选择器 ──────────────────────────
 *
 * ⚠ **不要用 `listTemplates()[0]`。**
 *
 * 模板清单按文件名字典序，第一个会随「新加了哪些 YAML」而变
 * （只有 2 个模板时是 `research`；搬进 18 个之后变成 `architecture`）。
 * 而不同 `kind` 的「草稿采纳」去向不同：
 *
 * | kind | 草稿的「采纳」去哪 |
 * |---|---|
 * | `goal` / `work` | → `SUBMITTED` |
 * | `design` / `record` | → `AUTH_REQUIRED` |
 *
 * ⇒ 每个用例按**自己的意图**挑模板，而不是挑第一个。
 * 这是「数据变了、断言的前提也跟着变」的典型 —— 断言写的是意图，不是位置。
 */

/** 模板的最小形状（`listTemplates()` 的元素）。 */
interface TemplateLike {
	readonly ref: string;
	readonly displayName: string;
	readonly kind: string;
	readonly domain: string;
	readonly codePrefix: string;
}

/** 找一个 `goal` / `work` 模板：它们的草稿「采纳」→ `SUBMITTED`。 */
function adoptToSubmittedTemplate(): TemplateLike {
	const found = taskboard.listTemplates().find((one) => one.kind === 'goal' || one.kind === 'work');
	assert.ok(found !== undefined, '应当存在 goal / work 类别的模板');
	return found as TemplateLike;
}

/** 找一个 `design` / `record` 模板：它们的草稿「采纳」**不**去 `SUBMITTED`。 */
function adoptToAuthTemplate(): TemplateLike {
	const found = taskboard.listTemplates().find((one) => one.kind === 'design' || one.kind === 'record');
	assert.ok(found !== undefined, '应当存在 design / record 类别的模板');
	return found as TemplateLike;
}

/** 任意一个模板（用例不关心类别时用）。 */
function anyTemplate(): TemplateLike {
	const found = taskboard.listTemplates()[0];
	assert.ok(found !== undefined, '应当至少有一个模板');
	return found as TemplateLike;
}

/** 跑一次请求。 */
async function call(
	deps: RouteDeps,
	options: { method?: string; url: string; body?: unknown },
): Promise<{ status: number; headers: Record<string, string>; raw: string; json: unknown }> {
	const res = makeRes();
	await createHandler(deps)(makeReq(options), res);
	return { status: res.status(), headers: res.headers(), raw: res.body(), json: res.json() };
}

/* ────────────────────────────── 用例 ────────────────────────────── */

describe('鉴权', () => {
	it('拒绝时返回 401，且不处理路径', async () => {
		const deps = depsOf({ connection: { requestRejection: () => 401 } });
		const out = await call(deps, { url: `${ROUTE_PREFIX}/api/state` });
		assert.equal(out.status, 401);
		const payload = out.json as { ok: boolean; message: string };
		assert.equal(payload.ok, false);
		assert.ok(payload.message.includes('未认证'), payload.message);
	});

	it('403 时返回不可信', async () => {
		const deps = depsOf({ connection: { requestRejection: () => 403 } });
		const out = await call(deps, { url: `${ROUTE_PREFIX}/api/state` });
		assert.equal(out.status, 403);
		const payload = out.json as { ok: boolean; message: string };
		assert.equal(payload.ok, false);
		assert.ok(payload.message.includes('不可信'), payload.message);
	});

	it('鉴权在路径判断之前 —— 未知路径也先答 401', async () => {
		const deps = depsOf({ connection: { requestRejection: () => 401 } });
		const out = await call(deps, { url: `${ROUTE_PREFIX}/api/does-not-exist` });
		assert.equal(out.status, 401);
	});
});

describe('GET /api/state', () => {
	it('返回空间列表、卡、模板清单', async () => {
		const created = await taskboard.createWorkspace('状态测试');
		assert.equal(created.ok, true);
		if (!created.ok) return;

		const deps = depsOf({ defaultWorkspaceId: async () => created.workspace.id });
		const out = await call(deps, { url: `${ROUTE_PREFIX}/api/state` });

		assert.equal(out.status, 200);
		const payload = out.json as {
			ok: boolean;
			data: { workspaceId: string; workspaces: unknown[]; cards: unknown[]; templates: unknown[] };
		};
		assert.equal(payload.ok, true);
		assert.equal(payload.data.workspaceId, created.workspace.id);
		assert.ok(Array.isArray(payload.data.workspaces));
		assert.ok(Array.isArray(payload.data.cards));
		assert.ok(Array.isArray(payload.data.templates));
	});

	it('?workspace= 覆盖默认空间', async () => {
		const a = await taskboard.createWorkspace('A');
		const b = await taskboard.createWorkspace('B');
		assert.equal(a.ok && b.ok, true);
		if (!a.ok || !b.ok) return;

		const deps = depsOf({ defaultWorkspaceId: async () => a.workspace.id });
		const out = await call(deps, { url: `${ROUTE_PREFIX}/api/state?workspace=${b.workspace.id}` });
		const payload = out.json as { data: { workspaceId: string } };
		assert.equal(payload.data.workspaceId, b.workspace.id);
	});

	it('方法不对 ⇒ 405', async () => {
		const out = await call(depsOf(), { method: 'POST', url: `${ROUTE_PREFIX}/api/state` });
		assert.equal(out.status, 405);
		assert.equal(out.headers.allow, 'GET');
	});

	/*
	 * 类别注册表 —— 客户端显示「G 目标」要中文名和字母，而那两个只有 core 知道。
	 * ⚠ 必须是**注册表本身**，不是内置四个常量：第三方可以注册更多类别。
	 */
	it('返回类别注册表（kinds）：内置四类，每项有 id / displayName / letter', async () => {
		const out = await call(depsOf(), { url: `${ROUTE_PREFIX}/api/state` });
		const payload = out.json as {
			data: {
				kinds: readonly {
					id: string;
					displayName: string;
					letter: string;
					description: string;
					reopenable: boolean;
					needsClaim: boolean;
				}[];
			};
		};
		const kinds = payload.data.kinds;
		assert.ok(Array.isArray(kinds), 'kinds 必须是数组');
		assert.ok(kinds.length >= 4, `内置四类至少有 4 个，实际 ${String(kinds.length)}`);

		const byId = new Map(kinds.map((one) => [one.id, one]));
		for (const [id, displayName, letter] of [
			['goal', '目标', 'G'],
			['design', '设计', 'D'],
			['work', '工作', 'W'],
			['record', '记录', 'R'],
		] as const) {
			const def = byId.get(id);
			assert.ok(def !== undefined, `缺类别 ${id}`);
			assert.equal(def.displayName, displayName);
			assert.equal(def.letter, letter);
		}

		/* 只有「工作」需要领取 —— 客户端不靠 id 字面量判断，靠这个字段。 */
		assert.equal(byId.get('work')?.needsClaim, true);
		assert.equal(byId.get('goal')?.needsClaim, false);
	});

	it('kinds 来自注册表：运行期新注册的类别也会出现在 state 里', async () => {
		/* 名字要唯一 —— 同名空间建不出来（`createWorkspace` 会失败），别让这条挂在无关原因上。 */
		const created = await taskboard.createWorkspace('类别注册表测试');
		assert.equal(created.ok, true, '建空间失败 ⇒ 这条测试的前置条件不成立');

		const off = taskboard.kinds().register({
			id: 'milestone',
			displayName: '里程碑',
			letter: 'M',
			description: '测试用类别',
			reopenable: true,
			needsClaim: false,
		});
		try {
			const out = await call(depsOf(), { url: `${ROUTE_PREFIX}/api/state` });
			const payload = out.json as { data: { kinds: readonly { id: string; displayName: string; letter: string }[] } };
			const found = payload.data.kinds.find((one) => one.id === 'milestone');
			assert.ok(found !== undefined, '运行期注册的类别必须出现（证明不是硬编码内置四个）');
			assert.equal(found.displayName, '里程碑');
			assert.equal(found.letter, 'M');
		} finally {
			off();
		}
	});});

describe('GET /api/workspace-info', () => {
	/** 建一个空间，返回 id（名字唯一：dataDir 跨用例共用）。 */
	let infoSeq = 0;
	async function makeSpace(): Promise<string> {
		infoSeq += 1;
		const created = await taskboard.createWorkspace(`数据信息-${String(infoSeq)}`);
		assert.equal(created.ok, true);
		if (!created.ok) throw new Error('建空间失败');
		return created.workspace.id;
	}

	it('⭐ 返回 path / workspaceId / cardCount，且 path 是绝对路径', async () => {
		const id = await makeSpace();
		const template = anyTemplate();
		for (const title of ['第一张', '第二张', '第三张']) {
			const made = await taskboard.create({
				workspaceId: id,
				templateRef: template.ref,
				title,
				actor: 'user',
				origin: 'panel',
			});
			assert.equal(made.ok, true, `建卡失败：${JSON.stringify(made)}`);
		}

		const out = await call(depsOf({ defaultWorkspaceId: async () => id }), {
			url: `${ROUTE_PREFIX}/api/workspace-info`,
		});
		assert.equal(out.status, 200, out.raw);
		const payload = out.json as {
			ok: boolean;
			data: { path: string; workspaceId: string; cardCount: number };
		};
		assert.equal(payload.ok, true);
		assert.equal(payload.data.workspaceId, id);
		assert.equal(payload.data.cardCount, 3);
		/*
		 * ⚠ 断言的是**绝对路径**，不是「非空」：界面上要显示给 AI 照着找文件。
		 *   相对路径在别的进程 cwd 下就是错的 —— 破坏性验证（把端点 path 改成
		 *   空串）会让这条变红。
		 */
		assert.ok(isAbsolute(payload.data.path), `path 必须是绝对路径，实际：${JSON.stringify(payload.data.path)}`);
		assert.ok(payload.data.path.endsWith('taskboard3.db'), payload.data.path);
	});

	it('?workspace= 覆盖默认空间', async () => {
		const a = await makeSpace();
		const b = await makeSpace();
		const out = await call(depsOf({ defaultWorkspaceId: async () => a }), {
			url: `${ROUTE_PREFIX}/api/workspace-info?workspace=${encodeURIComponent(b)}`,
		});
		const payload = out.json as { data: { workspaceId: string } };
		assert.equal(payload.data.workspaceId, b);
	});

	it('⭐ 不存在的空间 ⇒ 既有错误信封（404 + WORKSPACE_NOT_FOUND）', async () => {
		const out = await call(depsOf(), {
			url: `${ROUTE_PREFIX}/api/workspace-info?workspace=NOPE`,
		});
		assert.equal(out.status, 404, out.raw);
		const payload = out.json as { ok: boolean; code: string; message: string };
		assert.equal(payload.ok, false);
		assert.equal(payload.code, 'WORKSPACE_NOT_FOUND');
		assert.ok(payload.message.includes('不存在'), payload.message);
	});

	it('只读：POST ⇒ 405（没有清理 / 写入入口）', async () => {
		const out = await call(depsOf(), {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/workspace-info`,
		});
		assert.equal(out.status, 405);
		assert.equal(out.headers.allow, 'GET');
	});

	it('墓碑不计入 cardCount（与界面「共 N 条」同口径）', async () => {
		const id = await makeSpace();
		const template = anyTemplate();
		const made = await taskboard.create({
			workspaceId: id,
			templateRef: template.ref,
			title: '会被删的卡',
			actor: 'user',
			origin: 'panel',
		});
		assert.equal(made.ok, true);
		if (!made.ok) return;
		const removed = await taskboard.remove(id, made.card.id, 'user');
		assert.equal(removed.ok, true);

		const out = await call(depsOf({ defaultWorkspaceId: async () => id }), {
			url: `${ROUTE_PREFIX}/api/workspace-info`,
		});
		const payload = out.json as { data: { cardCount: number } };
		assert.equal(payload.data.cardCount, 0);
	});
});

describe('POST /api/workspaces', () => {
	it('建空间成功 ⇒ 201', async () => {
		const out = await call(depsOf(), {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/workspaces`,
			body: { name: '新空间' },
		});
		assert.equal(out.status, 201);
		const payload = out.json as { ok: boolean; data: { workspace: { id: string; displayName: string } } };
		assert.equal(payload.ok, true);
		assert.equal(payload.data.workspace.displayName, '新空间');
	});

	it('空名字 ⇒ 400 + Failure 信封', async () => {
		const out = await call(depsOf(), {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/workspaces`,
			body: { name: '   ' },
		});
		assert.equal(out.status, 400);
		const payload = out.json as { ok: boolean; code: string; message: string };
		assert.equal(payload.ok, false);
		assert.equal(typeof payload.code, 'string');
		assert.equal(typeof payload.message, 'string');
	});
});

describe('POST /api/workspaces/:id/archive', () => {
	/**
	 * 造一个空间并返回 id。
	 *
	 * ⚠ **名字必须唯一**：`dataDir` 在整个文件里共用（只在 `before` 建一次），
	 *   所以空间是**跨用例持久**的 —— 同名会 `NAME_TAKEN`。
	 *   用计数器保证唯一，别用固定名字。
	 */
	let spaceSeq = 0;
	async function makeSpace(): Promise<string> {
		spaceSeq += 1;
		const created = await taskboard.createWorkspace(`待归档-${String(spaceSeq)}`);
		assert.equal(created.ok, true);
		if (!created.ok) throw new Error('建空间失败');
		return created.workspace.id;
	}

	it('归档 ⇒ 200，changed: true，返回的空间 archived=true', async () => {
		const id = await makeSpace();
		const out = await call(depsOf(), {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/workspaces/${id}/archive`,
		});
		assert.equal(out.status, 200);
		const payload = out.json as {
			ok: boolean;
			data: { changed: boolean; workspace: { id: string; archived: boolean } };
		};
		assert.equal(payload.ok, true);
		assert.equal(payload.data.changed, true);
		assert.equal(payload.data.workspace.archived, true);
	});

	it('⚠ 重复归档 ⇒ 200 + changed: false（幂等，不是错误）', async () => {
		const id = await makeSpace();
		await call(depsOf(), { method: 'POST', url: `${ROUTE_PREFIX}/api/workspaces/${id}/archive` });
		const again = await call(depsOf(), {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/workspaces/${id}/archive`,
		});
		assert.equal(again.status, 200);
		const payload = again.json as { ok: boolean; data: { changed: boolean } };
		assert.equal(payload.ok, true);
		assert.equal(payload.data.changed, false);
	});

	it('不存在的空间 ⇒ 404 + WORKSPACE_NOT_FOUND', async () => {
		const out = await call(depsOf(), {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/workspaces/NOPE/archive`,
		});
		assert.equal(out.status, 404);
		const payload = out.json as { ok: boolean; code: string };
		assert.equal(payload.ok, false);
		assert.equal(payload.code, 'WORKSPACE_NOT_FOUND');
	});

	it('unarchive 反向：归档后取消 ⇒ archived=false', async () => {
		const id = await makeSpace();
		await call(depsOf(), { method: 'POST', url: `${ROUTE_PREFIX}/api/workspaces/${id}/archive` });
		const out = await call(depsOf(), {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/workspaces/${id}/unarchive`,
		});
		assert.equal(out.status, 200);
		const payload = out.json as {
			ok: boolean;
			data: { changed: boolean; workspace: { archived: boolean } };
		};
		assert.equal(payload.data.changed, true);
		assert.equal(payload.data.workspace.archived, false);
	});

	it('方法不对 ⇒ 405（归档只接受 POST）', async () => {
		const id = await makeSpace();
		const out = await call(depsOf(), {
			method: 'GET',
			url: `${ROUTE_PREFIX}/api/workspaces/${id}/archive`,
		});
		assert.equal(out.status, 405);
	});

	it('⚠ 空间 id 被 URL 编码时也能解析（中文 id）', async () => {
		const created = await taskboard.createWorkspace('中文空间-' + String(spaceSeq));
		assert.equal(created.ok, true);
		if (!created.ok) return;
		const id = created.workspace.id;
		const out = await call(depsOf(), {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/workspaces/${encodeURIComponent(id)}/archive`,
		});
		assert.equal(out.status, 200);
	});

	it('归档后 listWorkspaces(false) 里不再有它', async () => {
		const id = await makeSpace();
		assert.ok(taskboard.listWorkspaces(false).some((one) => one.id === id));
		await call(depsOf(), { method: 'POST', url: `${ROUTE_PREFIX}/api/workspaces/${id}/archive` });
		assert.equal(
			taskboard.listWorkspaces(false).some((one) => one.id === id),
			false,
		);
		/* 但 includeArchived=true 里还在 —— 否则「取消归档」就无从点起。 */
		assert.ok(taskboard.listWorkspaces(true).some((one) => one.id === id));
	});
});

describe('POST /api/cards', () => {
	it('建卡成功 ⇒ 201，返回卡', async () => {
		const created = await taskboard.createWorkspace('建卡测试');
		assert.equal(created.ok, true);
		if (!created.ok) return;

		const templates = taskboard.listTemplates();
		const template = templates[0];
		assert.notEqual(template, undefined);
		if (template === undefined) return;

		const deps = depsOf({ defaultWorkspaceId: async () => created.workspace.id });
		const out = await call(deps, {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/cards`,
			body: { templateRef: template.ref, title: '第一张卡' },
		});

		assert.equal(out.status, 201, `建卡应成功；实际 ${out.raw}`);
		const payload = out.json as { ok: boolean; data: { card: { id: string; title: string } } };
		assert.equal(payload.ok, true);
		assert.equal(payload.data.card.title, '第一张卡');
		assert.notEqual(payload.data.card.id, '');
	});

	it('未知 templateRef ⇒ 404 + TEMPLATE_NOT_FOUND', async () => {
		const created = await taskboard.createWorkspace('坏模板');
		assert.equal(created.ok, true);
		if (!created.ok) return;

		const deps = depsOf({ defaultWorkspaceId: async () => created.workspace.id });
		const out = await call(deps, {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/cards`,
			body: { templateRef: '不存在的模板', title: 'x' },
		});

		/* 契约是确定的：core 返回 `TEMPLATE_NOT_FOUND` ⇒ `statusOf()` 映射 404（不是笼统的 4xx）。 */
		assert.equal(out.status, 404, `模板不存在应 404；实际 ${out.status} ${out.raw}`);
		const payload = out.json as { ok: boolean; code: string };
		assert.equal(payload.ok, false);
		assert.equal(payload.code, 'TEMPLATE_NOT_FOUND');
	});

	it('缺 title ⇒ 400 + FIELD_REQUIRED', async () => {
		const created = await taskboard.createWorkspace('缺标题');
		assert.equal(created.ok, true);
		if (!created.ok) return;
		const template = anyTemplate();
		if (template === undefined) return;

		const deps = depsOf({ defaultWorkspaceId: async () => created.workspace.id });
		const out = await call(deps, {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/cards`,
			body: { templateRef: template.ref },
		});

		/* 空标题走 core 的 `FIELD_REQUIRED` ⇒ 400（不是 404，也不是 409）。 */
		assert.equal(out.status, 400, `空标题应 400；实际 ${out.status} ${out.raw}`);
		const payload = out.json as { ok: boolean; code: string };
		assert.equal(payload.ok, false);
		assert.equal(payload.code, 'FIELD_REQUIRED');
	});

	it('body 不是 JSON ⇒ 400', async () => {
		const deps = depsOf();
		const res = makeRes();
		const badReq: ReadableIncoming = {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/cards`,
			headers: { host: '127.0.0.1:3000' },
			async *[Symbol.asyncIterator]() {
				yield '{ 不是 json';
			},
		};
		await createHandler(deps)(badReq, res);
		assert.equal(res.status(), 400);
		const payload = res.json() as { ok: boolean };
		assert.equal(payload.ok, false);
	});
});

describe('GET /api/search', () => {
	it('按 status 筛选；不带 status 时不含草稿', async () => {
		const created = await taskboard.createWorkspace('搜索测试');
		assert.equal(created.ok, true);
		if (!created.ok) return;
		const wsId = created.workspace.id;
		const template = anyTemplate();
		if (template === undefined) return;

		const card = await taskboard.create({ workspaceId: wsId, templateRef: template.ref, title: '唯一一张', actor: 'user' });
		assert.equal(card.ok, true);

		const deps = depsOf({ defaultWorkspaceId: async () => wsId });

		/* 不带 status ⇒ 草稿被排除 ⇒ 空。 */
		const withoutStatus = await call(deps, { url: `${ROUTE_PREFIX}/api/search?workspace=${wsId}` });
		const withoutPayload = withoutStatus.json as { data: { cards: unknown[] } };
		assert.equal(withoutPayload.data.cards.length, 0, '不带 status 时草稿应被排除');

		/* 带 draft ⇒ 能看到。 */
		const withDraft = await call(deps, { url: `${ROUTE_PREFIX}/api/search?workspace=${wsId}&status=draft` });
		const withPayload = withDraft.json as { data: { cards: { title: string }[] } };
		assert.equal(withPayload.data.cards.length, 1);
		assert.equal(withPayload.data.cards[0]?.title, '唯一一张');
	});
});

describe('GET /api/templates', () => {
	it('列表 + 单个模板', async () => {
		const list = taskboard.listTemplates();
		const first = list[0];
		assert.notEqual(first, undefined);
		if (first === undefined) return;

		const all = await call(depsOf(), { url: `${ROUTE_PREFIX}/api/templates` });
		assert.equal(all.status, 200);

		const one = await call(depsOf(), { url: `${ROUTE_PREFIX}/api/templates?ref=${first.ref}` });
		assert.equal(one.status, 200);
		const payload = one.json as { data: { template: { ref: string } } };
		assert.equal(payload.data.template.ref, first.ref);

		const missing = await call(depsOf(), { url: `${ROUTE_PREFIX}/api/templates?ref=nope` });
		assert.equal(missing.status, 404);
	});
});

describe('POST /api/render-check', () => {
	it('正常：全注册 ⇒ missing 为空', async () => {
		const required = taskboard.requiredActions();
		const out = await call(depsOf(), {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/render-check`,
			body: { registered: [...required] },
		});
		assert.equal(out.status, 200, out.raw);
		const payload = out.json as { data: { required: string[]; missing: string[] } };
		assert.deepEqual(payload.data.required, [...required]);
		assert.deepEqual(payload.data.missing, []);
	});

	it('⚠ 缺一个 ⇒ missing 里正好有它（Host 侧真的算了差集）', async () => {
		const required = taskboard.requiredActions();
		const dropped = required[required.length - 1];
		assert.notEqual(dropped, undefined);
		if (dropped === undefined) return;

		const out = await call(depsOf(), {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/render-check`,
			body: { registered: required.filter((one) => one !== dropped) },
		});
		assert.equal(out.status, 200, out.raw);
		const payload = out.json as { data: { required: string[]; missing: string[] } };
		assert.deepEqual(payload.data.missing, [dropped]);
	});

	it('空列表 ⇒ missing 等于全部 required（不是空）', async () => {
		const required = taskboard.requiredActions();
		const out = await call(depsOf(), {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/render-check`,
			body: { registered: [] },
		});
		assert.equal(out.status, 200, out.raw);
		const payload = out.json as { data: { required: string[]; missing: string[] } };
		assert.deepEqual(payload.data.missing, [...required]);
	});

	it('⚠ 请求体里混了非字符串 ⇒ 静默滤掉，不让整个检查失败', async () => {
		const required = taskboard.requiredActions();
		const out = await call(depsOf(), {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/render-check`,
			body: { registered: [...required, 42, null, { x: 1 }] },
		});
		assert.equal(out.status, 200, out.raw);
		const payload = out.json as { data: { missing: string[] } };
		assert.deepEqual(payload.data.missing, []);
	});

	it('⚠ 没有 registered 字段 ⇒ 当作空列表（不 400）', async () => {
		/* ① 是预防性检查，不该因为 UI 版本不匹配就整条失效。 */
		const required = taskboard.requiredActions();
		const out = await call(depsOf(), {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/render-check`,
			body: {},
		});
		assert.equal(out.status, 200, out.raw);
		const payload = out.json as { data: { missing: string[] } };
		assert.deepEqual(payload.data.missing, [...required]);
	});

	it('GET ⇒ 405', async () => {
		const out = await call(depsOf(), { url: `${ROUTE_PREFIX}/api/render-check` });
		assert.equal(out.status, 405);
	});

	it('鉴权拒绝 ⇒ 401（检查也要过鉴权）', async () => {
		const deps = depsOf({ connection: { requestRejection: () => 401 } });
		const out = await call(deps, {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/render-check`,
			body: { registered: [] },
		});
		assert.equal(out.status, 401);
	});
});

describe('PATCH /api/cards/:id', () => {
	it('改标题成功', async () => {
		const created = await taskboard.createWorkspace('改卡');
		assert.equal(created.ok, true);
		if (!created.ok) return;
		const wsId = created.workspace.id;
		const template = anyTemplate();
		if (template === undefined) return;
		const made = await taskboard.create({ workspaceId: wsId, templateRef: template.ref, title: '旧标题', actor: 'user' });
		assert.equal(made.ok, true);
		if (!made.ok) return;

		const deps = depsOf({ defaultWorkspaceId: async () => wsId });
		const out = await call(deps, {
			method: 'PATCH',
			url: `${ROUTE_PREFIX}/api/cards/${made.card.id}`,
			body: { title: '新标题' },
		});
		assert.equal(out.status, 200, out.raw);
		const payload = out.json as { data: { card: { title: string } } };
		assert.equal(payload.data.card.title, '新标题');
	});

	it('不存在的卡 ⇒ 404', async () => {
		const created = await taskboard.createWorkspace('无卡');
		assert.equal(created.ok, true);
		if (!created.ok) return;
		const deps = depsOf({ defaultWorkspaceId: async () => created.workspace.id });
		const out = await call(deps, {
			method: 'PATCH',
			url: `${ROUTE_PREFIX}/api/cards/NOPE-99`,
			body: { title: 'x' },
		});
		assert.equal(out.status, 404);
	});

	/*
	 * ── 字段名对齐（用户 2026-11-22：「用服务端的扁平的」） ──
	 *
	 * 这几条钉住**服务端读的是顶层** `title` / `note` / `content`。
	 * 客户端曾经发 `{ workspaceId, patch: {…} }`（多包一层）⇒ 服务端全读到
	 * `undefined` ⇒ 空 patch ⇒ **什么都不改但返回成功**。
	 *
	 * ⚠ 服务端这一半本来就是对的，这几条是**防止有人把它改成读 `patch`**。
	 */
	it('只传 note ⇒ 只有 note 变，title 不动', async () => {
		const created = await taskboard.createWorkspace('改备注');
		assert.equal(created.ok, true);
		if (!created.ok) return;
		const wsId = created.workspace.id;
		const template = anyTemplate();
		if (template === undefined) return;
		const made = await taskboard.create({ workspaceId: wsId, templateRef: template.ref, title: '原标题', actor: 'user' });
		assert.equal(made.ok, true);
		if (!made.ok) return;

		const deps = depsOf({ defaultWorkspaceId: async () => wsId });
		const out = await call(deps, {
			method: 'PATCH',
			url: `${ROUTE_PREFIX}/api/cards/${made.card.id}`,
			body: { note: '新备注' },
		});
		assert.equal(out.status, 200, out.raw);
		const payload = out.json as { data: { card: { title: string; note: string } } };
		assert.equal(payload.data.card.note, '新备注');
		assert.equal(payload.data.card.title, '原标题', '没传 title 就不该动它');
	});

	it('只传 content ⇒ 章节变了，且过了 schemas.validate', async () => {
		const created = await taskboard.createWorkspace('改章节');
		assert.equal(created.ok, true);
		if (!created.ok) return;
		const wsId = created.workspace.id;
		const template = anyTemplate();
		if (template === undefined) return;
		const meta = taskboard.templateMeta(template.ref);
		assert.ok(meta !== undefined);
		if (meta === undefined) return;
		const section = meta.sections[0];
		assert.ok(section !== undefined, '模板至少要有一个章节');
		if (section === undefined) return;

		const made = await taskboard.create({ workspaceId: wsId, templateRef: template.ref, title: '待改正文', actor: 'user' });
		assert.equal(made.ok, true);
		if (!made.ok) return;

		const deps = depsOf({ defaultWorkspaceId: async () => wsId });

		/* ① 合法的 content ⇒ 200 且章节真的变了。 */
		const good = await call(deps, {
			method: 'PATCH',
			url: `${ROUTE_PREFIX}/api/cards/${made.card.id}`,
			body: { content: { [section.id]: { $type: 'text', value: '新正文' } } },
		});
		assert.equal(good.status, 200, good.raw);
		const payload = good.json as { data: { card: { sections: Record<string, { payload: unknown }> } } };
		assert.deepEqual(payload.data.card.sections[section.id]?.payload, { $type: 'text', value: '新正文' });

		/* ② 不合法的 content ⇒ 4xx，且**带 issues**（不能只报一句「失败了」）。 */
		const bad = await call(deps, {
			method: 'PATCH',
			url: `${ROUTE_PREFIX}/api/cards/${made.card.id}`,
			body: { content: { [section.id]: { $type: '不存在的类型' } } },
		});
		assert.ok(bad.status >= 400, `非法 content 应当失败，实际 ${String(bad.status)}：${bad.raw}`);
		const fail = bad.json as { ok: boolean; code: string; issues?: readonly unknown[] };
		assert.equal(fail.ok, false);
		assert.ok(fail.issues !== undefined && fail.issues.length > 0, `应当带 issues：${bad.raw}`);

		/* ③ 失败的那次**不能**把卡改坏 —— 章节还是上一次成功时的值。 */
		const after = taskboard.get(wsId, made.card.id);
		assert.equal(after.ok, true);
		if (!after.ok) return;
		assert.deepEqual(after.card.sections[section.id]?.payload, { $type: 'text', value: '新正文' });
	});

	it('⚠ 空 patch {} ⇒ 200 但**会写一条 history**（现状，不是「完全无副作用」）', async () => {
		const created = await taskboard.createWorkspace('空改');
		assert.equal(created.ok, true);
		if (!created.ok) return;
		const wsId = created.workspace.id;
		const template = anyTemplate();
		if (template === undefined) return;
		const made = await taskboard.create({ workspaceId: wsId, templateRef: template.ref, title: '空改卡', actor: 'user' });
		assert.equal(made.ok, true);
		if (!made.ok) return;
		const before = made.card.history.length;

		const deps = depsOf({ defaultWorkspaceId: async () => wsId });
		const out = await call(deps, {
			method: 'PATCH',
			url: `${ROUTE_PREFIX}/api/cards/${made.card.id}`,
			body: {},
		});
		assert.equal(out.status, 200, out.raw);

		const after = taskboard.get(wsId, made.card.id);
		assert.equal(after.ok, true);
		if (!after.ok) return;
		/* 内容一点没变。 */
		assert.equal(after.card.title, '空改卡');
		assert.deepEqual(after.card.sections, made.card.sections);
		/*
		 * ⚠ 但 history 会多一条 —— `update()` 无条件 `withHistory(..., action:'update')`。
		 *   这是**现状**，不是理想行为：空 patch 不该产生「有人改过」的历史。
		 *   钉住它，是为了让「以后决定改成 400 / 或不写 history」时有个明确的对比基线。
		 */
		assert.equal(after.card.history.length, before + 1, '现状：空 patch 也会写一条 update 历史');
	});
});

describe('POST /api/cards/:id/action', () => {
	it('非法状态名 ⇒ 400', async () => {
		const created = await taskboard.createWorkspace('动作');
		assert.equal(created.ok, true);
		if (!created.ok) return;
		const deps = depsOf({ defaultWorkspaceId: async () => created.workspace.id });
		const out = await call(deps, {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/cards/ANY/action`,
			body: { to: 'TASK_STATE_NOPE' },
		});
		assert.equal(out.status, 400);
	});

	/**
	 * ⚠ **服务端只认顶层 `to`** —— 这条钉住线格式，防止客户端再包一层。
	 *
	 * 客户端曾经发 `{ workspaceId, action: { kind, to } }`，服务端
	 * `const to = str(body, 'to') ?? ''` 读到空串 ⇒ 400「不是已知状态」
	 * ⇒ **点任何状态按钮都失败**。
	 *
	 * ⇒ 正确的线格式是扁平 `{ workspaceId, to }`。这条测试断言「嵌套那种
	 *   形状**不被接受**」，这样如果有人把客户端改回去，`dsh-client` 的
	 *   `api.test.ts` 那条防回退断言和服务端这条会同时红。
	 */
	it('⭐ 只认顶层 to：包一层的 { action: { to } } 读不到 ⇒ 400', async () => {
		const created = await taskboard.createWorkspace('线格式');
		assert.equal(created.ok, true);
		if (!created.ok) return;
		const wsId = created.workspace.id;
		const template = adoptToSubmittedTemplate();
		const made = await taskboard.create({ workspaceId: wsId, templateRef: template.ref, title: '待采纳', actor: 'user' });
		assert.equal(made.ok, true);
		if (!made.ok) return;

		const deps = depsOf({ defaultWorkspaceId: async () => wsId });
		const out = await call(deps, {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/cards/${made.card.id}/action`,
			body: { workspaceId: wsId, action: { kind: 'transition', to: 'TASK_STATE_SUBMITTED' } },
		});

		assert.equal(out.status, 400, out.raw);
		const payload = out.json as { code: string; message: string };
		assert.equal(payload.code, 'TRANSITION_REJECTED');
		assert.ok(payload.message.includes('不是已知状态'), payload.message);

		/* 拒绝必须是真的没做事 —— 状态不该变。 */
		const after = taskboard.get(wsId, made.card.id);
		assert.equal(after.ok, true);
		if (after.ok) assert.equal(after.card.status, 'TASK_STATE_UNSPECIFIED');
	});

	it('合法转移 ⇒ 200，且卡的状态真的变了', async () => {
		const created = await taskboard.createWorkspace('动作2');
		assert.equal(created.ok, true);
		if (!created.ok) return;
		const wsId = created.workspace.id;
		/* 要 goal/work 模板：它们的草稿「采纳」→ SUBMITTED，这条路才是合法转移。 */
		const template = adoptToSubmittedTemplate();
		const made = await taskboard.create({ workspaceId: wsId, templateRef: template.ref, title: '待采纳', actor: 'user' });
		assert.equal(made.ok, true);
		if (!made.ok) return;
		assert.equal(made.card.status, 'TASK_STATE_UNSPECIFIED');

		const deps = depsOf({ defaultWorkspaceId: async () => wsId });
		const out = await call(deps, {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/cards/${made.card.id}/action`,
			body: { to: 'TASK_STATE_SUBMITTED' },
		});

		assert.equal(out.status, 200, out.raw);
		const payload = out.json as { ok: boolean; data: { card: { status: string } } };
		assert.equal(payload.ok, true);
		assert.equal(payload.data.card.status, 'TASK_STATE_SUBMITTED');

		/* 落库验一次 —— 接口说成功了，库里也该是。 */
		const after = taskboard.get(wsId, made.card.id);
		assert.equal(after.ok, true);
		if (after.ok) assert.equal(after.card.status, 'TASK_STATE_SUBMITTED');
	});

	it('⚠ 「采纳」走 adopt()，必须写 adoptedAt（走 transition 就不会写）', async () => {
		/*
		 * 采纳和普通转移在 core 里是**两个方法**：
		 *   adopt()      → 改状态 **且** 写 adoptedAt
		 *   transition() → 只改状态
		 *
		 * `Card.adoptedAt` 是 `search` 的排序键（`adoptedAt ?? createdAt`）。
		 * 若这里走错了方法，状态对了、排序错了，**且不报错** —— 静默错误。
		 *
		 * ⇒ 这条断言钉住「HTTP 的采纳走的是 adopt()」。
		 */
		const created = await taskboard.createWorkspace('采纳写时戳');
		assert.equal(created.ok, true);
		if (!created.ok) return;
		const wsId = created.workspace.id;
		const template = adoptToSubmittedTemplate();
		const made = await taskboard.create({ workspaceId: wsId, templateRef: template.ref, title: '待采纳', actor: 'user' });
		assert.equal(made.ok, true);
		if (!made.ok) return;
		assert.equal(made.card.adoptedAt, null, '草稿的 adoptedAt 应是 null');

		const deps = depsOf({ defaultWorkspaceId: async () => wsId });
		const out = await call(deps, {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/cards/${made.card.id}/action`,
			body: { to: 'TASK_STATE_SUBMITTED' },
		});
		assert.equal(out.status, 200, out.raw);

		const after = taskboard.get(wsId, made.card.id);
		assert.equal(after.ok, true);
		if (!after.ok) return;
		assert.notEqual(after.card.adoptedAt, null, '采纳必须写 adoptedAt');
		assert.equal(typeof after.card.adoptedAt, 'number');

		/* 与 history 里那条 adopt 用同一个 at（core 的约定）。 */
		const adoptEntry = after.card.history.find((one) => one.action === 'adopt');
		assert.notEqual(adoptEntry, undefined, 'history 里应有 adopt 事件');
		assert.equal(adoptEntry?.at, after.card.adoptedAt, 'adoptedAt 必须与 history 的 adopt 事件同一时刻');
		/* 人点的 ⇒ actor 是 user。 */
		assert.equal(adoptEntry?.actor, 'user');
	});

	it('按钮表里没有的转移 ⇒ 409 + TRANSITION_REJECTED', async () => {
		const created = await taskboard.createWorkspace('动作3');
		assert.equal(created.ok, true);
		if (!created.ok) return;
		const wsId = created.workspace.id;
		/*
		 * 要 design/record 模板：它们的草稿「采纳」去 AUTH_REQUIRED，
		 * 所以「草稿 → SUBMITTED」在按钮表里**没有**这一条 —— 正是本用例要的。
		 * 用 goal/work 反而不稳：那条转移是合法的。
		 */
		const template = adoptToAuthTemplate();
		const made = await taskboard.create({ workspaceId: wsId, templateRef: template.ref, title: '草稿', actor: 'user' });
		assert.equal(made.ok, true);
		if (!made.ok) return;

		const deps = depsOf({ defaultWorkspaceId: async () => wsId });
		/* 草稿 → 成功：没有任何类别有这条按钮（谁都不能从草稿直接跳到成功）。 */
		const out = await call(deps, {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/cards/${made.card.id}/action`,
			body: { to: 'TASK_STATE_COMPLETED' },
		});
		assert.equal(out.status, 409, out.raw);
		const payload = out.json as { code: string };
		assert.equal(payload.code, 'TRANSITION_REJECTED');
	});

	it('HTTP 的「领取」被拒 ⇒ 409 + CLAIM_REJECTED', async () => {
		const created = await taskboard.createWorkspace('界面领取');
		assert.equal(created.ok, true);
		if (!created.ok) return;
		const wsId = created.workspace.id;
		/* 要 work 模板：只有工作卡能领，而这里测的是「界面不许领」。 */
		const template = taskboard.listTemplates().find((one) => one.kind === 'work');
		assert.notEqual(template, undefined);
		if (template === undefined) return;

		const made = await taskboard.create({ workspaceId: wsId, templateRef: template.ref, title: '可领的卡', actor: 'user' });
		assert.equal(made.ok, true);
		if (!made.ok) return;
		/* 先采纳到提交（领取的前置状态）。 */
		await taskboard.transition(wsId, made.card.id, 'TASK_STATE_SUBMITTED', 'button');

		const deps = depsOf({ defaultWorkspaceId: async () => wsId });
		const out = await call(deps, {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/cards/${made.card.id}/action`,
			body: { to: 'TASK_STATE_WORKING' },
		});

		assert.equal(out.status, 409, out.raw);
		const payload = out.json as { code: string; message: string };
		assert.equal(payload.code, 'CLAIM_REJECTED');
		assert.ok(payload.message.includes('AI 工具'), payload.message);

		/* 状态没变 —— 拒绝必须是真的没做事。 */
		const after = taskboard.get(wsId, made.card.id);
		assert.equal(after.ok, true);
		if (after.ok) assert.equal(after.card.status, 'TASK_STATE_SUBMITTED');
	});

	it('HTTP 的「释放」被拒 ⇒ 409 + CLAIM_REJECTED', async () => {
		const created = await taskboard.createWorkspace('界面释放');
		assert.equal(created.ok, true);
		if (!created.ok) return;
		const wsId = created.workspace.id;
		const template = taskboard.listTemplates().find((one) => one.kind === 'work');
		if (template === undefined) return;

		const made = await taskboard.create({ workspaceId: wsId, templateRef: template.ref, title: '处理中的卡', actor: 'user' });
		assert.equal(made.ok, true);
		if (!made.ok) return;
		await taskboard.transition(wsId, made.card.id, 'TASK_STATE_SUBMITTED', 'button');
		/* 用 core 直接领取（模拟 AI 已领），再让界面尝试释放。 */
		const claimed = await taskboard.claim(wsId, made.card.id, 'ai', 'some-agent');
		assert.equal(claimed.ok, true, claimed.ok ? '' : claimed.message);

		const deps = depsOf({ defaultWorkspaceId: async () => wsId });
		const out = await call(deps, {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/cards/${made.card.id}/action`,
			body: { to: 'TASK_STATE_SUBMITTED' },
		});

		assert.equal(out.status, 409, out.raw);
		const payload = out.json as { code: string; message: string };
		assert.equal(payload.code, 'CLAIM_REJECTED');
		assert.ok(payload.message.includes('AI 工具'), payload.message);

		/* 持有者还在。 */
		const after = taskboard.get(wsId, made.card.id);
		assert.equal(after.ok, true);
		if (after.ok) assert.equal(after.card.holders.length, 1);
	});
});

/* ────────────────────────── actor 标记（HTTP 侧） ──────────────────────────
 *
 * ⚠ 与 `tools.test.ts` 的「AI 工具写 ⇒ updates.ai」是**配对断言**。
 *
 * 单独一条都没有判别力：
 *   · 只测 AI 侧 ⇒ 两边都标 `'ai'` 也会过
 *   · 只测 HTTP 侧 ⇒ 两边都标 `'user'` 也会过
 *
 * 两条合起来才排除「两边标成一样」的假通过。
 */

describe('actor 标记：HTTP 写 ⇒ updates.user', () => {
	/** 取当前空间的 updates。 */
	async function updatesOf(wsId: string): Promise<{ ai: readonly string[]; user: readonly string[] }> {
		return taskboard.updates(wsId);
	}

	it('HTTP 建卡 ⇒ 进 updates.user，不进 updates.ai', async () => {
		const created = await taskboard.createWorkspace('HTTP建卡');
		assert.equal(created.ok, true);
		if (!created.ok) return;
		const wsId = created.workspace.id;
		const template = anyTemplate();

		const deps = depsOf({ defaultWorkspaceId: async () => wsId });
		const out = await call(deps, {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/cards`,
			body: { templateRef: template.ref, title: '界面建的卡' },
		});
		assert.equal(out.status, 201, out.raw);
		const payload = out.json as { data: { card: { id: string } } };
		const id = payload.data.card.id;

		const result = await updatesOf(wsId);
		assert.ok(result.user.includes(id), `应进 updates.user：${JSON.stringify(result)}`);
		assert.ok(!result.ai.includes(id), `不该进 updates.ai：${JSON.stringify(result)}`);
	});

	it('HTTP 改备注 ⇒ 进 updates.user，不进 updates.ai', async () => {
		const created = await taskboard.createWorkspace('HTTP改卡');
		assert.equal(created.ok, true);
		if (!created.ok) return;
		const wsId = created.workspace.id;
		const template = anyTemplate();
		/*
		 * 用 `actor: 'ai'` 建卡 ⇒ `Card.unread.ai = true`（进 `updates.ai`）。
		 * 然后让**用户**标记已读 ⇒ 清掉 `unread.ai`。
		 *
		 * ⚠ 早期版本这里有一段「同一毫秒」的注意事项 —— 那是对**读游标**时代的
		 *   描述（`markSeen` 写「已有最新事件的 at」，紧接着同毫秒写入会漏判）。
		 *   现在未读是卡上的两个 bool（用户裁定「不能再用胶水代码了」），
		 *   **没有时间比较 ⇒ 那个边界不存在了**。先 AI 建卡再用户已读仍然是最直接的写法。
		 */
		const made = await taskboard.create({
			workspaceId: wsId,
			templateRef: template.ref,
			title: '待改',
			actor: 'ai',
		});
		assert.equal(made.ok, true);
		if (!made.ok) return;
		await taskboard.markSeen(wsId, made.card.id, 'user');

		const before = await updatesOf(wsId);
		assert.ok(!before.ai.includes(made.card.id), `用户已读后应移出 ai：${JSON.stringify(before)}`);

		const deps = depsOf({ defaultWorkspaceId: async () => wsId });
		const out = await call(deps, {
			method: 'PATCH',
			url: `${ROUTE_PREFIX}/api/cards/${made.card.id}`,
			body: { note: '界面写的备注' },
		});
		assert.equal(out.status, 200, out.raw);

		const result = await updatesOf(wsId);
		assert.ok(result.user.includes(made.card.id), `应进 updates.user：${JSON.stringify(result)}`);
		assert.ok(!result.ai.includes(made.card.id), `不该进 updates.ai：${JSON.stringify(result)}`);
	});

	it('GET /api/updates 返回两类清单', async () => {
		const created = await taskboard.createWorkspace('updates 端点');
		assert.equal(created.ok, true);
		if (!created.ok) return;
		const wsId = created.workspace.id;
		const template = anyTemplate();
		const made = await taskboard.create({ workspaceId: wsId, templateRef: template.ref, title: '用户的卡', actor: 'user' });
		assert.equal(made.ok, true);
		if (!made.ok) return;

		const deps = depsOf({ defaultWorkspaceId: async () => wsId });
		const out = await call(deps, { url: `${ROUTE_PREFIX}/api/updates` });
		assert.equal(out.status, 200, out.raw);
		const payload = out.json as { data: { ai: readonly string[]; user: readonly string[] } };
		assert.ok(Array.isArray(payload.data.ai));
		assert.ok(Array.isArray(payload.data.user));
		assert.ok(payload.data.user.includes(made.card.id), JSON.stringify(payload.data));
	});

	it('POST /api/cards/:id/seen 的 reader 固定 user（前端传 ai 也忽略）', async () => {
		const created = await taskboard.createWorkspace('seen 端点');
		assert.equal(created.ok, true);
		if (!created.ok) return;
		const wsId = created.workspace.id;
		const template = anyTemplate();
		const made = await taskboard.create({ workspaceId: wsId, templateRef: template.ref, title: '待已读', actor: 'user' });
		assert.equal(made.ok, true);
		if (!made.ok) return;

		/* 用户改动 ⇒ 进 updates.user。 */
		await taskboard.update(wsId, made.card.id, { note: '用户改的' }, 'user');
		let result = await updatesOf(wsId);
		assert.ok(result.user.includes(made.card.id), JSON.stringify(result));

		const deps = depsOf({ defaultWorkspaceId: async () => wsId });
		/* 前端**谎称**自己是 ai —— 应被忽略，仍按 user 标已读。 */
		const out = await call(deps, {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/cards/${made.card.id}/seen`,
			body: { reader: 'ai' },
		});
		assert.equal(out.status, 200, out.raw);

		/*
		 * `seen(reader: 'user')` 清的是 `Card.unread.ai`（「AI 改过、用户待读」，
		 * **不是** `Card.unread.user`）。
		 *
		 * ⇒ 这条 `user` 类的记录**还在**（它还等着 AI 标已读）。
		 *
		 * ⚠ 字段名方向是交叉的：名字说的是「谁改的」，不是「谁没读」。
		 */
		result = await updatesOf(wsId);
		assert.ok(
			result.user.includes(made.card.id),
			`seen(reader=user) 不该清 updates.user：${JSON.stringify(result)}`,
		);

		/* 但返回值现在带的是**标记之后的未读状态**（不再是 `at`）。 */
		const payload = out.json as { data: { unread: { ai: boolean; user: boolean } } };
		assert.equal(payload.data.unread.ai, false, '用户已读 ⇒ unread.ai 应为 false');
		assert.equal(payload.data.unread.user, true, '用户改过 ⇒ unread.user 应为 true');
	});
});

/* ────────────────────────── GET /api/events（原型期，跟 bus 一起拆） ──────────────────────────
 *
 * ⚠ 这些用例与 `test/sse.test.ts` **分工不同**：
 *   · `sse.test.ts` 测 hub 自己的账（订阅/退订/关闭）
 *   · 这里测**路由层**：鉴权先拦、method 判断、hub 未装配时 404
 *
 * ⇒ 这里用**假 hub**（记录 `open` 被调了几次），不验帧内容。
 */

/* ────────────────────────── 两条正交轴的档位 ──────────────────────────
 *
 * `GET / POST /api/permission` 读写：
 *
 * | 轴 | 取值 | 谁定 |
 * |---|---|---|
 * | `cardActionLevel` | no-claim / claim / adopt | 用户 |
 * | `toolGuardLevel` | off / manage / manage-edit | 宿主 |
 *
 * ⚠ 与旧的 `GET /api/policy-edit` **不是一件事**（那个是内存开关，已删）。
 * ⚠ 选项表来自 core（`CARD_ACTION_OPTIONS` / `TOOL_GUARD_OPTIONS`），
 *   dsh 不硬编码第二份 —— 用例直接与 core 的常量做 `deepEqual`，
 *   有一天有人在本文件抄一份表，这条会红。
 */

describe('GET / POST /api/permission', () => {
	/** 两个档位各是什么。 */
	interface PermissionData {
		readonly cardActionLevel: string;
		readonly toolGuardLevel: string;
		readonly cardActionOptions: unknown;
		readonly toolGuardOptions: unknown;
		/**
		 * 总闸：角色为 `ai` 的改卡状态操作允不允许。
		 *
		 * ⚠ 它不是第三条轴 —— 用户已定「两条正交轴」。这个开关管的是**角色**。
		 */
		readonly aiStateChangeAllowed: boolean;
	}

	it('GET 返回两个档位 + 选项表（选项就是 core 的那一张）', async () => {
		/* 共用一个 dataDir ⇒ 前一个用例写过的档位会留在库里；先复位到默认。 */
		await taskboard.setCardActionLevel('no-claim');
		await writeToolGuardLevel(store, 'off');

		const out = await call(depsOf(), { url: `${ROUTE_PREFIX}/api/permission` });
		assert.equal(out.status, 200, out.raw);

		const payload = out.json as { ok: boolean; data: PermissionData };
		assert.equal(payload.ok, true);
		assert.equal(payload.data.cardActionLevel, 'no-claim');
		assert.equal(payload.data.toolGuardLevel, 'off');
		assert.deepEqual(payload.data.cardActionOptions, CARD_ACTION_OPTIONS);
		assert.deepEqual(payload.data.toolGuardOptions, TOOL_GUARD_OPTIONS);
	});

	it('POST 改档位 ⇒ 回声新档位；随后 GET 能读到（真的落库了）', async () => {
		const out = await call(depsOf(), {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/permission`,
			body: { cardActionLevel: 'adopt', toolGuardLevel: 'manage-edit' },
		});
		assert.equal(out.status, 200, out.raw);

		const payload = out.json as { ok: boolean; data: PermissionData };
		assert.equal(payload.ok, true);
		assert.equal(payload.data.cardActionLevel, 'adopt');
		assert.equal(payload.data.toolGuardLevel, 'manage-edit');

		/* 不是只回了 body —— core 实例真的改了。 */
		assert.equal(taskboard.getCardActionLevel(), 'adopt');
		assert.equal(readToolGuardLevelOf(store), 'manage-edit');

		const again = await call(depsOf(), { url: `${ROUTE_PREFIX}/api/permission` });
		const state = (again.json as { data: PermissionData }).data;
		assert.equal(state.cardActionLevel, 'adopt');
		assert.equal(state.toolGuardLevel, 'manage-edit');
	});

	it('只给一个档位 ⇒ 另一个保持原值', async () => {
		await taskboard.setCardActionLevel('claim');
		await writeToolGuardLevel(store, 'manage');

		const out = await call(depsOf(), {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/permission`,
			body: { cardActionLevel: 'adopt' },
		});
		assert.equal(out.status, 200, out.raw);
		assert.equal(taskboard.getCardActionLevel(), 'adopt');
		assert.equal(readToolGuardLevelOf(store), 'manage', '没传的档位不该被清掉');
	});

	it('⚠ POST 非法值 ⇒ 400 + Failure 信封，且不写库', async () => {
		await taskboard.setCardActionLevel('claim');
		await writeToolGuardLevel(store, 'manage');

		const bads: readonly unknown[] = [
			{ cardActionLevel: 'nope' },
			{ toolGuardLevel: 'nope' },
			{ cardActionLevel: 123 },
			{ toolGuardLevel: true },
		];
		for (const body of bads) {
			const out = await call(depsOf(), {
				method: 'POST',
				url: `${ROUTE_PREFIX}/api/permission`,
				body,
			});
			assert.equal(out.status, 400, `应拒绝 ${JSON.stringify(body)}：${out.raw}`);
			const payload = out.json as { ok: boolean; code: string };
			assert.equal(payload.ok, false);
			assert.equal(payload.code, 'FIELD_REQUIRED');
		}

		assert.equal(taskboard.getCardActionLevel(), 'claim', '非法请求不该动档位');
		assert.equal(readToolGuardLevelOf(store), 'manage', '非法请求不该动档位');
	});

	it('空 body ⇒ 400（没有要改的档位，不静默成功）', async () => {
		const out = await call(depsOf(), {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/permission`,
			body: {},
		});
		assert.equal(out.status, 400, out.raw);
		const payload = out.json as { ok: boolean; code: string };
		assert.equal(payload.ok, false);
		assert.equal(payload.code, 'FIELD_REQUIRED');
	});

	it('方法不对 ⇒ 405，Allow 头是 GET, POST', async () => {
		const out = await call(depsOf(), { method: 'DELETE', url: `${ROUTE_PREFIX}/api/permission` });
		assert.equal(out.status, 405);
		assert.equal(out.headers.allow, 'GET, POST');
	});

	/*
	 * ── 总闸：角色为 ai 的改卡状态操作 ──
	 *
	 * 用户 `2026-11-23`：「core提供的后端里面有一个开关设置和权限。
	 * **用指令和UI可以改这个开关**。」⇒ UI 那条路就是这里。
	 *
	 * ⚠ 它不是第三条轴（用户已定「两条正交轴」）：`GET` 里多一个布尔，
	 *   `POST` 接受 `aiStateChangeAllowed`。
	 */
	it('GET 带总闸的当前值（默认 true）', async () => {
		await taskboard.setAiStateChangeAllowed(true);

		const out = await call(depsOf(), { url: `${ROUTE_PREFIX}/api/permission` });
		assert.equal(out.status, 200, out.raw);
		const payload = out.json as { ok: boolean; data: PermissionData };
		assert.equal(payload.data.aiStateChangeAllowed, true);
	});

	it('POST 改总闸 ⇒ 回声；随后 GET 读得到（真的落 core）', async () => {
		const out = await call(depsOf(), {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/permission`,
			body: { aiStateChangeAllowed: false },
		});
		assert.equal(out.status, 200, out.raw);

		const payload = out.json as { ok: boolean; data: PermissionData };
		assert.equal(payload.data.aiStateChangeAllowed, false);
		assert.equal(taskboard.getAiStateChangeAllowed(), false);

		const again = await call(depsOf(), { url: `${ROUTE_PREFIX}/api/permission` });
		assert.equal((again.json as { data: PermissionData }).data.aiStateChangeAllowed, false);

		/* 复位，别把状态带给后面的用例（共用一个 dataDir）。 */
		await taskboard.setAiStateChangeAllowed(true);
	});

	it('⚠ 总闸只认真布尔：`"false"` / `0` ⇒ 400，且不动开关', async () => {
		await taskboard.setAiStateChangeAllowed(true);

		for (const bad of ['false', 0, 1, 'true', null] as const) {
			const out = await call(depsOf(), {
				method: 'POST',
				url: `${ROUTE_PREFIX}/api/permission`,
				body: { aiStateChangeAllowed: bad },
			});
			assert.equal(out.status, 400, `应拒绝 ${JSON.stringify(bad)}：${out.raw}`);
			const payload = out.json as { ok: boolean; code: string };
			assert.equal(payload.code, 'FIELD_REQUIRED');
		}

		assert.equal(taskboard.getAiStateChangeAllowed(), true, '非法请求不该动开关');
	});
});

describe('GET /api/events', () => {
	/** 假 hub：只记录被调用的次数。 */
	function fakeHub(): {
		readonly hub: SseHub;
		readonly opened: unknown[];
		readonly closed: () => boolean;
	} {
		const opened: unknown[] = [];
		let closed = false;
		const hub: SseHub = {
			open(_req, res) {
				opened.push(res);
			},
			count: () => opened.length,
			closeAll: () => {
				closed = true;
			},
			isClosed: () => closed,
		};
		return { hub, opened, closed: () => closed };
	}

	it('鉴权拒绝 ⇒ 不调 hub.open，答 401', async () => {
		const { hub, opened } = fakeHub();
		const deps = depsOf({
			events: hub,
			connection: { requestRejection: () => 401 },
		});
		const out = await call(deps, { url: `${ROUTE_PREFIX}/api/events` });
		assert.equal(out.status, 401);
		assert.equal(opened.length, 0, '鉴权失败不该建立连接');
	});

	it('method 不对 ⇒ 405，不调 hub.open', async () => {
		const { hub, opened } = fakeHub();
		const deps = depsOf({ events: hub });
		const out = await call(deps, { method: 'POST', url: `${ROUTE_PREFIX}/api/events` });
		assert.equal(out.status, 405);
		assert.equal(out.headers.allow, 'GET');
		assert.equal(opened.length, 0);
	});

	it('hub 未装配 ⇒ 404（不是 500）', async () => {
		const deps = depsOf();
		const out = await call(deps, { url: `${ROUTE_PREFIX}/api/events` });
		assert.equal(out.status, 404, out.raw);
	});

	it('hub 已关闭 ⇒ 503（插件正在卸载）', async () => {
		const { hub } = fakeHub();
		hub.closeAll();
		const deps = depsOf({ events: hub });
		const out = await call(deps, { url: `${ROUTE_PREFIX}/api/events` });
		assert.equal(out.status, 503, out.raw);
	});

	it('正常 ⇒ 调 hub.open（路由层不写任何帧）', async () => {
		const { hub, opened } = fakeHub();
		const deps = depsOf({ events: hub });
		const out = await call(deps, { url: `${ROUTE_PREFIX}/api/events?workspace=ws1` });
		assert.equal(opened.length, 1, '应建立一条连接');
		/* 路由层**不 end()** —— response 交给 hub 长期持有。 */
		assert.equal(out.status, 200);
	});
});

/* ────────────────────────── 权限编辑开关（旧机制）应不存在 ──────────────────────────
 *
 * 用户 `2026-11-14`：「没有必要为此就让我们再开一个新的权限。」
 *
 * ⇒ 「改四档策略」不再是任务板的一个内存开关/端点。现在的形态是：
 *   · **档位**读写走 `GET/POST /api/permission`（两条正交轴，见上一节）；
 *   · **策略**由 AI 工具 `taskboard_tool_policy_*` 读写（受宿主轴 `manage-edit` 管）。
 *
 * 所以原来那两个端点连同它们的用例一起删了。这里只留一条**否定断言**，
 * 防止有人把旧端点加回来时没人发现 —— 那个机制已经被用户否掉了。
 */

describe('旧权限编辑端点应不存在', () => {
	it('GET /api/policy-edit ⇒ 404（旧机制已删）', async () => {
		const out = await call(depsOf(), { url: `${ROUTE_PREFIX}/api/policy-edit?scope=sess-1` });
		assert.equal(out.status, 404, out.raw);
	});

	it('POST /api/policy-edit/toggle ⇒ 404', async () => {
		const out = await call(depsOf(), {
			method: 'POST',
			url: `${ROUTE_PREFIX}/api/policy-edit/toggle`,
			body: { scope: 'sess-1', unlocked: true },
		});
		assert.equal(out.status, 404, out.raw);
	});
});

describe('路径与异常', () => {
	it('不认识的前缀 ⇒ 404', async () => {
		const out = await call(depsOf(), { url: '/taskboard3/other' });
		assert.equal(out.status, 404);
	});

	it('handler 内部抛错 ⇒ 500，不冒泡', async () => {
		const broken = {
			...depsOf(),
			taskboard: {
				...taskboard,
				listWorkspaces: () => {
					throw new Error('boom');
				},
			} as unknown as Taskboard,
		};
		const out = await call(broken, { url: `${ROUTE_PREFIX}/api/state` });
		assert.equal(out.status, 500);
		const payload = out.json as { ok: boolean; code: string };
		assert.equal(payload.ok, false);
		assert.equal(payload.code, 'INTERNAL_ERROR');
	});
});

/* ══════════════════════════════════════════════════════════
   完结态 ⇒ 内容不可再改（用户 2026-11-23）

   > 「处于完结态的卡，action 内容不可再改变。在 core 里面设置。
   >   并对 tool 和 dsh 指令这两处调用打错误原因」

   这条钉的是 **dsh 这一侧**：HTTP 客户端（浏览器 UI）拿到的必须是

     · 409（请求与当前状态冲突，不是参数写错）
     · `code = CARD_ENDED_IMMUTABLE`（机器可读）
     · `message` 里带卡 id + 状态中文名（人可读，界面直接展示）

   ⚠ 为什么不写在 PATCH 那个 describe 里：它同时涉及 `update` 的 content
      分支和状态机，单独一块更看得清「这是完结态规则」而不是某个端点细节。
   ══════════════════════════════════════════════════════════ */
describe('完结态：dsh 侧把原因传出去', () => {
	/* 空间名要唯一：同一个 sqlite 库在整份文件里共用（重名会 WORKSPACE_EXISTS）。 */
	let seq = 0;

	/** 造一张已完结的卡（提交 → 成功），返回空间与卡。 */
	async function endedCard(): Promise<{ wsId: string; cardId: string; ref: string } | null> {
		seq += 1;
		const created = await taskboard.createWorkspace(`完结态-${String(seq)}`);
		assert.equal(created.ok, true);
		if (!created.ok) return null;
		const wsId = created.workspace.id;
		const template = anyTemplate();
		if (template === undefined) return null;

		const made = await taskboard.create({
			workspaceId: wsId,
			templateRef: template.ref,
			title: '会被冻结的卡',
			actor: 'user',
		});
		assert.equal(made.ok, true);
		if (!made.ok) return null;

		const adopted = await taskboard.adopt(wsId, made.card.id, 'user');
		assert.equal(adopted.ok, true, adopted.ok ? '' : adopted.message);
		/* 只有「提交 / 处理中」才有人工按钮能进完结态（`transition.ts` 按钮表）。 */
		const moved = await taskboard.transition(wsId, made.card.id, TaskState.COMPLETED, 'button');
		assert.equal(moved.ok, true, moved.ok ? '' : moved.message);
		return { wsId, cardId: made.card.id, ref: template.ref };
	}

	it('PATCH content ⇒ 409 + CARD_ENDED_IMMUTABLE + 理由带 id 与状态', async () => {
		const ctx = await endedCard();
		if (ctx === null) return;

		const deps = depsOf({ defaultWorkspaceId: async () => ctx.wsId });
		const out = await call(deps, {
			method: 'PATCH',
			url: `${ROUTE_PREFIX}/api/cards/${ctx.cardId}`,
			body: { content: {} },
		});

		assert.equal(out.status, 409, out.raw);
		const payload = out.json as { ok: boolean; code: string; message: string };
		assert.equal(payload.ok, false);
		assert.equal(payload.code, 'CARD_ENDED_IMMUTABLE');
		assert.ok(payload.message.includes(ctx.cardId), `理由要带卡 id：${payload.message}`);
		assert.ok(payload.message.includes('成功'), `理由要带状态中文名：${payload.message}`);
	});

	it('PATCH 只改备注 ⇒ 仍然 200（备注不是 action 内容）', async () => {
		const ctx = await endedCard();
		if (ctx === null) return;

		const deps = depsOf({ defaultWorkspaceId: async () => ctx.wsId });
		const out = await call(deps, {
			method: 'PATCH',
			url: `${ROUTE_PREFIX}/api/cards/${ctx.cardId}`,
			body: { note: '完结之后补一条备注' },
		});

		assert.equal(out.status, 200, out.raw);
		const payload = out.json as { data: { card: { note: string } } };
		assert.equal(payload.data.card.note, '完结之后补一条备注');
	});

	it('拒绝之后卡的内容没变', async () => {
		const ctx = await endedCard();
		if (ctx === null) return;

		const before = taskboard.get(ctx.wsId, ctx.cardId);
		assert.equal(before.ok, true);
		if (!before.ok) return;

		const deps = depsOf({ defaultWorkspaceId: async () => ctx.wsId });
		await call(deps, {
			method: 'PATCH',
			url: `${ROUTE_PREFIX}/api/cards/${ctx.cardId}`,
			body: { content: {} },
		});

		const after = taskboard.get(ctx.wsId, ctx.cardId);
		assert.equal(after.ok, true);
		if (!after.ok) return;
		assert.deepEqual(after.card.sections, before.card.sections);
	});
});
