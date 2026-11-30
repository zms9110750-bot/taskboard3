/**
 * 读门面：`list` / `get` / `search` / `updates` / `markSeen`。
 *
 * 纯搬家自 `index.ts`（无行为变化）。`markSeen` 是这里唯一的**写** ——
 * 它写的是卡上的未读标记，与读同一个视图，所以留在这簇。
 */

import { ErrorCode, failure } from '@taskboard/protocol';

import { findCard, withoutDeleted } from '../card.ts';
import { computeUpdates, markCardSeen } from '../updates.ts';

import type { Taskboard } from './api.ts';
import type { BoardContext } from './context.ts';

export function createReadApi(
	ctx: BoardContext,
): Pick<Taskboard, 'list' | 'get' | 'search' | 'updates' | 'markSeen'> {
	const { load, persist, search: runSearch } = ctx;

	return {
		/* ── 读 ── */
		list(workspaceId) {
			return withoutDeleted(load(workspaceId));
		},
		get(workspaceId, cardId) {
			const card = findCard(load(workspaceId), cardId);
			if (card === undefined) {
				return failure(ErrorCode.CARD_NOT_FOUND, `编号「${cardId}」不存在。`);
			}
			return { ok: true, card };
		},
		search(workspaceId, condition) {
			const visible = withoutDeleted(load(workspaceId));

			/*
			 * `updatedBy` 是**未读维度**。未读现在是卡上的字段 ⇒ 纯读取，
			 * 不碰存储、不需要 async。
			 */
			if (condition.updatedBy !== undefined && condition.updatedBy.length > 0) {
				const { ai, user } = computeUpdates(visible);
				const wanted = new Set<string>();
				for (const reader of condition.updatedBy) {
					if (reader === 'ai') for (const id of ai) wanted.add(id);
					if (reader === 'user') for (const id of user) wanted.add(id);
				}
				return runSearch(visible, { ...condition, updatedCardIds: [...wanted] });
			}

			return runSearch(visible, condition);
		},

		/* ── 更新计数 ── */
		async updates(workspaceId) {
			return computeUpdates(withoutDeleted(load(workspaceId)));
		},
		async markSeen(workspaceId, cardId, reader) {
			const cards = load(workspaceId);
			const result = markCardSeen(findCard(cards, cardId), cardId, reader);
			if (!result.ok) return result;

			/*
			 * 没有变化 ⇒ 不落库、不广播。
			 * 这不是优化，是语义：重复「我已经看过了」不该产生一次写事件
			 * （否则别人的「用户改过、AI 未读」角标会被无谓的事件搅动）。
			 */
			if (result.changed) await persist(workspaceId, result.card);

			return { ok: true, unread: result.card.unread };
		},
	};
}
