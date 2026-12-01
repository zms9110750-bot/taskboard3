# ask 作答

| 字段 | 值 |
|---|---|
| 状态 | 已采纳（用户 2026-11-27：#10） |
| 上级 | `../卡具有行为.md` |
| 依赖 | `../卡状态.md`（作答之后卡怎么回流，归状态机管，本份不搬状态） |

## 动机

#9 动机 1.i：ask 工具会阻塞消息循环。所以要把「提问」从一次工具调用，变成**卡上的一个可作答章节** ——
ai 建卡提问，用户异步选，之后 ai 再来读。

## 设计

所以我要：`ask` 永远是**复数形态**，不是「一个问题对应一个章节」的单值。

原文四条（用户 2026-11-27：#10）：

1. 不同于其他控件，`ask` 要考虑的问题可能为复数，而不是和章节一一对应 ⇒ 因此应当**始终为复数形态**；
2. 应当同时考虑**单选和多选**；
3. `自填项` 要作为**始终可用**的选项；
4. `未选择` 要作为**始终可用**的选项，并且是**默认选项**。

### 边界

- **最小合法形态是「一个空问题组」**，不是空对象 —— 组本身存在，选项可以为空（`packages/core/src/template/actions.ts` 的 `askSchema`：`items` 至少一条，每条必须有 `options`）。
- **三个答案态**都要能表达：不存在 = 还没答；`[]` = 看了，但都不要；`["A"]` = 选了 A。所以 `picked` 是数组，且**不能**用"空数组"表示"还没答"。
- **自填值单独存**（`custom` 数组），不塞进 `picked` —— 否则"选了 A 又自己写了一段"没法表达。
- **单选组任一时刻只有一处已选**：点选项 ⇒ 自填行取消；点自填 ⇒ 清掉选项。

### 反例（不做什么）

- ❌ 一个问题一个章节：原文明确说提问数与章节数无关。
- ❌ 把「未选择」做成"清空"或"跳过"：它是**一个明确的答案**，可点、可回退，且是默认。
- ❌ 让自填框变成必填：不填就仍是「未选择」。

## 落地

- payload schema：`packages/core/src/template/actions.ts` 的 `askSchema` / `askItemSchema`（`items` / `options` / `multi_select` / `picked` / `custom`）
- 作答的纯逻辑：`packages/dsh-client/src/pure/section.ts`（`askDraftViewOf` / `askCustomCommitOf` / `AskAction` / `askStateLabelOf`）
- 作答界面：`packages/dsh-client/src/renderers/content/ask/index.tsx`（默认导出七个小组件：`AskSection` / `AskGroupCard` / `AskGroupHead` / `AskOptionRow` / `AskCustomRow` / `AskRow` / `AskMark`）
- 建卡期"编辑问卷本身"（不是作答）：`packages/dsh-client/src/renderers/create/SectionEditorAsk.tsx`
- 写回卡：`packages/core/src/content-path.ts` 的 `replaceInContent`（按章节路径改 payload）
- 作答后的状态回流：`packages/core/src/transition.ts`（「需要信息」→「提交 / 处理中」的系统转移）

## 界面

**不新画设计图**：三个阶段都已有组件 —— 作答见 `packages/dsh-client/src/renderers/content/ask/index.tsx`，
建卡期编辑问卷见 `packages/dsh-client/src/renderers/create/SectionEditorAsk.tsx`。

三阶段在这个控件上的具体差别（原文表格已定）：编辑期能增删问题组与选项、能切单选多选；
交互期能点选、能填自填框、能点「未选择」重置；冻结期只**展示选择**。

## 代价

- **复数组 + 自填 + 未选择** ⇒ payload 比"一个问题一个答案"复杂得多（`picked` 与 `custom` 两条数组，且没有 `custom_active` 这种便捷字段）。
- **作答是"一次编辑一次提交"**：输入框失焦才落库，没失焦就切走会丢草稿。
- **单选组的一致性靠父层**：点选项清自填、点自填清选项，这条规则不在组件里，而在应用 `AskAction` 的那一层 —— 新增一个入口忘了走它就破。
- 备选（已否）：把 `ask` 做成只有一个问题的单值 —— 与原文第 1 条冲突（提问可能为复数）。
