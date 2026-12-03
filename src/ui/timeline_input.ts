import { thumb_get } from '../thumb'
import { workspace_timeline_set } from './responsive'
import { el, pointer_capture, pointer_release, q, toast } from '../dom'
import { drag_slop, longpress_ms, thumb_w, thumb_h } from '../h'
import { tr } from '../lang'
import { clamp } from '../lib'
import { drag_scroll } from './drag_scroll'
import { modal_addmany, modal_goto, modal_prompt_num } from './modal'
import { modal_range } from './frame_panel'
import { toolbox_open } from './toolbox'
import { sfx_play } from '../snd'
import { dispatch } from '../state/commands/index'
import { anim_playing } from '../state/commands/play'
import { st } from '../state/store'
import { tl_hold_set, tl_index_at } from './timeline_render'
import { ctx_show, ctx_show_above, pop_close, pop_is_anchored, pop_toggle } from './overlay'
import { anim_seek, anim_toggle } from './playback'
import { last_pointer_type, last_pointer_type_set } from './stage_input'


let fs_root: HTMLElement | null = null
const fs_edge = 62
const fs_speed = 17
const fs_lift_touch_ms = 420
const fs_fling_min = 0.04
const fs_fling_decay = 0.997

const fs_idle = 0
const fs_pressed = 1
const fs_sliding = 2
const fs_lifted = 3

type fs_drag_t = {
  phase: number
  from: number
  to: number
  timer: ReturnType<typeof setTimeout> | 0
  sx: number
  sy: number
  x: number
  y: number
  sl: number
  vx: number
  vt: number
  halted: number
  ghost: HTMLElement | null
  pointer_id: number
  captured: number
  touch: number
  from_id: number
  raf: number
}
const fs_drag_idle: fs_drag_t = { phase: fs_idle, from: -1, to: -1, timer: 0, sx: 0, sy: 0, x: 0, y: 0, sl: 0, vx: 0, vt: 0, halted: 0, ghost: null, pointer_id: -1, captured: 0, touch: 0, from_id: -1, raf: 0 }
let fs_drag: fs_drag_t = { ...fs_drag_idle }

type fs_fling_t = {
  raf: number
  v: number
  t: number
  pos: number
}
let fs_fling: fs_fling_t = { raf: 0, v: 0, t: 0, pos: 0 }

function fs_ctx(e: MouseEvent, i: number): void {
  e.preventDefault()
  if (last_pointer_type() === 'touch') return
  dispatch('frame.goto', i)
  ctx_show(e.clientX, e.clientY, [
    { label: '複製', icon: 'dup', fn: () => dispatch('frame.dup', null) },
    { label: 'コピー', icon: 'select', fn: () => dispatch('frame.copy', null) },
    { label: 'はりつけ', icon: 'paste', fn: () => dispatch('frame.paste', null) },
    { label: 'ここからループA', icon: 'ab', fn: () => ab_set_a(i) },
    { label: 'ここまでループB', icon: 'ab', fn: () => ab_set_b(i) },
    { label: '削除', icon: 'trash', fn: () => dispatch('frame.del', null) },
  ])
}

function ab_set_a(i: number): void {
  dispatch('doc.set_loop_a', i)
  toast('ループのはじまり: ' + (i + 1))
}

function ab_set_b(i: number): void {
  dispatch('doc.set_loop_b', i)
  toast('ループのおわり: ' + (i + 1))
}

export function ab_cycle(): void {
  const g = st()
  const cur = g.doc.cur
  if (g.doc.loop_a < 0) {
    ab_set_a(cur)
    return
  }
  if (g.doc.loop_b < 0) {
    if (cur < g.doc.loop_a) {
      ab_set_a(cur)
      return
    }
    ab_set_b(cur)
    return
  }
  dispatch('doc.clear_loop_ab', null)
  toast('A-Bループを解除')
  sfx_play('tap')
}

export function frame_home(): void {
  if (dispatch('frame.goto', 0) === 0) sfx_play('tap')
}

export function frame_last(): void {
  if (dispatch('frame.goto', st().doc.frames.length - 1) === 0) sfx_play('tap')
}

function frame_duplicate(): void {
  dispatch('frame.dup', null)
}

