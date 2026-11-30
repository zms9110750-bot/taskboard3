/**
 * 请求侧的小工具：读 body、拆 URL、取字段。
 *
 * ## 零依赖是刻意的
 *
 * 手写 body 读取 / URL 解析**不用 raw-body**；`zod` 也不引入（会把运行时依赖拉进 dsh）。
 * 唯一该换的是 `readBody` 里的字节计数（用 `Buffer.byteLength`）。
 *
 * TODO(审查): [决定记录] 上面这条是**决定**，不是待办。
 */

import type { ReadableIncoming } from '../types.ts';

/** 请求体上限：一条卡的最坏情况远小于它。 */
const MAX_BODY_BYTES = 4 * 1024 * 1024;

/**
 * 读请求体（限量）。
 *
 * node 的 `IncomingMessage` 是 `AsyncIterable`。超限直接抛，由 `index.ts` 的
 * `createHandler` 转成 413。
 */
async function readBody(req: ReadableIncoming): Promise<string> {
	const chunks: string[] = [];
	let size = 0;
	for await (const chunk of req) {
		const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
		// TODO(审查): [②] 常量名是 `MAX_BODY_BYTES` 但这里按 UTF-16 码元累加 ⇒ 中文/emoji 的实际上限是 3~4 倍。
		//   改 `Buffer.byteLength(text)` 即可（会真正收紧上限，属行为变化）。
		size += text.length;
		if (size > MAX_BODY_BYTES) throw new Error('BODY_TOO_LARGE');
		chunks.push(text);
	}
	return chunks.join('');
}

/** 读 JSON body；空 body 返回 `undefined`。 */
export async function readJson(req: ReadableIncoming): Promise<unknown> {
	const text = await readBody(req);
	if (text.trim() === '') return undefined;
	try {
		return JSON.parse(text) as unknown;
	} catch {
		throw new Error('BODY_INVALID_JSON');
	}
}

/** 从 `url` 拆出 pathname 与 query。 */
export function parseUrl(url: string | undefined): { path: string; query: URLSearchParams } {
	const raw = url ?? '/';
	const q = raw.indexOf('?');
	if (q < 0) return { path: raw, query: new URLSearchParams() };
	return { path: raw.slice(0, q), query: new URLSearchParams(raw.slice(q + 1)) };
}

/** 取 query 里的重复参数（`?status=a&status=b`）→ 数组；没有则 `undefined`。 */
export function multi(query: URLSearchParams, key: string): readonly string[] | undefined {
	const all = query.getAll(key);
	return all.length === 0 ? undefined : all;
}

/** 从已解析的 body 里取字符串字段。 */
export function str(body: unknown, key: string): string | undefined {
	if (typeof body !== 'object' || body === null) return undefined;
	const value = (body as Record<string, unknown>)[key];
	return typeof value === 'string' ? value : undefined;
}

/** 从已解析的 body 里取任意字段。 */
export function rawField(body: unknown, key: string): unknown {
	if (typeof body !== 'object' || body === null) return undefined;
	return (body as Record<string, unknown>)[key];
}

/**
 * body 里的**可选字符串数组**。
 *
 * | 输入 | 结果 |
 * |---|---|
 * | 字段没给 | `{ ok: true, value: undefined }` |
 * | `["bash"]` | `{ ok: true, value: ["bash"] }` |
 * | `"bash"` / `[1]` / `null` | `{ ok: false }` ⇒ 调用方答 400 |
 *
 * 判据：**不静默忽略**。把 `"bash"` 当没给，会让「用户以为加上了、实际没加」
 * 变成 200 + 空操作 —— 那是最难查的一类失败（AGENTS 3.6 / 3.10）。
 */
export function optionalStringList(
	raw: unknown,
): { readonly ok: true; readonly value: readonly string[] | undefined } | { readonly ok: false } {
	if (raw === undefined) return { ok: true, value: undefined };
	if (!Array.isArray(raw)) return { ok: false };
	if (!raw.every((one): one is string => typeof one === 'string')) return { ok: false };
	return { ok: true, value: raw };
}
