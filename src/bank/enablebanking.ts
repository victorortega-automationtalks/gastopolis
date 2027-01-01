import { realCurrency } from '../model/accounts'
import type { BankLink } from '../model/types'

/**
 * Cliente de la API de Enable Banking (lectura de cuentas por PSD2). No sabe de red: recibe un `transport` que hace
 * la petición firmada (en Windows, el lado Rust de la app; en los tests, un banco simulado). Solo cuentas y
 * movimientos: ni pagos ni nada que mueva dinero.
 */

export interface EbRequest {
  method: 'GET' | 'POST' | 'DELETE'
  /** Ruta de la API, p. ej. «/aspsps». */
  path: string
  query?: Record<string, string>
  body?: unknown
}

export type EbTransport = (req: EbRequest) => Promise<{ status: number; body: string }>

export interface Aspsp {
  name: string
  country: string
  logo?: string
  maximum_consent_validity?: number
  psu_types?: string[]
  beta?: boolean
}

/** Identificador de una cuenta, una tarjeta o una empresa. `scheme_name`: CPAN (tarjeta), MIBN (IBAN tapado), BBAN… */
export interface EbId {
  identification?: string | null
  scheme_name?: string | null
}

export interface EbAccountRef {
  iban?: string | null
  other?: EbId | null
}

export interface EbAgent {
  bic_fi?: string | null
  name?: string | null
}

export interface EbAccount {
  uid?: string
  account_id?: EbAccountRef | null
  all_account_ids?: EbId[] | null
  account_servicer?: EbAgent | null
  identification_hash?: string
  currency?: string
  /** Suele ser el titular. */
  name?: string | null
  product?: string | null
  details?: string | null
  cash_account_type?: string | null
  /** Relación contigo: titular, cotitular… */
  psu_status?: string | null
  credit_limit?: EbAmount | null
}

export interface EbAmount {
  amount: string
  currency: string
}

export interface EbParty {
  name?: string | null
  postal_address?: {
    street_name?: string | null
    building_number?: string | null
    post_code?: string | null
    town_name?: string | null
    country_sub_division?: string | null
    country?: string | null
    address_line?: string[] | null
  } | null
  organisation_id?: EbId | null
  contact_details?: { email_address?: string | null; phone_number?: string | null } | null
}

export interface EbTransaction {
  /** Único y estable dentro de la cuenta. */
  entry_reference?: string | null
  /** Solo para pedir su detalle: puede cambiar de una lectura a otra. */
  transaction_id?: string | null
  booking_date?: string | null
  value_date?: string | null
  /** Con tarjeta, el día de la compra. */
  transaction_date?: string | null
  transaction_amount: EbAmount
  credit_debit_indicator: 'CRDT' | 'DBIT'
  status?: string | null
  remittance_information?: string[] | null
  creditor?: EbParty | null
  debtor?: EbParty | null
  creditor_account?: EbAccountRef | null
  debtor_account?: EbAccountRef | null
  /** La documentación dice lista; su ejemplo trae uno suelto. */
  creditor_account_additional_identification?: EbId | EbId[] | null
  debtor_account_additional_identification?: EbId | EbId[] | null
  creditor_agent?: EbAgent | null
  debtor_agent?: EbAgent | null
  merchant_category_code?: string | null
  bank_transaction_code?: { description?: string | null; code?: string | null; sub_code?: string | null } | null
  balance_after_transaction?: EbAmount | null
  reference_number?: string | null
  /** SDDM: mandato de un recibo domiciliado; INTL: referencia RF… */
  reference_number_schema?: string | null
  /** `instructed_amount`: lo que costó en la moneda en que se pagó. */
  exchange_rate?: { unit_currency?: string | null; exchange_rate?: string | null; instructed_amount?: EbAmount | null } | null
  /** La nota que has escrito tú en la app del banco. */
  note?: string | null
}

export interface EbBalance {
  balance_amount: { amount: string; currency: string }
  balance_type?: string
  reference_date?: string | null
}

export interface EbSession {
  session_id: string
  accounts: EbAccount[]
  aspsp: { name: string; country: string }
  access: { valid_until: string }
}

