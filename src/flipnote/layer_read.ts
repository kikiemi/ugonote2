
import { and, and_not, blob_list, block_art, box, grow4, integral, side, stable_order } from './bitmap'
import { sparse_tone, tone_level, tone_pattern } from './tone'

export type rgb_t = readonly [number, number, number]

export type smooth_ink_t = { rgb: rgb_t, mask: Uint8Array }

export type shade_t = { patch: Int32Array, colors: Float64Array, alpha: Float32Array }

export type layer_plan_t = { lines: Uint8Array[], shade: shade_t | null, patterns: Uint8Array[] }

export type shown_t = { inks: smooth_ink_t[], covered: Uint8Array }

type regions_t = { comp: Int32Array, size: Int32Array }

const stripe_gaps = Int8Array.of(-4, -3, -2, 2, 3, 4)
const step_x = Int8Array.of(1, -1, 0, 0)
const step_y = Int8Array.of(0, 0, 1, -1)

export function hide_covered(layers: smooth_ink_t[][], w: number, h: number): shown_t[] {
  const n = w * h
  const above = new Uint8Array(n)
  const out: shown_t[] = []
  for (let l = 0; l < layers.length; l++) {
    const inks = layers[l]
    const covered = above.slice()
    const shown: smooth_ink_t[] = []
    for (let k = 0; k < inks.length; k++) {
      const ink = inks[k]
      const sum = integral(and_not(ink.mask, above), w, h)
      let mask = ink.mask
      for (let i = 0; i < n; i++) {
        if (!mask[i] || !above[i]) continue
        const x = i % w
        if (box(sum, w, h, x, (i - x) / w, 2)) continue
        if (mask === ink.mask) mask = ink.mask.slice()
        mask[i] = 0
      }
      shown.push(mask === ink.mask ? ink : { rgb: ink.rgb, mask })
    }
    for (let k = 0; k < inks.length; k++) for (let i = 0; i < n; i++) above[i] |= inks[k].mask[i]
    out.push({ inks: shown, covered })
  }
  return out
}

function in_square(sum: Int32Array, w: number, h: number, x: number, y: number): boolean {
  const s = w + 1
  for (let yy = Math.max(0, y - 3); yy <= Math.min(h - 4, y); yy++) {
    for (let xx = Math.max(0, x - 3); xx <= Math.min(w - 4, x); xx++) {
      if (sum[(yy + 4) * s + xx + 4] - sum[yy * s + xx + 4] - sum[(yy + 4) * s + xx] + sum[yy * s + xx] === 16) return true
    }
  }
  return false
}

function loose_dots(m: Uint8Array, all: Uint8Array, w: number, h: number): Uint8Array {
  const n = w * h
  const out = new Uint8Array(n)
  const checker = new Uint8Array(n)
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      if (!m[i]) continue
      const left = m[i - 1]
      const right = m[i + 1]
      const up = m[i - w]
      const down = m[i + w]
      const ul = m[i - w - 1]
      const ur = m[i - w + 1]
      const dl = m[i + w - 1]
      const dr = m[i + w + 1]
      const sides = left + right + up + down
      if (sides === 0 && ul + ur + dl + dr >= 3) checker[i] = 1
      else if (sides === 1 && (left ? ur && dr : right ? ul && dl : up ? dl && dr : ul && ur)) checker[i] = 1
    }
  }
  const solid = all.slice()
  for (let i = w; i < n - w; i++) {
    const x = i % w
    if (!all[i] && x > 0 && x < w - 1 && (all[i - 1] && all[i + 1] || all[i - w] && all[i + w])) solid[i] = 1
  }
  const sum = integral(solid, w, h)
  const ink = integral(all, w, h)
  const size = new Int32Array(n)
  const groups = blob_list(m, w, h, 1)
  for (let k = 0; k < groups.count; k++) {
    for (let c = groups.start[k]; c < groups.start[k + 1]; c++) size[groups.cells[c]] = groups.start[k + 1] - groups.start[k]
  }
  const list = blob_list(checker, w, h, 1)
  for (let k = 0; k < list.count; k++) {
    const begin = list.start[k]
    const end = list.start[k + 1]
    let thin = end - begin >= 3
    if (!thin) {
      thin = true
      for (let c = begin; c < end && thin; c++) {
        const j = list.cells[c]
        thin = size[j] >= 8 && box(ink, w, h, j % w, Math.floor(j / w), 2) <= 10
      }
    }
    if (thin) {
      let square = false
      for (let c = begin; c < end && !square; c++) {
        const j = list.cells[c]
        square = in_square(sum, w, h, j % w, Math.floor(j / w))
      }
      if (!square) continue
    }
    for (let c = begin; c < end; c++) out[list.cells[c]] = 1
  }
  for (let k = 0; k < groups.count; k++) {
    if (groups.start[k + 1] - groups.start[k] > 3) continue
    for (let c = groups.start[k]; c < groups.start[k + 1]; c++) out[groups.cells[c]] = 1
  }
  return out
}

