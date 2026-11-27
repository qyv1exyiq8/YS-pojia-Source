/**
 * YS pojia preload —— 渲染层拿到的唯一 API 面。
 */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ysn", {
  detect: () => ipcRenderer.invoke("ysn:detect"),
  compat: (install) => ipcRenderer.invoke("ysn:compat", install),
  action: (payload) => ipcRenderer.invoke("ysn:action", payload),
  openPath: (p) => ipcRenderer.invoke("ysn:openPath", p),
  confirm: (payload) => ipcRenderer.invoke("ysn:confirm", payload),
  message: (payload) => ipcRenderer.invoke("ysn:message", payload),

  // 工作台：只读聚合 + 两个状态写操作
  insight: () => ipcRenderer.invoke("ysn:insight"),
  profileSet: (id) => ipcRenderer.invoke("ysn:profileSet", id),
  rulesSet: (ids) => ipcRenderer.invoke("ysn:rulesSet", ids),
  openAuditLog: () => ipcRenderer.invoke("ysn:openAuditLog"),

  // 云更新（仅用户点击时触发）
  updateCheck: (opts) => ipcRenderer.invoke("ysn:updateCheck", opts),
  openExternal: (url) => ipcRenderer.invoke("ysn:openExternal", url),

  // 详细状态 + 一键卸载
  details: () => ipcRenderer.invoke("ysn:details"),
  detail: (payload) => ipcRenderer.invoke("ysn:detail", payload),
  patches: (payload) => ipcRenderer.invoke("ysn:patches", payload),
  uninstall: (payload) => ipcRenderer.invoke("ysn:uninstall", payload),

  // 工具与维护
  openLogs: () => ipcRenderer.invoke("ysn:openLogs"),
  exportReport: () => ipcRenderer.invoke("ysn:exportReport"),
  clearBackups: (payload) => ipcRenderer.invoke("ysn:clearBackups", payload),
  readPrompt: (payload) => ipcRenderer.invoke("ysn:readPrompt", payload),
  writePrompt: (payload) => ipcRenderer.invoke("ysn:writePrompt", payload),
  // DSH 手动兜底：选目录 + 登记
  installGuide: (payload) => ipcRenderer.invoke("ysn:installGuide", payload),
  listReleases: (payload) => ipcRenderer.invoke("ysn:listReleases", payload),
  installRemote: (payload) => ipcRenderer.invoke("ysn:installRemote", payload),
  dshPickDir: () => ipcRenderer.invoke("ysn:dshPickDir"),
  dshAddManual: (payload) => ipcRenderer.invoke("ysn:dshAddManual", payload),

  env: () => ipcRenderer.invoke("ysn:env"),
  codexModeGet: () => ipcRenderer.invoke("ysn:codexModeGet"),
  codexModeSet: (mode) => ipcRenderer.invoke("ysn:codexModeSet", mode),
  residues: () => ipcRenderer.invoke("ysn:residues"),
  verifyBackups: (payload) => ipcRenderer.invoke("ysn:verifyBackups", payload),

  // 升级：先卸载还原再装新版
  upgrade: (payload) => ipcRenderer.invoke("ysn:upgrade", payload),
  // 升级进度订阅。返回取消函数，界面离开时要调用，避免监听器泄漏。
  onUpgradeProgress: (cb) => {
    const handler = (_e, data) => { try { cb(data); } catch { /* ignore */ } };
    ipcRenderer.on("ysn:upgradeProgress", handler);
    return () => ipcRenderer.removeListener("ysn:upgradeProgress", handler);
  },
});
