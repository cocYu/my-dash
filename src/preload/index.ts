import type {
  CaptureAppearance,
  CaptureDetectResult,
  CapturePoint,
  LongshotKey
} from '../types/capture'
export type { CaptureDetectResult, CapturePoint, CaptureRect, LongshotKey } from '../types/capture'
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  AiAgent,
  AiSessionMessage,
  AiSessionMeta,
  AiSessionPatch,
  AiSessionSearchHit,
  AiStreamEventPayload,
  AiStreamRequest,
  AiStreamResult,
  AiToolConfirmRequest,
  AiToolInfo
} from '../types/agent'
import type {
  AiChatMessage,
  AiChatRequest,
  AiChatResponse,
  AiHistoryImage,
  AiImageHistoryItem,
  AiImageRequest,
  AiImageResult,
  AiModel,
  AiPromptEnhanceRequest,
  AiProvider,
  AiQuotaInfo,
  AiUsageQuery,
  AiUsageSummary
} from '../types/ai'
import type { TransferFile, TransferStatus } from '../types/file-transfer'

export type {
  AiChatMessage,
  AiChatRequest,
  AiChatResponse,
  AiHistoryImage,
  AiImageHistoryItem,
  AiImageMode,
  AiImageRequest,
  AiImageResult,
  AiModel,
  AiPromptEnhanceRequest,
  AiProtocol,
  AiProvider,
  AiQuotaInfo,
  AiUsageQuery,
  AiUsageRecord,
  AiUsageSummary,
  AiVendorPreset
} from '../types/ai'

export type {
  AiAgent,
  AiReasoningEffort,
  AiSessionMessage,
  AiSessionMeta,
  AiSessionPatch,
  AiSessionSearchHit,
  AiStreamEvent,
  AiStreamEventPayload,
  AiStreamRequest,
  AiStreamResult,
  AiToolConfirmRequest,
  AiToolInfo,
  AiToolLevel,
  AiToolStep
} from '../types/agent'
export type { TransferFile, TransferStatus } from '../types/file-transfer'
export { AI_PRESETS } from '../types/ai'

export interface PluginInfo {
  id: string
  name: string
  version: string
  description?: string
  main: string
  permissions: string[]
  source: 'dev' | 'user'
  enabled: boolean
  error?: string
}

/** 插件源（插件市场索引地址），落盘 userData/plugin-sources.json */
export interface PluginSourceConfig {
  id: string
  name: string
  url: string
  mirrors: string[]
  enabled: boolean
  builtin?: boolean
}

export interface RemoteRegistryEntryInfo {
  id: string
  name: string
  version: string
  description?: string
  category?: string
  downloadUrl: string
  mirrors?: string[]
  sha256?: string
  size?: number
}

/** 单个源的拉取状态（失败带 error，不影响其它源） */
export interface RemoteSourceStatus {
  sourceId: string
  sourceName: string
  sourceUrl: string
  ok: boolean
  error?: string
  entries: RemoteRegistryEntryInfo[]
}

/** 聚合后的市场条目：同 id 已按版本去重 */
export interface RemoteMarketEntry extends RemoteRegistryEntryInfo {
  sourceId: string
  sourceName: string
  sources: string[]
}

export interface RemoteListResponse {
  results: RemoteSourceStatus[]
  entries: RemoteMarketEntry[]
}

/** 导入 Markdown 的结果：用户取消 / 文件列表 / 目录树（含嵌套文件夹） */
export interface MdImportFile {
  title: string
  content: string
}
export interface MdImportNode {
  title: string
  note?: MdImportFile
  children?: MdImportNode[]
}
export type MdImportResult =
  | { canceled: true }
  | { files: MdImportFile[] }
  | { tree: MdImportNode[] }

/** 桌面截屏源（窗口/屏幕缩略图列表，供插件自绘选择器） */
export interface CaptureSourceInfo {
  id: string
  name: string
  type: 'screen' | 'window'
  thumbnail: string
  appIcon?: string
}

/** 图片字节落盘结果 */
export interface SaveFileResult {
  saved: boolean
  filePath?: string
}

/** 插件文件存储条目元信息 */
export interface PluginFileMeta {
  name: string
  size: number
  mtime: string
}

