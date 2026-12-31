/** OKLCH → sRGB hex, reduciendo croma hasta entrar en gama. */
export function oklchToHex(l: number, c: number, hDeg: number): string {
  for (let chroma = c; chroma >= 0; chroma -= 0.005) {
    const rgb = oklchToRgb(l, chroma, hDeg)
    if (rgb.every((v) => v >= -0.0005 && v <= 1.0005)) return rgbToHex(rgb)
  }
  return rgbToHex(oklchToRgb(l, 0, hDeg))
}

function oklchToRgb(L: number, C: number, hDeg: number): [number, number, number] {
  const h = (hDeg * Math.PI) / 180
  const a = C * Math.cos(h)
  const b = C * Math.sin(h)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
  return lin.map((v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)) as [number, number, number]
}

function rgbToHex(rgb: number[]): string {
  return (
    '#' +
    rgb
      .map((v) =>
        Math.round(Math.min(1, Math.max(0, v)) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  )
}

/**
 * Paleta categórica validada (skill dataviz, validate_palette.js) sobre el fondo oscuro #06070c y sobre blanco:
 * banda de luminosidad, croma, separación con daltonismo entre vecinos ≥ 8,4 y contraste ≥ 3:1.
 * El orden es parte de la validación: no reordenar.
 */
export const CATEGORY_PALETTE = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767']

/**
 * Colores de las categorías: los 8 validados y 20 más, cada uno el más alejado de los anteriores (OKLab, también con
 * daltonismo), con contraste ≥ 3:1 en oscuro y ≥ 2:1 en claro, donde siempre los acompaña su nombre. No reordenar.
 */
// prettier-ignore
export const CATEGORY_COLORS = [
  ...CATEGORY_PALETTE,
  '#c1aab3', '#9637ab', '#84504d', '#35c2ee', '#594ae2', '#a7bd58', '#568ba6', '#645884', '#f657bf', '#2fcf8d',
  '#78ac90', '#728f4b', '#f990e1', '#cf4cce', '#755c2f', '#576f68', '#9461b1', '#d00159', '#008d89', '#7647c7',
]

/** Color de la n-ésima categoría de una lista; pasadas las 28 se repiten en variante clara y oscura. */
export function paletteColor(i: number): string {
  const base = CATEGORY_COLORS[i % CATEGORY_COLORS.length]
  const round = Math.floor(i / CATEGORY_COLORS.length) % 3
  return round === 0 ? base : shade(base, round === 1 ? 0.3 : -0.3)
}

/** Muestras para el selector de color. */
export const SWATCHES: string[] = CATEGORY_COLORS

/** Cuánto se distinguen dos colores: OKLab ×100, con la luminosidad pesando menos (claro y oscuro de un tono se confunden). */
export function colorDistance(a: string, b: string): number {
  const [la, ca, ha] = hexToOklch(a)
  const [lb, cb, hb] = hexToOklch(b)
  const rad = Math.PI / 180
  return 100 * Math.hypot(0.6 * (la - lb), ca * Math.cos(ha * rad) - cb * Math.cos(hb * rad), ca * Math.sin(ha * rad) - cb * Math.sin(hb * rad))
}

const nearest = (color: string, used: string[]) => used.reduce((min, u) => Math.min(min, colorDistance(color, u)), Infinity)

/** Color para una categoría nueva: el primero que no se confunde con los que ya hay o, si no queda, el que menos. */
export function nextColor(used: string[]): string {
  const free = CATEGORY_COLORS.find((c) => nearest(c, used) >= 6)
  if (free) return free
  const all = Array.from({ length: CATEGORY_COLORS.length * 3 }, (_, i) => paletteColor(i))
  const scored = all.map((c) => ({ c, d: nearest(c, used) }))
  return scored.reduce((best, x) => (x.d > best.d ? x : best)).c
}

/** Los 24 que se repartían hasta la 0.26: 8 tonos y los mismos en claro y en oscuro. */
const OLD_COLORS = new Set([0, 0.3, -0.3].flatMap((amt) => CATEGORY_PALETTE.map((c) => (amt ? shade(c, amt) : c))))

/**
 * Colores nuevos para las categorías que se confunden con otra de su tipo (las que comparten gráfico). Devuelve solo las
 * que cambian: la primera con cada tono se queda como está y un color elegido fuera de la paleta no se toca.
 */
export function spreadColors(categories: { id: string; kind: string; color: string; order: number }[]): { id: string; color: string }[] {
  return [...new Set(categories.map((c) => c.kind))].flatMap((kind) => {
    const own = categories.filter((c) => c.kind === kind).sort((a, b) => a.order - b.order)
    const used = own.filter((c) => !OLD_COLORS.has(c.color)).map((c) => c.color)
    const clash = own.filter((c) => {
      if (!OLD_COLORS.has(c.color)) return false
      if (nearest(c.color, used) < (CATEGORY_PALETTE.includes(c.color) ? 6 : 9)) return true
      used.push(c.color)
      return false
    })
    return clash.map(({ id }) => {
      const color = nextColor(used)
      used.push(color)
      return { id, color }
    })
  })
}

export function withAlpha(hex: string, alpha: number): string {
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255)
    .toString(16)
    .padStart(2, '0')
  return hex.length === 7 ? hex + a : hex
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1, 7), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** Aclara (amt > 0) u oscurece (amt < 0) mezclando con blanco o negro. */
export function shade(hex: string, amt: number): string {
  const [r, g, b] = hexToRgb(hex)
  const t = amt < 0 ? 0 : 255
  const p = Math.abs(amt)
  return rgbToHex([r, g, b].map((v) => (v + (t - v) * p) / 255))
}

/** sRGB hex → OKLCH [L, C, h°]. */
export function hexToOklch(hex: string): [number, number, number] {
  const lin = hexToRgb(hex).map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  const l = Math.cbrt(0.4122214708 * lin[0] + 0.5363325363 * lin[1] + 0.0514459929 * lin[2])
  const m = Math.cbrt(0.2119034982 * lin[0] + 0.6806995451 * lin[1] + 0.1073969566 * lin[2])
  const s = Math.cbrt(0.0883024619 * lin[0] + 0.2817188376 * lin[1] + 0.6299787005 * lin[2])
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const b = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return [L, Math.hypot(a, b), ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360]
}

/**
 * Colores para los hijos de un mismo bloque (los conceptos de una categoría): el primero es el del padre y los
 * demás giran el tono por el ángulo áureo, alternando tres luminosidades, para que vecinos se distingan bien.
 */
const familyCache = new Map<string, string>()
export function familyColor(base: string, i: number): string {
  if (i === 0) return base
  // Con miles de hermanos (movimientos de un concepto) se repiten los mismos cálculos: se guardan.
  const key = `${base}|${i}`
  const hit = familyCache.get(key)
  if (hit) return hit
  const [, , h] = hexToOklch(base)
  const L = [0.7, 0.6, 0.79][i % 3]
  const out = oklchToHex(L, 0.15, (h + i * 137.508) % 360)
  if (familyCache.size > 20000) familyCache.clear()
  familyCache.set(key, out)
  return out
}

/** Rampa secuencial de un solo tono (brasa): 0 apagado → 1 incandescente. Sobre fondo oscuro, más valor = más luz. */
export function heatColor(t: number): string {
  const x = Math.min(1, Math.max(0, t))
  return oklchToHex(0.36 + 0.46 * x, 0.07 + 0.12 * x, 38)
}