export function loop_toggle(): void {
  dispatch('doc.toggle_loop', null)
  toast(st().doc.loop ? 'ループ再生：オン' : 'ループ再生：オフ')
  sfx_play('tap')
}

function hold_toggle(anchor: HTMLElement): void {
  pop_toggle('pop_hold', anchor)
}

function fps_toggle(anchor: HTMLElement): void {
  pop_toggle('pop_fps', anchor)
}

function timeline_toggle(): void {
  workspace_timeline_set(st().view.tlopen ? 0 : 1)
  sfx_play('tap')
}

function tl_more_open(): void {
  const g = st()
  const button = q('tl_more_btn')
  if (pop_is_anchored(button)) {
    pop_close()
    return
  }
  pop_close()
  const shown = (id: string): number => q(id).getClientRects().length ? 1 : 0
  const items = [
    ...(shown('loop_btn') ? [] : [{ label: tr(g.doc.loop ? 'ループを解除' : 'ループ再生'), icon: 'loop', fn: loop_toggle }]),
    ...(shown('ab_btn') ? [] : [{ label: tr('A-B区間ループ'), icon: 'ab', fn: ab_cycle }]),
    ...(shown('hold_btn') ? [] : [{ label: tr('このコマの表示時間'), icon: 'clock', fn: () => hold_toggle(button) }]),
    { label: tr('コマをうつす'), icon: 'swap', off: g.doc.frames.length <= 1 ? 1 : 0, fn: () => {
      const frame_id = st().doc.frames[st().doc.cur].id
      modal_prompt_num('コマをうつす', 'このコマを何コマ目に置きますか？（1〜' + st().doc.frames.length + '）', st().doc.cur + 1, 1, st().doc.frames.length, v => {
        const from = st().doc.frames.findIndex(frame => frame.id === frame_id)
        if (from >= 0 && dispatch('frame.move', { a: from, b: v - 1 }) === 0) sfx_play('move')
      })
    } },
    { label: tr('まとめて追加'), icon: 'many', fn: modal_addmany },
    { label: tr('まとめてコピー・変更'), icon: 'ab', fn: modal_range },
    { label: tr('コマ番号へとぶ'), icon: 'goto', fn: modal_goto },
    ...(shown('fps_btn') ? [] : [{ label: tr('はやさ'), icon: 'clock', fn: () => fps_toggle(button) }]),
    ...(shown('view_btn') ? [] : [{ label: tr('みえかた'), icon: 'onion', fn: () => toolbox_open('toolbox_onion') }]),
  ]
  ctx_show_above(button, items)
}

function fs_fling_stop(): number {
  if (!fs_fling.raf) return 0
  cancelAnimationFrame(fs_fling.raf)
  fs_fling.raf = 0
  tl_hold_set(0)
  return 1
}

function fs_fling_step(now: number): void {
  const fs = fs_root
  fs_fling.raf = 0
  if (!fs) {
    tl_hold_set(0)
    return
  }
  const dt = Math.min(48, Math.max(0, now - fs_fling.t))
  fs_fling.t = now
  const max = Math.max(0, fs.scrollWidth - fs.clientWidth)
  fs_fling.pos = clamp(fs_fling.pos - fs_fling.v * dt, 0, max)
  fs.scrollLeft = fs_fling.pos
  fs_fling.v *= Math.pow(fs_fling_decay, dt)
  if (Math.abs(fs_fling.v) < fs_fling_min || fs_fling.pos <= 0 || fs_fling.pos >= max) {
    tl_hold_set(0)
    return
  }
  fs_fling.raf = requestAnimationFrame(fs_fling_step)
}

function fs_fling_start(v: number): void {
  const fs = fs_root
  if (!fs || Math.abs(v) < fs_fling_min * 3) return
  fs_fling.v = v
  fs_fling.t = performance.now()
  fs_fling.pos = fs.scrollLeft
  tl_hold_set(1)
  fs_fling.raf = requestAnimationFrame(fs_fling_step)
}

