# 文本与 md

| 字段 | 值 |
|---|---|
| 状态 | 已采纳（用户 2026-11-27：#10） |
| 上级 | `../卡具有行为.md` |
| 依赖 | 无 |

## 动机

`ask` 之外还要两种"不用作答、只用来写和看"的章节：

- 用户 2026-11-27（#10）：「`text`：可以编辑灰色字体」—— 一个空的输入框，灰字提示"这里该写什么"；
- 同一处：「`md`：可以渲染 md；只读；可以预览」—— AI 写出来的结构化内容（方案、结论、复盘）要能排版着看。

## 设计

所以我要：两个独立控件，**编辑能力不同**，不是"一个富文本开关的两档"。

### `text`

| 阶段 | 原文 | 现在的做法 |
|---|---|---|
| 编辑 | 可以编辑灰色字；可以编辑初始字（原文承认"通常不应该"，理由是 json 架构校验无法验证 ai 是否为初始字传递参数；为了一致性给 UI 加了这个能力），默认是编辑灰字 | 正文框 + 灰字区 |
| 交互 | 输入框可编辑 | 单框，灰字就是 HTML `placeholder` |
| 冻结 | 输入框可选但只读（为了可能复制文字） | 只读 `textarea`，保留框的形状 |

### `md`

| 阶段 | 原文 |
|---|---|
| 编辑 | 文本输入框编辑内容；一个按钮预览 md |
| 交互 | 渲染 md，**和终结态表现一样** |
| 冻结 | 渲染 md |

⇒ `md` 只有编辑期可写。这是两者最实质的差别：`md` 一旦采纳就**只能看**，`text` 采纳后还能改。

### 边界

- 灰字（`placeholder`）三态一致：两个控件都用它表示"空框里该写什么"，不随阶段换文案。
- `md` 的渲染要**白名单净化**，解析与清洗只有一处真值（`packages/dsh-client/src/pure/markdown-tokens.ts`），渲染器只把源码交给 `<Markdown>`。
- 两个控件的 payload 形状相同（`value` + `placeholder`），差别只有 `$type` —— 所以不能靠"有没有值"来区分，必须看 `$type`。

### 反例（不做什么）

- ❌ 让 `md` 在交互期可编辑：原文写死「交互期 = 渲染 md，和终结态表现一样」。
- ❌ 把 `text` 的冻结态做成纯文本行：原文要"框还在，只是只读"，因为要能选中复制。
- ❌ 用 `dangerouslySetInnerHTML` 渲染 md 的正文：那等于给卡开了一条注入路径。

## 落地

- payload schema：`packages/core/src/template/actions.ts` 的 `textSchema` / `markdownSchema`
- 文本渲染器（给 tool 用，不是 UI）：`packages/core/src/action-text.ts`
- 渲染器：`packages/dsh-client/src/renderers/content/text/index.tsx`、`content/markdown/index.tsx`
- md 解析与净化：`packages/dsh-client/src/renderers/Markdown.tsx`、`packages/dsh-client/src/pure/markdown-tokens.ts`
- 建卡期编辑：`packages/dsh-client/src/renderers/create/SectionFormItem.tsx`
- 阶段判定：`packages/dsh-client/src/pure/section.ts`（`TextSectionView` / `MarkdownSectionView`）

## 界面

**不新画设计图**：两种控件的三阶段都已有组件 —— 见
`packages/dsh-client/src/renderers/content/text/index.tsx`、`packages/dsh-client/src/renderers/content/markdown/index.tsx`。

## 代价

- **两个控件的名字在 issue 与代码里不一致**：原文叫 `md`，代码里 action id 是 `markdown`（`packages/core/src/template/actions.ts:44`）；词表只有一份，以代码为准。
- **编辑期与冻结期几乎是两套 DOM**（`text` 尤其如此）⇒ 换阶段会重挂组件，打字到一半的草稿会丢。
- **`md` 只能预览一次就冻结**：内容写错只能取代出新卡。
- 备选（已否）：把 `md` 做成可编辑的富文本 —— 与"冻结期不许漂移"冲突，而且富文本的编辑产物无法保证和 schema 一致。
