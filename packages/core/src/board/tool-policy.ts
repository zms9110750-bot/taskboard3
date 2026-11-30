/**
 * 工具权限门面的实现：四档增量策略 + 工具组图（issue #66）。
 *
 * 纯搬家自 `index.ts` 的 `createTaskboard`（无行为变化）。收在一个模块里的理由是
 * 「一起变」：策略表与组图各是一份**可变缓存**（初值从 kv 读一次，写入时同步更新缓存
 * + 整体写回），坏值备份、组名清洗、BASE 硬底线都在同一条写路径上。
 *
 * 纯判定（`BASE_TOOLS` / `effectiveToolsOf` / `isBaseTool`）仍在 `permission.ts`；
 * 本文件只负责「存」与「门面方法」。
 */

import { ErrorCode, failure, type Failure } from '@taskboard/protocol';

import { effectiveToolsOf, isBaseTool } from '../permission.ts';
import type { CardStore } from '../ports.ts';
import type { TemplateRegistry } from '../template/registry.ts';
import { TOOL_GRAPH_KEY, validateToolGraphDoc, type ToolGraphDoc } from '../tool-graph-doc.ts';

import type { Taskboard } from './api.ts';
import { readToolGraphCache } from './graph-cache.ts';
import { cleanDelta, cleanName, readDelta, readDeltaMap } from './policy-kv.ts';

/** 工具权限门面需要的宿主能力（都由 `createBoardContext` 提供）。 */
export interface ToolPolicyHost {
	readonly store: CardStore;
	/** 组图坏值的备份键要用的时间来源（构造时读一次）。 */
	readonly now: () => number;
	/** `setTemplatePolicy` / `setToolPolicyScope` 校验模板存在性用。 */
	readonly templates: TemplateRegistry;
}

/** 本簇的公开面。`api` 就是 `Taskboard` 上属于工具权限的那一组方法。 */
export interface ToolPolicyOps {
	readonly api: Pick<
		Taskboard,
		| 'getToolPolicies'
		| 'effectiveToolsOf'
		| 'setCommonPolicy'
		| 'setGroupPolicy'
		| 'setTemplatePolicy'
		| 'setToolPolicyScope'
		| 'setGroupMembers'
		| 'removeGroup'
		| 'getToolGraph'
		| 'setToolGraph'
	>;
}

/** 空名字的失败。 */
function emptyNameFailure(what: string): Failure {
	return failure(ErrorCode.FIELD_REQUIRED, `${what}不能为空。`, {
		issues: [{ path: '/name', message: '必填' }],
	});
}

