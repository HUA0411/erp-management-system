# 企业 ERP 进销存管理系统

多租户企业级核心业务系统，覆盖 **采购 → 入库 → 库存 → 销售 → 出库 → 财务往来 → 数据看板** 完整业务闭环。
后端 NestJS + TypeORM + MySQL（共享库行级隔离），前端 Vue3 + Element Plus + ECharts，全栈 TypeScript。

## ✨ 功能一览

| 模块     | 功能                                                                                          |
| -------- | --------------------------------------------------------------------------------------------- |
| 数据看板 | 今日/本月销售额、待入库、低库存预警、应收应付汇总、近 30 天销售趋势图、热销商品 TOP、最近单据 |
| 基础资料 | 商品分类（树形）、商品管理、供应商管理、客户管理（CRUD + 分页 + 筛选）                        |
| 采购管理 | 采购订单（草稿→确认→**入库**）、采购入库单，入库事务内自动增加库存并写流水                    |
| 销售管理 | 销售订单（草稿→确认→**出库**）、销售出库单，出库 `FOR UPDATE` 锁行防超卖                      |
| 库存管理 | 实时库存、库存流水（全量追溯）、库存预警（低于安全库存）、库存盘点（差异调整）、手工调整      |
| 财务管理 | 收付款单（收款/付款）、应收应付往来汇总                                                       |
| 系统管理 | 用户管理（RBAC 角色分配）、角色管理（菜单+按钮权限树授权）、菜单权限、操作日志审计            |
| 平台能力 | 多租户行级隔离（`company_id` 全链路强制）、JWT 认证、按钮级权限指令、Swagger 文档             |

## 🧱 技术栈

- **后端**：NestJS 11 · TypeORM 0.3 · MySQL 8.0 · JWT · bcryptjs · class-validator · @nestjs/throttler · Swagger
- **前端**：Vue 3.5 · Vite 6 · Element Plus · Pinia · Vue Router · Axios · ECharts 5
- **共享**：npm workspaces monorepo（`server` / `web` / `shared` 类型包）
- **测试**：Jest 单测（库存事务/防超卖/认证）+ supertest e2e（租户隔离/防超卖/RBAC）

## 🚀 快速开始

- Node.js ≥ 20（开发机 v22 已验证）
- MySQL 8.0（本机 localhost:3306）

### 1. 安装依赖

```bash
npm install
```

### 2. 配置数据库连接

```bash
# 服务端进程的 cwd 是 server/，实际读取的是 server/.env
# 根目录的 .env 一并放一份，便于在仓库根直接跑脚本
cp .env.example server/.env
cp .env.example .env

# 必改：JWT_SECRET（openssl rand -hex 32）
# 常用：DB_HOST / DB_PORT / DB_USERNAME / DB_PASSWORD / DB_DATABASE
chmod 600 .env server/.env    # 文件里含数据库口令与 JWT 密钥
```

> `JWT_SECRET` 若不修改，服务**会拒绝启动**并给出明确提示 —— 而不是像以前那样
> 静默使用仓库里公开的占位串（那等于任何人都能伪造任意租户的超管 token）。

### 3. 初始化数据库（幂等，可重复执行）

```bash
npm run db:init    # 建库 → 执行迁移 → 写入种子数据
```

### 4. 一键启动（后端 :3000 + 前端 :5173）

```bash
npm run dev
```

访问：

- 前端控制台：http://localhost:5173
- Swagger API 文档：http://localhost:3000/api/docs

### 演示账号（密码均为 `123456`）

| 账号       | 公司                  | 角色       | 说明                                         |
| ---------- | --------------------- | ---------- | -------------------------------------------- |
| `admin`    | DEMO 演示科技有限公司 | 超级管理员 | 全部权限                                     |
| `zhangsan` | DEMO                  | 采购员     | 采购/入库/看板                               |
| `lisi`     | DEMO                  | 销售员     | 销售/出库/看板                               |
| `wangwu`   | DEMO                  | 仓管员     | 库存/盘点/出入库单                           |
| `zhaoliu`  | DEMO                  | 财务       | 收付款/往来账                                |
| `t2admin`  | T2 测试公司           | 超级管理员 | **租户隔离验证**：登录后看不到 DEMO 任何数据 |