/** Error de la API con un mensaje que se entiende. `expired`: el permiso del banco ya no vale (hay que renovarlo). */
export class EbError extends Error {
  readonly status: number
  readonly expired: boolean
  constructor(status: number, message: string, expired = false) {
    super(message)
    this.status = status
    this.expired = expired
  }
}

/** Códigos de la API que significan que la sesión con el banco ya no vale y hay que volver a dar permiso. */
const SESSION_GONE = new Set(['EXPIRED_SESSION', 'CLOSED_SESSION', 'REVOKED_SESSION', 'SESSION_DOES_NOT_EXIST'])

/**
 * Traduce un error de la API. Siempre deja a la vista el código y el mensaje originales («[CÓDIGO] mensaje»): un error
 * que no se reconoce no se disfraza de otro (pasó: cualquier 403 se leía como «permiso caducado»).
 */
export function explain(status: number, body: string): EbError {
  let code = ''
  let detail = ''
  try {
    const j = JSON.parse(body) as { code?: string | number; error?: string; message?: string; detail?: unknown }
    code = typeof j.error === 'string' ? j.error : ''
    const extra = j.detail == null ? '' : typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail)
    detail = [j.message, extra].filter(Boolean).join(' · ').slice(0, 300)
  } catch {
    detail = body.slice(0, 200)
  }
  const raw = [code && `[${code}]`, detail || `HTTP ${status}`].filter(Boolean).join(' ')
  const say = (msg: string, expired = false) => new EbError(status, `${msg} (Enable Banking: ${raw})`, expired)
  const text = `${code} ${detail}`.toLowerCase()

  if (SESSION_GONE.has(code) || /session (is )?(expired|closed|revoked)/.test(text))
    return say('El permiso del banco ha caducado o se ha revocado: renuévalo para seguir sincronizando.', true)
  if (code === 'REDIRECT_URI_NOT_ALLOWED')
    return say(
      'La dirección de vuelta no está registrada en tu aplicación de Enable Banking. En su panel, en «Redirect URLs», añade exactamente la misma que tienes en el paso 5 del tutorial (Cuentas → Credencial).',
    )
  if (code === 'NO_ACCOUNTS_ADDED')
    return say('Tu aplicación está en modo restringido y aún no tiene cuentas enlazadas. En el panel de Enable Banking pulsa «Activate by linking accounts».')
  if (code === 'ACCESS_DENIED' || code === 'UNAUTHORIZED_IP')
    return say('Enable Banking no deja a tu aplicación hacer esto. Revisa en su panel que la aplicación esté activa y tenga «Account information» (AIS).')
  if (code === 'WRONG_ASPSP_PROVIDED') return say('Enable Banking no reconoce ese banco en ese país.')
  if (code === 'EXPIRED_AUTHORIZATION_CODE' || code === 'WRONG_AUTHORIZATION_CODE' || code === 'ALREADY_AUTHORIZED')
    return say('La vuelta del banco ya no vale (el código caduca en minutos). Vuelve a conectar.')
  // Aplicación registrada pero sin activar: hay que enlazar alguna cuenta en el panel («Activate by linking accounts»).
  if (/not active|inactive|not activated|is not enabled/.test(text))
    return say(
      'Tu aplicación de Enable Banking aún no está activa. En su panel pulsa «Activate by linking accounts» y enlaza al menos un banco (paso 4 del tutorial); después vuelve a probar.',
    )
  // Un 403 «Application does not exist» es la credencial, no el permiso del banco.
  if ((status === 401 || status === 403) && /jwt|token|signature|application|kid|authorization_not_provided/.test(text))
    return say('Enable Banking no acepta la credencial: revisa el id de la aplicación y el archivo .pem (Cuentas → Credencial).')
  if (status === 429 || code === 'ASPSP_RATE_LIMIT_EXCEEDED')
    return say('El banco limita las consultas (4 al día sin ti delante): se volverá a intentar más tarde.')
  if (status >= 500 || code === 'ASPSP_ERROR' || code === 'ASPSP_TIMEOUT')
    return say('El banco o Enable Banking no responden bien ahora mismo. Prueba más tarde.')
  return new EbError(status, `Enable Banking respondió ${status}: ${raw}`)
}

