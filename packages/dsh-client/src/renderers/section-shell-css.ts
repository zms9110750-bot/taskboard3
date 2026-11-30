/**
 * **章节外壳**的唯一一套 CSS —— 服务 `SectionShell.tsx`。
 *
 * ## ask 控件的样式不在这里了（2026-12-01，issue #46 的组件拆分）
 *
 * `.tb3-ask*` 是 `content/ask/` 三个组件（`AskQuestionGroup` / `AskOptionRow` /
 * `AskCustomRow`）的真值，已住在 `content/ask/ask-css.ts`。本文件 import 它、
 * 接在外壳后面 —— **注入路径没变**：
 *
 * ```
 * SECTION_SHELL_CSS = 章节外壳（本文件） + ASK_CSS（content/ask/ask-css.ts）
 * ```
 *
 * ⇒ `styles.ts` 照旧只注入一段；拼出来的整串与拆分前**逐字节相同**
 *   （CSS 是「后写赢」，顺序不动 ⇒ 层叠结果不动）。
 *
 * ## 为什么单列一个文件（而不是并进 CREATE_CSS / SECTION_CSS）
 *
 * issue #59 / #60 的根因就是「两套 CSS」：
 *
 * ```
 * 建卡页   .tb3cc-sec* / .tb3cc-ask*（后者只有类名，零规则）
 * 详情页   .section-block* / .ask-*（包在 .tb3w-root 作用域里）
 * ```
 *
 * ⇒ 现在三处共用本文件：建卡 / 详情未终结 / 详情终结。
 *   **建卡页那套 `.tb3cc-sec*` 的裸 input 样式已经删掉，不是被覆盖。**
 *
 * ## 为什么这里**不**加 `.tb3w-root` 作用域
 *
 * 建卡页在产品里虽然挂在 `.tb3w-root` 下，但它在预览里（以及将来可能的
 * 独立入口）是**脱离工作区根节点**渲染的。加作用域会重演「建卡页没样式」。
 * 类名全部带 `tb3-sec` / `tb3-ask` 前缀，已经足够避免和宿主相撞
 * （与 `.tb3cc-` / `.tb3d-` 同一策略）。
 *
 * 因此颜色变量写成 `var(--border, 兜底)` 的形式：
 *
 * - 在 `.tb3w-root` 里 ⇒ 用工作区的主题变量
 * - 在建卡页 / 预览顶部 ⇒ 用兜底值
 *
 * ⇒ **同一个元素在三处的 padding / border-radius / font-size / margin 完全相等**
 *   （它们都是本文件里的字面量，不依赖任何宿主变量）。这条由
 *   `dev/preview/carddetail/verify.mjs` 的三处计算值对比钉住。
 *
 * ⚠ 本文件是模板字符串 —— 注释里**不能出现反引号**（TS1005）。
 */
import { ASK_CSS } from './content/ask/ask-css.ts';

