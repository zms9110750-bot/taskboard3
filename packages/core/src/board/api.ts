/**
 * `Taskboard` —— 任务板实例的**公开面**（下游唯一的类型入口）。
 *
 * 纯搬家自 `index.ts`（无行为变化）：接口在这里、实现在各簇模块 ——
 * 每个簇工厂的返回类型都是 `Pick<Taskboard, …>`，所以少一个方法 / 多一个方法都是编译错误。
 */

import type { Failure, Actor, TaskState } from '@taskboard/protocol';

import type { TransitionAdvice } from '../advice.ts';
import type { Card, CardId, CardSection, CardUnread, WorkspaceId } from '../card.ts';
import type { CreateInput, CreateResult } from '../create.ts';
import type {
	CardActionLevel,
	CardActionName,
	CardActionVerdict,
	ToolPolicyDelta,
	ToolPolicyScopeChange,
	ToolPolicyScopeInput,
	ToolPolicyStore,
} from '../permission.ts';
import type { CardStore } from '../ports.ts';
import type { SearchCondition } from '../search.ts';
import type { ActionRegistry } from '../template/actions.ts';
import type { DomainRegistry } from '../template/domains.ts';
import type { KindRegistry } from '../template/kinds.ts';
import type { TemplateRegistry } from '../template/registry.ts';
import type { TemplateMeta, TemplateSummary } from '../template/types.ts';
import type { ToolGraphDoc, ToolGraphDocResult } from '../tool-graph-doc.ts';
import type { UpdateReader, UpdatesResult } from '../updates.ts';
import type { TaskboardValidation } from '../validation.ts';
import type { Workspace } from '../workspace.ts';

/** 状态写操作的结果：改过的卡 + 沿树被连带改动的父卡。 */
export interface StatusWriteOk {
	readonly ok: true;
	readonly card: Card;
	/** 沿 `parent` 链被连带改动的父卡（自底向上）。调用方要刷新它们。 */
	readonly recomputed: readonly Card[];
}

/** 一次状态写的结果。 */
export type StatusWriteResult = StatusWriteOk | Failure;

/** 任务板实例的公开面。 */
// TODO(审查): 门面仍是单一接口（实现已按簇拆到 `board/*`，接口本身没拆）⇒ 是否再拆 workspaces / cards / policies / templates 子门面属于大改，需用户决定。
export interface Taskboard {
	/* ── 工作空间 ── */
	listWorkspaces(includeArchived?: boolean): readonly Workspace[];
	getWorkspace(id: WorkspaceId): Workspace | undefined;
	createWorkspace(name: string): Promise<{ readonly ok: true; readonly workspace: Workspace } | Failure>;
	archiveWorkspace(id: WorkspaceId): Promise<{ readonly ok: true; readonly changed: boolean } | Failure>;
	unarchiveWorkspace(id: WorkspaceId): Promise<{ readonly ok: true; readonly changed: boolean } | Failure>;
	renameWorkspace(id: WorkspaceId, name: string): Promise<{ readonly ok: true; readonly workspace: Workspace } | Failure>;
	/** 没有任何空间时建一个「默认」。**不是**全局默认值。 */
	ensureAnyWorkspace(): Promise<Workspace>;

	/* ── 读 ── */
	/** 一个空间的全部卡（**不含墓碑**）。 */
	list(workspaceId: WorkspaceId): readonly Card[];
	/** 按编号直查（**含墓碑** —— 「按 id 直查可见」是既定规则）。 */
	get(workspaceId: WorkspaceId, cardId: string): { readonly ok: true; readonly card: Card } | Failure;
	/** 筛选。 */
	search(workspaceId: WorkspaceId, condition: SearchCondition): readonly Card[];

	/* ── 更新计数 ── */