export function ebClient(transport: EbTransport) {
  const call = async <T>(req: EbRequest): Promise<T> => {
    const r = await transport(req)
    if (r.status < 200 || r.status >= 300) throw explain(r.status, r.body)
    return (r.body ? JSON.parse(r.body) : {}) as T
  }
  return {
    /** Bancos disponibles en un país (ES, LT para Revolut…). */
    async aspsps(country: string): Promise<Aspsp[]> {
      const r = await call<{ aspsps: Aspsp[] }>({ method: 'GET', path: '/aspsps', query: { country, psu_type: 'personal', service: 'AIS' } })
      return r.aspsps ?? []
    },
    /** Empieza la autorización: devuelve la dirección del banco donde entrar. */
    async startAuth(p: { aspsp: { name: string; country: string }; validUntil: string; redirectUrl: string; state: string }): Promise<string> {
      const r = await call<{ url: string }>({
        method: 'POST',
        path: '/auth',
        body: { access: { valid_until: p.validUntil }, aspsp: p.aspsp, state: p.state, redirect_url: p.redirectUrl, psu_type: 'personal', language: 'es' },
      })
      return r.url
    },
    /** Cambia el código de vuelta por una sesión con las cuentas autorizadas. */
    createSession: (code: string) => call<EbSession>({ method: 'POST', path: '/sessions', body: { code } }),
    deleteSession: (id: string) => call<unknown>({ method: 'DELETE', path: `/sessions/${encodeURIComponent(id)}` }),
    /** Movimientos de una cuenta entre dos fechas, juntando todas las páginas. */
    async transactions(uid: string, range: { dateFrom: string; dateTo: string }): Promise<EbTransaction[]> {
      const out: EbTransaction[] = []
      let key: string | undefined
      for (let page = 0; page < 200; page++) {
        const query: Record<string, string> = { date_from: range.dateFrom, date_to: range.dateTo }
        if (key) query.continuation_key = key
        const r = await call<{ transactions?: EbTransaction[]; continuation_key?: string | null }>({
          method: 'GET',
          path: `/accounts/${encodeURIComponent(uid)}/transactions`,
          query,
        })
        out.push(...(r.transactions ?? []))
        key = r.continuation_key ?? undefined
        if (!key) break
      }
      return out
    },
    async balance(uid: string): Promise<BankLink['balance']> {
      const r = await call<{ balances?: EbBalance[] }>({ method: 'GET', path: `/accounts/${encodeURIComponent(uid)}/balances` })
      const first = (...types: string[]) => types.map((t) => r.balances?.find((b) => b.balance_type === t)).find(Boolean)
      // Mejor el disponible o el contable de cierre; si no, el primero que haya.
      const pick = first('ITAV', 'CLAV', 'ITBD', 'CLBD', 'XPCD') ?? r.balances?.[0]
      if (!pick) return undefined
      const amount = Number(pick.balance_amount.amount)
      const booked = Number(first('ITBD', 'CLBD')?.balance_amount.amount ?? NaN)
      return {
        amount,
        date: pick.reference_date ?? new Date().toISOString().slice(0, 10),
        currency: realCurrency(pick.balance_amount.currency),
        ...(Number.isFinite(booked) && booked !== amount ? { booked } : {}),
      }
    },
    /** Los datos de una cuenta ya conectada, sin renovar el permiso. */
    details: (uid: string) => call<EbAccount>({ method: 'GET', path: `/accounts/${encodeURIComponent(uid)}/details` }),
  }
}

export type EbClient = ReturnType<typeof ebClient>

/** Lee el código de vuelta de la dirección a la que redirige el banco (o de lo que pegue el usuario). */
export function parseCallback(input: string): { code?: string; state?: string; error?: string } {
  const q = input.includes('?') ? input.slice(input.indexOf('?') + 1) : input
  const p = new URLSearchParams(q.split('#')[0])
  return { code: p.get('code') ?? undefined, state: p.get('state') ?? undefined, error: p.get('error_description') ?? p.get('error') ?? undefined }
}
