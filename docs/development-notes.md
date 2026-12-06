# 开发与运维笔记

> 记录这个仓库在**真实部署与排障**中踩到的坑，以及一些不写下来下次一定重犯的教训。
> 与 `AGENTS.md` 的分工：那边讲「命令是什么」，这边讲「为什么这么做、哪里会炸」。
> 最近更新：2026-12-05

---

## 1. 部署到 Cloudflare：四个必踩的坑

`wrangler.toml` 是 `bun run dev:setup` **生成的**（gitignored），生成内容面向本地开发，直接拿去部署会出事。

| 坑 | 后果 | 做法 |
|---|---|---|
| `database_id = "local"` | 线上连到不存在的库，**整站 500** | 换成线上 D1 的真实 id |
| `[[kv_namespaces]] id = "local-kv-cache-id"` 之类的占位符 | 部署时报绑定不存在 | 线上没有的绑定整段删掉 |
| `[vars]` 段缺 `NAME` / `AVATAR` / `PAGE_SIZE` / `RSS_ENABLE` | **线上这些变量被静默删除**，站点名和头像变默认值 | 按线上实际值补齐 |
| `[vars]` 段里有 `ADMIN_USERNAME` / `ADMIN_PASSWORD` 明文 | **覆盖线上 secret**，管理员密码被打回本地开发值 | 从 vars 移除，只用 secret |

**还有一个更隐蔽的**：不要用 `bun cli/bin/rin.ts deploy`。它内部会 `syncWorkerSecrets`，把 `.env.local` 里的 `JWT_SECRET` / `RIN_GITHUB_*` 推到线上。线上这些 secret 的值**读不回来、无法比对**，推错一个就会让所有已登录会话失效。

正确姿势是直接用 `npx wrangler deploy`（它不动 secret），执行完再 `git checkout wrangler.toml` 或重新 `dev:setup` 恢复生成文件。

**账号分离**：本项目的线上资源分布在两个 Cloudflare 账号上——博客（前端 assets + API + D1）在一个账号，音乐 API 在另一个。部署前先确认 `CLOUDFLARE_ACCOUNT_ID` 指向正确账号。用错时 `wrangler deploy --dry-run` **不会报错**（它不校验 D1 是否存在），只有真部署才暴露 `D1 database not found`。

---

## 2. 本地构建不可行，必须走云端

`cd client && bun run build` 在本机会挂住：转换完约 4700 个模块后卡在 rendering chunks 阶段，**CPU 几乎不占用**（墙钟 7 分钟，user time 只有 1.6 秒）。

实测根因：读取 `node_modules` 里约 3000 个小文件需要 5 分钟——是文件系统/安全软件对海量小文件读写的拦截，**不是代码或配置问题**。关掉 `visualizer`、关掉 minify、限定 Tailwind content 都试过，无效。

**可行路径**：

```
触发 GitHub Actions build.yml（workflow_dispatch 可指定 ref）
  → 下载 artifact（GitHub API 需要 token；curl -L 带 Authorization 可下，urllib 会在 302 后丢 token）
  → 解压得到 dist/client + dist/server
  → 放进仓库 dist/ 后 wrangler deploy
```

`deploy` 流程在 `dist/client/index.html` 已存在时会直接复用，不会重新构建。

**注意**：`visualizer({ open: !isDev })` 在无 GUI 环境（CI、远程 shell）会尝试拉起浏览器，已固定为 `open: false`。

---

## 3. 存储 key 是内容寻址，别改这个前提

上传时 key 由**文件内容的 SHA-1** 生成（`<sha1>.<ext>`），客户端传的 `key` 字段只用来取扩展名。这意味着：

- 内容不变 → key 不变 → 可以放心 `Cache-Control: immutable`（默认加一年）
- 内容一变 → key 就变 → 不会出现「换了图但浏览器还在用旧缓存」

如果哪天改成「用户可指定固定 key」或「同名覆盖」，**必须同时撤掉 immutable**，否则用户永远看不到新图。

---

## 4. 音乐 API：上游风控是常态，不是故障

独立的仓库（`meting-api-serverless`）提供一个 Meting 风格的音乐接口，供本站播放器使用。

### 上游会间歇性拦截机房 IP

- 网易云返回 `code: -462` + `verifyType: 40`（风控验证码），`player/url` 稳定拿不到直链
- 腾讯返回 `code: 2001`（频控）或 `500001`
- 同一个接口几分钟前 200、几分钟后 500，是**正常现象**

因此代码里做了跨平台兜底：主源拿不到直链时，按同名歌去其他平台找。实测网易云被拦后能兜底到酷狗并出声（响应头 `x-fallback-source` 会标注来源）。

**兜底的两个固有局限**（不要误判为 bug）：

1. 匹配是 `loose` 模式，同名歌可能不是原唱
2. 兜底本身也要调上游搜索，所有平台同时被风控时它同样救不了

### 直链失败不该缓存一分钟

曾经把「拿不到直链」的结果也缓存 60 秒，用户点一次播放失败后要干等一分钟才能重试，体验上等同于功能坏了。现在失败只缓存 5 秒做防抖。

### 搜索被风控时是「静默返回空」

搜索类接口在上游被拦时返回**空数组而不是报错**，前端看到的就是「什么都搜不到」。所以搜索路径单独加了一次退避重试（间隔 400ms，只重试一次，避免把风控窗口拉长）。

