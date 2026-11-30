/**
 * 状态转移门面：`adopt` / `claim` / `release` / `transition` / `recomputeUpward` /
 * `transitionAdvice`。
 *
 * 纯搬家自 `index.ts`（无行为变化）。判定在 `@taskboard/protocol`（纯函数）、
 * 改卡在 `transition.ts`（纯函数），本层只做「读卡 → 判定 → 落库 → 沿树重算」。
 * 六个方法共享同一条流水线，所以放一起。
 */

import { ErrorCode, failure } from '@taskboard/protocol';

import { transitionAdviceOf } from '../advice.ts';
import { isUnsuccessfulDependency } from '../blocker.ts';
import { findCard } from '../card.ts';
import { adoptCard, claimCard, judgeClaim, releaseCard, transitionCard } from '../transition.ts';

import type { Taskboard } from './api.ts';
import { createBlockerOps } from './blockers.ts';
import type { BoardContext } from './context.ts';

export function createStatusApi(
	ctx: BoardContext,
): Pick<
	Taskboard,
	'adopt' | 'claim' | 'release' | 'transition' | 'recomputeUpward' | 'transitionAdvice'
> {
	const { load, persist, now, needsClaimKinds, recomputeUpward } = ctx;
	const { aiStateChangeBlocked, cardActionLevelOf } = ctx.uiPermission;
	const { ensureDependencyBlockers } = createBlockerOps(ctx);

	return {
		/* ── 状态转移（判定在 protocol，改卡在 transition.ts） ── */

		async adopt(workspaceId, cardId, actor, options) {
			const cards = load(workspaceId);
			const existing = findCard(cards, cardId);
			if (existing === undefined) {
				return failure(ErrorCode.CARD_NOT_FOUND, `编号「${cardId}」不存在。`);
			}
			if (existing.deleted) {
				return failure(ErrorCode.CARD_NOT_FOUND, `卡「${cardId}」已被删除。`);
			}

			/* 采纳会改状态 ⇒ 过总闸（`user` 点按钮不受影响）。 */
			const blocked = aiStateChangeBlocked(existing, actor, '采纳草稿');
			if (blocked !== null) return blocked;

			const result = adoptCard(existing, actor, now(), options);
			if (!result.ok) return result;

			await persist(workspaceId, result.card);
			const recomputed = await recomputeUpward(workspaceId, result.card.id);
			/*
			 * 刚变成「提交」的下游卡：依赖可能**早就**不成功了（依赖失败在前、
			 * 下游采纳在后）⇒ 这里补建阻碍，别等到第一次领取才看见问题。
			 */
			await ensureDependencyBlockers(workspaceId, [result.card.id]);
			return { ok: true, card: result.card, recomputed };
		},

		async claim(workspaceId, cardId, actor, holder) {
			const cards = load(workspaceId);
			const existing = findCard(cards, cardId);
			if (existing === undefined) {
				return failure(ErrorCode.CARD_NOT_FOUND, `编号「${cardId}」不存在。`);
			}
			if (existing.deleted) {
				return failure(ErrorCode.CARD_NOT_FOUND, `卡「${cardId}」已被删除。`);
			}

			/*
			 * 领取会把「提交」推到「处理中」⇒ 过总闸。
			 *
			 * ⚠ 用户点按钮是「代 AI 指派」，那种情况 `actor` 传 `'user'`，
			 *   总闸不管它 —— 与「限制角色为 ai 的那部分」一致。
			 */
			const blocked = aiStateChangeBlocked(existing, actor, '领取');
			if (blocked !== null) return blocked;

			/*
			 * ## claim 是**权限边界**，不是并发控制（用户 `2026-11-13`）
			 *
			 * > 一次一张要的。因为自动化下。就是工作卡给的权限。这是为了防止越狱。
			 * > 比如编写代码是没有命令行的。跑一边要另外开卡。这也是为了记录流程。
			 * > 而只能一个人领取其实没啥用。那是为了防止两个ai一起做。
			 * > 应该有任何人领取，就是进行中。然后显示有谁拿了。
			 * > 现在不限制一个卡只能被一个拿，应该就没问题了。
			 *
			 * ⇒ 三条准入由 `judgeClaim` 判（类别必须是工作 + 状态 + 配额），
			 *   一张卡可以被**多个人同时持有**。
			 *
			 * `actor` 只影响 history 记谁点的，**不影响任何判定** ——
			 * 用户点按钮是「代 AI 指派」，占的是那个 AI 的配额。
			 */
			const admission = judgeClaim(existing, cards, holder, {
				claimableKinds: needsClaimKinds(),
			});
			if (!admission.ok) {
				/*
				 * 依赖没成功 ⇒ 把「阻碍」摆出来（幂等）。这是兜底路径：正常情况
				 * 依赖转失败的那一刻已经建过了，但库里可能早就是「依赖不成功 +
				 * 下游等着」的状态（旧数据 / 依赖先失败、下游后建）。
				 */
				if (admission.reason === 'DEPENDENCY_NOT_SUCCEEDED') {
					await ensureDependencyBlockers(workspaceId, [existing.id]);
				}
				return failure(ErrorCode.CLAIM_REJECTED, admission.message, {
					detail: {
						reason: admission.reason,
						...(admission.blockers === undefined ? {} : { blockers: admission.blockers }),
					},
				});
			}

			const result = claimCard(existing, holder, actor, now());
			if (!result.ok) return result;

			await persist(workspaceId, result.card);
			const recomputed = await recomputeUpward(workspaceId, result.card.id);
			return { ok: true, card: result.card, recomputed };
		},

		async release(workspaceId, cardId, actor, holder) {
			const cards = load(workspaceId);
			const existing = findCard(cards, cardId);
			if (existing === undefined) {
				return failure(ErrorCode.CARD_NOT_FOUND, `编号「${cardId}」不存在。`);
			}
			if (existing.deleted) {
				return failure(ErrorCode.CARD_NOT_FOUND, `卡「${cardId}」已被删除。`);
			}

			/*
			 * ## ⚠ 释放**不过总闸**：AI 归还权力永远放行
			 *
			 * 裁定（lead `2026-11-28`，依据 #12 状态机设计与 #9 动机 3）：
			 * **AI 归还权力不受总闸限制：`release`（搁置回提交）对 AI 永远放行。**
			 *
			 * 理由：总闸（`aiStateChangeAllowed`）限制的是 AI **获得**权力
			 * （领取 / 采纳 / 转移）；release 是**归还** —— 拦住它会让 AI
			 * 既不能完成也不能释放，占死「一次一张」配额，违背 #9 动机 3 的意图
			 * （限制越权，不是制造死锁）。`permission.ts` 的 UI 轴注释本来就写着
			 * 「release 永远放行」（`judgeCardAction` 首行直接返回 `ALLOW`），
			 * core 的实现漏了对齐 —— 这里补上。
			 *
			 * ⚠ 只放宽「总闸对 AI 的 release」，**其它判定一条都不动**：
			 *   · 持有者校验仍在 `releaseCard`（不是持有者 ⇒ `NOT_A_HOLDER`）；
			 *   · 依赖闸 / 转移合法性 / actor 权限照旧；
			 *   · `user` / `system` 的 release 本来就不受总闸管，行为不变。
			 *
			 * ⚠ 列表里还有别人时状态不变（只移除自己那一条）——
			 *   那也不是「获得」，仍然是归还，所以同样不需要过总闸。
			 */
			const result = releaseCard(existing, holder, actor, now());
			if (!result.ok) return result;

			await persist(workspaceId, result.card);
			const recomputed = await recomputeUpward(workspaceId, result.card.id);
			return { ok: true, card: result.card, recomputed };
		},

		async transition(workspaceId, cardId, to, trigger) {
			const cards = load(workspaceId);
			const existing = findCard(cards, cardId);
			if (existing === undefined) {
				return failure(ErrorCode.CARD_NOT_FOUND, `编号「${cardId}」不存在。`);
			}
			if (existing.deleted) {
				return failure(ErrorCode.CARD_NOT_FOUND, `卡「${cardId}」已被删除。`);
			}

			/*
			 * 通用转移：`trigger === 'ai'` 就是「角色为 ai 的改卡状态」。
			 *
			 * ⚠ 这是**唯一一处**按 trigger 判总闸的地方 —— 另外两处
			 *   （adopt / claim）按 `actor`。两套入参是既有形状，
			 *   不改签名（那会波及全部调用方与测试）。
			 *
			 * ⚠ `release` **不过总闸**（AI 归还权力永远放行，见 `release`
			 *   的注释与 lead `2026-11-28` 裁定），所以它不在这两处之列 ——
			 *   转移（含 AI 想借 WORKING → SUBMITTED 绕过 release）仍然受管。
			 */
			if (trigger === 'ai') {
				const blocked = aiStateChangeBlocked(existing, 'ai', '改状态');
				if (blocked !== null) return blocked;
			}

			const result = transitionCard(existing, to, trigger, now());
			if (!result.ok) return result;

			await persist(workspaceId, result.card);
			const recomputed = await recomputeUpward(workspaceId, result.card.id);

			/*
			 * 依赖**刚刚**变成「不成功」（失败 / 取消 / 拒绝）⇒ 给每一个依赖它的
			 * 下游卡建阻碍（issue #85）。依赖变成功则不建 —— 那正是放行条件。
			 */
			if (isUnsuccessfulDependency(result.card)) {
				const dependents = load(workspaceId)
					.filter((one) =>
						one.relations.links.some(
							(link) => link.label === 'dependsOn' && link.to === result.card.id,
						),
					)
					.map((one) => one.id);
				if (dependents.length > 0) {
					await ensureDependencyBlockers(workspaceId, dependents);
				}
			}

			return { ok: true, card: result.card, recomputed };
		},

		transitionAdvice(workspaceId, cardId, holder = '') {
			const cards = load(workspaceId);
			const existing = findCard(cards, cardId);
			if (existing === undefined) {
				return failure(ErrorCode.CARD_NOT_FOUND, `编号「${cardId}」不存在。`);
			}
			if (existing.deleted) {
				return failure(ErrorCode.CARD_NOT_FOUND, `卡「${cardId}」已被删除，无法转移。`);
			}
			return transitionAdviceOf(existing, cards, {
				claimableKinds: needsClaimKinds(),
				holder,
				cardLevel: cardActionLevelOf(),
			});
		},

		/** 实现见 `board/setup.ts`（沿 `parent` 链重算 + 落库）。 */
		recomputeUpward,
	};
}
