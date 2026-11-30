/**
 * 「数据与清理」区块 —— **只展示信息，不提供任何删除能力**。
 *
 * ## 来源
 *
 * 讨论 #83 第 7 条（用户选 a），issue #87：
 *
 * > 「只展示界面描述怎么操作。而且不完全。因为要一条命令操作，需要环境里面有 sqlite。
 * >  而 dsh 只能保证有 nodejs。而 nodejs 的位置和语法，那就绝对不是一个命令了。
 * >  所以这个的用意是给 ai 看的。tool 里不存在。是用户截图 ui 跟 ai 说我要清理。
 * >  ai 才根据信息去找和进行清理。」
 *
 * ## 三条硬约束（改这个文件前先读）
 *
 * 1. **没有删除按钮 / 回调 / 接口** —— 这个组件只有文字和 `<code>`，
 *    连一个 `<button>` 都不画。清理能力**全仓不存在**（见 issue 验收的 grep）。
 * 2. **不是可执行脚本** —— 文案明确写「这些是给 AI 的线索，不是可复制的命令」。
 *    给了 SQL 也只标成「示意，未验证」，并且只给只读的查询形态。
 * 3. **信息必须是真的** —— 路径 / 空间 id / 卡片数全部来自服务端只读端点
 *    （`GET /api/workspace-info`），组件不猜、不硬编码。
 *
 * ## 为什么放「空间折叠栏」里
 *
 * 它是**空间级**的事实（这个空间的库文件、这个空间的卡数），和空间 chip 行
 * 是同一层。放在 `SpaceFoldBody` 的 `SpaceBar` 下面 ⇒ 用户点「工作空间 ▾」
 * 就能看到、就能截图给 AI —— 不用先点开某张卡。
 *
 * ## 为什么没有「复制」按钮
 *
 * 用户要的是「截图给 AI」，不是让用户自己跑命令。多一个复制按钮反而在暗示
 * 「这串能直接执行」—— 与第 2 条约束冲突。
 */

import type { ReactNode } from 'react';

import type { WorkspaceInfo } from '../../types.ts';

/** `WorkspaceMaintenance` 的属性。 */
export interface WorkspaceMaintenanceProps {
	/**
	 * 服务端给的只读信息。
	 *
	 * `undefined` = 端点不可用 / 老服务端没有这个端点 / 还没拉到。
	 * 这时**仍然画出区块**，只把内容换成「暂时取不到」—— 区块本身是产品结构，
	 * 不该随一个辅助请求的成败出现/消失（否则用户会以为功能被删了）。
	 */
	readonly info: WorkspaceInfo | undefined;
}

/**
 * 「数据与清理」区块。
 *
 * @param props 见 `WorkspaceMaintenanceProps`
 */
export function WorkspaceMaintenance(props: WorkspaceMaintenanceProps): ReactNode {
	const info = props.info;

	return (
		/*
		 * `data-maint` 是预览断言 / 未来审查的锚点；`data-maint-readonly`
		 * 明确写进 DOM：这块是只读的（不是交互区）。
		 */
		<section className="tb3w-maint" data-maint data-maint-readonly="1">
			<h3 className="tb3w-maint__title">数据与清理</h3>

			{info === undefined ? (
				<p className="tb3w-maint__note" data-maint-missing>
					数据位置暂时取不到（只读端点不可用）。任务板本身不受影响；这块只是给 AI 看的线索。
				</p>
			) : (
				<>
					<dl className="tb3w-maint__facts">
						<dt>数据库文件</dt>
						<dd>
							{info.path === '' ? (
								<span className="tb3w-maint__muted" data-maint-path-missing>
									（当前存储实现没有文件路径）
								</span>
							) : (
								<code data-maint-path>{info.path}</code>
							)}
						</dd>
						<dt>工作空间 id</dt>
						<dd>
							<code data-maint-workspace>{info.workspaceId}</code>
						</dd>
						<dt>本空间卡片数</dt>
						<dd>
							<code data-maint-count>{String(info.cardCount)}</code>
						</dd>
					</dl>

					{/*
					 * 必须原样出现「给 AI」和「不是可复制的命令」两个说法 ——
					 * 这是用户原话的语义（issue #87 验收 2），预览断言会逐条检查。
					 */}
					<p className="tb3w-maint__note" data-maint-note>
						这些是给 AI 的线索，不是可复制的命令。这里没有删除按钮，工具和接口里也没有清理能力 ——
						把这块截图给 AI、说「我要清理这个空间」，AI 按下面的信息自己判断、自己执行。
					</p>

					<p className="tb3w-maint__note">
						数据都在上面那个数据库文件里，库里有两张表：<code>cards</code>
						一行一张卡（<code>workspace_id</code> 是所属空间、<code>doc</code> 是整张卡的 JSON），
						<code>kv</code> 是键值（工作空间列表、归档标记也存在这里）。清理一个空间通常会动
						<code>cards</code> 里该 <code>workspace_id</code> 的行，以及 <code>kv</code>
						里跟这个空间相关的键 —— 具体键名以库里实际数据为准。同一目录下还可能有
						<code>-wal</code> / <code>-shm</code> 两个伴随文件（WAL 模式），要一起考虑。
					</p>

					<p className="tb3w-maint__note">
						DSH 只保证有 Node，不保证有 sqlite 命令行；不同机器上 Node 的位置和语法也不同，
						所以这里不给可直接执行的命令，也不追求完整。下面这条查询只是<b>示意，未验证</b>
						（不是让你复制去跑）：
						<code className="tb3w-maint__sql">
							{"SELECT count(*) FROM cards WHERE workspace_id = '<工作空间 id>';"}
						</code>
					</p>
				</>
			)}
		</section>
	);
}
