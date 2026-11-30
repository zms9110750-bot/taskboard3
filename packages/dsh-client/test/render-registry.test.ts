/**
 * 渲染器注册表的单测（issue #84 的 action 接口）。
 *
 * ## 为什么这个文件值得存在
 *
 * 注册表的每个"坏行为"都不会报错，只会表现成**界面不对**：
 *
 * | bug | 表现 |
 * |---|---|
 * | 重复注册静默覆盖 | 某个 action 用别人的组件画 ⇒ 内容看着像、其实错 |
 * | 封盘后还能注册 | ① 的警告结论过期 ⇒ 漏报「缺渲染器」 |
 * | 空 type 能注册 | payload 缺 `$type` 的章节误命中一个渲染器，**本该报错却假装正常** |
 * | `registeredTypes()` 顺序不稳 | ① 的日志两次启动不一样；测试快照全漂 |
 *
 * ⇒ 每一条都用一个 `it` 钉住，而不是"实现完看着没问题"。
 *
 * ## 这一轮新增的三条（#84 的契约）
 *
 * | 断言 | 为什么 |
 * |---|---|
 * | `UNSUPPORTED` 能被调用方识别（不是 `null` / `undefined`）| 「返回值为未知的，就调用降级的错误渲染器」的前提 |
 * | `renderTextOf` 在文本渲染器返回 `UNSUPPORTED` 时给降级文本 | tool 侧的降级出口 |
 * | `renderPropsOf` 按 `capabilities` 决定传不传回调 | 「不可编辑的不给交互」的唯一实现点 |
 *
 * ## 不 import react-dom
 *
 * 渲染器是**普通对象**（`ActionDefinition`），测试只需要构造
 * `{ ui: { render: () => null }, … }` 这种合法值，不需要 React 运行时。
 * `ReactNode` 只是类型，被 Node 的类型剥离器抹掉。
 */

import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { UNSUPPORTED } from '@taskboard/contracts';

import {
	__resetRegistryForTest,
	actionOf,
	asSectionAction,
	isSealed,
	registerAction,
	registeredTypes,
	renderPropsOf,
	renderTextOf,
	sealRegistry,
	type ActionDefinition,
	type RegisteredAction,
} from '../src/render-registry.ts';
import {
	sectionViewOf,
	type MarkdownSectionView,
	type SectionView,
	type TextSectionView,
} from '../src/pure/section.ts';

/**
 * 造一个假 action（内容是空的，注册表只管"是谁"、不管"画什么"）。
 *
 * `ui` / `text` / `capabilities` / `validate` 四样缺一不可 ——
 * 这正是 `ActionDefinition` 的编译期约束。
 */
function fake(type = 'text'): RegisteredAction {
	return {
		type,
		capabilities: () => ({ editable: false, interactive: false }),
		validate: (raw) => ({ ok: true, payload: sectionViewOf(raw) }),
		ui: { render: () => null },
		text: { render: () => '' },
	};
}

/** 一个 text 的章节视图（渲染器入参的 payload）。 */
const TEXT_VIEW: TextSectionView = { kind: 'text', value: '正文', placeholder: '', empty: false };

/** 一个 markdown 的章节视图（用来验「payload 不是我的」）。 */
const MARKDOWN_VIEW: MarkdownSectionView = { kind: 'markdown', source: '# 标题', placeholder: '', empty: false };

/**
 * 造一个**具体 payload 类型**的 action —— 给 `asSectionAction` 用。
 *
 * @param renderUi UI 渲染器返回什么（默认一段字符串，合法的 ReactNode）
 * @param renderText 文本渲染器返回什么（默认一段字符串）
 */
function textAction(
	renderUi: () => string | typeof UNSUPPORTED = () => 'text-ui',
	renderText: () => string | typeof UNSUPPORTED = () => 'text-文本',
): ActionDefinition<TextSectionView, 'text'> {
	return {
		type: 'text',
		capabilities: (phase) => ({
			/* 只有 edit 可编辑；interact 可作答（假装的，只为验能力表）。 */
			editable: phase === 'edit',
			interactive: phase !== 'freeze',
		}),
		validate: () => ({ ok: true, payload: TEXT_VIEW }),
		ui: { render: renderUi },
		text: { render: renderText },
	};
}

