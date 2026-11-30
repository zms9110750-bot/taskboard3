/**
 * 兼容出口 —— **HTTP 路由的真实实现在 `./http/` 目录里**，本文件只剩转发。
 *
 * ## 为什么还留着这个文件
 *
 * `2026-11-30` 把 1267 行的 `src/http.ts` 按路由组拆成 `src/http/*.ts`。
 * 拆分后**外部导入路径一律不变**：
 *
 * - `src/index.ts` 的 `export { createHandler, mountRoutes, ROUTE_PREFIX } from './http.ts'`
 * - `test/*.test.ts` 的 `import { createHandler, ROUTE_PREFIX, type RouteDeps } from '../src/http.ts'`
 *
 * Node 的 ESM 解析**不会**把 `../src/http.ts` 映射到 `../src/http/index.ts`
 * ⇒ 直接删掉本文件会让所有旧路径 `ERR_MODULE_NOT_FOUND`。
 *
 * ## 为什么不反过来（把 `http.ts` 做成装配、`http/` 只放模块）
 *
 * 装配要 import 每一个 `routes-*.ts`，而这些模块又要用 `RouteDeps` / `RouteContext`
 * —— 类型留在 `http.ts` 就形成循环。现在依赖是单向的：
 *
 * ```
 * http.ts ──▶ http/index.ts ──▶ http/routes-*.ts ──▶ http/{context,envelope,request}.ts
 * ```
 *
 * ⚠ **新代码不要 import 本文件**，直接 import `./http/index.ts`
 *   （只有「不能改的旧路径」才走这里）。
 */

export { createHandler, mountRoutes, ROUTE_PREFIX } from './http/index.ts';
export type { RouteContext, RouteDeps, RouteHandler } from './http/index.ts';
