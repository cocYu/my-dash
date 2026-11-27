/** Real Electron/IPC/Vue smoke test. Build electron-vite (and backend:dev) first.
 * Uses a synthetic screen and temporary appData; never reads the user's desktop or library.
 * UI auto-detection is disabled (MYDASH_UI_DETECT=0) so the selection is driven by the scripted drag,
 * and no global hotkeys are registered, so nothing is swallowed on the user's desktop.
 */
import { _electron as electron } from 'playwright-core'
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import assert from 'node:assert/strict'
import Jimp from 'jimp'
const root = fileURLToPath(new URL('../', import.meta.url))
const temp = await mkdtemp(path.join(tmpdir(), 'capture-e2e-'))
const entry = path.join(temp, 'boot.cjs'), fixture = path.join(temp, 'fixture.png')
await writeFile(entry, `const {app}=require('electron');app.setPath('appData',${JSON.stringify(temp)});app.setAppPath(${JSON.stringify(root)});require(${JSON.stringify(path.join(root,'out/main/index.js'))});`)
await new Jimp(800, 600, 0x35ab85ff).writeAsync(fixture)
let app
try {
  app = await electron.launch({args:[entry], env:{...process.env,MYDASH_CAPTURE_TEST_IMAGE:fixture,MYDASH_UI_DETECT:'0'},timeout:20000})
  const main = await app.firstWindow(), errors = []
  main.setDefaultTimeout(7000)
  const crash = (...args) => { errors.push(args.map(String).join(' ')); console.error(...args) }
  main.on('pageerror', e => crash('pageerror:', String(e)))
  main.on('console', m => { if(m.type()==='error' && !/favicon|ERR_|net::/.test(m.text())) crash('console:', m.text()) })
  // Windows opened later (overlay, long screenshot bar, pins) report their errors the same way.
  app.on('window', page => { page.on('pageerror', e => crash('pageerror:', String(e))); page.on('console', m => { if(m.type()==='error' && !/favicon|ERR_|net::/.test(m.text())) crash('console:', m.text()) }) })
  await main.locator('#app[data-v-app]').waitFor()
  await main.evaluate(dir=>window.api.plugins.kv('screenshot-tool','set','settings',{saveDir:dir,longshot:{hotkeys:false},pinHotkey:{enabled:false}}),temp)
  const kv = (op, key, value) => main.evaluate(([op,key,value]) => window.api.plugins.kv('screenshot-tool',op,key,value), [op,key,value])
  async function waitHistory(source, previousId) {
    let list
    for (let i=0;i<140;i++) {
      list = await kv('get','history')
      if(list?.[0]?.source===source && list[0].id!==previousId) return list
      await new Promise(resolve=>setTimeout(resolve,50))
    }
    const messages = await main.locator('.el-message__content').allInnerTexts().catch(() => [])
    throw new Error(`History never received ${source}; have ${JSON.stringify(list?.map(m=>[m.source,m.width,m.height]))}; messages ${JSON.stringify(messages)}; errors ${JSON.stringify(errors)}`)
  }
  await main.evaluate(() => { location.hash='/toolbox/screenshot-tool:screenshot' })
  const desk = main.locator('.st-workspace'); await desk.waitFor({timeout:12000})
  await main.emulateMedia({reducedMotion:'reduce'})
  await desk.evaluate(el=>{el.style.maxWidth='375px';document.documentElement.classList.add('dark')})
  assert(await desk.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'capture UI should fit a narrow tool pane')
  await desk.evaluate(el=>{el.style.maxWidth='';document.documentElement.classList.remove('dark')})
  await desk.getByRole('button',{name:'设置',exact:true}).click()
  await desk.getByText('截图历史条数',{exact:true}).waitFor()
  for (const title of ['保存','截图','贴图','长截图','快捷键']) assert(await desk.getByRole('heading',{name:title,exact:true}).count()===1,`settings should have one "${title}" section`)
  await desk.getByRole('button',{name:'工作台',exact:true}).click()
  await desk.locator('input[type=file]').setInputFiles(fixture)
  await desk.getByText('导入 · 800 × 600 px',{exact:true}).waitFor()
  assert(await desk.getByRole('button',{name:'复制',exact:true}).first().isEnabled())
  assert(await desk.getByRole('button',{name:'快速保存',exact:true}).count()===1,'quick save appears once a directory is set')
  await desk.getByRole('button',{name:'历史 · 1'}).click()
  await desk.getByRole('button',{name:'打开截图'}).click()
  await desk.getByRole('button',{name:'铅笔',exact:true}).click()
  await desk.locator('.st-ed-canvas').scrollIntoViewIfNeeded()
  const box=await desk.locator('.st-ed-canvas').boundingBox()
  await main.mouse.move(box.x+30,box.y+20);await main.mouse.down();await main.mouse.move(box.x+120,box.y+60,{steps:4});await main.mouse.up()
  await desk.getByRole('button',{name:'撤销',exact:true}).click();await desk.getByRole('button',{name:'重做',exact:true}).click()
  await desk.getByRole('button',{name:'历史 · 1'}).click();await desk.getByRole('button',{name:'删除',exact:true}).click()
  await desk.getByText('暂无截图历史',{exact:false}).waitFor()
  // No workspace mounted when the overlay sends its final PNG.
  await main.evaluate(()=>{location.hash='/'})
  await desk.waitFor({state:'detached'})
  const openOverlay = async (delay = 0) => {
    const opening = app.waitForEvent('window')
    await main.evaluate(delaySeconds => window.api.capture.startRegion({pluginId:'screenshot-tool', delaySeconds}), delay)
    const overlay=await opening; await overlay.locator('body.ready').waitFor();return overlay
  }
  /** 选区在图像上的像素矩形（与遮罩页的换算一致），用来核对导出的 PNG 尺寸 */
  const imageRect = overlay => overlay.evaluate(() => {
    const r=document.getElementById('selwrap').getBoundingClientRect(), f=document.getElementById('freeze')
    const sx=f.width/innerWidth, sy=f.height/innerHeight
    return { w:Math.round((r.x+r.width)*sx)-Math.round(r.x*sx), h:Math.round((r.y+r.height)*sy)-Math.round(r.y*sy) }
  })
  const start = Date.now()
  let overlay=await openOverlay(3)
  assert(Date.now()-start >= 3000, 'delay must reach main process')
  await overlay.mouse.move(100,120); await overlay.mouse.down(); await overlay.mouse.move(420,360,{steps:4}); await overlay.mouse.up()
  await overlay.locator('body.editing').waitFor()
  // The selection has eight handles, and the info bar + toolbar sit on either side of it.
  assert.equal(await overlay.locator('#selhit i:visible').count(),8)
  const geometry = await overlay.evaluate(() => ['infobar','selwrap','toolbar'].map(id => document.getElementById(id).getBoundingClientRect().toJSON()))
  assert(geometry[0].bottom <= geometry[1].top && geometry[2].top >= geometry[1].bottom,'info bar above, toolbar below the selection')
  // In select mode, dragging an empty spot inside the selection moves it.
  const before = await overlay.locator('#selwrap').boundingBox()
  await overlay.mouse.move(before.x+50,before.y+200); await overlay.mouse.down(); await overlay.mouse.move(before.x+150,before.y+200,{steps:4}); await overlay.mouse.up()
  const moved = await overlay.locator('#selwrap').boundingBox()
  assert.equal(Math.round(moved.x-before.x),100,'the selection moves with the pointer in select mode')
  assert.equal(Math.round(moved.y-before.y),0)
  // Dragging the bottom-right handle resizes the selection.
  await overlay.mouse.move(moved.x+moved.width,moved.y+moved.height); await overlay.mouse.down(); await overlay.mouse.move(moved.x+moved.width+60,moved.y+moved.height+40,{steps:4}); await overlay.mouse.up()
  assert.deepEqual(await overlay.locator('#selwrap').evaluate(el=>[el.offsetWidth,el.offsetHeight]),[380,280])
  // The info bar accepts a typed width.
  await overlay.locator('#infobar button[data-edit="size"]').click()
  await overlay.getByLabel('宽度',{exact:true}).fill('180'); await overlay.getByLabel('宽度',{exact:true}).press('Enter')
  assert.equal(await overlay.locator('#selwrap').evaluate(el=>el.offsetWidth),180)
  // Space hides the bars; F1 shows the shortcut hints.
  await overlay.keyboard.press('Space')
  assert.equal(await overlay.locator('#toolbar').isVisible(),false)
  await overlay.keyboard.press('Space'); await overlay.keyboard.press('F1')
  assert.equal(await overlay.locator('#hints').isVisible(),true)
  await overlay.keyboard.press('F1')
  await overlay.getByRole('button',{name:'阴影、边框与外壳'}).click()
  const options=overlay.getByRole('dialog',{name:'截图外观'})
  await options.getByLabel('截图圆角').check();await options.getByLabel('半径（px）').fill('20')
  await options.getByRole('button',{name:'应用外观'}).click()
  await overlay.keyboard.press('Shift+Digit4') // step number
  const size = () => overlay.getByRole('spinbutton',{name:'大小',exact:true})
  await size().fill('32');await size().press('Tab')
  await overlay.getByLabel('附带说明文字').click()
  await overlay.locator('#anno').click({position:{x:20,y:22}});await overlay.locator('#anno').click({position:{x:92,y:40}})
  const caption=overlay.getByLabel('步骤说明');await caption.fill('第一步');await caption.press('Escape') // Esc finishes text; Enter is a newline
  const expected = await imageRect(overlay)
  await Promise.all([overlay.waitForEvent('close'),overlay.locator('#toolbar [aria-label="快速保存（Ctrl+Shift+S）"]').click()])
  const [item]=await waitHistory('region')
  assert.equal(item.source,'region');assert.equal(item.width,expected.w);assert.equal(item.height,expected.h)
  const png=await Jimp.read(await readFile(path.join(temp,'mydash','plugins','files','screenshot-tool',item.id+'.png')))
  assert.equal(png.getPixelColor(0,0)&255,0,'rounded PNG must have a transparent corner')
  assert.equal(png.getPixelColor(Math.floor(png.bitmap.width/2),Math.floor(png.bitmap.height/2)),0x35ab85ff,'center must preserve frozen pixels')
  const page = new Jimp(800,750,0x35ab85ff)
  page.blit(new Jimp(800,12,0x405678ff),0,310);page.blit(new Jimp(800,150,0x284589ff),0,600)
  await page.clone().crop(0,0,800,600).writeAsync(fixture)
  overlay=await openOverlay()
  await overlay.keyboard.press('Enter') // Enter in the selection phase = whole screen
  await overlay.locator('body.editing').waitFor()
  await overlay.getByRole('button',{name:'阴影、边框与外壳'}).click()
  await overlay.getByLabel('外壳',{exact:true}).selectOption('frame');await overlay.getByRole('button',{name:'应用外观'}).click()
  const barOpening=app.waitForEvent('window');await overlay.locator('#toolbar [aria-label="长截图（L）"]').click();const bar=await barOpening
  await bar.getByText('1 段 · 800 × 600').waitFor()
  await new Jimp(800,600,0x7e3131ff).writeAsync(fixture)
  await bar.getByText('匹配失败',{exact:false}).waitFor()
  assert.equal(await bar.locator('#stat').innerText(),'1 段 · 800 × 600','a bad frame must not replace the anchor')
  await page.clone().crop(0,150,800,600).writeAsync(fixture)
  await bar.getByText('2 段 · 800 × 750').waitFor()
  await Promise.all([bar.waitForEvent('close'),bar.locator('#btn-edit').click()])
  await desk.getByText('长图 · 800 × 750 px').waitFor()
  await desk.getByRole('button',{name:'快速保存',exact:true}).click()
  const [framed]=await waitHistory('edit');assert.equal(framed.width,904);assert.equal(framed.height,854)
  const withShell=await Jimp.read(path.join(temp,'mydash','plugins','files','screenshot-tool',framed.id+'.png'))
  assert.equal(withShell.getPixelColor(42,42),0xfafafaff,'frame must surround the content')
  await desk.getByRole('button',{name:'截图外观…'}).click()
  const appearance=main.getByRole('dialog',{name:'截图外观'})
  assert.equal(await appearance.getByLabel('外壳',{exact:true}).inputValue(),'frame')
  await appearance.getByLabel('外壳',{exact:true}).selectOption('none');await appearance.getByRole('button',{name:'应用外观'}).click()
  await desk.getByRole('button',{name:'序号',exact:true}).click()
  const size2 = () => desk.getByRole('spinbutton',{name:'大小',exact:true})
  await size2().fill('54');await size2().press('Tab')
  await desk.getByLabel('附带说明文字').click()
  const surface=desk.locator('.st-ed-canvas')
  await surface.click({position:{x:60,y:90}});await desk.getByText('点击说明位置，确定引线终点').waitFor()
  await surface.click({position:{x:160,y:112}})
  const note=desk.getByRole('textbox',{name:'步骤说明'});await note.fill('打开设置');await note.press('Escape')
  await desk.getByRole('button',{name:'选择 / 移动'}).click()
  await surface.click({position:{x:60,y:90}})
  await desk.getByRole('button',{name:'编辑文字'}).click();await note.fill('第二步');await note.press('Escape')
  await size2().fill('60');await size2().press('Tab')
  const green = desk.getByRole('button',{name:'颜色 #2f9e44'}); await green.click();assert.equal(await green.getAttribute('aria-pressed'),'true')
  await desk.getByRole('button',{name:'撤销',exact:true}).click();await desk.getByRole('button',{name:'重做',exact:true}).click()
  await desk.getByRole('button',{name:'快速保存',exact:true}).click()
  const [edited,,original]=await waitHistory('edit',framed.id)
  assert.equal(original.source,'long');assert.equal(edited.width,800);assert.equal(edited.height,750)
  const annotated=await Jimp.read(path.join(temp,'mydash','plugins','files','screenshot-tool',edited.id+'.png'))
  assert.equal(annotated.getPixelColor(0,0),0x35ab85ff);assert.equal(annotated.getPixelColor(50,740),0x284589ff)
  const colors=new Map();annotated.scan(0,0,800,750,function(x,y){const c=this.getPixelColor(x,y);colors.set(c,(colors.get(c)||0)+1)})
  assert(colors.get(0x2f9e44ff)>1500,'recolored badge and leader should be exported');assert(colors.get(0x202328ff)>20,'caption must be in PNG')
  // Pins: a screenshot-sized pin is created at the selection's screen position and can be restored after closing.
  overlay=await openOverlay()
  await overlay.mouse.move(100,120); await overlay.mouse.down(); await overlay.mouse.move(420,360,{steps:4}); await overlay.mouse.up()
  await overlay.locator('body.editing').waitFor()
  const pinOpening=app.waitForEvent('window')
  await overlay.locator('#toolbar [aria-label="贴图（Ctrl+T）"]').click()
  const pin=await pinOpening; await pin.locator('#img').waitFor()
  await pin.waitForFunction(() => document.getElementById('img').naturalWidth > 0)
  const pinSize = await pin.evaluate(() => [innerWidth, innerHeight])
  await pin.mouse.move(60,60); await pin.mouse.wheel(0,-120)
  await pin.waitForFunction(([w,h]) => innerWidth > w && innerHeight > h, pinSize)
  // Close from inside the pin: the window is destroyed by the call itself, so do not await its result.
  pin.evaluate(() => { setTimeout(() => window.api.pin.close(new URLSearchParams(location.search).get('pin')), 0) }).catch(() => {})
  await pin.waitForEvent('close')
  const restored = await main.evaluate(() => window.api.pin.restoreLast())
  assert(restored?.id,'a closed pin can be restored')
  await main.evaluate(id => window.api.pin.close(id), restored.id)
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].hide())
  // Esc cancels the capture: the overlay window is destroyed by the key press itself.
  overlay=await openOverlay()
  await Promise.all([overlay.waitForEvent('close'), overlay.keyboard.press('Escape').catch(() => {})])
  assert.equal(await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].isVisible()),false)
  assert.deepEqual(errors,[])
  console.log('PASS: settings sections, import, history open/delete, annotation undo/redo, overlay handles/layout/move/resize, typed size, bars toggle, hints, appearance, step callout, quick save, region PNG pixels, stitched editor handoff, reversible shell and annotated long PNG, pin zoom + restore')
} finally { if(app) await app.close(); await rm(temp,{recursive:true,force:true}) }
