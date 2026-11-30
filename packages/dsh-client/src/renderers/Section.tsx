/**
 * 卡片正文里的**一个章节**：章节名 + 内容。本文件做两件事 ——
 * **搭外壳**（`SectionShell`）+ **查表**（`rendererOf(view.kind)`）。
 *
 * ## ⚠ 本文件里还住着 text / markdown 的实现
 *
 * #74 已经把「契约」定成三阶段接口（`ContentRenderer`），三个实现现在是
 * `textRenderer` / `markdownRenderer`（本文件底部）/ `askRenderer`
 * （`builtin-renderers.tsx` 里的薄适配）。
 *
 * **#73 会把这两个实现搬去 `renderers/content/{text,markdown}/index.tsx`**，
 * 本文件只剩「外壳 + 查表」。在那之前，下面这半页仍是「分派 + 实现同居」的老结构。
 *
 * ## 判决在 `pure/section.ts`，组件只画
 *
 * ```ts
 * const view = sectionViewOf(section.payload);   // 三种形态 + 降级，纯函数
 * const Content = rendererOf(view.kind);         // 唯一查表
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
 * 章节内容只把源码交给 `<Markdown source={…} />`；解析（marked + GFM）与白名单
 * 净化在 `pure/markdown-tokens.ts`（用户 `2026-11-10` 要求「找正规的 md 渲染器」）。
 * **本文件永远不用 `dangerouslySetInnerHTML`** —— 文字一律走子节点，结构上没有注入这条路。
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';

import {
	canEditOf,
	jsonPreviewOf,
	sectionViewOf,
	type AskAction,
	type MarkdownSectionView,
	type SectionKind,
	type SectionView,
	type TextSectionView,
} from '../pure/section.ts';
import type { CardSection } from '../types.ts';
import {
	rendererOf,
	type ContentRenderer,
	type ContentRendererProps,
	type RegisteredRenderer,
} from '../render-registry.ts';
import { Markdown } from './Markdown.tsx';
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

/** 三个生命周期相位。 */
export type SectionPhase = 'create' | 'active' | 'ended';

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
	 * 两个阶段布尔是**契约**（#74），不是约定 —— 渲染器拿到它们就知道该画哪一阶段：
	 *
	 * | 布尔 | 含义 | 渲染器里对应 |
	 * |---|---|---|
	 * | `editable` | 可编辑期（建卡 / 草稿）| 改结构（`edit`）|
	 * | `interactive` | 交互期（进行 / 搁置）| 能填能点（`interact`）|
	 *
	 * 只读（终结态，或父层按更细规则判成只读）⇒ 两个都 false ⇒ 只能 `freeze`。
	 */
	const view = sectionViewOf(section.payload);
	const label = typeof section.label === 'string' ? section.label : '';
	const editable = phase === 'create' && !readonlyFlag;
	const interactive = phase === 'active' && !readonlyFlag;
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
				editable={editable}
				interactive={interactive}
				{...(props.onChange === undefined ? {} : { onChange: props.onChange })}
				{...(props.onAsk === undefined ? {} : { onAsk: props.onAsk })}
			/>
		</SectionShell>
	);
}

/* ══════════════════════════════════════════════════════════
   内容分发：查表 + 选阶段
   ══════════════════════════════════════════════════════════ */

/** `SectionContent` 的属性 —— 只有「查表 + 传参」需要的东西。 */
interface SectionContentProps {
	/** pure 判出来的章节视图。 */
	readonly view: SectionView;
	/**
	 * 原始 payload —— **只给降级块用**（查不到渲染器时要展开 JSON）。
	 *
	 * 内容渲染器拿的是 `view`（归一后的），不是它：脏数据怎么解释只有 pure 一处真值。
	 */
	readonly rawPayload: unknown;
	readonly sectionId: string;
	readonly editable: boolean;
	readonly interactive: boolean;
	readonly onChange?: (sectionId: string, patch: Readonly<Record<string, unknown>>) => void;
	readonly onAsk?: (sectionId: string, groupIndex: number, action: AskAction) => void;
}

