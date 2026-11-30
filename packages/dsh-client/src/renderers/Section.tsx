/**
 * 卡片正文里的**一个章节**：章节名 + 内容。本文件只做两件事 ——
 * **搭外壳**（`SectionShell`）+ **查表**（`actionOf(view.kind)`）。
 *
 * ## 具体 action 的渲染在哪（issue #73 / #84）
 *
 * ```
 * renderers/content/
 * ├─ text/index.tsx       textAction     （capabilities + validate + ui + text）
 * ├─ markdown/index.tsx   markdownAction
 * ├─ ask/index.tsx        askAction
 * └─ registry.ts          ← 清单 → action 定义，唯一一处注册
 * ```
 *
 * ⇒ 本文件**没有任何具体 action 的渲染代码**；新增 action 只需新建目录 + 在
 *   `registry.ts` 注册一行，`Section.tsx` 一个字都不用动。
 *
 * ## 判决在 `pure/section.ts`，组件只画
 *
 * ```ts
 * const view = sectionViewOf(section.payload);          // 三种形态 + 降级，纯函数
 * const renderPhase = renderPhaseOf(phase, readonly);   // 生命周期 → 渲染阶段
 * const action = actionOf(view.kind);                   // 唯一查表
 * action.ui.render(renderPropsOf(action, …));           // 阶段是参数，返回值可能是 UNSUPPORTED
 * ```
 *
 * ⇒ 组件里没有 `if ($type === …)`、没有「这个 payload 算什么」——
 *   那些都在 pure 里，改一处不用改两遍。
 *
 * ## 三条用户指令
 *
 * ① **章节名用模板给的**（`section.label`），不编「正文」这种容器词。
 *    用户 `2026-11-15`：「那个『正文』那两个字。存在那里的意义是什么。他起到了什么作用？」
 *    ⇒ 没有作用。label 为空就**不画标题行**（不是画一个空标题）。
 * ② **ask 的选项能点**，点回调 `onAsk(sectionId, groupIndex, action)`。
 * ③ **组件不判「能不能编辑」** —— 只上报 `onEdit(sectionId)`，由父层决定
 *    （`readonly` 是父层灌进来的，组件不读卡片状态）。
 *
 * ## markdown 的解析在别处
 *
 * 章节内容只把源码交给 `content/markdown/index.tsx` 的 `<Markdown source={…} />`；
 * 解析（marked + GFM）与白名单净化在 `pure/markdown-tokens.ts`（用户 `2026-11-10`
 * 要求「找正规的 md 渲染器」）。**全链路不用 `dangerouslySetInnerHTML`**
 * —— 文字一律走子节点，结构上没有注入这条路。
 */

import { UNSUPPORTED, type RenderPhase } from '@taskboard/contracts';
import { useState, type ReactNode } from 'react';

import {
	canEditOf,
	jsonPreviewOf,
	renderPhaseOf,
	sectionViewOf,
	type AskAction,
	type SectionKind,
	type SectionLifecyclePhase,
	type SectionView,
} from '../pure/section.ts';
import type { CardSection } from '../types.ts';
import {
	actionOf,
	fallbackRenderer,
	renderPropsOf,
	type RegisteredAction,
	type UiRendererProps,
} from '../render-registry.ts';
import { SectionShell } from './SectionShell.tsx';

/** 组件属性（任务描述给的那一份，一个不多一个不少）。 */
export interface SectionProps {
	/** 章节 id（`Card.sections` 的 key）—— 回调原样带回它。 */
	readonly sectionId: string;
	/** 卡上的章节（`{ label, payload }`）。 */
	readonly section: CardSection;
	/** 章节序号（1 起，画在外壳的圆点里）。 */
	readonly index: number;
	/**
	 * 生命周期相位（用户 2026-11-21 采纳）：
	 * `create` = 草稿 / `active` = 进行·搁置 / `ended` = 完成。
	 *
	 * 省略时按 `readonly` 推导（`readonly === true` ⇒ `ended`，否则 `active`）——
	 * 保老调用方不传也照旧。
	 */
	readonly phase?: SectionPhase;
	/** `true` = 只读显示，`false` = 可点编辑（老口径；新代码优先用 `phase`）。 */
	readonly readonly?: boolean;
	/** 点这一章要编辑时上报（组件不判该不该编辑）。 */
	readonly onEdit?: (sectionId: string) => void;
	/**
	 * 内联编辑回写（`create` / `active` 相位用）。
	 *
	 * `patch` 是**要合并进 payload 的字段**（`text` 的 `value` / `placeholder`、
	 * `markdown` 的 `source`），组件不重算整份 payload。
	 */
	readonly onChange?: (sectionId: string, patch: Readonly<Record<string, unknown>>) => void;
	/** ask 选项被点（`value` 是选项的 label；`NO_ANSWER` = 都不要）。 */
	/**
	 * ask 作答动作。带 `groupIndex` —— 答案写在 `items[groupIndex]`。
	 */
	readonly onAsk?: (sectionId: string, groupIndex: number, action: AskAction) => void;
}

