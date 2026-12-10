# 幕墙深化设计管理平台

平台按项目与区域管理 BIM 模型、设计成果审批、施工进度、物料与现场反馈。日常测试从「项目总览」选择项目，再从「系统整体流程」进入各业务环节。

[打开项目工作台](http://127.0.0.1:5173/workspace) · [BIM 模型工作台与试算](docs/bim-workbench.md) · [IFC 楼层与剖切](docs/ifc-floor-preview.md) · [阶段 3 IFC 三维与施工反馈](docs/stage-3.md) · [阶段 2 BIM 与流程验收](docs/stage-2.md) · [阶段 1 基础数据](docs/stage-1.md)

## 当前版本

V7.0.0。查看 [平台版本与回溯](docs/platform-versions.md) 和 [智慧大屏数据来源与本地模拟接口](docs/smart-dashboard-integrations.md)。

## Windows 本地启动

已有环境时，双击本目录的 [启动平台.cmd](启动平台.cmd)。启动器检查本机 PostgreSQL、后端及网页，启动缺少的进程，然后打开 [项目总览](http://127.0.0.1:5173/workspace)。再次运行会复用已在运行的服务。启动日志位于 `.local/startup`。

从项目总览的「项目业务入口」打开 [系统整体流程](http://127.0.0.1:5173/workflow-map)，选定项目与区域后，可点击流程节点进入测试页面。

需要 Node.js 22.12 或更新版本、npm。以下命令用 PowerShell 在本目录执行。便携 PostgreSQL 适用于本机开发，监听 127.0.0.1，数据库文件默认保存在 %LOCALAPPDATA%\CurtainDesignPlatform\data-55432。该路径可通过 CURTAIN_PG_HOME 配置。已有 PostgreSQL 可自行创建开发库并配置 DATABASE_URL，使用已有服务时跳过 db:local。

首次准备：

```powershell
npm.cmd ci
Copy-Item -LiteralPath .env.example -Destination .env
npm.cmd run db:generate
```

终端一，启动项目专用 PostgreSQL，看到 PostgreSQL ready 后保持窗口运行：

```powershell
npm.cmd run db:local
```

终端二，首次迁移数据库、导入样例，并启动前后端：

```powershell
npm.cmd run db:migrate
npm.cmd run seed:demo
node.exe --env-file-if-exists=.env scripts/bootstrap-access.mjs --demo
npm.cmd run dev
```

需要手动启动时，先在终端一运行 `npm.cmd run db:local`，再在终端二运行 `npm.cmd run dev`。终端内按 Ctrl+C 停止。已有数据会保留。数据库配置和启动端口见 `.env.example`。

## 完整平台验收

登录、账号角色、流程配置及物料和施工业务的验收入口见 [完整平台验收](docs/full-delivery.md)。数据表、提交弹窗和编号规则见 [业务单据和流程图](docs/document-workspace.md)。

## 从哪里看

- 前端 [项目工作台](http://127.0.0.1:5173)
- 后端 [数据库健康检查](http://127.0.0.1:3100/api/v1/health)
- 后端 [演示项目详情](http://127.0.0.1:3100/api/v1/projects/CW-DEMO-01)
- 数据结构与接口见 [阶段 0 架构](docs/stage-0.md)
- 当前操作见 [阶段 1 项目与区域](docs/stage-1.md)
- 七个模块的使用入口见 [模块工作区](docs/module-workbench.md)
- 物料模块见 [设计算量与采购需求](docs/material-demand.md)

## 验证

服务运行后，在另一个终端执行：

```powershell
npm.cmd run build
npm.cmd run verify:stage0
npm.cmd run verify:stage0 -- --browser
```

最后一条需要本机 Microsoft Edge。可设置 VERIFY_BROWSER_CHANNEL 为 chrome 后使用本机 Chrome。浏览器验证截图写入 .local。seed:demo 可重复运行，已存在的记录会保留，不会重复插入。开发服务仅供本机演示。




