/**
 * 存储实现的**只读检查面** —— 不是 `CardStore` 端口的一部分。
 *
 * ## 为什么不放进 `CardStore`
 *
 * `CardStore`（`@taskboard/core` 的 `ports.ts`）是**领域视角**的端口：卡的读写 + kv。
 * 它不知道文件、路径、SQL —— 换一个内存实现也完全合法。
 *
 * 而「库文件在哪」是**存储实现细节**，只有产生它的那一行（`@taskboard/store`）
 * 知道。把它加进端口会让所有实现被迫回答一个它们可能没有的问题。
 *
 * ⇒ 单独一个**全字段可选**的形状：实现愿意暴露就暴露，消费方（`@taskboard/dsh`
 * 的只读端点）用交叉类型探测。缺字段时端点降级（空路径 / 回落到 core 计数），
 * **不报错**。
 *
 * ## 为什么放契约包
 *
 * 生产方（`@taskboard/store`）与消费方（`@taskboard/dsh`）都要引用同一份形状。
 * 本文件零运行时依赖、零 `@taskboard/*` 依赖（见包 `index.ts` 的硬约束）。
 */
export interface StoreInspection {
	/**
	 * 数据库文件的**绝对路径**。
	 *
	 * 只有文件型实现（SQLite）才有。消费方必须把它当「可能不存在」处理。
	 */
	readonly dbPath?: string;
	/**
	 * 一个空间**可见卡**数（不含墓碑）。
	 *
	 * 用 SQL 数即可，消费方不该为此把整库 `loadAll()` 进内存。
	 * 没有这个方法的实现，消费方回落到 core 的 `list().length`（仍在服务端）。
	 */
	countCards?(workspaceId: string): number;
}
