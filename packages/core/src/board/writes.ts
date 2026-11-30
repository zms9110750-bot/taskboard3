/**
 * 写门面：`create` / `update` / `replaceContentAt` / `remove`。
 *
 * 纯搬家自 `index.ts`（无行为变化）。这一簇的共同点：**它们都碰卡的内容或墓碑**，
 * 所以「完结态不许改内容」「空模板的 sections 映射」「取代级联」都在这里一起变。
 *
 * TODO(审查) 不能就地修的两项（拆分前就在 `index.ts` 顶部）：
 *  · `test/memory-store.ts` 的 `save` 只存对象引用（真 SQLite 会序列化）⇒ 可能出现假绿；建议 save 时 `structuredClone`。
 *  · 测试缺「空模板 update / replaceContentAt 后内容仍在」用例 ⇒ 下面那两处内容抹除 bug 无回归守卫，需补测试（需用户/测试负责人决定）。
 */

import { DRAFT, ErrorCode, TaskState, failure, labelOf, type Actor, type Failure } from '@taskboard/protocol';

import {
	findCard,
	isEndedCard,
	withHistory,
	type Card,
	type CardId,
	type CardSection,
	type WorkspaceId,
} from '../card.ts';
import { contentOfCard, parseContentPointer, replaceInContent } from '../content-path.ts';
import { buildCard, type CreateInput, type CreateResult } from '../create.ts';

import type { Taskboard } from './api.ts';
import type { BoardContext } from './context.ts';

/**
 * 把内容路径的首段从「章节 label」归一成「章节 id」。
 *
 * 为什么需要：模型从 `taskboard_definitions` 的模板定义里看到的是
 * `{ id, label }` 两个键；写路径时很可能用 label（人能读的那个）。
 * 卡上存的是 `sections[sectionId]`，所以首段命中 label 时换回 id。
 * 已经是 id 的路径**原样返回**（优先级：id > label，避免歧义）。
 */
function normalizeContentPath(card: Card, segments: readonly string[]): readonly string[] {
	const first = segments[0];
	if (first === undefined) return segments;
	if (card.sections[first] !== undefined) return segments;
	for (const [sectionId, section] of Object.entries(card.sections)) {
		if (section.label === first) return [sectionId, ...segments.slice(1)];
	}
	return segments;
}

/**
 * 完结态的卡**不许改内容** —— 统一拒绝理由。
 *
 * 用户 `2026-11-23`：
 * > 「还有一个权限设置。处于完结态的卡，action 内容不可再改变。在 core 里面设置。
 * >   并对 tool 和 dsh 指令这两处调用打错误原因」
 *
 * ## 为什么理由里要带 id + 状态
 *
 * 「打错误原因」的判据是**调用方能据此决定下一步**：只回一句
 * 「不允许修改」时，AI 只能重试或放弃；带上「哪张卡 / 哪个状态」，它才能
 * 判断是该换一张卡、还是该先转移状态。
 *
 * ## 为什么在 core 判、不在工具层判
 *
 * 改内容的入口不止一条（`update` 的 `content` 分支、`replaceContentAt`、
 * 以及将来的命令 / 导入）。**在 core 的写方法里判 ⇒ 所有入口天然都拦**；
 * 在每条上层各写一遍，漏一条就等于没拦，而且漏了不会报错。
 */
function endedImmutable(card: Card): Failure {
	return failure(
		ErrorCode.CARD_ENDED_IMMUTABLE,
		`卡「${card.id}」已处于「${labelOf(card.status)}」状态（完结态），action 内容不可再修改。`,
	);
}

