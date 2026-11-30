/**
 * 降级渲染器的**槽位**语义 —— 「查不到渲染器时画什么」也是一个渲染器。
 *
 * 用户 2026-11-22：
 * > 「分发器写了逻辑。但是找不到注册的渲染器，降级的降级渲染器应该是组件。
 * >   UI 和 tool 的两边都应该如此。」
 *
 * ⇒ 降级走注册表（`setFallbackRenderer` / `fallbackRenderer`），
 *   和普通渲染器同等待遇：能设一次、能被替换、封盘后不能改。
 *
 * ## 和 `registerAction` 的差别
 *
 * | | `registerAction` | `setFallbackRenderer` |
 * |---|---|---|
 * | 键 | `$type` 字符串 | **没有键**（全局只有一个槽位）|
 * | 重复 | 抛「重复注册」 | 抛「已经设过了」 |
 * | 封盘后 | 抛 | 抛 |
 *
 * 为什么只有一个槽位而不是 `registerAction('__fallback__', …)`：
 * 用 `$type` = `'__fallback__'` 会**污染 `$type` 命名空间** ——
 * 第三方注册一个真的叫 `__fallback__` 的 action 就撞了。
 * 槽位是另一种东西，给它自己的 API。
 */

import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { sectionViewOf } from '../src/pure/section.ts';
import {
	__resetRegistryForTest,
	actionOf,
	fallbackRenderer,
	isSealed,
	registerAction,
	sealRegistry,
	setFallbackRenderer,
	type FallbackRenderer,
	type RegisteredAction,
} from '../src/render-registry.ts';

/** 造一个假 action（`ui` / `text` / 能力表 / 校验四样齐全）。 */
function fake(type = 'text'): RegisteredAction {
	return {
		type,
		capabilities: () => ({ editable: false, interactive: false }),
		validate: (raw) => ({ ok: true, payload: sectionViewOf(raw) }),
		ui: { render: () => null },
		text: { render: () => '' },
	};
}

/** 造一个假降级块（普通组件，不是 action 的渲染器）。 */
function fakeFallback(): FallbackRenderer {
	return () => null;
}

beforeEach(() => {
	__resetRegistryForTest();
});

describe('fallbackRenderer —— 默认没有', () => {
	it('⚠ 刚清空时是 undefined（不是"猜到某个组件"）', () => {
		/*
		 * 为什么必须是 undefined 而不是"默认给一个"：
		 * 降级块画什么取决于哪个插件在用（UI 有自己的 ⚠ 块，
		 * tool 侧根本没有 UI）。注册表不该替调用方决定。
		 */
		assert.equal(fallbackRenderer(), undefined);
	});
});

describe('setFallbackRenderer —— 设一次', () => {
	it('设完能查回来（同一个函数引用）', () => {
		const Comp = fakeFallback();
		setFallbackRenderer(Comp);
		assert.equal(fallbackRenderer(), Comp);
	});

	it('⚠ 重复设置必须抛（两个模块抢同一槽位 = 不可预测）', () => {
		setFallbackRenderer(fakeFallback());
		assert.throws(
			() => {
				setFallbackRenderer(fakeFallback());
			},
			/已经设过了|重复/u,
		);
	});

	it('⚠ 抛错后原来的还在（没被覆盖）', () => {
		const First = fakeFallback();
		setFallbackRenderer(First);
		assert.throws(() => {
			setFallbackRenderer(fakeFallback());
		});
		assert.equal(fallbackRenderer(), First, '第一次设的那个必须还在');
	});

	it('⚠ 封盘后设置必须抛', () => {
		sealRegistry();
		assert.equal(isSealed(), true);
		assert.throws(
			() => {
				setFallbackRenderer(fakeFallback());
			},
			/封盘/u,
		);
		assert.equal(fallbackRenderer(), undefined);
	});

	it('封盘前设过、封盘后仍能查到（封盘不擦除）', () => {
		const Comp = fakeFallback();
		setFallbackRenderer(Comp);
		sealRegistry();
		assert.equal(fallbackRenderer(), Comp);
	});
});

describe('fallback 和普通 action 互不干扰', () => {
	it('设 fallback 不影响 registeredTypes / actionOf', () => {
		const Text = fake('text');
		registerAction(Text);
		setFallbackRenderer(fakeFallback());

		assert.equal(actionOf('text'), Text, '普通 action 不受影响');
		assert.equal(actionOf('__fallback__'), undefined, '槽位不占用 $type 命名空间');
	});

	it('⚠ 特殊 type 名不撞槽位（防"用 __fallback__ 当键"的写法回潮）', () => {
		const Comp = fake('__fallback__');
		registerAction(Comp);
		assert.equal(actionOf('__fallback__'), Comp);
		assert.equal(fallbackRenderer(), undefined, '槽位仍空 —— 它是另一种东西');
	});
});

describe('__resetRegistryForTest 也清 fallback', () => {
	it('清完 fallback 变回 undefined、且能重新设', () => {
		setFallbackRenderer(fakeFallback());
		__resetRegistryForTest();
		assert.equal(fallbackRenderer(), undefined);
		const Again = fakeFallback();
		setFallbackRenderer(Again);
		assert.equal(fallbackRenderer(), Again);
	});
});
