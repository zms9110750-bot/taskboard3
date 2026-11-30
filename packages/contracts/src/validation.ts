/**
 * **校验端口** —— core 现在做的两件校验的**形状**，以及它们的结果形状。
 *
 * ## 端口覆盖哪两件事（与 core 现有实现一一对应）
 *
 * | 端口方法 | core 里的现有实现 | 干什么 |
 * |---|---|---|
 * | `fromRaw(ref, raw)` | `core/src/template/loader.ts` 的 `fromRaw` | **模板定义校验**：把一份已解析的 YAML 对象变成模板定义，形状不对就回一条可读错误 |
 * | `validate(ref, raw)` | `core/src/template/schema.ts` 的 `ContentSchemaCache.validate` | **卡内容校验**：建卡 / 更新 / 按路径改内容时，对着模板的章节校验 `content` |
 *
 * ⚠ **名字和返回形状都是照 core 现有实现抄的，没有新语义**：
 *   - `fromRaw` 是「模板定义」那一侧的既有名字（`loader.ts` 导出同名函数），
 *     成功给 `{ template }`、失败给 `{ error: string }`（判别看有没有 `error`）；
 *   - `validate` 是 `ContentSchemaCache` 的既有方法，成功给
 *     `{ ok: true, payloads, keys }`，失败给 `Failure`（`ok: false` + `code` + `message`）。
 *   这两个形状**已经在跑**，端口只是把它们**命名**出来，不趁机改协议。
 *
 * ## 为什么在契约包，而不是一个「校验包」（issue #6 第 3 项 / 讨论 #8 §5）
 *
 * 讨论 #8 的裁定是**有条件**的：
 *
 * > 校验属于 C（模板），不是独立能力（22、24）⇒ **先 DI 化 `ValidationPort`，
 * > 出现第二个实现再拆**。
 *
 * 所以这一轮只做两件事：
 *
 * 1. **端口形状**放这里（契约包）。它是「跨包接口形状」，与 wire DTO、服务名同类。
 * 2. **实现留在 core**（它就是 `loader.ts` + `schema.ts`，与模板注册表、action
 *    注册表、zod schema 同生共死 —— 抽出去反而要先抽三个注册表）。
 *
 * ### 为什么当时不直接建包
 *
 * - **只有一个实现**：`createValidationPort()` 就是 core 自己的组合，没有第二份；
 *   建包等于「一个实现 + 一个消费者」的包，正是讨论 #8 说的「合并只是打包便利」
 *   那类改动的反面（拆包也只是打包不便）。
 * - **校验与模板是一簇**：模板格式、章节、action payload schema 变时，
 *   `loader.ts` / `schema.ts` / 模板注册表会**一起变**。把它们分到两个包，
 *   等于让同一次改动跨两个包发版。
 * - **端口先立起来才有意义**：没有端口时「能不能换实现」只是注释；
 *   有了端口，换实现 = `provide('taskboard3Validation', 另一个对象)`。
 *
 * ### 第二个实现出现时怎么拆（这一步是给未来的人看的）
 *
 * ```
 * 1. 新建包（如 packages/validation）：把 core/src/template/loader.ts 与
 *    template/schema.ts 搬过去（连同它们依赖的 registry / types，
 *    或通过参数注入 —— 那时才需要设计依赖边界）；
 * 2. 新包 import 本文件的 ValidationPort，实现它，自己 provide('taskboard3Validation')；
 * 3. 本文件**一个字都不用改**（端口不变），core 侧退回 `options.validation` 未注入时的
 *    默认实现（见 core/src/validation.ts 的回落路径）；
 * 4. 第二个实现与 core 的默认实现并存时，才谈「core 是否改依赖新包」。
 * ```
 *
 * ⇒ 判据：**先有第二个实现，再拆包**。在那之前，多一个包只会多一份要同步的
 *   `package.json` / `tsconfig` / 构建顺序，而换不来任何可替换性 ——
 *   可替换性是**端口**给的，不是包给的。
 *
 * ## 为什么类型是泛型的
 *
 * 本包**零 `@taskboard/*` 依赖**（`package.json` 的 `dependencies` 为空是机械保证），
 * 所以端口不能写 `TemplateDef` / `Failure` 这两个 core / protocol 的类型名字。
 * 用两个类型参数把它们留给实现方决定：
 *
 * ```ts
 * // core 里：
 * export type TaskboardValidation = ValidationPort<TemplateDef, Failure>;
 * ```
 *
 * 默认值（`unknown` / `ContentValidationFailure`）只用于「只关心形状、不关心具体
 * 失败类型」的消费方（例如插件行的类型垫片）。**默认值不是第二份 `Failure`** ——
 * 它是**结构下界**：protocol 的 `Failure` 满足它，反过来不成立。
 */