/* ══════════════════════════════════════════════════════════
   每个用例前清空 —— 否则封盘不可逆，第二个 it 就没法注册
   ══════════════════════════════════════════════════════════ */

beforeEach(() => {
	__resetRegistryForTest();
});

describe('registerAction / actionOf —— 基本存取', () => {
	it('注册后能查回来（是同一个对象引用）', () => {
		const Action = fake('text');
		registerAction(Action);
		assert.equal(actionOf('text'), Action);
	});

	it('未注册的 type ⇒ undefined（不是 null、不抛）', () => {
		assert.equal(actionOf('nope'), undefined);
	});

	it('大小写敏感 —— `Text` 和 `text` 是两个键', () => {
		registerAction(fake('text'));
		assert.equal(actionOf('Text'), undefined);
	});

	it('⚠ 用 Map 不用普通对象 —— `__proto__` 不会污染原型', () => {
		const Action = fake('__proto__');
		registerAction(Action);
		assert.equal(actionOf('__proto__'), Action);
		/* 普通对象上 `obj['__proto__'] = fn` 会改原型；Map 不会。 */
		assert.equal(Object.getPrototypeOf({}), Object.prototype);
	});

	it('⚠ 键就是 action 自己的 `type`（没有「另传一个键」的口子）', () => {
		registerAction(fake('ask'));
		assert.deepEqual(registeredTypes(), ['ask']);
	});
});

describe('registerAction —— 重复注册必须抛', () => {
	it('⚠ 同名注册两次 ⇒ 抛（不是静默覆盖）', () => {
		registerAction(fake('markdown'));
		const first = actionOf('markdown');

		assert.throws(
			() => {
				registerAction(fake('markdown'));
			},
			/重复注册/,
		);

		/* 抛了之后**原来那个还在**，没被换掉。 */
		assert.equal(actionOf('markdown'), first);
	});

	it('抛错信息里带 type 名（否则报错时不知道是哪个）', () => {
		registerAction(fake('ask'));
		assert.throws(
			() => {
				registerAction(fake('ask'));
			},
			/ask/,
		);
	});

	it('不同 type 各自独立', () => {
		const A = fake('text');
		const B = fake('markdown');
		registerAction(A);
		registerAction(B);
		assert.equal(actionOf('text'), A);
		assert.equal(actionOf('markdown'), B);
	});
});

describe('registerAction —— type 校验', () => {
	it('⚠ 空串 ⇒ 抛（否则「payload 缺 $type」会误命中）', () => {
		assert.throws(
			() => {
				registerAction(fake(''));
			},
			/不能是空白/,
		);
	});

	it('⚠ 纯空白 ⇒ 抛（三个空格和空串一样坏）', () => {
		assert.throws(
			() => {
				registerAction(fake('   '));
			},
			/不能是空白/,
		);
	});

	it('抛错后注册表仍然是空的（没留半注册状态）', () => {
		assert.throws(() => {
			registerAction(fake(''));
		});
		assert.deepEqual(registeredTypes(), []);
	});

	it('前后带空格但不是全空白 ⇒ 合法（不 trim，原样做键）', () => {
		/* 这不是推荐写法，但 registerAction 不该替调用方猜意图。 */
		registerAction(fake(' text '));
		assert.equal(actionOf(' text ') !== undefined, true);
		assert.equal(actionOf('text'), undefined);
	});
});

describe('registeredTypes —— 排序稳定', () => {
	it('空表 ⇒ 空数组', () => {
		assert.deepEqual(registeredTypes(), []);
	});

	it('⚠ 字母序，与注册顺序无关', () => {
		registerAction(fake('text'));
		registerAction(fake('ask'));
		registerAction(fake('markdown'));
		assert.deepEqual(registeredTypes(), ['ask', 'markdown', 'text']);
	});

	it('⚠ 换个注册顺序，结果一样（这条是①日志可读性的保证）', () => {
		registerAction(fake('markdown'));
		registerAction(fake('text'));
		registerAction(fake('ask'));
		assert.deepEqual(registeredTypes(), ['ask', 'markdown', 'text']);
	});

	it('两次调用返回不同的数组实例（调用方改了不影响注册表）', () => {
		registerAction(fake('text'));
		const a = registeredTypes();
		const b = registeredTypes();
		assert.notEqual(a, b);
		assert.deepEqual(a, b);

		/* `a` 是 readonly 类型，但运行时是普通数组 —— 强改一个，注册表不受影响。 */
		(a as string[]).push('hacked');
		assert.deepEqual(registeredTypes(), ['text']);
	});

	it('查出来的清单 = 注册的清单', () => {
		registerAction(fake('text'));
		registerAction(fake('ask'));
		assert.deepEqual(registeredTypes(), [...registeredTypes()].sort());
	});
});