/**
 * 阶段选择：**从本期允许的最高阶段往下沉**，`freeze` 是底线（类型上必填）。
 *
 * | 本期 | 有 `edit` | 只有 `interact` | 只有 `freeze` |
 * |---|---|---|---|
 * | 可编辑期 | `edit` | `interact` | `freeze` |
 * | 交互期 | —— | `interact` | `freeze` |
 * | 冻结期 | —— | —— | `freeze` |
 *
 * 例：`ask` 没有 `edit`（它的编辑是建卡另一条路径）⇒ 草稿期也走 `interact`；
 *     `markdown` 没有 `interact` ⇒ 交互期走 `freeze`（只读渲染）。
 *
 * @param renderer 查表命中的渲染器
 * @param editable 可编辑期
 * @param interactive 交互期
 */
function stageOf(
	renderer: RegisteredRenderer,
	editable: boolean,
	interactive: boolean,
): (props: ContentRendererProps<SectionView>) => ReactNode {
	if (editable && renderer.edit !== undefined) return renderer.edit;
	if ((editable || interactive) && renderer.interact !== undefined) return renderer.interact;
	return renderer.freeze;
}

/**
 * 内容分发 —— **查运行时注册表**，不是查本地字典。
 *
 * 用户 2026-11-22：
 * > 「这种外来的东西按照特征或者头在运行时注册和分发。应该有标准做法吧。
 * >   无论是 DI 还是责任链还是更简单的字典。这个问题很难吗？」
 *
 * ⇒ 唯一分发点：`rendererOf(view.kind)`。内置三件由 `initRenderers()` 注册，
 *   第三方可以 `registerRenderer('foo', …)` 追加。
 *   没注册的 kind 走降级块（展开原始 JSON，不白屏）。
 */
