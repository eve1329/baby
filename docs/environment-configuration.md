# 环境配置说明

这次改造把 API 和 Mobile 的环境配置统一到了仓库内的 `config/environments/`
目录，目标是做到：

- `dev / staging / production` 三套环境可切换
- 切换环境时不需要改 TS 源码
- 本地开发默认仍然沿用当前 MVP 的本地地址

## 目录结构

- `config/environments/dev.env`
- `config/environments/staging.env`
- `config/environments/production.env`
- `config/environments/*.local.env`

其中：

- `*.env` 是仓库内的基础模板
- `*.local.env` 是本机覆盖文件，已加入 `.gitignore`

## 变量优先级

命令执行时按下面顺序合并配置：

1. `config/environments/<env>.env`
2. `config/environments/<env>.local.env`
3. 当前 shell 里已经存在的环境变量

也就是说：

- 仓库里有一份稳定的默认配置
- 每台机器可以用 `*.local.env` 放真实地址和 secret
- 临时调试时可以直接在命令前覆写单个变量

## 支持的环境名

- `dev`
- `staging`
- `production`

默认环境是 `dev`。

## 本地开发

本地开发不需要改任何源码，但第一次启动 API 前需要先初始化数据库：

```bash
npm run api:db:init
npm run dev:api
npm run start
npm run mobile:ios
# 或
npm run mobile:android
```

`dev` 默认值仍然是：

- API 监听 `0.0.0.0:3110`
- iOS 客户端访问 `http://127.0.0.1:3110`
- Android 模拟器访问 `http://10.0.2.2:3110`
- WebSocket 也分别走对应的 `ws://...:3110`
- PostgreSQL 默认仍是 `postgresql://postgres:postgres@127.0.0.1:54329/baby`

如果本地库已经初始化过，后续通常只需要：

```bash
npm run api:db:migrate
npm run dev:api
```

## AMap Reverse Geocode

- Mobile 不会接收 AMap Web service key，也不会把 key 写进 runtime config。
- 只在 API 侧设置 `AMAP_WEB_SERVICE_KEY`。
- 本地开发时，仓库提交的 `dev.env` 保持空值；真实 key 放到
  `config/environments/dev.local.env`。
- 当前功能只为最新一条伴侣共享位置补充格式化地址。

## 切换到 staging / production

切环境只需要改 `APP_ENV`，不需要改代码：

```bash
APP_ENV=staging npm run dev:api
APP_ENV=staging npm run start
APP_ENV=staging npm run mobile:ios
```

如果是第一次初始化 staging 数据库，先执行：

```bash
APP_ENV=staging npm run api:db:init
```

如果是已有环境升级 schema，执行：

```bash
APP_ENV=staging npm run api:db:migrate
```

生产环境同理：

```bash
APP_ENV=production npm run api:db:migrate
APP_ENV=production npm run api:start
APP_ENV=production npm run mobile:build
```

如果真实地址或密钥不想写进仓库，创建本机覆盖文件即可：

- `config/environments/staging.local.env`
- `config/environments/production.local.env`

示例：

```env
AUTH_TOKEN_SECRET=replace-with-real-secret
DATABASE_URL=postgresql://baby:real-database-password@db.internal:5432/baby_staging
MOBILE_API_BASE_URL_IOS=https://staging-api.your-real-domain.com
MOBILE_API_BASE_URL_ANDROID=https://staging-api.your-real-domain.com
MOBILE_WS_BASE_URL_IOS=wss://staging-api.your-real-domain.com
MOBILE_WS_BASE_URL_ANDROID=wss://staging-api.your-real-domain.com
```

## 命令行为

### API

`@baby/api` 的 `dev / start / test` 命令会先加载环境文件，再启动对应命令。

数据库相关命令也会先加载环境文件：

- `api:db:init`
- `api:db:migrate`
- `api:db:status`

### Mobile

`@baby/mobile` 的 `start / ios / android / build / test / lint / typecheck`
命令会先根据 `APP_ENV` 生成运行时配置文件，再执行原命令。

这样移动端读取的是统一配置，而不是源码里的硬编码地址。

如果直接从 Xcode 或 `xcodebuild` 走 iOS 构建，Bundle 阶段现在也会先生成
`apps/mobile/src/config/runtime.generated.ts`，避免命令行路径和 Xcode 路径拿到不同的配置。

直接从 Xcode 构建时，推荐把本机默认环境写进：

- `apps/mobile/ios/.xcode.env.local`

例如：

```bash
export NODE_BINARY=/absolute/path/to/node
export APP_ENV=staging
```

其中：

- `NODE_BINARY` 用来告诉 Xcode script phase 该用哪个 Node
- `APP_ENV` 用来决定这次 iOS 构建生成哪套移动端 runtime 配置

如果只是临时从命令行打包，也可以直接在 `xcodebuild` 前覆盖：

```bash
APP_ENV=production xcodebuild ...
```

## 生产保护

API 在 `staging` 和 `production` 下启动时会检查 `AUTH_TOKEN_SECRET`：

- 不允许继续使用 `baby-local-auth-secret`
- 不允许继续使用仓库模板里的占位 secret

这样可以避免把本地默认密钥带进非开发环境。

## 部署预检

上线或 staging 演练前先运行：

```bash
APP_ENV=production npm run deploy:check
```

这个命令会复用 `config/environments/` 的加载顺序，并拒绝以下非 dev 风险配置：

- 仍使用仓库模板里的 auth secret 或 AMap key
- `DATABASE_URL` 仍使用默认或占位数据库密码
- `DATABASE_URL` 指向 `127.0.0.1`、`localhost`、`0.0.0.0` 或 `::1`
- mobile API URL 不是 `https://`
- mobile WebSocket URL 不是 `wss://`
- mobile URL 仍使用 `example.com`、`.example`、`.invalid` 或 `.test` 等保留占位域名

完整部署骨架见：

- [部署骨架说明](../deploy/README.md)

## 数据库初始化顺序

API 现在不会在启动时自动建表。

推荐顺序是：

1. 先确认 `DATABASE_URL` 指向正确环境
2. 执行 `api:db:init` 或 `api:db:migrate`
3. 再执行 `dev:api` 或 `api:start`

更完整的数据库说明见：

- [数据库 Migration 说明](database-migrations.md)

## 相关文件

- `scripts/env-utils.mjs`
- `scripts/run-api-with-env.mjs`
- `scripts/run-api-migration.mjs`
- `scripts/run-mobile-command.mjs`
- `scripts/generate-mobile-runtime-config.mjs`
- `scripts/run-mobile-xcode-bundle.mjs`
- `apps/mobile/src/config/runtime.ts`
- `apps/api/src/config.ts`
- `apps/api/src/database/migrations.ts`
- `apps/api/migrations/0001_initial_schema.sql`
- `deploy/README.md`
- `deploy/docker-compose.example.yml`
