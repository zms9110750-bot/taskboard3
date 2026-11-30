/**
 * `@taskboard/store` —— 存储的**默认实现**，一个 Cordis 插件行。
 *
 * ## 这个包为什么存在
 *
 * 用户的拆分依据：
 * > 对于搜索，后端存储，这种东西，可能使用者想要不同的实现，
 * > 关闭部分插件并替换他的实现。
 *
 * 后来又裁掉了搜索那一半：
 * > 是把搜索并入 core 强依赖。ui 和 tool 都强依赖搜索，替换了搜索，
 * > 那接口也没法做啊。他只能说替换底层实现，那没有意义。
 * > 要么他增加 api，那又调用不了。所以没意义。就强耦合吧。
 *
 * ⇒ **今天只有存储是可替换的**，搜索已经并进 core、强耦合。
 *
 * ```
 * core 只认接口（CardStore）
 *    ↑
 *    ├── @taskboard/store ← 本包：默认实现（node:sqlite）
 *    └── 别人的实现        ← 关掉本包这行，装自己的一行
 * ```
 *
 * ⚠ 不要因为「本包曾经也 provide 搜索」就以为它还管搜索 —— 它不管了。
 *   `packages/search` 整个包已取消，`createSearch` 在 core 里。
 *
 * ## 它只做两件事
 *
 * 1. `provide('taskboard3Store', store)` —— 换实现只要提供同名服务
 * 2. 把配置里的 `dataDir` 传给实现
 *
 * **不做业务判断、不认识卡的状态、不碰模板。** 那些在 core。
 *
 * ## 为什么 `inject` 是空的
 *
 * `node:sqlite` / `node:fs` / `node:path` 都是 Node 内置模块。
 * 本包不需要任何宿主服务，所以没有依赖 —— 单独开它也能跑。
 *
 * ## 为什么 `ctx` 是 `Pick<Context, 'provide' | 'effect'>`
 *
 * 本包只调这两个方法。`@deepseek-ai/cordis` 是**宿主在运行时提供的**，不是本包的
 * npm 依赖：`src/host-types.d.ts` 只声明用到的成员（与 `@taskboard/dsh-client` /
 * `dsh-permissions` 同形态），编译期零依赖，也仍然能单独 `node --test`。
 *
 * ## 关闭它会怎样
 *
 * `dsh` 那边的 `inject` 里有 `taskboard3Store`，
 * 本行被关掉 ⇒ 依赖不满足 ⇒ 上层插件不激活（而不是抛错）。
 * **这是正确的失败方式。**
 */

// ⚠ 2026-11-27 验真：原 TODO(审查) 说「实际消费者是 dsh-core、上面引用漂移」——**不实**。
//   dsh/src/index.ts:97 `inject` 了 taskboard3Store 且消费其 kv，dsh-agent-guard 也 inject；
//   上面「dsh 那边的 inject」并没有漂移。按那条 TODO 改注释反而会写错。

// TODO(审查) 汇总 —— 本文件代码行之外、且**本轮清单没有覆盖**的问题（package.json / patch / 测试 / 架构）。
// TODO(审查): [package.json] 若本包要独立安装：缺 dsh.bundle.patch、exports["./cordis.patch.yml"]；
//   files 里的 cordis.patch.yml 没有 dsh.bundle.patch 时不会被 Plugin Manager 读取，可能是死文件。需 lead/用户确认是否独立安装。
// TODO(审查): [patch] cordis.patch.yml:18-23 的 !!js dshHomePath('taskboard3') 自认未实测；DSH 文档（composition-reference.md:17）形式合法，
//   但本仓从未验证。可直接改：装一次确认并删「未验证」注释；失败则回落显式路径（默认值需用户决定）。
// TODO(审查): [patch] 若 @taskboard/bundle 的 patch 已含本行，本包 cordis.patch.yml 是死文件。需 lead 确认装配归属。
// TODO(审查): [test] plugin.test.ts:35-51 假 ctx 仍复制「provide 同步 / effect 立即执行」假设，与真 Cordis 的
//   其它偏差抓不到（「disposer 返回 Promise」已在 #32 改为 await，不再靠假设）。
//   可直接改：加 type-only Plugin 契约断言，或一个真 Cordis 冒烟测试。
// TODO(审查): [test] 无重复激活/HMR 测试：apply 两次会开两个 SQLite 连接、provide 两次；框架是否 dispose-before-apply 未验证。
// TODO(审查): [架构建议] 若只服务 DSH：评估 ctx.storageDomain（open/get/closeAll）托管 SQLite，替代本包自带的 sqlite.ts + 自管 close；
//   需用户裁定是否放弃 MCP/独立可跑。

