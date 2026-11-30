/**
 * 校验端口（issue #6 第 3 项 / 讨论 #8 §5）—— **端口真的被用上了**。
 *
 * ## 这一组用例在钉什么
 *
 * 端口本身只是类型；「有没有接线」编译期看不出来（一个 `options.validation`
 * 读都不读的实现也能编译通过）。所以这里钉三件事：
 *
 * 1. **不注入 ⇒ 回落 core 的默认实现**，且建卡行为与以前一致（模板默认值照填）。
 * 2. **注入 ⇒ core 的调用点走注入的实现**：`create()` 校验内容时调用它、
 *    `validation()` 返回的就是它。
 * 3. **注入 ⇒ 内置模板的「定义校验」也走它**（`template/loader.ts` 的 `fromRaw`
 *    那半条链），否则「模板定义校验」会有两套规则。
 *
 * ⚠ 第 2 条故意让假端口返回**空 payloads**：默认实现会按模板默认值填章节，
 *   假端口不填 ⇒ 「卡上没有章节」正好证明**没走默认实现**。只断言「被调用过」
 *   证明不了这一点（默认实现也可能被绕路调用）。
 */

import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

import { createTaskboard, type Taskboard, type TaskboardValidation } from '../src/index.ts';
import { fromRaw } from '../src/template/loader.ts';
import type { TemplateDef } from '../src/template/types.ts';
import { createMemoryStore } from './memory-store.ts';

/** 一次端口调用的记录。 */
interface Call {
	readonly method: 'fromRaw' | 'validate';
	readonly ref: string;
}

/** 假端口：记录调用，`fromRaw` 委托给 core 真解析器，`validate` 一律放行（空 payloads）。 */
function spyPort(calls: Call[]): TaskboardValidation {
	return {
		fromRaw(ref: string, raw: unknown) {
			calls.push({ method: 'fromRaw', ref });
			return fromRaw(ref, raw);
		},
		validate(ref: string) {
			calls.push({ method: 'validate', ref });
			return { ok: true, payloads: new Map<string, unknown>(), keys: new Map<string, string>() };
		},
	};
}

/** 一个最小可用模板：一个章节（action = text）。 */
function makeTemplate(): TemplateDef {
	return {
		ref: 'demo',
		displayName: '演示模板',
		kind: 'work',
		domain: '核心',
		codePrefix: 'D',
		usage: '',
		description: '',
		sections: [
			{
				id: 'what',
				label: '要做什么',
				hint: '',
				action: 'text',
				defaultPayload: { $type: 'text' },
			},
		],
		derives: [],
	};
}

describe('校验端口：DI 化 + 默认实现回落', () => {
	let tb: Taskboard | undefined;

	afterEach(async () => {
		await tb?.close();
		tb = undefined;
	});

	it('不注入 ⇒ 回落 core 默认实现，建卡照常填模板默认值（行为不变）', async () => {
		tb = createTaskboard({ store: createMemoryStore(), now: () => 1_000, builtinTemplates: false });
		tb.templates().register(makeTemplate());

		/* 端口形状：两个方法都在（缺一个就该是编译错误，这里再运行期确认一次）。 */
		const port = tb.validation();
		assert.equal(typeof port.fromRaw, 'function');
		assert.equal(typeof port.validate, 'function');

		const ws = await tb.createWorkspace('测试');
		assert.ok('workspace' in ws, '建空间应当成功');

		const created = await tb.create({
			workspaceId: ws.workspace.id,
			templateRef: 'demo',
			title: '默认实现建卡',
			actor: 'user',
		});
		assert.ok(created.ok, `建卡应当成功，实际：${JSON.stringify(created)}`);
		assert.ok(
			created.card.sections['what'],
			'默认实现应当把模板默认 payload 填进章节（这是改造前的行为）',
		);
	});

	it('注入 ⇒ validation() 返回注入那份，且建卡的内容校验走它（空 payloads ⇒ 卡上没有章节）', async () => {
		const calls: Call[] = [];
		const spy = spyPort(calls);
		tb = createTaskboard({
			store: createMemoryStore(),
			now: () => 1_000,
			builtinTemplates: false,
			validation: spy,
		});
		tb.templates().register(makeTemplate());

		/* 同一份引用 —— 不是 core 又包了一层。 */
		assert.equal(tb.validation(), spy, 'validation() 必须返回注入的那个对象');

		const ws = await tb.createWorkspace('测试');
		assert.ok('workspace' in ws);

		const created = await tb.create({
			workspaceId: ws.workspace.id,
			templateRef: 'demo',
			title: '注入实现建卡',
			actor: 'user',
		});
		assert.ok(created.ok, `注入端口放行后建卡应当成功，实际：${JSON.stringify(created)}`);

		assert.deepEqual(
			calls,
			[{ method: 'validate', ref: 'demo' }],
			'建卡时的内容校验必须调用注入端口的 validate',
		);
		assert.deepEqual(
			created.card.sections,
			{},
			'注入的 validate 返回空 payloads ⇒ 卡上不该有章节（有就说明偷偷用了默认实现）',
		);
	});

	it('注入 ⇒ 内置模板的「定义校验」也走注入的 fromRaw（不是 loader 直连）', () => {
		const calls: Call[] = [];
		const spy = spyPort(calls);
		tb = createTaskboard({ store: createMemoryStore(), validation: spy });

		const refs = calls.filter((one) => one.method === 'fromRaw').map((one) => one.ref);
		assert.ok(refs.length > 0, '内置模板应当经过注入端口的 fromRaw');
		assert.ok(
			refs.includes('userNeed'),
			`内置模板定义必须走端口，实际经过：${refs.join('、') || '（无）'}`,
		);
		assert.ok(tb.listTemplates().length > 0, '定义校验放行后模板应已注册');
	});
});
