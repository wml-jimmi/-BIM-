# 模型直接导入与 RVT 转换

入口为「项目与区域 → BIM 模型管理 → 导入与转换」。

| 格式 | 操作与结果 |
| --- | --- |
| IFC | 直接上传，解析完成后打开现有三维工作台。 |
| IFCZIP | 直接上传标准 .ifczip。包内应有一份位于根目录的 STEP .ifc，不必在客户端解压。下载原文件会得到上传的压缩包。 |
| RVT | 上传原件后可启动本地转换，或经确认提交 Autodesk。后台生成 IFC、建立新模型版本，再由导入页面打开原有三维工作台。 |

RVT 原件和 IFC 预览分开保留。可按专业、阶段和模型版本回查。转换由服务端队列处理，切换页面或关闭浏览器后也会继续。历史「已收件」记录可以在列表中启动转换。插件或云服务尚未可用时，原件仍可归档，并可补交同一原件导出的 IFC。

## 服务端转换配置

选用以下任一方案。部署更改后重启 API。

- **本地转换器**。在服务端设置 `RVT_LOCAL_CONVERTER_EXE` 为已授权且能将 Revit 2020 RVT 转换为 IFC 的 Windows 可执行程序的绝对路径。平台会使用两个独立参数调用它，即输入 RVT 路径和输出 IFC 路径。转换器应读取任务目录中的 RVT 副本、把 IFC 写到指定位置并返回正确退出码。这是对接约定，配置项需要实际可用的转换程序。
- **Autodesk APS**。在服务端设置 `APS_RVT_ENABLED=true`、`APS_CLIENT_ID`、`APS_CLIENT_SECRET` 和 `APS_RVT_BUCKET`。现有适配使用该应用拥有的美国区 OSS 存储桶。文件上传者须勾选本项目允许向 Autodesk 发送该原件，才能在上传后自动转换。APS 默认 IFC 输出及属性覆盖需用对应版本的实模验收。

RVT 单文件上限为 300 MiB（314,572,800 字节），生成或补交的 IFC 上限为 300 MiB。独立 IFC、IFCZIP 上传和 IFCZIP 解压后的 IFC 上限为 16 MiB，仍受预览几何预算约束。一般交付 ZIP、视频、报告以及其他专有 BIM 格式需要各自的导入或转换入口。当前 RVT 流程按单份模型处理，链接模型的多专业合并另需校验配置和坐标。

## Autodesk 上传和失败记录

服务端逐块读取已收件的 RVT，每片 16 MiB，最后一片按剩余大小读取。网络中断、限流或服务端临时错误只重发当前分片，分片最多尝试三次。超时从首次领取任务时开始计时，适用于同批原件逐份处理。签名地址返回 403 时，以同一上传会话重新获取该分片地址。全部成功后先由 Autodesk 合并原件，再提交 IFC 转换任务。[Autodesk 分片上传说明](https://aps.autodesk.com/blog/data-management-oss-object-storage-service-migrating-direct-s3-approach)

转换记录区分 Autodesk 上传、云转换、IFC 回传超限和三维解析。收到 IFC 大小元数据或未压缩下载长度且超过 300 MiB 时立即终止。未知总大小时，在下载跨过上限后终止并记录已经读取到的字节数下限。每条收件记录保留最近一次 IFC 超限测量，重试或补交成功后仍可回查。[Autodesk IFC 下载地址接口](https://aps.autodesk.com/en/docs/model-derivative/v2/reference/http/urn-manifest-derivativeUrn-signedcookies-GET/)

此版数据库需执行 `npm run db:migrate`，并重新生成 Prisma Client、重建并重启 API。部署前请检查所有反向代理和入口网关，将此上传路径的请求体上限设为至少 310 MiB（325,058,560 字节），为 multipart 表单预留空间。仓库内的本地链路为 Vite 代理到 Nest API。外部网关按实际环境验证，建议通过最终访问域名用模拟文件检查 300 MiB 请求。