/** 贴图页自定义数据（kind / text / files 等）；由插件解释，主进程原样保存 */
export interface PinMeta {
  [key: string]: unknown
}

/** 贴图悬浮窗创建参数：图片贴图给 dataUrl；文字/颜色/文件贴图给 meta */
export interface PinShowPayload {
  pluginId: string
  page: string
  dataUrl?: string | null
  width?: number
  height?: number
  meta?: PinMeta | null
  /** 初始位置（屏幕 DIP）；缺省在光标所在显示器居中 */
  x?: number
  y?: number
}

/** 插件可注册的全局动作：区域截图 / 贴出剪贴板 / 恢复上次关闭的贴图 / 关闭全部贴图 */
export type ShortcutAction = 'capture-region' | 'pin-clipboard' | 'restore-pin' | 'close-all-pins'

export interface ShortcutEntry {
  pluginId: string
  action: ShortcutAction
  /** Electron accelerator；空串 = 只有托盘入口，不占按键 */
  accelerator: string
}

/** 区域截图 / 长截图结果（推送至主窗渲染层记历史，kind 区分来源） */
export interface RegionResultPayload {
  edit?: boolean
  appearance?: CaptureAppearance
  pluginId?: string
  dataUrl: string
  kind: 'region' | 'longshot'
  ocrText?: string
}

/** 插件直连聊天请求：凭据随请求传入（插件自带模型配置），不落主程序供应商配置 */
export interface AiChatDirectRequest {
  protocol?: 'chat' | 'responses' | 'messages'
  baseUrl: string
  apiKey: string
  model: string
  messages: AiChatMessage[]
  temperature?: number
  maxTokens?: number
}

