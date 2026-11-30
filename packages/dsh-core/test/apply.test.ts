/**
 * `apply()` 的行为测试 —— 本包此前零测试（TODO(审查) 记录过）。
 *
 * 覆盖五件事：provide 五个服务名、③ 模板贡献面含三个注册表、
 * 校验端口（`taskboard3Validation`）就是 core 实例正在用的那一份、
 * effect 注册清理（AGENTS 规则 6：import 源码 `.ts`）。
 */

import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';

import { createSqliteStore } from '@taskboard/store';

import {
	apply,
	type ApplyContext,
	BUS_SERVICE,
	CORE_SERVICE,
	DEFAULT_WORKSPACE_SERVICE,
	TEMPLATES_SERVICE,
	VALIDATION_SERVICE,
} from '../src/index.ts';

/** 每个用例打开的 store（afterEach 里关掉，避免句柄泄漏）。 */
const opened: { close?: () => Promise<void> }[] = [];

afterEach(() => {
	for (const store of opened.splice(0)) {
		void store.close?.();
	}
});

/** 一次用例的夹具：真 store + 假 provide/effect + 回读表。 */
interface Fixture {
	readonly ctx: ApplyContext;
	readonly provided: Map<string, unknown>;
	readonly effects: (() => () => void)[];
}

/** 造一个最小但真实的 ctx（真 store + 假 provide/effect）。 */
function contextOf(): Fixture {
	const store = createSqliteStore(mkdtempSync(join(tmpdir(), 'tb3-dsh-core-apply-')));
	opened.push(store as { close?: () => Promise<void> });
	const provided = new Map<string, unknown>();
	const effects: (() => () => void)[] = [];
	const ctx: ApplyContext = {
		taskboard3Store: store as never,
		provide: (name, api) => {
			provided.set(name, api);
		},
		effect: (fn) => {
			effects.push(fn);
		},
	};
	return { ctx, provided, effects };
}

test('provide 五个服务名：core / bus / templates / validation / 默认空间', () => {
	const { ctx, provided } = contextOf();
	apply(ctx);

	assert.deepEqual(
		[...provided.keys()].sort(),
		[
			BUS_SERVICE,
			CORE_SERVICE,
			DEFAULT_WORKSPACE_SERVICE,
			TEMPLATES_SERVICE,
			VALIDATION_SERVICE,
		]
			.map(String)
			.sort(),
		'服务名集合必须一致（多 provide / 少 provide 都是静默故障源）',
	);
});

test('校验端口：provide 的就是 core 实例正在用的那一份（不是另造一个缓存）', () => {
	const { ctx, provided } = contextOf();
	apply(ctx);

	const core = provided.get(CORE_SERVICE) as { validation(): unknown };
	assert.ok(core !== undefined, '② 必须提供');

	/*
	 * 两个对象必须是**同一个引用**：`provide` 的值若另造一个 `ContentSchemaCache`，
	 * 它会各自订阅注册表、各自缓存 —— 那种「第二份校验」正是端口要消灭的东西。
	 */
	assert.equal(
		provided.get(VALIDATION_SERVICE),
		core.validation(),
		'提供的校验端口必须与 taskboard.validation() 是同一份',
	);

	/* 端口形状（`@taskboard/contracts` 的 ValidationPort）：两个方法都是函数。 */
	const port = provided.get(VALIDATION_SERVICE) as { fromRaw?: unknown; validate?: unknown };
	assert.equal(typeof port.fromRaw, 'function');
	assert.equal(typeof port.validate, 'function');
});

test('③ 模板贡献面：templates / kinds / domains 三个注册表都有内置内容', () => {
	const { ctx, provided } = contextOf();
	apply(ctx);

	const face = provided.get(TEMPLATES_SERVICE) as {
		templates: { list(): readonly { ref: string }[] };
		kinds: { list(): readonly { id: string }[] };
		domains: { list(): readonly { id: string }[] };
	};
	assert.ok(face !== undefined, '③ 必须提供');
	/* 内置模板在建实例时进表。 */
	assert.ok(face.templates.list().length > 0, '内置模板应在注册表里');
	/* 内置类别（G/D/W/R）与领域同理。 */
	assert.ok(face.kinds.list().length >= 4, '内置类别（G/D/W/R）应在');
	assert.ok(face.domains.list().length >= 1, '内置领域应在');
});

test('effect 注册清理函数（apply 返回后由 Cordis 在卸载时调）', () => {
	const { ctx, effects } = contextOf();
	apply(ctx);

	assert.equal(effects.length, 1, 'apply 应注册恰好一个 effect');
	const disposer = effects[0]!();
	assert.equal(typeof disposer, 'function', 'effect 的返回值是清理函数');
});