	/**
	 * 两类「更新」的卡 id 清单。
	 *
	 * - `ai` —— AI 改过，**用户**还没看过；
	 * - `user` —— 用户改过，**AI** 还没看过。
	 *
	 * ⚠ 未读现在是**卡上的字段**（`Card.unread`），不是从 `history` + kv 游标
	 *   算出来的（用户 `2026-11-13`：「不能再用胶水代码了」）。
	 *   ⇒ 本方法只是「挑出未读的 id」，纯读。
	 */
	updates(workspaceId: WorkspaceId): Promise<UpdatesResult>;
	/**
	 * 标记一张卡被某个读者「看过」—— **写卡**（清 `Card.unread` 的对应一位）。
	 *
	 * | `reader` | 清哪个 | 语义 |
	 * |---|---|---|
	 * | `'user'` | `unread.ai` | 用户读掉了「AI 改过」 |
	 * | `'ai'` | `unread.user` | AI 读掉了「用户改过」 |
	 *
	 * 不清 history（历史是审计记录，读完不代表没发生过）。
	 * 没有变化时不落库、不广播。
	 *
	 * @returns `unread` = 清完之后的那张卡上的标记
	 */
	markSeen(
		workspaceId: WorkspaceId,
		cardId: string,
		reader: UpdateReader,
	): Promise<{ readonly ok: true; readonly unread: CardUnread } | Failure>;

	/* ── 工具权限（模型见 `permission.ts` 顶部） ── */

	/**
	 * 读**完整四档策略**（通用 / 组 / 组成员 / 独立）。
	 *
	 * ⚠ 返回的是**增量**集合，不是生效集。生效集用 `effectiveToolsOf(ref)`。
	 */
	getToolPolicies(): ToolPolicyStore;
	/**
	 * 算一个模板的**生效工具集** = `BASE ∪ common ∪ 命中的组 ∪ 独立档`。
	 *
	 * @returns 去重、稳定顺序（先 BASE 原序，再按档位叠加）
	 */
	effectiveToolsOf(templateRef: string): readonly string[];

	/**
	 * **通用档**：所有工作卡都吃这份增量。
	 *
	 * @param delta 传空数组 = 清掉通用档
	 */
	setCommonPolicy(delta: ToolPolicyDelta): Promise<{ readonly ok: true } | Failure>;
	/**
	 * **组档**：给一个组设增量。组内所有模板都吃。
	 *
	 * ⚠ 组名不存在时自动创建（只是名字，不校验"组是否已存在"）。
	 *   只设策略不设成员 ⇒ 组存在但没人，谁都不生效 —— 合法状态。
	 *
	 * @param groupName 用户起的名字
	 * @param delta 传空数组 = 清掉这个组的增量（组成员保留）
	 */
	setGroupPolicy(groupName: string, delta: ToolPolicyDelta): Promise<{ readonly ok: true } | Failure>;
	/**
	 * **独立档**：只对这一个模板生效。
	 *
	 * ⚠ **保守旧名字**（dsh 已有工具调它），语义从「唯一一档」变成「四档之一」。
	 *
	 * @param templateRef 模板 ref（会校验存在性 —— 这是唯一校验的粒度）
	 * @param delta 传空数组 = 清掉该模板的独立档
	 */
	setTemplatePolicy(
		templateRef: string,
		delta: ToolPolicyDelta,
	): Promise<{ readonly ok: true } | Failure>;

	/**
	 * 设置一个组的**成员**（`templateRef` 列表）。
	 *
	 * ⚠ **不校验模板是否存在** —— 用户「无所谓是否存在」。
	 *   组里有个不存在的模板名只会静默不生效。
	 */
	setGroupMembers(
		groupName: string,
		templates: readonly string[],
	): Promise<{ readonly ok: true } | Failure>;
	/** 删掉一个组（策略 + 成员一起删）。幂等：组不存在也算成功。 */
	removeGroup(groupName: string): Promise<{ readonly ok: true } | Failure>;

