/**
 * 门面方法簇**共享的依赖面**（`BoardContext`）。
 *
 * 拆分前这些全是 `createTaskboard` 里的闭包变量；现在收成一个显式的只读对象，
 * 由 `board/setup.ts` 造一次，`board/*.ts` 的各簇工厂都只读它。
 *
 * ⚠ 这是**类型**文件：运行时没有这一层，所以它不会引入任何循环依赖。
 *   依赖方向单向：`context.ts` → 各簇（只为类型），各簇 → `context.ts`（type-only）。
 */

import type { Bus } from '../bus.ts';
import type { Card, WorkspaceId } from '../card.ts';
import type { CardStore } from '../ports.ts';
import type { SearchStrategy } from '../search.ts';
import type { ActionRegistry } from '../template/actions.ts';
import type { DomainRegistry } from '../template/domains.ts';
import type { KindRegistry } from '../template/kinds.ts';
import type { TemplateRegistry } from '../template/registry.ts';
import type { TaskboardValidation } from '../validation.ts';
import type { ToolPolicyOps } from './tool-policy.ts';
import type { UiPermissionOps } from './ui-permission.ts';

export interface BoardContext {
	/** 当前时间来源（测试注入用）。省略 = `Date.now`。 */
	readonly now: () => number;
	readonly store: CardStore;
	/**
	 * 搜索**不可注入** —— 用户裁定强耦合（见 `ports.ts` 顶部）。
	 * `createSearch()` 是无参的：状态 → 组名的映射直接 import protocol。
	 */
	readonly search: SearchStrategy;
	readonly templates: TemplateRegistry;
	readonly kinds: KindRegistry;
	readonly domains: DomainRegistry;
	readonly actions: ActionRegistry;
	/** 本实例**正在用**的校验端口（注入的或 core 默认的）。 */
	readonly validation: TaskboardValidation;
	/** 广播总线。省略 = 不广播（生产 / 测试默认）。 */
	readonly bus: Bus | undefined;
	/** 工具权限簇（四档策略 + 组图）的公开面。 */
	readonly toolPolicy: ToolPolicyOps;
	/** UI 权限两轴簇的公开面 + 两个判定口。 */
	readonly uiPermission: UiPermissionOps;
	/** 读一个空间全部卡。 */
	readonly load: (workspaceId: WorkspaceId) => readonly Card[];
	/** 落库 + 广播（**唯一的写卡收口**，见 `setup.ts`）。 */
	readonly persist: (workspaceId: WorkspaceId, card: Card) => Promise<Card>;
	/** 沿 `parent` 链向上重算并落库。 */
	readonly recomputeUpward: (workspaceId: WorkspaceId, cardId: string) => Promise<readonly Card[]>;
	/** 「需要领取」的类别集合 —— 从 `KindDef.needsClaim` 派生。 */
	readonly needsClaimKinds: () => ReadonlySet<string>;
	/** 关闭底层资源（校验端口的 schema 缓存 + 存储）。 */
	readonly close: () => Promise<void>;
}
