/**
 * `ask` 控件的 CSS 真值 —— `.tb3-ask*` 这一整套。
 *
 * 用户 2026-11-22：「CSS 必须跟着组件走」⇒ 谁画的盒子，规则就住在谁旁边。
 *
 * ## 谁在用它（四个地方，同一套类名）
 *
 * | 用的人 | 用到的类 |
 * |---|---|
 * | `content/ask/AskQuestionGroup.tsx` | `__group` / `__qrow` / `__question` / `__header` / `__options` / `__state-btn` / `__state-text` |
 * | `content/ask/AskOptionRow.tsx` | `__option` / `__mark` / `__option-body` / `__option-label` / `__option-desc` |
 * | `content/ask/AskCustomRow.tsx` | `__option--custom` / `__custom-label` / `__custom` |
 * | `create/SectionEditorAsk.tsx` | `__input` / `__mark--num` / `__option-del` / `__add-option` / `__add-group` / `__radio` / `__field-label` / `__actions` |
 *
 * ⚠ **建卡编辑态（`SectionEditorAsk`）也用这一套** —— issue #59 / #60 的病根就是
 *   「作答态一套、编辑态另一套，然后漂了」。所以真值只有这一份：
 *   改这里等于同时改「作答态 + 只读态 + 编辑态」三处，这是**故意**的。
 *
 * ⚠ 本文件**没有** `.tb3w-root` 作用域：建卡页在预览里可能脱离工作区根节点渲染。
 *   颜色一律写成 `var(--xxx, 兜底)` ⇒ 在工作区里用主题变量，在建卡页 / 预览里用兜底值。
 *
 * ## 注入路径：不新开注入段
 *
 * `renderers/section-shell-css.ts` import 本文件，把 `ASK_CSS` 接在章节外壳之后：
 *
 * ```
 * SECTION_SHELL_CSS = 章节外壳（section-shell-css.ts） + ASK_CSS（本文件）
 * ```
 *
 * ⇒ `styles.ts` 的 `STYLE_SEGMENTS` 仍是**一段**（「漏注入一段」的坑没有新增口子），
 *   拼出来的整串与拆分前**逐字节相同**（层叠顺序也没变）。
 *
 * ⚠ 本文件是模板字符串 —— CSS 正文里**不能出现反引号**（会把字符串截断 ⇒ TS1005）。
 */
