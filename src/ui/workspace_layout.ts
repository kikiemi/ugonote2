import { q } from '../dom'
import { clamp } from '../lib'
import { pref_layout } from '../prefs'
import { d_sel, d_timeline } from '../h'
import { dirty, st } from '../state/store'
import { layer_rows_limit } from './layer_panel'
import { timeline_step_changed } from './timeline_render'
import { overlay_state } from './overlay_state'
import { workspace_media, workspace_layout_choice, type workspace_profile_t } from './workspace_policy'

export function workspace_layout_render(): void {
  const g = st()
  const profile = workspace_media()
  const body = document.body
  const timeline = g.view.tlopen ? '1' : '0'
  const changed = body.dataset.tl !== timeline
  body.dataset.short = String(profile.short)
  body.dataset.phone = String(profile.phone)
  body.dataset.tablet = String(profile.tablet)
  body.dataset.mobile = String(g.mobile)
  body.dataset.wideTools = String(profile.wide)
  body.dataset.extendedTools = String(profile.extended)
  body.dataset.desktop = String(profile.desktop)
  body.dataset.workspace = profile.landscape ? 'landscape' : profile.wide ? 'wide' : 'portrait'
  body.dataset.layout = workspace_layout_choice(profile, pref_layout())
  body.dataset.tl = timeline
  if (!profile.landscape || changed) q('layer_stack').dataset.open = ''
  body.style.setProperty('--tl_space', Math.round(innerHeight - q('tl').getBoundingClientRect().top) + 'px')
  dock_fit(profile.wide)
  body.dataset.free = g.doc.ratio === 'free' ? '1' : '0'
  body.dataset.vflip = String(g.view.flip ? 1 : 0)
  q('layout_choices').hidden = !profile.choices
  for (const name of ['simple', 'studio']) q('layout_' + name).setAttribute('aria-pressed', String(name.toLowerCase() === body.dataset.layout))
  q('tl_toggle').title = g.view.tlopen ? 'コマ一覧を閉じる' : 'コマ一覧を開く'
  q('tl_toggle').setAttribute('aria-expanded', String(!!g.view.tlopen))
  if (g.view.tlopen && (changed || timeline_step_changed())) dirty(d_timeline)
  layer_stack_layout()
  drawing_menu_layout(profile)
  layer_cover()
  if (overlay_state.context_anchor) workspace_context_layout(q('ctx_menu'), overlay_state.context_anchor)
}

function dock_fit(wide: number): void {
  const dock = q('mobile_tools')
  const row = q('dock_row')
  for (const level of ['0', '1', '2', '3']) {
    document.body.dataset.dockFit = level
    if (!wide || dock.scrollHeight <= dock.clientHeight + 1 && row.scrollHeight <= row.clientHeight + 1) return
  }
}

function sheet_page_views(panel: HTMLElement, body: HTMLElement): (() => void)[] {
  if (body.id === 'tool_options') {
    const page = body.dataset.toolPage
    const detail = body.dataset.toolDetail
    const show = (name: string | undefined, is_detail: string | undefined) => () => {
      body.dataset.toolPage = name
      body.dataset.toolDetail = is_detail
    }
    const tabs = [...panel.querySelectorAll<HTMLElement>('button[data-tool-page]')].filter(tab => !tab.hidden)
    return [...tabs.map(tab => show(tab.dataset.toolPage, tab.dataset.toolPage === 'detail' ? '1' : '0')), show(page, detail)]
  }
  const pages = [...body.querySelectorAll<HTMLElement>(':scope > [data-sheet-page]')]
  const shown = pages.find(page => !page.hidden)
  const show = (target: HTMLElement | undefined) => () => {
    for (const page of pages) page.hidden = page !== target
  }
  return [...pages.map(show), show(shown)]
}

const layer_rows_least = 2

const sheet_heights = new Map<string, { key: string, height: number }>()

function sheet_key(panel: HTMLElement): string {
  const g = st()
  const p = g.pen
  const tabs = [...panel.querySelectorAll<HTMLElement>('[data-tool-page], [data-sheet-tab]')].filter(tab => !tab.hidden).map(tab => tab.dataset.toolPage || tab.dataset.sheetTab).join(',')
  return [p.tool, g.doc.mode, panel.style.width, innerWidth, innerHeight, tabs, p.native_tip >= 8, p.native_eraser >= 8, p.custom.length, p.pal_mode, g.doc.lord.length, panel.dataset.sample, panel.dataset.tight, panel.dataset.rows].join('|')
}

