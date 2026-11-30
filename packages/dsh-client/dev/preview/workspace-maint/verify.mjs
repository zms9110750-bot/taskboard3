/**
 * 验证「数据与清理」区块（issue #87 / 讨论 #83 第 7 条）。
 *
 * ```
 * node dev/preview/build.mjs workspace-maint
 * node dev/preview/workspace-maint/verify.mjs
 * ```
 *
 * ## 断言的就是验收里那四条
 *
 * ① **区块存在**（在空间折叠栏里，不是飘在外面）；
 * ② **路径非空且是绝对路径**（要能让 AI 照着去找文件）；
 * ③ **含「给 AI」字样**（用户原话的语义：这是给 AI 的线索）；
 * ④ **页面里不存在删除按钮 / 删除动作**（不提供任何删除能力）。
 *
 * 另外钉两条**反向**约束：
 * ⑤ 区块里**一个 `<button>` 都没有**（连「复制」都不给 —— 那会暗示它能执行）；
 * ⑥ 文案里没有 `DELETE FROM` 这类可直接执行的破坏性语句。
 *
 * ⚠ 第 ② 条是**可以被破坏性验证打红**的：把端点返回的 `path` 改成空串 /
 *   把这块的 `info.path` 改成 `''`，这里会红（见本 issue 的验收记录）。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

const EDGE = [
	'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
	'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((one) => existsSync(one));
if (EDGE === undefined) {
	console.error('找不到 Edge；这个验证需要本机有 Edge（与本仓库其它 preview 验证一致）。');
	process.exit(2);
}

const HERE = import.meta.dirname;
const OUT = nodePath.join(HERE, 'shots');
mkdirSync(OUT, { recursive: true });
const PAGE = nodePath.join(HERE, 'index.html');
if (!existsSync(PAGE)) {
	console.error('找不到 index.html —— 先跑：node dev/preview/build.mjs workspace-maint');
	process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const port = 9321;
const ud = mkdtempSync(nodePath.join(tmpdir(), 'wm-'));
const proc = spawn(
	EDGE,
	[
		'--headless=new',
		`--remote-debugging-port=${port}`,
		`--user-data-dir=${ud}`,
		'--no-first-run',
		'--no-default-browser-check',
		'--disable-gpu',
		'about:blank',
	],
	{ stdio: 'ignore' },
);

const wait = async (u, ms = 20000) => {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		try {
			const r = await fetch(u);
			if (r.ok) return;
		} catch {}
		await sleep(200);
	}
	throw new Error('timeout');
};
await wait(`http://127.0.0.1:${port}/json/version`);

const url = new URL(`file:///${PAGE.replace(/\\/g, '/')}`).href;
const t = await (
	await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })
).json();
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise((o, n) => {
	ws.onopen = o;
	ws.onerror = n;
});

let i = 0;
const p = new Map();
const errors = [];
const failures = [];
ws.onmessage = (e) => {
	const m = JSON.parse(e.data);
	if (m.id && p.has(m.id)) {
		const q = p.get(m.id);
		p.delete(m.id);
		m.error ? q.reject(new Error(JSON.stringify(m.error))) : q.resolve(m.result);
		return;
	}
	if (m.method === 'Runtime.exceptionThrown') {
		errors.push(
			(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split(
				'\n',
			)[0],
		);
	}
};
const send = (method, params = {}) =>
	new Promise((res, rej) => {
		const id = ++i;
		p.set(id, { resolve: res, reject: rej });
		ws.send(JSON.stringify({ id, method, params }));
	});
await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', {
	width: 1000,
	height: 1100,
	deviceScaleFactor: 1,
	mobile: false,
});
await sleep(1800);

const ev = async (x) => {
	const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true });
	if (r.exceptionDetails)
		console.log('  ERR', (r.exceptionDetails.exception?.description || '').slice(0, 300));
	return r.result?.value;
};
const shot = async (name) => {
	const { data } = await send('Page.captureScreenshot', { format: 'png' });
	writeFileSync(nodePath.join(OUT, name), Buffer.from(data, 'base64'));
};

let total = 0;
const expect = (label, actual, want) => {
	total += 1;
	const ok = JSON.stringify(actual) === JSON.stringify(want);
	if (!ok)
		failures.push(`${label}\n      期望 ${JSON.stringify(want)}\n      实际 ${JSON.stringify(actual)}`);
	console.log(`  ${ok ? '✓' : '✗'} ${label}`);
};

/** 读一个舞台里的区块全貌。 */
const readBlock = (stage) =>
	ev(`(() => {
    const stage = document.querySelector('[data-stage="${stage}"]');
    if (!stage) return null;
    const block = stage.querySelector('[data-maint]');
    if (!block) return { block: false };
    const path = block.querySelector('[data-maint-path]');
    const ws = block.querySelector('[data-maint-workspace]');
    const count = block.querySelector('[data-maint-count]');
    const rect = block.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    return {
      block: true,
      readonlyFlag: block.dataset.maintReadonly,
      inFold: block.closest('[data-space-fold]') !== null,
      title: block.querySelector('.tb3w-maint__title')?.textContent ?? null,
      path: path ? path.textContent.trim() : null,
      workspaceId: ws ? ws.textContent.trim() : null,
      cardCount: count ? count.textContent.trim() : null,
      text: block.textContent,
      buttons: block.querySelectorAll('button').length,
      missing: block.querySelector('[data-maint-missing]') !== null,
      rect: { top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) },
      stageRect: { top: Math.round(stageRect.top), width: Math.round(stageRect.width), height: Math.round(stageRect.height) },
    };
  })()`);