export function createWriteApi(
	ctx: BoardContext,
): Pick<Taskboard, 'create' | 'update' | 'replaceContentAt' | 'remove'> {
	const { load, persist, now, recomputeUpward, templates, kinds, validation } = ctx;

	/* ────────────────────── 取代级联（issue #86） ────────────────────── */

	/**
	 * 把被取代的卡里**非终结态**的那些置「取消」（幂等：已终结的不再写）。
	 *
	 * 用户 `2026-11-30`：
	 * > 取代不能撤销。如果不是终结态，则变为取消姿态。可以链取代。
	 * > 因为本质上就是创建一个新卡，并描述了一个关系。并且取代可以同时取代多目标。
	 *
	 * ## 三条实现约束
	 *
	 * ① **作者是 `system`**：状态变化是取代的**级联**，不是人 / AI 直接改的
	 *    （与 `recompute` 同一口径，用户 `2026-11-23`「改卡状态的角色还有一个系统」）。
	 * ② **历史 detail 记 `reason: 'superseded'` + `supersededBy`** —— 这是
	 *    「历史里能看出是取代导致的」的落地（`action` 仍是 `transition`，
	 *    UI 的 history 面板照常渲染成一句状态变化，不会因为多一个 action 而空白）。
	 * ③ **清空 `holders`**：卡已终结，持有者不能继续占「一次一张」配额
	 *    （与 `transitionCard` 进终结态时同一条理由）。
	 *
	 * ## 为什么在 `create` 里调（先建新卡，再置旧卡）
	 *
	 * 「本质上是创建一个新卡，并描述了一个关系」⇒ 新卡 + 边是**主操作**，
	 * 旧卡的状态是**从属结果**。先落新卡：万一中途失败，关系边仍然在，
	 * 被取代的旧卡最多是「还没被置取消」—— 比「旧卡没了、新卡没建成」好收拾。
	 *
	 * ⚠ 级联**不做撤销入口**（用户：「取代不能撤销」）—— 这里也不提供反函数。
	 */
	const cancelSuperseded = async (
		workspaceId: WorkspaceId,
		newCardId: CardId,
		targetIds: readonly CardId[],
	): Promise<readonly Card[]> => {
		const changed: Card[] = [];

		for (const targetId of targetIds) {
			const cards = load(workspaceId);
			const target = findCard(cards, targetId);
			if (target === undefined || target.deleted) continue;
			/* 「如果不是终结态」⇒ 终结态保持不变（成功 / 失败 / 取消 / 拒绝都不动）。 */
			if (isEndedCard(target)) continue;

			const at = now();
			const cancelled = withHistory(
				{ ...target, status: TaskState.CANCELED, holders: [] },
				{
					at,
					action: 'transition',
					actor: 'system',
					detail: {
						from: target.status,
						to: TaskState.CANCELED,
						reason: 'superseded',
						supersededBy: newCardId,
					},
				},
			);
			await persist(workspaceId, cancelled);
			changed.push(cancelled);
			/* 状态变了 ⇒ 父卡要跟着重算（与 `transition` 同一条规则）。 */
			await recomputeUpward(workspaceId, cancelled.id);
		}

		return changed;
	};

	return {
		/* ── 写 ── */
		async create(input) {
			const cards = load(input.workspaceId);
			const usedIds = cards.map((card) => card.id);

			const built = buildCard(input, {
				templates,
				kinds,
				validation,
				usedIds,
				cards,
				now: now(),
			});
			if (!built.ok) return built;

			/*
			 * 取代（issue #86）：先落新卡 + 关系边，再把被取代的**非终态**卡置「取消」。
			 * 新卡的历史里补一条 `supersede` —— UI 的 history 面板已经认这个 action
			 * （`dsh-client/src/pure/card-detail.ts` 的 `case 'supersede'`）。
			 * 这一步是**不可撤销**的：没有「解除取代」的入口（也没有反函数）。
			 */
			const supersededIds = built.card.relations.links
				.filter((link) => link.label === 'supersedes')
				.map((link) => link.to);

			let card = built.card;
			if (supersededIds.length > 0) {
				const at = now();
				for (const targetId of supersededIds) {
					card = withHistory(card, {
						at,
						action: 'supersede',
						actor: input.actor,
						detail: { superseded: targetId },
					});
				}
			}

			await persist(input.workspaceId, card);
			if (supersededIds.length > 0) {
				await cancelSuperseded(input.workspaceId, card.id, supersededIds);
			}

			return {
				ok: true,
				card,
				...(built.warnings === undefined ? {} : { warnings: built.warnings }),
			};
		},

		async update(workspaceId, cardId, patch, actor: Actor = 'user') {
			// TODO(审查): `actor` 默认 'user' 与 create.ts 里用户 2026-11-22「必须明确填写」的裁定冲突（本方法上方注释也反对默认值）⇒ 去默认值改必填可让漏传编译失败，需跨包调用方确认。
			const cards = load(workspaceId);
			const existing = findCard(cards, cardId);
			if (existing === undefined) {
				return failure(ErrorCode.CARD_NOT_FOUND, `编号「${cardId}」不存在。`);
			}
			if (existing.deleted) {
				return failure(ErrorCode.CARD_NOT_FOUND, `卡「${cardId}」已被删除。`);
			}

			/*
			 * 完结态 ⇒ **内容**不可再改（用户 2026-11-23）。
			 *
			 * ⚠ 只拦 `content` 这一个字段：
			 *   · `title` 有自己的规则（只在草稿期可改，工具层 `update-note.ts` 判）；
			 *   · `note` 是备注，不是 action 内容，不受完结态限制；
			 *   · 状态转移也不在这里 —— 那是 `transition()`，完结态下仍有合法转移
			 *     （用户没说要冻结状态机）。
			 */
			if (patch.content !== undefined && isEndedCard(existing)) return endedImmutable(existing);

			const title = patch.title === undefined ? existing.title : patch.title.trim();
			if (title === '') {
				return failure(ErrorCode.FIELD_REQUIRED, '卡标题不能为空。', {
					issues: [{ path: '/title', message: '必填' }],
				});
			}

			let sections: Record<string, CardSection> = { ...existing.sections };
			if (patch.content !== undefined) {
				// TODO(审查): 空模板时 `sections = {}` 后只遍历 template.sections（0 个）⇒ 已验证内容被整段抹掉却返回 ok；按 create.ts 的空模板分支补映射，可直接改（需补测试）。
				const validated = validation.validate(existing.template.ref, patch.content);
				if (!validated.ok) return validated;
				sections = {};
				const template = templates.get(existing.template.ref);
				if (template !== undefined) {
					for (const section of template.sections) {
						const payload = validated.payloads.get(section.id);
						if (payload === undefined) continue;
						sections[section.id] = { label: section.label, payload };
					}
				}
			}

			const at = now();
			/*
			 * ⚠ **不直接写 `history:`** —— 那会绕过 `withHistory` 里的 `unread` 维护，
			 * 让未读标记漂掉（不报错，只表现为角标偶尔不对）。
			 */
			const next = withHistory(
				{ ...existing, title, sections, note: patch.note ?? existing.note },
				{ at, action: 'update', actor },
			);
			await persist(workspaceId, next);
			return { ok: true, card: next };
		},

		async replaceContentAt(workspaceId, cardId, pointer, value, actor: Actor = 'user') {
			// TODO(审查): `actor` 默认 'user' 同 update ⇒ 与「必须明确填写」的裁定冲突，去默认值可让漏传编译失败，需跨包调用方确认。
			const cards = load(workspaceId);
			const existing = findCard(cards, cardId);
			if (existing === undefined) {
				return failure(ErrorCode.CARD_NOT_FOUND, `编号「${cardId}」不存在。`);
			}
			if (existing.deleted) {
				return failure(ErrorCode.CARD_NOT_FOUND, `卡「${cardId}」已被删除。`);
			}

			/*
			 * 完结态 ⇒ 内容不可再改（用户 2026-11-23）。
			 *
			 * 这是**唯一能写内容**的按路径入口，所以必须在这里拦：
			 * 放在工具层拦的话，`dsh` 的 PATCH 路由、将来的导入器都会绕过去。
			 */
			if (isEndedCard(existing)) return endedImmutable(existing);

			/* ── 1. 解析路径（JSON Pointer；允许省略开头 `/`） ── */
			const parsed = parseContentPointer(pointer);
			if (!parsed.ok) {
				return failure(ErrorCode.FIELD_REQUIRED, parsed.message, {
					issues: [{ path: '/path', message: '不是合法的 JSON 路径' }],
				});
			}

			/* ── 2. 首段允许用章节 label（模型从定义里拿到的是 label；卡上存的是 id） ── */
			const segments = normalizeContentPath(existing, parsed.segments);

			/* ── 3. 在「模板内 JSON」上做替换 ── */
			const current = contentOfCard(existing);
			const replaced = replaceInContent(current, segments, value);
			if (!replaced.ok) {
				return failure(ErrorCode.CONTENT_INVALID, replaced.message, {
					issues: [{ path: '/path', message: '路径指向的位置不可替换' }],
				});
			}

			/* ── 4. 整份内容重新过模板校验（替换语义下这是唯一的安全网） ── */
			const validated = validation.validate(existing.template.ref, replaced.next);
			if (!validated.ok) return validated;

			const sections: Record<string, CardSection> = {};
			const template = templates.get(existing.template.ref);
			// TODO(审查): 同 update 的空模板问题——这里只遍历 template.sections（0 个）⇒ 按路径改完的内容被整段丢弃；按 create.ts 的空模板分支补映射，可直接改（需补测试）。
			if (template !== undefined) {
				for (const section of template.sections) {
					const payload = validated.payloads.get(section.id);
					if (payload === undefined) continue;
					sections[section.id] = { label: section.label, payload };
				}
			}

			const at = now();
			/* 同 `update`：走 `withHistory` 这条唯一 funnel，不手写 history/unread。 */
			const next = withHistory({ ...existing, sections }, { at, action: 'update', actor });
			await persist(workspaceId, next);

			return { ok: true, card: next, content: contentOfCard(next) };
		},

		async remove(workspaceId, cardId, actor: Actor = 'user') {
			// TODO(审查): `actor` 默认 'user' 同上 ⇒ 与「必须明确填写」的裁定冲突，去默认值可让漏传编译失败，需跨包调用方确认。
			const cards = load(workspaceId);
			const existing = findCard(cards, cardId);
			if (existing === undefined) {
				return failure(ErrorCode.CARD_NOT_FOUND, `编号「${cardId}」不存在。`);
			}
			if (existing.deleted) {
				return failure(ErrorCode.CARD_NOT_FOUND, `卡「${cardId}」已经删除了。`);
			}
			/* 用户：「墓碑只有草稿才能进去。」 */
			if (existing.status !== DRAFT) {
				return failure(ErrorCode.TRANSITION_REJECTED, '只有草稿能删除；已采纳的卡不能删。');
			}
			const at = now();
			/* 同上：走 `withHistory`，不手写 `history`。 */
			const next = withHistory({ ...existing, deleted: true }, { at, action: 'delete', actor });
			await persist(workspaceId, next);
			return { ok: true, card: next };
		},
	};
}