export const SECTION_SHELL_CSS = `
/* ══════════════════════════════════════════════════════════
   ① 章节外壳（三处唯一）
   ══════════════════════════════════════════════════════════ */
.tb3-sec{display:flex;flex-direction:column;min-width:0;margin:0;padding:0;border:1px solid var(--border,#e7e9ee);border-radius:10px;background:var(--bg-card,#fff);color:var(--text,#16181d);font-size:12.5px;line-height:1.65;overflow:hidden}
/* 整章可点（详情里 text / markdown 的「点这一章去编辑」）—— 交互反馈，不是 mode 的视觉差异 */
.tb3-sec.is-editable{cursor:pointer;transition:border-color .12s,background .12s}
.tb3-sec.is-editable:hover{border-color:var(--accent,#2563eb);background:#f8fbff}
.tb3-sec.has-error{border-color:#f0a8a8}
/*
 * readonly 只改**可交互性**：光标、可选择。
 * ⚠ 这里不许写 padding / border-radius / font-size / margin / background / color
 *   —— 否则「三种 mode 不影响视觉」就假了。由 SSR 断言钉住。
 */
.tb3-sec--readonly{cursor:default;user-select:text}

.tb3-sec__head{display:flex;align-items:center;gap:8px;min-width:0;margin:0;padding:9px 13px;background:var(--bg-soft,#fafbfc);border-bottom:1px solid var(--border,#e7e9ee)}
.tb3-sec__index{display:flex;flex:0 0 auto;align-items:center;justify-content:center;width:19px;height:19px;margin:0;padding:0;border-radius:50%;background:var(--bg-hover,#f1f3f6);color:var(--text-secondary,#5f6673);font-size:11px;font-weight:700;line-height:1}
.tb3-sec__title{flex:1 1 auto;min-width:0;margin:0;padding:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text,#16181d);font-size:12.5px;font-weight:600}
/* 类型徽章（详情）/ 类型选择控件（建卡）共用同一个盒子。
   ⚠ 不写 margin-left:auto —— auto 的计算值随可用宽度变，三处比出来会不等。
   右对齐靠上面的 title 吃满剩余宽度。 */
.tb3-sec__type{display:inline-flex;flex:0 0 auto;align-items:center;gap:4px;margin:0;padding:1px 8px;border-radius:999px;background:var(--bg-hover,#f1f3f6);color:var(--text-secondary,#5f6673);font-size:11px;line-height:1.5;white-space:nowrap}
.tb3-sec__type-name{flex:0 0 auto;font-size:11px;color:var(--text-secondary,#5f6673);white-space:nowrap}
.tb3-sec__type-select{padding:0;border:0;border-radius:0;background:none;color:inherit;font-family:inherit;font-size:11px;line-height:1.5;outline:none;cursor:pointer}
.tb3-sec__type-select:focus{color:var(--accent,#2563eb)}
.tb3-sec__hint{margin:0;padding:8px 13px 0;color:var(--text-weak,#9aa1ad);font-size:11px;line-height:1.55}
.tb3-sec__body{display:flex;flex-direction:column;gap:8px;min-width:0;margin:0;padding:10px 12px}
.tb3-sec__error{margin:0;padding:7px 13px;border-top:1px solid #f7d4d4;background:#fdf2f2;color:#b91c1c;font-size:12px;line-height:1.55}

/* ── text / markdown 的正文控件（编辑态与详情态同源） ── */
.tb3-sec__field{display:flex;flex-direction:column;gap:6px;min-width:0;margin:0}
.tb3-sec__textarea{width:100%;box-sizing:border-box;margin:0;padding:7px 9px;border:1px solid var(--border-strong,#d7dbe2);border-radius:6px;background:#fff;color:var(--text,#16181d);font-family:inherit;font-size:12.5px;line-height:1.7;resize:vertical}
.tb3-sec__textarea:focus{outline:none;border-color:var(--accent,#2563eb)}
.tb3-sec__textarea.is-readonly{background:#fafbfc;border-color:var(--border,#e7e9ee);color:var(--text-secondary,#5f6673);cursor:default}
.tb3-sec__textarea.is-mono{font-family:ui-monospace,Consolas,monospace;font-size:11.5px}
.tb3-sec__text{margin:0;color:var(--text,#16181d);font-size:12.5px;line-height:1.75;white-space:pre-wrap;word-break:break-word}
.tb3-sec__placeholder{margin:0;color:var(--text-weak,#9aa1ad);font-size:12.5px;font-style:italic;line-height:1.7}
.tb3-sec__decl{margin:0;padding:5px 9px;border:1px dashed var(--border-strong,#d7dbe2);border-radius:6px;background:#fafbfc}
.tb3-sec__decl summary{cursor:pointer;font-size:11px;color:var(--text-secondary,#5f6673)}
.tb3-sec__decl-input{width:100%;box-sizing:border-box;margin:5px 0 0;padding:5px 8px;border:1px solid var(--border-strong,#d7dbe2);border-radius:5px;background:#fff;color:var(--text,#16181d);font-family:inherit;font-size:11.5px;line-height:1.6}
.tb3-sec__actions{display:flex;gap:6px;margin:0}
.tb3-sec__unknown{display:flex;flex-direction:column;align-items:flex-start;gap:8px;min-width:0;margin:0}

` + ASK_CSS;
