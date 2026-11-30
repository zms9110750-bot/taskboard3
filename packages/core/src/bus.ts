/**
 * 广播总线 —— **原型期脚手架，不是永久事件系统**。
 *
 * ## 本簇边界（issue #6 第 4 项 / 讨论 #8 §5）
 *
 * **消息类型属契约、总线属卡层、SSE 属传输层** —— 三者**不要**合并回一个「消息包」：
 *
 * ```
 * @taskboard/contracts   TaskboardMessage（形状，零依赖）  ← 消息类型
 *         ↑ 只 import 类型
 * core（本文件）          Bus / createBus（卡层的通知）      ← 本文件只留这些
 *         ↑
 * dsh/src/sse.ts         SseHub / SseFrame（传输层）        ← 不在这
 * ```
 *
 * ⇒ 本文件从 `2026-11-30` 起**只保留总线本身**：`TaskboardMessage` 已迁到
 *   `@taskboard/contracts`（`message.ts`），这里只做 re-export，旧导入路径不变。
 *   讨论 #8 拒绝的是「消息 + 通知 + 广播 + 推送合成一个包」——
 *   因为那样「只要类型」的消费方也会被拖进宿主依赖（Node response / Cordis 服务行）。
 *
 * ---
 * ## ⚠ 这个文件是临时的，原型完成后要整个拆掉
 *
 * 用户原话（`2026-11-13`）：
 *
 * > 我习惯于在开发期间使用管道来在接收方没有创造出来的时候做耦合。
 * > 毕竟我连对方的接口都不知道。但是管道只需要一个消息类型就行了。
 * > 而消息类型随便改。好改。
 * > 如果是先把接收方接口做出来，那接口要变也是要改很多地方的。
 *
 * > 要做的是广播和总线。**在完成了原型以后，这个消息管道是要拆掉的。**
 *
 * ⇒ **设计目标不是「优雅」，是「可拆」。**
 *
 * ### 拆掉时的步骤（照这个顺序做）
 *
 * ```
 * 1. 删 packages/core/src/bus.ts（本文件）
 * 2. packages/core/src/index.ts 里删三处：
 *      · `import { type Bus, createBus } from './bus.ts';`
 *      · `CommonOptions.bus?: Bus`
 *      · `persist` 里那行 `bus?.emit(...)`
 * 3. 删 packages/core/test/bus.test.ts
 * 4. dsh：删 SSE 端点（如果加了）
 * 5. dsh-client：改成直接读接口，不订阅
 *
 * 另：`@taskboard/contracts` 的 `TaskboardMessage` 与 `SERVICES.bus` 也一起删
 *    （它们只为这个脚手架存在）。
 * ```
 *
 * ### 为什么只有一个消息类型，而且故意粗糙
 *
 * 形状与理由的**唯一真值**在 `@taskboard/contracts` 的 `message.ts` 文件头
 * （消息类型迁过去时一并搬了说明）：它只说「有事发生」，不说细节；
 * 消费方收到就重新拉全量。**不要在这里重复一份说明**（会漂）。
 *
 * ---
 */

import type { TaskboardMessage } from '@taskboard/contracts';

/*
 * 消息类型的**唯一真值**在 `@taskboard/contracts`（`message.ts`）。
 * 这里 re-export 是给旧导入路径（`@taskboard/core` / `./bus.ts`）留的兼容面：
 * 本仓有测试与 `dsh` 从 core 拿这个类型，改路径属于无收益的破坏。
 */
export type { TaskboardMessage } from '@taskboard/contracts';

/**
 * 广播总线。
 */
export interface Bus {
	/**
	 * 广播一条消息。
	 *
	 * **同步**调用所有订阅者。单个订阅者抛错**不影响**其它订阅者，
	 * **更不影响触发它的写操作** —— 写操作已经落库了，广播失败不该回滚。
	 */
	emit(message: TaskboardMessage): void;
	/**
	 * 订阅。
	 *
	 * @returns 退订函数（**幂等** —— 重复调用只生效一次）
	 */
	on(listener: (message: TaskboardMessage) => void): () => void;
	/** 当前订阅者数量（测试 / 诊断用）。 */
	size(): number;
}

/**
 * 造一个广播总线。
 *
 * 生命周期由调用方拥有（谁 `createBus` 谁负责在卸载时退订）。
 */
export function createBus(): Bus {
	const listeners = new Set<(message: TaskboardMessage) => void>();

	return {
		emit(message: TaskboardMessage): void {
			/*
			 * ## 为什么吞掉订阅者的错
			 *
			 * 写操作此时**已经落库**了。如果订阅者抛错冒泡出去，
			 * 调用方会看到「写失败」，但数据其实已经写进去了 ——
			 * 那是比「订阅者没收到」严重得多的错误。
			 *
			 * ⇒ 逐条 try/catch，记日志，继续广播给下一个。
			 *
			 * ⚠ 用 `console.error` 而不是静默：原型期需要看见消费方的 bug。
			 */
			for (const listener of listeners) {
				try {
					listener(message);
				} catch (error) {
					console.error('[taskboard3-core] 广播订阅者抛错（已忽略，写操作不受影响）：', error);
				}
			}
		},

		on(listener: (message: TaskboardMessage) => void): () => void {
			listeners.add(listener);
			let disposed = false;
			return () => {
				if (disposed) return;
				disposed = true;
				listeners.delete(listener);
			};
		},

		size(): number {
			return listeners.size;
		},
	};
}