	/**
	 * 改**某一个 scope** 的工具权限（tool contract v2，用户 `2026-11-21`）。
	 *
	 * ## 三个 scope
	 *
	 * | scope | 含义 | 存储 |
	 * |---|---|---|
	 * | `{ tier: 'unclaimed' }` | 没持有工作卡时的额外权限 | `unclaimed`（v2 新增） |
	 * | `{ tier: 'claimed' }` | 持有工作卡时的额外权限 | 原 `common` |
	 * | `{ templateRef }` | 某个工作模板的额外权限 | 原 `templates[ref]` |
	 *
	 * ## 增量语义（用户原话）
	 *
	 * > 允许的工具数组（和原有的取并集）、移除的工具数组（和原有的取交集）。
	 *
	 * ⇒ `next = (current ∪ allow) \ (current ∩ remove)`。
	 *   remove 只对**已存在**的名字生效（这就是「取交集」）；不在集合里的记进
	 *   `ignoredRemovals`，不报错（幂等，重复移除同一项不会失败）。
	 *
	 * ## ⚠ 硬底线：`BASE_TOOLS` 不能被移除
	 *
	 * 用户 `2026-11-13` 的裁定（放手永远允许 / 领取后能转态）靠 BASE 是常量保证。
	 * 允许从「未领取档」移除 BASE 工具 = 能让 AI 把自己锁死。
	 * ⇒ BASE 里的名字：`allow` 里出现视为已满足（记 `alreadyBase`），
	 *   `remove` 里出现拒绝执行（记 `protectedRemovals`），**不报错但明确告知**。
	 *
	 * @returns 该 scope 的**新配置**（不含 BASE）+ 生效/忽略明细
	 */
	setToolPolicyScope(input: ToolPolicyScopeInput): Promise<{ readonly ok: true; readonly change: ToolPolicyScopeChange } | Failure>;

	/* ── 工具组图（issue #66：组 / 组包含组 的后端真值） ── */

	/**
	 * 读**整张工具组图**（kv 键 `toolGraph:v1`）。
	 *
	 * 键不存在 ⇒ 空图（`groups: []` / `edges: []`），**不是错误**
	 * —— 旧 profile 本来就没有这张图。
	 *
	 * ⚠ 返回**冻结**的文档：缓存直接交出去，改它等于改缓存。
	 */
	getToolGraph(): ToolGraphDoc;

	/**
	 * 整图覆盖写入（`PUT /api/tool-graph` 与将来的 AI 工具共用）。
	 *
	 * ## 校验在 core（与所有写方法同一条不变量）
	 *
	 * 路由只把 JSON body 原样交进来 —— 形状 / 组名重复 / 非组出边 /
	 * 自环 / 重复边 / 成环 / 悬空组引用**全部在这里判**，判定复用
	 * `tool-graph.ts` 那份环检测（一份实现，不重写）。
	 * 拒绝时**不落库**。
	 *
	 * ## 坏数据的保护
	 *
	 * 启动时发现 kv 里的图坏了 ⇒ 空图 + warn（不许 500）；用户第一次
	 * 保存时**先**把坏值备份到 `toolGraph:corrupt:<时间戳>`，**再**覆盖。
	 *
	 * @param raw 不可信的 body / 文档 —— 形状判定全在本方法内
	 */
	setToolGraph(raw: unknown): Promise<ToolGraphDocResult>;

	/* ── UI 权限档位（持久化在 kv；默认见 permission.ts） ── */

	/** 读 UI 权限档位（用户授权 AI 能不能领卡 / 采纳草稿）。 */
	getCardActionLevel(): CardActionLevel;
	/** 写 UI 权限档位（落 kv，下次启动仍在）。 */
	setCardActionLevel(level: CardActionLevel): Promise<void>;
	/**
	 * 判定一次**领卡类动作**（v2 合并工具后按动作判，不按工具名）。
	 *
	 * `adopt` / `claim` / `release` 三个动作必须过 UI 权限（用户第二轮）：
	 * UI 没打开对应档位 ⇒ 拒绝，并给出「如果用户授意，由用户开哪一档」。
	 *
	 * `release` 永远放行（放手，否则 AI 会被卡锁死）——旧裁定不变。
	 *
	 * ⚠ **agent 侧的档位与判定不在本接口里**（`2026-11-23`）：那套是
	 *   `@taskboard/dsh-tools` 的 `ToolGuardLevel` + `judgeToolCall`。
	 *   core 不知道也不干涉它。
	 */
	judgeCardAction(action: CardActionName): CardActionVerdict;

