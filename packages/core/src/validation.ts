/**
 * **校验端口的默认实现** —— core 自己那份，以及端口的本仓具体类型。
 *
 * ## 为什么这个文件存在（issue #6 第 3 项 / 讨论 #8 §5）
 *
 * 讨论 #8 的裁定是**有条件**的：
 *
 * > 校验属于 C（模板），不是独立能力（22、24）⇒ **先 DI 化 `ValidationPort`，
 * > 出现第二个实现再拆**。
 *
 * ⇒ 这一轮做的是「把既有实现**装进端口**」，不是「把校验搬到新包」：
 *
 * ```
 * @taskboard/contracts  ValidationPort（形状，零依赖）
 *         ↑ 端口不变
 * core/validation.ts    本文件：默认实现（组合 loader.ts + schema.ts） ← 现在只有这一份
 *         ↑
 *         └── 第二个实现        provide('taskboard3Validation', …) 换掉它
 * ```
 *
 * ## ⚠ 为什么这次不建独立包
 *
 * 1. **只有一个实现**：本文件的组合就是 core 的全部校验，没有第二份。
 *    为一个实现建包，换不来任何「可替换」—— 可替换性是**端口**给的。
 * 2. **校验与模板是一簇（C 簇）**：模板格式 / 章节 / action payload schema 变时，
 *    `template/loader.ts`、`template/schema.ts`、`template/registry.ts` 会**一起变**。
 *    拆包会让同一次改动横跨两个包发版，还要先抽出三个注册表。
 * 3. **端口先立起来才有意义**：没有端口时「换实现」只是注释里的话；
 *    有了端口，换实现 = `createTaskboard({ validation: 另一个对象 })` 或
 *    `provide('taskboard3Validation', 另一个对象)`。
 *
 * ## 第二个实现出现时怎么拆（给未来的人）
 *
 * ```
 * 1. 建包（如 packages/validation）：把 template/loader.ts + template/schema.ts
 *    搬过去（依赖的注册表要么一起搬、要么改成参数注入 —— 那时才设计边界）；
 * 2. 新包 import `@taskboard/contracts` 的 ValidationPort，实现它，
 *    在自己那一行 `ctx.provide(SERVICES.validation, port)`；
 * 3. **端口一个字都不用改**；core 侧的行为也不变 —— 拿不到注入时走本文件的默认实现；
 * 4. 两个实现真的并存之后，再讨论 core 要不要改依赖新包（而不是新建时就搬走）。
 * ```
 *
 * 判据：**先有第二个实现，再拆包。** 在那之前建包只是多一份
 * `package.json` / `tsconfig` / 构建顺序要同步。
 *
 * ## 「拿不到时回落」是什么意思
 *
 * `createTaskboard({ store })` 不传 `validation` ⇒ 用本文件的默认实现
 * （`createDefaultValidation(templates, actions)`），与改造前**完全同一条代码路径**：
 * 还是那个 `ContentSchemaCache` + 那个 `fromRaw`，只是多了一层端口对象。
 * ⇒ 少一行 `provide` 的 profile / 不走 Cordis 的入口（MCP、单测）都照常跑。
 */

import type { ValidationPort } from '@taskboard/contracts';
import type { Failure } from '@taskboard/protocol';

import type { ActionRegistry } from './template/actions.ts';
import { fromRaw } from './template/loader.ts';
import type { TemplateRegistry } from './template/registry.ts';
import { ContentSchemaCache } from './template/schema.ts';
import type { TemplateDef } from './template/types.ts';

/**
 * 本仓的校验端口具体类型：模板定义用 core 的 `TemplateDef`，失败用 protocol 的 `Failure`。
 *
 * 服务值就是这个类型（`taskboard3Validation`），消费方按它标注即可 —— 不必再
 * 从 `@taskboard/contracts` 拼两个类型参数。
 */
export type TaskboardValidation = ValidationPort<TemplateDef, Failure>;

/** 默认实现 + 它的生命周期钩子（schema 缓存订阅了两个注册表）。 */
export interface DefaultValidation {
	/** 可以直接 `provide` 出去的端口对象。 */
	readonly port: TaskboardValidation;
	/**
	 * 停掉 schema 缓存（幂等）。
	 *
	 * ⚠ 只由**造它的人**调：注入实现的缓存属于注入方，core 不替别人收尾。
	 */
	stop(): void;
}

/**
 * 造 core 的默认校验实现。
 *
 * 组合的就是既有两块，**没有新逻辑**：
 *
 * - `fromRaw`（`template/loader.ts`）：模板定义校验，成功给 `{ template }`、失败给 `{ error }`；
 * - `ContentSchemaCache.validate`（`template/schema.ts`）：对着模板章节校验 `content`。
 *
 * 返回的对象用 `satisfies` 钉住端口形状（AGENTS §3.7）：端口里删一个方法、
 * 改一个返回字段，这里都会**编译失败**，而不是在运行期少一个成员。
 *
 * @param templates 模板注册表（校验器按 ref 惰性构建并缓存）
 * @param actions action 注册表（章节 payload 的 zod schema 来源）
 */
export function createDefaultValidation(
	templates: TemplateRegistry,
	actions: ActionRegistry,
): DefaultValidation {
	const schemas = new ContentSchemaCache(templates, actions);
	/*
	 * 用户要求的「注册/注销 → 通知 → 重建」就是这一条：两个注册表任一变更都清空
	 * 缓存，下次校验时惰性重建（见 `ContentSchemaCache.start`）。
	 */
	schemas.start();

	const port = {
		fromRaw: (ref: string, raw: unknown) => fromRaw(ref, raw),
		validate: (ref: string, raw: unknown) => schemas.validate(ref, raw),
	} satisfies TaskboardValidation;

	return {
		port,
		stop(): void {
			schemas.stop();
		},
	};
}
