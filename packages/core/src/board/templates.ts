/**
 * 模板 / 类别 / 领域 / action 的**注册面**（只读 + 校验端口）。
 *
 * 纯搬家自 `index.ts`（无行为变化）。注册本身在 `template/*`；这里只是把
 * 「本实例有哪些注册表」交出去，并补两个派生读（模板摘要 / 模板用到的 action）。
 */

import type { Taskboard } from './api.ts';
import type { BoardContext } from './context.ts';

export function createTemplateApi(
	ctx: BoardContext,
): Pick<
	Taskboard,
	| 'templates'
	| 'kinds'
	| 'domains'
	| 'actions'
	| 'validation'
	| 'listTemplates'
	| 'templateMeta'
	| 'templateErrors'
	| 'requiredActions'
> {
	const { templates, kinds, domains, actions, validation } = ctx;

	return {
		templates() {
			return templates;
		},
		kinds() {
			return kinds;
		},
		domains() {
			return domains;
		},
		actions() {
			return actions;
		},

		/**
		 * 本实例**正在用**的校验端口（注入的或 core 默认的）。
		 *
		 * 宿主行（`@taskboard/dsh-core`）把它 `provide(SERVICES.validation, …)` 出去。
		 * 返回同一份对象 ⇒ 别的行不必各自造缓存、各自订阅两个注册表。
		 */
		validation() {
			return validation;
		},
		listTemplates() {
			return templates.summaries();
		},
		templateMeta(ref) {
			return templates.meta(ref);
		},
		templateErrors() {
			return templates.errors();
		},
		requiredActions() {
			/*
			 * 从**全部已加载模板**收集 sections[].action。
			 *
			 * ⚠ 加载出错的文件不在 `templates.list()` 里（注册表只放成功的），
			 *   所以「能用几个算几个」是自然结果，不需要额外处理。
			 * ⚠ 去重后排序：输出稳定，方便和 UI 的注册清单逐行 diff。
			 */
			const types = new Set<string>();
			for (const template of templates.list()) {
				for (const section of template.sections) types.add(section.action);
			}
			return [...types].sort();
		},
	};
}