export function fs_drag_clear(): void {
  if (fs_drag.phase === fs_idle && fs_drag.pointer_id < 0 && !fs_drag.timer && !fs_drag.ghost) return
  if (fs_drag.timer) clearTimeout(fs_drag.timer)
  if (fs_drag.raf) cancelAnimationFrame(fs_drag.raf)
  const fs = fs_root
  const pointer_id = fs_drag.pointer_id
  const captured = fs_drag.captured
  if (fs) {
    for (const cell of fs.querySelectorAll<HTMLElement>('.fcell')) {
      cell.classList.remove('drop')
      cell.classList.remove('lift')
    }
  }
  if (fs_drag.ghost) fs_drag.ghost.remove()
  fs_drag = { ...fs_drag_idle }
  if (fs && captured && pointer_id >= 0) pointer_release(fs, pointer_id)
  tl_hold_set(fs_fling.raf ? 1 : 0)
}

function fs_cell_index(cell: HTMLElement | null): number {
  if (!cell) return -1
  const raw = cell.dataset.i
  if (raw === undefined || raw === '') return -1
  const index = Number(raw)
  return index >= 0 ? index : -1
}

function fs_marks(): void {
  const fs = fs_root
  if (!fs) return
  const lifted_on = fs_drag.phase === fs_lifted
  for (const cell of fs.querySelectorAll<HTMLElement>('.fcell')) {
    const index = fs_cell_index(cell)
    const lifted = lifted_on && index >= 0 && st().doc.frames[index]?.id === fs_drag.from_id
    const dropped = lifted_on && index >= 0 && index === fs_drag.to && index !== fs_drag.from
    cell.classList.toggle('lift', lifted)
    cell.classList.toggle('drop', dropped)
  }
}

function fs_ghost_place(): void {
  if (!fs_drag.ghost) return
  fs_drag.ghost.style.left = fs_drag.x - 35 + 'px'
  fs_drag.ghost.style.top = fs_drag.y - 60 + 'px'
}

function fs_hover(): void {
  fs_drag.to = tl_index_at(fs_drag.x)
  fs_marks()
}

function fs_autoscroll(): void {
  fs_drag.raf = 0
  const fs = fs_root
  if (!fs || fs_drag.phase !== fs_lifted) return
  const max = fs.scrollWidth - fs.clientWidth
  if (max > 0) {
    const r = fs.getBoundingClientRect()
    const left = fs_drag.x - r.left
    const right = r.right - fs_drag.x
    let dx = 0
    if (left < fs_edge) dx = -Math.ceil(((fs_edge - Math.max(left, -fs_edge)) / fs_edge) * fs_speed)
    else if (right < fs_edge) dx = Math.ceil(((fs_edge - Math.max(right, -fs_edge)) / fs_edge) * fs_speed)
    if (dx) fs.scrollLeft = clamp(fs.scrollLeft + dx, 0, max)
  }
  fs_hover()
  fs_drag.raf = requestAnimationFrame(fs_autoscroll)
}

function fs_drag_begin(): void {
  const from = st().doc.frames.findIndex(frame => frame.id === fs_drag.from_id)
  if (from < 0) {
    fs_drag_clear()
    return
  }
  fs_drag.from = from
  fs_drag.timer = 0
  fs_drag.phase = fs_lifted
  const canvas = thumb_get(from, 1)
  const ghost = el('div', '', '')
  ghost.id = 'fs_ghost'
  ghost.draggable = false
  const ghost_canvas = document.createElement('canvas')
  ghost_canvas.width = canvas ? canvas.width : thumb_w
  ghost_canvas.height = canvas ? canvas.height : thumb_h
  ghost_canvas.draggable = false
  if (canvas) ghost_canvas.getContext('2d')!.drawImage(canvas, 0, 0)
  ghost.appendChild(ghost_canvas)
  document.body.appendChild(ghost)
  fs_drag.ghost = ghost
  fs_ghost_place()
  fs_marks()
  fs_drag.raf = requestAnimationFrame(fs_autoscroll)
  sfx_play('move')
}

function fs_drag_track(x: number, y: number): void {
  fs_drag.x = x
  fs_drag.y = y
  fs_ghost_place()
  fs_hover()
}

