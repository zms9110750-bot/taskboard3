#!/usr/bin/env bash
# render-shot —— 渲染仓库里的一个页面，截图，入库，可选在该 issue 发评论带效果图。
#
# 由 `.github/workflows/render-shot.yml` 调用；也可本地跑（需要 npx playwright）。
#
# 环境变量（工作流从 inputs 注入）：
#   SRC      仓库内路径：.svg 或 .html
#   OUT      输出 PNG 路径（仓库内）
#   W / H    视口宽高（SVG 时以 SVG 自身 width/height 为准）
#   ISSUE    要发评论的 issue 编号（空 = 只入库）
#   COMMENT  评论正文（空 = 默认标题）
set -euo pipefail

: "${SRC:?SRC 必填}"
: "${OUT:?OUT 必填}"
W="${W:-1200}"
H="${H:-900}"
ISSUE="${ISSUE:-}"
COMMENT="${COMMENT:-}"

test -f "$SRC" || { echo "::error::找不到 $SRC"; exit 1; }
mkdir -p "$(dirname "$OUT")"

target="$SRC"
wrapper=""
if [[ "$SRC" == *.svg ]]; then
	# SVG 包一层白底 HTML：直接截 SVG 会有透明背景、尺寸也可能按浏览器默认视口
	w=$(grep -o 'width="[0-9]*"' "$SRC" | head -n1 | grep -o '[0-9]*' || true)
	h=$(grep -o 'height="[0-9]*"' "$SRC" | head -n1 | grep -o '[0-9]*' || true)
	w="${w:-$W}"
	h="${h:-$H}"
	wrapper="$(dirname "$OUT")/.render-shot-wrapper.html"
	rel="$(realpath --relative-to="$(dirname "$OUT")" "$SRC")"
	printf '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#fff}img{display:block}</style><img src="%s" width="%s" height="%s" alt="shot">' \
		"$rel" "$w" "$h" >"$wrapper"
	target="$wrapper"
	W="$w"
	H="$h"
fi

echo "渲染 $target → $OUT（${W}×${H}）"
npx playwright screenshot \
	--viewport-size="${W},${H}" \
	--wait-for-timeout=1200 \
	"file://$(realpath "$target")" "$OUT"

if [ -n "$wrapper" ]; then rm -f "$wrapper"; fi
ls -l "$OUT"

# ── 入库（*.png 被 .gitignore 全局忽略，必须 -f） ──
if [ -n "${GITHUB_ACTIONS:-}" ]; then
	git config user.name 'github-actions[bot]'
	git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
	git add -f "$OUT"
	if git diff --cached --quiet; then
		echo "图片无变化，跳过提交"
	else
		git commit -m "shot: ${OUT}（render-shot 自动生成）"
		git push origin "HEAD:${GITHUB_REF_NAME}"
	fi
fi

# ── 发评论 ──
if [ -n "$ISSUE" ] && [ -n "${GITHUB_ACTIONS:-}" ]; then
	url="https://github.com/${GITHUB_REPOSITORY}/raw/${GITHUB_REF_NAME}/${OUT}"
	body_file="$(mktemp)"
	{
		if [ -n "$COMMENT" ]; then
			printf '%s\n\n' "$COMMENT"
		else
			printf '## 效果图\n\n'
		fi
		printf '![效果图](%s)\n\n' "$url"
		printf '> 由 `render-shot` 工作流生成：`%s` → `%s`（%s×%s）\n' "$SRC" "$OUT" "$W" "$H"
	} >"$body_file"
	gh issue comment "$ISSUE" --repo "$GITHUB_REPOSITORY" --body-file "$body_file"
	rm -f "$body_file"
fi