/**
 * 三个生命周期相位（`create` / `active` / `ended`）。
 *
 * ⚠ 渲染器的阶段是 `RenderPhase`（`edit` / `interact` / `freeze`），由
 *   `pure/section.ts` 的 `renderPhaseOf()` 换算 —— 不要在这里写第二份映射。
 */
export type SectionPhase = SectionLifecyclePhase;

/**
 * 内容类型的中文名 —— 已建卡/草稿里「控件不可改」，但要让用户看见现在是什么控件。
 *
 * `satisfies` 保证 key 覆盖 `SectionKind`（少一个会红，多一个也会红）。
 */
const KIND_LABEL = {
	text: '文本',
	markdown: '富文本',
	ask: '选项',
	unknown: '未知',
} satisfies Record<SectionKind, string>;

/**
 * 一个章节。
 *
 * @param props 见 `SectionProps`
 */
export function Section(props: SectionProps): ReactNode {
	const section = props.section;
	/* 相位：新口径优先；老调用方只传 readonly 时按它推导。 */
	const phase: SectionPhase = props.phase ?? (props.readonly === true ? 'ended' : 'active');
	/*
	 * 只读判定：**任一来源说冻结就冻结**。
	 *
	 * `phase === 'ended'` 是生命周期判决（#10 冻结期）；`props.readonly` 是
	 * 父层按更细的规则灌进来的结论（lead `2026-11-28`：详情页 markdown 永远只读
	 * —— markdown 在 #10 的「可编辑期」本来可改，但详情不是建卡页）。
	 * 两者取「或」：readonly 只能比 phase 更严，不能把冻结态放开。
	 */
	const readonlyFlag = phase === 'ended' || props.readonly === true;
	/*
	 * 渲染阶段（#84 的契约）：生命周期 + 父层只读 → `edit` / `interact` / `freeze`。
	 *
	 * ⚠ 只读（终结态，或父层按更细规则判成只读）⇒ `freeze`。
	 *   换算只在 `renderPhaseOf()` 一处，`Section` 不再自己判两个布尔。
	 */
	const renderPhase: RenderPhase = renderPhaseOf(phase, readonlyFlag);
	const view = sectionViewOf(section.payload);
	const label = typeof section.label === 'string' ? section.label : '';
	/*
	 * 能不能点进编辑：**结构**（只读 / 有没有回调）翻出来就完了，
	 * 判决在父层（`readonly` 就是它的结论）。ask 那一块自己管点击，
	 * 不把整章点成编辑入口 —— 否则点选项会同时触发编辑。
	 */
	const clickToEdit = canEditOf(readonlyFlag, props.onEdit !== undefined) && view.kind !== 'ask';

	const openEditor = (): void => {
		if (!clickToEdit) return;
		props.onEdit?.(props.sectionId);
	};

	/*
	 * 三处（建卡 / 详情未终结 / 详情终结）共用 `SectionShell` —— 唯一一套章节外观。
	 * mode 只影响可交互性：终结态给 `readonly`，其余给 `interactive`。
	 */
	return (
		<SectionShell
			index={props.index}
			title={label}
			mode={readonlyFlag ? 'readonly' : 'interactive'}
			sectionId={props.sectionId}
			kind={view.kind}
			/* 空 label 不画标题行（也不画类型徽章）—— 用户 2026-11-15 的要求。 */
			{...(label === '' ? {} : { typeLabel: KIND_LABEL[view.kind] })}
			{...(clickToEdit ? { onClick: openEditor } : {})}
		>
			<SectionContent
				view={view}
				rawPayload={section.payload}
				sectionId={props.sectionId}
				phase={renderPhase}
				{...(props.onChange === undefined ? {} : { onChange: props.onChange })}
				{...(props.onAsk === undefined ? {} : { onAsk: props.onAsk })}
			/>
		</SectionShell>
	);
}

/* ══════════════════════════════════════════════════════════
   内容分发：查表 + 按阶段渲染（或降级）
   ══════════════════════════════════════════════════════════ */

/** `SectionContent` 的属性 —— 只有「查表 + 传参」需要的东西。 */
interface SectionContentProps {
	/** pure 判出来的章节视图。 */
	readonly view: SectionView;
	/**
	 * 原始 payload —— **只给降级块用**（查不到 action / 这一阶段不支持时要展开 JSON）。
	 *
	 * 内容渲染器拿的是 `view`（归一后的），不是它：脏数据怎么解释只有 pure 一处真值。
	 */
	readonly rawPayload: unknown;
	readonly sectionId: string;
	/** 渲染阶段（不是生命周期相位 —— 换算在 `renderPhaseOf()`）。 */
	readonly phase: RenderPhase;
	readonly onChange?: (sectionId: string, patch: Readonly<Record<string, unknown>>) => void;
	readonly onAsk?: (sectionId: string, groupIndex: number, action: AskAction) => void;
}

