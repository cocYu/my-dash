/** Per-capture presentation settings; never apply them to source frames used for stitching. */
export interface CaptureAppearance {
  rounded: boolean
  radius: number
  shell: string
}

/** 显示器本地逻辑坐标（遮罩页坐标）的矩形与点；主进程、preload、插件页共用 */
export interface CaptureRect {
  x: number
  y: number
  w: number
  h: number
}

export interface CapturePoint {
  x: number
  y: number
}

/** capture:detect-at 的结果：光标下窗口/界面元素的矩形链（由内向外），末项即所在窗口 */
export interface CaptureDetectResult {
  chain: CaptureRect[]
  window: CaptureRect
}

/** 长截图期间主进程转发的全局按键动作（对齐 PixPin 长截图快捷键） */
export type LongshotKey =
  | 'auto'
  | 'cropTop'
  | 'cropBottom'
  | 'startStop'
  | 'edit'
  | 'cancel'
  | 'copy'
  | 'pin'
  | 'save'
  | 'quickSave'
  | 'ocr'
