/**
 * 不可信 kv 值的读取与清洗 —— 权限那几份缓存的**信任边界**。
 *
 * 纯搬家自 `index.ts`（无行为变化），收在一起的理由是「一起变」：
 * · 策略档位的增量（`string[]`）及其 zod 清洗：`readDelta` / `readDeltaMap` / `cleanDelta`；
 * · 名字清洗：`cleanName`；
 * · UI 两轴的 kv 键 / 默认值 / 合法值表，以及两个读取器 `readLevel` / `readFlag`。
 *
 * ⚠ 本层的取舍是统一的：**脏值不抛**（一条坏记录不该让整个插件挂掉）——
 *   增量静默降级成空；档位 / 开关 `console.warn` 后回落默认（它们影响安全边界，要留痕）。
 */

import { z } from 'zod';

import { CARD_ACTION_OPTIONS, type CardActionLevel } from '../permission.ts';

/**
 * 一份增量（`string[]`）的清洗器。
 *
 * 信任边界收在 zod：kv 里的值可能来自旧版本 / 手改，形状不对就 `.catch([])`
 * 静默降级 —— 不能因为一条坏记录让权限系统不可用。
 */
const DELTA_SCHEMA = z.array(z.string()).catch([]);

/**
 * 从不可信的 kv 值里读一份**增量**（`string[]`）。
 *
 * 非数组 / 坏元素 ⇒ 静默降级成空（`.catch` 的默认值）。返回冻结数组，
 * 与 `cleanDelta` 的产出同一形状，调用方不要改它。
 */
export function readDelta(raw: unknown): readonly string[] {
	return Object.freeze(DELTA_SCHEMA.parse(raw));
}

/** 从不可信的 kv 值里读 `name → 增量` 映射（组的成员也走它）。 */
export function readDeltaMap(raw: unknown): Record<string, readonly string[]> {
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
	const out: Record<string, readonly string[]> = {};
	for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
		if (key === '') continue;
		out[key] = readDelta(value);
	}
	return out;
}

/**
 * 清洗一份增量：去首尾空白、丢空串、去重、冻结。
 *
 * ⚠ **不校验工具名是否存在。** 用户原话：
 *   「只校验工具名字。所以无所谓是否存在」「没注册的工具本来就不会生效」。
 *   core 也不知道 dsh 注册了哪些工具，校验它就是反向依赖。
 */
export function cleanDelta(delta: readonly string[]): readonly string[] {
	return Object.freeze([...new Set(delta.map((one) => one.trim()).filter((one) => one !== ''))]);
}

/** 清洗名字（组名 / 模板 ref）。 */
export function cleanName(name: string): string {
	return name.trim();
}

/* ────────────────────────── UI 权限档位 ────────────────────────── */

/*
 * ⚠ **只有 UI 权限这一套在这里**（用户 `2026-11-23`）：
 *
 *   用户原话：「权限，一个在core的ui里面。一个在agentui里面，
 *   core完全不知道也不干涉agent的那一侧的注入权限。」
 *
 * ⇒ agent 侧档位（`ToolGuardLevel` `off`/`manage`/`manage-edit`）连同它的
 *   kv 键、默认值、判定函数**整套搬到了 `@taskboard/dsh-tools`**（`tool-guard.ts`）。
 *   本文件不再有它的任何常量、缓存或读写方法。
 */

/** UI 权限默认档位：**默认最严**（用户没配之前不放开领卡）。 */
export const DEFAULT_CARD_ACTION_LEVEL: CardActionLevel = 'no-claim';

/** kv 键：UI 权限档位。 */
export const CARD_ACTION_LEVEL_KEY = 'taskboard.permission.cardActionLevel';


/* ─────────────────────── 「AI 能不能改卡状态」的总闸 ─────────────────────── */

/**
 * 开关默认值：**默认允许**。
 *
 * 理由与两条轴相反：那两条默认最严是因为它们管的是**授权**（没授权就别放开）；
 * 这个开关管的是**限制**（没配置就别拦着）。默认拦住会让装上插件后 AI
 * 一张卡都推不动，而用户并不知道有这么个开关。
 */
export const DEFAULT_AI_STATE_CHANGE = true;

/**
 * kv 键：角色为 `ai` 的改卡状态操作是否允许。
 *
 * ⚠ 与另外两个键**分开存**（同「两条轴分开存」的理由）：它们改的是不同的东西，
 *   合成一个 JSON 会写放大、互相踩。
 */
export const AI_STATE_CHANGE_KEY = 'taskboard.permission.aiStateChange';


/*
 * ⚠ 合法值**从选项常量派生**，不在这里再抄一份 ——
 *   否则「选项表加一档、读取白名单没加」会让新档位永远读成脏值回落默认（静默）。
 */
export const CARD_ACTION_LEVELS: readonly CardActionLevel[] = CARD_ACTION_OPTIONS.map((one) => one.value);

/**
 * 从不可信的 kv 值里读一个档位。
 *
 * ⚠ **脏值 ⇒ 回落默认 + `console.warn`，不抛错** ——
 *   一条坏记录不该让整个插件挂掉（与 `readDelta` 的静默降级同一取舍，
 *   区别是这里**要留痕**：档位错会影响安全边界，静默回落会掩盖配置问题）。
 */
export function readLevel<T extends string>(
	raw: string | undefined,
	choices: readonly T[],
	fallback: T,
	key: string,
): T {
	// TODO(审查): 本文件与 template/registry.ts、template/actions.ts 都在库层直接用 console.warn/error ⇒ 与 DSH/Cordis 的 ctx.logger 惯例不一致（推断，未查文档）；建议注入可选 logger、省略退回 console，可直接改。
	if (raw === undefined) return fallback;
	for (const choice of choices) if (choice === raw) return choice;
	console.warn(
		`[taskboard3-core] kv「${key}」的值「${raw}」不是合法档位，已回落默认「${fallback}」。`,
	);
	return fallback;
}

/**
 * 从不可信的 kv 值里读一个布尔开关。
 *
 * 只认 `'true'` / `'false'`（`kvSet` 写的就是这两个字面量）。
 * 脏值 ⇒ 回落默认 + `console.warn`，与 `readLevel` 同一取舍：
 * **一条坏记录不该让整个插件挂掉，但要留痕**。
 */
export function readFlag(raw: string | undefined, fallback: boolean, key: string): boolean {
	if (raw === undefined) return fallback;
	if (raw === 'true') return true;
	if (raw === 'false') return false;
	console.warn(
		`[taskboard3-core] kv「${key}」的值「${raw}」不是布尔，已回落默认「${String(fallback)}」。`,
	);
	return fallback;
}
