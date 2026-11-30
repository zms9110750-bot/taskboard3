/**
 * 工具权限测试 —— **两条正交轴**。
 *
 * ```
 * UI 轴   CardActionLevel  no-claim | claim | adopt      ← 用户授权任务板动作
 * 宿主轴  ToolGuardLevel   off | manage | manage-edit     ← 宿主管不管工具调用
 * ```
 *
 * ## 判定分两段（顺序是规则）
 *
 * - **第一段**：`release` / `claim` / `adopt` —— 只看 `cardLevel`，**不看 `toolLevel`**；
 * - **第二段**：其它工具 —— 只看 `toolLevel`（`off` 全放行 / `manage` 按 BASE + 四档 /
 *   `manage-edit` 另放开权限管理工具）。
 *
 * ## 本文件最关键的三条
 *
 * 1. **两段互不干扰**：`toolLevel='off'` 时 `no-claim` 档的 `taskboard_claim` 仍被拒。
 * 2. **穷举矩阵**：3 × 3 × 关键工具名，全表验一遍。
 * 3. **卡死回归**：`release` / `transition` 永不因为权限配置被拒。
 */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import {
	BASE_TOOLS,
	EMPTY_POLICY_STORE,
	EXECUTION_TOOLS,
	POLICY_TOOLS,
	READONLY_TOOLS,
	createTaskboard,
	effectiveToolsOf,
	type Card,
	type CardActionLevel,
	type CardStore,
	type Taskboard,
	type ToolPolicyStore,
} from '@taskboard/core';
import {
	judgeToolCall,
	readToolGuardLevelOf,
	writeToolGuardLevel,
	type PermissionFacts,
	type ToolGuardLevel,
} from '../src/tool-guard.ts';

/**
 * 最小内存 store。
 *
 * ⚠ **不 import core 的 `test/memory-store.ts`**：那是 core 的测试私有文件，没有
 *   从包入口导出，跨包相对路径会穿过包边界。这里只需要 `CardStore` 那 5 个方法。
 */
function createMemoryStore(): CardStore {
	const tables = new Map<string, Map<string, Card>>();
	const kv = new Map<string, string>();
	return {
		loadAll(workspaceId: string): readonly Card[] {
			return [...(tables.get(workspaceId)?.values() ?? [])];
		},
		async save(workspaceId: string, card: Card): Promise<void> {
			const table = tables.get(workspaceId) ?? new Map<string, Card>();
			table.set(card.id, card);
			tables.set(workspaceId, table);
		},
		kvGet(key: string): string | undefined {
			return kv.get(key);
		},
		async kvSet(key: string, value: string | undefined): Promise<void> {
			if (value === undefined) kv.delete(key);
			else kv.set(key, value);
		},
		async close(): Promise<void> {
			/* 故意不清 —— 「关掉句柄，磁盘还在」，见 core/test/memory-store.ts 文件头。 */
		},
	};
}

/**
 * 造一个模板定义。
 *
 * ⚠ **不加 `TemplateDef` 返回标注**：core 的公开入口不导出这个类型（它是内部
 *   类型），从深路径 import 会让测试跑不了源码（规则 6）。不标注时，
 *   `templates().register()` 的形参类型会做结构化校验 —— 效果一样。
 */
function makeTemplate(ref: string, kind: string) {
	return {
		ref,
		displayName: ref,
		kind,
		domain: '核心',
		codePrefix: 'P',
		usage: '',
		description: '',
		sections: [
			{ id: 'body', label: '正文', hint: '', action: 'text', defaultPayload: { $type: 'text' } },
		],
		derives: [],
	};
}

const ALL_CARD_LEVELS: readonly CardActionLevel[] = ['no-claim', 'claim', 'adopt'];
const ALL_TOOL_LEVELS: readonly ToolGuardLevel[] = ['off', 'manage', 'manage-edit'];

/** 空策略。 */
const NO_POLICIES: PermissionFacts = { policies: EMPTY_POLICY_STORE };