describe('sealRegistry —— 封盘', () => {
	it('未封盘时 isSealed() === false', () => {
		assert.equal(isSealed(), false);
	});

	it('⚠ 封盘后注册 ⇒ 抛', () => {
		registerAction(fake('text'));
		sealRegistry();
		assert.throws(
			() => {
				registerAction(fake('markdown'));
			},
			/已封盘/,
		);
	});

	it('⚠ 封盘不影响已注册的（查询照常）', () => {
		const Action = fake('text');
		registerAction(Action);
		sealRegistry();
		assert.equal(actionOf('text'), Action);
		assert.deepEqual(registeredTypes(), ['text']);
	});

	it('封盘幂等 —— 调两次不抛（插件重载时不该报错）', () => {
		sealRegistry();
		assert.doesNotThrow(() => {
			sealRegistry();
		});
		assert.equal(isSealed(), true);
	});

	it('⚠ 封盘后**重复注册**报的是「已封盘」而不是「重复」（顺序对）', () => {
		/* 两条校验都在，先撞哪条要稳定 —— 否则报错信息随实现微调而变。 */
		registerAction(fake('text'));
		sealRegistry();
		assert.throws(
			() => {
				registerAction(fake('text'));
			},
			/已封盘/,
		);
	});
});

describe('__resetRegistryForTest —— 清空 + 解封', () => {
	it('清空已注册的', () => {
		registerAction(fake('text'));
		__resetRegistryForTest();
		assert.deepEqual(registeredTypes(), []);
		assert.equal(actionOf('text'), undefined);
	});

	it('⚠ 解封（否则同一个测试文件里的后续用例没法再注册）', () => {
		sealRegistry();
		__resetRegistryForTest();
		assert.equal(isSealed(), false);
		assert.doesNotThrow(() => {
			registerAction(fake('text'));
		});
	});

	it('反复重置无副作用', () => {
		__resetRegistryForTest();
		__resetRegistryForTest();
		assert.deepEqual(registeredTypes(), []);
		assert.equal(isSealed(), false);
	});
});

describe('⚠ 三个时刻的契约（注册表这一侧）', () => {
	it('① 的数据源：registeredTypes() 在任何时候都能调（封盘前后都一样）', () => {
		registerAction(fake('text'));
		const before = registeredTypes();
		sealRegistry();
		assert.deepEqual(registeredTypes(), before);
	});

	it('③ 的判据：actionOf 返回 undefined ⇒ 调用方该报错（注册表不替它报）', () => {
		/* 注册表**不写日志、不抛 ③** —— 那是调用方的事。
		 * 这样它才能被单测覆盖，且不产生测试期的噪音日志。 */
		assert.equal(actionOf('unregistered'), undefined);
	});

	it('④ 兜底不依赖注册表（空表也能工作 —— 兜底是 core 的职责）', () => {
		assert.deepEqual(registeredTypes(), []);
		assert.equal(isSealed(), false);
	});
});

/* ══════════════════════════════════════════════════════════
   #84 的新契约：UNSUPPORTED / 降级文本 / 能力表
   ══════════════════════════════════════════════════════════ */

