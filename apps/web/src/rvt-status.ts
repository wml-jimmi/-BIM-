export const rvtFailureLabels = {
  "APS_UPLOAD": "上传 Autodesk 失败",
  "CLOUD_CONVERSION": "云转换失败",
  "IFC_LIMIT": "IFC 回传超限",
  "IFC_PARSE": "三维解析失败",
  "LOCAL_CONVERSION": "本地转换失败",
  "MODEL_STORE": "模型入库失败"
} as const;
export type RvtFailureStage = keyof typeof rvtFailureLabels;
