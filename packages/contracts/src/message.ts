/**
 * **消息类型** —— 广播总线与 SSE 转发共用的一种「有事发生」信号。
 *
 * ## 本簇边界（issue #6 第 4 项 / 讨论 #8 §5）
 *
 * 讨论 #8 **拒绝**「消息 / 通知 / 广播」合成一个包，按簇拆开：
 *
 * | 东西 | 属于哪一簇 | 现在在哪 |
 * |---|---|---|
 * | **消息类型**（本文件的 `TaskboardMessage`） | 契约（跨簇共享的形状） | 这里 |
 * | 广播总线（`Bus` / `createBus`） | B 卡层的通知 | `core/src/bus.ts` |
 * | SSE 帧与连接（`SseHub` / `SseBusFrame` …） | G 传输层 | `dsh/src/sse.ts` |
 * | toast / 错误提示 | H UI | `dsh-client` |
 *
 * ⚠ **不要把它们合并回一个「消息包」**：消息类型能被各方引用，是因为它**没有行为**；
 *   总线与 SSE 各自有生命周期、有宿主依赖（Node 的 response、Cordis 的服务行），
 *   合在一起就会逼着「只要类型」的消费方把宿主也拖进来。
 *
 * ## 为什么只有一种消息，而且故意粗糙
 *
 * 原型期脚手架（用户 `2026-11-13` 原话，完整拆解步骤见 `core/src/bus.ts` 文件头）：
 *
 * ```ts
 * { type: 'card:written', workspaceId, cards }
 * ```
 *
 * **它只说「有事发生」，不说「发生了什么细节」。** 消费方收到就重新拉全量。
 *
 * 精确的类型（`card:created` / `card:changed` 各带不同字段）看起来更好，
 * 但那样**每加一种事件就要改消息类型 ⇒ 消费方跟着改 ⇒ 就变成接口了** ——
 * 那正是用户要避免的东西：接口一旦存在，改动成本就从「改一个类型」变成「改很多地方」。
 *
 * 粗糙 + 消费方自己重拉，意味着**拆掉时消费方本来就没依赖细节**，迁移成本最低。
 *
 * ## 为什么 `cards` 用契约包的 `Card`（而不是 core 的）
 *
 * 本包零 `@taskboard/*` 依赖，拿不到 core 的 `Card`。`wire.ts` 的 `Card` 是 core
 * `Card` 的**结构投影**（字段名与键集由 `dsh-client/test/schema-parity.test.ts` 双向钉住），
 * 且 core 的 `Card` 结构上可赋给它 ⇒ core 发消息、传输层转发、浏览器解析**同一份形状**。
 */

import type { Card } from './wire.ts';

/**
 * 广播消息 —— **原型期专用脚手架**。
 *
 * ⚠ 故意不精确：消费方只当「有事发生」的信号，不解析细节。
 */
export interface TaskboardMessage {
	/**
	 * 发生了什么。
	 *
	 * 原型期**随便加、随便改** —— 消费方不应该 switch 它，
	 * 只应该「收到就重拉」。
	 *
	 * ⚠ 加成员之前先读 `core/src/bus.ts` 文件头：这是**原型期脚手架**，
	 *   设计目标是「可拆」，不是「可扩展」。
	 */
	readonly type: 'card:written';
	/** 哪个空间变了（消费方据此决定要不要重拉）。 */
	readonly workspaceId: string;
	/**
	 * 被写的卡。
	 *
	 * **当前恒为单元素数组** —— 唯一的 emit 点是 `persist`，一次只写一张卡。
	 * 沿树重算会**多次** `persist`（每张父卡一次），所以消费方会收到多条消息
	 * 而不是一条带多张卡的消息（那是刻意接受的原型期浪费）。
	 */
	readonly cards: readonly Card[];
}
