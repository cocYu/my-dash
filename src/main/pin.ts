// 截图贴图（pin）：把图片、文字或颜色钉成无边框置顶悬浮窗。供插件通过 window.api.pin 调用。
// 窗口本体由主进程创建（渲染层无此能力），页面内容加载插件的 pin 页（plugin:// 协议）；
// 内容以 dataUrl / meta 存主进程内存（会话内有效，应用退出即消失；持久化由插件历史负责）。
// 画面与交互（缩放/拖动/旋转/标注/菜单）都在插件贴图页；主进程只提供窗口级能力：
// 不透明度、鼠标穿透、置顶、显示/隐藏、整组关闭，以及关闭后的小型恢复历史。
import { Blob } from 'node:buffer'
import { BrowserWindow, clipboard, ClipboardItem, ipcMain, Menu, nativeImage, screen, shell } from 'electron'
import * as fs from 'node:fs'
import * as path from 'node:path'

const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/
const PIN_PAGE_RE = /^[A-Za-z0-9][A-Za-z0-9/._-]*\.html$/
const META_MAX_BYTES = 64 * 1024
const CLOSED_HISTORY_LIMIT = 12
const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon'
}

/** 贴图页自定义数据（kind / text / files 等），JSON 可序列化的小对象 */
export interface PinMeta {
  [key: string]: unknown
}

export interface PinShowPayload {
  pluginId: string
  page: string
  /** 图片贴图内容；文字/颜色/文件贴图可为空 */
  dataUrl?: string | null
  width?: number
  height?: number
  meta?: PinMeta | null
  /** 初始位置（屏幕 DIP）；缺省放在光标所在显示器的工作区中央 */
  x?: number
  y?: number
}

interface PinEntry {
  id: string
  pluginId: string
  page: string
  win: BrowserWindow
  dataUrl: string | null
  meta: PinMeta | null
  opacity: number
  /** 开启鼠标穿透前的不透明度，退出穿透时还原 */
  opacityBeforeThrough: number
}

interface ClosedPin {
  pluginId: string
  page: string
  dataUrl: string | null
  meta: PinMeta | null
  bounds: Electron.Rectangle
  opacity: number
}

const pins = new Map<string, PinEntry>()
const closedHistory: ClosedPin[] = []

/** data URI → { bytes, mime }，非法返回 null */
function decodeDataUri(uri: string): { bytes: Uint8Array; mime: string } | null {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(uri)
  if (!m || !m[1].startsWith('image/')) return null
  return { bytes: new Uint8Array(Buffer.from(m[2], 'base64')), mime: m[1] }
}

/** meta 只接受可 JSON 序列化的小对象（贴图页自用，主进程不解释） */
function sanitizeMeta(meta: unknown): PinMeta | null {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null
  try {
    const text = JSON.stringify(meta)
    return text.length <= META_MAX_BYTES ? (JSON.parse(text) as PinMeta) : null
  } catch {
    return null
  }
}

/** 尺寸封顶到给定显示器工作区的 90%，等比缩放 */
function fitSize(width: number, height: number, workArea: Electron.Rectangle): { width: number; height: number } {
  const maxW = Math.floor(workArea.width * 0.9)
  const maxH = Math.floor(workArea.height * 0.9)
  let w = Math.max(60, Math.round(width) || 320)
  let h = Math.max(40, Math.round(height) || 240)
  if (w > maxW || h > maxH) {
    const ratio = Math.min(maxW / w, maxH / h)
    w = Math.max(60, Math.round(w * ratio))
    h = Math.max(40, Math.round(h * ratio))
  }
  return { width: w, height: h }
}

function closePin(id: string, keepForRestore = true): void {
  const entry = pins.get(id)
  if (!entry) return
  pins.delete(id)
  if (keepForRestore && (entry.dataUrl || entry.meta) && (!entry.dataUrl || entry.dataUrl.length < 32 * 1024 * 1024)) {
    closedHistory.push({
      pluginId: entry.pluginId,
      page: entry.page,
      dataUrl: entry.dataUrl,
      meta: entry.meta,
      bounds: entry.win.getBounds(),
      opacity: entry.opacityBeforeThrough
    })
    if (closedHistory.length > CLOSED_HISTORY_LIMIT) closedHistory.shift()
  }
  if (!entry.win.isDestroyed()) entry.win.destroy()
}