function full_block(m: Uint8Array, w: number, h: number, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < w - 1 && y < h - 1 && m[y * w + x] === 1 && m[y * w + x + 1] === 1 && m[(y + 1) * w + x] === 1 && m[(y + 1) * w + x + 1] === 1
}

function drop_thick(pattern: Uint8Array, m: Uint8Array, w: number, h: number): void {
  const list = blob_list(pattern, w, h, 1)
  for (let k = 0; k < list.count; k++) {
    const begin = list.start[k]
    const end = list.start[k + 1]
    let thick = 0
    for (let c = begin; c < end; c++) {
      const j = list.cells[c]
      const x = j % w
      const y = (j - x) / w
      if (full_block(m, w, h, x - 1, y - 1) || full_block(m, w, h, x, y - 1) || full_block(m, w, h, x - 1, y) || full_block(m, w, h, x, y)) thick++
    }
    if (thick * 2 <= end - begin) continue
    for (let c = begin; c < end; c++) pattern[list.cells[c]] = 0
  }
}

function around3(src: Uint8Array, w: number, h: number, all: number): Uint8Array {
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let count = 0
      let cells = 0
      for (let yy = y - 1; yy <= y + 1; yy++) {
        for (let xx = x - 1; xx <= x + 1; xx++) {
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
          cells++
          count += src[yy * w + xx]
        }
      }
      out[y * w + x] = all ? count === cells ? 1 : 0 : count ? 1 : 0
    }
  }
  return out
}

function patchy_dots(m: Uint8Array, w: number, h: number): Uint8Array {
  const n = w * h
  const closed = around3(around3(m, w, h, 0), w, h, 1)
  const ink = integral(m, w, h)
  const area = integral(closed, w, h)
  const out = new Uint8Array(n)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (!m[i]) continue
      const a = box(area, w, h, x, y, 2)
      if (a >= 15 && box(ink, w, h, x, y, 2) < a * 0.6) out[i] = 1
    }
  }
  return out
}

function thin_row(dots: readonly number[], w: number): boolean {
  const count = dots.length
  let mx = 0
  let my = 0
  for (let k = 0; k < count; k++) {
    mx += dots[k] % w
    my += Math.floor(dots[k] / w)
  }
  mx /= count
  my /= count
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (let k = 0; k < count; k++) {
    const ex = dots[k] % w - mx
    const ey = Math.floor(dots[k] / w) - my
    sxx += ex * ex
    syy += ey * ey
    sxy += ex * ey
  }
  sxx /= count
  syy /= count
  sxy /= count
  return (sxx + syy) / 2 - Math.sqrt(((sxx - syy) / 2) ** 2 + sxy * sxy) < 2
}

function regions(walls: Uint8Array, w: number, h: number): regions_t {
  const n = w * h
  const comp = new Int32Array(n).fill(-1)
  const sizes: number[] = []
  const queue: number[] = []
  for (let i = 0; i < n; i++) {
    if (walls[i] || comp[i] >= 0) continue
    const id = sizes.length
    comp[i] = id
    queue.length = 0
    queue.push(i)
    for (let q = 0; q < queue.length; q++) {
      for (let k = 0; k < 4; k++) {
        const t = side(queue[q], w, n, k)
        if (t < 0 || walls[t] || comp[t] >= 0) continue
        comp[t] = id
        queue.push(t)
      }
    }
    sizes.push(queue.length)
  }
  return { comp, size: Int32Array.from(sizes) }
}

