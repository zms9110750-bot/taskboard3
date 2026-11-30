/**
 * 自动「阻碍」—— 依赖到了终态但**不是成功**时，给等着它的下游卡建一张子卡。
 *
 * ## 裁定来源（用户 `2026-11-30`）
 *
 * > 必须成功。如果不成功，让系统自动的给那个需要他成功的任务，创建一个阻碍。
 * > 也就是说不自动的把他取消或者失败，而是把他摆出来给看。
 *
 * 讨论 #83 第 1 条 → issue #85。用户明确否掉了讨论里的推荐（「已结束即可」），
 * 取严格口径：**依赖必须全部 `成功`**，不成功时由系统把问题摆出来。
 *
 * ## 「阻碍」不是新概念
 *
 * 就是 core 自带的模板 `templates/blocker.yaml`（`displayName: 阻碍`，
 * `kind: record`，`domain: 核心`，`codePrefix: B`）。用户原话：
 * 「核心里面，记录里面，有个叫阻碍的」。
 * ⇒ **不新造类别、不新造关系类型**，只建一张 `parent = 下游卡` 的子卡。
 *
 * ## 初始状态
 *
 * 按 issue #12「需要授权」段：
 * 「设计与记录建出来就停在这里；**阻碍也是**。」
 * ⇒ 阻碍建出来是 草稿 → 采纳 → **需要授权**。
 * 采纳目标不在这里写第二份 `kind → state` 表，走 `transition.ts` 的 `adoptCard`
 * （它读按钮表）。
 *
 * ## 幂等键：`(下游卡 id, 依赖卡 id)`
 *
 * 标记写在阻碍卡**自己的 create 历史**里（`detail.blockerOf`）：
 *   · 历史是卡自己的审计记录、随卡落库 ⇒ 重启后仍然有效；
 *   · 不需要给 `Card` 加字段（那会改存储形状 / HTTP 形状）；
 *   · 不靠「标题里含编号」那种会被用户改掉的字符串。
 *
 * ## 本模块全是**纯函数**
 *
 * 建卡 / 落库在 `index.ts`（那里才有模板注册表与存储）。这里只回答
 * 「谁该建」「建过没有」「文案写什么」。
 *
 * ## 原文没写的两条 ⇒ 标「待定」，取最保守
 *
 * 1. **依赖后来成功了，已建的阻碍要不要自动解决 / 删除？**
 *    #12 只说「阻碍成功 = 已解决；失败 = 解决不了」，解决权在用户。
 *    ⇒ 待定。保守做法：**机器不动它**（不自动删、不自动置成功）——
 *      让用户在卡上裁决，机器不替人判断「问题消失了」。
 * 2. **要不要给「非工作类」的下游也建阻碍？**
 *    依赖闸只作用于领取（`judgeClaim` 只判需要领取的类别）。
 *    ⇒ 待定。保守做法：只给需要领取的卡建（见 `index.ts` 的 `claimable` 过滤）。
 */

import { TaskState, labelOf } from '@taskboard/protocol';

import type { Card, CardId, HistoryEntry } from './card.ts';
import { childIdsOf, findCard, isEndedCard } from './card.ts';

/**
 * 阻碍模板的 `ref`（= `templates/blocker.yaml` 的 `name`）。
 *
 * ⚠ 这是**唯一**一处写这个字符串；`index.ts` 用它查模板注册表。
 *   模板被卸载 / 改名时不会崩：查不到就跳过自动建阻碍（见 `index.ts`）。
 */
export const BLOCKER_TEMPLATE_REF = 'blocker';

/** 自动化阻碍的幂等键（写进 create 历史 detail）。 */
export interface BlockerOf {
	readonly downstreamId: CardId;
	readonly dependencyId: CardId;
}

/**
 * 一张卡是不是「系统自动建的依赖阻碍」；是就返回它的幂等键。
 *
 * ⚠ `detail` 是 `unknown`（历史 detail 的存储形状不受编译期保护）⇒
 *   逐字段判类型，脏数据返回 `undefined`，**不抛**（历史可能来自旧版本 / 手改）。
 */
export function blockerOf(card: Card): BlockerOf | undefined {
	for (const entry of card.history) {
		const mark = blockerOfEntry(entry);
		if (mark !== undefined) return mark;
	}
	return undefined;
}