describe('⚠ UNSUPPORTED 哨兵 —— 「未知」是返回值，不是异常', () => {
	it('渲染器返回 UNSUPPORTED ⇒ 调用方 `===` 能识别（不是 null / undefined）', () => {
		const action = textAction(() => UNSUPPORTED);
		const rendered = action.ui.render({ payload: TEXT_VIEW, phase: 'interact', sectionId: 's' });

		assert.equal(rendered, UNSUPPORTED);
		/* 与「合法但空」的返回值必须区分得开：null 不是哨兵。 */
		assert.notEqual(rendered, null);
		assert.notEqual(rendered, undefined);
	});

	it('⚠ asSectionAction：payload 不是我的 ⇒ ui / text 都返回 UNSUPPORTED（不画别人的数据）', () => {
		const registered = asSectionAction<TextSectionView, 'text'>(
			(view): view is TextSectionView => view.kind === 'text',
			textAction(),
		);
		const props = { payload: MARKDOWN_VIEW as SectionView, phase: 'edit' as const, sectionId: 's' };

		assert.equal(registered.ui.render(props), UNSUPPORTED);
		assert.equal(registered.text.render(props), UNSUPPORTED);
	});

	it('payload 是我的 ⇒ 原样交给具体实现（收窄不是丢弃）', () => {
		const registered = asSectionAction<TextSectionView, 'text'>(
			(view): view is TextSectionView => view.kind === 'text',
			textAction(),
		);
		const props = { payload: TEXT_VIEW as SectionView, phase: 'edit' as const, sectionId: 's' };

		assert.equal(registered.ui.render(props), 'text-ui');
		assert.equal(registered.text.render(props), 'text-文本');
	});
});

describe('⚠ renderTextOf —— 文本渲染器的降级出口', () => {
	const props = { payload: TEXT_VIEW as SectionView, phase: 'interact' as const, sectionId: 's' };

	it('支持 ⇒ 原样返回文本', () => {
		assert.equal(renderTextOf(fake('markdown'), props), '');
	});

	it('UNSUPPORTED ⇒ 一句带 type / phase 的降级文本（不是空串、不抛）', () => {
		const action: RegisteredAction = { ...fake('markdown'), text: { render: () => UNSUPPORTED } };
		assert.equal(renderTextOf(action, props), '[不支持的 action: markdown / interact]');
	});

	it('降级文本带的是**当前阶段**（同一 action 在 freeze 阶段也说 freeze）', () => {
		const action: RegisteredAction = { ...fake('ask'), text: { render: () => UNSUPPORTED } };
		assert.equal(
			renderTextOf(action, { ...props, phase: 'freeze' }),
			'[不支持的 action: ask / freeze]',
		);
	});
});

describe('⚠ renderPropsOf —— 能力表决定给不给回调（「不可编辑的不给交互」）', () => {
	const change = (): void => undefined;
	const ask = (): void => undefined;
	const base = { view: TEXT_VIEW as SectionView, sectionId: 's', onChange: change, onAsk: ask };

	it('editable / interactive 都 true ⇒ 两个回调都传', () => {
		const props = renderPropsOf(fakeWithCaps({ editable: true, interactive: true }), {
			...base,
			phase: 'edit',
		});
		assert.equal(props.onChange, change);
		assert.equal(props.onAsk, ask);
	});

	it('⚠ 都 false ⇒ 两个都不传（渲染器只能画只读形状）', () => {
		const props = renderPropsOf(fakeWithCaps({ editable: false, interactive: false }), {
			...base,
			phase: 'freeze',
		});
		assert.equal(props.onChange, undefined);
		assert.equal(props.onAsk, undefined);
	});

	it('⚠ editable=false / interactive=true ⇒ 只传 onAsk（ask 在 edit 阶段的形状）', () => {
		const props = renderPropsOf(fakeWithCaps({ editable: false, interactive: true }), {
			...base,
			phase: 'edit',
		});
		assert.equal(props.onChange, undefined);
		assert.equal(props.onAsk, ask);
	});

	it('payload / phase / sectionId 原样带过去（组装不偷改输入）', () => {
		const props = renderPropsOf(fakeWithCaps({ editable: true, interactive: false }), {
			...base,
			phase: 'edit',
		});
		assert.equal(props.payload, base.view);
		assert.equal(props.phase, 'edit');
		assert.equal(props.sectionId, 's');
	});
});

/** 造一个能力表固定的假 action（`renderPropsOf` 的用例用）。 */
function fakeWithCaps(capabilities: { readonly editable: boolean; readonly interactive: boolean }): RegisteredAction {
	return { ...fake('text'), capabilities: () => capabilities };
}