	/**
	 * 读「角色为 `ai` 的改卡状态操作允不允许」这个总闸。
	 *
	 * 用户 `2026-11-23`：
	 * > 「core提供的后端里面有一个开关设置和权限。用指令和UI可以改这个开关。
	 * >   然后会限制改卡状态的角色为ai的部分的操作。」
	 *
	 * **拦的是角色，不是能力**：`user` 点按钮、`system` 自动重算**都不受影响**。
	 */
	getAiStateChangeAllowed(): boolean;
	/** 写这个总闸（落 kv，下次启动仍在）。 */
	setAiStateChangeAllowed(allowed: boolean): Promise<void>;

	/* ── 写 ── */
	/**
	 * 建卡。
	 *
	 * ## 取代（issue #86，用户 `2026-11-30`）
	 *
	 * > 取代不能撤销。如果不是终结态，则变为取消姿态。可以链取代。
	 * > 因为本质上就是创建一个新卡，并描述了一个关系。并且取代可以同时取代多目标。
	 *
	 * `relations.links` 里每一条 `supersedes`：
	 * · 新卡历史补一条 `action: 'supersede'`（`detail.superseded` = 旧卡编号）；
	 * · 旧卡**非终结态** ⇒ 置「取消」，历史 `actor: 'system'` +
	 *   `detail.reason: 'superseded'`（联 `supersededBy`）；
	 * · 旧卡**已是终结态** ⇒ 状态不变（不重复写）；
	 * · 多目标 / 链式都天然支持（关系是数组，每次建卡各自级联）。
	 *
	 * ⚠ **没有撤销入口**：本接口不提供「解除取代」，`update` 也碰不到 `relations`。
	 */
	create(input: CreateInput): Promise<CreateResult>;
	/**
	 * 按 **JSON Pointer 路径**替换卡的内容（tool contract v2）。
	 *
	 * 用户 `2026-11-21`：
	 * > 参数为**一个编号和一个空间，和一个 JSON 路径，一个 JSON object**。
	 * > **JSON 路径之后的全部内容被这个 object 覆盖掉**（替换语义，不是合并）。
	 *
	 * 「内容」= 卡的**模板内 JSON**：`{ [sectionKey]: actionPayload }`（用户裁定）。
	 * ⇒ 这个入口**碰不到** title / status / holders / history / unread / relations，
	 *   所以不存在「用路径绕过状态机或改审计」的通路。
	 *
	 * 步骤：读卡 → 拼路径 → 替换 → **整份内容重新过模板校验** → 落库（走 `withHistory`）。
	 *
	 * @param pointer JSON Pointer（`''` = 替换整个内容对象；`-` = 数组末尾追加）
	 * @param value 替换值
	 * @param actor 谁改的（AI 工具传 `'ai'`）
	 * @returns 更新后的卡 + 合并后的完整内容（工具层直接回给模型）
	 */
	replaceContentAt(
		workspaceId: WorkspaceId,
		cardId: string,
		pointer: string,
		value: unknown,
		actor?: Actor,
	): Promise<{ readonly ok: true; readonly card: Card; readonly content: Readonly<Record<string, unknown>> } | Failure>;
	/**
	 * 改标题 / 备注 / 章节（整体替换，不是增量合并）。
	 */
	update(
		workspaceId: WorkspaceId,
		cardId: string,
		patch: {
			readonly title?: string;
			readonly note?: string;
			readonly content?: unknown;
		},
		/**
		 * 谁改的。默认 `'user'`。
		 *
		 * ⚠ **每个入口都应显式传。** 默认值让「忘了传」和「故意传 user」
		 * 变成同一件事 —— 两者都编译通过、都运行正常、都不报错。
		 * 而后果是静默的：AI 忘了标 `'ai'` ⇒ 那些改动被记成用户改的。
		 */
		actor?: Actor,
	): Promise<{ readonly ok: true; readonly card: Card } | Failure>;
	/** 墓碑标记（只有草稿能删）。 */
	remove(
		workspaceId: WorkspaceId,
		cardId: string,
		/** 谁删的。默认 `'user'`。语义同 `update` 的 `actor`。 */
		actor?: Actor,
	): Promise<{ readonly ok: true; readonly card: Card } | Failure>;