console.log('\n═══ ① 区块存在（两个场景都有）═══');
{
	const stages = await ev(`document.querySelectorAll('[data-stage]').length`);
	expect('两个舞台都渲染了', stages, 2);

	const normal = await readBlock('normal');
	expect('⭐ 正常场景：区块存在', normal.block, true);
	expect('⭐ 它挂在空间折叠栏里（[data-space-fold] 内）', normal.inFold, true);
	expect('标题 = 数据与清理', normal.title, '数据与清理');
	expect('区块自己声明只读（data-maint-readonly）', normal.readonlyFlag, '1');
	/*
	 * 存在 ≠ 看得见。CSS 里 `.tb3w-page` 是 `container-type: size`（尺寸包含），
	 * 外层高度 auto 时会把内容压成 0 高再 `overflow:hidden` 裁掉 —— DOM 查得到、
	 * 截图一片空白。⇒ 这里必须量出来。
	 */
	console.log(`     区块 rect：top=${normal.rect.top} w=${normal.rect.width} h=${normal.rect.height}`);
	console.log(
		`     舞台 rect：top=${normal.stageRect.top} w=${normal.stageRect.width} h=${normal.stageRect.height}`,
	);
	expect('⭐ 区块真的画出来了（高度 > 0）', normal.rect.height > 0, true);
	expect('⭐ 舞台有高度（不是被尺寸包含压成 0）', normal.stageRect.height > 0, true);

	const missing = await readBlock('missing');
	expect('⭐ 降级场景：区块仍然存在（不随端点成败消失）', missing.block, true);
	expect('降级场景画的是「暂时取不到」', missing.missing, true);
}

console.log('\n═══ ② 路径非空、且是绝对路径 ═══');
{
	const normal = await readBlock('normal');
	expect(
		'⭐ 路径非空',
		typeof normal.path === 'string' && normal.path.length > 0,
		true,
	);
	/*
	 * 绝对路径：Windows 盘符（C:\ 或 C:/）或 POSIX 根（/）。
	 * ⚠ 不用 `path.isAbsolute` —— 这个跑在浏览器里；而且只接受这两种形态
	 *   才是「界面能显示给 AI 照着找」的路径。
	 */
	expect(
		'⭐ 路径是绝对路径',
		/^[A-Za-z]:[\\/]/.test(normal.path ?? '') || (normal.path ?? '').startsWith('/'),
		true,
	);
	console.log(`     路径：${normal.path}`);

	expect('空间 id 非空', (normal.workspaceId ?? '').length > 0, true);
	expect('卡片数非空', (normal.cardCount ?? '').length > 0, true);
	expect('卡片数 = 12（夹具）', normal.cardCount, '12');
}

console.log('\n═══ ③ 文案含「给 AI」且明确「不是可复制的命令」═══');
{
	const normal = await readBlock('normal');
	expect('⭐ 含「给 AI」', /给 ?AI/.test(normal.text), true);
	expect('⭐ 明确「不是可复制的命令」', normal.text.includes('不是可复制的命令'), true);
	expect('写明「没有删除按钮」', normal.text.includes('没有删除按钮'), true);
	expect('SQL 片段被标成「示意，未验证」', normal.text.includes('示意，未验证'), true);
}

console.log('\n═══ ④ 页面里不存在删除按钮 / 删除动作 ═══');
{
	const normal = await readBlock('normal');
	expect('⭐ 区块内一个 <button> 都没有', normal.buttons, 0);

	const deleteNodes = await ev(`(() => {
    const selectors = [
      '[data-action="delete"]', '[data-action="remove"]', '[data-action="cleanup"]',
      '[data-delete]', '[data-remove]', '[data-cleanup]',
      'button[data-maint-action]',
    ];
    return selectors.reduce((n, sel) => n + document.querySelectorAll(sel).length, 0);
  })()`);
	expect('⭐ 全页没有删除/清理动作节点', deleteNodes, 0);

	/* 反向：文案里不能出现可直接执行的破坏性语句（用户明确不要「复制就能跑」）。 */
	const destructive = await ev(`/DELETE\\s+FROM/i.test(document.body.textContent)`);
	expect('⭐ 全页文案不含 DELETE FROM', destructive, false);

	/* 连「清理」按钮都不能有：任何按钮的文字都不该是 删除/清理/purge。 */
	const buttonTexts = await ev(
		`[...document.querySelectorAll('button')].map((b) => b.textContent.trim())`,
	);
	expect(
		'⚠ 没有任何按钮叫「删除 / 清理 / 清空」',
		buttonTexts.filter((one) => /删除|清理|清空|purge/i.test(one)),
		[],
	);
}

console.log('\n═══ ⑤ 两个场景都没有可点的危险入口 ═══');
{
	const missing = await readBlock('missing');
	expect('降级场景区块内也没有 <button>', missing.buttons, 0);
	expect('降级场景不含路径元素（没有假路径）', missing.path, null);
}

await shot('01-workspace-maint.png');

console.log('\n═══ JS 错误 ═══');
console.log(errors.length ? errors.join('\n') : '  没有');
console.log('\n═══ 断言结果 ═══');
console.log(failures.length ? failures.join('\n') : '  全部通过');
console.log(`  断言数 ${total}（失败 ${failures.length}）`);

proc.kill();
process.exit(failures.length > 0 || errors.length > 0 ? 1 : 0);