function SectionContent(props: SectionContentProps): ReactNode {
	const Content = rendererOf(props.view.kind);
	if (Content === undefined) {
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

	const Stage = stageOf(Content, props.editable, props.interactive);
	const common: ContentRendererProps<SectionView> = {
		payload: props.view,
		sectionId: props.sectionId,
		editable: props.editable,
		interactive: props.interactive,
		...(props.onChange === undefined ? {} : { onChange: props.onChange }),
		...(props.onAsk === undefined ? {} : { onAsk: props.onAsk }),
	};

	return <Stage {...common} />;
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

/* ══════════════════════════════════════════════════════════
   text / markdown 的三阶段实现（用户 2026-11-21 采纳）

   ⚠ #73 会把这一整段搬去 `renderers/content/{text,markdown}/index.tsx`，
     本文件只留「外壳 + 查表」。现在它和分派同居 —— 正是 #73 要解决的问题。
   ══════════════════════════════════════════════════════════ */

/**
 * `text` 的 payload —— 就是 `sectionViewOf()` 对 text payload 的渲染决定。
 *
 * 不是卡上的原始 payload：脏数据怎么解释只有 `pure/section.ts` 一处真值（见
 * `render-registry.ts` 里 `ContentRendererProps.payload` 的说明）。
 */
export type TextPayload = TextSectionView;

/**
 * 这个 view 是不是 text 的。
 *
 * @param view 章节视图（纯函数判完的）
 */
export function isTextPayload(view: SectionView): view is TextPayload {
	return view.kind === 'text';
}

/** 父层没接线 / 冻结期共用的只读形状 —— **保留框**（候选 2）。 */
function ReadOnlyText(props: {
	readonly view: TextPayload;
	/** 这一帧属于哪个阶段（`data-section-phase`，预览/测试用的稳定钩子）。 */
	readonly phase: 'create' | 'active' | 'ended';
}): ReactNode {
	return (
		<div className="tb3-sec__field">
			<textarea
				className="tb3-sec__textarea is-readonly"
				value={props.view.value}
				placeholder={props.view.placeholder}
				rows={Math.max(2, props.view.value.split('\n').length)}
				readOnly
				data-section-phase={props.phase}
			/>
		</div>
	);
}

/** 正文 / 灰字的本地草稿句柄（`edit` 与 `interact` 各持一份，互不影响）。 */
interface TextDrafts {
	/** 正文框当前文字。 */
	readonly value: string;
	/** 灰字输入框当前文字。 */
	readonly placeholder: string;
	readonly onValueFocus: () => void;
	readonly onValueChange: (next: string) => void;
	readonly onValueBlur: () => void;
	readonly onPlaceholderFocus: () => void;
	readonly onPlaceholderChange: (next: string) => void;
	readonly onPlaceholderBlur: () => void;
}

/**
 * 受控草稿：服务端回声会同步进草稿，但**正在输入的那一格不被覆盖**。
 *
 * @param view 这一帧的 payload
 * @param onPatch 要合并进 payload 的字段（`undefined` = 父层没接线，失焦不写）
 */
function useTextDrafts(
	view: TextPayload,
	onPatch: ((fields: Readonly<Record<string, unknown>>) => void) | undefined,
): TextDrafts {
	const [draft, setDraft] = useState(view.value);
	const [placeholderDraft, setPlaceholderDraft] = useState(view.placeholder);
	const valueFocused = useRef(false);
	const placeholderFocused = useRef(false);

	useEffect(() => {
		if (!valueFocused.current) setDraft(view.value);
	}, [view.value]);
	useEffect(() => {
		if (!placeholderFocused.current) setPlaceholderDraft(view.placeholder);
	}, [view.placeholder]);

	return {
		value: draft,
		placeholder: placeholderDraft,
		onValueFocus: () => {
			valueFocused.current = true;
		},
		onValueChange: setDraft,
		onValueBlur: () => {
			valueFocused.current = false;
			if (draft !== view.value) onPatch?.({ value: draft });
		},
		onPlaceholderFocus: () => {
			placeholderFocused.current = true;
		},
		onPlaceholderChange: setPlaceholderDraft,
		onPlaceholderBlur: () => {
			placeholderFocused.current = false;
			if (placeholderDraft !== view.placeholder) onPatch?.({ placeholder: placeholderDraft });
		},
	};
}

/**
 * `props.onChange`（章节 id + patch）→ `onPatch`（只有 patch）。
 *
 * @param props 渲染器的 props
 */
function patchHandlerOf(
	props: ContentRendererProps<TextPayload>,
): ((fields: Readonly<Record<string, unknown>>) => void) | undefined {
	const change = props.onChange;
	if (change === undefined) return undefined;
	return (fields) => {
		change(props.sectionId, fields);
	};
}

/**
 * 可编辑期（草稿 / 建卡）：正文框 + 灰字折叠区（候选 3）。
 *
 * @param props payload / sectionId / onChange
 */
function TextEdit(props: ContentRendererProps<TextPayload>): ReactNode {
	const view = props.payload;
	const onPatch = patchHandlerOf(props);
	const drafts = useTextDrafts(view, onPatch);

	/* 父层没接线（`onChange` 缺省）时不假装能改 —— 和冻结态同一个只读形状。 */
	if (onPatch === undefined) return <ReadOnlyText view={view} phase="create" />;

	return (
		<div className="tb3-sec__field">
			<textarea
				className="tb3-sec__textarea"
				value={drafts.value}
				rows={Math.max(2, drafts.value.split('\n').length)}
				onFocus={drafts.onValueFocus}
				onChange={(event) => {
					drafts.onValueChange(event.target.value);
				}}
				onBlur={drafts.onValueBlur}
				data-section-phase="create"
			/>
			<details className="tb3-sec__decl">
				<summary>
					声明（灰字）：
					{drafts.placeholder === '' ? '（未设置）' : drafts.placeholder}
				</summary>
				<input
					className="tb3-sec__decl-input"
					value={drafts.placeholder}
					placeholder="清空正文后，框里显示这句灰字"
					onFocus={drafts.onPlaceholderFocus}
					onChange={(event) => {
						drafts.onPlaceholderChange(event.target.value);
					}}
					onBlur={drafts.onPlaceholderBlur}
				/>
			</details>
		</div>
	);
}

/**
 * 交互期（进行 / 搁置）：单框 + 灰字 = `placeholder`（候选 1）。
 *
 * @param props payload / sectionId / onChange
 */
function TextInteract(props: ContentRendererProps<TextPayload>): ReactNode {
	const view = props.payload;
	const onPatch = patchHandlerOf(props);
	const drafts = useTextDrafts(view, onPatch);

	if (onPatch === undefined) return <ReadOnlyText view={view} phase="active" />;

	return (
		<div className="tb3-sec__field">
			<textarea
				className="tb3-sec__textarea"
				value={drafts.value}
				placeholder={view.placeholder}
				rows={Math.max(2, drafts.value.split('\n').length)}
				onFocus={drafts.onValueFocus}
				onChange={(event) => {
					drafts.onValueChange(event.target.value);
				}}
				onBlur={drafts.onValueBlur}
				data-section-phase="active"
			/>
		</div>
	);
}

/**
 * 冻结期（终结态）：只读 `textarea`（候选 2）。
 *
 * @param props payload
 */
function TextFreeze(props: ContentRendererProps<TextPayload>): ReactNode {
	return <ReadOnlyText view={props.payload} phase="ended" />;
}

/**
 * `text` 的渲染器 —— 注册表里 `text` 这一项。
 *
 * 类型是 `ContentRenderer<TextPayload>`：payload 具体、三个阶段各自签名，
 * 漏一个阶段（`freeze` 必填）或把 payload 写回 `unknown` 都编译不过。
 */
export const textRenderer: ContentRenderer<TextPayload> = {
	edit: TextEdit,
	interact: TextInteract,
	freeze: TextFreeze,
};

/* ── markdown ── */

/** `markdown` 的 payload —— `sectionViewOf()` 对 markdown payload 的渲染决定。 */
export type MarkdownPayload = MarkdownSectionView;

/**
 * 这个 view 是不是 markdown 的。
 *
 * @param view 章节视图（纯函数判完的）
 */
export function isMarkdownPayload(view: SectionView): view is MarkdownPayload {
	return view.kind === 'markdown';
}

/**
 * 只读渲染 —— `freeze` 用，`edit` 的预览分支也用它（同一套渲染，不抄两遍）。
 *
 * @param props 这一帧的 payload
 */
function MarkdownReadOnly(props: { readonly view: MarkdownPayload }): ReactNode {
	if (props.view.empty) {
		return <div className="tb3-sec__placeholder">{props.view.placeholder}</div>;
	}
	return <Markdown source={props.view.source} />;
}

/**
 * 可编辑期（建卡 / 草稿）：源码框 + 「查看预览」。
 *
 * ⚠ 只有 **`edit`** 可编辑（契约 `02-action.md:263-265`：create = 源码框 + 查看预览；
 *   active / ended 都是**只读渲染**）。不能只看「有没有 onChange」—— 那样 active
 *   也会变成源码框，所以「哪个阶段」由注册表（`Section`）判，本函数只负责画。
 *
 * @param props payload / sectionId / onChange
 */
function MarkdownEdit(props: ContentRendererProps<MarkdownPayload>): ReactNode {
	const view = props.payload;
	const change = props.onChange;
	const [preview, setPreview] = useState(false);

	/* 父层没接线 ⇒ 不假装能改，和冻结态同一个只读形状。 */
	if (change === undefined) return <MarkdownReadOnly view={view} />;

	return (
		<div className="tb3-sec__field">
			{preview ? (
				<MarkdownReadOnly view={view} />
			) : (
				<textarea
					className="tb3-sec__textarea is-mono"
					value={view.source}
					placeholder={view.placeholder}
					rows={Math.max(4, view.source.split('\n').length)}
					onChange={(event) => {
						/*
						 * ⚠ 字段名必须是 `value`（markdownSchema 是 `{ value, placeholder }`）。
						 * 之前写的是 `source` —— 那是**渲染视图**的字段名，不是 payload 字段，
						 * 写进去等于丢数据（网页级 DOM 测试抓到的）。
						 */
						change(props.sectionId, { value: event.target.value });
					}}
					data-section-phase="create"
				/>
			)}
			<div className="tb3-sec__actions">
				<button
					type="button"
					className="ghost-btn"
					onClick={() => {
						setPreview(!preview);
					}}
				>
					{preview ? '← 回源码' : '查看预览'}
				</button>
			</div>
		</div>
	);
}

/**
 * 冻结期（终结态 / 交互期）：只读渲染。
 *
 * @param props payload
 */
function MarkdownFreeze(props: ContentRendererProps<MarkdownPayload>): ReactNode {
	return <MarkdownReadOnly view={props.payload} />;
}

/**
 * `markdown` 的渲染器 —— 注册表里 `markdown` 这一项。
 *
 * 注意**没有 `interact`**：交互期 / 终结态都是只读渲染，阶段选择下沉到 `freeze`。
 */
export const markdownRenderer: ContentRenderer<MarkdownPayload> = {
	edit: MarkdownEdit,
	freeze: MarkdownFreeze,
};