	/* ── 状态转移 ──
	 *
	 * 判定在 `@taskboard/protocol` 的 `judgeTransition`（纯函数），
	 * 改卡在 `transition.ts`（纯函数），本层只做「读卡 → 判定 → 落库 → 沿树重算」。
	 *
	 * 每个写方法都返回 `recomputed`：沿 `parent` 链被连带改动的父卡。
	 * 调用方需要刷新它们，否则界面会拿着旧状态。
	 */

	/**
	 * 采纳：草稿 → 按类别进「提交」或「需要授权」；同时写 `adoptedAt`。
	 *
	 * ## `allowAiAdopt` —— 「自动工作」模式的唯一差异
	 *
	 * 用户 `2026-11-14`：「自动工作和工作的区别就是 ai 自己采纳草稿。」
	 *
	 * | 情况 | 结果 |
	 * |---|---|
	 * | `actor === 'user'` | 照常放行（不管 `options`） |
	 * | `actor === 'ai'` + `allowAiAdopt !== true` | 拒绝（`AI_CANNOT_ADOPT`） |
	 * | `actor === 'ai'` + `allowAiAdopt === true` | 放行（`cardLevel === 'adopt'`） |
	 *
	 * ⚠ **`allowAiAdopt` 由调用方按当前档位传**（`dsh` 侧：`{ allowAiAdopt: cardLevel === 'adopt' }`）。
	 *   core 不认识「档位」，只认识这一个开关 —— 否则要把 `CardActionLevel` 灌进 core 的每个方法。
	 *
	 * ⚠ **`protocol` 的 `BUTTON_ACTIONS` 不改**：那张表是「谁可以点哪个按钮」的全局真值，
	 *   在这里放开 AI 会让**所有场景**都允许 AI 采纳（包括未允许采纳草稿的档位）。
	 */
	adopt(
		workspaceId: WorkspaceId,
		cardId: string,
		actor: Actor,
		options?: { readonly allowAiAdopt?: boolean },
	): Promise<StatusWriteResult>;
	/**
	 * 领取：把「执行权限」发给一个 AI 身份。
	 *
	 * ## claim 是**权限边界**，不是并发锁（用户 `2026-11-13`）
	 *
	 * > 一次一张要的。因为自动化下。就是工作卡给的权限。这是为了防止越狱。
	 * > 比如编写代码是没有命令行的。跑一边要另外开卡。这也是为了记录流程。
	 * > 而只能一个人领取其实没啥用。那是为了防止两个ai一起做。
	 * > 应该有任何人领取，就是进行中。然后显示有谁拿了。
	 * > 现在不限制一个卡只能被一个拿，应该就没问题了。
	 *
	 * | 规则 | 内容 |
	 * |---|---|
	 * | 只对工作卡 | 目标 / 设计 / 记录在纯聊天里就能做，不需要执行权限 ⇒ 领取被拒 |
	 * | 可多人持有 | 同一张卡能被多个 holder 同时持有（`Card.holders` 是列表） |
	 * | 一次一张 | 每个 holder 名下只能有**一张**处理中的**工作**卡 |
	 * | **依赖必须成功** | 用户 `2026-11-30`：「必须成功」⇒ 失败 / 取消 / 拒绝都拦；系统给下游建「阻碍」（issue #85） |
	 *
	 * ⚠ 「AB 都持有 X ⇒ AB 都不能领 Y」—— X 是工作卡，各自占了自己那份配额。这是用户明确要的。
	 * ⚠ 重复 claim 同一张卡**幂等**：不重复追加、不报错。
	 *
	 * @param actor 谁点的（只影响 `history`，**不影响任何判定**）
	 * @param holder **AI 消息循环 id / 会话 id**（必传）。
	 *   用户点按钮是「代 AI 指派」，此时也传那个 AI 的 holder。
	 */
	claim(
		workspaceId: WorkspaceId,
		cardId: string,
		actor: Actor,
		holder: string,
	): Promise<StatusWriteResult>;
	/**
	 * 释放：把自己从持有者里移除。
	 *
	 * - 自己不在列表里 ⇒ 拒（并列出当前持有者）；
	 * - 移除后列表还有别人 ⇒ **状态不变**；
	 * - 移除后列表空了 ⇒ 状态回「提交」。
	 *
	 * @param holder 谁在释放（必须是持有者之一）
	 */
	release(
		workspaceId: WorkspaceId,
		cardId: string,
		actor: Actor,
		holder: string,
	): Promise<StatusWriteResult>;
	/**
	 * 通用状态转移。
	 *
	 * @param trigger `'button'`（人点界面）/ `'ai'`（模型调工具）。
	 *                **由调用方写死，不从前端传** —— 否则前端传 `button` 就能冒充用户。
	 */
	transition(
		workspaceId: WorkspaceId,
		cardId: string,
		to: TaskState,
		trigger: 'button' | 'ai',
	): Promise<StatusWriteResult>;
	/**
	 * 沿 `parent` 链向上重算并落库。
	 *
	 * **自动计算绝不产出终结态** —— 候选只来自 `AUTO_STATES`。
	 * @returns 被改动的父卡（自底向上）
	 */
	recomputeUpward(workspaceId: WorkspaceId, cardId: string): Promise<readonly Card[]>;
	/**
	 * 「接下来能去哪」—— **读**，不改任何东西（tool contract v2）。
	 *
	 * 用户 `2026-11-21`：
	 * > 目标字符串为空时，展示接下来可转移的目标和条件目标。
	 *
	 * 每个目标带：动作（采纳/领取/释放/普通转移）、AI 能不能做、
	 * 现在能不能执行、不能执行的具体原因与卡死的卡（依赖 / 子任务 / 配额）。
	 *
	 * @param holder 当前调用者（判领取/释放准入用；省略 = 没有身份）
	 */
	transitionAdvice(workspaceId: WorkspaceId, cardId: string, holder?: string): TransitionAdvice | Failure;

