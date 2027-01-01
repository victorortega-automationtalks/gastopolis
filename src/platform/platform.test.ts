import { afterEach, describe, expect, it, vi } from 'vitest'

/** La plataforma se decide al cargar el módulo: cada caso lo carga de nuevo con su `window`. */
async function load(win?: object) {
  vi.resetModules()
  if (win) vi.stubGlobal('window', win)
  return import('.')
}

function iphone(answer: () => Promise<boolean>) {
  const postMessage = vi.fn<(file: { name: string; data: string }) => Promise<boolean>>(answer)
  return { postMessage, window: { webkit: { messageHandlers: { gastopolis: { postMessage } } } } }
}

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))

afterEach(() => vi.unstubAllGlobals())

describe('en qué plataforma corre', () => {
  it('distingue Windows, iPhone y navegador', async () => {
    expect((await load()).runtime).toBe('web')
    expect((await load({})).runtime).toBe('web')
    expect((await load({ __TAURI_INTERNALS__: {} })).runtime).toBe('tauri')
    const ios = await load(iphone(async () => true).window)
    expect(ios.runtime).toBe('ios')
    expect(ios.isNative).toBe(true)
  })

  it('el banco solo se conecta en Windows', async () => {
    expect((await load(iphone(async () => true).window)).bankSupported).toBe(false)
    expect((await load({ __TAURI_INTERNALS__: {} })).bankSupported).toBe(true)
  })
})

describe('guardar un archivo en el iPhone', () => {
  it('manda el nombre y el contenido exacto, sea texto o binario', async () => {
    const { postMessage, window } = iphone(async () => true)
    const { saveFile } = await load(window)
    expect(await saveFile('gastopolis-categorías.csv', 'Cañas;−3,50 €', 'text/csv')).toBe('shared')
    expect(await saveFile('informe.pdf', new Uint8Array([0, 127, 128, 255]), 'application/pdf')).toBe('shared')
    const [text, binary] = postMessage.mock.calls.map(([file]) => file)
    expect(text.name).toBe('gastopolis-categorías.csv')
    expect(new TextDecoder().decode(bytes(text.data))).toBe('Cañas;−3,50 €')
    expect([...bytes(binary.data)]).toEqual([0, 127, 128, 255])
  })

  it('distingue cancelar de fallar', async () => {
    const cancelled = await load(iphone(async () => false).window)
    expect(await cancelled.saveFile('a.json', '{}', 'application/json')).toBe('cancelled')
    const failed = await load(iphone(() => Promise.reject(new Error('sin espacio'))).window)
    await expect(failed.saveFile('a.json', '{}', 'application/json')).rejects.toThrow('sin espacio')
  })
})
