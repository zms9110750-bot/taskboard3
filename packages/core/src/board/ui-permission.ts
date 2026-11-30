/**
 * UI 权限**两条轴**的门面实现 —— 只有 UI 这一侧（用户 `2026-11-23`）。
 *
 * | 轴 | kv 键 | 默认 | 管什么 |
 * |---|---|---|---|
 * | `cardActionLevel` | `taskboard.permission.cardActionLevel` | `no-claim`（最严） | 用户授权 AI 领卡 / 采纳草稿 |
 * | `aiStateChangeAllowed` | `taskboard.permission.aiStateChange` | `true`（不拦） | 角色为 `ai` 的改卡状态操作 |
 *
 * ⚠ agent 侧的档位（`ToolGuardLevel` / `judgeToolCall`）连同 kv 键整套在
 *   `@taskboard/dsh-tools` —— core 不知道也不干涉那一侧。
 *
 * 纯搬家自 `index.ts`（无行为变化）。两条轴与策略缓存同一模式：初值从 kv 读一次，
 * 写入时同步更新缓存 + 写回；读写与判定放在一起，因为它们一起变。
 */

import type { Actor, Failure } from '@taskboard/protocol';
import { ErrorCode, failure, labelOf } from '@taskboard/protocol';

import type { Card } from '../card.ts';
import { judgeCardAction as judgeCardActionPure, type CardActionLevel } from '../permission.ts';
import type { CardStore } from '../ports.ts';

import type { Taskboard } from './api.ts';
import {
	AI_STATE_CHANGE_KEY,
	CARD_ACTION_LEVELS,
	CARD_ACTION_LEVEL_KEY,
	DEFAULT_AI_STATE_CHANGE,
	DEFAULT_CARD_ACTION_LEVEL,
	readFlag,
	readLevel,
} from './policy-kv.ts';

/** 本簇的公开面 + 写方法要用的两个判定口。 */
export interface UiPermissionOps {
	readonly api: Pick<
		Taskboard,
		| 'getCardActionLevel'
		| 'setCardActionLevel'
		| 'judgeCardAction'
		| 'getAiStateChangeAllowed'
		| 'setAiStateChangeAllowed'
	>;
	/** 总闸的唯一判定口（`adopt` / `claim` / `transition` 用）。 */
	readonly aiStateChangeBlocked: (card: Card, actor: Actor, what: string) => Failure | null;
	/** 当前 UI 档位（`transitionAdvice` 用）—— 读缓存，不读 kv。 */
	readonly cardActionLevelOf: () => CardActionLevel;
}

export function createUiPermissionOps(store: CardStore): UiPermissionOps {
	/*
	 * ── UI 权限档位缓存 ──
	 *
	 * 与 `toolPolicies` 同一个模式：**初值从 kv 读一次**，写入时同步更新缓存 + 写回。
	 *
	 * 缓存理由：`judgeCardAction` 每次都要同步判定，不能每次 `kvGet`。
	 *
	 * ⚠ **agent 侧档位不在这里**（用户 `2026-11-23`）：它连同 kv 键、默认值、
	 *   判定函数整套搬到 `@taskboard/dsh-tools` 的 `tool-guard.ts`。
	 *   core 不知道也不干涉那一侧。
	 */
	let cardActionLevel: CardActionLevel = readLevel(
		store.kvGet(CARD_ACTION_LEVEL_KEY),
		CARD_ACTION_LEVELS,
		DEFAULT_CARD_ACTION_LEVEL,
		CARD_ACTION_LEVEL_KEY,
	);

	/**
	 * 「角色为 `ai` 的改卡状态操作允不允许」的总闸（缓存）。
	 *
	 * 与上面两个档位同一模式：初值从 kv 读一次，写入时同步更新缓存 + 写回。
	 * 缓存理由更强：判定在每个写方法的热路径上，不能每次 `kvGet`。
	 */
	let aiStateChangeAllowed: boolean = readFlag(
		store.kvGet(AI_STATE_CHANGE_KEY),
		DEFAULT_AI_STATE_CHANGE,
		AI_STATE_CHANGE_KEY,
	);

	/**
	 * 总闸的**唯一判定口**：角色是 `ai` 且开关关着 ⇒ 返回带原因的失败。
	 *
	 * ## 为什么返回 `Failure` 而不是抛
	 *
	 * 本仓库的写方法一律返回判别联合（`{ ok: false, code, message }`），
	 * 调用方（AI 工具 / HTTP / 命令）各自把它翻译成人话。
	 * 抛异常会逼上层 `try/catch`，而 `catch` 里拿不到 `code`。
	 *
	 * @param actor 本次操作的角色；只有 `'ai'` 会被拦
	 * @param what 人话动作名（「领取」「采纳」…），拼进 message
	 */
	const aiStateChangeBlocked = (card: Card, actor: Actor, what: string): Failure | null => {
		if (aiStateChangeAllowed || actor !== 'ai') return null;
		return failure(
			ErrorCode.AI_STATE_CHANGE_DISABLED,
			`卡「${card.id}」现在不能让 AI ${what}：它处于「${labelOf(card.status)}」状态，而任务板已关闭「AI 可改卡状态」这个开关。`,
			{
				detail: {
					cardId: card.id,
					status: card.status,
					actor,
					action: what,
					switch: 'aiStateChange',
				},
			},
		);
	};

	return {
		api: {
			/* ── 两条轴的档位 ── */

			getCardActionLevel() {
				return cardActionLevel;
			},

			async setCardActionLevel(level) {
				/*
				 * 前置校验。签名是 `Promise<void>`（没有 `Failure` 通道），所以与
				 * `readLevel` 同一取舍：**warn 且不写入**，不抛。
				 * 不校验的话，脏档会在当前进程里静默生效、要到下次启动才回落 ——
				 * 那是最难查的一类（运行期行为和 kv 里的值不一致）。
				 */
				if (!CARD_ACTION_LEVELS.includes(level)) {
					console.warn(
						`[taskboard3-core] setCardActionLevel 收到非法档位「${String(level)}」，已忽略（未写入）。`,
					);
					return;
				}
				cardActionLevel = level;
				await store.kvSet(CARD_ACTION_LEVEL_KEY, level);
			},

			judgeCardAction(action) {
				/* 档位从缓存读（调用方不该拼档位）。 */
				return judgeCardActionPure({ action, cardLevel: cardActionLevel });
			},



			/* ── 「AI 能不能改卡状态」总闸 ── */

			getAiStateChangeAllowed() {
				return aiStateChangeAllowed;
			},

			async setAiStateChangeAllowed(allowed) {
				/*
				 * 运行期校验布尔（签名 `Promise<void>`，没有 `Failure` 通道）。
				 * 非布尔值 warn 且不写入 —— 别把 `'false'` 这种字符串当成真值写进缓存。
				 */
				if (typeof allowed !== 'boolean') {
					console.warn(
						`[taskboard3-core] setAiStateChangeAllowed 收到非布尔值「${String(allowed)}」，已忽略（未写入）。`,
					);
					return;
				}
				aiStateChangeAllowed = allowed;
				await store.kvSet(AI_STATE_CHANGE_KEY, allowed ? 'true' : 'false');
			},
		},
		aiStateChangeBlocked,
		cardActionLevelOf: () => cardActionLevel,
	};
}
