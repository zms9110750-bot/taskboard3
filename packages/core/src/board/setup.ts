/**
 * 装配：把 `TaskboardOptions` 变成一份 `BoardContext`。
 *
 * 纯搬家自 `index.ts` 的 `createTaskboard` 前半段（无行为变化）—— 顺序刻意保留：
 * 注册表 → 校验端口 → 内置类别 / 领域 / action / 模板 → 读取器 → 各簇缓存 → 写卡收口。
 */

import type { Card, WorkspaceId } from '../card.ts';
import type { CardStore } from '../ports.ts';
import { createSearch } from '../search.ts';
import { ActionRegistry, BUILTIN_ACTIONS } from '../template/actions.ts';
import { builtinTemplateErrors, builtinTemplates } from '../template/builtin.ts';
import { DomainRegistry, BUILTIN_DOMAINS } from '../template/domains.ts';
import { KindRegistry, BUILTIN_KINDS } from '../template/kinds.ts';
import { TemplateRegistry } from '../template/registry.ts';
import { createDefaultValidation, type TaskboardValidation } from '../validation.ts';
import { recomputeChain } from '../transition.ts';

import type { BoardContext } from './context.ts';
import type { TaskboardOptions } from './options.ts';
import { createToolPolicyOps } from './tool-policy.ts';
import { createUiPermissionOps } from './ui-permission.ts';

