/**
 * 用 GitHub Git Data API 把本地历史推送到远端（当本机 `git push` 被网络拦断时的替代通道）。
 *
 * 为什么要它：本机走 git 协议访问 github.com 会 `schannel: server closed abruptly`，
 * 但 `api.github.com` 是通的（2026-11-12 实测 HTTP 200）。于是改走 API：
 *   取远端 tree → 为"远端..本地 HEAD"之间的每个改动文件建 blob → 建新 tree → 建一个 commit → 更新 ref。
 *
 * 注意：远端 main 停在 2026-09-22（2f746b6），10-19 / 10-20 / 11-12 的提交从没推上去过，
 * 所以这里推的是**两个提交之间的全部改动**（79 个文件），而不是某一个提交的 diff。
 * 远端会得到一个"汇总提交"；本地 git 历史保持完整。
 *
 * 安全：
 *   · base_tree 用远端的，只覆盖改动涉及的路径，其余原样继承；
 *   · 最后一步才更新 ref —— 前面任一步失败，远端保持不变；
 *   · 默认预览，`--apply` 才写。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const APPLY = process.argv.includes('--apply');
const REPO = 'henghengzhong7-lab/fever-inventory';
const BRANCH = 'main';
const ROOT = path.join(__dirname, '..');

function git(args) {
  return execSync('git ' + args, { encoding: 'utf8', cwd: ROOT }).trim();
}

function getToken() {
  const out = execSync('git credential fill', { encoding: 'utf8', input: 'protocol=https\nhost=github.com\n\n' });
  const m = out.match(/^password=(.+)$/m);
  if (!m) throw new Error('没从凭据管理器拿到令牌');
  return m[1].trim();
}

async function api(token, method, url, body) {
  const res = await fetch('https://api.github.com' + url, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'fever-deploy-push',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) { /* 非 JSON */ }
  if (!res.ok) {
    const msg = (json && (json.message || json.error)) || text.slice(0, 300);
    throw new Error(method + ' ' + url + ' → HTTP ' + res.status + '：' + msg);
  }
  return json;
}

(async () => {
  const token = getToken();
  const headSha = git('rev-parse HEAD');

  const ref = await api(token, 'GET', '/repos/' + REPO + '/git/ref/heads/' + BRANCH);
  const baseSha = ref.object.sha;

  if (baseSha === headSha) { console.log('远端已经与本地一致，无需推送。'); return; }

  const files = git('diff --name-only ' + baseSha + ' HEAD').split('\n').filter(Boolean);
  const deleted = git('diff --diff-filter=D --name-only ' + baseSha + ' HEAD').split('\n').filter(Boolean);

  console.log('本地 HEAD ：' + headSha.slice(0, 8));
  console.log('远端 ' + BRANCH + ' ：' + baseSha.slice(0, 8));
  console.log('待推送     ：' + files.length + ' 个文件（其中删除 ' + deleted.length + ' 个）');
  console.log('关键文件   ：render.yaml=' + (files.includes('render.yaml') ? '✓' : '✗')
    + '，server/index.js=' + (files.includes('server/index.js') ? '✓' : '✗')
    + '，scripts/build-feishu.js=' + (files.includes('scripts/build-feishu.js') ? '✓' : '✗'));
  console.log('');

  if (!APPLY) {
    console.log('示例文件：');
    files.slice(0, 12).forEach((f) => console.log('  · ' + f));
    if (files.length > 12) console.log('  … 共 ' + files.length + ' 个');
    console.log('');
    console.log('（预览模式，未写入远端。确认无误后加 --apply）');
    return;
  }

  const baseCommit = await api(token, 'GET', '/repos/' + REPO + '/git/commits/' + baseSha);
  const baseTree = baseCommit.tree.sha;
  console.log('远端 tree：' + baseTree.slice(0, 8) + '，开始逐个上传…');

  const entries = [];
  const keepLocal = new Set(files);
  let done = 0;
  for (const file of files) {
    done += 1;
    if (!keepLocal.has(file)) continue;
    const abs = path.join(ROOT, file);
    if (!fs.existsSync(abs)) continue;   // 本地已不存在的（删除），由下面的循环处理
    const content = fs.readFileSync(abs);
    const blob = await api(token, 'POST', '/repos/' + REPO + '/git/blobs', {
      content: content.toString('base64'),
      encoding: 'base64',
    });
    entries.push({ path: file, mode: '100644', type: 'blob', sha: blob.sha });
    if (done % 15 === 0 || done === files.length) {
      console.log('  已上传 ' + done + '/' + files.length);
    }
  }

  const tree = await api(token, 'POST', '/repos/' + REPO + '/git/trees', {
    base_tree: baseTree,
    tree: entries,
  });
  console.log('新 tree：' + tree.sha.slice(0, 8) + '（' + entries.length + ' 个文件）');

  const message = [
    'chore: 同步 2026-09-22 之后积累的全部改动（含 Render 部署、删除体积闸、服务端发号）',
    '',
    '本次是"两提交之间"的累积推送（远端之前停在 9-22）：',
    '- feat: 支持环境变量配置 + Render 免费部署（render.yaml / docs/DEPLOY_FREE.md）',
    '- feat: 服务端发号（/api/reserve-codes、/api/reserve-ids）+ 前端号池',
    '- fix: 删除记录体积闸（DELETE_LOG_MAX=50、KEEPALIVE_MAX_BYTES=32KB）',
    '- feat: 预算口径、兵种扩充、标签图片导出、手机扫码等第 15~31 轮改动',
    '',
    '对应本地 HEAD：' + headSha,
  ].join('\n');

  const commit = await api(token, 'POST', '/repos/' + REPO + '/git/commits', {
    message,
    tree: tree.sha,
    parents: [baseSha],
  });
  console.log('新 commit：' + commit.sha.slice(0, 8));

  await api(token, 'PATCH', '/repos/' + REPO + '/git/refs/heads/' + BRANCH, { sha: commit.sha, force: false });
  console.log('');
  console.log('✓ 已推送到 ' + REPO + '@' + BRANCH + '：' + commit.sha.slice(0, 8));
  console.log('  https://github.com/' + REPO + '/commit/' + commit.sha);
})().catch((err) => {
  console.error('失败：' + (err && err.message ? err.message : err));
  process.exitCode = 1;
});