/** 造一份策略（各档可选）。 */
function makeStore(over: Partial<ToolPolicyStore> = {}): ToolPolicyStore {
	return {
		/*
		 * `unclaimed` 是 tool contract v2 新增的档（`permission.ts:261`）——
		 * 「没有持有工作卡时额外允许的工具」。旧夹具漏了它，tsc 才报 TS2741。
		 */
		unclaimed: over.unclaimed ?? [],
		common: over.common ?? [],
		groups: over.groups ?? {},
		groupMembers: over.groupMembers ?? {},
		templates: over.templates ?? {},
	};
}

type HeldCards = readonly { readonly templateRef: string }[];

/** 判一次（只看 ok）。 */
function judge(
	cardLevel: CardActionLevel,
	toolLevel: ToolGuardLevel,
	toolName: string,
	heldCards: HeldCards = [],
	policies: ToolPolicyStore = EMPTY_POLICY_STORE,
): boolean {
	return judgeToolCall({ cardLevel, toolLevel, toolName, heldCards }, { policies }).ok;
}

/** 判一次并返回拒绝理由（放行时返回空串）。 */
function reasonOf(
	cardLevel: CardActionLevel,
	toolLevel: ToolGuardLevel,
	toolName: string,
	heldCards: HeldCards = [],
	policies: ToolPolicyStore = EMPTY_POLICY_STORE,
): string {
	const verdict = judgeToolCall({ cardLevel, toolLevel, toolName, heldCards }, { policies });
	return verdict.ok ? '' : verdict.reason;
}

/**
 * 「按实例判定」的闭包 —— 迁移前 core 的 `tb.judgeToolCall(input)` 就是这个语义。
 *
 * 搬家后三样输入各归其主：`cardLevel` / `policies` 从 core 实例读，
 * `toolLevel` 从本包的 kv 读。保留这个形状让迁过来的断言**一行都不用改**。
 */
function judgeOf(tb: Taskboard, store: CardStore) {
	return (input: { readonly toolName: string; readonly heldCards?: HeldCards }): { readonly ok: boolean } =>
		judgeToolCall(
			{
				cardLevel: tb.getCardActionLevel(),
				toolLevel: readToolGuardLevelOf(store),
				toolName: input.toolName,
				heldCards: input.heldCards ?? [],
			},
			{ policies: tb.getToolPolicies() },
		);
}

/* ────────────────────────── BASE 清单 ────────────────────────── */

describe('BASE_TOOLS：9 个，全部 taskboard_*', () => {
	it('★ 恰好 9 个', () => {
		assert.equal(BASE_TOOLS.length, 9);
	});

	it('★ 全部以 taskboard_ 开头', () => {
		for (const tool of BASE_TOOLS) {
			assert.ok(tool.startsWith('taskboard_'), `${tool} 不是任务板工具`);
		}
	});

	it('含 9 个任务板工具（tool contract v2 名字，逐个断言）', () => {
		const expected = [
			'taskboard_workspaces',
			'taskboard_cards',
			'taskboard_card',
			'taskboard_raw_card',
			'taskboard_definitions',
			'taskboard_create',
			'taskboard_update',
			'taskboard_update_note',
			'taskboard_transition',
		];
		assert.deepEqual([...BASE_TOOLS].sort(), [...expected].sort());
	});

	it('★ 6 个只读类一个都不在 BASE 里（逐个断言）', () => {
		for (const tool of ['read_file', 'glob', 'grep', 'web_search', 'web_fetch', 'todo_write']) {
			assert.equal(BASE_TOOLS.includes(tool), false, `BASE 不该含 ${tool}`);
			assert.ok(READONLY_TOOLS.includes(tool), `${tool} 应当在 READONLY_TOOLS 名单里`);
		}
	});

	it('★ 执行类一个都不在 BASE 里', () => {
		for (const tool of EXECUTION_TOOLS) {
			assert.equal(BASE_TOOLS.includes(tool), false, `BASE 不该含执行类 ${tool}`);
		}
	});

	it('只读类在 manage 档、无卡时被拒', () => {
		for (const tool of READONLY_TOOLS) {
			assert.equal(judge('claim', 'manage', tool), false, `${tool} 无卡时必须被拒`);
		}
	});

	it('BASE 里没有重复项', () => {
		assert.equal(new Set(BASE_TOOLS).size, BASE_TOOLS.length);
	});

	it('★ BASE 在 manage / manage-edit 下、无卡时都放行（claim 档）', () => {
		for (const toolLevel of ['manage', 'manage-edit'] as const) {
			for (const toolName of BASE_TOOLS) {
				assert.ok(
					judge('claim', toolLevel, toolName, []),
					`cardLevel=claim + toolLevel=${toolLevel} + ${toolName} 应放行`,
				);
			}
		}
	});
});