### QQ 音乐 Cookie

腾讯的 VIP 直链需要有效登录态（匿名调用 vkey 接口返回 `code: 104009`）。Cookie 过期后只能由维护者从 QQ 音乐客户端或网页版重新获取，通过管理接口写入。

---

## 5. 测试：三条硬规矩

### 红绿验证是必须的

这个仓库多次出现「测试写了但旧代码也能通过」的假测试。改动行为时必须：

1. 先写测试，确认它**红**
2. 退回旧实现，确认测试**确实变红**（不是碰巧因为别的原因红）
3. 修复后确认**绿**

真实案例：预加载遮罩的测试第一版用 `rerender` 传相同 props，React 根本不重跑 effect，旧代码 19/19 通过——等于没测。改用 `<StrictMode>` 包裹（真实的双跑来源）后才复现。

### 测试夹具要和生产一致

`server/tests/fixtures` 里的 `setupTestApp` 曾经漏挂 `registerErrorHandlers`，导致 service 抛出的 `AppError`（如 429 限流）在测试里退化成 Hono 默认的纯文本 500。**这意味着测试看到的状态码和线上不一致。** 已补上。

### 测试之间会互相污染

- `installFetchMock()` 要返回它安装的 mock 函数，`finally` 里恢复**那个**，否则恢复成了别的测试留下的对象
- LRU 缓存会把结果留 60 秒以上，两个用例用同一个 key 会直接命中缓存、不再走上游 → 换 id 或换关键词
- 限流按客户端标识分桶，测试里连续打同一接口要先清 `rate_limits` 表

---

## 6. 一些前端实现上的注意点

### 组件引用变化会导致整棵卸载

`useTableOfContents` 曾把 TOC 写成内联箭头函数返回。每次 hook 重渲染都产生**新引用**，React 认为组件类型变了，卸载重挂整棵子树——用户滚到一半的目录被弹回顶部。

需要交给调用方长期渲染的组件，用 `useCallback` 固定引用，通过 ref 读最新状态。这个模式对 `<Modal>`、预览卡等同样适用。

### 后台鉴权走 cookie，不是 localStorage

浏览器探针/脚本登录后台时，`localStorage` 里的 token 不够——`AdminRoute` 的权限判断依赖 cookie。需要用 CDP 的 `Network.setCookie` 注入，或者走真实登录流程。

### Cloudflare 会拦裸 curl

直接 `curl` 线上站可能返回 403 / `code 1010`（浏览器完整性检查），这不是应用报错。要验证接口行为，得在真实浏览器页面上下文里 `fetch`。

### 响应式布局的验证必须固定视口

用 headless 浏览器验证需要断点的行为时，**必须先设视口尺寸**。默认 800×600 会走移动端分支，看到的是「元素高度为 0」「找不到容器」这类假象，很容易误判成代码坏了。

另外 `Emulation.setDeviceMetricsOverride` 在部分 headless 场景下会让截图变成空白页；优先用启动参数 `--window-size`，只在需要动态改尺寸时才用 `Emulation`，且要等渲染完成再断言。

---

## 7. 数据与配置的存放位置

排查时最容易找错的地方：

| 内容 | 位置 |
|---|---|
| 站点名、头像、主题色、播放器 API 等 | **D1 的 `cache` 表**（`type = 'client.config'`），不是 `info` 表 |
| 文章、标签、评论、动态 | D1 各业务表 |
| JWT 密钥、管理员账号、OAuth 凭据、S3 凭据 | Worker **secret**（只写不读，无法通过 API 取回） |
| 运行期常量（RSS 开关、分页大小等） | Worker `vars`（`wrangler.toml` 的 `[vars]` 段） |

改配置有两条路：后台设置页（写入 `cache` 表）或直接改 env/secret（需要重新部署）。**前者立即生效，后者不会覆盖前者**。

### 写入正文数据的两条红线

**1. 绝不要把 `json.dumps()` 的输出当字段值写进数据库。**

`json.dumps` 默认 `ensure_ascii=True`，会把中文变成字面 `\uXXXX`、换行变成字面 `\r\n`。这些是**转义文本本身**，一旦写进 content 字段，前端会原样渲染出来——页面上就是一片 `\u5173\u4e8e\u5efa\u7ad9`，用户看到的就是「文章乱码」。

正确做法是参数化查询直接传原始字符串；如果只是拼接 SQL 字面量，也要用 `json.dumps` 之外的转义方式。

**2. 改完文本内容，必须和原文/备份做语义对照。**

只验证「某个字段变了」或「接口返回 200」是不够的。曾经有一次批量替换图片 URL：URL 换对了、接口也是 200、内容长度还变长了（转义更占空间），一切看起来正常，但正文其实已经被转义污染。

判断方法：把新旧内容都抹掉图片 URL 和行尾空白，逐字比对。不一致就说明除了预期改动还动了别的东西。

修复这类污染时也要留痕：先把当前数据完整备份成 JSON，改完再回读校验（残留转义数必须为 0），最后与备份对照。

---

## 8. 已知限制

- **音乐 API 依赖第三方平台**，上游风控策略一变就可能失效，这是外部依赖的固有风险
- **正文里的外链图片**依赖外部图床/加速域名，对方挂掉就裂图；关键图片建议走站内存储
- 点赞、评论等公开写接口有限流，但都是基于 IP 的粗粒度限制，不足以抵御分布式刷量