/** 创建贴图窗并返回 id；窗口位置、尺寸由调用方给初值，之后贴图页经 set-bounds 自行调整 */
export function showPin(payload: PinShowPayload): { id: string; width: number; height: number } {
  const { pluginId, page } = payload ?? {}
  if (typeof pluginId !== 'string' || !PLUGIN_ID_RE.test(pluginId)) throw new Error('非法插件标识')
  const safe = typeof page === 'string' ? page.replace(/^\/+/, '') : ''
  if (!PIN_PAGE_RE.test(safe) || safe.includes('..')) throw new Error('非法贴图页路径')
  const dataUrl = typeof payload.dataUrl === 'string' && payload.dataUrl ? payload.dataUrl : null
  if (dataUrl && !decodeDataUri(dataUrl)) throw new Error('贴图内容必须是图片 data URI')
  const meta = sanitizeMeta(payload.meta)
  if (!dataUrl && !meta) throw new Error('贴图内容不能为空')

  const cursor = screen.getCursorScreenPoint()
  const workArea = screen.getDisplayNearestPoint(cursor).workArea
  const { width, height } = fitSize(payload.width ?? 320, payload.height ?? 240, workArea)
  const x = Number.isFinite(payload.x) ? Math.round(payload.x as number) : workArea.x + Math.round((workArea.width - width) / 2)
  const y = Number.isFinite(payload.y) ? Math.round(payload.y as number) : workArea.y + Math.round((workArea.height - height) / 2)
  const id = `pin-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    frame: false,
    transparent: true,
    resizable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  // 贴图窗不出现在后续截屏里
  win.setContentProtection(true)
  const entry: PinEntry = { id, pluginId, page: safe, win, dataUrl, meta, opacity: 1, opacityBeforeThrough: 1 }
  pins.set(id, entry)
  win.on('closed', () => {
    // 正常关闭已走 closePin；渲染进程崩溃等意外销毁在这里兜底，不进恢复历史
    if (pins.delete(id)) closedHistory.length = Math.min(closedHistory.length, CLOSED_HISTORY_LIMIT)
  })
  win.webContents.once('render-process-gone', () => { if (!win.isDestroyed()) closePin(id, false) })
  void win.loadURL(`plugin://${pluginId}/${safe}?pin=${id}&t=${Date.now()}`)
  return { id, width, height }
}

/** getType 的重载允许返回书签对象；按结构判断是不是二进制内容 */
async function blobOf(item: Electron.ClipboardItem, type: string): Promise<Blob | null> {
  const value = await item.getType(type)
  return typeof (value as Blob).arrayBuffer === 'function' ? (value as Blob) : null
}

/** 剪贴板里复制的文件路径：资源管理器复制文件时会带上 Windows 的 FileNameW 原始格式，
 *  Electron 45 的异步剪贴板把它暴露为 osclipboard 自定义类型 */
async function clipboardFiles(items: Electron.ClipboardItem[]): Promise<string[]> {
  for (const item of items) {
    const type = item.types.find((t) => /FileNameW|CF_HDROP/.test(t))
    if (!type) continue
    try {
      const blob = await blobOf(item, type)
      if (!blob) continue
      // 空字符分隔的 UTF-16LE 路径列表；首个元素是 DROPFILES 结构头，取其中所有绝对路径即可
      const text = Buffer.from(await blob.arrayBuffer()).toString('utf16le')
      const files = text.split('\0').map((s) => s.trim()).filter((s) => path.isAbsolute(s))
      if (files.length) return files
    } catch {
      /* 读不了原始格式就当作没有文件 */
    }
  }
  return []
}

function fileSize(file: string): number {
  try { return fs.statSync(file).size } catch { return 0 }
}

/**
 * 读剪贴板并贴出（PixPin「贴图」Ctrl+2）：位图 → 图片贴图；复制的图片文件 → 图片贴图；
 * 其它文件 → 文件贴图（meta.files）；文字 → 文本贴图（meta.text，是否颜色值由贴图页判断）。
 * 剪贴板没有可贴内容时返回 null。
 */
