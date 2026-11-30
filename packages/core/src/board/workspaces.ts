/**
 * 工作空间门面（`list` / `get` / `create` / `archive` / `unarchive` / `rename` /
 * `ensureAny`）。
 *
 * 纯搬家自 `index.ts`（无行为变化）：真正的读写在 `workspace.ts`，这里只把
 * `{ error }` 结果翻译成 `Failure`。
 *
 * ⚠ 空间变更**不广播**（`persist` 是写卡专用）—— 理由见 `setup.ts` 的注释。
 */

import { ErrorCode, failure } from '@taskboard/protocol';

import {
	createWorkspace,
	ensureAnyWorkspace,
	getWorkspace,
	listWorkspaces,
	renameWorkspace,
	setArchived,
} from '../workspace.ts';

import type { Taskboard } from './api.ts';
import type { BoardContext } from './context.ts';

export function createWorkspaceApi(
	ctx: BoardContext,
): Pick<
	Taskboard,
	| 'listWorkspaces'
	| 'getWorkspace'
	| 'createWorkspace'
	| 'archiveWorkspace'
	| 'unarchiveWorkspace'
	| 'renameWorkspace'
	| 'ensureAnyWorkspace'
> {
	const { store, now } = ctx;

	return {
		/* ── 工作空间 ── */
		listWorkspaces(includeArchived = false) {
			return listWorkspaces(store, includeArchived);
		},
		getWorkspace(id) {
			return getWorkspace(store, id);
		},
		async createWorkspace(name) {
			const result = await createWorkspace(store, name, now());
			if ('error' in result) {
				return failure(
					ErrorCode.FIELD_REQUIRED,
					result.error === 'NAME_EMPTY' ? '空间名字不能为空。' : '已有同名空间。',
					{ detail: { reason: result.error } },
				);
			}
			return { ok: true, workspace: result.workspace };
		},
		async archiveWorkspace(id) {
			const result = await setArchived(store, id, true);
			if ('error' in result) return failure(ErrorCode.WORKSPACE_NOT_FOUND, `空间「${id}」不存在。`);
			return { ok: true, changed: result.changed };
		},
		async unarchiveWorkspace(id) {
			const result = await setArchived(store, id, false);
			if ('error' in result) return failure(ErrorCode.WORKSPACE_NOT_FOUND, `空间「${id}」不存在。`);
			return { ok: true, changed: result.changed };
		},
		async renameWorkspace(id, name) {
			const result = await renameWorkspace(store, id, name);
			if ('error' in result) {
				const messages = {
					NOT_FOUND: `空间「${id}」不存在。`,
					NAME_EMPTY: '空间名字不能为空。',
					NAME_TAKEN: '已有同名空间。',
				} as const;
				return failure(ErrorCode.FIELD_REQUIRED, messages[result.error], { detail: { reason: result.error } });
			}
			return { ok: true, workspace: result.workspace };
		},
		async ensureAnyWorkspace() {
			return ensureAnyWorkspace(store, now());
		},
	};
}
