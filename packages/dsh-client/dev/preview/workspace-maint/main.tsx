/**
 * 「数据与清理」区块预览（issue #87 / 讨论 #83 第 7 条）。
 *
 * ```
 * node dev/preview/build.mjs workspace-maint
 * node dev/preview/workspace-maint/verify.mjs
 * ```
 *
 * ## 这个预览为什么渲染 `SpaceFoldBody` 而不是只渲染那一块
 *
 * 产品里的位置是**空间折叠栏**（`SpaceFoldBody` = `SpaceBar` + 这块）。
 * 只渲染 `WorkspaceMaintenance` 的话，测不到「它真的挂在折叠栏里」；
 * 而 `SpaceFoldBody` 是纯展示组件（回调都是外面给），预览传 no-op 即可。
 *
 * ## 两个场景
 *
 * ① 正常：服务端给了路径 / 空间 id / 卡数；
 * ② 降级：端点不可用（`workspaceInfo === undefined`）⇒ 区块仍画，写「暂时取不到」。
 *
 * ⇒ 断言「区块不会因为一个辅助请求失败就消失」。
 */

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { SpaceFoldBody } from '../../../src/renderers/workspace/SpaceFold.tsx';
/* 产品样式由 `injectStyles()` 运行时注入 —— 预览和产品是同一份 CSS。 */
import { injectStyles } from '../../../src/styles.ts';
import type { Workspace, WorkspaceInfo } from '../../../src/types.ts';

/** 夹具空间。 */
const WORKSPACES: readonly Workspace[] = Object.freeze([
	{ id: 'ws-core', displayName: '核心', archived: false, createdAt: 0 },
	{ id: 'ws-code', displayName: '代码', archived: false, createdAt: 0 },
	{ id: 'ws-write', displayName: '写作', archived: false, createdAt: 0 },
]);

/** 正常场景的只读信息（路径用一条像真的 Windows 绝对路径）。 */
const INFO: WorkspaceInfo = Object.freeze({
	path: 'C:\\Users\\dev\\AppData\\Roaming\\deepseek-harness\\taskboard3\\taskboard3.db',
	workspaceId: 'ws-code',
	cardCount: 12,
});

/** 一份舞台。 */
function Stage(props: {
	readonly id: string;
	readonly title: string;
	readonly note: string;
	readonly info: WorkspaceInfo | undefined;
}): React.ReactNode {
	return (
		<section className="wm-stage" data-stage={props.id}>
			<header className="wm-head">
				<span className="wm-head__id">{props.id}</span>
				<div>
					<div className="wm-head__title">{props.title}</div>
					<div className="wm-head__note">{props.note}</div>
				</div>
			</header>
			<div className="wm-body">
				<SpaceFoldBody
					workspaces={WORKSPACES}
					currentId="ws-code"
					viewingId="ws-code"
					showArchived={false}
					cardCount={12}
					workspaceInfo={props.info}
					onView={() => {}}
					onToggleArchived={() => {}}
					onToggleShowArchived={() => {}}
					onCreate={() => {}}
				/>
			</div>
		</section>
	);
}

/** 预览页。 */
function App(): React.ReactNode {
	return (
		<div className="tb3w-root wm-root">
			<div className="tb3w-page">
				<h1 className="wm-title">工作空间面板 · 数据与清理（issue #87）</h1>
				<p className="wm-sub">
					只展示信息，<b>没有删除按钮</b>。区块在「工作空间 ▾」展开后的折叠栏里（`SpaceBar` 下面）。
				</p>
				<Stage
					id="normal"
					title="① 正常：端点给了路径 / 空间 id / 卡数"
					note="这块是给 AI 看的线索：用户截图给它，它自己去判断怎么清理。"
					info={INFO}
				/>
				<Stage
					id="missing"
					title="② 降级：只读端点不可用"
					note="区块**仍然存在**，只把内容换成「暂时取不到」—— 不该随辅助请求的成败消失。"
					info={undefined}
				/>
			</div>
		</div>
	);
}

injectStyles();

const root = document.getElementById('root');
if (root !== null) {
	createRoot(root).render(
		<StrictMode>
			<App />
		</StrictMode>,
	);
}