/* ────────────────────────── POLICY_TOOLS ────────────────────────── */

describe('POLICY_TOOLS：只有 manage-edit 放行', () => {
	it('不在 BASE / 执行类 / 只读类里', () => {
		for (const tool of POLICY_TOOLS) {
			assert.equal(BASE_TOOLS.includes(tool), false, `${tool} 不该在 BASE 里`);
			assert.equal(EXECUTION_TOOLS.includes(tool), false);
			assert.equal(READONLY_TOOLS.includes(tool), false);
		}
	});

	it('★ off 放行 / manage 拒绝 / manage-edit 放行（三档逐个）', () => {
		for (const tool of POLICY_TOOLS) {
			assert.ok(judge('claim', 'off', tool), `${tool} 在 off 下应放行`);
			assert.equal(judge('claim', 'manage', tool), false, `${tool} 在 manage 下必须拒绝`);
			assert.ok(judge('claim', 'manage-edit', tool), `${tool} 在 manage-edit 下应放行`);
		}
	});

	it('★ manage 下的拒绝理由必须点明需要「允许编辑档位权限」', () => {
		for (const tool of POLICY_TOOLS) {
			const reason = reasonOf('claim', 'manage', tool);
			assert.ok(reason.includes('允许编辑档位权限'), reason);
		}
	});

	it('★ 就算把 POLICY_TOOLS 写进四档增量，manage 下仍拒绝', () => {
		const policies = makeStore({
			common: POLICY_TOOLS,
			groups: { g: POLICY_TOOLS },
			groupMembers: { g: ['writeCode'] },
			templates: { writeCode: POLICY_TOOLS },
		});
		for (const tool of POLICY_TOOLS) {
			assert.equal(
				judge('claim', 'manage', tool, [{ templateRef: 'writeCode' }], policies),
				false,
				`${tool} 靠领卡不该获得`,
			);
		}
	});

	it('用一本 BASE 工具当对照：manage 下放行（证明不是所有工具都被 manage 拒）', () => {
		assert.ok(judge('claim', 'manage', 'taskboard_cards', []));
	});
});

/* ────────────────────────── ★ 两段正交（最重要） ────────────────────────── */

describe('★ 两条轴正交：第一段不受 toolLevel 影响', () => {
	it('★ toolLevel=off + cardLevel=no-claim + taskboard_claim ⇒ 拒（第一段不受第二段影响）', () => {
		assert.equal(judge('no-claim', 'off', 'taskboard_claim'), false);
		const reason = reasonOf('no-claim', 'off', 'taskboard_claim');
		assert.ok(reason.includes('不允许领卡'), reason);
	});

	it('★ toolLevel=off + cardLevel=no-claim + taskboard_adopt ⇒ 拒', () => {
		assert.equal(judge('no-claim', 'off', 'taskboard_adopt'), false);
		assert.ok(reasonOf('no-claim', 'off', 'taskboard_adopt').includes('不允许采纳草稿'));
	});

	it('★ toolLevel=manage + cardLevel=adopt + taskboard_adopt ⇒ 放行', () => {
		assert.ok(judge('adopt', 'manage', 'taskboard_adopt'));
	});

	it('★ toolLevel=manage-edit + cardLevel=adopt + taskboard_adopt ⇒ 放行', () => {
		assert.ok(judge('adopt', 'manage-edit', 'taskboard_adopt'));
	});

	it('★ toolLevel=off + 任意非领卡类工具（无卡）⇒ 放行', () => {
		for (const toolName of [
			'bash',
			'write',
			'read_file',
			'web_search',
			'unknown_tool',
			'taskboard_create',
			'taskboard_transition',
			'taskboard_tool_policy',
		]) {
			assert.ok(judge('no-claim', 'off', toolName), `off 下 ${toolName} 应放行`);
		}
	});

	it('★ 第二段拒绝不影响第一段：manage + claim 档 + 无卡 + claim ⇒ 放行', () => {
		/* 若把两段写反（先判第二段），这条会变成「需要先持有一张工作卡」而拒绝。 */
		assert.ok(judge('claim', 'manage', 'taskboard_claim', []));
	});

	it('★ manage-edit 不会让 no-claim 档能领卡（宿主轴不能替 UI 轴授权）', () => {
		assert.equal(judge('no-claim', 'manage-edit', 'taskboard_claim'), false);
	});
});