export const ASK_CSS = `/* ══════════════════════════════════════════════════════════
   ② ask —— 交互态 / 只读态 / 建卡编辑态共用这一套
   ══════════════════════════════════════════════════════════ */
.tb3-ask{display:flex;flex-direction:column;min-width:0;margin:0;padding:0;color:var(--text,#16181d);font-size:12.5px;line-height:1.65}
/* 左侧 12px 内边距恒定（不随状态变），竖线用 ::before 画在 left:0 ⇒ 零位移 */
.tb3-ask__group{position:relative;min-width:0;margin:0;padding:0 0 0 12px}
.tb3-ask__group + .tb3-ask__group{margin-top:14px;padding-top:12px;border-top:1px dashed var(--border,#e7e9ee)}
.tb3-ask__group[data-ask-active='true']::before{content:"";position:absolute;top:0;bottom:0;left:0;width:3px;border-radius:2px;background:var(--accent,#2563eb)}

/* 问题行：问题 + 灰字 header + 状态按钮/徽章 */
.tb3-ask__qrow{display:flex;align-items:center;gap:8px;min-width:0;margin:0 0 6px;padding:0}
.tb3-ask__question{flex:1 1 auto;min-width:0;margin:0;padding:0;border:0;background:none;color:var(--text,#16181d);font-family:inherit;font-size:12.5px;font-weight:600;line-height:1.5}
.tb3-ask__question--input{width:100%;box-sizing:border-box;outline:none}
.tb3-ask__question--input:focus{background:#f8fbff}
.tb3-ask__header{flex:0 0 auto;margin:0;padding:0;border:0;background:none;color:var(--text-weak,#9aa1ad);font-family:inherit;font-size:10.5px;line-height:1.5}
.tb3-ask__state-btn{flex:0 0 auto;margin:0;padding:1px 8px;border:1px solid var(--border-strong,#c5ccd6);border-radius:5px;background:transparent;color:var(--text-secondary,#5f6673);font-family:inherit;font-size:10.5px;line-height:1.6;cursor:pointer}
.tb3-ask__state-btn:hover{color:var(--accent,#2563eb);border-color:var(--accent,#2563eb)}
.tb3-ask__state-btn.is-on{color:var(--accent,#2563eb);background:transparent;box-shadow:inset 0 0 0 1.5px var(--accent,#2563eb)}
/* 只读结果徽标（未选择 / 都不要 / 已选） */
.tb3-ask__state-text{display:inline-block;flex:0 0 auto;margin:0;padding:1px 8px;border-radius:999px;background:#f1f3f6;color:var(--text-secondary,#5f6673);font-family:var(--font-mono,ui-monospace,Consolas,monospace);font-size:10.5px;line-height:1.6}
.tb3-ask__group[data-ask-state='unset'] .tb3-ask__state-text{border:1px solid var(--border-strong,#c5ccd6);background:transparent;color:var(--text-weak,#9aa1ad)}

/* 选项列表 */
.tb3-ask__options{display:flex;flex-direction:column;gap:4px;min-width:0;margin:0;padding:0}
.tb3-ask__option{display:flex;align-items:flex-start;gap:7px;width:100%;min-width:0;margin:0;padding:6px 9px;border:1px solid var(--border,#e7e9ee);border-radius:7px;background:var(--bg-card,#fff);color:var(--text,#16181d);font-family:inherit;font-size:12.5px;line-height:1.5;text-align:left;cursor:pointer;transition:border-color .12s,background .12s}
.tb3-ask__option:hover{border-color:#93c5fd;background:#f8fbff}
.tb3-ask__option.is-picked{border-color:var(--accent,#2563eb);background:#eff6ff}
/* 只读：未选中降级成一行（去边框、透明底、弱化文字）；选中保留边框 + 淡蓝底 */
.tb3-ask__option.is-readonly{cursor:default;border-color:transparent;background:transparent;color:var(--text-weak,#9aa1ad)}
.tb3-ask__option.is-readonly .tb3-ask__option-desc{color:var(--text-weak,#9aa1ad);opacity:.75}
.tb3-ask__option.is-readonly.is-picked{border-color:var(--accent,#2563eb);background:#eff6ff;color:var(--text,#16181d)}
.tb3-ask__option.is-readonly.is-picked .tb3-ask__option-desc{color:var(--text-secondary,#5f6673);opacity:1}
.tb3-ask__option.is-readonly:hover{border-color:var(--border,#e7e9ee);background:var(--bg-card,#fff)}
.tb3-ask__option.is-readonly.is-picked:hover{border-color:var(--accent,#2563eb);background:#eff6ff}
.tb3-ask__option.is-readonly.is-picked{position:relative}
.tb3-ask__option.is-readonly.is-picked::before{content:"";position:absolute;top:0;bottom:0;left:0;width:3px;border-radius:7px 0 0 7px;background:var(--accent,#2563eb)}

/* 标记：单选圆圈 / 多选方框 / 冻结勾 / 编辑态序号 */
.tb3-ask__mark{flex:0 0 12px;margin:0;padding:0;color:var(--accent,#2563eb);font-weight:700;line-height:1.5}
.tb3-ask__mark--box{flex:0 0 14px;width:14px;height:14px;box-sizing:border-box;margin:2px 0 0;border:1.5px solid var(--border-strong,#c5ccd6);border-radius:50%;background:#fff}
.tb3-ask__mark--box[data-multi='true']{border-radius:3px}
.tb3-ask__option.is-picked .tb3-ask__mark--box{position:relative;border-color:var(--accent,#2563eb);background:#fff}
.tb3-ask__option.is-picked .tb3-ask__mark--box::after{content:"";position:absolute;inset:3px;border-radius:50%;background:var(--accent,#2563eb)}
.tb3-ask__option.is-picked .tb3-ask__mark--box[data-multi='true']::after{border-radius:1px}
.tb3-ask__mark--check{flex:0 0 14px;width:14px;color:var(--accent,#2563eb);font-weight:700;line-height:14px;text-align:center}
.tb3-ask__mark--num{display:flex;flex:0 0 14px;align-items:center;justify-content:center;width:14px;height:14px;margin:1px 0 0;border-radius:50%;background:#f1f3f6;color:var(--text-secondary,#5f6673);font-size:10px;font-weight:700;line-height:1}

.tb3-ask__option-body{display:flex;flex:1 1 auto;flex-direction:column;gap:1px;min-width:0;margin:0;padding:0}
.tb3-ask__option-label{width:100%;box-sizing:border-box;margin:0;padding:0;border:0;background:none;color:inherit;font-family:inherit;font-size:12.5px;font-weight:500;line-height:1.5}
.tb3-ask__option-desc{width:100%;box-sizing:border-box;margin:0;padding:0;border:0;background:none;color:var(--text-secondary,#5f6673);font-family:inherit;font-size:11px;line-height:1.6}

/* 编辑态输入：去掉浏览器默认边框/内边距，盒子由上面那几行决定 */
.tb3-ask__input{display:block;outline:none}
.tb3-ask__input:focus{background:#f8fbff}
.tb3-ask__option-del{flex:0 0 auto;margin:0;padding:0 2px;border:0;border-radius:4px;background:none;color:var(--text-weak,#9aa1ad);font-family:inherit;font-size:13px;line-height:1.5;cursor:pointer}
.tb3-ask__option-del:hover{color:#dc2626}

/* 自填行：交互态是「自己填：+ 输入框」，编辑态是「灰字提示 + 输入框」——同一个盒子 */
.tb3-ask__option--custom{align-items:center;cursor:default}
.tb3-ask__custom-label{flex:0 0 auto;margin:0;padding:0;border:0;background:none;color:var(--text-secondary,#5f6673);font:inherit;font-size:12px;cursor:pointer}
.tb3-ask__custom-label:hover{color:var(--accent,#2563eb)}
.tb3-ask__custom{flex:1 1 auto;min-width:0;box-sizing:border-box;margin:0;padding:4px 9px;border:1px dashed var(--border-strong,#c5ccd6);border-radius:6px;background:#fafbfc;color:var(--text,#16181d);font-family:inherit;font-size:12px;line-height:1.5}
.tb3-ask__custom:focus{outline:none;border-color:var(--accent,#2563eb)}

/* 组尾：单选/多选、添加选项/问题组、删除这组 */
.tb3-ask__actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0;margin:9px 0 0;padding:9px 0 0;border-top:1px dashed #f0f2f6}
.tb3-ask__radio{display:inline-flex;align-items:center;gap:4px;color:var(--text-secondary,#5f6673);font-size:11.5px;line-height:1.5;white-space:nowrap;cursor:pointer}
.tb3-ask__radio input{margin:0}
.tb3-ask__field-label{flex:0 0 auto;margin:0;padding:0;color:var(--text-secondary,#5f6673);font-size:11px;line-height:1.5;white-space:nowrap}
.tb3-ask__add-option,.tb3-ask__add-group{align-self:flex-start;margin:0;padding:4px 10px;border:1px dashed var(--border-strong,#c5ccd6);border-radius:6px;background:transparent;color:var(--text-secondary,#5f6673);font-family:inherit;font-size:11.5px;line-height:1.5;cursor:pointer}
.tb3-ask__add-option:hover,.tb3-ask__add-group:hover{border-color:var(--accent,#2563eb);color:var(--accent,#2563eb)}
.tb3-ask__add-group{margin-top:12px}
/* 编辑态（建卡）：行不假装可点，hover 不变色（控件在 input 里） */
.tb3-ask[data-ask-edit='1'] .tb3-ask__option{cursor:default}
.tb3-ask[data-ask-edit='1'] .tb3-ask__option:hover{border-color:var(--border,#e7e9ee);background:var(--bg-card,#fff)}
`;