function any_ink(inks: readonly smooth_ink_t[], i: number): boolean {
  for (let k = 0; k < inks.length; k++) if (inks[k].mask[i]) return true
  return false
}

function touches_trace(loose: Uint8Array, j: number, w: number, n: number): boolean {
  const x = j % w
  for (let yy = -1; yy <= 1; yy++) {
    for (let xx = -1; xx <= 1; xx++) {
      const t = j + yy * w + xx
      if (x + xx >= 0 && x + xx < w && t >= 0 && t < n && loose[t] === 2) return true
    }
  }
  return false
}

function boxed_in(found: Uint8Array, j: number, w: number, h: number): boolean {
  const x = j % w
  const y = (j - x) / w
  let around = 0
  for (let k = 0; k < 4; k++) {
    for (let d = 1; d <= 3; d++) {
      const xx = x + step_x[k] * d
      const yy = y + step_y[k] * d
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) break
      if (found[yy * w + xx]) {
        around++
        break
      }
    }
  }
  return around >= 3
}

export function read_layer(inks: readonly smooth_ink_t[], covered: Uint8Array, paper: rgb_t, w: number, h: number): layer_plan_t {
  const n = w * h
  const lines: Uint8Array[] = []
  const textures: Uint8Array[] = []
  const traces: Uint8Array[] = []
  const arts: Uint8Array[] = []
  const walls = new Uint8Array(n)
  const texture = new Uint8Array(n)
  const regular_at = new Uint8Array(n)
  const spread = new Uint8Array(n)
  for (let k = 0; k < inks.length; k++) {
    const ink = inks[k]
    const art = block_art(ink.mask, w, h)
    arts.push(art)
    const drawn = art.includes(1) ? and_not(ink.mask, art) : ink.mask
    const regular = tone_pattern(drawn, w, h)
    let rest = regular ? and_not(ink.mask, regular) : ink.mask
    const narrow = tone_pattern(rest === ink.mask ? drawn : and_not(rest, art), w, h, 2, 1)
    if (narrow) {
      drop_thick(narrow, ink.mask, w, h)
      rest = and_not(rest, narrow)
    }
    const sparse = sparse_tone(drawn, w, h)
    if (sparse) {
      rest = and_not(rest, sparse.dots)
      for (let i = 0; i < n; i++) spread[i] |= sparse.cover[i]
    }
    const loose = loose_dots(rest, ink.mask, w, h)
    const found = and_not(ink.mask, rest)
    const plug = new Uint8Array(n)
    if (found.includes(1)) {
      const near = grow4(found, w, h, 6)
      const patchy = patchy_dots(rest, w, h)
      for (let i = 0; i < n; i++) if (patchy[i] && near[i]) loose[i] = 2
      const bits = blob_list(and_not(rest, loose), w, h, 1)
      for (let b = 0; b < bits.count; b++) {
        const begin = bits.start[b]
        const end = bits.start[b + 1]
        if (end - begin > 4) continue
        let touch = false
        for (let c = begin; c < end && !touch; c++) touch = touches_trace(loose, bits.cells[c], w, n)
        if (touch) for (let c = begin; c < end; c++) loose[bits.cells[c]] = 2
      }
      const left = blob_list(and_not(rest, loose), w, h, 1)
      for (let b = 0; b < left.count; b++) {
        const begin = left.start[b]
        const end = left.start[b + 1]
        if (end - begin > 5) continue
        let inside = true
        for (let c = begin; c < end && inside; c++) inside = boxed_in(found, left.cells[c], w, h)
        if (inside) for (let c = begin; c < end; c++) loose[left.cells[c]] = 2
      }
      const solid = and_not(rest, loose)
      const sum = integral(solid, w, h)
      const taken = new Uint8Array(n)
      for (let i = 0; i < n; i++) {
        if (!ink.mask[i] || solid[i]) continue
        const x = i % w
        if (box(sum, w, h, x, (i - x) / w, 2) >= 13) taken[i] = 1
      }
      for (let i = 0; i < n; i++) {
        if (!taken[i]) continue
        rest[i] = 1
        loose[i] = 0
      }
      for (let i = 0; i < n; i++) {
        if (any_ink(inks, i)) continue
        let walled = true
        let fresh = false
        for (let s = 0; s < 4; s++) {
          const t = side(i, w, n, s)
          if (!(t >= 0 && rest[t] && !loose[t])) walled = false
          if (t >= 0 && taken[t]) fresh = true
        }
        if (walled && fresh) plug[i] = 1
      }
    }
    const line = new Uint8Array(n)
    const tex = new Uint8Array(n)
    for (let i = 0; i < n; i++) {
      if (!ink.mask[i] && !plug[i]) continue
      if (plug[i] || rest[i] && !loose[i]) {
        line[i] = 1
        walls[i] = 1
      } else {
        tex[i] = 1
        texture[i] = 1
        if (!rest[i]) regular_at[i] = 1
      }
    }
    lines.push(line)
    textures.push(tex)
    const trace = new Uint8Array(n)
    for (let i = 0; i < n; i++) trace[i] = loose[i] === 2 || sparse !== null && sparse.dots[i] ? 1 : 0
    traces.push(trace)
  }
  const parts = regions(walls, w, h)
  const comp = parts.comp
  const size = parts.size
  const seed = new Uint8Array(n)
  for (let i = 0; i < n; i++) seed[i] = texture[i] || spread[i] && !walls[i] ? 1 : 0
  const grown = grow4(seed, w, h, 2, walls)
  const shape = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    if (!grown[i]) continue
    let edge = false
    for (let s = 0; s < 4 && !edge; s++) {
      const t = side(i, w, n, s)
      edge = t >= 0 && !walls[t] && !grown[t]
    }
    shape[i] = texture[i] || !edge ? 1 : 0
  }
  const tex_n = new Int32Array(size.length)
  const shape_n = new Int32Array(size.length)
  const regular_n = new Int32Array(size.length)
  for (let i = 0; i < n; i++) {
    if (comp[i] < 0) continue
    tex_n[comp[i]] += texture[i]
    shape_n[comp[i]] += shape[i]
    regular_n[comp[i]] += regular_at[i]
  }
  const fill_at = new Uint8Array(n)
  const whole_at = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    const c = comp[i]
    if (c < 0 || tex_n[c] < 4 || shape_n[c] < 8) continue
    const whole = shape_n[c] >= size[c] * 0.85
    if (whole || shape[i] && (regular_n[c] >= 8 || tex_n[c] >= 12 && tex_n[c] * 3 >= shape_n[c])) fill_at[i] = 1
    if (whole) whole_at[i] = 1
  }
  const shapes = blob_list(shape, w, h, 0)
  for (let k = 0; k < shapes.count; k++) {
    const begin = shapes.start[k]
    const end = shapes.start[k + 1]
    if (end - begin < 8 || fill_at[shapes.cells[begin]]) continue
    let dots = 0
    for (let c = begin; c < end; c++) dots += texture[shapes.cells[c]]
    if (dots < 6 || dots * 8 < end - begin) continue
    for (let c = begin; c < end; c++) fill_at[shapes.cells[c]] = 1
  }
  thin_strips(fill_at, comp, size, whole_at, regular_at, texture, walls, w, h)
  const bits = blob_list(fill_at, w, h, 0)
  for (let k = 0; k < bits.count; k++) {
    if (bits.start[k + 1] - bits.start[k] > 5) continue
    for (let c = bits.start[k]; c < bits.start[k + 1]; c++) fill_at[bits.cells[c]] = 0
  }
  const near_fill = grow4(fill_at, w, h, 3)
  const patterns: Uint8Array[] = []
  for (let k = 0; k < inks.length; k++) {
    const tex = textures[k]
    const pattern = new Uint8Array(n)
    for (let i = 0; i < n; i++) {
      if (!tex[i] || fill_at[i]) continue
      if (near_fill[i] || traces[k][i]) pattern[i] = 1
      else lines[k][i] = 1
      tex[i] = 0
    }
    patterns.push(pattern)
  }
  if (!fill_at.includes(1)) return { lines, shade: null, patterns }
  absorb_stripes(inks, lines, textures, walls, fill_at, arts, w, h)
  const gap: number[] = []
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      if (fill_at[i] || walls[i]) continue
      if (fill_at[i - w] && fill_at[i + w] || fill_at[i - 1] && fill_at[i + 1]) gap.push(i)
    }
  }
  for (let g = 0; g < gap.length; g++) fill_at[gap[g]] = 1
  for (let k = 0; k < inks.length; k++) {
    for (let i = 0; i < n; i++) if (textures[k][i]) patterns[k][i] = 1
  }
  return { lines, shade: shade_patches(inks, textures, fill_at, covered, paper, comp, walls, w, h), patterns }
}