/**
 * **模板定义校验**的结果 —— 成功给定义、失败给一条可读错误。
 *
 * 形状照抄 `core/src/template/loader.ts` 的 `fromRaw`：
 * 两个成员二选一，调用方按 `'error' in result` 判别（core 现在就是这么判的）。
 *
 * ⚠ 失败是**字符串**而不是 `Failure`：模板定义错误发生在**加载期**，
 *   出口是 `Taskboard.templateErrors()`（`{ file, message }[]`），不是业务失败通道。
 *   把它改成 `Failure` 是**新语义**，不在本端口范围内。
 */
export type TemplateDefinitionResult<TDefinition> =
	| { readonly template: TDefinition }
	| { readonly error: string };

/**
 * 内容校验失败的**结构下界**。
 *
 * ⚠ **不是第二份 `Failure`**：`@taskboard/protocol` 的 `Failure` 才是真值
 *   （`ok: false` + `code: ErrorCode` + `message` + 可选 `issues` / `detail`）。
 *   这里只写「任何失败结果至少有 `ok: false`、`code`、`message`」，
 *   因为契约包不能 import protocol（零依赖是硬约束）。
 *
 * 真正的实现（core）把类型参数填成 protocol 的 `Failure`，于是
 * `ContentValidationResult<Failure>` 与 core 原来的 `ValidatedContent` **逐字段相同**。
 */
export interface ContentValidationFailure {
	readonly ok: false;
	/** 机器可读错误码（实现方填自己的闭集，core 填 `ErrorCode`）。 */
	readonly code: string;
	/** 人话说明（会直接展示给用户 / AI）。 */
	readonly message: string;
}

/**
 * **卡内容校验**的结果。
 *
 * 成功分支的三个字段都是 core 现有 `ContentSchemaCache.validate` 的产物：
 *
 * - `payloads`：`sectionId -> 校验后的 payload`（省略的章节已填模板默认值）；
 * - `keys`：`sectionId -> 调用方给的原始 key`（label 或 id，用于错误路径回显）。
 *
 * 失败分支原样返回实现方的 `Failure`（core 直接把 `protocol.failure()` 的产物
 * 透传给调用方，不包装）—— 这是「错误消息就是修复指南」的既有约定。
 */
export type ContentValidationResult<TFailure> =
	| {
			readonly ok: true;
			readonly payloads: ReadonlyMap<string, unknown>;
			/** 调用方给的原始 key（label 或 id），按 `sectionId` 索引。 */
			readonly keys: ReadonlyMap<string, string>;
	  }
	| TFailure;

/**
 * 校验端口：**模板定义校验 + 卡内容校验**。
 *
 * 两个方法都是**纯校验**：不写存储、不取时钟、不改注册表。
 * 唯一的实例状态是模板 / action 注册表的快照缓存（`ContentSchemaCache`），
 * 所以同一份端口属于**一个任务板实例**，不是全局单例。
 *
 * @typeParam TDefinition 模板定义的类型（core 填 `TemplateDef`）
 * @typeParam TFailure 失败结果的类型（core 填 protocol 的 `Failure`）
 */
export interface ValidationPort<
	TDefinition = unknown,
	TFailure = ContentValidationFailure,
> {
	/**
	 * **模板定义校验**：把一份已解析的 YAML 对象变成模板定义。
	 *
	 * @param ref 模板引用（文件名去扩展名）—— **以它为准**，YAML 里的 `name` 不是主键
	 * @param raw 已解析的 YAML（`parseYaml()` 的产物；本方法不读文件、不解析 YAML 文本）
	 * @returns `{ template }` 或 `{ error }`（错误是给 `templateErrors()` 的用户可读文案）
	 */
	readonly fromRaw: (ref: string, raw: unknown) => TemplateDefinitionResult<TDefinition>;

	/**
	 * **卡内容校验**：对着模板的章节校验一份 `content`。
	 *
	 * @param ref 模板引用
	 * @param raw 调用方给的 `content`（`{ [章节名]: payload }`；`undefined` / `null` ⇒ 全用模板默认值）
	 * @returns 归一化成 `sectionId -> payload` 的成功结果，或实现方的失败结果
	 */
	readonly validate: (ref: string, raw: unknown) => ContentValidationResult<TFailure>;
}