### 数据库维护命令

```bash
npm run db:init     # 建库 + 迁移 + 种子（含演示数据，幂等）
npm run db:init:prod # 生产初始化：只建权限/租户/管理员（SEED_* 环境变量）
npm run db:reset    # 清空全部业务数据，保留权限/角色/用户模板（客户干净起步）
npm run db:demo     # 清空后重新注入演示数据（恢复出厂演示状态）
```

## 💼 商业交付

本系统按**源码交付**设计，可直接出售给需要进销存/库存/财务一体化的企业客户：

- 📦 **交付文档**：`docs/交付清单.md`（交付物清单与验收步骤）
- 🚢 **部署文档**：`docs/部署指南.md`（Linux/Windows 生产部署、nginx、备份、安全清单）
- 🛠 **定制文档**：`docs/定制开发指南.md`（改品牌/加页面/加模块/加权限的逐步教程）
- 📜 **授权模板**：`docs/授权协议模板.md`（源码授权范围与限制）

**定制成本**：品牌换肤改 `web/src/config/brand.ts` 一个文件；新增页面照抄现有模式；新增业务模块照抄现有 module 结构。技术栈为国内主流（NestJS + Vue3 + Element Plus + MySQL），接单方易维护、易交付。

## ⚡ 性能

在 100 万级业务数据（10 万销售订单、40 万库存流水、40 万操作日志）上实测：

| 接口 | 优化前 P50 | 优化后 P50 | 提升 |
| --- | ---: | ---: | ---: |
| 首页看板 `dashboard/summary` | 1093.8 ms | **1.77 ms** | **约 618 倍** |
| 热销榜 `top-products` | 325.7 ms | **1.73 ms** | 188 倍 |
| 最近单据 `recent-orders` | 244.0 ms | **1.72 ms** | 142 倍 |
| 订单详情 / 库存流水 / 操作日志 | 42 ms | **3–4 ms** | 约 11–13 倍 |
| 商品列表 | 47.2 ms | **4.96 ms** | 9.5 倍 |

看板吞吐从 4.9 req/s 提升到 2682 req/s。核心手段：补齐 39 个查询路径索引、
把追加型流水表的总数改成 O(1) 计数器、看板查询重写（去列函数/覆盖索引/并行/短 TTL）、
前端字体分片 + AI 组件按需加载 + 流式渲染降复杂度。

压测脚本：`npm run perf:bench`（见 `scripts/perf/bench.mjs`）。
完整方法与冷热缓存口径见 [docs/性能优化报告.md](docs/性能优化报告.md)。

## 🏗 架构设计

### 多租户（共享库 · 行级隔离）

- 所有业务表（含用户/角色）携带 `company_id` 列 + 复合索引
- `TenantMiddleware` 从 JWT 解析租户并写入 `AsyncLocalStorage`（`TenantContext`），贯穿请求全链路
- `TenantSubscriber` 在写入前兜底注入 `company_id`，杜绝"忘记带租户"的越权写
- 所有仓储查询显式携带租户条件；跨租户按 ID 取数返回业务 404（不暴露存在性）
- e2e 测试验证：T2 登录后商品数为 0、跨租户读 DEMO 单据返回 40406

### 库存一致性（防超卖 / 防重复执行）

- 入库/出库/盘点均在数据库事务内完成：**订单状态 + 库存行 + 流水** 三处原子一致，失败整体回滚
- 出库对库存行执行 `SELECT ... FOR UPDATE` 锁行，扣减前校验非负，杜绝并发超卖
- 流水记录 `balance_after` 结余，任意一笔变动可追溯来源单号（`ref_type`/`ref_no`）