function thin_strips(fill_at: Uint8Array, comp: Int32Array, size: Int32Array, whole_at: Uint8Array, regular_at: Uint8Array, texture: Uint8Array, walls: Uint8Array, w: number, h: number): void {
  const n = w * h
  const fill_n = new Int32Array(size.length)
  for (let i = 0; i < n; i++) if (fill_at[i] && comp[i] >= 0) fill_n[comp[i]]++
  const strip = new Uint8Array(n)
  const list = blob_list(fill_at, w, h, 0)
  const dots: number[] = []
  for (let k = 0; k < list.count; k++) {
    const begin = list.start[k]
    const end = list.start[k + 1]
    const c = comp[list.cells[begin]]
    if (c < 0 || fill_n[c] * 4 >= size[c]) continue
    dots.length = 0
    let solid = false
    for (let e = begin; e < end && !solid; e++) {
      const j = list.cells[e]
      if (whole_at[j] || regular_at[j]) solid = true
      else if (texture[j]) dots.push(j)
    }
    if (solid || dots.length < 2 || !thin_row(dots, w)) continue
    for (let e = begin; e < end; e++) fill_at[list.cells[e]] = 0
    for (let a = 0; a < dots.length; a++) {
      const ax = dots[a] % w
      const ay = (dots[a] - ax) / w
      strip[dots[a]] = 1
      for (let b = a + 1; b < dots.length; b++) {
        const bx = dots[b] % w
        const by = (dots[b] - bx) / w
        const steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay))
        if (steps > 3) continue
        for (let t = 1; t < steps; t++) {
          const j = Math.round(ay + (by - ay) * t / steps) * w + Math.round(ax + (bx - ax) * t / steps)
          if (!walls[j]) strip[j] = 1
        }
      }
    }
  }
  for (let i = 0; i < n; i++) fill_at[i] |= strip[i]
}

