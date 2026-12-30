import { describe, expect, it } from 'vitest'
import css from '../index.css?raw'

/** Tokens de un tema, leídos de la hoja de estilos: si alguien los cambia, se vuelven a comprobar. */
function tokens(theme: string): Record<string, string> {
  const block = css.slice(css.indexOf(`:root[data-theme='${theme}'] {`)).split('}')[0]
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]))
}

const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const lum = (hex: string) => [1, 3, 5].reduce((a, i, k) => a + lin(parseInt(hex.slice(i, i + 2), 16) / 255) * [0.2126, 0.7152, 0.0722][k], 0)
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe.each(['neon', 'polar'])('contraste del tema %s', (theme) => {
  const t = tokens(theme)

  it.each(['ink', 'ink-muted', 'ink-faint', 'accent-2', 'income', 'expense', 'transfer', 'danger', 'warn'])('--%s se lee sobre los fondos (4,5:1)', (name) => {
    for (const bg of ['canvas', 'surface-solid']) expect(contrast(t[name], t[bg])).toBeGreaterThanOrEqual(4.5)
  })

  it('el texto blanco se lee en los dos extremos del botón principal', () => {
    for (const c of ['cta-1', 'cta-2']) expect(contrast('#ffffff', t[c])).toBeGreaterThanOrEqual(4.5)
  })
})