export function createToolPolicyOps(host: ToolPolicyHost): ToolPolicyOps {
	const { store, now, templates } = host;

	/* ── 工具权限的状态（见 `permission.ts`） ── */

	/**
	 * kv 里的键：**四档策略**（一张表存全部，改动频率极低）。
	 *
	 * ## ⚠ v1 → v2 不迁移
	 *
	 * `v1` 是旧的 `{ [templateRef]: extra }` 平铺结构。新结构是
	 * `{ common, groups, groupMembers, templates }` —— 形状完全不同。
	 *
	 * 用户说过旧数据不需要迁移 ⇒ **直接换键，旧值不读也不删**
	 * （留着不碍事；真要清，`kvSet('toolPolicy:v1', undefined)` 一行）。
	 */
	const TOOL_POLICY_KEY = 'toolPolicy:v2';
	// TODO(审查): 键名无 `taskboard.` 前缀，与 `taskboard.permission.*` 不一致；dsh-tools 无迁移/清理依赖（lead 已确认），改名要迁移，本次只记不改。

	/**
	 * 策略缓存 —— **初值从 kv 读一次**，之后写入时同步更新 + 整体写回。
	 *
	 * 为什么缓存：`judgeToolCall` 每次工具调用都要读它，而它是同步纯判定；
	 * 每次去 `kvGet` + `JSON.parse` 不值得。
	 *
	 * ⚠ 缓存是**可变的**（`common` / `groups` 等字段会被赋值）——
	 *   因为 `setCommonPolicy` 这类方法是"改一个档位再整体写回"。
	 *   对外 `getToolPolicies()` 返回的是**浅拷贝**，防止调用方改到缓存。
	 */
	const toolPolicies: {
		unclaimed: readonly string[];
		common: readonly string[];
		groups: Record<string, readonly string[]>;
		groupMembers: Record<string, readonly string[]>;
		templates: Record<string, readonly string[]>;
	} = (() => {
		const raw = store.kvGet(TOOL_POLICY_KEY);
		const empty = {
			unclaimed: [] as readonly string[],
			common: [] as readonly string[],
			groups: {},
			groupMembers: {},
			templates: {},
		};
		if (raw === undefined) return empty;
		try {
			const parsed = JSON.parse(raw) as unknown;
			if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return empty;

			const source = parsed as Record<string, unknown>;
			return {
				/*
				 * v2 新增字段：旧 kv（v1/v2 早期）里没有它 ⇒ 读成空增量。
				 * 不升 key 版本：同一个 JSON 加字段向后兼容，升版本反而要迁移。
				 */
				unclaimed: readDelta(source['unclaimed']),
				common: readDelta(source['common']),
				groups: readDeltaMap(source['groups']),
				groupMembers: readDeltaMap(source['groupMembers']),
				templates: readDeltaMap(source['templates']),
			};
		} catch {
			/* 整个值坏掉 ⇒ 回到空策略（不能因为一条坏记录让权限系统不可用）。 */
			return empty;
		}
	})();

	/** 把策略表整体写回 kv（原子覆盖，不做单条更新）。 */
	const saveToolPolicies = async (): Promise<void> => {
		await store.kvSet(TOOL_POLICY_KEY, JSON.stringify(toolPolicies));
	};

	/*
	 * ── 工具组图缓存（kv：`toolGraph:v1`，issue #66） ──
	 *
	 * 与 `toolPolicies` 同一模式：**初值从 kv 读一次**，写入时同步更新缓存 + 写回。
	 *
	 * 缓存理由更强：`effectiveToolsOf` 在**每次工具调用**（guard）里都要读它，
	 * 每次 `kvGet` + `JSON.parse` + 校验不值得。
	 *
	 * ⚠ 坏值只**记着**不动 —— 等用户第一次保存时先备份再覆盖（`saveToolGraph`）。
	 */
	const graphCache = readToolGraphCache(store.kvGet(TOOL_GRAPH_KEY), now());
	let toolGraph: ToolGraphDoc = graphCache.doc;
	let corruptToolGraph = graphCache.corrupt;

	/**
	 * 把组图整体写回 kv。
	 *
	 * ⚠ **先备份坏值、再覆盖**：备份写失败时异常直接往上抛 ⇒ 主键保持原样
	 *   （不会出现「备份没成功但坏数据已被新图盖掉」）。
	 */
	const saveToolGraph = async (): Promise<void> => {
		if (corruptToolGraph !== undefined) {
			await store.kvSet(corruptToolGraph.backupKey, corruptToolGraph.raw);
			corruptToolGraph = undefined;
		}
		await store.kvSet(TOOL_GRAPH_KEY, JSON.stringify(toolGraph));
	};

	return {
		api: {
			/* ── 工具权限（模型见 permission.ts 顶部） ── */

			getToolPolicies() {
				/*
				 * 浅拷贝（与缓存注释一致）：`unclaimed` / `common` 与各映射的**值数组**
				 * 都是冻结的，所以换一层容器对象 + 换一层映射即可防止调用方改到缓存；
				 * 不必深拷贝。
				 *
				 * ⚠ `graph` 一起带出去（issue #66）：`effectiveToolsOf` 要用它算组的
				 *   包含闭包；而 `getToolPolicies()` 是 guard 拿策略的唯一入口
				 *   （`dsh-agent-guard/src/permission.ts`）⇒ 不带它，guard 与页面
				 *   会对「同一个模板有哪些工具」给出两个答案。
				 */
				return {
					unclaimed: toolPolicies.unclaimed,
					common: toolPolicies.common,
					groups: { ...toolPolicies.groups },
					groupMembers: { ...toolPolicies.groupMembers },
					templates: { ...toolPolicies.templates },
					graph: toolGraph,
				};
			},

			effectiveToolsOf(templateRef) {
				/* 组的工具集来源要图（有图 = 闭包，无图 = `groups[g]`，见 permission.ts）。 */
				return effectiveToolsOf({ ...toolPolicies, graph: toolGraph }, templateRef);
			},

			// TODO(审查): v1 三方法（setCommonPolicy / setGroupPolicy / setTemplatePolicy）与 v2 setToolPolicyScope 并存且写同一缓存 ⇒ 两套会各自演化；建议注明是 v2 的薄包装，可直接改。
			async setCommonPolicy(delta) {
				toolPolicies.common = cleanDelta(delta);
				await saveToolPolicies();
				return { ok: true };
			},

			async setGroupPolicy(groupName, delta) {
				const name = cleanName(groupName);
				if (name === '') return emptyNameFailure('组名');

				toolPolicies.groups[name] = cleanDelta(delta);
				/*
				 * 只设策略不设成员时，组存在但没有成员 ⇒ 谁都不生效。
				 * 那是合法状态（用户刚建组还没拉人），不是错误。
				 */
				await saveToolPolicies();
				return { ok: true };
			},

			async setTemplatePolicy(templateRef, delta) {
				const ref = templateRef.trim();
				if (ref === '') {
					return failure(ErrorCode.FIELD_REQUIRED, '模板 ref 不能为空。', {
						issues: [{ path: '/templateRef', message: '必填' }],
					});
				}

				/*
				 * 模板不存在 ⇒ 拒。这是**唯一**的校验 —— 工具名不校验
				 * （用户：「无所谓是否存在」「没注册的工具本来就不会生效」）。
				 * core 也不知道 dsh 有哪些工具，校验它就是反向依赖。
				 */
				if (!templates.has(ref)) {
					return failure(ErrorCode.TEMPLATE_NOT_FOUND, `模板「${ref}」不存在。`, {
						detail: { templateRef: ref },
					});
				}

				toolPolicies.templates[ref] = cleanDelta(delta);
				await saveToolPolicies();
				return { ok: true };
			},

			async setToolPolicyScope(input) {
				const hasTier = input.tier !== undefined;
				const hasTemplate = input.templateRef !== undefined;
				if (hasTier === hasTemplate) {
					return failure(ErrorCode.FIELD_REQUIRED, 'tier 与 templateRef 必须二选一（正好给一个）。', {
						issues: [{ path: '/tier', message: '与 /templateRef 二选一' }],
					});
				}

				/* ── 1. 定位 scope 与当前配置 ── */
				let scope: 'unclaimed' | 'claimed' | 'template';
				let templateRef: string | undefined;
				let current: readonly string[];
				if (hasTier) {
					if (input.tier === 'unclaimed') {
						scope = 'unclaimed';
						current = toolPolicies.unclaimed;
					} else if (input.tier === 'claimed') {
						scope = 'claimed';
						current = toolPolicies.common;
					} else {
						return failure(ErrorCode.FIELD_REQUIRED, `tier 只能是 unclaimed / claimed；收到「${String(input.tier)}」。`, {
							issues: [{ path: '/tier', message: 'unclaimed | claimed' }],
						});
					}
				} else {
					const ref = (input.templateRef ?? '').trim();
					if (ref === '') {
						return failure(ErrorCode.FIELD_REQUIRED, 'templateRef 不能为空。', {
							issues: [{ path: '/templateRef', message: '必填' }],
						});
					}
					if (!templates.has(ref)) {
						return failure(ErrorCode.TEMPLATE_NOT_FOUND, `模板「${ref}」不存在。`, { detail: { templateRef: ref } });
					}
					scope = 'template';
					templateRef = ref;
					current = toolPolicies.templates[ref] ?? [];
				}

				/* ── 2. 增量运算：next = (current ∪ allow) \ (current ∩ remove) ── */
				const requestedAllow = cleanDelta(input.allow ?? []);
				const requestedRemove = cleanDelta(input.remove ?? []);

				/*
				 * ⚠ BASE 硬底线：allow 里出现 BASE 名字 ⇒ 本来就恒可用（记 alreadyBase）；
				 *   remove 里出现 BASE 名字 ⇒ 拒绝移除（记 protectedRemovals）。
				 *   **不报错**，但把「你这条操作没生效」明确回给调用方，避免静默。
				 */
				const alreadyBase = requestedAllow.filter((name) => isBaseTool(name));
				const protectedRemovals = requestedRemove.filter((name) => isBaseTool(name));
				const allow = requestedAllow.filter((name) => !isBaseTool(name));
				const remove = requestedRemove.filter((name) => !isBaseTool(name));

				const present = new Set(current);
				const next: string[] = [...current];
				const added: string[] = [];
				for (const name of allow) {
					if (present.has(name)) continue;
					present.add(name);
					next.push(name);
					added.push(name);
				}
				const removed: string[] = [];
				const ignoredRemovals: string[] = [];
				for (const name of remove) {
					if (!present.has(name)) {
						ignoredRemovals.push(name);
						continue;
					}
					present.delete(name);
					removed.push(name);
				}
				/* 同时出现在 allow / remove 里的名字：remove 优先（上面的循环顺序保证）。 */
				const configured: readonly string[] = Object.freeze(next.filter((name) => present.has(name)));

				/* ── 3. 落库 ── */
				if (scope === 'unclaimed') toolPolicies.unclaimed = configured;
				else if (scope === 'claimed') toolPolicies.common = configured;
				else if (templateRef !== undefined) {
					/* 清空模板档 ⇒ **删键**（不写 `ref: []`，免得 kv 里留一堆空键）。 */
					if (configured.length === 0) delete toolPolicies.templates[templateRef];
					else toolPolicies.templates[templateRef] = configured;
				}
				await saveToolPolicies();

				return {
					ok: true,
					change: {
						scope,
						...(templateRef === undefined ? {} : { templateRef }),
						configured,
						added: Object.freeze(added),
						removed: Object.freeze(removed),
						ignoredRemovals: Object.freeze(ignoredRemovals),
						protectedRemovals: Object.freeze(protectedRemovals),
						alreadyBase: Object.freeze(alreadyBase),
					},
				};
			},

			async setGroupMembers(groupName, members) {
				const name = cleanName(groupName);
				if (name === '') return emptyNameFailure('组名');

				/*
				 * ⚠ **不校验模板是否存在** —— 用户「无所谓是否存在」。
				 *   组里有个不存在的模板名只会静默不生效（`effectiveToolsOf` 按
				 *   `member` 匹配，那个 ref 永远不会被任何卡命中）。
				 *   校验它反而会在"模板暂时卸载"时拒掉一次合理的批量设置。
				 */
				toolPolicies.groupMembers[name] = Object.freeze(
					[...new Set(members.map((one) => one.trim()).filter((one) => one !== ''))],
				);
				await saveToolPolicies();
				return { ok: true };
			},

			async removeGroup(groupName) {
				const name = cleanName(groupName);
				if (name === '') return emptyNameFailure('组名');

				/* 组名不存在不算错误 —— 幂等删除。 */
				delete toolPolicies.groups[name];
				delete toolPolicies.groupMembers[name];
				await saveToolPolicies();
				return { ok: true };
			},

			/* ── 工具组图（issue #66） ── */

			getToolGraph() {
				/*
				 * 直接交冻文档：`validateToolGraphDoc` 的产出（含 `EMPTY_TOOL_GRAPH`）
				 * 每一层都 `Object.freeze` 过，调用方改不动缓存。
				 */
				return toolGraph;
			},

			async setToolGraph(raw) {
				/*
				 * ⚠ **整图校验在这里**（不在路由）：AI 工具将来也会走同一个方法，
				 *   两边各写一份校验，漏一条就是「路由拒了、工具放行」。
				 */
				const checked = validateToolGraphDoc(raw);
				if (!checked.ok) return checked;

				toolGraph = checked.doc;
				await saveToolGraph();
				return { ok: true, doc: toolGraph };
			},
		},
	};
}