function sheet_natural(panel: HTMLElement): number {
  const key = sheet_key(panel)
  const known = sheet_heights.get(panel.id)
  if (known && known.key === key) return known.height
  const height = sheet_measure(panel)
  sheet_heights.set(panel.id, { key, height })
  return height
}

function sheet_fit(panel: HTMLElement, space: number): number {
  let natural = sheet_natural(panel)
  for (const level of ['1', '1 2', '1 2 3']) {
    if (natural <= space) break
    panel.dataset.tight = level
    natural = sheet_natural(panel)
  }
  if (panel.id !== 'pop_layer' || natural <= space) return natural
  const rows = panel.querySelectorAll<HTMLElement>('.lrow')
  let limit = rows.length - 1
  while (limit > layer_rows_least && natural > space) {
    limit = Math.max(layer_rows_least, limit - Math.max(1, Math.ceil((natural - space) / rows[0].offsetHeight)))
    panel.dataset.rows = String(limit)
    layer_rows_limit(limit)
    natural = sheet_natural(panel)
  }
  return natural
}

function sheet_measure(panel: HTMLElement): number {
  const body = panel.querySelector<HTMLElement>('#tool_options, .sheet_body, .pop_body')
  if (!body) return panel.offsetHeight
  const scroll = body.scrollTop
  panel.style.height = ''
  panel.style.maxHeight = 'none'
  body.style.flex = '0 0 0px'
  let height = 0
  for (const show of sheet_page_views(panel, body)) {
    show()
    height = Math.max(height, panel.offsetHeight - body.offsetHeight + body.scrollHeight)
  }
  body.style.flex = ''
  body.scrollTop = scroll
  return height
}

function dock_floor(row: DOMRect, bottom: number): number {
  const dock = q('mobile_tools').getBoundingClientRect()
  return dock.width > dock.height && dock.top > row.bottom ? dock.top - 8 : bottom
}

function anchored_panel_layout(panel: HTMLElement, anchor: HTMLElement, beside: number): void {
  const rect = anchor.getBoundingClientRect()
  const safe = getComputedStyle(q('app'))
  const left = Math.max(8, parseFloat(safe.getPropertyValue('--safe_left')) || 0)
  const right = innerWidth - Math.max(8, parseFloat(safe.getPropertyValue('--safe_right')) || 0)
  const top = Math.max(8, parseFloat(safe.getPropertyValue('--safe_top')) || 0)
  let bottom = innerHeight - Math.max(8, parseFloat(getComputedStyle(q('tl')).paddingBottom) || 0)
  const drawing = panel.classList.contains('drawing_bench')
  const fixed = panel.classList.contains('sheet')
  if ((drawing || fixed && beside) && st().view.tlopen) {
    const timeline = q('frame_panel').getBoundingClientRect().top - 8
    if (timeline >= top + 200) bottom = Math.min(bottom, timeline)
  }
  panel.style.width = ''
  panel.style.height = ''
  panel.style.bottom = ''
  panel.dataset.cover = ''
  panel.dataset.side = ''
  panel.dataset.tight = ''
  if (panel.id === 'pop_layer') {
    panel.dataset.rows = ''
    layer_rows_limit(0)
  }
  panel.style.maxHeight = bottom - top + 'px'
  panel.style.overflowY = fixed ? 'hidden' : 'auto'
  panel.style.transform = 'none'
  const width = Math.min(panel.offsetWidth, drawing ? 440 : 380, right - left)
  panel.style.width = width + 'px'
  if (panel.classList.contains('bottom_bar') && document.body.dataset.phone === '1') {
    panel.style.width = right - left + 'px'
    panel.style.left = left + 'px'
    panel.style.top = bottom - panel.offsetHeight + 'px'
    return
  }
  const group = anchor.closest('#mobile_tools, #layer_stack')?.getBoundingClientRect() || rect
  const space_right = right - group.right - 8
  const space_left = group.left - left - 8
  if (beside && Math.max(space_right, space_left) >= Math.min(width, 220)) {
    const use_right = space_right >= Math.min(width, 220)
    panel.style.width = Math.min(width, use_right ? space_right : space_left) + 'px'
    panel.dataset.side = fixed ? '1' : ''
    const height = fixed ? Math.min(bottom - top, sheet_fit(panel, bottom - top)) : Math.min(panel.offsetHeight, bottom - top)
    const start = clamp(rect.top, top, Math.max(top, bottom - height))
    panel.style.maxHeight = bottom - start + 'px'
    panel.style.left = (use_right ? group.right + 8 : group.left - panel.offsetWidth - 8) + 'px'
    panel.style.top = start + 'px'
    return
  }
  const row = group.width > group.height ? group : rect
  const floor = fixed ? dock_floor(row, bottom) : bottom
  const above = Math.max(0, row.top - top - 8)
  const below = Math.max(0, floor - row.bottom - 8)
  const wanted = fixed ? Math.min(Math.max(above, below), sheet_fit(panel, Math.max(above, below))) : panel.offsetHeight
  const use_above = above >= wanted || above >= below
  const space = use_above ? above : below
  panel.style.left = clamp(rect.right - panel.offsetWidth, left, right - panel.offsetWidth) + 'px'
  if (fixed && use_above) {
    const cover = sheet_natural(panel) > space
    panel.dataset.cover = cover ? '1' : ''
    panel.style.maxHeight = (cover ? bottom - top : space) + 'px'
    panel.style.top = 'auto'
    panel.style.bottom = (cover ? innerHeight - bottom : innerHeight - row.top + 8) + 'px'
    return
  }
  if (fixed) {
    const natural = sheet_natural(panel)
    const cover = natural > space
    const room = !cover ? space : natural > floor - top ? bottom - top : floor - top
    panel.dataset.cover = cover ? '1' : ''
    panel.style.height = Math.min(natural, room) + 'px'
    panel.style.maxHeight = room + 'px'
    panel.style.top = (cover ? top : use_above ? row.top - panel.offsetHeight - 8 : row.bottom + 8) + 'px'
    return
  }
  panel.style.maxHeight = space + 'px'
  panel.style.top = (use_above ? row.top - panel.offsetHeight - 8 : row.bottom + 8) + 'px'
}