function fs_slide(fs: HTMLElement, x: number, t: number): void {
  const dt = t - fs_drag.vt
  if (dt > 0) {
    const v = (x - fs_drag.x) / dt
    fs_drag.vx = dt > 100 ? v : fs_drag.vx * 0.3 + v * 0.7
    fs_drag.vt = t
  }
  fs_drag.x = x
  fs.scrollLeft = clamp(fs_drag.sl - (x - fs_drag.sx), 0, Math.max(0, fs.scrollWidth - fs.clientWidth))
}

function fs_drag_finish(canceled: number, t: number): void {
  const id = fs_drag.from_id
  const to = fs_drag.to
  const phase = fs_drag.phase
  const halted = fs_drag.halted
  const touch = fs_drag.touch
  const v = t - fs_drag.vt > 80 ? 0 : fs_drag.vx
  fs_drag_clear()
  if (canceled) return
  if (phase === fs_sliding) {
    if (touch) fs_fling_start(v)
    return
  }
  if (halted || id < 0) return
  const from = st().doc.frames.findIndex(frame => frame.id === id)
  if (from < 0) return
  if (phase === fs_lifted) {
    if (to !== from) dispatch('frame.move', { a: from, b: to })
    return
  }
  if (anim_playing()) {
    anim_seek(from)
    return
  }
  if (from !== st().doc.cur) {
    dispatch('frame.goto', from)
    sfx_play('tap')
  }
}

function fs_press(fs: HTMLElement, cell: HTMLElement | null, x: number, y: number, t: number): void {
  const from = fs_cell_index(cell)
  const frame = from >= 0 ? st().doc.frames[from] : undefined
  fs_drag.from = frame ? from : -1
  fs_drag.from_id = frame ? frame.id : -1
  fs_drag.to = fs_drag.from
  fs_drag.phase = fs_pressed
  fs_drag.sx = x
  fs_drag.sy = y
  fs_drag.x = x
  fs_drag.y = y
  fs_drag.sl = fs.scrollLeft
  fs_drag.vx = 0
  fs_drag.vt = t
}

function fs_closest_cell(node: EventTarget | null): HTMLElement | null {
  return node instanceof Element ? node.closest<HTMLElement>('.fcell') : null
}

export function fs_pointer(fs: HTMLElement): void {
  fs_root = fs
  const touches = new Set<number>()
  window.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch') return
    touches.add(e.pointerId)
    if (touches.size > 1) fs_drag_clear()
  }, { capture: true })
  fs.addEventListener('pointerdown', e => {
    last_pointer_type_set(e.pointerType)
    if (e.button !== 0 || touches.size > 1) return
    e.preventDefault()
    const halted = fs_fling_stop()
    fs_drag_clear()
    fs_press(fs, fs_closest_cell(e.target), e.clientX, e.clientY, e.timeStamp)
    fs_drag.halted = halted
    fs_drag.pointer_id = e.pointerId
    fs_drag.touch = e.pointerType === 'touch' ? 1 : 0
    fs_drag.captured = pointer_capture(fs, e.pointerId)
    tl_hold_set(1)
    if (fs_drag.from < 0) return
    const id = fs_drag.from_id
    fs_drag.timer = setTimeout(() => {
      fs_drag.timer = 0
      if (fs_drag.pointer_id !== e.pointerId || fs_drag.from_id !== id || fs_drag.phase !== fs_pressed) return
      fs_drag_begin()
    }, fs_drag.touch ? fs_lift_touch_ms : longpress_ms)
  })
  const move = (e: PointerEvent): void => {
    if (e.pointerId !== fs_drag.pointer_id || fs_drag.phase === fs_idle) return
    if (e.cancelable) e.preventDefault()
    if (fs_drag.phase === fs_lifted) {
      fs_drag_track(e.clientX, e.clientY)
      return
    }
    if (fs_drag.phase === fs_pressed) {
      if (Math.hypot(e.clientX - fs_drag.sx, e.clientY - fs_drag.sy) <= drag_slop) return
      if (fs_drag.timer) clearTimeout(fs_drag.timer)
      fs_drag.timer = 0
      fs_drag.phase = fs_sliding
    }
    fs_slide(fs, e.clientX, e.timeStamp)
  }
  const finish = (e: PointerEvent): void => {
    touches.delete(e.pointerId)
    if (e.pointerId !== fs_drag.pointer_id || fs_drag.phase === fs_idle) return
    if (e.cancelable) e.preventDefault()
    if (fs_drag.phase === fs_lifted) fs_drag_track(e.clientX, e.clientY)
    const rect = fs.getBoundingClientRect()
    const outside = e.clientX < rect.left || e.clientX >= rect.right || e.clientY < rect.top || e.clientY >= rect.bottom
    fs_drag_finish(e.type === 'pointercancel' || (outside && fs_drag.phase !== fs_sliding) ? 1 : 0, e.timeStamp)
  }
  const lost = (e: PointerEvent): void => {
    if (e.pointerId === fs_drag.pointer_id && fs_drag.phase !== fs_idle) fs_drag_clear()
  }
  const pointer_out = (e: PointerEvent): void => {
    if (e.pointerId !== fs_drag.pointer_id || e.relatedTarget !== null || fs_drag.captured) return
    fs_drag_clear()
  }
  window.addEventListener('pointermove', move, { capture: true, passive: false })
  window.addEventListener('pointerup', finish, { capture: true })
  window.addEventListener('pointercancel', finish, { capture: true })
  window.addEventListener('pointerout', pointer_out, { capture: true })
  window.addEventListener('blur', () => {
    touches.clear()
    fs_fling_stop()
    fs_drag_clear()
  })
  fs.addEventListener('lostpointercapture', lost)
  fs.addEventListener('touchstart', e => {
    if (e.touches.length === 1 && e.cancelable) e.preventDefault()
  }, { passive: false })
  fs.addEventListener('touchmove', e => {
    if (e.cancelable) e.preventDefault()
  }, { passive: false })
  fs.addEventListener('contextmenu', e => {
    const cell = fs_closest_cell(e.target)
    if (!cell) return
    fs_ctx(e, Number(cell.dataset.i))
  })
  fs.addEventListener('dragstart', e => {
    e.preventDefault()
  })
  fs.addEventListener('wheel', e => {
    fs_fling_stop()
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault()
      fs.scrollLeft += e.deltaY
    }
  })
}