/* ────────────────────────── 第一段：与 core 的一致性对照 ────────────────────────── */

/*
 * 领卡 / 采纳 / 放手这三件事的**语义真值在 core**（判定表 + 拒绝理由文案），
 * 断言住在 `core/test/card-action-matrix.test.ts`。
 *
 * 这里只钉住一件事：`judgeToolCall` 的第一段**确实委托同一套规则**，
 * 不是搬家时被重写成了另一份真值。
 *
 * ⚠ 为什么要这条：搬家时第一段是从 core 手工搬过来的（第二段才真正属于本包）。
 *   搬错一个档位，上面那些第二段测试全绿也发现不了。
 */

describe('★ 第一段与 core 的 judgeCardAction 一致（防止搬家搬歪）', () => {
	it('3 档 × 3 动作：放行/拒绝与 core 逐格相同，且不受 toolLevel 影响', async () => {
		const store = createMemoryStore();
		const tb = createTaskboard({ store, builtinTemplates: false });

		for (const cardLevel of ALL_CARD_LEVELS) {
			await tb.setCardActionLevel(cardLevel);

			for (const action of ['release', 'claim', 'adopt'] as const) {
				const expected = tb.judgeCardAction(action).ok;
				const toolName = `taskboard_${action}`;

				for (const toolLevel of ALL_TOOL_LEVELS) {
					assert.equal(
						judge(cardLevel, toolLevel, toolName),
						expected,
						`${cardLevel} × ${toolLevel} × ${action}：第一段必须与 core 一致`,
					);
				}
			}
		}
	});
});

/* ────────────────────────── 第二段：其它工具 ────────────────────────── */

describe('第二段：只看 toolLevel', () => {
	it('off：无卡也能跑执行类 / 未知工具', () => {
		for (const toolName of ['bash', 'write', 'no_such_tool']) {
			assert.ok(judge('no-claim', 'off', toolName, []), `off 下 ${toolName} 应放行`);
		}
	});

	it('manage：无卡 + 非 BASE ⇒ 拒，理由含「需要先持有一张工作卡」', () => {
		const reason = reasonOf('claim', 'manage', 'bash', []);
		assert.ok(reason.includes('需要先持有一张工作卡'), reason);
	});

	it('manage：拿卡 + 模板授予 ⇒ 放行', () => {
		const policies = makeStore({ templates: { writeCode: ['bash'] } });
		assert.ok(judge('claim', 'manage', 'bash', [{ templateRef: 'writeCode' }], policies));
	});

	it('manage：拿卡 + 模板没授予 ⇒ 拒，理由说明当前卡不授予', () => {
		const policies = makeStore({ templates: { writeCode: ['write'] } });
		const reason = reasonOf('claim', 'manage', 'bash', [{ templateRef: 'writeCode' }], policies);
		assert.ok(reason.includes('writeCode'), reason);
		assert.ok(reason.includes('write'), `应列出该卡的额外权限：${reason}`);
		assert.ok(reason.includes('不授予该工具'), reason);
	});

	it('存在多张工作卡 ⇒ 拒，理由含「多张」', () => {
		const policies = makeStore({ templates: { a: ['bash'], b: ['bash'] } });
		const reason = reasonOf(
			'claim',
			'manage',
			'bash',
			[{ templateRef: 'a' }, { templateRef: 'b' }],
			policies,
		);
		assert.ok(reason.includes('多张'), reason);
	});

	it('多张卡时 BASE 仍放行（BASE 判定在持卡判定之前）', () => {
		assert.ok(judge('claim', 'manage', 'taskboard_cards', [{ templateRef: 'a' }, { templateRef: 'b' }]));
	});
});

