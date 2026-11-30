/**
 * 工厂参数（`createTaskboard` 的入参）。
 *
 * 纯搬家自 `index.ts`（无行为变化）。`CommonOptions` 的注释解释了「为什么 `store` 必填」
 * 与「搜索为什么不在这里」—— 那两条是用户裁定，不要在这里改回可选。
 */

import type { Bus } from '../bus.ts';
import type { CardStore } from '../ports.ts';
import type { TaskboardValidation } from '../validation.ts';

/**
 * 工厂参数的公共部分。
 *
 * ## 为什么 `store` 是必填的（用户 `2026-11-23`）
 *
 * > 「1.内存内容同步到磁盘的持久化这一边要做接口。
 * >   然后另一边由 io 包实现接口并用 sqlite 实现。」
 *
 * 旧版本还有一个 `{ dataDir }` 形状 —— core 会自己 `createSqliteStore()`。
 * 那让 **core 依赖了 `node:sqlite`**，于是「存储可替换」只写在注释里：
 * 换实现的人仍然要把 core 连同它的 SQLite 拖进来。
 *
 * ⇒ SQLite 实现搬到了独立包（当时是独立包 `io`，`2026-11-30` 并入
 *   `@taskboard/store`，issue #6 第 2 项）。core 只认 `CardStore` 端口，
 *   **不认识任何具体实现**。测试要内存实现就传内存实现。
 *
 * ```ts
 * import { createSqliteStore } from '@taskboard/store';
 * createTaskboard({ store: createSqliteStore(dir) });   // ✅
 * createTaskboard({ dataDir: dir });                    // ❌ 编译错误
 * ```
 *
 * ## 旧的判别联合为什么取消
 *
 * 那个联合的意义是「给 `store` 或给 `dataDir`，二选一」。`dataDir` 分支删掉后
 * 只剩一个形状，联合没有存在意义；「两个都不给」仍然是编译错误（`store` 必填）。
 *
 * ```ts
 * createTaskboard({})                                 // ❌ 编译错误
 * ```
 *
 * ## 搜索不在这里
 *
 * 用户裁定搜索强耦合（见 `ports.ts` 顶部）⇒ **没有 `search` 字段**。
 */
type CommonOptions = {
	/** 当前时间来源（测试注入用）。省略 = `Date.now`。 */
	readonly now?: () => number;
	/** 是否自动注册四个内置类别（默认 `true`）。 */
	readonly builtinKinds?: boolean;
	/** 是否自动注册两个内置领域（默认 `true`）。 */
	readonly builtinDomains?: boolean;
	/** 是否自动注册三个内置 action（默认 `true`）。 */
	readonly builtinActions?: boolean;
	/**
	 * 是否自动注册**包内自带的模板**（默认 `true`）。
	 *
	 * 用户 `2026-11-23`：
	 * > 「模板的读取不是 io。而是配置。跟随包的。只在包里面。换句话说这些 yaml
	 * >   字符串相当于启动时就要加载。」
	 *
	 * ⇒ 模板由 `@taskboard/core` 自己从包内相对路径常量加载（见 `template/builtin.ts`），
	 *   **不接受外部传目录**（`loadDirectory` 已删）。
	 *
	 * 置 `false` 时一个模板都不注册 —— 测试要「空模板表」时用。
	 */
	readonly builtinTemplates?: boolean;
	/**
	 * 广播总线。**省略 = 不广播**（生产 / 测试默认）。
	 *
	 * ⚠ 这是**原型期脚手架**，见 `bus.ts` 顶部与拆解步骤。
	 *   拆掉时删这一行即可 —— 默认不创建，所以生产路径零开销。
	 */
	readonly bus?: Bus;
	/**
	 * 校验端口。**省略 = 用 core 自己的默认实现**（`createDefaultValidation`）。
	 *
	 * 端口形状在 `@taskboard/contracts` 的 `ValidationPort`；core 的落地在
	 * `validation.ts`。注入它是**换校验实现**的唯一入口 —— 不需要拆包、不需要
	 * core 改依赖（issue #6 第 3 项 / 讨论 #8 §5：先 DI 化，出现第二个实现再拆）。
	 *
	 * ⚠ **回落是刻意的**：`createTaskboard({ store })` 不传它就与改造前
	 *   完全同一条代码路径（同一个 `ContentSchemaCache` + 同一个 `fromRaw`）。
	 *   ⇒ 少一行 `provide` 的 profile、MCP 入口、单测都照常跑。
	 *
	 * ⚠ 注入实现的 schema 缓存**归注入方管**：`taskboard.close()` 只 `stop()`
	 *   自己造的那份（别人的资源不该由 core 收尾）。
	 */
	readonly validation?: TaskboardValidation;
};

/** 工厂参数：`store` 必填，其余可选。 */
export type TaskboardOptions = CommonOptions & {
	/** 注入存储实现。**必填** —— core 不提供任何默认实现。 */
	readonly store: CardStore;
};