**状态流转一律用条件 UPDATE 抢占，不做「先查再改」。**
事务外读到的 status 是快照，两个并发请求会读到同一个旧状态、双双通过校验、
双双跑完整套流程。`server/src/common/utils/claim-status.ts` 把它收敛成一句：

```ts
const claimed = await claimStatus(
  manager,
  SaleOrderEntity,
  { id, companyId },
  'confirmed',
  'outbound',
);
if (!claimed) throw new BusinessException('该订单已被处理，请刷新后重试', 40040);
```

覆盖：销售确认/取消/出库、采购确认/取消/入库、盘点确认、AI 提案取消。
数据库层再加一道唯一索引 `sale_outbound(company_id, order_id)` 与
`purchase_inbound(company_id, order_id)` 兜底。

其余并发约定：

- **加锁顺序统一按 `productId` 升序**，避免两张明细顺序相反的订单互相等锁形成死锁（1213）
- 事务重试只针对 1062 / 1213 / 1205，退避后重试，用尽抛可读的业务异常而不是 500
- 盘点差异在**确认时**按「实盘 − 当前账面」重算，不用建单时的快照（否则期间的出入库会把结论冲淡）

### 权限（RBAC）

- 权限 = 菜单 + 按钮两级，全局模板（公司共用），角色按公司实例化
- 前端：侧边栏按 `/auth/profile` 返回的菜单树动态渲染；按钮级 `v-permission` 指令
- 后端：`@RequirePermissions(...)` 声明式校验 + 权限码 30s 内存 TTL 缓存（角色变更即时失效）；平台超管全放行

### 编号与金额

- 单号：`PO/IB/SO/OB/ST/PAY + yyyyMMdd + 4位序号`，租户内唯一索引兜底 + 唯一键冲突重试
- 金额一律 `DECIMAL(12,2)` 服务端计算，mysql2 字符串经 transformer 转 number

## 📁 项目结构

```
├── package.json            # npm workspaces + 一键脚本（dev / db:init / test）
├── ecosystem.config.js     # PM2 生产集群配置
├── Dockerfile              # API 镜像（web/Dockerfile 为前端 + nginx）
├── docker-compose.yml      # 一套命令拉起 mysql + api + web
├── .github/workflows/ci.yml# CI：lint / 格式 / 类型检查 / 单测 / 构建
├── scripts/smoke-test.ps1  # 接口冒烟测试（业务闭环/防超卖/盘点/收付款）
├── shared/src/index.ts     # 前后端共享类型（import type，零运行时）
├── server/                 # NestJS 后端
│   ├── src/
│   │   ├── common/         # 响应拦截器/异常过滤器/守卫/装饰器/DTO
│   │   ├── tenant/         # 租户上下文/中间件/订阅器/基类实体
│   │   ├── database/       # 数据源/命名策略/迁移
│   │   ├── seed/           # 幂等种子数据
│   │   ├── entities/       # 30 个实体（21 个文件）
│   │   └── {auth,users,roles,permissions,logs,categories,products,suppliers,customers,purchase,sale,inventory,finance,dashboard}/   # 业务模块
│   └── test/               # e2e 测试
└── web/                    # Vue3 前端
    ├── src/components/crud/# 共用页面：订单/出库入库/往来单位（销售与采购各只是一个薄封装）
    └── src/views/          # 22 个页面（登录/看板/各业务模块）
```

## 🧪 测试

```bash
npm run test                      # 单测 85 用例 / 14 个套件
npm run test:e2e:init -w server   # 首次：创建并初始化独立测试库 erp_system_test
npm run test:e2e -w server        # e2e 75 用例 / 5 个套件
```

单测覆盖的是「错了不会报错、只会让数据不对」的那部分逻辑：