/* ────────────────────────── 四档并集 ────────────────────────── */

describe('四档并集：common / 组 / 独立档 / 叠加', () => {
	it('通用档：任何工作模板都吃', () => {
		const policies = makeStore({ common: ['bash'] });
		for (const ref of ['writeCode', 'research', 'whatever']) {
			assert.ok(judge('claim', 'manage', 'bash', [{ templateRef: ref }], policies), `${ref} 应吃 common`);
		}
	});

	it('组档：组内生效、组外不生效', () => {
		const policies = makeStore({
			groups: { 代码类: ['bash'] },
			groupMembers: { 代码类: ['writeCode', 'refactor'] },
		});
		assert.ok(judge('claim', 'manage', 'bash', [{ templateRef: 'writeCode' }], policies));
		assert.ok(judge('adopt', 'manage', 'bash', [{ templateRef: 'refactor' }], policies));
		assert.equal(judge('claim', 'manage', 'bash', [{ templateRef: 'research' }], policies), false);
	});

	it('多组叠加', () => {
		const policies = makeStore({
			groups: { 一组: ['bash'], 二组: ['write'] },
			groupMembers: { 一组: ['both'], 二组: ['both'] },
		});
		const effective = effectiveToolsOf(policies, 'both');
		assert.ok(effective.includes('bash'));
		assert.ok(effective.includes('write'));
	});

	it('★ 四档叠加：同一模板命中通用 + 组 + 独立，三者都生效', () => {
		const policies = makeStore({
			common: ['commonTool'],
			groups: { g: ['groupTool'] },
			groupMembers: { g: ['writeCode'] },
			templates: { writeCode: ['ownTool'] },
		});
		for (const toolName of ['commonTool', 'groupTool', 'ownTool']) {
			assert.ok(
				judge('claim', 'manage', toolName, [{ templateRef: 'writeCode' }], policies),
				`${toolName} 应当生效`,
			);
		}
	});

	it('effectiveToolsOf：去重、BASE 在前、稳定顺序', () => {
		const policies = makeStore({
			common: ['bash', 'taskboard_card'],
			templates: { x: ['bash', 'write'] },
		});
		const effective = effectiveToolsOf(policies, 'x');
		assert.equal(new Set(effective).size, effective.length);
		assert.deepEqual(effective.slice(0, BASE_TOOLS.length), [...BASE_TOOLS]);
		assert.deepEqual(effective.slice(BASE_TOOLS.length), ['bash', 'write']);
	});

	it('effectiveToolsOf：空策略 ⇒ 恰好 BASE', () => {
		assert.deepEqual(effectiveToolsOf(EMPTY_POLICY_STORE, 'x'), [...BASE_TOOLS]);
	});

	it('组里含不存在的模板名 ⇒ 不抛', () => {
		const policies = makeStore({
			groups: { g: ['bash'] },
			groupMembers: { g: ['幽灵模板', 'writeCode'] },
		});
		assert.ok(effectiveToolsOf(policies, 'writeCode').includes('bash'));
		assert.equal(effectiveToolsOf(policies, '别的').includes('bash'), false);
	});
});

/* ────────────────────────── ★ 穷举矩阵 ────────────────────────── */

interface MatrixCase {
	readonly toolName: string;
	readonly heldCards?: HeldCards;
	readonly policies?: ToolPolicyStore;
	/** 这条工具在 (cardLevel, toolLevel) 下是否应放行 —— 规则表的独立重述。 */
	readonly allow: (cardLevel: CardActionLevel, toolLevel: ToolGuardLevel) => boolean;
}

/**
 * 3 档 cardLevel × 3 档 toolLevel × 9 个关键工具 / 状态组合，全表走一遍。
 *
 * ⚠ 这里的 `allow` 是**从规则表抄下来的独立重述**，不是调用被测实现算出来的
 *   —— 否则矩阵只是把同一段代码跑两遍，验不出任何东西。
 */