function absorb_stripes(inks: readonly smooth_ink_t[], lines: Uint8Array[], textures: Uint8Array[], walls: Uint8Array, fill_at: Uint8Array, arts: Uint8Array[], w: number, h: number): void {
  const mine = new Uint8Array(w * h)
  for (let k = 0; k < inks.length; k++) {
    const mask = inks[k].mask
    const line = lines[k]
    const list = blob_list(line, w, h, 1)
    for (let b = 0; b < list.count; b++) {
      const begin = list.start[b]
      const end = list.start[b + 1]
      if (end - begin > 64 || arts[k][list.cells[begin]]) continue
      let x0 = w
      let x1 = -1
      let y0 = h
      let y1 = -1
      for (let c = begin; c < end; c++) {
        const j = list.cells[c]
        const x = j % w
        const y = (j - x) / w
        x0 = Math.min(x0, x)
        x1 = Math.max(x1, x)
        y0 = Math.min(y0, y)
        y1 = Math.max(y1, y)
      }
      const flat = y1 - y0 <= 1 && x1 - x0 <= 30
      const tall = x1 - x0 <= 1 && y1 - y0 <= 30
      if (!flat && !tall) continue
      let touch = 0
      for (let y = Math.max(0, y0 - 2); y <= Math.min(h - 1, y1 + 2) && !touch; y++) {
        for (let x = Math.max(0, x0 - 2); x <= Math.min(w - 1, x1 + 2); x++) {
          if (fill_at[y * w + x]) {
            touch = 1
            break
          }
        }
      }
      if (!touch) continue
      for (let c = begin; c < end; c++) mine[list.cells[c]] = 1
      let beside = 0
      for (let c = begin; c < end; c++) {
        const j = list.cells[c]
        const x = j % w
        const y = (j - x) / w
        let found = 0
        for (let g = 0; g < stripe_gaps.length; g++) {
          const d = stripe_gaps[g]
          for (let s = -3; s <= 3 && !found; s++) {
            const xx = flat ? x + s : x + d
            const yy = flat ? y + d : y + s
            if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
            const t = yy * w + xx
            if (mask[t] && !mine[t]) found = 1
          }
        }
        beside += found
      }
      for (let c = begin; c < end; c++) mine[list.cells[c]] = 0
      if (beside * 3 < end - begin) continue
      for (let c = begin; c < end; c++) {
        const j = list.cells[c]
        line[j] = 0
        walls[j] = 0
        textures[k][j] = 1
        fill_at[j] = 1
      }
    }
  }
}

