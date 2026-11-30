/**
 * 依赖不成功 ⇒ 自动建「阻碍」卡（issue #85）。
 *
 * 纯搬家自 `index.ts`（无行为变化）。三条触发时机（转移进失败 / 采纳下游 / 领取被闸）
 * 都过同一份幂等判定，所以建卡那一份实现与幂等判定放在一起。
 *
 * ⚠ 建不出来时**跳过，不抛** —— 自动建阻碍是状态转移的附带动作，不能因为它失败
 *   把主操作弄成失败（理由见下面 `createDependencyBlocker` 的注释）。
 */

import { DRAFT } from '@taskboard/protocol';

import {
	BLOCKER_TEMPLATE_REF,
	dependencyBlockerContent,
	dependencyBlockerTitle,
	existingDependencyBlockersOf,
	unsuccessfulDependenciesOf,
} from '../blocker.ts';
import { findCard, isEndedCard, type Card, type CardId, type WorkspaceId } from '../card.ts';
import { buildCard } from '../create.ts';
import { adoptCard } from '../transition.ts';

import type { BoardContext } from './context.ts';

/** 本簇的两个入口：建一张 / 补齐一批（幂等）。 */
export interface BlockerOps {
	readonly createDependencyBlocker: (
		workspaceId: WorkspaceId,
		downstream: Card,
		dependency: Card,
	) => Promise<Card | null>;
	readonly ensureDependencyBlockers: (
		workspaceId: WorkspaceId,
		downstreamIds: readonly CardId[],
	) => Promise<readonly Card[]>;
}

export function createBlockerOps(ctx: BoardContext): BlockerOps {
	const { load, persist, now, templates, kinds, validation, needsClaimKinds } = ctx;

	/* ────────────────────── 依赖不成功 ⇒ 自动建阻碍（issue #85） ────────────────────── */

	/**
	 * 给下游卡建**一张**依赖阻碍（不判幂等 —— 调用方先用
	 * `existingDependencyBlockersOf` 查过）。
	 *
	 * ## 为什么用 `buildCard` + `adoptCard`，而不是调本对象的 `create`
	 *
	 * · `create` 会再触发一遍「建卡后的副作用」（取代级联等），而阻碍本身不该
	 *   引发那些；
	 * · `adoptCard` 是**唯一**把草稿推到采纳目标状态的实现（`record` ⇒ 需要授权，
	 *   见 issue #12）—— 这里不另写一份 `kind → 状态`；
	 * · 副作用仍然全走 `persist` 这一个收口（广播 / 落库）。
	 *
	 * ## 建不出来时**跳过，不抛**
	 *
	 * 模板被卸载 / 类别没注册 / 校验端口不认 —— 这些是装配问题。自动建阻碍是
	 * 状态转移的**附带动作**，不能因为它失败把依赖转移 / 领取这些主操作弄成失败。
	 * 代价是问题只留在闸门文案里（`DEPENDENCY_NOT_SUCCEEDED` 的 message 已说明）。
	 *
	 * @returns 建出来的阻碍卡；建不出来返回 `null`
	 */
	const createDependencyBlocker = async (
		workspaceId: WorkspaceId,
		downstream: Card,
		dependency: Card,
	): Promise<Card | null> => {
		const cards = load(workspaceId);

		const built = buildCard(
			{
				workspaceId,
				templateRef: BLOCKER_TEMPLATE_REF,
				title: dependencyBlockerTitle(dependency),
				content: dependencyBlockerContent(downstream, dependency),
				/* 子卡：挂在**等着它的下游卡**下面（`parent`，不是关系边）。 */
				relations: { parent: downstream.id },
				origin: 'blocker',
				blockerOf: { downstreamId: downstream.id, dependencyId: dependency.id },
				actor: 'system',
			},
			{
				templates,
				kinds,
				validation,
				usedIds: cards.map((card) => card.id),
				cards,
				now: now(),
			},
		);
		if (!built.ok) return null;

		/* 按 #12：「阻碍也是」建出来停在「需要授权」⇒ 草稿 → 采纳。 */
		const adopted = adoptCard(built.card, 'system', now());
		if (!adopted.ok) return null;

		await persist(workspaceId, adopted.card);
		return adopted.card;
	};

	/**
	 * 把这些下游卡的「依赖不成功」阻碍补齐 —— **幂等**（同一对下游卡 + 依赖卡只建一次）。
	 *
	 * ## 什么时候调（三条）
	 *
	 * | 时机 | 为什么 |
	 * |---|---|
	 * | `transition` 进失败 / 取消 / 拒绝 | 依赖**刚刚**不成功 ⇒ 立刻把问题摆出来 |
	 * | `adopt` 下游卡 | 下游刚变成「提交」（等着被领）⇒ 依赖可能早就失败了 |
	 * | `claim` 被依赖闸拒绝 | 兜底：库里已有「依赖不成功 + 下游存在」但还没建过 |
	 *
	 * 三条都过同一份幂等判定，重复触发不会叠加。
	 *
	 * ## 只给「需要领取」的卡建
	 *
	 * 依赖闸只作用于领取（`judgeClaim`）；目标 / 设计 / 记录的依赖不挡任何动作。
	 * ⇒ 给它们建阻碍只是噪音。草稿 / 终结态的下游也不在等待，同样跳过。
	 * （待定：用户若要求「所有依赖不成功都摆出来」，把这里的 `claimable` 过滤去掉即可。）
	 *
	 * ## ⚠ 建完**不重算父卡**
	 *
	 * 阻碍是 `record` 且停在「需要授权」；若调 `recomputeUpward`，按 `#12` 的
	 * 「子任务有需要授权 ⇒ 父卡转需要授权」，下游卡会被推离「提交」——
	 * 那会让 `judgeClaim` 先报 `NOT_SUBMITTED`，反而看不出真正原因是依赖没成功。
	 * 用户要的是「摆出来给看」，不是「把下游搬走」。⇒ 下游状态**一动不动**。
	 */
	const ensureDependencyBlockers = async (
		workspaceId: WorkspaceId,
		downstreamIds: readonly CardId[],
	): Promise<readonly Card[]> => {
		const created: Card[] = [];
		if (templates.get(BLOCKER_TEMPLATE_REF) === undefined) return created;

		const claimable = needsClaimKinds();

		for (const downstreamId of downstreamIds) {
			/* 每次重新 load：上一轮刚建的阻碍要能在这一轮的「已有」里被看见。 */
			const cards = load(workspaceId);
			const downstream = findCard(cards, downstreamId);
			if (downstream === undefined || downstream.deleted) continue;
			if (!claimable.has(downstream.template.kind)) continue;
			if (downstream.status === DRAFT || isEndedCard(downstream)) continue;

			const pending = unsuccessfulDependenciesOf(downstream, cards);
			if (pending.length === 0) continue;

			const existing = existingDependencyBlockersOf(cards, downstream.id);
			for (const dependency of pending) {
				if (existing.has(dependency.id)) continue;
				const blocker = await createDependencyBlocker(workspaceId, downstream, dependency);
				if (blocker !== null) created.push(blocker);
			}
		}

		return created;
	};

	return { createDependencyBlocker, ensureDependencyBlockers };
}