const MATRIX_CASES: readonly MatrixCase[] = [
	/* ① release：三条轴都无关，永远放行。 */
	{ toolName: 'taskboard_release', allow: () => true },

	/* ② claim：只看 cardLevel。 */
	{ toolName: 'taskboard_claim', allow: (cardLevel) => cardLevel !== 'no-claim' },

	/* ③ adopt：只看 cardLevel。 */
	{ toolName: 'taskboard_adopt', allow: (cardLevel) => cardLevel === 'adopt' },

	/* ④ 权限管理工具（写）：只看 toolLevel（off 先放行；manage-edit 放开）。 */
	{
		toolName: 'taskboard_tool_policy',
		allow: (_cardLevel, toolLevel) => toolLevel === 'off' || toolLevel === 'manage-edit',
	},

	/* ⑤ 权限管理工具（读）：无门槛，任何轴组合都放行（issue #42 Bug 1）。 */
	{ toolName: 'taskboard_tool_policy_read', allow: () => true },

	/* ⑥ BASE 工具（非领卡类）：manage / manage-edit 放行；off 也放行。 */
	{ toolName: 'taskboard_cards', allow: () => true },

	/* ⑦ 执行类 + 无卡：只有 off 放行。 */
	{ toolName: 'bash', allow: (_cardLevel, toolLevel) => toolLevel === 'off' },

	/* ⑧ 执行类 + 拿卡 + 模板授予：off 放行，manage / manage-edit 也放行。 */
	{
		toolName: 'bash',
		heldCards: [{ templateRef: 'writeCode' }],
		policies: makeStore({ templates: { writeCode: ['bash'] } }),
		allow: () => true,
	},

	/* ⑨ 执行类 + 拿卡 + 模板没授予：只有 off 放行。 */
	{
		toolName: 'bash',
		heldCards: [{ templateRef: 'writeCode' }],
		policies: makeStore({ templates: { writeCode: ['write'] } }),
		allow: (_cardLevel, toolLevel) => toolLevel === 'off',
	},
];

describe('★ 穷举矩阵：3 × 3 × 关键工具/状态', () => {
	for (const matrixCase of MATRIX_CASES) {
		const label =
			matrixCase.toolName +
			(matrixCase.heldCards === undefined || matrixCase.heldCards.length === 0
				? '（无卡）'
				: `（持卡：${matrixCase.heldCards.map((one) => one.templateRef).join('、')}）`);

		it(`${label}`, () => {
			for (const cardLevel of ALL_CARD_LEVELS) {
				for (const toolLevel of ALL_TOOL_LEVELS) {
					const expected = matrixCase.allow(cardLevel, toolLevel);
					const actual = judge(
						cardLevel,
						toolLevel,
						matrixCase.toolName,
						matrixCase.heldCards ?? [],
						matrixCase.policies ?? EMPTY_POLICY_STORE,
					);
					assert.equal(
						actual,
						expected,
						`${label}：cardLevel=${cardLevel} toolLevel=${toolLevel} 期望 ${expected} 实际 ${actual}`,
					);
				}
			}
		});
	}
});

/* ────────────────────────── ★ 卡死回归 ────────────────────────── */

describe('★ 卡死回归：transition / release 永远放行', () => {
	it('任意 cardLevel + 任意 toolLevel + 任意四档配置都必须放行', () => {
		/*
		 * 「四档都是增量」这个结构的唯一理由：
		 * AI 领了工作卡 → 卡是 WORKING → 占着「一次一张」配额。
		 * 若此时 transition / release 被拒 → 转不了态 + 放不了手 → AI 彻底锁死。
		 */
		const configs: readonly ToolPolicyStore[] = [
			EMPTY_POLICY_STORE,
			makeStore({ templates: { writeCode: [] } }),
			makeStore({ templates: { writeCode: ['bash'] } }),
			makeStore({
				common: EXECUTION_TOOLS,
				groups: { g: EXECUTION_TOOLS },
				groupMembers: { g: ['writeCode'] },
				templates: { writeCode: EXECUTION_TOOLS },
			}),
		];

		for (const cardLevel of ALL_CARD_LEVELS) {
			for (const toolLevel of ALL_TOOL_LEVELS) {
				for (const policies of configs) {
					for (const toolName of ['taskboard_transition', 'taskboard_release']) {
						assert.ok(
							judge(cardLevel, toolLevel, toolName, [{ templateRef: 'writeCode' }], policies),
							`${cardLevel}/${toolLevel} 下 ${toolName} 必须放行 —— 否则 AI 锁死`,
						);
					}
				}
			}
		}
	});
});