const api = {
  /** 获取 Go 后端的访问配置（baseUrl + 本会话随机 token）与运行时信息 */
  getBackendConfig: (): Promise<{
    baseUrl: string
    token: string
    electronVersion: string
    appVersion: string
    userDataPath: string
  }> => ipcRenderer.invoke('backend:get-config'),
  /** 托盘"新建笔记"等主进程触发的快捷操作；返回取消监听函数 */
  onQuickCreate: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on('notes:quick-create', listener)
    return () => ipcRenderer.removeListener('notes:quick-create', listener)
  },
  notesImport: {
    /** 弹系统对话框选择 Markdown 文件 / 文件夹（递归），返回待创建结构 */
    pick: (mode: 'files' | 'folder'): Promise<MdImportResult> =>
      ipcRenderer.invoke('notes:import-pick', mode)
  },
  mdThemes: {
    /** 用户导入的 Typora 主题（userData/md-themes/*.css） */
    list: (): Promise<{ name: string; size: number }[]> => ipcRenderer.invoke('md-themes:list'),
    read: (name: string): Promise<string> => ipcRenderer.invoke('md-themes:read', name),
    /** 弹对话框导入 .css；用户取消返回 null */
    importThemes: (): Promise<{ name: string; size: number }[] | null> =>
      ipcRenderer.invoke('md-themes:import'),
    remove: (name: string): Promise<{ name: string; size: number }[]> =>
      ipcRenderer.invoke('md-themes:remove', name)
  },
  attachments: {
    /** 图片字节入库（内容寻址），返回附件名（attach://<name>） */
    saveImage: (bytes: Uint8Array, ext: string): Promise<{ name: string }> =>
      ipcRenderer.invoke('attachments:save-image', { bytes, ext }),
    /** 系统对话框选图入库；取消返回 null */
    pickImage: (): Promise<{ name: string }[] | null> => ipcRenderer.invoke('attachments:pick-image'),
    /** 读取附件为 data URI（导出内嵌用） */
    readDataUrl: (name: string): Promise<string> => ipcRenderer.invoke('attachments:read-data-url', name),
    /** 复制附件图片到系统剪贴板 */
    copyImage: (name: string): Promise<{ ok: boolean; message?: string }> =>
      ipcRenderer.invoke('attachments:copy-image', name),
    stats: (): Promise<{ count: number; bytes: number }> => ipcRenderer.invoke('attachments:stats'),
    openDir: (): Promise<void> => ipcRenderer.invoke('attachments:open-dir'),
    /** 清理未被任何笔记/版本引用的附件 */
    gc: (): Promise<{ deleted: number; freedBytes: number }> => ipcRenderer.invoke('attachments:gc')
  },
  /** 工具箱「文件互传」：局域网临时 HTTP 服务 */
  fileTransfer: {
    start: (): Promise<TransferStatus> => ipcRenderer.invoke('file-transfer:start'),
    stop: (): Promise<TransferStatus> => ipcRenderer.invoke('file-transfer:stop'),
    status: (): Promise<TransferStatus> => ipcRenderer.invoke('file-transfer:status'),
    list: (): Promise<TransferFile[]> => ipcRenderer.invoke('file-transfer:list'),
    remove: (name: string): Promise<TransferFile[]> => ipcRenderer.invoke('file-transfer:delete', name),
    clear: (): Promise<TransferFile[]> => ipcRenderer.invoke('file-transfer:clear'),
    openDir: (): Promise<void> => ipcRenderer.invoke('file-transfer:open-dir'),
    /** 选择自定义存放目录（弹系统对话框），返回最新状态 */
    chooseDir: (): Promise<{ ok: boolean; message?: string; status: TransferStatus }> =>
      ipcRenderer.invoke('file-transfer:choose-dir'),
    /** 恢复默认目录（userData/file-transfer） */
    resetDir: (): Promise<TransferStatus> => ipcRenderer.invoke('file-transfer:reset-dir'),
    /** 弹系统对话框选择文件，复制进互传目录（主动分享给对方） */
    addFiles: (): Promise<{ added: string[]; files: TransferFile[] }> =>
      ipcRenderer.invoke('file-transfer:add-files'),
    /** 拖拽入窗：传入文件真实路径，复制进互传目录 */
    addPaths: (paths: string[]): Promise<{ added: string[]; files: TransferFile[] }> =>
      ipcRenderer.invoke('file-transfer:add-paths', paths),
    /** 取拖拽 File 的真实路径（Electron 32+ 已移除 File.path） */
    pathForFile: (file: File): string => webUtils.getPathForFile(file),
    /** 把收到的文件另存到用户指定位置 */
    saveAs: (name: string): Promise<{ ok: boolean; path?: string; message?: string }> =>
      ipcRenderer.invoke('file-transfer:save-as', name),
    /** 订阅文件列表变化（对端上传/删除），返回取消订阅函数 */
    onChange: (cb: () => void): (() => void) => {
      const listener = (): void => cb()
      ipcRenderer.on('file-transfer:changed', listener)
      return () => ipcRenderer.removeListener('file-transfer:changed', listener)
    }
  },
  plugins: {
    list: (): Promise<PluginInfo[]> => ipcRenderer.invoke('plugins:list'),
    setEnabled: (id: string, enabled: boolean): Promise<PluginInfo[]> =>
      ipcRenderer.invoke('plugins:set-enabled', id, enabled),
    /** data 为 .zip 文件内容 */
    importZip: (data: ArrayBuffer): Promise<{ id: string; name: string }> =>
      ipcRenderer.invoke('plugins:import', data),
    openDir: (): Promise<void> => ipcRenderer.invoke('plugins:open-dir'),
    /** 插件命名空间 KV：主进程按插件 ID 落 JSON 文件 */
    kv: (
      pluginId: string,
      op: 'get' | 'set' | 'remove' | 'keys',
      key?: string,
      value?: unknown
    ): Promise<unknown> => ipcRenderer.invoke('plugins:kv', { pluginId, op, key, value }),
    uninstall: (id: string): Promise<unknown> => ipcRenderer.invoke('plugins:uninstall', id),
    /** 插件市场索引：默认聚合全部启用的插件源；url / sourceIds 用于临时地址与单源自检 */
    remoteList: (opts?: { url?: string; sourceIds?: string[] }): Promise<RemoteListResponse> =>
      ipcRenderer.invoke('plugins:remote-list', opts),
    /** 远程下载安装（主地址失败自动切镜像，可选 sha256 校验，覆盖升级） */
    installRemote: (payload: { url: string; mirrors?: string[]; sha256?: string }): Promise<unknown> =>
      ipcRenderer.invoke('plugins:install-remote', payload),
    /** 插件源配置（多源，可增删改与启停） */
    sources: {
      list: (): Promise<PluginSourceConfig[]> => ipcRenderer.invoke('plugins:sources:list'),
      save: (list: PluginSourceConfig[]): Promise<PluginSourceConfig[]> =>
        ipcRenderer.invoke('plugins:sources:save', list),
      reset: (): Promise<PluginSourceConfig[]> => ipcRenderer.invoke('plugins:sources:reset')
    },
    /** 插件二进制文件存储（userData/plugins/files/<id>/，升级与附件 GC 均不影响） */
    files: {
      write: (pluginId: string, name: string, bytes: Uint8Array): Promise<{ name: string; size: number }> =>
        ipcRenderer.invoke('plugins:files:write', { pluginId, name, bytes }),
      list: (pluginId: string): Promise<PluginFileMeta[]> => ipcRenderer.invoke('plugins:files:list', pluginId),
      readDataUrl: (pluginId: string, name: string): Promise<string> =>
        ipcRenderer.invoke('plugins:files:read-data-url', { pluginId, name }),
      read: (pluginId: string, name: string): Promise<Uint8Array | null> =>
        ipcRenderer.invoke('plugins:files:read', { pluginId, name }),
      /** 复制插件文件图片到系统剪贴板 */
      copyImage: (pluginId: string, name: string): Promise<{ ok: boolean; message?: string }> =>
        ipcRenderer.invoke('plugins:files:copy-image', { pluginId, name }),
      delete: (pluginId: string, name: string): Promise<boolean> =>
        ipcRenderer.invoke('plugins:files:delete', { pluginId, name }),
      clear: (pluginId: string): Promise<boolean> => ipcRenderer.invoke('plugins:files:clear', pluginId)
    }
  },
  sync: {
    getConfig: (): Promise<unknown> => ipcRenderer.invoke('sync:get-config'),
    saveConfig: (cfg: unknown): Promise<void> => ipcRenderer.invoke('sync:save-config', cfg),
    testConnection: (cfg: unknown): Promise<void> => ipcRenderer.invoke('sync:test-connection', cfg),
    run: (): Promise<unknown> => ipcRenderer.invoke('sync:run'),
    restore: (remoteFile: string): Promise<unknown> => ipcRenderer.invoke('sync:restore', remoteFile),
    getHistory: (): Promise<unknown[]> => ipcRenderer.invoke('sync:history'),
    /** 列举云端实际存在的备份（换新设备时拉取可还原的备份列表） */
    listRemote: (): Promise<unknown[]> => ipcRenderer.invoke('sync:list-remote')
  },
  notify: {
    getConfig: (): Promise<unknown> => ipcRenderer.invoke('notify:get-config'),
    saveConfig: (cfg: unknown): Promise<void> => ipcRenderer.invoke('notify:save-config', cfg),
    /** 用表单当前值向指定渠道发一条测试消息（不要求先保存） */
    testChannel: (id: string, cfg: unknown): Promise<void> => ipcRenderer.invoke('notify:test-channel', id, cfg),
    /** 手动触发一轮提醒检查（调试 / e2e 用，免去等待周期 tick） */
    runCheck: (): Promise<{ channels: number; events: number }> => ipcRenderer.invoke('notify:run-check')
  },
  settings: {
    getLoginItem: (): Promise<{ openAtLogin: boolean }> =>
      ipcRenderer.invoke('settings:get-login-item'),
    setLoginItem: (open: boolean): Promise<void> =>
      ipcRenderer.invoke('settings:set-login-item', open)
  },
  /** 系统交互：仅允许 http/https 外链交给默认浏览器 */
  shell: {
    openExternal: (url: string): Promise<boolean> => ipcRenderer.invoke('shell:open-external', url)
  },
  /** AI 工作台：供应商配置 / 统一网关 / 生图 / 历史 / 提示词增强 */
  ai: {
    providers: {
      list: (): Promise<AiProvider[]> => ipcRenderer.invoke('ai:providers:list'),
      save: (list: AiProvider[]): Promise<AiProvider[]> => ipcRenderer.invoke('ai:providers:save', list),
      fetchModels: (id: string): Promise<AiModel[]> => ipcRenderer.invoke('ai:providers:fetch-models', id),
      test: (id: string): Promise<{ models: number }> => ipcRenderer.invoke('ai:providers:test', id)
    },
    chat: (req: AiChatRequest): Promise<AiChatResponse> => ipcRenderer.invoke('ai:chat', req),
    /** 插件直连聊天：凭据随请求传入（插件自带模型配置），走统一网关三协议归一化 */
    chatDirect: (req: AiChatDirectRequest): Promise<AiChatResponse> => ipcRenderer.invoke('ai:chat-direct', req),
    generateImage: (req: AiImageRequest): Promise<AiImageResult[]> =>
      ipcRenderer.invoke('ai:image:generate', req),
    history: {
      list: (): Promise<AiImageHistoryItem[]> => ipcRenderer.invoke('ai:history:list'),
      delete: (id: string): Promise<AiImageHistoryItem[]> => ipcRenderer.invoke('ai:history:delete', id),
      clear: (): Promise<AiImageHistoryItem[]> => ipcRenderer.invoke('ai:history:clear')
    },
    /** 用指定供应商模型优化提示词，返回增强后的纯文本 */
    enhancePrompt: (req: AiPromptEnhanceRequest): Promise<string> =>
      ipcRenderer.invoke('ai:prompt:enhance', req),
    /** 查询供应商额度（OpenAI Billing / new-api 兼容） */
    quota: (id: string): Promise<AiQuotaInfo> => ipcRenderer.invoke('ai:quota', id),
    /** 某供应商最近一次调用时间 ISO，无记录返回 null */
    lastCall: (id: string): Promise<string | null> => ipcRenderer.invoke('ai:last-call', id),
    /** 按日期 / 日期范围查询 token 消耗 */
    usage: (query: AiUsageQuery): Promise<AiUsageSummary> => ipcRenderer.invoke('ai:usage', query),

    // ---- 自定义 Agent ----
    agents: {
      list: (): Promise<AiAgent[]> => ipcRenderer.invoke('ai:agents:list'),
      save: (agent: AiAgent): Promise<AiAgent[]> => ipcRenderer.invoke('ai:agents:save', agent),
      remove: (id: string): Promise<AiAgent[]> => ipcRenderer.invoke('ai:agents:remove', id)
    },
    /** 工具目录 + 新建助手默认启用的只读工具 */
    tools: {
      list: (): Promise<{ tools: AiToolInfo[]; defaults: string[] }> =>
        ipcRenderer.invoke('ai:tools:list')
    },
    sessions: {
      list: (agentId?: string): Promise<AiSessionMeta[]> => ipcRenderer.invoke('ai:sessions:list', agentId),
      create: (agentId: string): Promise<AiSessionMeta> => ipcRenderer.invoke('ai:sessions:create', agentId),
      delete: (id: string): Promise<boolean> => ipcRenderer.invoke('ai:sessions:delete', id),
      rename: (id: string, title: string): Promise<AiSessionMeta[]> =>
        ipcRenderer.invoke('ai:sessions:rename', id, title),
      /** 更新会话级设置（模型 / 思考强度覆盖）与上下文摘要 */
      update: (id: string, patch: AiSessionPatch): Promise<AiSessionMeta | null> =>
        ipcRenderer.invoke('ai:sessions:update', id, patch),
      messages: (id: string): Promise<AiSessionMessage[]> => ipcRenderer.invoke('ai:sessions:messages', id),
      /** 在会话消息正文中搜索关键词，按会话聚合返回命中片段 */
      search: (query: string, agentId?: string): Promise<AiSessionSearchHit[]> =>
        ipcRenderer.invoke('ai:sessions:search', query, agentId)
    },
    /** 发起流式对话；文本增量经 onStreamEvent 推送 */
    streamChat: (req: AiStreamRequest): Promise<AiStreamResult> => ipcRenderer.invoke('ai:chat:stream', req),
    abortStream: (requestId: string): Promise<boolean> => ipcRenderer.invoke('ai:chat:abort', requestId),
    /** 订阅流事件，返回取消订阅函数 */
    onStreamEvent: (cb: (payload: AiStreamEventPayload) => void): (() => void) => {
      const listener = (_e: unknown, payload: AiStreamEventPayload): void => cb(payload)
      ipcRenderer.on('ai:stream:event', listener)
      return () => ipcRenderer.removeListener('ai:stream:event', listener)
    },
    /** 写操作确认：回传用户选择（允许 / 拒绝） */
    confirmTool: (requestId: string, approved: boolean): Promise<boolean> =>
      ipcRenderer.invoke('ai:tool:confirm-response', requestId, approved),
    /** 订阅写操作确认请求，返回取消订阅函数 */
    onToolConfirm: (cb: (req: AiToolConfirmRequest) => void): (() => void) => {
      const listener = (_e: unknown, payload: AiToolConfirmRequest): void => cb(payload)
      ipcRenderer.on('ai:tool:confirm', listener)
      return () => ipcRenderer.removeListener('ai:tool:confirm', listener)
    }
  },
  exporter: {
    /** 文本类导出（Markdown / HTML）：弹保存对话框并写文件 */
    saveText: (payload: {
      defaultName: string
      filterName: string
      ext: string
      data: string
    }): Promise<{ saved: boolean; filePath?: string }> =>
      ipcRenderer.invoke('export:save-text', payload),
    /** PDF 导出：隐藏窗口渲染 HTML 后 printToPDF */
    savePdf: (payload: { defaultName: string; html: string }): Promise<{ saved: boolean; filePath?: string }> =>
      ipcRenderer.invoke('export:save-pdf', payload)
  },
  /** 桌面截屏：源枚举 / 全屏遮罩区域截图 / 图片落盘（插件截图类功能使用） */
  capture: {
    /** 枚举屏幕与窗口源（缩略图 dataURL） */
    sources: (): Promise<CaptureSourceInfo[]> => ipcRenderer.invoke('capture:sources'),
    /** 区域截图：主进程隐藏主窗 → 整屏快照 → 创建全屏遮罩窗展示选框 */
    startRegion: (opts: { pluginId: string; page?: string; delaySeconds?: number }): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('capture:start-region', { pluginId: opts.pluginId, page: opts.page ?? 'overlay.html', delaySeconds: opts.delaySeconds }),
    /** 单帧快照（整屏或窗口，thumbnail 通道；屏幕源 MediaStream 不出帧的环境下更可靠） */
    snapshot: (sourceId: string): Promise<{ dataUrl: string; width: number; height: number }> =>
      ipcRenderer.invoke('capture:snapshot', sourceId),
    copyPng: (bytes: Uint8Array): Promise<void> => ipcRenderer.invoke('capture:copy-png', bytes),
    /** 遮罩页取冻屏画面（仅遮罩窗自身可取） */
    getOverlayImage: (): Promise<string | null> => ipcRenderer.invoke('capture:get-overlay-image'),
    /** 遮罩页重抓冻屏（F5 刷新，选区保持；仅遮罩窗自身可调） */
    refreshOverlay: (): Promise<string | null> => ipcRenderer.invoke('capture:refresh-overlay'),
    /** 遮罩页完成最终动作（就地标注/OCR/贴图等）：携带结果关闭遮罩并按截图前可见性还原主窗 */
    finishRegion: (payload: { dataUrl: string; kind?: 'region' | 'longshot'; ocrText?: string }): Promise<void> =>
      ipcRenderer.invoke('capture:finish-region', payload),
    /** 遮罩页取消 */
    cancelRegion: (): Promise<void> => ipcRenderer.invoke('capture:cancel-region'),
    /** 区域截图结果推送到主窗渲染层（仅主窗会收到） */
    onRegionResult: (cb: (payload: RegionResultPayload) => void): (() => void) => {
      const listener = (_e: unknown, payload: RegionResultPayload): void => cb(payload)
      ipcRenderer.on('capture:region-result', listener)
      return () => ipcRenderer.removeListener('capture:region-result', listener)
    },
    /** 长截图：遮罩页交棒选区与首帧，主进程转场到浮动控制条窗；hotkeys=false 时不占用全局按键 */
    startLongshot: (payload: {
      pluginId: string
      barPage?: string
      rect: { x: number; y: number; w: number; h: number }
      appearance?: CaptureAppearance
      pixelRect?: { x: number; y: number; w: number; h: number } | null
      firstFrame: string
      hotkeys?: boolean
    }): Promise<{ ok: boolean }> => ipcRenderer.invoke('capture:start-longshot', payload),
    /** 控制条页取初始选区与首帧（仅控制条窗自身可取） */
    getLongshotInit: (): Promise<{
      rect: { x: number; y: number; w: number; h: number }
      appearance?: CaptureAppearance
      pixelRect?: { x: number; y: number; w: number; h: number } | null
      firstFrame: string
      dpr: number
    } | null> => ipcRenderer.invoke('capture:get-longshot-init'),
    /** 控制条页逐帧整屏快照（自行按选区裁剪；控制条窗内容保护不进画面）；cursor 为当前光标（控制条坐标） */
    longshotFrame: (): Promise<{ dataUrl: string; dpr: number; cursor: CapturePoint } | null> =>
      ipcRenderer.invoke('capture:longshot-frame'),
    /** 自动翻页：向前置目标应用发翻页键（macOS osascript，需辅助功能权限） */
    sendKey: (key: 'down' | 'pagedown' | 'space'): Promise<{ ok: boolean; message?: string }> =>
      ipcRenderer.invoke('capture:send-key', { key }),
    /** Windows 自动滚动：向光标下的窗口发滚轮事件（delta 为格数，负数向下/向左） */
    sendWheel: (payload: { delta: number; horizontal?: boolean }): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('capture:send-wheel', payload),
    /** 长截图期间的全局按键（A/J/K/L/E/Esc 等）由主进程转发给控制条页；返回取消订阅函数 */
    onLongshotKey: (cb: (action: LongshotKey) => void): (() => void) => {
      const listener = (_e: unknown, action: LongshotKey): void => cb(action)
      ipcRenderer.on('capture:longshot-key', listener)
      return () => ipcRenderer.removeListener('capture:longshot-key', listener)
    },
    /** 长截图拼接完成：关闭控制条并推送结果 */
    editLongshot: (dataUrl: string): Promise<void> => ipcRenderer.invoke('capture:finish-longshot', { dataUrl, edit: true }),
    finishLongshot: (dataUrl: string): Promise<void> => ipcRenderer.invoke('capture:finish-longshot', { dataUrl }),
    /** 取消长截图 */
    cancelLongshot: (): Promise<void> => ipcRenderer.invoke('capture:cancel-longshot'),
    /** 当前光标位置（遮罩页坐标）：遮罩刚出现、鼠标未动时即可高亮光标下的窗口 */
    cursor: (): Promise<CapturePoint | null> => ipcRenderer.invoke('capture:cursor'),
    /** 遮罩所覆盖显示器的屏幕位置、尺寸与缩放（贴图落回截图位置、dp 换算用） */
    display: (): Promise<{ x: number; y: number; width: number; height: number; scaleFactor: number } | null> =>
      ipcRenderer.invoke('capture:display'),
    /** 界面自动识别：光标下窗口/界面元素的矩形链（由内向外）；系统不支持或已关闭时返回 null */
    detectAt: (point: CapturePoint): Promise<CaptureDetectResult | null> => ipcRenderer.invoke('capture:detect-at', point),
    /** 光标像素级微移（WASD），返回新位置 */
    warpCursor: (delta: CapturePoint): Promise<CapturePoint | null> => ipcRenderer.invoke('capture:warp-cursor', delta),
    /** 「保存」对话框：选位置与格式（png/jpg/webp）；取消返回 null，之后按格式编码经 saveFile 的 filePath 直写 */
    saveDialog: (payload: { defaultName?: string; formats?: string[] }): Promise<{ filePath: string; format: string } | null> =>
      ipcRenderer.invoke('capture:save-dialog', payload),
    /** 图片字节落盘：filePath（对话框确认过的路径）或 dir 给定直写，否则弹另存对话框 */
    saveFile: (payload: {
      bytes: Uint8Array
      ext?: string
      dir?: string
      defaultName?: string
      filePath?: string
    }): Promise<SaveFileResult> => ipcRenderer.invoke('capture:save-file', payload),
    /** 系统对话框选择目录 */
    chooseDir: (): Promise<{ dir: string } | null> => ipcRenderer.invoke('capture:choose-dir')
  },
  /** 截图贴图：把图片、文字或颜色钉成置顶悬浮窗（窗口由主进程管理，画面与交互在插件贴图页） */
  pin: {
    /** 创建贴图窗（尺寸超屏自动等比缩小），返回贴图 id */
    show: (payload: PinShowPayload): Promise<{ id: string; width: number; height: number }> =>
      ipcRenderer.invoke('pin:show', payload),
    /** 读取贴图内容（贴图页加载时取 dataUrl / meta） */
    get: (id: string): Promise<{ dataUrl: string | null; meta: PinMeta | null } | null> => ipcRenderer.invoke('pin:get', id),
    /** 读取贴图窗当前边界（贴图页手动拖动用） */
    getBounds: (id: string): Promise<Electron.Rectangle | null> => ipcRenderer.invoke('pin:get-bounds', id),
    /** 调整贴图窗位置与尺寸（滚轮缩放时由贴图页调用） */
    setBounds: (payload: { id: string; x?: number; y?: number; width?: number; height?: number }): Promise<Electron.Rectangle | null> =>
      ipcRenderer.invoke('pin:set-bounds', payload),
    /** 不透明度（0.1–1） */
    setOpacity: (id: string, opacity: number): Promise<number | null> => ipcRenderer.invoke('pin:set-opacity', { id, opacity }),
    /** 鼠标穿透：点击落到下方窗口（贴图页仍收到 mousemove 以显示退出入口） */
    setIgnoreMouse: (id: string, ignore: boolean): Promise<boolean | null> =>
      ipcRenderer.invoke('pin:set-ignore-mouse', { id, ignore }),
    /** 窗口置顶开关 */
    setAlwaysOnTop: (id: string, on: boolean): Promise<boolean | null> => ipcRenderer.invoke('pin:set-always-on-top', { id, on }),
    /** 隐藏/显示全部贴图（隐藏的贴图仍保持未关闭） */
    setAllVisible: (visible: boolean): Promise<number> => ipcRenderer.invoke('pin:set-all-visible', { visible }),
    /** 恢复最近关闭的贴图（回到关闭前的位置与不透明度）；没有可恢复的返回 null */
    restoreLast: (): Promise<{ id: string } | null> => ipcRenderer.invoke('pin:restore-last'),
    /** 把剪贴板里的图片 / 文件 / 文字贴到屏幕上；剪贴板没有可贴内容返回 null */
    fromClipboard: (payload: { pluginId: string; page: string }): Promise<{ id: string } | null> =>
      ipcRenderer.invoke('pin:from-clipboard', payload),
    /** 原生右键菜单（系统绘制，不受贴图窗口大小限制）；返回被点选的菜单项 id */
    menu: (payload: {
      id: string
      items: { id?: string; label?: string; type?: 'separator' | 'checkbox' | 'normal'; checked?: boolean }[]
    }): Promise<string | null> => ipcRenderer.invoke('pin:menu', payload),
    /** 文件贴图：打开 / 在资源管理器中定位 / 复制路径 */
    shell: (payload: { id: string; action: 'open' | 'reveal' | 'copy-path'; path?: string }): Promise<{ ok: boolean; message?: string }> =>
      ipcRenderer.invoke('pin:shell', payload),
    /** 复制贴图原图到系统剪贴板 */
    copy: (id: string): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke('pin:copy', id),
    close: (id: string): Promise<void> => ipcRenderer.invoke('pin:close', id),
    closeAll: (): Promise<void> => ipcRenderer.invoke('pin:close-all'),
    list: (): Promise<{ id: string; bounds: Electron.Rectangle; meta: PinMeta | null }[]> => ipcRenderer.invoke('pin:list')
  },
  /** 插件全局动作（系统级，主窗不聚焦也可触发；accelerator 留空则只有托盘菜单入口） */
  shortcuts: {
    /** 注册动作：同一插件的同一动作重复注册即覆盖；同键被其它动作占用时后注册者抢占 */
    register: (payload: {
      pluginId: string
      action: ShortcutAction
      accelerator?: string
      /** 贴图页路径（pin-clipboard 动作用） */
      page?: string
    }): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('shortcuts:register', payload),
    /** 注销：传插件 id 字符串 = 该插件全部动作；传对象可只注销一个动作 */
    unregister: (payload: string | { pluginId: string; action?: ShortcutAction }): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('shortcuts:unregister', payload),
    /** 当前已注册清单 */
    list: (): Promise<ShortcutEntry[]> => ipcRenderer.invoke('shortcuts:list')
  }
}

contextBridge.exposeInMainWorld('api', api)

export type Api = typeof api

declare global {
  interface Window {
    api: Api
  }
}
