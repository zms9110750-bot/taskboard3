/**
 * 跨 HTTP 边界的 **wire DTO** —— 服务端写、浏览器读的**唯一形状来源**。
 *
 * ## 为什么在契约包
 *
 * 以前这些形状手抄在 `@taskboard/dsh-client/src/types.ts`，服务端（`@taskboard/dsh`）
 * 又在 `/api/state` 等处**现场拼响应** ⇒ 同一份契约有两处声明。已真实漂移过两处
 * （wire 的 `HistoryEntry` 缺 `actor`、`TemplateSummary` 缺 `codePrefix`），
 * 只是靠 `dsh-client/test/schema-parity.test.ts` 的差集断言兜着。
 *
 * 现在：形状写在这里一次，客户端 re-export（旧导入路径不变），服务端用同一份
 * 类型标注应答。`schema-parity.test.ts` 因此变成**真正的双向一致**（没有白名单）。
 *
 * ## 为什么客户端不直接 import core
 *
 * `core` 会 `import 'node:sqlite'` —— 那是 Node 内置模块，浏览器里不存在。
 * 一旦客户端 import core，bundler 会尝试解析 `node:sqlite`，客户端 bundle 直接炸。
 * ⇒ wire 形状是 core 领域形状的**结构投影**，字段名必须与 core 一致；一致性由
 * `dsh-client/test/schema-parity.test.ts` 用**编译期双向键集断言 + 运行期固定样例**
 * 钉住（core 加字段而这里没跟 ⇒ 测试红）。
 *
 * ## 这里放什么 / 不放什么
 *
 * - **放**：真的出现在 HTTP JSON 里的字段（卡、空间、模板摘要、信封、权限面响应…）。
 * - **不放纯 UI 类型**：鼠标事件、React 类型、`ui-state`、折叠态 —— 它们不过线，
 *   留在各自的客户端包里。
 * - **不放依赖 `@taskboard/protocol` 的类型**：本包零依赖。`CardAction`（含
 *   `TaskState`）与 `ActionRequest` / `ActionResult` 留在
 *   `@taskboard/dsh-client/src/types.ts` —— 那是「按钮动作代数」，不是 DTO 投影。
 */

/**
 * 谁引发了这条历史事件。
 *
 * 值域与 core 的 `Actor` 一致（`'ai' | 'user' | 'system'`）；契约包不 import core，
 * 所以这里用宽化别名 —— 客户端只把它当「作者的字符串标签」读（见
 * `dsh-client/src/pure/card-detail.ts` 的 `actorOf`）。
 */
export type HistoryActor = string;

/** 工作空间（容器）。 */
export interface Workspace {
	readonly id: string;
	readonly displayName: string;
	readonly archived: boolean;
	readonly createdAt: number;
}

/** 卡上的模板快照。 */
export interface TemplateRef {
	readonly ref: string;
	readonly kind: string;
	readonly domain: string;
}

/** 一条关系边。 */
export interface RelationEntry {
	readonly label: string;
	readonly to: string;
}

/** 关系集合：`parent` 是派生树，`links` 是其余五种边。 */
export interface Relations {
	readonly parent: string | null;
	readonly links: readonly RelationEntry[];
}

/** 卡上的一个章节。 */
export interface CardSection {
	/** 章节名的副本（模板卸载后仍能显示）。 */
	readonly label: string;
	/** action 的 payload，结构由 action 决定。 */
	readonly payload: unknown;
}

/** 历史条目。`action` 是机器标识，不是文案。 */
export interface HistoryEntry {
	readonly at: number;
	readonly action: string;
	/** 谁引发的这条事件（core 的 `HistoryEntry.actor`，服务端必发）。 */
	readonly actor: HistoryActor;
	readonly detail?: unknown;
}

/** 一个持有者。同一张卡可以有多个。 */
export interface CardHolder {
	/** AI 的消息循环 id / 会话 id。 */
	readonly holder: string;
	/** 开始持有的时间（毫秒）。 */
	readonly at: number;
}

/**
 * 未读标记 —— 「对方改过，我还没读」。
 *
 * 用户 `2026-11-13`：「不能再用胶水代码了」⇒ 这是**卡的字段**，
 * 不是从 `history` + 外部游标算出来的。维护点唯一：core 的 `withHistory`。
 */
export interface CardUnread {
	/** AI 改过、用户还没读。 */
	readonly ai: boolean;
	/** 用户改过、AI 还没读。 */
	readonly user: boolean;
}

