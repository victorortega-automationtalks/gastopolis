import { toB64 } from '../lib/crypto'

/**
 * Dónde corre la app: Windows (Tauri, `src-tauri`), iPhone (app nativa, `ios`) o un navegador.
 * El resto del código no pregunta: usa estas funciones y cada plataforma hace lo suyo.
 */
export type Runtime = 'web' | 'tauri' | 'ios'

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown
    /** El puente de la app de iPhone (ios/Gastopolis/FileSharing.swift). En Safari no existe. */
    webkit?: { messageHandlers?: { gastopolis?: { postMessage: (file: { name: string; data: string }) => Promise<boolean> } } }
  }
}

const iosBridge = typeof window === 'undefined' ? undefined : window.webkit?.messageHandlers?.gastopolis

export const runtime: Runtime = typeof window !== 'undefined' && window.__TAURI_INTERNALS__ ? 'tauri' : iosBridge ? 'ios' : 'web'

export const isNative = runtime !== 'web'

export type SaveResult = 'saved' | 'shared' | 'cancelled'

/**
 * Guarda un archivo generado por la app (texto, o binario como un PDF o un Excel). Windows: «Guardar como».
 * iPhone: su hoja de compartir (Archivos, AirDrop, WhatsApp…). Navegador: la del móvil, si se puede; si no, descarga.
 */
export async function saveFile(fileName: string, content: string | Uint8Array, mime: string): Promise<SaveResult> {
  if (runtime === 'tauri') {
    const { invoke } = await import('@tauri-apps/api/core')
    const saved =
      typeof content === 'string'
        ? await invoke<boolean>('save_text_file', { fileName, contents: content })
        : // Binario: los bytes van tal cual en el cuerpo de la llamada (sin pasar por JSON) y el nombre en una cabecera.
          await invoke<boolean>('save_binary_file', content, { headers: { 'x-file-name': encodeURIComponent(fileName) } })
    return saved ? 'saved' : 'cancelled'
  }
  if (iosBridge) {
    // El puente solo admite texto: el contenido va en base64.
    const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content
    return (await iosBridge.postMessage({ name: fileName, data: toB64(bytes) })) ? 'shared' : 'cancelled'
  }
  const file = new File([content as BlobPart], fileName, { type: typeof content === 'string' ? `${mime};charset=utf-8` : mime })
  if (isTouchDevice() && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: fileName })
      return 'shared'
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelled'
      // Si compartir falla por otra cosa, se descarga.
    }
  }
  download(file)
  return 'saved'
}

function isTouchDevice(): boolean {
  return matchMedia('(pointer: coarse)').matches
}

function download(file: File) {
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = file.name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Pide que no se borren los datos por falta de espacio. En Windows no hace falta: ya son de la app. */
export async function requestPersistentStorage(): Promise<void> {
  if (runtime === 'tauri') return
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist()
  } catch {
    // Sin soporte: no pasa nada.
  }
}

/**
 * Copia un texto al portapapeles. El de siempre solo existe en direcciones «seguras», y la propia de la app de iPhone no
 * cuenta como tal: ahí, a la antigua.
 */
export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard)
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Sin permiso: a la antigua.
    }
  const el = document.createElement('textarea')
  el.value = text
  el.readOnly = true
  el.style.cssText = 'position:fixed;opacity:0'
  document.body.append(el)
  el.select()
  el.setSelectionRange(0, text.length)
  const ok = document.execCommand('copy')
  el.remove()
  return ok
}

/** Fecha y hora para nombres de archivo: 20261018-1945. */
export function stamp(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`
}

// ── Banco (Enable Banking) ───────────────────────────────────────────────────

/**
 * La sincronización con el banco solo existe en la app de Windows: la hace Rust (`src-tauri/src/bank.rs`), y la web no
 * puede llamar a la API (el navegador lo bloquea y no hay servidor intermedio, a propósito). Al iPhone le llegan los
 * datos con la copia.
 */
export const bankSupported = runtime === 'tauri'

export interface BankCall {
  appId: string
  keyPem: string
  method: 'GET' | 'POST' | 'DELETE'
  path: string
  query?: [string, string][]
  body?: unknown
}

export async function bankRequest(call: BankCall): Promise<{ status: number; body: string }> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke('bank_request', { call: { ...call, query: call.query ?? [] } })
}

/**
 * Entra en el banco en una ventana de la app y devuelve la dirección de vuelta (con el código) en cuanto el banco
 * redirige a ella, sin llegar a cargarla. null si se cierra la ventana.
 */
export async function bankAuthWindow(url: string, redirect: string): Promise<string | null> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke('bank_auth_window', { url, redirect })
}

/** Abre una página https en el navegador del sistema (en la web, en otra pestaña). */
export async function openExternal(url: string): Promise<void> {
  if (runtime === 'tauri') {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('open_external', { url })
  } else window.open(url, '_blank', 'noopener,noreferrer')
}
