# EquipHire Management (EHM)

**A rental management platform for heavy equipment in mining and earthworks** — customer onboarding, contract clause snapshots, dispatch, on-site hour/volume capture, settlement preview, finance review, receivables and invoicing, all on one data model.

面向矿山与土石方场景的机械装备租赁业务中台：客户准入 → 合同条款快照 → 一单多设备派机 → 进场验收 → 工时/方量采集 → 结算预演算 → 财务复核 → 应收核销 → 发票对接。

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![NestJS](https://img.shields.io/badge/backend-NestJS%2010-e0234e)](https://nestjs.com)
[![Vue 3](https://img.shields.io/badge/frontend-Vue%203%20%2B%20Element%20Plus-42b883)](https://vuejs.org)
[![MySQL](https://img.shields.io/badge/database-MySQL%208-00758f)](https://www.mysql.com)
[![TypeScript](https://img.shields.io/badge/language-TypeScript%205-3178c6)](https://www.typescriptlang.org)

> Everything in this repository is demo data. No real customer, contract or price information is included.

---

## 这个项目解决什么问题 / What problem it solves

设备租赁看起来只是"把机器租出去按天收钱"，真正难的是**同一台设备在不同客户、不同工地、不同计租方式下的钱货一致**：

- 合同签完又改条款，历史订单的结算不能跟着变 → **签约即冻结条款快照**，后续计算只读快照，不回查模板。
- 押金退还、退场验收、维修扣款、折扣减免……每种单据流程都不一样 → **类型字典 + 流程引擎**驱动，新增单据类型不发版。
- 客户、司机、调度、财务各说各的工时 → **以设备为最小计量单位**，一单多设备逐台填报、逐台结算。
- 矿山现场常年弱网 → 移动端**离线落本机、来电恢复、批量补传**。

The hard part of equipment rental is not billing; it is keeping **money, machines and meters consistent** across contract changes, multiple units per order, and offline job sites. This project encodes those rules as data, not as hard-coded pages.

---

## 系统界面 / Screenshots

Industrial yellow-black theme (a tech blue-green theme ships too).

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/readme/admin-02-dashboard.png" alt="Dashboard" /></td>
    <td width="50%"><img src="docs/screenshots/readme/admin-07-order-detail.png" alt="Order detail" /></td>
  </tr>
  <tr>
    <td align="center">工作台：在租规模、设备状态、应收与证照预警</td>
    <td align="center">租赁订单：一单多设备按行计价、条款快照、九态流转</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/readme/admin-04-equipments.png" alt="Equipment ledger" /></td>
    <td width="50%"><img src="docs/screenshots/readme/admin-08-settlements.png" alt="Settlement review" /></td>
  </tr>
  <tr>
    <td align="center">设备台账：类型字典、自有与转租分离、证照与读数</td>
    <td align="center">结算复核：预演算 → 财务复核调整 → 生成应收</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/readme/admin-10-designer.png" alt="Flow designer" /></td>
    <td width="50%"><img src="docs/screenshots/readme/admin-01-login.png" alt="Login" /></td>
  </tr>
  <tr>
    <td align="center">流程设计器：拖拽编排、条件分支、并行会签与发布校验</td>
    <td align="center">登录页：员工与客户共用入口，权限由后端下发</td>
  </tr>
</table>

<table>
  <tr>
    <td width="25%"><img src="docs/screenshots/readme/mobile-02-staff-home.png" alt="Staff home" /></td>
    <td width="25%"><img src="docs/screenshots/readme/mobile-04-staff-submit.png" alt="Submit request" /></td>
    <td width="25%"><img src="docs/screenshots/readme/mobile-05-staff-worklog.png" alt="Worklog" /></td>
    <td width="25%"><img src="docs/screenshots/readme/mobile-07-customer-home.png" alt="Customer home" /></td>
  </tr>
  <tr>
    <td align="center">业务员工作台</td>
    <td align="center">按单据类型提单，自动进入对应流程</td>
    <td align="center">工时与方量填报，弱网落地本机</td>
    <td align="center">客户工作台</td>
  </tr>
</table>

---

## 核心设计 / Design highlights

| 设计 | 说明 | Why it matters |
|---|---|---|
| 条款快照 | 订单签约时冻结条款、价格政策、来源档案指纹；后续计算只读快照 | 改模板、调价不会污染历史订单 |
| 类型字典 + 流程引擎 | 16 类单据共用一套引擎；拖拽设计器支持条件分支、并行会签/汇聚、子流程、超时 | 新增单据类型不改代码 |
| 状态不可发明 | 状态取值固定九态，设计器只能组合节点 | 报表、权限、对账口径全局一致 |
| 一单多设备 | 订单行级计价，附加服务（操作手/运输/柴油/备件）独立成行 | 逐台出勤、逐台结算 |
| 计租方式 | 年租 / 月租 / 日租 / 台班 / 工时 / 方量 | 同一批设备可混租 |
| 字段级权限 | 成本价、租入价按角色掩码，导出、接口、报表同口径裁剪 | 无权限者拿不到敏感字段 |
| 弱网优先 | 移动端离线队列、冲突检测、断电恢复 | 矿山现场可用 |

## 技术栈 / Tech stack

| 层 | 选型 |
|---|---|
| 语言 | TypeScript 5（`strict`） |
| 后端 | NestJS 10 + Prisma 5 |
| 数据库 / 缓存 | MySQL 8（utf8mb4）+ Redis 7 |
| 对象存储 | MinIO（S3 兼容） |
| Web 后台 | Vue 3 + Vite + Element Plus + Pinia |
| 移动端 | uni-app（Vue 3 语法），编译为 H5 与微信小程序 |
| 流程图 / 图表 | LogicFlow 2 + ECharts 5 |
| 测试 | Vitest（后端与共享包） |
| 工程 | pnpm workspace（monorepo）+ Docker Compose |

计价计算、状态机迁移判定、权限判定三类纯逻辑放在 `packages/shared`，前后端共用同一份实现，不允许后端另写一份。

## 快速开始 / Quick start

### 方式一：Docker Compose（推荐）

```bash
git clone https://github.com/oszlan/ehm-public.git
cd ehm-public
cp deploy/.env.example deploy/.env      # 修改数据库/Redis/MinIO 口令与 JWT_SECRET
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
```

启动完成后：

- Web 后台：<http://localhost/admin/>
- 移动端 H5：<http://localhost/m/>
- 健康检查：<http://localhost/api/v1/health>
- 接口文档：<http://localhost/docs>（`SWAGGER_ENABLED=true` 时开放）

首次启动如需演示数据，把 `SEED_ON_BOOT=true` 打开一次灌入种子，然后务必改回 `false`。

### 方式二：本地开发

前置：Node 20+、pnpm 8+、MySQL 8、Redis 7（可选，未配置时退化为内存模式）。

```bash
pnpm install
cp apps/api/.env.example apps/api/.env      # 模板已含全部变量，按注释改 DATABASE_URL、JWT_SECRET、INITIAL_PASSWORD
pnpm --filter api prisma:generate
pnpm --filter api prisma:migrate
pnpm -r build                               # 必须：packages/shared 是构建产物，api 依赖它
pnpm --filter api seed                      # 基础数据 + 演示数据
node apps/api/dist/main.js                  # http://localhost:3000
```

> `NODE_ENV=production` 时后端会做启动前置校验：`JWT_SECRET`（≥32 位）、`DATABASE_URL`、`CORS_ORIGINS`、`APP_VERSION` 缺一即拒绝启动，请按 `apps/api/.env.example` 补齐，不要沿用模板里的占位值。

也可以直接用根目录脚本：`pnpm bootstrap`（安装 + Prisma Client + 全量构建）、`pnpm migrate`、`pnpm seed`、`pnpm start`。

前端要改界面时另起开发服务器：`pnpm --filter admin dev`（5173）、`pnpm --filter mobile dev:h5`（5174）。

预置账号：`admin`、`sales01`、`sales02`、`pm01`、`ops01`、`finance01`、`gm01`，初始口令由 `INITIAL_PASSWORD` 指定，**首次登录强制改密**。客户侧用短信验证码登录，开发环境设 `SMS_DEV_CODE=true` 时验证码会直接返回。

## 目录结构 / Layout

```text
apps/
  api/        NestJS 后端（REST /api/v1，Swagger，Prisma 迁移与种子）
  admin/      Vue 3 Web 后台
  mobile/     uni-app 移动端（H5 + 微信小程序）
  launcher/   Electron 桌面启动器（可选）
packages/
  shared/     共享类型、枚举、计价与状态机纯函数
deploy/       Docker Compose、Dockerfile、Nginx、环境变量模板
docs/         仅保留界面截图
```

## 测试 / Tests

```bash
pnpm -r typecheck
pnpm -r test          # api 117 例 + shared 88 例
pnpm -r build
```

## 说明 / Notes

- 项目面向单一行业深度定制，不做多行业泛化；数据库层以租约为核心对象，不是通用 CRM。
- 手机号、企业名、设备编号、合同金额全部为虚构演示数据。
- 微信小程序发布需要企业主体与审核，本仓库默认提供 H5 入口。

## 许可 / License

- 代码以 **AGPL-3.0-only** 发布，全文见 [LICENSE](LICENSE)，署名与免责声明见 [NOTICE](NOTICE)。
- [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) 列出第三方依赖许可分类。
- 商标与项目名称（EquipHire Management、EHM）不在开源授权范围内。
- 闭源分发、SaaS 商用、OEM 贴牌等场景可另行洽谈商业授权。
- 如果你基于本项目做二次开发，欢迎在 issue 里留个链接，我会加进 README 的生态列表。