export function tl_events(): void {
  const g = st()
  drag_scroll(q('frame_operations'))
  q('prev_btn').addEventListener('click', () => {
    if (dispatch('frame.step', -1) === 0) sfx_play('tap')
  })
  q('next_btn').addEventListener('click', () => {
    if (dispatch('frame.step', 1) === 0) sfx_play('tap')
  })
  q('home_btn').addEventListener('click', frame_home)
  q('last_btn').addEventListener('click', frame_last)
  q('frame_no').addEventListener('click', () => {
    dispatch('play.stop', null)
    modal_prompt_num('コマへジャンプ', '何コマ目にとびますか？（1〜' + g.doc.frames.length + '）', g.doc.cur + 1, 1, g.doc.frames.length, v => {
      dispatch('frame.goto', v - 1)
    })
  })
  q('play_btn').addEventListener('click', () => anim_toggle())
  q('loop_btn').addEventListener('click', loop_toggle)
  q('ab_btn').addEventListener('click', ab_cycle)
  q('fps_btn').addEventListener('click', () => fps_toggle(q('fps_btn')))
  q('hold_btn').addEventListener('click', () => hold_toggle(q('hold_btn')))
  q('add_btn').addEventListener('click', () => dispatch('frame.add', null))
  q('dup_btn').addEventListener('click', frame_duplicate)
  q('del_btn').addEventListener('click', () => dispatch('frame.del', null))
  q('tl_toggle').addEventListener('click', timeline_toggle)
  q('tl_close').addEventListener('click', () => {
    if (st().view.tlopen) timeline_toggle()
  })
  q('tl_more_btn').addEventListener('click', tl_more_open)
  q<HTMLInputElement>('fps_range').addEventListener('input', e => {
    dispatch('doc.set_fps_idx', Number((e.target as HTMLInputElement).value))
  })
  q<HTMLInputElement>('hold_range').addEventListener('input', e => {
    const cur = g.doc.cur
    dispatch('frame.set_hold_range', { a: cur, b: cur, hold: Number((e.target as HTMLInputElement).value), merge: 1 })
  })
}

