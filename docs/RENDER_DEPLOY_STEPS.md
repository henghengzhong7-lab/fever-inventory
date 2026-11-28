# Render 部署操作清单（2026-11-12 现状版）

> 背景：原来的 WorkBuddy 应用**已被删除**，域名永久失效。改为 Render 免费部署 —— 域名固定，
> 重新部署不换链接，飞书白名单**只配一次**。
>
> 这份清单只列**现在这一步要做什么**，并标明哪些已经做完了。

---

## 已经做完的（不用你管）

| 事项 | 状态 |
|---|---|
| 代码确认可部署（干净副本 → 构建 → 启动 → 鉴权 → 读数据） | ✓ `scripts/verify-deploy.js` 全过 |
| 删除记录上限 300 → 50（避免删除请求体超限） | ✓ 已改、已测（344/344、168/168）、已提交 |
| 代码推送到 GitHub | ✓ 79 个文件 → commit `4a25c176`（远端之前停在 9-22，已补齐） |
| 敏感文件未进仓库 | ✓ `server/config.json`、`feishu.config.json`、`known-users.json`、`backup/` 全部不在 |
| 两个环境变量的值已备好 | ✓ 在 `backup/render-env/`（含 appSecret，**不要外传**） |

---

## 你要做的 6 步

### 第 1 步：注册 Render（约 3 分钟）

1. 打开 https://render.com
2. 点 **Get Started** → 用 **GitHub 账号**登录（授权它读你的仓库）
3. 首次使用免费实例需要**绑定银行卡做验证**（`plan: free` 不扣费）

### 第 2 步：用 Blueprint 创建服务（约 2 分钟）

1. 控制台右上 **New → Blueprint**
2. 选仓库 `henghengzhong7-lab/fever-inventory`
3. Render 会读到根目录的 `render.yaml`，点 **Apply**
   - 它已配好：`plan: free`、构建 `node scripts/build-feishu.js`、启动 `node server/index.js`、
     健康检查 `/api/health`、Root Directory 留空

> 如果 Blueprint 没读到配置，改用 **New → Web Service** 手填：
> Runtime=Node，Region=Singapore（没有就 Oregon），Branch=main，Root Directory **留空**，
> Build Command=`node scripts/build-feishu.js`，Start Command=`node server/index.js`，
> Health Check Path=`/api/health`，Instance Type=**Free**

### 第 3 步：填两个环境变量（关键，约 2 分钟）

打开服务 → **Environment** → 点 **Add Environment Variable**，加两个：

| Key | Value 从哪来 |
|---|---|
| `FEVER_APP_ID` | 值就是 `cli_aa3a183f1c789cb4`（也在 `backup/render-env/怎么填.txt` 里） |
| `FEVER_CONFIG_JSON` | 打开 `backup/render-env/FEVER_CONFIG_JSON.txt`，**整个文件内容全选复制**，整段粘进去（一行 JSON） |

> ⚠️ 这两个值含 appSecret：**不要发到群里、不要截图、不要提交仓库**。
> 粘完检查一眼：首尾必须是 `{` 和 `}`，中间不能有换行。

填完点 **Manual Deploy → Deploy latest commit**，等构建完成（首次约 3~5 分钟）。

### 第 4 步：拿到域名并自检（约 1 分钟）

部署成功后会得到一个域名，形如：

```
https://fever-inventory-xxxx.onrender.com
```

在浏览器打开 `/api/health`，应看到 `"ok": true` 且 `"feishuReachable": true`。

**这一步做完可以叫我**，我用真令牌跑一遍完整的四步实测（鉴权、数据、前端版本）。

### 第 5 步：飞书后台改两项（约 5 分钟，只需这一次）

飞书开发者后台 → 你的应用（App ID `cli_aa3a183f1c789cb4`）：

1. **安全设置 → 重定向 URL**：加上
   `https://你的新域名/`
2. **安全设置 → H5 可信域名**：填
   `https://你的新域名`
   （**必须带 `https://`、不带路径**，否则免登和扫码会静默失败）
3. **版本管理与发布 → 创建版本 → 申请发布**（即使权限没变也要发一版，配置才生效）

> 旧域名已经失效，可以直接删掉，不用保留。

### 第 6 步：配保活（约 2 分钟，很重要）

免费实例 **15 分钟没流量会休眠**，下次打开要等 30~60 秒。

1. 注册 https://uptimerobot.com（免费版够用）
2. **Add New Monitor** → Type **HTTP(s)**
3. URL 填 `https://你的新域名/api/health`
4. Interval **5 minutes** → 保存

---

## 上线后请做的三件事

1. **手机在飞书里打开一次**，做一遍：入库 → 删除 → 借出 → 归还
2. 确认**删除不再报"服务器异常"**（这次修的就是它）
3. 有空跑一次备份：`node scripts/backup-data.js D:\你的网盘目录`

---

## 已知限制（提前知道，别到时候慌）

| 限制 | 影响 | 应对 |
|---|---|---|
| 发票 PDF 存在 `server/uploads/` | 免费实例**重启/重新部署后文件丢失**，历史发票打不开 | PDF 另存网盘；后续可改存飞书云文档 |
| 15 分钟休眠 | 冷启动 30~60 秒 | 第 6 步保活 |
| 750 小时/月 | 一个服务 24/7 = 730 小时，刚好够 | 别开第二个常驻服务 |
| 国内访问 | 比国内机房慢（100~300ms） | 可接受 |
| 仓库是**公开**的 | 代码可见（不含密钥） | 介意的话可在 GitHub 改成 private，Render 同样支持 |

---

## 出错时怎么回滚

Render 服务页 → **Deploys** → 选上一个成功的部署 → **Rollback**。

或者本地 `git revert` 后用 `node scripts/push-via-api.js --apply` 重推
（本机 `git push` 会被网络拦断，这个脚本走 GitHub API，已验证可用）。
