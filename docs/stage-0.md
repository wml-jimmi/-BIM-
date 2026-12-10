# 阶段 0 架构

## 目录

- apps/web 是 Vue、TypeScript、Vite 工作台。
- apps/api 是 NestJS API，包含项目读取、数据库健康检查和外部接口样例入口。
- database 存放 Prisma 数据模型、SQL 迁移、可重复导入的 fixtures 和 seed。
- scripts 存放项目专用 PostgreSQL 启动和端到端验证命令。

## 核心数据关联

```mermaid
erDiagram
    PROJECT ||--o{ AREA : 包含
    AREA ||--o{ DELIVERABLE_VERSION : 提交范围
    AREA ||--o{ MODEL_VERSION : 建模范围
    DELIVERABLE_VERSION ||--o{ DELIVERABLE_MODEL : 引用
    MODEL_VERSION ||--o{ DELIVERABLE_MODEL : 被引用
    MODEL_VERSION ||--o{ MODEL_COMPONENT : 包含
    PROJECT ||--o{ MATERIAL_BATCH : 归属
    MATERIAL ||--o{ MATERIAL_BATCH : 分批
```

成果版本与模型版本分别维护。关联表约束两者归到同一区域，构件编码在模型版本内唯一。物料批次按项目、物料、批次编号识别。到货量采用十进制定点数。阶段 0 的到货数量仅用于演示关联，阶段 4 再引入出入库流水与现场未耗余量。

前端通过 Vite 的同源代理请求 /api/v1，NestJS 通过 Prisma 读取 PostgreSQL。健康检查实际执行 SELECT 1。项目详情返回嵌套的成果、模型与构件，以及项目关联的物料批次。演示样例用 seed 写入数据库，页面的正式读取入口也使用这套 API。

## REST 入口

| 请求 | 用途 |
|---|---|
| GET /api/v1/health | PostgreSQL 连通性，异常时返回 503 |
| GET /api/v1/projects | 项目列表、区域及批次数量 |
| GET /api/v1/projects/:code | 项目详情及核心关联，未知项目返回 404 |
| GET /api/v1/integrations | BIM、施工、采购仓储三种适配入口 |
| GET /api/v1/integrations/:kind/preview/:projectCode | 读取本地样例，kind 支持 bim、construction、procurement |

外部入口共用 IntegrationAdapter，使将来的外部实现可在模块内接入。当前返回明确的 mock 标记。样例只绑定已导入的演示项目。运行环境使用本机环回地址，阶段 0 仅实现读取 API。项目写入与访问控制按后续阶段开发。

## 阶段 0 实测记录

2026-11-26 在目标目录使用 Node.js 24.15.0 和本机 PostgreSQL 17.12 完成验证。迁移成功，连续两次运行 seed:demo 后项目列表仍只有一条 CW-DEMO-01。项目详情显示南立面 A-01、V1 已退回、V2 已发布、两版关联构件和 B01 批次到货 48 块。三种外部样例 API 均返回 mock，未知项目返回 404。

Vue 与 NestJS 构建通过。使用 Edge 实测页面加载、数据库连接状态、成果状态、批次数量、样例打开与关闭，以及 390 像素下无横向页面溢出。详细可复验命令见 README。
