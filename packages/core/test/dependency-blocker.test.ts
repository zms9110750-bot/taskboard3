/**
 * issue #85：领取闸「必须成功」+ 依赖不成功时自动给下游建「阻碍」。
 *
 * ## 用户原话（`2026-11-30`，讨论 #83 第 1 条）
 *
 * > 必须成功。如果不成功，让系统自动的给那个需要他成功的任务，创建一个阻碍。
 * > 也就是说不自动的把他取消或者失败，而是把他摆出来给看。
 *
 * ## 覆盖什么
 *
 * | 组 | 用例 |
 * |---|---|
 * | 闸门 | 依赖成功 ⇒ 能领；没结束 / 失败 / 取消 / 拒绝 ⇒ 领不了 |
 * | 阻碍 | 建的是 `blocker` 模板的**子卡**，含依赖标题，停在「需要授权」 |
 * | 阻碍 | 同一对（下游卡, 依赖卡）只建一张（重复 claim / 重复触发）|
 * | 阻碍 | 依赖先不成功、下游后建 ⇒ 采纳时补建（不必等到领取）|
 * | 边界 | **不自动取消 / 失败下游**（状态一动不动）|
 *
 * 全部走真 core + 内存 CardStore（L2 层：不起 HTTP / 浏览器）。
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { TaskState } from '@taskboard/protocol';

import { BLOCKER_TEMPLATE_REF, blockerOf } from '../src/blocker.ts';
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

describe('issue #85：依赖闸必须成功 + 自动建阻碍', () => {
	let tb: Taskboard;
	let clock = 1_000;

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

	/** 建一张卡（可选关系），返回编号。 */
	async function make(
		templateRef: string,
		title: string,
		relations?: { readonly parent?: string; readonly links?: readonly { label: string; to: string }[] },
	): Promise<string> {
		const result = await tb.create({
			workspaceId: WS,
			templateRef,
			title,
			...(relations === undefined ? {} : { relations }),
			actor: 'user',
		});
		assert.ok(result.ok, `建卡失败：${JSON.stringify(result)}`);
		return result.card.id;
	}

	/** 建 + 采纳（work ⇒ 提交）。 */
	async function makeSubmitted(templateRef: string, title: string): Promise<string> {
		const id = await make(templateRef, title);
		const adopted = await tb.adopt(WS, id, 'user');
		assert.ok(adopted.ok, `采纳失败：${JSON.stringify(adopted)}`);
		return id;
	}

	/** 把卡推到某个终结态（只有 user 按钮能进终结态）。 */
	async function endWith(id: string, to: TaskState): Promise<void> {
		const moved = await tb.transition(WS, id, to, 'button');
		assert.ok(moved.ok, `转移失败：${JSON.stringify(moved)}`);
	}

	/** 下游卡下面的阻碍子卡。 */
	function blockersOf(downstreamId: string) {
		return tb
			.list(WS)
			.filter((card) => card.relations.parent === downstreamId && card.template.ref === BLOCKER_TEMPLATE_REF);
	}

	/** 一张卡的依赖里，对某张卡的 `dependsOn` 边。 */
	function dependsOn(downstreamId: string) {
		const found = tb.get(WS, downstreamId);
		assert.ok(found.ok, JSON.stringify(found));
		return found.card.relations.links.filter((link) => link.label === 'dependsOn');
	}

	it('★ 依赖全部成功 ⇒ 可以领取', async () => {
		const dep = await makeSubmitted('t-work', '依赖：已经成功的活');
		await endWith(dep, TaskState.COMPLETED);

		const downstream = await make('t-work', '下游：依赖成功了', {
			links: [{ label: 'dependsOn', to: dep }],
		});
		const adopted = await tb.adopt(WS, downstream, 'user');
		assert.ok(adopted.ok, JSON.stringify(adopted));

		const claimed = await tb.claim(WS, downstream, 'ai', 'loop-ok');
		assert.ok(claimed.ok, `依赖成功时应当能领：${JSON.stringify(claimed)}`);
		assert.equal(claimed.card.status, TaskState.WORKING);
		assert.deepEqual(blockersOf(downstream), [], '依赖成功不该建阻碍');
	});

	it('★ 依赖没结束（提交）⇒ 领不了，且不建阻碍（还没「不成功」）', async () => {
		const dep = await makeSubmitted('t-work', '依赖：还在排队');
		const downstream = await make('t-work', '下游：等一张没结束的卡', {
			links: [{ label: 'dependsOn', to: dep }],
		});
		await tb.adopt(WS, downstream, 'user');

		const claimed = await tb.claim(WS, downstream, 'ai', 'loop-pending');
		assert.equal(claimed.ok, false);
		assert.equal(claimed.code, 'CLAIM_REJECTED');
		const detail = (claimed as { detail?: { reason?: string; blockers?: string[] } }).detail;
		assert.equal(detail?.reason, 'DEPENDENCY_NOT_SUCCEEDED');
		assert.deepEqual(detail?.blockers, [dep]);
		assert.deepEqual(blockersOf(downstream), [], '「还没成功」不是「不成功」⇒ 不建阻碍');
	});

	for (const [label, state] of [
		['失败', TaskState.FAILED],
		['取消', TaskState.CANCELED],
		['拒绝', TaskState.REJECTED],
	] as const) {
		it(`★ 依赖${label} ⇒ 领不了，且下游出现一张阻碍（含依赖标题）`, async () => {
			const depTitle = `依赖：${label}的活`;
			const dep = await makeSubmitted('t-work', depTitle);

			const downstream = await make('t-work', `下游：依赖${label}`, {
				links: [{ label: 'dependsOn', to: dep }],
			});
			await tb.adopt(WS, downstream, 'user');

			/* 依赖到终态但「不是成功」⇒ 系统立刻给下游建阻碍。 */
			await endWith(dep, state);

			const blockers = blockersOf(downstream);
			assert.equal(blockers.length, 1, `依赖${label}后应当有且只有一张阻碍`);

			const blocker = blockers[0];
			assert.ok(blocker !== undefined);
			assert.equal(blocker.template.ref, BLOCKER_TEMPLATE_REF);
			assert.equal(blocker.template.kind, 'record', '阻碍是「记录」类（#12）');
			assert.equal(blocker.status, TaskState.AUTH_REQUIRED, '阻碍建出来停在「需要授权」（#12）');

			/* 文案要含**依赖卡标题**（验收第 2 条）。 */
			assert.ok(blocker.title.includes(depTitle), `阻碍标题要含依赖标题：${blocker.title}`);
			const situation = blocker.sections['situation']?.payload as { value?: string } | undefined;
			const stuck = blocker.sections['stuck']?.payload as { value?: string } | undefined;
			assert.ok(situation?.value?.includes(depTitle), 'situation 要写清是哪张依赖卡');
			assert.ok(stuck?.value?.includes(depTitle), 'stuck 要写清是哪张依赖卡');

			/* 是**系统**自动建的（历史可核对），且幂等键落在 create 历史里。 */
			const mark = blockerOf(blocker);
			assert.deepEqual(mark, { downstreamId: downstream, dependencyId: dep });
			assert.equal(blocker.history[0]?.actor, 'system', '阻碍由系统建');
			assert.ok(
				blocker.history.some((entry) => entry.action === 'adopt' && entry.actor === 'system'),
				'「需要授权」是采纳出来的（草稿 → 采纳），作者是 system',
			);

			/* 下游领不了 —— 但**状态一动不动**（用户：「不自动的把他取消或者失败」）。 */
			const beforeClaim = tb.get(WS, downstream);
			assert.ok(beforeClaim.ok);
			const claimed = await tb.claim(WS, downstream, 'ai', `loop-${label}`);
			assert.equal(claimed.ok, false, '依赖不成功时不能领取');
			const detail = (claimed as { detail?: { reason?: string; blockers?: string[] } }).detail;
			assert.equal(detail?.reason, 'DEPENDENCY_NOT_SUCCEEDED');
			assert.deepEqual(detail?.blockers, [dep]);

			const afterClaim = tb.get(WS, downstream);
			assert.ok(afterClaim.ok);
			assert.equal(afterClaim.card.status, beforeClaim.card.status, '下游卡状态不应被自动改动');
			assert.equal(afterClaim.card.status, TaskState.SUBMITTED);
			assert.deepEqual(dependsOn(downstream), [{ label: 'dependsOn', to: dep }], '依赖边不该被删');
		});
	}

	it('★ 重复触发（连续 claim）⇒ 阻碍只有一张', async () => {
		const dep = await makeSubmitted('t-work', '依赖：失败一次');
		const downstream = await make('t-work', '下游：会被反复领取', {
			links: [{ label: 'dependsOn', to: dep }],
		});
		await tb.adopt(WS, downstream, 'user');
		await endWith(dep, TaskState.FAILED);

		for (let i = 0; i < 3; i += 1) {
			const attempted = await tb.claim(WS, downstream, 'ai', 'loop-idem');
			assert.equal(attempted.ok, false, `第 ${i + 1} 次 claim 应当被拒`);
		}

		assert.equal(blockersOf(downstream).length, 1, '同一对（下游卡, 依赖卡）只建一次');
	});

	it('★ 依赖先失败、下游后建 ⇒ 采纳时补建阻碍（不必等到领取）', async () => {
		const dep = await makeSubmitted('t-work', '依赖：早就失败了');
		await endWith(dep, TaskState.FAILED);

		const downstream = await make('t-work', '下游：晚建的下游', {
			links: [{ label: 'dependsOn', to: dep }],
		});
		assert.deepEqual(blockersOf(downstream), [], '草稿下游不需要阻碍');

		const adopted = await tb.adopt(WS, downstream, 'user');
		assert.ok(adopted.ok, JSON.stringify(adopted));
		assert.equal(blockersOf(downstream).length, 1, '采纳（= 排队等领取）时补建阻碍');

		const claimed = await tb.claim(WS, downstream, 'ai', 'loop-late');
		assert.equal(claimed.ok, false);
	});

	it('★ 两条依赖都不成功 ⇒ 两条阻碍（各自含自己的依赖标题），且不叠加', async () => {
		const depA = await makeSubmitted('t-work', '依赖A：失败了');
		const depB = await makeSubmitted('t-work', '依赖B：被取消了');
		const downstream = await make('t-work', '下游：依赖两个', {
			links: [
				{ label: 'dependsOn', to: depA },
				{ label: 'dependsOn', to: depB },
			],
		});
		await tb.adopt(WS, downstream, 'user');

		await endWith(depA, TaskState.FAILED);
		await endWith(depB, TaskState.CANCELED);
		await tb.claim(WS, downstream, 'ai', 'loop-two');

		const blockers = blockersOf(downstream);
		assert.equal(blockers.length, 2);
		const titles = blockers.map((one) => one.title).sort();
		assert.equal(titles.some((one) => one.includes('依赖A：失败了')), true);
		assert.equal(titles.some((one) => one.includes('依赖B：被取消了')), true);
	});

	it('★ 换一个 core 实例（同一个库）再触发 ⇒ 仍然只有一张（幂等键随卡落库）', async () => {
		/*
		 * 幂等标记写在阻碍卡自己的 create 历史里 ⇒ 换实例后照样认得出来。
		 * 若把它放在实例内存里，这条会变红。
		 */
		const store = createMemoryStore();
		const local = createTaskboard({ store, now: () => 3_000 });
		local.templates().register(makeTemplate('t-work', 'work'));

		const dep = await local.create({ workspaceId: WS, templateRef: 't-work', title: '依赖：重启前失败', actor: 'user' });
		assert.ok(dep.ok);
		await local.adopt(WS, dep.card.id, 'user');
		const down = await local.create({
			workspaceId: WS,
			templateRef: 't-work',
			title: '下游：重启前就等着',
			relations: { links: [{ label: 'dependsOn', to: dep.card.id }] },
			actor: 'user',
		});
		assert.ok(down.ok);
		await local.adopt(WS, down.card.id, 'user');
		await local.transition(WS, dep.card.id, TaskState.FAILED, 'button');
		assert.equal(
			local.list(WS).filter((card) => card.relations.parent === down.card.id).length,
			1,
			'失败的那一刻就建了一张',
		);

		/* 新实例、同一个 store。 */
		const again = createTaskboard({ store, now: () => 4_000 });
		again.templates().register(makeTemplate('t-work', 'work'));
		const claimed = await again.claim(WS, down.card.id, 'ai', 'loop-restart');
		assert.equal(claimed.ok, false);

		const blockers = again
			.list(WS)
			.filter((card) => card.relations.parent === down.card.id && card.template.ref === BLOCKER_TEMPLATE_REF);
		assert.equal(blockers.length, 1, '换实例后不该重复建');

		await local.close();
		await again.close();
	});
});