export async function pinFromClipboard(
  payload: { pluginId: string; page: string }
): Promise<{ id: string; width: number; height: number } | null> {
  const items = await clipboard.read().catch(() => [] as Electron.ClipboardItem[])
  for (const item of items) {
    const imageType = item.types.find((t) => t.startsWith('image/'))
    if (!imageType) continue
    try {
      const blob = await blobOf(item, imageType)
      if (!blob) continue
      const bytes = Buffer.from(await blob.arrayBuffer())
      const { width, height } = nativeImage.createFromBuffer(bytes).getSize()
      return showPin({ ...payload, dataUrl: `data:${imageType};base64,${bytes.toString('base64')}`, width, height })
    } catch {
      /* 这一项读不出图像，继续看下一项 */
    }
  }
  const files = await clipboardFiles(items)
  const ext = files.length === 1 ? path.extname(files[0]).toLowerCase() : ''
  if (ext && IMAGE_MIME[ext]) {
    try {
      const bytes = fs.readFileSync(files[0])
      const { width, height } = nativeImage.createFromBuffer(bytes).getSize()
      return showPin({
        ...payload,
        dataUrl: `data:${IMAGE_MIME[ext]};base64,${bytes.toString('base64')}`,
        width,
        height,
        meta: { kind: 'image', source: files[0] }
      })
    } catch {
      /* 读不了（已删除、无权限）就按文件贴图处理 */
    }
  }
  if (files.length) {
    return showPin({
      ...payload,
      width: 380,
      height: Math.min(560, 28 + files.length * 44),
      meta: { kind: 'file', files: files.map((file) => ({ path: file, name: path.basename(file), size: fileSize(file) })) }
    })
  }
  const text = (await clipboard.readText().catch(() => '')).trim()
  if (!text) return null
  return showPin({ ...payload, width: 380, height: 120, meta: { kind: 'text', text: text.slice(0, 100_000) } })
}

/** 恢复最近关闭的贴图（PixPin Ctrl+3）：回到关闭前的位置、尺寸与不透明度 */
export function restoreLastPin(): { id: string } | null {
  const last = closedHistory.pop()
  if (!last) return null
  const shown = showPin({
    pluginId: last.pluginId,
    page: last.page,
    dataUrl: last.dataUrl,
    meta: last.meta,
    width: last.bounds.width,
    height: last.bounds.height,
    x: last.bounds.x,
    y: last.bounds.y
  })
  const entry = pins.get(shown.id)
  if (entry && last.opacity < 1) {
    entry.opacity = last.opacity
    entry.win.setOpacity(last.opacity)
  }
  return { id: shown.id }
}

/** 关闭全部贴图（可逐张经 restoreLastPin 找回） */
export function closeAllPins(): number {
  const count = pins.size
  for (const id of [...pins.keys()]) closePin(id)
  return count
}