/**
 * 内容分发 —— **查运行时注册表**，不是查本地字典。
 *
 * 用户 2026-11-22：
 * > 「这种外来的东西按照特征或者头在运行时注册和分发。应该有标准做法吧。
 * >   无论是 DI 还是责任链还是更简单的字典。这个问题很难吗？」
 *
 * ⇒ 唯一分发点：`actionOf(view.kind)`。内置三件由 `initRenderers()` 注册，
 *   第三方可以 `registerAction(… )` 追加。
 *   没注册的 kind 走降级块（展开原始 JSON，不白屏）。
 *
 * ## 两种结局（issue #84）
 *
 * | `ui.render()` 返回 | 画什么 |
 * |---|---|
 * | `ReactNode` | 原样交出去（用户可见渲染） |
 * | `UNSUPPORTED` | **降级块**（用户：「返回值为未知的，就调用降级的错误渲染器」）|
 */
function SectionContent(props: SectionContentProps): ReactNode {
	const action = actionOf(props.view.kind);
	if (action === undefined) {
		/*
		 * ③ 的路径：没有渲染器。
		 *
		 * `unknown` 是**正常可达**的（第三方 action 的 UI 没接）；另外三种 kind
		 * 只在 `initRenderers()` 没跑时才会走到这儿（bug）。
		 */
		if (props.view.kind === 'unknown') {
			return <UnknownBlock title={props.view.title} json={props.view.json} />;
		}
		return (
			<UnknownBlock
				title={`未注册的动作「${props.view.kind}」`}
				json={jsonPreviewOf(props.rawPayload)}
			/>
		);
	}

	/*
	 * 入参组装：**能力表决定给不给回调** —— 用户「不可编辑的不给交互」的落点。
	 * 不可编辑 ⇒ 不传 `onChange`；不可作答 ⇒ 不传 `onAsk`。
	 */
	const renderProps = renderPropsOf(action, {
		view: props.view,
		phase: props.phase,
		sectionId: props.sectionId,
		...(props.onChange === undefined ? {} : { onChange: props.onChange }),
		...(props.onAsk === undefined ? {} : { onAsk: props.onAsk }),
	});

	const rendered = action.ui.render(renderProps);
	if (rendered !== UNSUPPORTED) return rendered;

	/*
	 * 渲染器说「我不支持这一阶段 / 这份输入」⇒ 降级到**注册表里的降级渲染器**。
	 * 它不是内联 if，而是一个可替换的组件（用户 2026-11-22 的要求）。
	 */
	return (
		<UnsupportedBlock
			action={action}
			rawPayload={props.rawPayload}
			sectionId={props.sectionId}
			phase={props.phase}
		/>
	);
}

/**
 * 「这个 action 不支持这一阶段」的降级 —— 和「缺渲染器」共用同一个降级渲染器。
 *
 * @param props 命中的 action（只为拿 `type`）+ 原始 payload + 阶段
 */
function UnsupportedBlock(props: {
	readonly action: RegisteredAction;
	readonly rawPayload: unknown;
	readonly sectionId: string;
	readonly phase: RenderPhase;
}): ReactNode {
	const Fallback = fallbackRenderer();
	if (Fallback === undefined) {
		/*
		 * 降级槽位还没设（`initRenderers()` 没跑）—— 不能白屏。
		 * 退回和「没注册」同一个本地 JSON 块，至少把数据和原因摆出来。
		 */
		return (
			<UnknownBlock
				title={`action「${props.action.type}」不支持「${props.phase}」阶段`}
				json={jsonPreviewOf(props.rawPayload)}
			/>
		);
	}
	return (
		<Fallback
			payload={props.rawPayload}
			sectionId={props.sectionId}
			reason="unsupported"
			phase={props.phase}
			actionType={props.action.type}
		/>
	);
}

function UnknownBlock(props: { readonly title: string; readonly json: string }): ReactNode {
	const [open, setOpen] = useState(false);
	return (
		<div className="tb3-sec__unknown">
			<button
				type="button"
				className="ghost-btn"
				data-json-toggle
				aria-expanded={open}
				onClick={(event) => {
					/* 别让「展开 JSON」顺手把整章点成编辑。 */
					event.stopPropagation();
					setOpen((one) => !one);
				}}
			>
				{props.title} · {open ? '收起原始 JSON ▴' : '展开原始 JSON ▾'}
			</button>
			{open ? <pre className="payload-box">{props.json}</pre> : null}
		</div>
	);
}
