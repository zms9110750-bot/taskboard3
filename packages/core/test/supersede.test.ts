/**
 * issue #86：取代规则 —— 不可撤销 + 非终结态自动「取消」+ 允许链与多目标。
 *
 * ## 用户原话（`2026-11-30`，讨论 #83 第 4 条）
 *
 * > 取代不能撤销。如果不是终结态，则变为取消姿态。可以链取代。
 * > 因为本质上就是创建一个新卡，并描述了一个关系。并且取代可以同时取代多目标。
 *
 * ## 覆盖什么
 *
 * | 组 | 用例 |
 * |---|---|
 * | 取消 | 取代非终结态 ⇒ 旧卡 `取消`，历史 `actor: 'system'` + `reason: 'superseded'` |
 * | 不变 | 取代已终结态 ⇒ 状态不变、历史不追加（幂等）|
 * | 链 | A→B→C 三层链，每张被取代的都是 `取消`，边完整 |
 * | 多目标 | 一张新卡同时取代 2 张 ⇒ 两条边、两张旧卡都 `取消` |
 * | 不可撤销 | 没有解除取代的入口（core 公开面没有反函数，`update` 碰不到 relations）|
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { TaskState } from '@taskboard/protocol';

import { createTaskboard, type Taskboard } from '../src/index.ts';
import type { TemplateDef } from '../src/template/types.ts';
import { createMemoryStore } from './memory-store.ts';

/** 造一个只有一个 text 章节的模板，类别可控。 */
function makeTemplate(ref: string, kind: string): TemplateDef {
	return {
		ref,
		displayName: ref,
		kind,
		domain: '核心',
		codePrefix: 'X',
		usage: '',
		description: '',
		sections: [
			{
				id: 'body',
				label: '正文',
				hint: '',
				action: 'text',
				defaultPayload: { $type: 'text' },
			},
		],
		derives: [],
	};
}

const WS = 'w';