| 套件                  | 盯住的规则                                                |
| --------------------- | --------------------------------------------------------- |
| `inventory.service`   | 库存事务、防超卖、`FOR UPDATE` 锁                         |
| `sale-orders.service` | 订单状态机（草稿→确认→出库→取消 的守卫分支）、租户隔离    |
| `finance.service`     | 应收应付口径、金额两位小数、4 个聚合查询恒带 `company_id` |
| `permission.service`  | 权限码聚合、菜单树过滤、超管放行、缓存与失效              |
| `no-generator`        | 单号原子分配（见「并发取号」）                            |
| `auth.service`        | 登录、防用户枚举                                          |
| `tool-registry`       | AI 工具的权限过滤                                         |

e2e 里有三组**回归用例，每一条都对应一个真实发生过的缺陷**（修复前必红）：

| 套件             | 盯住的缺陷                                                                                                                                                                                                                 |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `concurrency`    | 20 个并发建单不重号；同一订单 5 个并发出库只出库一次、库存只扣一次（修复前 5 次全成功、75→50）；并发确认只生效一次；10 个并发订单抢一半库存不超卖                                                                          |
| `api-contract`   | 11 个列表接口不带参数不再 500；`pageSize` 上限生效；商品/库存列表翻页真的换数据；五个角色的权限矩阵；`@RequirePermissions` 的权限码必须真实存在；收付款幂等（同 `requestId` 提交 5 次只落一条）；收款/删除回写订单已收金额 |
| `login-security` | 四种登录失败返回完全一致的 code 与 message；用户不存在时也跑一次 bcrypt（抹平可用来枚举用户名的时序差）；连续 5 次失败锁定账号，且计数写在数据库里（PM2 集群下同样有效）                                                   |

`api-contract` 里那条「权限码必须真实存在」是根因防护：曾经 `product:view` 等权限码
只写在代码里、没进权限表，守卫精确匹配永远不命中，导致除超管外
**所有角色打开商品/客户/供应商管理都是 403**，而菜单还显示着。现在缺码会直接测试失败。

> **e2e 必须串行跑**（`jest-e2e.json` 里 `maxWorkers: 1`）。5 个套件共用同一个
> `erp_system_test` 库，并行时会互相踩：登录锁定用例会把别的套件正在用的账号锁上，
> 并发用例的清理会删掉别的套件刚建的数据。串行跑完 75 个用例总共 3 秒，不值得为并行冒险。

> **e2e 强制使用独立测试库。** 测试会对 `ai_config` 等表执行清空操作，
> 打到生产库会直接抹掉真实配置。库名不以 `_test` 结尾时 `test/assert-test-db.ts`
> 会直接抛错终止，不依赖任何人记得改环境变量。

## 🧹 代码规范

```bash
npm run lint          # ESLint（含类型感知规则）
npm run lint:fix      # 自动修复
npm run format        # Prettier 格式化
npm run format:check  # 只检查不修改
```

定位是**抓真问题，不管排版**：格式交给 Prettier，ESLint 只保留能抓 bug 的规则
（`no-floating-promises` 漏 await、`no-unused-vars` 死代码、Vue 状态误用等）。
这样存量项目不会一上来报几千条风格警告，最后所有人都学会加 `eslint-disable`。

## 📱 窄屏适配

桌面端的表格在手机上塞不下（商品页 11 列，390px 屏幕只能看到不到 2 列，
文字还被截断）。`components/ResponsiveList.vue` 在 ≤640px 时把表格换成卡片：

```vue
<ResponsiveList :items="list" :fields="cardFields" :loading="loading">
  <el-table>…</el-table>                    <!-- 宽屏走这里 -->
  <template #actions="{ row }">…</template> <!-- 卡片底部的操作按钮 -->
</ResponsiveList>
```

`fields` 里给每个字段声明标签、取值方式，并标出哪个是主字段（卡片标题）、
哪个是状态徽标。已应用：商品、客户、供应商、销售订单、采购订单、实时库存。