export function createBoardContext(options: TaskboardOptions): BoardContext {
	const now = options.now ?? (() => Date.now());
	const store: CardStore = options.store;
	/*
	 * 搜索**不可注入** —— 用户裁定强耦合（见 `ports.ts` 顶部）。
	 * `createSearch()` 是无参的：状态 → 组名的映射直接 import protocol，不再需要注入。
	 */
	const search = createSearch();

	const templates = new TemplateRegistry();
	const kinds = new KindRegistry();
	const domains = new DomainRegistry();
	/* 变更通知由各自的注册表广播；schema 缓存自己订阅（见 `ContentSchemaCache.start`）。 */
	const actions = new ActionRegistry();

	/*
	 * ── 校验端口（issue #6 第 3 项 / 讨论 #8 §5） ──
	 *
	 * 端口形状在 `@taskboard/contracts`（`ValidationPort`），默认实现在 `validation.ts`。
	 * **注入优先、否则回落自己那份** —— 回落不是「降级」，就是改造前的那条代码路径：
	 * 同一个 `ContentSchemaCache` + 同一个 `fromRaw`，只是包了一层端口对象。
	 *
	 * ⚠ 只有自己造的那份才由本实例 `stop()`（注入实现的缓存归注入方）。
	 */
	let validation: TaskboardValidation;
	let stopValidation: (() => void) | undefined;
	if (options.validation === undefined) {
		const fallback = createDefaultValidation(templates, actions);
		validation = fallback.port;
		stopValidation = () => {
			fallback.stop();
		};
	} else {
		validation = options.validation;
		stopValidation = undefined;
	}

	if (options.builtinKinds !== false) for (const kind of BUILTIN_KINDS) kinds.register(kind);
	if (options.builtinDomains !== false) for (const domain of BUILTIN_DOMAINS) domains.register(domain);
	if (options.builtinActions !== false) for (const action of BUILTIN_ACTIONS) actions.register(action);

	/*
	 * 内置模板：**随包自带的配置，在这里（= 启动时）注册一次**。
	 *
	 * 用户 `2026-11-23`：
	 * > 「模板的读取不是 io。而是配置。跟随包的。只在包里面。换句话说这些 yaml
	 * >   字符串相当于启动时就要加载。」
	 * > 「外来的包原则上不该挤进去这个放配置的地方。」
	 *
	 * `builtin.ts` 在本模块被 import 的那一刻就读完了包内的 18 个 YAML
	 * （用 core 自己的 `import.meta.url` 反推包根，**不靠外部传目录**）。
	 *
	 * ⚠ `registerAll` 而不是逐个 `register`：18 个逐个通知会让 schema 缓存白重建 18 次。
	 *
	 * ⚠ 解析走**校验端口**的 `fromRaw`（`2026-11-30`，issue #6 第 3 项）：
	 *   模板定义校验是端口的一件事，加载内置模板是最主要的那条调用链。
	 *   换实现时它也会接住内置模板的解析 —— 所以这里传 `validation.fromRaw`，
	 *   而不是直接 import `loader.ts` 的函数（那个函数是默认实现的一部分）。
	 */
	if (options.builtinTemplates !== false) {
		templates.registerAll(builtinTemplates(validation.fromRaw));
		templates.setErrors(builtinTemplateErrors(validation.fromRaw));
	}

	/** 读一个空间全部卡。 */
	const load = (workspaceId: WorkspaceId): readonly Card[] => store.loadAll(workspaceId);

	/**
	 * 「需要领取」的类别集合 —— 从 `KindDef.needsClaim` 派生，**不写 `'work'` 字面量**。
	 *
	 * 第三方注册的类别自己声明要不要领取，`judgeClaim` 只查这个集合。
	 */
	const needsClaimKinds = (): ReadonlySet<string> =>
		new Set(kinds.list().filter((one) => one.needsClaim).map((one) => one.id));

	/*
	 * ── 工具权限的状态（四档策略 + 组图） ──
	 *
	 * 缓存与写回都由 `board/tool-policy.ts` 拥有；这里只按原有顺序造一次
	 * （kv 的读取顺序与拆分前一致）。
	 */
	const toolPolicy = createToolPolicyOps({ store, now, templates });

	/*
	 * ── UI 权限两条轴（档位 + AI 改状态总闸） ──
	 *
	 * 同上：缓存、写回与判定都在 `board/ui-permission.ts`。
	 */
	const uiPermission = createUiPermissionOps(store);

	/**
	 * 落库 + 返回。
	 *
	 * ## ⚠ 这里是**唯一的广播收口**（原型期脚手架）
	 *
	 * 所有写卡路径都经过本函数 —— `create` / `update` / `remove` / `adopt` /
	 * `claim` / `release` / `transition` / `recomputeUpward` 全部。
	 * ⇒ 在这一处 `emit` 就覆盖了全部卡片写入，不需要在每个方法里各发一次。
	 *
	 * ## 已知代价（刻意接受）
	 *
	 * 一次 `update` 如果连带重算了 2 张父卡，会发出 **3 条** `card:written`。
	 * 消费方会重拉 3 次 —— **这是原型期刻意接受的浪费**，换「一处收口、一处可拆」。
	 *
	 * 合并成一条要等其他写路径也收口、或者干脆拆掉这条管道换成真接口。
	 * 现在合并会引入「批次」概念（begin/chunk/commit），那是给临时脚手架修永久设施。
	 */
	const persist = async (workspaceId: WorkspaceId, card: Card): Promise<Card> => {
		await store.save(workspaceId, card);
		/*
		 * 消息只带「有事发生」+ 被写的那**一张**卡。
		 * 消费方收到后自己 `loadAll` 重拉 —— 不解析细节（见 `bus.ts`）。
		 */
		options.bus?.emit({ type: 'card:written', workspaceId, cards: [card] });
		return card;
	};

	/*
	 * ── 工作空间变更**不广播** ──
	 *
	 * 工作空间 CRUD 写的是 `store.kvSet`（见 `workspace.ts` 的 `writeAll`），
	 * **不经过 `persist`**（那是写卡专用）。
	 *
	 * 早期 `TaskboardMessage.type` 里有一个 `'workspace:written'` 成员，
	 * 但**没有任何路径会发出它** —— 消费方写了处理分支也永远收不到。
	 * 已删掉那个类型成员（`2026-11-15` 清理），只留 `'card:written'`。
	 *
	 * ⇒ 要补空间广播，先给这里加一个收口函数，再往 `TaskboardMessage.type` 里加成员。
	 *   在当前（原型期）不需要：UI 改空间后自己重拉即可。
	 */

	/**
	 * 沿 `parent` 链向上重算并落库。
	 *
	 * **自动计算绝不产出终结态** —— 候选只来自 `recomputeTargetOf`，
	 * 它只会返回 `AUTO_STATES` 的四个成员之一。
	 */
	const recomputeUpward = async (
		workspaceId: WorkspaceId,
		cardId: string,
	): Promise<readonly Card[]> => {
		const cards = load(workspaceId);
		const steps = recomputeChain(cardId, cards, now());
		const changed: Card[] = [];
		for (const step of steps) {
			await persist(workspaceId, step.card);
			changed.push(step.card);
		}
		return changed;
	};

	/** 关闭底层资源：只 `stop()` 自己造的那份校验缓存（注入的归注入方）。 */
	const close = async (): Promise<void> => {
		stopValidation?.();
		await store.close();
	};

	return {
		now,
		store,
		search,
		templates,
		kinds,
		domains,
		actions,
		validation,
		bus: options.bus,
		toolPolicy,
		uiPermission,
		load,
		persist,
		recomputeUpward,
		needsClaimKinds,
		close,
	};
}