	/* ── 模板 / 类别 / 领域 / action 注册面 ── */
	templates(): TemplateRegistry;
	kinds(): KindRegistry;
	domains(): DomainRegistry;
	actions(): ActionRegistry;
	/**
	 * **校验端口**（issue #6 第 3 项）。
	 *
	 * 返回的**就是本实例正在用的那个端口**：注入过就返回注入的，否则返回 core 的
	 * 默认实现。宿主行把它 `provide(SERVICES.validation, …)` 出去，别的插件行就能
	 * 拿到同一份校验（而不是各自 `new` 一个缓存、各自订阅注册表）。
	 *
	 * ⚠ 这是**读**接口：换实现走 `TaskboardOptions.validation`，不从返回值改。
	 */
	validation(): TaskboardValidation;
	listTemplates(): readonly TemplateSummary[];
	templateMeta(ref: string): TemplateMeta | undefined;
	/** 上一次目录加载的错误。 */
	templateErrors(): readonly { readonly file: string; readonly message: string }[];
	/**
	 * 所有模板**实际用到**的 action type（去重 + 排序）。
	 *
	 * ## 为什么需要这个
	 *
	 * 用户 `2026-11-18`：
	 * > 「core看着模板，说我这里需要什么什么……
	 * >  ui在和core接通的时候，core就看ui给的注册。如果没有对应的，就进行警告。」
	 *
	 * 现有 `listTemplates()` 返回的 `TemplateSummary` **不含 sections**
	 * ⇒ 客户端拿不到「模板需要哪些 action」。这个方法补上那一半。
	 *
	 * ⚠ 是「**模板用到的**」，不是「`BUILTIN_ACTIONS` 里的」：
	 *   某个 action 可能暂时没有模板用 —— 那种情况不需要渲染器，
	 *   不该进 ① 的比对集合（否则会对 UI 喊「你缺一个没人用的渲染器」）。
	 */
	requiredActions(): readonly string[];

	/** 关闭底层资源。 */
	close(): Promise<void>;
}