/**
 * 一张任务卡。
 *
 * ⚠ **与 core 的 `Card` 逐字段一一对应** —— 缺一个字段就是界面上一块空白，
 *   而且不报错。`dsh-client/test/schema-parity.test.ts` 钉住这一点：
 *   - 编译期：core → wire 可赋值；`Card` 顶层的键集与 core 完全相等，
 *     子形状（`HistoryEntry` / `TemplateSummary`）同样**一个键都不能少**；
 *   - 运行期：一份照 core 写的样例 JSON，解析回来必须仍是 wire 的 `Card`。
 *
 * ⚠ core 以后**加**字段而这里没跟（或字段改名）⇒ 该测试编译失败。
 *   这是它存在的意义，不要用 `any` / 放宽差集断言绕过去。
 *
 * ⚠ **旧字段 `claimedBy` / `claimedAt` 已删**：core 把它们换成了 `holders` 列表
 *   （允许多人协作，用户 `2026-11-13`）。留着会让类型和服务端对不上，
 *   而 TypeScript **不会报错**（JSON 多字段/少字段都不检查）。
 */
export interface Card {
	readonly id: string;
	readonly title: string;
	/** A2A 状态全名（`TASK_STATE_*`）。 */
	readonly status: string;
	readonly template: TemplateRef;
	readonly relations: Relations;
	readonly sections: Readonly<Record<string, CardSection>>;
	readonly note: string;
	/** 建卡时间（毫秒）。终身不变，**不是从 history 派生**。 */
	readonly createdAt: number;
	/** 采纳时间；未采纳为 `null`。 */
	readonly adoptedAt: number | null;
	readonly history: readonly HistoryEntry[];
	readonly deleted: boolean;
	/** 当前持有者（可以是多个）。 */
	readonly holders: readonly CardHolder[];
	/** 未读标记。 */
	readonly unread: CardUnread;
}

/**
 * 模板摘要（模板选择器用）。
 *
 * `codePrefix` 是编号字母段（`''` 合法）—— 服务端 `GET /api/state` 与
 * `GET /api/templates` 都发它；UI 当前不读，但**契约里有**（键集双向一致）。
 */
export interface TemplateSummary {
	readonly ref: string;
	readonly displayName: string;
	readonly kind: string;
	readonly domain: string;
	/** 编号字母段（`''` = 不提供字母段）。 */
	readonly codePrefix: string;
}

/**
 * 一个类别（`GET /taskboard3/api/state` 的 `kinds`）。
 *
 * ⚠ **真值在 core**（`KindDef` / `KindRegistry`，第三方可注册更多）。
 *   客户端只是显示：中文名 + 编号字母都从这里来，**不许在前端写一份中文表**。
 */
export interface KindSummary {
	/** 稳定英文标识（卡里存的就是它）。 */
	readonly id: string;
	/** 中文显示名。 */
	readonly displayName: string;
	/** 编号字母（单个大写字母）。 */
	readonly letter: string;
	/** 一句话说明。 */
	readonly description: string;
	/** 取消后能否重开。 */
	readonly reopenable: boolean;
	/** 这类卡是否需要领取（领取即执行权限凭证）。 */
	readonly needsClaim: boolean;
}

/**
 * `GET /taskboard3/api/state` 的 `data` —— **一次拿全量**。
 *
 * 用户裁定：「一旦 ui 查看就是全量加载」。所以没有分页、没有增量。
 *
 * ⚠ 服务端还会多给一个 `templateErrors`（wire 不读）—— 那是允许的额外字段，
 *   和 core 的 `Card` 多给字段同理，不进这个形状。
 */
export interface StateData {
	/** 全部空间（含归档？由服务端决定；UI 自己按 `archived` 过滤）。 */
	readonly workspaces: readonly Workspace[];
	/** 本次要显示的当前空间 id。 */
	readonly workspaceId: string;
	/** 该空间的全部卡（不含墓碑）。 */
	readonly cards: readonly Card[];
	/** 模板清单（建卡面板用；MVP 只用来显示模板名）。 */
	readonly templates: readonly TemplateSummary[];
	/**
	 * 类别注册表（中文名 + 编号字母）。
	 *
	 * ⚠ 老服务端没有这个字段 ⇒ 类型上标成可选，客户端必须能降级
	 *   （降级到英文 id + 首字母大写，见 `pure/template-picker.ts` 的 defaultKindLabel/Letter）。
	 */
	readonly kinds?: readonly KindSummary[];
}

/**
 * `GET /api/workspace-info` 的 `data` —— **只读**的「数据在哪」信息。
 *
 * 用途只有一个（issue #87 / 讨论 #83 第 7 条）：用户在界面上截图这块，
 * 告诉 AI「我要清理这个空间」，AI 据此自己去找、自己去执行。
 *
 * ⚠ 这里**没有任何写能力**：没有删除回调、没有可执行脚本、没有工具。
 *   端点本身也只接受 `GET`，`POST` / `DELETE` 一律 405。
 *
 * ⚠ 三个字段都**不是** `StateData` 的一部分：路径和计数会随实现 / 写入变化，
 *   塞进 `/api/state` 会让「一次拿全量」的语义混进「环境事实」。
 *   单独端点 = 只有打开空间折叠栏时才值得关心的东西（也是给 AI 读的原文）。
 */
