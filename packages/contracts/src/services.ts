/**
 * Cordis **DI 服务名** —— 全仓唯一真值。
 *
 * ## 为什么需要这个包这一篇
 *
 * 服务名是**运行期字符串**：`provide(name, value)` 与 `inject: [name]` 靠字符串
 * 对上。拼错一个字符**不会编译报错**，只会让插件行静默不激活（用户看到的是
 * 「任务板没出现」，没有任何异常）。2026-11-28 之前，7 个名字散在 8 个包里，
 * 每个包各写一份字面量 —— 改名要全仓 grep，漏一处就静默失配。
 *
 * ⇒ 名字只写一遍：生产方 `provide(SERVICES.x, …)`，消费方 `inject: [SERVICES.x]`。
 *
 * ## 为什么这里有**两份**清单
 *
 * `SERVICE_NAMES`（裸字面量元组，AGENTS §3.5）是**对外的 ABI**：名字的闭集。
 * `SERVICE_TABLE` 是按键取用的便利对象，用 `satisfies` 钉住：
 *
 * - 键少一个 / 多一个 / 拼错 ⇒ `Record<ServiceKey, …>` 不满足（AGENTS §3.7：
 *   对象字面量在 `satisfies` 位置受多余属性检查约束）；
 * - 值改一个字符 ⇒ 不在 `ServiceName` 闭集里，`tsc` 直接红。
 *
 * ⚠ **这不是第二份真值**：两份清单的相等性由编译器强制（改任何一份都会红）。
 *   它正是 AGENTS §3.6 推荐的「白名单 + 差集断言」—— 破坏性改法能被 `tsc` 抓住，
 *   而不是靠注释提醒。
 *
 * ## 零依赖
 *
 * 本文件（以及整个 `@taskboard/contracts`）**不 import 任何 `@taskboard/*` 包**，
 * 也没有运行时依赖 —— 浏览器包、Node 包、将来的第三方实现都能直接引用。
 */

/**
 * 服务键（= `SERVICES` 的键）。
 *
 * `as const` 保留字面量，供下面的 `satisfies` 数键；不要把它 widen 成 `string`，
 * 否则「多一个键」不再报错（AGENTS §3.5 的同一个坑）。
 */
const SERVICE_KEYS = [
	'store',
	'core',
	'bus',
	'templates',
	'validation',
	'agentGuard',
	'defaultWorkspaceId',
	'resolveDefaultWorkspace',
] as const;

/** 一个服务键。 */
export type ServiceKey = (typeof SERVICE_KEYS)[number];

/**
 * 服务名的**裸字面量元组** —— 对外的 ABI 闭集。
 *
 * ⚠ 改这里等于改协议：生产方与消费方会一起变（它们引用的是 `SERVICES`），
 *   但仓库外自己实现 `provide('taskboard3Store', …)` 的第三方会失配。
 */
const SERVICE_NAMES = [
	'taskboard3Store',
	'taskboard3Core',
	'taskboard3Bus',
	'taskboard3Templates',
	'taskboard3Validation',
	'taskboard3AgentGuard',
	'taskboard3DefaultWorkspaceId',
	'taskboard3ResolveDefaultWorkspace',
] as const;

/** 一个服务名（8 个字面量的联合）。 */
export type ServiceName = (typeof SERVICE_NAMES)[number];

/**
 * 键 → 服务名。
 *
 * 每个键对应的名字都能在 `SERVICE_NAMES` 里找到，且键集必须与 `SERVICE_KEYS`
 * 完全一致 —— 少一个、多一个、值拼错都会在这里编译失败。
 */
const SERVICE_TABLE = {
	/** `@taskboard/store` provide；`@taskboard/dsh-core` / `@taskboard/dsh` / `@taskboard/dsh-agent-guard` inject。 */
	store: 'taskboard3Store',
	/** `@taskboard/dsh-core` provide；dsh / dsh-tools / dsh-agent-guard / dsh-agent-loop inject。 */
	core: 'taskboard3Core',
	/** `@taskboard/dsh-core` provide（⚠ 原型期脚手架，与 `core/src/bus.ts` 同生共死）；dsh / dsh-agent-loop inject。 */
	bus: 'taskboard3Bus',
	/** `@taskboard/dsh-core` provide（模板 / 类别 / 领域三个注册表）；领域扩展行 inject。 */
	templates: 'taskboard3Templates',
	/**
	 * `@taskboard/dsh-core` provide（core 实例的**校验端口** —— `Taskboard.validation()`）。
	 *
	 * ⚠ 换实现是**换一个满足 `ValidationPort` 的对象**（端口在 `validation.ts`），
	 *   不需要拆包：core 拿不到注入时回落自己的默认实现（`template/loader.ts` +
	 *   `template/schema.ts` 的组合），所以少一行 provide 也照常跑。
	 */
	validation: 'taskboard3Validation',
	/** `@taskboard/dsh-agent-guard` provide；`@taskboard/dsh-permissions` inject（闸门）、dsh / dsh-tools 用 `ctx.get()` 可选探测。 */
	agentGuard: 'taskboard3AgentGuard',
	/** `@taskboard/dsh-core` provide；dsh-tools inject。⚠ 值是 `() => Promise<string>`，不是字符串 id。 */
	defaultWorkspaceId: 'taskboard3DefaultWorkspaceId',
	/** 预留名：`taskboard3DefaultWorkspaceId` 的语义名称（值同上，供新代码按职责引用）。 */
	resolveDefaultWorkspace: 'taskboard3ResolveDefaultWorkspace',
} as const satisfies Readonly<Record<ServiceKey, ServiceName>>;

/**
 * 8 个 DI 服务名。
 *
 * 直接用 `SERVICES.store` / `SERVICES.core` …；**不要再写字面量**。
 * 值保留字面量类型，所以 `inject: [SERVICES.core]` 的运行时字符串就是名字本身。
 */
export const SERVICES = SERVICE_TABLE;