function pop_anchor_layout(): void {
  if (!overlay_state.anchor) return
  if (!overlay_state.pop) return
  const panel = q(overlay_state.pop)
  const layer_side = getComputedStyle(q('live_layer_tabs')).flexDirection === 'column' || document.body.dataset.workspace === 'landscape'
  const beside = panel.classList.contains('drawing_bench') || overlay_state.pop === 'pop_mark' || overlay_state.pop === 'pop_tf' || overlay_state.pop === 'pop_layer' && layer_side ? 1 : 0
  anchored_panel_layout(q(overlay_state.pop), overlay_state.anchor, beside)
}

function drawing_menu_layout(profile: workspace_profile_t): void {
  const dock = q('mobile_tools')
  const drawing = overlay_state.pop === 'pop_tool' || overlay_state.pop === 'pop_color' || overlay_state.pop === 'pop_tf'
  const rail = q('rail').classList.contains('on')
  document.body.dataset.toolbox = rail ? '1' : '0'
  const active = drawing || rail
  document.body.dataset.drawingMenu = active ? '1' : '0'
  document.body.dataset.pop = overlay_state.pop
  dirty(d_sel)
  if (drawing) {
    document.body.dataset.drawingLayout = 'anchored'
    for (const button of dock.querySelectorAll<HTMLElement>('button')) button.setAttribute('aria-expanded', String(button === overlay_state.anchor))
    pop_anchor_layout()
    return
  }
  if (profile.wide) {
    document.body.dataset.drawingLayout = rail ? 'split' : 'sheet'
  } else {
    const full = rail && (innerWidth < 960 || innerHeight <= 520)
    const split = !full && rail && innerWidth > innerHeight && innerWidth >= 640 && innerHeight >= 301
    document.body.dataset.drawingLayout = full ? 'full' : split ? 'split' : 'sheet'
    if (split) {
      const rect = dock.getBoundingClientRect()
      document.documentElement.style.setProperty('--drawing_bay_right', `${innerWidth - rect.left + 14}px`)
    }
  }
  toolbox_fit(rail)
  for (const button of dock.querySelectorAll<HTMLElement>('button')) button.setAttribute('aria-expanded', String(button === overlay_state.anchor && !!overlay_state.pop || button.getAttribute('aria-controls') === 'rail' && rail))
  if (overlay_state.anchor) overlay_state.anchor.setAttribute('aria-expanded', 'true')
  pop_anchor_layout()
}

