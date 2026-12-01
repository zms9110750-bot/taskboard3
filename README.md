# taskboard3

带状态机与关系的**任务卡板**，做成 DeepSeek Harness（DSH）的插件 bundle。

不是 todo 树：卡有**类型**（目标 / 设计 / 工作 / 记录）、**9 个状态**、**6 种关系**，卡里的章节可以是可交互的 `action`。

---

## 它长什么样

装进 DSH 之后，任务板是右侧工作区里的一个视图：

- **科技树**：按父子关系分层排布，组可折叠，连线标出关系类型
- **卡详情**：标题 / 状态 / 标签 / 关系 / 章节（文本、Markdown、选项）+ 历史
- **工具权限页**：把 AI 能用的工具分组、分档、按需授权

---

## 快速开始

```powershell
corepack pnpm install

# 构建 12 个包（按依赖顺序）
node node_modules/typescript/bin/tsc -b `
  packages/contracts packages/protocol packages/core packages/tools packages/store `
  packages/dsh-core packages/dsh-tools packages/dsh-agent-guard packages/dsh-agent-loop `
  packages/dsh packages/dsh-client packages/dsh-permissions

# 测试（从任意 cwd 都可以）
node --test "packages/*/test/**/*.test.ts"
```

装进 DSH：

```powershell
# 把本仓库的包 link 进一个 profile
node scripts/link-worktree.mjs --profile <profile 名> --worktree <本仓库路径>
dsh web --profile <profile 名> --port 51740 --no-open
```

---

## 仓库结构

```
packages/            12 个包 + bundle 壳
├─ contracts         跨包契约：8 个 DI 服务名 + wire DTO + 端口形状（零依赖）
├─ protocol          词汇与判决：9 状态 / 4 组 / 6 关系 / 错误码
├─ core              领域逻辑（卡、模板、转移、搜索、阻碍、取代）
├─ store             SQLite 实现 + 插件行
├─ tools             AI 工具定义层（MCP / DSH 通用）
├─ dsh *             DSH 专属：装配、工具注册、守卫、消息循环、HTTP、客户端 UI
└─ bundle            bundle 壳：cordis.patch.yml 里 insert 8 行
```

各包职责与「关掉它会怎样」见 [`docs/packages/分包.md`](docs/packages/分包.md)。

---

## 文档在哪

| 想知道 | 看 |
|---|---|
| 某个功能**为什么**这么做、约束是什么 | [`docs/reviews/`](docs/reviews/)（一个 md 一个行为，需要更底层就开同名文件夹） |
| 这些行为**怎么组织成包**、接口长什么样 | [`docs/packages/`](docs/packages/)（复用 → 分包 → 契约与接口） |
| 为什么**现在不是**某个方案 | [`docs/archive/`](docs/archive/) |
| 交接细节（构建 / 验证 / 隔离环境 / 演示数据） | [`docs/交付.md`](docs/交付.md) |
| 全部文档的索引与状态 | [`docs/README.md`](docs/README.md) |

---

## 开发约定

- **纯 TypeScript**：没有手写的 `.js` / `.mjs` 源文件（`lib/` 是产物）
- **相对导入写 `.ts`**：`import { x } from './card.ts'` —— 这样 `node --test` 能直接跑源码
- **测试跑源码不跑产物**：`test/*.test.ts` 引 `../src/`，避免"改了源码忘了构建却全绿"
- **编译期守护优先**：键集用 `satisfies`（少一个键、多一个键都会红），不用 `Object.freeze` + 类型标注
- **阈值必须量过**：写百分比之前先在真实容器、最坏典型状态下量

完整规则见 [`AGENTS.md`](AGENTS.md)（8 条绝对规则 + 11 条「动笔之前先想」）。

---

## 状态

- 12 个包，测试 **2193 条**
- CI 手动触发（`.github/workflows/ci.yml`），不在 push 时自动跑
- 未完成事项见 [`docs/计划.md`](docs/计划.md)
