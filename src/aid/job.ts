
import type { rle_t } from '../h'
import { rle_pack, rle_unpack } from '../pixel'
import { between_pixels } from './between'
import { flow_read } from './motion'
import { motion_net_fast, motion_net_open, type motion_net_t } from './motion_net'

export type aid_layer_t = { a: rle_t | null, b: rle_t | null, alpha: number, move: number }
export type aid_input_t = { weights: ArrayBuffer, w: number, h: number, paper: number[], layers: aid_layer_t[], times: number[], least: number }
export type aid_output_t = { packs: (rle_t | null)[], score: number }

export type aid_progress_t = (value: number) => void

const gpu_side = 512
const cpu_side = 256

let net_open: Promise<motion_net_t> | null = null

function net_get(weights: ArrayBuffer): Promise<motion_net_t> {
  if (!net_open) net_open = motion_net_open(weights)
  return net_open
}

function unpack_into(pk: rle_t | null, out: Uint32Array): void {
  if (!pk) {
    out.fill(0)
    return
  }
  if (rle_unpack(pk, out) !== out.length) throw new Error('絵を読めませんでした')
}

function any_ink(px: Uint32Array): number {
  for (let i = 0; i < px.length; i++) if (px[i] >>> 24) return 1
  return 0
}

function over_paper(px: Uint32Array, alpha: number, out: Uint32Array): void {
  for (let i = 0; i < out.length; i++) {
    const word = px[i]
    const a = (word >>> 24) / 255 * alpha
    if (a <= 0) continue
    const low = out[i]
    const r = (word & 255) * a + (low & 255) * (1 - a)
    const g = (word >>> 8 & 255) * a + (low >>> 8 & 255) * (1 - a)
    const b = (word >>> 16 & 255) * a + (low >>> 16 & 255) * (1 - a)
    out[i] = (0xff000000 | Math.round(b) << 16 | Math.round(g) << 8 | Math.round(r)) >>> 0
  }
}

function seen_image(input: aid_input_t, second: number, scratch: Uint32Array, out: Uint32Array): void {
  const paper = input.paper
  out.fill((0xff000000 | paper[2] << 16 | paper[1] << 8 | paper[0]) >>> 0)
  for (let l = 0; l < input.layers.length; l++) {
    const layer = input.layers[l]
    const pk = second ? layer.b : layer.a
    if (!pk || layer.alpha <= 0) continue
    unpack_into(pk, scratch)
    over_paper(scratch, layer.alpha, out)
  }
}

export async function aid_run(input: aid_input_t, progress: aid_progress_t): Promise<aid_output_t> {
  progress(0)
  const net = await net_get(input.weights)
  const w = input.w
  const h = input.h
  const a = new Uint32Array(w * h)
  const b = new Uint32Array(w * h)
  const out = new Uint32Array(w * h)
  seen_image(input, 0, out, a)
  seen_image(input, 1, out, b)
  const f = await flow_read(net, a, b, w, h, motion_net_fast(net) ? gpu_side : cpu_side)
  const packs: (rle_t | null)[] = []
  if (f.score < input.least) return { packs, score: f.score }
  for (let l = 0; l < input.layers.length; l++) {
    const layer = input.layers[l]
    if (!layer.move) continue
    unpack_into(layer.a, a)
    unpack_into(layer.b, b)
    for (let k = 0; k < input.times.length; k++) {
      between_pixels(a, b, f, input.times[k], w, h, out)
      packs.push(any_ink(out) ? rle_pack(out) : null)
    }
    progress((l + 1) / input.layers.length)
  }
  return { packs, score: f.score }
}