/** 一条历史是不是「阻碍卡的 create 事件」，是就解出幂等键。 */
function blockerOfEntry(entry: HistoryEntry): BlockerOf | undefined {
	if (entry.action !== 'create') return undefined;
	const detail: unknown = entry.detail;
	if (typeof detail !== 'object' || detail === null || Array.isArray(detail)) return undefined;

	const raw = (detail as Record<string, unknown>)['blockerOf'];
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;

	const fields = raw as Record<string, unknown>;
	const downstreamId = fields['downstreamId'];
	const dependencyId = fields['dependencyId'];
	if (typeof downstreamId !== 'string' || downstreamId === '') return undefined;
	if (typeof dependencyId !== 'string' || dependencyId === '') return undefined;
	return { downstreamId, dependencyId };
}

/**
 * 这张依赖卡算「不成功」吗？
 *
 * 用户说「不是成功」⇒ **终态里除了 `成功` 都算**：失败 / 取消 / 拒绝。
 * 非终态（提交 / 处理中 / 需要信息 / 需要授权）不叫「不成功」，只是「还没成功」——
 * 那种情况闸门本来就拦着，但**不该建阻碍**（还没有问题需要用户裁定）。
 */
export function isUnsuccessfulDependency(card: Card): boolean {
	return isEndedCard(card) && card.status !== TaskState.COMPLETED;
}

/**
 * 下游卡的依赖里，**到了终态但不是成功**的那些。
 *
 * 按 `relations.links` 里 `label === 'dependsOn'` 的边找；
 * 同一条依赖写了两遍也只算一次；目标找不到 / 已墓碑 / 不存在 ⇒ 跳过
 * （和 `judgeClaim` 的依赖闸一致：查不到的依赖不阻塞）。
 */
export function unsuccessfulDependenciesOf(card: Card, cards: readonly Card[]): readonly Card[] {
	const found: Card[] = [];
	const seen = new Set<CardId>();

	for (const link of card.relations.links) {
		if (link.label !== 'dependsOn') continue;
		if (seen.has(link.to)) continue;
		seen.add(link.to);

		const target = findCard(cards, link.to);
		if (target === undefined || target.deleted) continue;
		if (!isUnsuccessfulDependency(target)) continue;
		found.push(target);
	}

	return found;
}

/**
 * 下游卡下面**已经建过**的依赖阻碍：`依赖卡 id → 阻碍卡`。
 *
 * 只认「`template.ref === blocker` + `parent === 下游卡` + create 历史里带幂等键」
 * 三条同时成立的卡 —— 用户自己手建的阻碍（没有那个标记）不算，也不会被当成重复。
 */
export function existingDependencyBlockersOf(
	cards: readonly Card[],
	downstreamId: CardId,
): ReadonlyMap<CardId, Card> {
	const found = new Map<CardId, Card>();

	for (const id of childIdsOf(cards, downstreamId)) {
		const child = findCard(cards, id);
		if (child === undefined || child.deleted) continue;
		if (child.template.ref !== BLOCKER_TEMPLATE_REF) continue;

		const mark = blockerOf(child);
		if (mark === undefined || mark.downstreamId !== downstreamId) continue;
		if (found.has(mark.dependencyId)) continue;
		found.set(mark.dependencyId, child);
	}

	return found;
}

/**
 * 阻碍的标题 —— **必须含依赖卡标题**（issue #85 验收第 2 条）。
 *
 * 带上状态，让人在树上一眼看出「是失败了还是被取消了」。
 */
export function dependencyBlockerTitle(dependency: Card): string {
	return `依赖「${dependency.title}」未成功（${labelOf(dependency.status)}）`;
}

/**
 * 阻碍的两个章节内容（模板 `blocker` 的 `situation` / `stuck`，都是 markdown）。
 *
 * | 章节 | 回答什么 |
 * |---|---|
 * | `situation` | 现在是什么情况 —— 哪张依赖卡、什么状态、挡住了哪张卡 |
 * | `stuck` | 这个情况下什么无法进一步 —— 依赖没成功之前本卡不能领取 |
 *
 * 只陈述事实，**不预设「解决 / 不解决」**（模板本身写着「成功 = 解决了，
 * 失败 = 解决不了」，那要用户裁定）。
 */
export function dependencyBlockerContent(downstream: Card, dependency: Card): Record<string, unknown> {
	return {
		situation: {
			$type: 'markdown',
			value: [
				`依赖卡「${dependency.title}」（${dependency.id}）没有成功，当前状态是「${labelOf(dependency.status)}」。`,
				'',
				`因此「${downstream.title}」（${downstream.id}）领不到执行权限。`,
				'',
				'本卡由系统自动创建，等用户授意怎么处理这张依赖卡。',
			].join('\n'),
		},
		stuck: {
			$type: 'markdown',
			value: [
				`依赖卡「${dependency.title}」成功之前，本卡不能领取。`,
				'',
				'要么让那张依赖卡重新成功（重开 / 新建一张替代），要么改掉这条依赖关系。',
			].join('\n'),
		},
	};
}