describe('issue #86：取代不可撤销 + 非终结态自动取消', () => {
	let tb: Taskboard;
	let clock = 10_000;

	before(() => {
		tb = createTaskboard({
			store: createMemoryStore(),
			now: () => {
				clock += 10;
				return clock;
			},
		});
		tb.templates().register(makeTemplate('t-work', 'work'));
		tb.templates().register(makeTemplate('t-goal', 'goal'));
	});

	after(async () => {
		await tb.close();
	});

	/** 建一张卡（可带取代边），返回编号。 */
	async function make(
		title: string,
		supersedes: readonly string[] = [],
		templateRef = 't-work',
	): Promise<string> {
		const result = await tb.create({
			workspaceId: WS,
			templateRef,
			title,
			...(supersedes.length === 0
				? {}
				: { relations: { links: supersedes.map((to) => ({ label: 'supersedes', to })) } }),
			actor: 'user',
		});
		assert.ok(result.ok, `建卡失败：${JSON.stringify(result)}`);
		return result.card.id;
	}

	/** 建 + 采纳（进入「提交」，即非终结态）。 */
	async function makeSubmitted(title: string): Promise<string> {
		const id = await make(title);
		const adopted = await tb.adopt(WS, id, 'user');
		assert.ok(adopted.ok, `采纳失败：${JSON.stringify(adopted)}`);
		return id;
	}

	async function read(id: string) {
		const found = await tb.get(WS, id);
		assert.ok(found.ok, JSON.stringify(found));
		return found.card;
	}

	async function endWith(id: string, to: TaskState): Promise<void> {
		const moved = await tb.transition(WS, id, to, 'button');
		assert.ok(moved.ok, `转移失败：${JSON.stringify(moved)}`);
	}

	it('★ 取代非终结态 ⇒ 旧卡变「取消」，历史是 system + 取代导致的', async () => {
		const old = await makeSubmitted('旧卡：会被取代');
		const oldBefore = await read(old);
		assert.equal(oldBefore.status, TaskState.SUBMITTED);

		const fresh = await make('新卡：取代旧卡', [old]);
		const oldAfter = await read(old);

		assert.equal(oldAfter.status, TaskState.CANCELED, '非终结态被取代 ⇒ 置「取消」');

		/* 历史：作者是 system，且看得出是取代导致的。 */
		assert.equal(oldAfter.history.length, oldBefore.history.length + 1);
		const entry = oldAfter.history.at(-1);
		assert.ok(entry !== undefined);
		assert.equal(entry.action, 'transition');
		assert.equal(entry.actor, 'system', '级联的作者是 system（不是 user / ai）');
		const detail = entry.detail as Record<string, unknown>;
		assert.equal(detail['from'], TaskState.SUBMITTED);
		assert.equal(detail['to'], TaskState.CANCELED);
		assert.equal(detail['reason'], 'superseded');
		assert.equal(detail['supersededBy'], fresh);

		/* 新卡：边 + 一条取代历史（UI 的 history 面板认识 `supersede`）。 */
		const newCard = await read(fresh);
		assert.deepEqual(newCard.relations.links, [{ label: 'supersedes', to: old }]);
		const supersedeEntry = newCard.history.find((one) => one.action === 'supersede');
		assert.ok(supersedeEntry !== undefined, '新卡历史里要有取代事件');
		assert.equal(supersedeEntry.actor, 'user');
		assert.deepEqual(supersedeEntry.detail, { superseded: old });
	});

	it('★ 取代会清空旧卡持有者（终结后不占「一次一张」配额）', async () => {
		const old = await makeSubmitted('旧卡：已经被人领了');
		const claimed = await tb.claim(WS, old, 'ai', 'loop-super-holder');
		assert.ok(claimed.ok, JSON.stringify(claimed));
		assert.equal(claimed.card.holders.length, 1);

		await make('新卡：取代正在做的旧卡', [old]);
		const oldAfter = await read(old);
		assert.equal(oldAfter.status, TaskState.CANCELED);
		assert.deepEqual(oldAfter.holders, [], '终结态不挂持有者');
	});

	it('★ 取代已终结态 ⇒ 状态不变、历史不追加（幂等）', async () => {
		const old = await makeSubmitted('旧卡：已经成功');
		await endWith(old, TaskState.COMPLETED);
		const before = await read(old);
		assert.equal(before.status, TaskState.COMPLETED);

		const fresh = await make('新卡：取代一张已成功的卡', [old]);
		const after = await read(old);

		assert.equal(after.status, TaskState.COMPLETED, '终结态保持不变');
		assert.equal(after.history.length, before.history.length, '不该重复写历史');

		/* 边仍然建立（取代是一张卡 + 一条关系，与旧卡状态无关）。 */
		const newCard = await read(fresh);
		assert.deepEqual(newCard.relations.links, [{ label: 'supersedes', to: old }]);
	});

	it('★ 已「取消」的卡再被取代 ⇒ 不重复写（幂等）', async () => {
		const old = await makeSubmitted('旧卡：先被取消');
		await endWith(old, TaskState.CANCELED);
		const before = await read(old);

		await make('新卡：取代一张已取消的卡', [old]);
		const after = await read(old);

		assert.equal(after.status, TaskState.CANCELED);
		assert.equal(after.history.length, before.history.length, '已是取消 ⇒ 不再写一遍');
	});

	it('★ 链式取代 3 层 ⇒ 前两张都是「取消」，边完整', async () => {
		const first = await makeSubmitted('第一代');
		const second = await make('第二代', [first]);
		const adoptedSecond = await tb.adopt(WS, second, 'user');
		assert.ok(adoptedSecond.ok, JSON.stringify(adoptedSecond));
		const third = await make('第三代', [second]);
		const adoptedThird = await tb.adopt(WS, third, 'user');
		assert.ok(adoptedThird.ok, JSON.stringify(adoptedThird));

		assert.equal((await read(first)).status, TaskState.CANCELED, '第一代被第二代取代');
		assert.equal((await read(second)).status, TaskState.CANCELED, '第二代被第三代取代');
		assert.equal((await read(third)).status, TaskState.SUBMITTED, '第三代还活着');

		/* 边完整：second → first、third → second。 */
		assert.deepEqual((await read(second)).relations.links, [{ label: 'supersedes', to: first }]);
		assert.deepEqual((await read(third)).relations.links, [{ label: 'supersedes', to: second }]);
	});

	it('★ 一卡取代 2 张 ⇒ 两条边、两张旧卡都「取消」', async () => {
		const left = await makeSubmitted('被取代的 A');
		const right = await makeSubmitted('被取代的 B');

		const fresh = await make('同时取代 A 和 B', [left, right]);

		assert.equal((await read(left)).status, TaskState.CANCELED);
		assert.equal((await read(right)).status, TaskState.CANCELED);

		const newCard = await read(fresh);
		assert.deepEqual(newCard.relations.links, [
			{ label: 'supersedes', to: left },
			{ label: 'supersedes', to: right },
		]);
		const entries = newCard.history.filter((one) => one.action === 'supersede');
		assert.equal(entries.length, 2, '两个目标各记一条取代历史');
		assert.deepEqual(
			entries.map((one) => (one.detail as { superseded?: string }).superseded),
			[left, right],
		);
	});

	it('★ 取代不可撤销：core 公开面没有解除入口，update 也碰不到 relations', async () => {
		const old = await makeSubmitted('不可撤销的旧卡');
		const fresh = await make('不可撤销的新卡', [old]);

		/* ① 公开面没有「解除 / 删除关系」的方法。 */
		const surface = tb as unknown as Record<string, unknown>;
		const suspicious = Object.keys(surface).filter((name) =>
			/^(unrelate|unlink|detach|unsupersede|removeRelation|removeLink|undo)/iu.test(name),
		);
		assert.deepEqual(suspicious, [], '不许有「解除取代」的入口（用户：取代不能撤销）');

		/* ② `update` 只改标题 / 备注 / 内容，改不动 relations。 */
		const updated = await tb.update(WS, fresh, { title: '不可撤销的新卡（改名）' }, 'user');
		assert.ok(updated.ok, JSON.stringify(updated));
		assert.deepEqual(updated.card.relations.links, [{ label: 'supersedes', to: old }], '取代边不该能改');
		assert.equal((await read(old)).status, TaskState.CANCELED, '旧卡仍是取消（不可撤销）');
	});

	it('★ 链上「取消」是级联写的，不是人点的：actor 全是 system', async () => {
		const first = await makeSubmitted('系统级联-1');
		const second = await make('系统级联-2', [first]);
		await tb.adopt(WS, second, 'user');

		const entries = (await read(first)).history.filter((one) => one.action === 'transition');
		assert.equal(entries.length, 1);
		assert.equal(entries[0]?.actor, 'system');
	});
});