import { resolve } from 'node:path';

import type { Context } from '@deepseek-ai/cordis';
import { SERVICES } from '@taskboard/contracts';
import type { CardStore } from '@taskboard/core';
import { createSqliteStore, type SqliteStore } from './sqlite.ts';

/** Cordis 插件名。 */
export const name = 'taskboard3-store';

// TODO(审查): inject 声明为 readonly string[]（接真 Cordis Plugin 类型时可能不可赋值，未核实）；空数组本身只是文档，可留可删。

/** 前置服务：无。SQLite 是 Node 内置模块。 */
export const inject: readonly string[] = [];

/**
 * 本插件行的配置。
 *
 * ⚠ **只有类型，没有运行时 schema**：DSH 的 `Config` schema 会引入 schemastery
 *   依赖，而本包只校验一个字符串字段，不值当。运行时校验放在 `apply` 开头 ——
 *   坏配置在激活第一行就抛错，不会穿透到 io 的 `mkdir`。
 */
export interface Config {
	/**
	 * 数据目录（SQLite 库文件建在这里）。
	 *
	 * **必填；`Config` 本身不提供默认值** —— 本包不会自己编一个默认目录。
	 * 仓库自带的 `cordis.patch.yml` 用 `!!js dshHomePath('taskboard3')` 显式给值；
	 * 别的入口（如 mcp 的构造参数）同样必须显式传。
	 *
	 * 相对路径会被 `path.resolve` 按进程 cwd 解析；跨进程复用请传绝对路径。
	 */
	readonly dataDir: string;
}

/** 本插件用到的宿主上下文面（Cordis 的 `Context` 结构上满足它）。 */
export type ApplyContext = Pick<Context, 'provide' | 'effect'>;

/*
 * 名字的真值在 `@taskboard/contracts`（`SERVICES.store`）—— 消费方（`dsh-core` /
 * `dsh` / `dsh-agent-guard`）也引用同一个常量，改名会一起变。
 * 本导出保留给本包测试与已有的 import 路径（旧消费者不必改）。
 */

/** 提供的存储服务名。换实现必须提供同名服务。 */
export const STORE_SERVICE = SERVICES.store;

/**
 * 装一行：造实现，登记关库副作用，再 provide。
 *
 * ⚠ 顺序是刻意的：先 `effect` 再 `provide`。`provide` 若抛错（同名服务已存在），
 *   库句柄已经建好 —— 先登记 effect 才能保证卸载时仍会关闭它。
 *
 * @param ctx 宿主上下文（只需要 `provide` / `effect`）
 * @param config `{ dataDir }`
 */
