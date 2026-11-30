/**
 * 「数据与清理」区块的样式（`WorkspaceMaintenance.tsx`）。
 *
 * 用户 2026-11-22：「CSS 必须跟着组件走」⇒ 真值在本文件，
 * `styles.ts` 只 import 这一段、拼进 `injectStyles()` 的段表。
 *
 * ⚠ 这是模板字面量：注释里**不能出现反引号**，否则字符串提前结束。
 * 颜色全部走宿主主题 token；没有字面色值（与 `styles.ts` 的约定一致）。
 */

export const MAINTENANCE_CSS = `
/* ── 数据与清理（issue #87）—— 纯只读信息块 ── */
.tb3w-maint{margin-top:10px;padding-top:8px;border-top:1px dashed var(--border,#e5e7eb);min-width:0}
.tb3w-maint__title{margin:0 0 6px;font-size:12px;font-weight:700;color:var(--text)}
.tb3w-maint__facts{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 10px;margin:0 0 8px;font-size:11.5px}
.tb3w-maint__facts dt{color:var(--text-weak,#6b7280);white-space:nowrap}
.tb3w-maint__facts dd{margin:0;min-width:0}
.tb3w-maint__facts code{display:block;overflow-wrap:anywhere;font-size:11.5px;color:var(--text)}
.tb3w-maint__note{margin:6px 0 0;font-size:11.5px;line-height:1.6;color:var(--text-weak,#6b7280)}
.tb3w-maint__note code{overflow-wrap:anywhere;color:var(--text)}
.tb3w-maint__muted{color:var(--text-weak,#6b7280)}
.tb3w-maint__sql{display:block;margin-top:4px;padding:5px 7px;border:1px solid var(--border,#e5e7eb);border-radius:5px;background:var(--bg-card,#fff);color:var(--text);overflow-x:auto;white-space:pre}
`;