function spread_into(value: Float32Array, from: Uint8Array, to: Uint8Array, w: number, h: number): Float32Array {
  const n = w * h
  const done = from.slice()
  let queue: number[] = []
  for (let i = 0; i < n; i++) if (from[i]) queue.push(i)
  while (queue.length) {
    const next: number[] = []
    for (let q = 0; q < queue.length; q++) {
      const j = queue[q]
      for (let k = 0; k < 4; k++) {
        const t = side(j, w, n, k)
        if (t < 0 || done[t] || !to[t]) continue
        done[t] = 1
        value[t] = value[j]
        next.push(t)
      }
    }
    queue = next
  }
  return value
}

function to_light(v: number): number {
  v /= 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

function to_screen(v: number): number {
  return (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255
}

function seen_alpha(d: number, colors: Float64Array, id: number, paper: rgb_t): number {
  let top = 0
  let bottom = 0
  for (let c = 0; c < 3; c++) {
    const ink = colors[id * 4 + c]
    const target = to_screen(d * to_light(ink) + (1 - d) * to_light(paper[c]))
    top += (target - paper[c]) * (ink - paper[c])
    bottom += (ink - paper[c]) ** 2
  }
  return bottom > 300 ? Math.max(0, Math.min(1, top / bottom)) : d
}

function same_region(comp: Int32Array, i: number, j: number): boolean {
  return comp[i] < 0 || comp[j] < 0 || comp[i] === comp[j]
}

function shade_patches(inks: readonly smooth_ink_t[], textures: Uint8Array[], fill_at: Uint8Array, covered: Uint8Array, paper: rgb_t, comp: Int32Array, walls: Uint8Array, w: number, h: number): shade_t {
  const n = w * h
  const seen = and_not(fill_at, covered)
  const levels: Float32Array[] = []
  for (let k = 0; k < textures.length; k++) levels.push(spread_into(tone_level(and(textures[k], seen), seen, w, h), seen, fill_at, w, h))
  const total = new Float32Array(n)
  for (let i = 0; i < n; i++) if (fill_at[i]) for (let k = 0; k < levels.length; k++) total[i] += levels[k][i]
  const flat = new Uint8Array(n)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (!fill_at[i]) continue
      let lo = total[i]
      let hi = total[i]
      for (let yy = Math.max(0, y - 2); yy <= Math.min(h - 1, y + 2); yy++) {
        for (let xx = Math.max(0, x - 2); xx <= Math.min(w - 1, x + 2); xx++) {
          const j = yy * w + xx
          if (!fill_at[j] || !same_region(comp, i, j)) continue
          lo = Math.min(lo, total[j])
          hi = Math.max(hi, total[j])
        }
      }
      flat[i] = hi - lo < 0.08 ? 1 : 0
    }
  }
  const patch = new Int32Array(n)
  let count = 0
  const cells: number[] = []
  for (let i = 0; i < n; i++) {
    if (!flat[i] || patch[i]) continue
    const id = ++count
    cells.length = 0
    cells.push(i)
    patch[i] = id
    let sum = total[i]
    for (let c = 0; c < cells.length; c++) {
      const j = cells[c]
      for (let k = 0; k < 4; k++) {
        const t = side(j, w, n, k)
        if (t < 0 || !flat[t] || patch[t] || !same_region(comp, j, t) || Math.abs(total[t] - total[j]) >= 0.07 || Math.abs(total[t] - sum / cells.length) >= 0.06) continue
        patch[t] = id
        cells.push(t)
        sum += total[t]
      }
    }
    if (cells.length >= 12) continue
    for (let c = 0; c < cells.length; c++) {
      patch[cells[c]] = 0
      flat[cells[c]] = 0
    }
    count--
  }
  let queue: number[] = []
  for (let i = 0; i < n; i++) if (patch[i]) queue.push(i)
  while (queue.length) {
    const next: number[] = []
    for (let q = 0; q < queue.length; q++) {
      const j = queue[q]
      for (let k = 0; k < 4; k++) {
        const t = side(j, w, n, k)
        if (t < 0 || !fill_at[t] || patch[t] || !same_region(comp, j, t)) continue
        patch[t] = patch[j]
        next.push(t)
      }
    }
    queue = next
  }
  for (let i = 0; i < n; i++) {
    if (!fill_at[i] || patch[i]) continue
    const id = ++count
    cells.length = 0
    cells.push(i)
    patch[i] = id
    for (let c = 0; c < cells.length; c++) {
      const j = cells[c]
      for (let k = 0; k < 4; k++) {
        const t = side(j, w, n, k)
        if (t < 0 || !fill_at[t] || patch[t] || !same_region(comp, j, t)) continue
        patch[t] = id
        cells.push(t)
      }
    }
  }
  count = merge_patches(patch, count, flat, levels, comp, w, h)
  const seeded = new Uint8Array(count + 1)
  for (let i = 0; i < n; i++) if (flat[i]) seeded[patch[i]] = 1
  const acc = new Float64Array((count + 1) * 6)
  for (let i = 0; i < n; i++) {
    const id = patch[i]
    if (!id || seeded[id] && !flat[i]) continue
    const a = id * 6
    for (let k = 0; k < levels.length; k++) {
      const v = levels[k][i]
      acc[a] += to_light(inks[k].rgb[0]) * v
      acc[a + 1] += to_light(inks[k].rgb[1]) * v
      acc[a + 2] += to_light(inks[k].rgb[2]) * v
      acc[a + 3] += v
    }
    acc[a + 4] += total[i]
    acc[a + 5]++
  }
  const colors = new Float64Array((count + 1) * 4)
  for (let id = 1; id <= count; id++) {
    const a = id * 6
    for (let c = 0; c < 3; c++) colors[id * 4 + c] = acc[a + 3] > 0 ? to_screen(acc[a + c] / acc[a + 3]) : inks[0].rgb[c]
    colors[id * 4 + 3] = Math.max(1 / 32, Math.min(1, acc[a + 4] / Math.max(1, acc[a + 5])))
  }
  const looks = new Float32Array(33)
  for (let id = 1; id <= count; id++) {
    for (let k = 0; k <= 32; k++) looks[k] = seen_alpha(k / 32, colors, id, paper)
    const t = Math.max(0, Math.min(1, colors[id * 4 + 3])) * 32
    const k = Math.min(31, Math.floor(t))
    colors[id * 4 + 3] = Math.max(1 / 64, looks[k] + (looks[k + 1] - looks[k]) * (t - k))
  }
  const alpha = new Float32Array(n)
  for (let i = 0; i < n; i++) if (patch[i]) alpha[i] = colors[patch[i] * 4 + 3]
  const cover = patch.slice()
  for (let i = 0; i < n; i++) {
    if (!walls[i]) continue
    for (let k = 0; k < 4; k++) {
      const t = side(i, w, n, k)
      if (t < 0 || !fill_at[t]) continue
      cover[i] = patch[t]
      alpha[i] = alpha[t]
      break
    }
  }
  return { patch: cover, colors, alpha }
}