/* ────────────────────────── Taskboard 集成 ────────────────────────── */

describe('Taskboard：四档持久化 + 判定接两条轴', () => {
	let shared: ReturnType<typeof createMemoryStore>;
	let tb: Taskboard;

	before(async () => {
		/*
		 * ⚠ 「重开实例」用例要和 tb **共用同一个 store** —— 内存 store 每次
		 *   createMemoryStore() 都是空库，那样测不到「core 写进端口又读回」。
		 *   SQLite 的真落盘归 @taskboard/store 的测试。
		 */
		shared = createMemoryStore();
		tb = createTaskboard({ store: shared , builtinTemplates: false });
		tb.templates().register(makeTemplate('writeCode', 'work'));
		tb.templates().register(makeTemplate('research', 'work'));
		tb.templates().register(makeTemplate('refactor', 'work'));
	});

	after(async () => {
		await tb.close();
	});

	it('初始策略是空的四档', () => {
		const store = tb.getToolPolicies();
		assert.deepEqual(store.common, []);
		assert.deepEqual(store.groups, {});
		assert.deepEqual(store.groupMembers, {});
		assert.deepEqual(store.templates, {});
	});

	it('独立档落 kv，重新打开后仍在', async () => {
		assert.ok((await tb.setTemplatePolicy('writeCode', ['bash', 'write'])).ok);
		assert.deepEqual(tb.getToolPolicies().templates['writeCode'], ['bash', 'write']);

		const reopened = createTaskboard({ store: shared , builtinTemplates: false });
		assert.deepEqual(reopened.getToolPolicies().templates['writeCode'], ['bash', 'write']);
		await reopened.close();
	});

	it('通用档落库 + 生效', async () => {
		assert.ok((await tb.setCommonPolicy(['commonTool'])).ok);
		/* 实例判定用实例自己的档位：要吃到四档增量，宿主轴必须是 manage。 */
		await writeToolGuardLevel(shared, 'manage');
		const judgeInstance = judgeOf(tb, shared);
		for (const ref of ['writeCode', 'research']) {
			assert.ok(
				judgeInstance({
					toolName: 'commonTool',
					heldCards: [{ templateRef: ref }],
				}).ok,
			);
		}
	});

	it('组档 + 成员 + 组内生效', async () => {
		assert.ok((await tb.setGroupMembers('代码类', ['writeCode', 'refactor'])).ok);
		assert.ok((await tb.setGroupPolicy('代码类', ['groupTool'])).ok);

		const store = tb.getToolPolicies();
		assert.deepEqual(store.groupMembers['代码类'], ['writeCode', 'refactor']);
		assert.deepEqual(store.groups['代码类'], ['groupTool']);

		await writeToolGuardLevel(shared, 'manage');
		const judgeInstance = judgeOf(tb, shared);
		assert.ok(
			judgeInstance({
				toolName: 'groupTool',
				heldCards: [{ templateRef: 'writeCode' }],
			}).ok,
		);
		assert.equal(
			judgeInstance({
				toolName: 'groupTool',
				heldCards: [{ templateRef: 'research' }],
			}).ok,
			false,
		);
	});

	it('setGroupMembers 不校验模板是否存在', async () => {
		assert.ok((await tb.setGroupMembers('含幽灵', ['writeCode', '根本不存在的模板'])).ok);
		assert.deepEqual(tb.getToolPolicies().groupMembers['含幽灵'], ['writeCode', '根本不存在的模板']);
	});

	it('setGroupPolicy 空组名 ⇒ FIELD_REQUIRED', async () => {
		const result = await tb.setGroupPolicy('   ', ['bash']);
		assert.equal(result.ok, false);
		assert.equal(result.code, 'FIELD_REQUIRED');
	});

	it('removeGroup 删策略与成员；幂等', async () => {
		await tb.setGroupMembers('临时的', ['writeCode']);
		await tb.setGroupPolicy('临时的', ['tmpTool']);
		assert.ok((await tb.removeGroup('临时的')).ok);
		const store = tb.getToolPolicies();
		assert.equal(store.groups['临时的'], undefined);
		assert.equal(store.groupMembers['临时的'], undefined);
		assert.ok((await tb.removeGroup('临时的')).ok, '幂等');
	});

	it('setTemplatePolicy 去重、丢空串', async () => {
		await tb.setTemplatePolicy('research', ['bash', 'bash', '  ', ' write ']);
		assert.deepEqual(tb.getToolPolicies().templates['research'], ['bash', 'write']);
	});

	it('setTemplatePolicy 模板不存在 ⇒ TEMPLATE_NOT_FOUND', async () => {
		const result = await tb.setTemplatePolicy('no-such-template', ['bash']);
		assert.equal(result.ok, false);
		assert.equal(result.code, 'TEMPLATE_NOT_FOUND');
	});

	it('setTemplatePolicy 空 ref ⇒ FIELD_REQUIRED', async () => {
		const result = await tb.setTemplatePolicy('   ', ['bash']);
		assert.equal(result.ok, false);
		assert.equal(result.code, 'FIELD_REQUIRED');
	});

	it('不校验工具名是否存在', async () => {
		assert.ok((await tb.setTemplatePolicy('writeCode', ['totally_made_up_tool'])).ok);
	});

	it('★ 判定自己读两条轴档位（调用方不传）', async () => {
		const base = { toolName: 'bash', heldCards: [] as const };
		const judgeInstance = judgeOf(tb, shared);

		/* 归零：前面的用例可能改过档位，本用例自己从默认档位开始。 */
		await tb.setCardActionLevel('no-claim');
		await writeToolGuardLevel(shared, 'off');

		/* 默认档位：no-claim + off。 */
		assert.equal(tb.getCardActionLevel(), 'no-claim');
		assert.equal(readToolGuardLevelOf(shared), 'off');
		assert.ok(judgeInstance(base).ok, 'off ⇒ 第二段放行 bash');
		assert.equal(
			judgeInstance({ toolName: 'taskboard_claim', heldCards: [] }).ok,
			false,
			'默认 no-claim ⇒ 第一段拒 claim（与 off 无关）',
		);

		/* 宿主轴是 kv 状态：改成 manage 后，无卡的 bash 被拒。 */
		await writeToolGuardLevel(shared, 'manage');
		assert.equal(readToolGuardLevelOf(shared), 'manage');
		assert.equal(judgeInstance(base).ok, false);

		/* manage-edit 放开权限管理工具；但第一段的 adopt 仍只看 UI 轴。 */
		await writeToolGuardLevel(shared, 'manage-edit');
		assert.ok(judgeInstance({ toolName: 'taskboard_tool_policy', heldCards: [] }).ok);
		assert.equal(
			judgeInstance({ toolName: 'taskboard_adopt', heldCards: [] }).ok,
			false,
			'adopt 仍受 UI 轴管（当前 no-claim）',
		);

		/* 改 UI 轴：adopt ⇒ claim / adopt 都放行。 */
		await tb.setCardActionLevel('adopt');
		assert.ok(judgeInstance({ toolName: 'taskboard_claim', heldCards: [] }).ok);
		assert.ok(judgeInstance({ toolName: 'taskboard_adopt', heldCards: [] }).ok);

		/* 恢复默认，别让同一 describe 后面的用例受档位影响。 */
		await tb.setCardActionLevel('no-claim');
		await writeToolGuardLevel(shared, 'off');
	});

	it('effectiveToolsOf 走实例的策略', async () => {
		await tb.setTemplatePolicy('writeCode', ['myTool']);
		const effective = tb.effectiveToolsOf('writeCode');
		assert.deepEqual(effective.slice(0, BASE_TOOLS.length), [...BASE_TOOLS]);
		assert.ok(effective.includes('myTool'));
	});
});