export function registerPinIpc(): void {
  ipcMain.handle('pin:show', (_e, payload: PinShowPayload) => showPin(payload))

  ipcMain.handle('pin:get', (_e, id: string): { dataUrl: string | null; meta: PinMeta | null } | null => {
    const entry = pins.get(String(id))
    return entry ? { dataUrl: entry.dataUrl, meta: entry.meta } : null
  })

  ipcMain.handle('pin:get-bounds', (_e, id: string): Electron.Rectangle | null => {
    const entry = pins.get(String(id))
    if (!entry || entry.win.isDestroyed()) return null
    return entry.win.getBounds()
  })

  ipcMain.handle(
    'pin:set-bounds',
    (_e, payload: { id: string; x?: number; y?: number; width?: number; height?: number }) => {
      const entry = pins.get(String(payload?.id))
      if (!entry || entry.win.isDestroyed()) return null
      const cur = entry.win.getBounds()
      const next = fitSize(payload.width ?? cur.width, payload.height ?? cur.height, screen.getPrimaryDisplay().workArea)
      entry.win.setBounds({
        x: Number.isFinite(payload.x) ? Math.round(payload.x as number) : cur.x,
        y: Number.isFinite(payload.y) ? Math.round(payload.y as number) : cur.y,
        width: next.width,
        height: next.height
      })
      return entry.win.getBounds()
    }
  )

  // 不透明度（PixPin：Ctrl+滚轮，10%–100%）
  ipcMain.handle('pin:set-opacity', (_e, payload: { id: string; opacity: number }) => {
    const entry = pins.get(String(payload?.id))
    if (!entry || entry.win.isDestroyed() || !Number.isFinite(payload.opacity)) return null
    entry.opacity = Math.min(1, Math.max(0.1, payload.opacity as number))
    entry.win.setOpacity(entry.opacity)
    return entry.opacity
  })

  // 鼠标穿透：点击落到下方窗口；forward 让贴图页仍能收到 mousemove，以便显示「退出穿透」的小工具条
  ipcMain.handle('pin:set-ignore-mouse', (_e, payload: { id: string; ignore: boolean }) => {
    const entry = pins.get(String(payload?.id))
    if (!entry || entry.win.isDestroyed()) return null
    const ignore = payload?.ignore === true
    entry.win.setIgnoreMouseEvents(ignore, { forward: true })
    // 穿透的贴图不该抢键盘焦点
    entry.win.setFocusable(!ignore)
    return ignore
  })

  ipcMain.handle('pin:set-always-on-top', (_e, payload: { id: string; on: boolean }) => {
    const entry = pins.get(String(payload?.id))
    if (!entry || entry.win.isDestroyed()) return null
    const on = payload?.on !== false
    if (on) entry.win.setAlwaysOnTop(true, 'screen-saver')
    else entry.win.setAlwaysOnTop(false)
    return on
  })

  // 隐藏/显示所有贴图（PixPin「隐藏/显示所有贴图窗口」）：隐藏的贴图仍保持未关闭
  ipcMain.handle('pin:set-all-visible', (_e, payload: { visible: boolean }) => {
    let count = 0
    for (const entry of pins.values()) {
      if (entry.win.isDestroyed()) continue
      if (payload?.visible === false) entry.win.hide()
      else entry.win.showInactive()
      count++
    }
    return count
  })

  // 贴图复制进系统剪贴板（Electron 45 异步 ClipboardItem API）
  ipcMain.handle('pin:copy', async (_e, id: string): Promise<{ ok: boolean; message?: string }> => {
    const entry = pins.get(String(id))
    if (!entry) return { ok: false, message: '贴图不存在' }
    const decoded = entry.dataUrl ? decodeDataUri(entry.dataUrl) : null
    if (!decoded) return { ok: false, message: '贴图内容无效' }
    try {
      await clipboard.write([
        new ClipboardItem({
          [decoded.mime]: new Blob([new Uint8Array(decoded.bytes)], { type: decoded.mime })
        })
      ])
      return { ok: true }
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : '写入剪贴板失败' }
    }
  })

  ipcMain.handle('pin:close', (_e, id: string) => {
    closePin(String(id))
  })

  ipcMain.handle('pin:close-all', () => {
    closeAllPins()
  })

  ipcMain.handle('pin:list', () => {
    const out: { id: string; bounds: Electron.Rectangle; meta: PinMeta | null }[] = []
    for (const [id, entry] of pins) {
      if (!entry.win.isDestroyed()) out.push({ id, bounds: entry.win.getBounds(), meta: entry.meta })
    }
    return out
  })

  ipcMain.handle('pin:restore-last', (): { id: string } | null => restoreLastPin())

  // 文件贴图：打开 / 在资源管理器中定位 / 复制路径（路径来自用户自己复制的文件）
  ipcMain.handle('pin:shell', async (_e, payload: { id: string; action: 'open' | 'reveal' | 'copy-path'; path?: string }) => {
    const entry = pins.get(String(payload?.id))
    if (!entry) return { ok: false, message: '贴图不存在' }
    const known = Array.isArray(entry.meta?.files)
      ? (entry.meta.files as { path?: unknown }[]).map((f) => f?.path)
      : []
    const file = typeof payload?.path === 'string' && known.includes(payload.path) ? payload.path : String(known[0] ?? '')
    if (!path.isAbsolute(file)) return { ok: false, message: '文件路径无效' }
    if (payload?.action === 'open') {
      const err = await shell.openPath(file)
      return err ? { ok: false, message: err } : { ok: true }
    }
    if (payload?.action === 'reveal') { shell.showItemInFolder(file); return { ok: true } }
    if (payload?.action === 'copy-path') { await clipboard.writeText(file); return { ok: true } }
    return { ok: false, message: '不支持的操作' }
  })

  // 贴出剪贴板（工作台按钮入口；全局快捷键走 shortcuts.ts 的同一实现）
  ipcMain.handle('pin:from-clipboard', (_e, payload: { pluginId: string; page: string }) => pinFromClipboard(payload))

  // 原生右键菜单：贴图窗口可能很小，页面自绘的菜单会被窗口边界裁掉，所以交给系统绘制。
  // 返回被点选的菜单项 id；取消或点别处返回 null。
  ipcMain.handle('pin:menu', async (e, payload: { id: string; items: { id?: string; label?: string; type?: string; checked?: boolean }[] }) => {
    const entry = pins.get(String(payload?.id))
    if (!entry || entry.win.isDestroyed() || entry.win.webContents !== e.sender) return null
    if (!Array.isArray(payload.items) || payload.items.length > 60) return null
    return new Promise((resolve) => {
      const template: Electron.MenuItemConstructorOptions[] = payload.items.map((item) => {
        if (item?.type === 'separator') return { type: 'separator' }
        const label = String(item?.label ?? '').slice(0, 80)
        const base = { label, checked: item?.type === 'checkbox' ? item.checked === true : undefined, enabled: true }
        return { ...base, type: item?.type === 'checkbox' ? ('checkbox' as const) : ('normal' as const), click: () => resolve(item?.id ?? null) }
      })
      Menu.buildFromTemplate(template).popup({ window: entry.win, callback: () => resolve(null) })
    })
  })
}
