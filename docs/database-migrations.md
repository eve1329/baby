# 数据库 Migration 说明

这次改造把 API 的数据库 schema 管理从“应用启动时隐式建表”改成了“显式 migration 管理”。

目标是解决几个 MVP 阶段遗留的问题：

- schema 变更历史不可追踪
- 新环境初始化依赖应用启动副作用
- staging / production 升级缺少明确步骤
- 后续变更无法形成稳定的发布顺序

## 当前方案

这次没有引入 ORM，也没有重写现有数据访问层，而是增加了一套最小 migration 运行时：

- migration 文件目录：`apps/api/migrations/`
- migration 记录表：`schema_migrations`
- migration 执行入口：`apps/api/src/database/cli.ts`
- migration 运行时：`apps/api/src/database/migrations.ts`

设计原则：

- migration 文件使用纯 SQL，便于直接审查和调试
- 版本按文件名前缀排序，例如 `0001_initial_schema.sql`
- 应用启动时只检查“数据库是否已经迁移完成”，不再自动建表
- 初始 migration 兼容旧的本地 / staging / production 数据库基线录入

## 当前 migration

当前仓库已有：

- `0001_initial_schema.sql`

它覆盖了当前 API 所依赖的全部业务表和索引：

- `users`
- `devices`
- `sessions`
- `pairings`
- `pairing_members`
- `pairing_invitations`
- `sharing_consents`
- `location_points`

`schema_migrations` 由 migration runner 在执行前自动确保存在，用来记录每个 SQL migration 是否已经应用。

## 命令

建议优先使用仓库根目录命令：

```bash
npm run api:db:init
npm run api:db:migrate
npm run api:db:status
```

如果只想在 `@baby/api` workspace 内执行，也可以用：

```bash
npm run db:init --workspace @baby/api
npm run db:migrate --workspace @baby/api
npm run db:status --workspace @baby/api
```

含义：

- `api:db:init`
  - 用于新环境第一次初始化数据库
  - 会走 migration CLI 的 `init` 路径，并执行全部未应用 migration
- `api:db:migrate`
  - 用于已有环境执行后续 schema 升级
  - 会走 migration CLI 的 `migrate` 路径，并执行全部未应用 migration
- `api:db:status`
  - 查看已执行和待执行 migration

## 本地开发流程

第一次在本机拉起 API 时，先确保 PostgreSQL 可访问，然后执行：

```bash
npm run api:db:init
npm run dev:api
```

如果数据库已经初始化过，后续通常只需要：

```bash
npm run api:db:migrate
npm run dev:api
```

如果直接启动 API 而没有先跑 migration，应用会在启动期失败，并提示你先执行 migration 命令。

## 旧环境升级

这次改造考虑了一个现实场景：

- 某些旧环境已经通过旧版 API 的 `CREATE TABLE IF NOT EXISTS` 建过表
- 但数据库里还没有 `schema_migrations`

这种情况下，不需要手工删库重建。直接执行：

```bash
npm run api:db:migrate
```

当前的 `0001_initial_schema.sql` 会：

- 对已经存在的表和索引保持幂等
- 补齐 `schema_migrations`
- 把当前 schema 基线记录为 `0001_initial_schema`

这让旧环境可以显式进入 migration 体系。

注意：

- 这个兼容路径假设旧库结构与当前 MVP schema 基本一致
- 如果某个环境已经被手工改过表结构，仍然可能需要人工检查后再迁移

## staging / production 推荐顺序

发布时建议明确分成两步：

```bash
APP_ENV=staging npm run api:db:migrate
APP_ENV=staging npm run api:start
```

生产环境同理：

```bash
APP_ENV=production npm run api:db:migrate
APP_ENV=production npm run api:start
```

不要再依赖“先启动 API，让它顺手建表”这条旧路径。

## 新增 migration 的约定

后续 schema 变更按下面方式增加：

1. 在 `apps/api/migrations/` 新增下一个顺序号的 SQL 文件
2. 文件名使用 `NNNN_description.sql`
3. SQL 只写一次性的升级步骤
4. 本地先执行 `npm run api:db:migrate`
5. 再启动或测试 API

示例：

```text
apps/api/migrations/0002_add_device_push_token.sql
```

建议：

- 保持 migration 只做 schema / 数据迁移相关工作
- 不要把应用业务逻辑塞进 migration
- 已经执行过的 migration 文件不要随意改内容

## 验证方式

最小验证顺序：

```bash
npm run api:db:status
npm run api:db:migrate
npm run dev:api
```

如果要验证测试链路，确保测试数据库可访问后再运行：

```bash
npm run test --workspace @baby/api
```

## 当前未覆盖的风险

这次只建立了最小 migration 体系，下面这些仍然是后续工作：

- 没有做 down migration / 自动回滚
- 没有接入 CI 自动拉起测试数据库
- 没有做数据库备份与恢复流程
- 没有覆盖已经人工漂移过的历史数据库修复脚本