export function apply(ctx: ApplyContext, config: Config): void {
	/* 运行时校验（Config 只有类型）：坏配置在这里报，而不是在 io 的 mkdir 里炸。 */
	const rawDataDir: unknown = config?.dataDir;
	if (typeof rawDataDir !== 'string' || rawDataDir.trim() === '') {
		throw new TypeError('[taskboard3/store] 配置项 dataDir 必须是非空字符串路径');
	}
	const dataDir = resolve(rawDataDir);

	/*
	 * ⚠ 类型用 `SqliteStore`（= `CardStore` + 只读的 `dbPath` / `countCards`），
	 *   不是窄成 `CardStore`：`provide` 出去的是**同一个对象**，只读端点
	 *   （`@taskboard/dsh` 的 `GET /api/workspace-info`）要靠这两个字段回答
	 *   「数据在哪、这个空间多少卡」（issue #87）。
	 *   `provide<CardStore>` 只为消费方的窄端口契约；运行期对象仍是完整的。
	 */
	const store: SqliteStore = createSqliteStore(dataDir);

	/*
	 * 关库是**本插件的副作用**：Cordis 卸载本行时调 `store.close()`。
	 *
	 * 为什么用 `effect` 而不是让调用方自己管：库句柄是**这一行**打开的，
	 * 就该由这一行关。换实现时，新实现自己登记自己的清理 —— 上层不用改。
	 *
	 * ⚠ **disposer 要把 `close()` 的 Promise 返回出去**（issue #32）。Cordis 只在
	 *   disposer *返回* Promise 时才 await 它：`Fiber._unload()` 里
	 *   `await Promise.all(this._disposables.clear().map(… await runDisposable(dispose) …))`，
	 *   失败被 catch 后交给 `ctx.logger.error`（源码级核实：`cordis/src/fiber.ts:712-730`，
	 *   其中等待在 :720-730；disposer 类型 `Disposable<T> = () => T` 见 :74，
	 *   effect 的两个重载见 :421-423）。
	 *
	 *   写成 `void store.close().catch(…)` 的后果有两层：卸载不等关库完成 ⇒ Windows 上
	 *   紧接着删数据目录会撞 EBUSY 窗口；自己 catch 还会把失败吞成一行 console，
	 *   Cordis 想记也记不到（它自己的 catch 会走 `ctx.logger.error`）。
	 *
	 *   `close()` 已幂等（`./sqlite.ts` 的 `closed` 标志），所以 Cordis 卸载与
	 *   测试清理各调一次都安全。
	 */
	ctx.effect(() => () => store.close(), 'taskboard3-store: close database');

	ctx.provide<CardStore>(STORE_SERVICE, store);
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 * 原独立包 `io` 的持久化实现（2026-11-30 并入本包，issue #6 第 2 项）
 * ──────────────────────────────────────────────────────────────────────────
 *
 * 讨论 #8 第 5 节：`io`（D 持久化）与 `store`（E 装配）**行为上是两簇**，
 * 但「只有一个实现、只有一个消费者」⇒ 裁定**接受合并**（打包便利，
 * 概念上不要当成同一能力）。迁移方式：源文件逐字搬过来，本包入口
 * 再导出 `createSqliteStore`（旧 `io` 包的消费方改包名即可）。
 *
 * ```
 * core/src/ports.ts     CardStore 接口（纯声明，零 node: import）
 *    ↑
 *    └── ./sqlite.ts     本包：SQLite 实现（真 IO 都在这里）  ← 默认
 *        ├── ./index.ts  本文件：插件行（provide / effect）—— E 簇
 *        └── 别人的实现   给 `createTaskboard({ store })` 传一个满足 CardStore 的对象
 * ```
 *
 * **`core` 不认识本包的具体实现** —— 依赖单向：本包 → `core`，且只
 * `import type` core（core 在 package.json 里仍是运行时依赖，但类型上只用端口）。
 *
 * 设计动机（用户 `2026-11-23` 原话）、表结构与实现细节在 `sqlite.ts` 文件头。
 */

/*
 * TODO(审查) 汇总 —— 原 `io` 包的包配置 / 产物 / 架构问题，并入后仍成立。
 * 源码内问题见 sqlite.ts 对应位置的内联 TODO；2026-11-25 pkg-io 只读审查。
 *
 * ~~TODO(审查): 产物 lib/types/index.d.ts 里的 './sqlite.ts' 是否为陈旧产物~~
 *   ⚠ 2026-11-30 验真：**不是陈旧产物**，是 tsc 5.9 的声明输出行为 ——
 *   `lib/index.js` 里已改写成 `./sqlite.js`，而 `.d.ts` 保留 `./sqlite.ts`；
 *   全仓同形（`core` / `dsh` / `contracts` 的 `lib/types/*.d.ts` 一样保留 `.ts`），
 *   且 `tsc -p tsconfig.test.json` exit 0（10 个测试文件 import `@taskboard/store`
 *   的 `createSqliteStore`，类型解析成功）⇒ 无需处理，本条关闭。
 * TODO(审查): test 缺两类用例：kv 重开持久、同 id 跨 workspace。加用例即可。可直接改。
 * TODO(审查): 架构上应在 core 暴露 CardSchema/parseCard，并把 CardStore conformance
 *   测试放 core 供各实现复用（现有 SQLite 用例是从 core 搬来的）。需 lead/用户决定。
 * TODO(审查): 端口无 delete/purge，现阶段 OK；若将来加「彻底删除」，需扩端口或
 *   实现内部按 deleted+时间清理 —— 语义变更，需用户决定。
 */

/**
 * SQLite 实现的入口（原 `io` 包的出口）。
 *
 * 保留这个再导出，是为了让原来从独立包 `io` 导入 `createSqliteStore` 的消费方
 * （`dsh` / `dsh-core` / `dsh-tools` / `dsh-agent-guard` / `dsh-client` 的测试夹具）
 * 只改包名、不改导入名 —— 接口面与迁移前一致。
 */
export { createSqliteStore } from './sqlite.ts';
/* 只读检查面（`dbPath` / `countCards`）的类型 —— 消费者（测试 / dsh）按需引用。 */
export type { SqliteStore } from './sqlite.ts';