export interface WorkspaceInfo {
	/**
	 * 数据库文件的**绝对路径**。
	 *
	 * 空串 = 当前存储实现没有文件（比如内存实现）—— 客户端必须显示「没有文件路径」
	 * 而不是照着空串去找。文件型实现（SQLite）必须给绝对路径。
	 */
	readonly path: string;
	/** 这个信息属于哪个工作空间。 */
	readonly workspaceId: string;
	/** 该空间**当前可见**的卡片数（不含墓碑）—— 供 AI 和界面计数核对。 */
	readonly cardCount: number;
}

/** 失败信封。 */
export interface FailEnvelope {
	readonly ok: false;
	readonly code: string;
	readonly message: string;
	readonly issues?: readonly { readonly path: string; readonly message: string }[];
}

/** 成功信封。 */
export interface OkEnvelope<T> {
	readonly ok: true;
	readonly data: T;
}

/** 服务端返回的两种信封。 */
export type Envelope<T> = OkEnvelope<T> | FailEnvelope;

/* ══════════════════════════════════════════════════════════
 * 权限面（`/api/permission` / `/api/tool-policy`）
 * ══════════════════════════════════════════════════════════ */

/** 一个档位的渲染素材（服务端 `options` 数组的元素）。 */
export interface PermissionAxisOption {
	readonly value: string;
	readonly label: string;
	readonly description: string;
}

/**
 * `GET /api/permission` 的 `data`（POST 回声的**选项表**部分同形）。
 *
 * ⚠ 选项表（`cardActionOptions` / `toolGuardOptions`）**总是随数据返回**，
 *   客户端不许硬编码第二份文案 —— 第二份漂移不会报错，只会静默显示一个存不进去的档。
 */
export interface PermissionSnapshot {
	readonly cardActionLevel: string;
	readonly toolGuardLevel: string;
	readonly cardActionOptions: readonly PermissionAxisOption[];
	readonly toolGuardOptions: readonly PermissionAxisOption[];
}

/**
 * `POST /api/permission` 的回声（只有两条轴的值，不含选项表）。
 */
export interface PermissionLevels {
	readonly cardActionLevel: string;
	readonly toolGuardLevel: string;
}

/**
 * `GET /api/permission` 的完整响应 —— 快照 + 总闸。
 *
 * `aiStateChangeAllowed`：角色为 `ai` 的改卡状态操作允不允许。
 * 用户 `2026-11-23`：「core提供的后端里面有一个开关设置和权限。用指令和UI可以
 * 改这个开关。然后会限制改卡状态的角色为ai的部分的操作。」
 *
 * ⚠ **它不是第三条轴**（用户已明确「两条正交轴」）—— 它管的是**角色**：
 *   关掉之后 `user` 点按钮、`system` 自动重算都不受影响。
 */
export interface PermissionView extends PermissionSnapshot {
	readonly aiStateChangeAllowed: boolean;
}

/**
 * 「模板授权」页的数据形状 —— **GET 与 PUT 成功后的回声共用一份**。
 *
 * ⚠ 服务端**不导出第二份、不第二处拼**：PUT 如果自己再拼一遍，GET 与 PUT 的回声
 *   迟早漂（AGENTS 3.6：第二份真值）。所有真值都从 core 来（`effectiveToolsOf` 等）。
 */
export interface ToolPolicyView {
	readonly baseTools: readonly string[];
	readonly unclaimed: readonly string[];
	readonly common: readonly string[];
	readonly groups: readonly { readonly name: string; readonly tools: readonly string[] }[];
	readonly groupMembers: readonly { readonly group: string; readonly templates: readonly string[] }[];
	readonly templates: readonly { readonly templateRef: string; readonly tools: readonly string[] }[];
	readonly effective: readonly { readonly templateRef: string; readonly tools: readonly string[] }[];
}

/**
 * `POST /api/workspaces/:id/archive` / `/unarchive` 的响应。
 *
 * ## 为什么带 `workspace` 而不只给 `changed`
 *
 * 客户端归档后要立刻用新的 `archived` 标记重画 chip。只给 `changed: true`
 * 它还得再发一次 `GET /state` 才能知道新状态 —— 而服务端手上就有这张空间。
 */
export interface ArchiveResult {
	/**
	 * 这次调用**真的改了状态**吗。
	 *
	 * `false` = 本来就已是目标状态（幂等，**不是错误**）。
	 */
	readonly changed: boolean;
	/** 归档 / 取消归档之后的空间（`archived` 已是新值）。 */
	readonly workspace: Workspace | undefined;
}

/** `POST /api/render-check` 的响应。 */
export interface RenderCheckResult {
	/** 模板实际用到的 `$type`（去重、字母序）。 */
	readonly required: readonly string[];
	/** 需要但 UI 没注册的 `$type`（去重、字母序）。空数组 = 全都有。 */
	readonly missing: readonly string[];
}
