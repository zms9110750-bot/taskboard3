/**
 * 事件流路由组：`GET /api/events`（SSE）。
 *
 * ⚠ **原型期脚手架**，与 `core/src/bus.ts` 同生共死。
 *   拆 `bus.ts` 时删掉本文件 + `RouteDeps.events` + `src/sse.ts`。
 *   见 `src/sse.ts` 文件头与 `core/src/bus.ts` 的拆解步骤第 4 条。
 *
 * ⚠ 行为**逐字**来自拆分前的 `src/http.ts` —— 路径、方法、状态码、字段、错误码都不许动。
 */

import { ErrorCode, failure } from '@taskboard/protocol';

import type { SseResponseLike } from '../sse.ts';
import type { RouteContext } from './context.ts';
import { sendFailure, sendMethodNotAllowed } from './envelope.ts';

/** `GET /api/events`。 */
export async function handleBus(context: RouteContext): Promise<boolean> {
	const { deps, req, res, method, tail } = context;

	if (tail !== '/events') return false;
	if (method !== 'GET') {
		sendMethodNotAllowed(res, 'GET');
		return true;
	}
	const hub = deps.events;
	if (hub === undefined) {
		/*
		 * 没装 bus ⇒ 这个端点不存在。
		 * 答 404 而不是 501：对客户端来说它就是「没有这个资源」。
		 */
		sendFailure(res, failure(ErrorCode.INTERNAL_ERROR, 'SSE 端点未装配（bus 未启用）。'), 404);
		return true;
	}
	if (hub.isClosed()) {
		sendFailure(res, failure(ErrorCode.INTERNAL_ERROR, 'SSE 端点已关闭（插件正在卸载）。'), 503);
		return true;
	}
	/*
	 * ⚠ **这里不 `end()`** —— `open()` 会长期持有 response，
	 *   直到客户端断开（`close` 事件）或 provider 卸载（`closeAll()`）。
	 *
	 *   `host-webserver` 的 `WebRoute.handler` 允许这样做
	 *   （它的注释写了 `may hold the response open, e.g. SSE`），
	 *   但 **disposer 不会主动断开已建立的连接** ⇒ `SseHub` 自己管集合。
	 */
	hub.open(req, res as SseResponseLike);
	return true;
}