> 组件列表页（分类、权限管理）和流水页仍是表格 —— 它们列少，
> 横向滚动可以接受，没有做卡片化。

## 📦 构建产物

前端按需引入 Element Plus（`unplugin-vue-components`），并把大依赖拆成按需 chunk：

| 资源 | 体积（raw / gzip） | 加载时机 |
| --- | --- | --- |
| 入口 `index.js` | 99.2 KB / 37.7 KB | 首屏 |
| `vendor-vue` | 182.7 KB / 67.1 KB | 首屏（长期缓存） |
| 入口 CSS（含中文字体分片声明） | 290.7 KB / 107.6 KB | 首屏 |
| `MainLayout` | 42.1 KB / 14.6 KB | 登录后 |
| AI 面板 | 37.5 KB / 约 12 KB | 独立异步 chunk |
| AI Markdown（marked + DOMPurify） | 73.0 KB / 24.3 KB | 第一次对话时 |
| ECharts | 523.9 KB / 175.9 KB | 看板页懒加载 |

- **中文字体**：改用 `unicode-range` 分片后，浏览器只下载页面实际用到的子集。
  实测 UI 共 843 个汉字，400+600 两个字重合计约 **1.2 MB**（原来 3 个字重约 3.5 MB）。
  代价是 CSS 里多了约 64 KB gzip 的 `@font-face` 声明，但省掉 2.3 MB 字体流量。
- **AI 面板**不再打进 MainLayout：`marked`/`DOMPurify` 只在第一次渲染 AI 消息时加载。
- **vendor 拆分**只针对 echarts / markdown / vue 这类明确的共享大依赖；Element Plus 交给
  Rollup 按路由自动拆，避免入口 preload 一个 800 KB 的全量包。

侧边栏图标原先用 `import * as Icons` 动态取值，打包器无法 tree-shaking，
把约 300 个图标全打进了包里。改成显式映射表 `layout/menu-icons.ts`。

> ⚠️ 在「系统管理 → 权限管理」给菜单选新图标时，必须把该图标加进
> `layout/menu-icons.ts`，否则菜单不显示图标（不报错，只是空白）。

完整优化方法与压测数据见 [docs/性能优化报告.md](docs/性能优化报告.md)。

## 🔒 安全须知

| 配置项                      | 说明                                                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `JWT_SECRET`                | **必填**。启动时强校验：空值 / `.env.example` 占位串 / 长度 < 32 一律拒绝启动。生成：`openssl rand -hex 32`        |
| `CORS_ORIGINS`              | 允许的前端来源（逗号分隔）。默认仅放行 `localhost:5173`，**禁止填 `*`**                                            |
| `TRUST_PROXY`               | 部署在 nginx 后方时设为 `1`，限流才能按真实客户端 IP 统计。无反代时保持 `0`，否则可伪造 `X-Forwarded-For` 绕过限流 |
| `AI_ALLOWED_HOSTS`          | AI 服务商域名白名单。留空表示不限制（仍会拦截 http 与内网地址）                                                    |
| `AI_ALLOW_INSECURE_BASEURL` | 使用内网自建模型（Ollama 等）时设为 `1`，**会关闭 AI 接口地址的 SSRF 防护**                                        |
| `AI_KEY_ENC_SECRET`         | 加密 `ai_config.api_key` 的密钥。留空则从 `JWT_SECRET` 派生。轮换后需重新保存一次 AI 配置                          |
| `AI_CHAT_RATE_LIMIT`        | AI 对话单独限流（次/分·IP，默认 20）。全局 300 次/分对 LLM 过于宽松                                                |
| `AI_LLM_MAX_ATTEMPTS`       | 上游模型调用最大尝试次数（含首次，默认 3）。仅对 429/5xx/超时/网络错误重试，并尊重 `Retry-After`                   |
| `AI_DAILY_TOKEN_BUDGET`     | 每租户每日 token 预算（输入+输出），`0` 表示不限制。超限后新对话返回 40048                                         |