function patch_gap(sums: Float64Array, kinds: number, a: number, b: number): number {
  const step = kinds + 1
  let d = 0
  for (let k = 0; k < kinds; k++) d = Math.max(d, Math.abs(sums[a * step + k] / sums[a * step + kinds] - sums[b * step + k] / sums[b * step + kinds]))
  return d
}

function find_root(root: Int32Array, a: number): number {
  while (root[a] !== a) a = root[a] = root[root[a]]
  return a
}

function merge_patches(patch: Int32Array, count: number, flat: Uint8Array, levels: Float32Array[], comp: Int32Array, w: number, h: number): number {
  const n = w * h
  const kinds = levels.length
  const step = kinds + 1
  const seeded = new Uint8Array(count + 1)
  for (let i = 0; i < n; i++) if (flat[i]) seeded[patch[i]] = 1
  const sums = new Float64Array((count + 1) * step)
  const area = new Int32Array(count + 1)
  for (let i = 0; i < n; i++) {
    const id = patch[i]
    if (!id) continue
    area[id]++
    if (seeded[id] && !flat[i]) continue
    for (let k = 0; k < kinds; k++) sums[id * step + k] += levels[k][i]
    sums[id * step + kinds]++
  }
  const found: number[] = []
  for (let i = 0; i < n; i++) {
    const a = patch[i]
    if (!a) continue
    const x = i % w
    for (let s = 0; s < 2; s++) {
      const t = s === 0 ? x < w - 1 ? i + 1 : -1 : i + w < n ? i + w : -1
      const b = t < 0 ? 0 : patch[t]
      if (!b || b === a || !same_region(comp, i, t)) continue
      found.push(Math.min(a, b) * (count + 1) + Math.max(a, b))
    }
  }
  const keys = Float64Array.from(found)
  const by_key = stable_order(keys, keys.length)
  const first = new Uint8Array(keys.length)
  for (let r = 0; r < by_key.length; r++) if (r === 0 || keys[by_key[r]] !== keys[by_key[r - 1]]) first[by_key[r]] = 1
  let edge_n = 0
  for (let e = 0; e < keys.length; e++) edge_n += first[e]
  const edge_a = new Int32Array(edge_n)
  const edge_b = new Int32Array(edge_n)
  const edge_d = new Float64Array(edge_n)
  for (let e = 0, o = 0; e < keys.length; e++) {
    if (!first[e]) continue
    edge_a[o] = Math.floor(keys[e] / (count + 1))
    edge_b[o] = keys[e] % (count + 1)
    edge_d[o] = patch_gap(sums, kinds, edge_a[o], edge_b[o])
    o++
  }
  const by_gap = stable_order(edge_d, edge_n)
  const root = new Int32Array(count + 1)
  for (let id = 0; id <= count; id++) root[id] = id
  for (let r = 0; r < edge_n; r++) {
    const ra = find_root(root, edge_a[by_gap[r]])
    const rb = find_root(root, edge_b[by_gap[r]])
    if (ra === rb) continue
    const d = patch_gap(sums, kinds, ra, rb)
    if (d >= 0.08 && (d >= 0.15 || Math.min(area[ra], area[rb]) >= 60)) continue
    root[rb] = ra
    for (let k = 0; k < step; k++) sums[ra * step + k] += sums[rb * step + k]
    area[ra] += area[rb]
  }
  const renum = new Int32Array(count + 1)
  let next = 0
  for (let id = 1; id <= count; id++) if (find_root(root, id) === id) renum[id] = ++next
  for (let i = 0; i < n; i++) if (patch[i]) patch[i] = renum[find_root(root, patch[i])]
  return next
}