let toolbox_key = ''

function toolbox_fit(open: boolean): void {
  const body = document.body
  if (!open) {
    toolbox_key = ''
    body.dataset.toolboxFit = ''
    return
  }
  const key = [innerWidth, innerHeight, body.dataset.tl, body.dataset.layout, body.dataset.drawingLayout, body.dataset.extendedTools].join('|')
  if (key === toolbox_key) return
  toolbox_key = key
  body.dataset.toolboxFit = ''
  const box = q('rail').querySelector<HTMLElement>('.toolbox_body')!
  const pages = [...q('rail').querySelectorAll<HTMLElement>('[data-toolbox-panel]')]
  const shown = pages.map(page => page.hidden)
  const tall = (): boolean => pages.some(page => {
    for (const other of pages) other.hidden = other !== page
    return box.scrollHeight > box.clientHeight + 1
  })
  for (const level of ['1', '1 2']) {
    if (!tall()) break
    body.dataset.toolboxFit = level
  }
  features_fit(box, pages)
  pages.forEach((page, i) => { page.hidden = shown[i] })
}

function features_fit(box: HTMLElement, pages: HTMLElement[]): void {
  for (const page of pages) page.hidden = page.dataset.toolboxPanel !== 'features'
  for (const level of ['', '1', '2']) {
    document.body.dataset.featuresFit = level
    if (box.scrollHeight <= box.clientHeight + 1) return
  }
}

export function layer_cover(): void {
  const stack = q('layer_stack')
  const open = document.body.dataset.workspace === 'landscape' && (stack.dataset.open === '1' || overlay_state.pop === 'pop_layer')
  const box = stack.getBoundingClientRect()
  for (const button of document.querySelectorAll<HTMLElement>('.tl_tail .tb, #hd .hbtn')) {
    const r = button.getBoundingClientRect()
    const covered = open && r.left < box.right && box.left < r.right && r.top < box.bottom && box.top < r.bottom
    button.style.visibility = covered ? 'hidden' : ''
  }
}

function layer_stack_layout(): void {
  const stack = q('layer_stack')
  const tabs = q('live_layer_tabs')
  const horizontal = getComputedStyle(tabs).flexDirection === 'row'
  if (horizontal) stack.style.removeProperty('--layer_limit')
  else {
    const area = stack.getBoundingClientRect()
    const column = tabs.getBoundingClientRect()
    let bottom = innerHeight - 8
    for (const element of document.querySelectorAll<HTMLElement>('#frame_panel,#fs,#tl_bar button,#hd button,#mobile_tools button')) {
      if (element.hidden || !element.getClientRects().length) continue
      const rect = element.getBoundingClientRect()
      if (rect.width && rect.height && rect.left < column.right && rect.right > column.left && rect.bottom > area.top) bottom = Math.min(bottom, rect.top - 8)
    }
    stack.style.setProperty('--layer_limit', Math.max(0, bottom - area.top) + 'px')
  }
  layer_tabs_fit(tabs, horizontal)
}

function layer_tabs_fit(tabs: HTMLElement, horizontal: boolean): void {
  const more = q('layer_more')
  const list = tabs.querySelectorAll<HTMLElement>('[data-live-layer]')
  more.hidden = true
  let selected = 0
  for (let i = 0; i < list.length; i++) {
    list[i].hidden = false
    if (list[i].getAttribute('aria-pressed') === 'true') selected = i
  }
  if (!list.length) return
  const over = horizontal ? tabs.scrollWidth > tabs.clientWidth + 1 : tabs.scrollHeight > tabs.clientHeight + 1
  if (!over) return
  more.hidden = false
  const room = horizontal ? tabs.clientWidth : tabs.clientHeight
  const size = horizontal ? parseFloat(getComputedStyle(list[0]).minWidth) : list[selected].offsetHeight
  const gap = parseFloat(getComputedStyle(tabs).gap) || 0
  const shown = clamp(Math.floor((room + gap) / (size + gap)), 1, list.length)
  const first = clamp(selected - (shown >> 1), 0, list.length - shown)
  for (let i = 0; i < list.length; i++) list[i].hidden = i < first || i >= first + shown
  more.textContent = '+' + (list.length - shown)
}

export function workspace_context_layout(m: HTMLElement, anchor: HTMLElement): void {
  anchored_panel_layout(m, anchor, 0)
}
