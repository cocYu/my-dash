// 插件全局快捷键：globalShortcut 封装。插件（screenshot-tool 等）经 window.api.shortcuts
// 注册「动作」，可绑定系统级快捷键；触发后由主进程直接执行（如启动区域截图遮罩、贴出剪贴板），
// 不依赖主窗是否聚焦。accelerator 留空表示只保留动作入口（托盘菜单可点），不占用按键。
// 生命周期：应用退出统一注销；插件禁用/卸载时由 manager 调 releasePluginShortcuts 清理；
// 重载/升级无需处理——快捷键只记插件 id 与动作，遮罩页每次从磁盘加载。
import { globalShortcut, ipcMain } from 'electron'
import { beginRegionCapture } from './capture'
import { closeAllPins, pinFromClipboard, restoreLastPin } from './pin'

/** 插件可注册的动作；执行逻辑都在主进程 */
export type ShortcutAction = 'capture-region' | 'pin-clipboard' | 'restore-pin' | 'close-all-pins'

const ACTIONS: ShortcutAction[] = ['capture-region', 'pin-clipboard', 'restore-pin', 'close-all-pins']
/** 动作在托盘菜单里的名称（PixPin 托盘菜单的「截图」「贴图」） */
const TRAY_LABEL: Partial<Record<ShortcutAction, string>> = { 'capture-region': '截图', 'pin-clipboard': '贴出剪贴板' }

export interface ShortcutEntry {
  pluginId: string
  action: ShortcutAction
  /** Electron accelerator；空串 = 仅托盘入口 */
  accelerator: string
  /** 贴图页路径（pin-clipboard 动作用） */
  page?: string
}

/** 菜单栏保留加速键（src/main/menu.ts），全局快捷键不允许占用 */
const RESERVED = new Set(['CmdOrCtrl+Shift+S', 'CmdOrCtrl+Shift+H', 'CmdOrCtrl+Shift+Q'])

/** 加速键归一化：CommandOrControl 与 CmdOrCtrl 等价，统一比较与存储 */
function normAccelerator(acc: string): string {
  return acc.trim().replace(/^CommandOrControl/i, 'CmdOrCtrl')
}

const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/

/** `${pluginId}:${action}` → 已注册动作（同一动作重复注册即覆盖） */
const registered = new Map<string, ShortcutEntry>()
const keyOf = (pluginId: string, action: string): string => `${pluginId}:${action}`

function releaseKey(entry: ShortcutEntry): void {
  try {
    if (entry.accelerator) globalShortcut.unregister(entry.accelerator)
  } catch {
    /* 加速键已失效则忽略 */
  }
}

let notifyChange: (() => void) | null = null

/** 托盘菜单据此增减「截图」「贴出剪贴板」入口（tray.ts 注入刷新回调，避免循环依赖） */
export function setShortcutChangeHook(hook: (() => void) | null): void {
  notifyChange = hook
}

export function listTrayActions(): { label: string; run: () => void }[] {
  const out: { label: string; run: () => void }[] = []
  for (const action of ACTIONS) {
    const entry = [...registered.values()].find((e) => e.action === action)
    const label = TRAY_LABEL[action]
    if (entry && label) out.push({ label, run: () => runAction(entry) })
  }
  return out
}

export function runAction(entry: ShortcutEntry): void {
  void (async () => {
    try {
      if (entry.action === 'capture-region') {
        await beginRegionCapture(entry.pluginId)
      } else if (entry.action === 'pin-clipboard') {
        if (entry.page && !(await pinFromClipboard({ pluginId: entry.pluginId, page: entry.page }))) {
          console.log('[shortcuts] 剪贴板没有可贴出的内容')
        }
      } else if (entry.action === 'restore-pin') {
        restoreLastPin()
      } else if (entry.action === 'close-all-pins') {
        closeAllPins()
      }
    } catch (err) {
      console.error(`[shortcuts] 执行动作 ${entry.action} 失败:`, err)
    }
  })()
}

/** 插件禁用/卸载时清理其全部快捷键与动作（manager.ts 调用） */
export function releasePluginShortcuts(pluginId: string): void {
  let changed = false
  for (const [key, entry] of [...registered]) {
    if (entry.pluginId !== pluginId) continue
    releaseKey(entry)
    registered.delete(key)
    changed = true
  }
  if (changed) notifyChange?.()
}

/** 应用退出前统一注销 */
export function releaseAllShortcuts(): void {
  for (const entry of registered.values()) releaseKey(entry)
  registered.clear()
}

export function registerShortcutsIpc(): void {
  ipcMain.handle(
    'shortcuts:register',
    (_e, payload: { pluginId: string; action: string; accelerator?: string; page?: string }): { ok: boolean; error?: string } => {
      const { pluginId } = payload ?? {}
      if (typeof pluginId !== 'string' || !PLUGIN_ID_RE.test(pluginId)) throw new Error('非法插件标识')
      const action = payload?.action as ShortcutAction
      if (!ACTIONS.includes(action)) throw new Error('不支持的动作类型')
      const accelerator = normAccelerator(typeof payload?.accelerator === 'string' ? payload.accelerator : '')
      const key = keyOf(pluginId, action)
      if (!accelerator) {
        // 只保留托盘入口：解除本动作已占用的按键
        const old = registered.get(key)
        if (old) releaseKey(old)
        registered.set(key, { pluginId, action, accelerator: '', page: typeof payload?.page === 'string' ? payload.page : old?.page })
        notifyChange?.()
        return { ok: true }
      }
      if (RESERVED.has(accelerator)) {
        return { ok: false, error: `「${accelerator}」为应用保留快捷键，请换一个组合` }
      }
      // 覆盖注册：清掉本动作旧键；同键被其它动作占用时后注册者抢占
      for (const [otherKey, entry] of [...registered]) {
        if (entry.accelerator === accelerator) {
          releaseKey(entry)
          registered.delete(otherKey)
        }
      }
      let ok = false
      try {
        const entry: ShortcutEntry = { pluginId, action, accelerator, page: typeof payload?.page === 'string' ? payload.page : undefined }
        ok = globalShortcut.register(accelerator, () => runAction(entry))
        if (ok) registered.set(key, entry)
      } catch {
        ok = false
      }
      notifyChange?.()
      if (!ok) return { ok: false, error: '快捷键注册失败（可能已被其他应用占用）' }
      return { ok: true }
    }
  )

  // 兼容旧签名：传插件 id 字符串 = 注销该插件全部动作；传对象可只注销一个动作
  ipcMain.handle('shortcuts:unregister', (_e, payload: string | { pluginId: string; action?: string }): { ok: boolean } => {
    if (typeof payload === 'string') releasePluginShortcuts(payload)
    else if (payload?.action) {
      const key = keyOf(String(payload.pluginId), String(payload.action))
      const entry = registered.get(key)
      if (entry) {
        releaseKey(entry)
        registered.delete(key)
        notifyChange?.()
      }
    } else releasePluginShortcuts(String(payload?.pluginId))
    return { ok: true }
  })

  ipcMain.handle('shortcuts:list', (): ShortcutEntry[] => [...registered.values()])
}
