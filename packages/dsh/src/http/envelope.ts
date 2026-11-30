/**
 * 应答与错误信封 —— **全仓唯一的 HTTP 出口**。
 *
 * 成功 `{ ok: true, data }`；失败 `{ ok: false, code, message, issues?, detail? }`
 * （形状就是 `@taskboard/protocol` 的 `Failure`）。
 *
 * ## 为什么要单独一个模块
 *
 * 同一个错误码可能在多个端点出现（`CARD_NOT_FOUND` 在 GET/PATCH/DELETE/action 都有）。
 * 每处手写状态 ⇒ 同一个码在不同端点上给出不同状态，客户端没法统一处理。
 * ⇒ 映射（`statusOf`）与写信封只在这里写一次，各 `routes-*.ts` 只描述「发生了什么」。
 *
 * ## 为什么不用 `@taskboard/dsh-core` 的应答工具
 *
 * TODO(审查): [⑦] `@taskboard/dsh-core` 目前不导出 HTTP 应答 / 错误码→status（lead 确认）
 *   ⇒ 本模块自持 `sendJson/sendOk/sendFailure/statusOf` 合理；将来它提供了再抽，
 *   **现在不要**在 dsh 里再造一层抽象。
 */

import type { Failure } from '@taskboard/protocol';
import { ErrorCode } from '@taskboard/protocol';

import type { ConnectionLike, IncomingLike, OutgoingLike } from '../types.ts';

/**
 * 判断一个请求是否被拒绝。
 *
 * ## 鉴权
 *
 * `ctx.connection.requestRejection(req)` 收 `ConnectionTrustRequest`，
 * 而后者的 `headers` 类型与 node `IncomingMessage.headers` 兼容
 * （`dsh-client-connection/src/rpc.ts:98-101`）⇒ **不用构造 Fetch Request**。
 *
 * 完整先例：`dsh-host-open-in-app/src/index.ts:184-204`。
 *
 * @returns `true` = 已经写了响应，调用方应立即 return
 */
export function rejected(connection: ConnectionLike, req: IncomingLike, res: OutgoingLike): boolean {
	const rejection = connection.requestRejection(req);
	if (rejection === undefined) return false;
	// TODO(审查): [⑤] 401/403 拒绝用 `ErrorCode.INTERNAL_ERROR` 表达 ⇒ 客户端拿到 code=INTERNAL_ERROR + status=401/403，错误码语义与 HTTP 状态互相打架。
	//   协议里若无专门的认证/路由码，至少别复用 INTERNAL_ERROR；改码属于契约变化，需 lead 定。
	sendJson(res, rejection, {
		ok: false,
		code: ErrorCode.INTERNAL_ERROR,
		message: rejection === 401 ? '未认证（浏览器 cookie 缺失或无效）。' : '来源不可信（Host / Origin 校验失败）。',
	});
	return true;
}

/** 写 JSON。 */
export function sendJson(res: OutgoingLike, status: number, body: unknown): void {
	res.statusCode = status;
	res.setHeader('content-type', 'application/json; charset=utf-8');
	res.end(JSON.stringify(body));
}

/** 写成功信封。 */
export function sendOk(res: OutgoingLike, data: unknown, status = 200): void {
	sendJson(res, status, { ok: true, data });
}

/** 写失败信封。 */
export function sendFailure(res: OutgoingLike, fail: Failure, status?: number): void {
	sendJson(res, status ?? statusOf(fail.code), fail);
}

/**
 * 错误码 → HTTP 状态。
 *
 * ## 为什么按码映射而不是每处手写状态
 *
 * 同一个错误码可能在多个端点出现（`CARD_NOT_FOUND` 在 GET/PATCH/DELETE/action 都有）。
 * 每处手写状态 ⇒ 同一个码在不同端点上给出不同状态，客户端没法统一处理。
 *
 * ⇒ 映射只在这里写一次。
 */
export function statusOf(code: Failure['code']): number {
	switch (code) {
		case ErrorCode.CARD_NOT_FOUND:
		case ErrorCode.WORKSPACE_NOT_FOUND:
		case ErrorCode.TEMPLATE_NOT_FOUND:
		case ErrorCode.ACTION_NOT_FOUND:
			return 404;
		case ErrorCode.TRANSITION_REJECTED:
		case ErrorCode.CLAIM_REJECTED:
		case ErrorCode.RELATION_TARGET_INVALID:
		/*
		 * 完结态不可改内容 = 「请求与资源当前状态冲突」，不是「参数写错了」。
		 * 409 让客户端能区分「改请求」（400）和「换一张卡 / 先转移状态」（409）。
		 */
		case ErrorCode.CARD_ENDED_IMMUTABLE:
			return 409;
		case ErrorCode.TEMPLATES_UNAVAILABLE:
		case ErrorCode.PORT_UNAVAILABLE:
			return 501;
		default:
			return 400;
	}
}

/** 405。 */
// TODO(审查): [⑦] `Allow` 头是每个端点手写的字符串，漏一个就 405 头不对；改成端点表后由表推导即可。
export function sendMethodNotAllowed(res: OutgoingLike, allow: string): void {
	res.statusCode = 405;
	res.setHeader('allow', allow);
	res.setHeader('content-type', 'text/plain; charset=utf-8');
	res.end(`method not allowed; use ${allow}`);
}