已内置的防护：

- 全局限流（默认 300 次/分·IP），登录接口单独收紧为 8 次/分·IP，AI 对话默认 20 次/分·IP
- AI 用量按租户按天落库（`ai_usage_daily`），可配置日预算；同一用户同时只允许一条进行中的对话
- helmet 安全响应头；生产环境启用 CSP，关闭 `X-Powered-By`
- Swagger 仅在非生产环境暴露
- 上传白名单仅位图格式（**不含 svg**），`/uploads` 强制 `Content-Disposition: attachment`
- AI 接口地址出站校验：强制 https、拦截环回/私有/链路本地/云元数据地址，
  并对域名做 DNS 解析后二次校验（校验结果缓存 5 分钟）
- AI 上游失败自动重试（指数退避 + 抖动），客户端断开时取消上游请求
- `ai_config.api_key` 以 AES-256-GCM 加密落库
- JWT 可吊销：改密码 / 管理员重置密码 / 停用账号后，已签发 token 在 5 秒内失效

## 🚢 生产部署

完整步骤与上线检查清单见 [`docs/部署指南.md`](docs/部署指南.md)，这里只列两种形态：

**A. 传统部署（Node + PM2 + nginx）**

```bash
cp .env.example server/.env    # 必改 JWT_SECRET / DB_PASSWORD / AI_KEY_ENC_SECRET
npm ci && npm run build
npm run db:init:prod           # 只建权限 + 一个租户 + 一个管理员（需 SEED_* 变量）
NODE_ENV=production pm2 start ecosystem.config.js
```

**B. 容器部署（MySQL + API + nginx 一次拉起）**

```bash
docker compose build
# 镜像内没有源码依赖的 ts-node 路径，迁移/初始化都用编译产物执行
docker compose run --rm api npx typeorm migration:run -d dist/database/data-source.js
docker compose run --rm -e SEED_COMPANY_CODE=ACME -e SEED_COMPANY_NAME=Acme科技 \
  -e SEED_ADMIN_USERNAME=admin -e SEED_ADMIN_PASSWORD='强密码' \
  api node dist/seed/seed-runner.js --production
docker compose up -d
```

- 探针：`GET /api/health`（存活）、`GET /api/ready`（就绪，含数据库探活）
- `NODE_ENV=production` 时 Swagger 不暴露、CSP 生效；收到 SIGTERM 会优雅停机
- 5xx 与 >1s 的慢请求会带 `X-Request-Id` 写入日志，便于与前端报错对齐
- nginx 必须为 SSE 关闭响应缓冲（`proxy_buffering off`，仓库内 `web/deploy/nginx.conf` 已配置）
- `.env` 权限应为 `600`（含数据库口令与 JWT 密钥）

> 限流、读缓存、行数计数器是**进程内**实现：单实例或 PM2 单进程最稳妥；
> 多进程/多副本会各算各的（限流可被绕过、缓存不一致），需要先接 Redis（见「扩展路径」）。

## 📈 扩展路径（架构预留）

- **Redis 升级**：限流（@nestjs/throttler）、权限缓存、看板缓存均为进程内存实现，单实例最稳妥；PM2 cluster / 多副本会各算各的（限流可被绕过、缓存不一致）。需要跨进程一致时，把 throttler store 与各 `TtlCache` 换成 Redis 即可，业务代码零改动
- **多仓库/批次**：`inventory` 表加 `warehouse_id`/`batch_no` 维度即可扩展
- **退货回冲**：新增退货单类型，复用 `InventoryService.movement`（type 扩展 `return`）

## ⚠️ 已知范围

- 已入库/出库订单锁定不可编辑（避免复杂回冲）；取消仅限草稿/已确认
- 商品/供应商/客户删除采用停用（`status=0`）软删除，被业务引用的实体禁止物理删除
- 初始化脚本幂等：已存在种子数据时自动跳过
