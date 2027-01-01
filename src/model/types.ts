import type { Assumptions, Lever } from './lab'
/** Naturaleza de un movimiento. Las transferencias mueven dinero entre bolsillos propios (ahorro, inversión). */
export type Kind = 'expense' | 'income' | 'transfer'

export const KINDS: Kind[] = ['expense', 'income', 'transfer']

/** Fecha local sin hora, `yyyy-mm-dd`. Se compara como texto. */
export type ISODate = string

/**
 * Lo que el banco cuenta de un movimiento además de la fecha, el importe y el concepto. Cada banco manda lo suyo: aquí solo
 * está lo que viene, y solo si añade algo. Se saca en `bank/details.ts` y se enseña en la ficha (`model/facts.ts`).
 */
export interface BankDetails {
  /** Quien está al otro lado: quien cobra si sale dinero, quien paga si entra. */
  peer?: {
    name?: string
    /** Su cuenta: el IBAN sin espacios u otro número. */
    account?: string
    /** Su banco, por su nombre o por su BIC. */
    bank?: string
    /** Dirección o población. */
    place?: string
    /** País, en dos letras. */
    country?: string
    /** NIF u otro identificador de la empresa. */
    taxId?: string
    /** Teléfono o correo de la empresa. */
    contact?: string
  }
  /** Tipo de comercio (MCC, ISO 18245). */
  mcc?: string
  /** Qué operación es, según el banco: sus códigos ISO 20022 y su descripción. */
  op?: { code?: string; sub?: string; text?: string }
  /** Las últimas cifras de la tarjeta con la que se pagó. */
  card?: string
  /** Cuándo se hizo de verdad y su fecha valor, si no son la del apunte. */
  madeOn?: ISODate
  valueOn?: ISODate
  /** Lo que quedó en la cuenta después. */
  balance?: number
  /** Referencia del pago. Con `mandate`, es la del recibo domiciliado: siempre la misma. */
  reference?: string
  mandate?: boolean
  /** En la moneda en que se pagó, con su cambio. */
  original?: { amount?: number; currency?: string; rate?: number }
  /** El texto del banco, cuando el concepto lo has puesto tú (apuntado o importado antes de que llegara). */
  text?: string
  /** La nota que escribiste en la app del banco. */
  note?: string
}

/** Un abono de intereses o una comisión que ha calculado la app en una cuenta virtual. Ver `model/yield.ts`. */
export interface AutoPosting {
  type: 'interest' | 'fee'
  /** Desde qué día cuenta (hasta la víspera de su fecha). */
  from: ISODate
  /** Intereses: con qué tipo y qué retención, y lo que era antes de descontarla. */
  rate?: number
  tax?: number
  gross?: number
}

export interface Movement {
  id: string
  date: ISODate
  /** Con signo: negativo sale del bolsillo disponible, positivo entra. */
  amount: number
  /** Copia de `Category.kind`; se mantiene sincronizada para poder indexar. */
  kind: Kind
  /** Texto tal y como se escribió (recortado). */
  concept: string
  /** Concepto normalizado para agrupar: minúsculas, sin tildes ni espacios dobles. */
  conceptKey: string
  categoryId: string
  merchantId?: string
  tags: string[]
  notes?: string
  /** Texto original del banco, cuando `notes` lleva una nota tuya. */
  bankText?: string
  source: 'import' | 'manual' | 'sample' | 'bank'
  importBatchId?: string
  createdAt: number
  /** Cuenta a la que pertenece (efectivo, una cuenta del banco…). Sin cuenta: los de antes de que existieran. */
  accountId?: string
  /** Identificador del movimiento en el banco: evita traerlo dos veces. */
  externalId?: string
  /** Todo lo demás que dice el banco: quién, su cuenta, la tarjeta, la referencia… */
  details?: BankDetails
  /**
   * La otra cuenta de un traspaso, cuando es tuya y no trae sus movimientos (una virtual, el efectivo): entonces este
   * movimiento cuenta en las dos. Solo vale mientras sea un traspaso (`peerOf`). Vacía: la has soltado tú y no se vuelve a
   * asociar sola.
   */
  peerAccountId?: string
  /** Se ha deducido por el concepto, no por el IBAN: si aparece el otro lado de verdad, manda ese. */
  peerGuess?: boolean
  /** Su otro lado, cuando se sabe cuál es: ya estaba apuntado en esa cuenta, y cada uno cuenta en la suya. */
  twinId?: string
  /** Lo ha calculado la app. Si corriges el importe o la fecha, deja de serlo y no se vuelve a tocar. */
  auto?: AutoPosting
  /** Solo en memoria, nunca se guarda: visto desde la otra cuenta (lo que sale de una entra en la otra). */
  mirrored?: boolean
  /** Solo en memoria, nunca se guarda: traspaso que solo cambia de sitio entre dos cuentas de aquí; la otra. Ver `outflow`. */
  still?: string
  /**
   * Solo en memoria, nunca se guarda: fecha real de un cobro que cuenta para otro mes (nómina inteligente). Entonces
   * `date` es la fecha contable. Ver `model/payday.ts`.
   */
  realDate?: ISODate
}

export type AccountKind = 'cash' | 'bank' | 'other'

/** Enlace de una cuenta con su banco a través de Enable Banking (solo lectura). */
export interface BankLink {
  provider: 'enablebanking'
  aspsp: { name: string; country: string }
  /** Id de la cuenta en la sesión actual (cambia al renovar). */
  accountUid: string
  /** Huella estable de la cuenta entre sesiones: sirve para reconocerla al renovar el permiso. */
  identificationHash?: string
  /** IBAN enmascarado para enseñarlo (ES12 •••• 3456). */
  ibanMasked?: string
  currency: string
  sessionId: string
  /** Hasta cuándo vale el permiso del banco (ISO con hora). */
  validUntil: string
  /** Última sincronización correcta (ms). */
  lastSyncAt?: number
  /** Última sincronización forzada a mano (ms): se permite una al día. */
  manualSyncAt?: number
  /** Desde qué día traer movimientos (lo anterior ya está, p. ej. importado del Excel). */
  syncFrom?: ISODate
  /** Hasta qué día (incluido) están ya traídos los movimientos. */
  syncedThrough?: ISODate
  lastError?: string
  balance?: { amount: number; date: string; currency?: string; /** Lo contabilizado, si no es lo mismo que lo disponible. */ booked?: number }
  /** IBAN completo: reconoce los traspasos entre tus cuentas. */
  iban?: string
  /** Lo que el banco cuenta de la cuenta. Vacío: se ha preguntado y no dice nada. */
  info?: AccountInfo
  /** Ya se han releído los movimientos recientes para completar sus datos (hasta la 0.28 solo se guardaba el concepto). */
  detailed?: boolean
  /** Lo que aún no se ha asentado: no cuenta todavía y puede cambiar. Se renueva entero en cada sincronización. */
  pending?: { date: ISODate; amount: number; concept: string }[]
}

export interface AccountInfo {
  holder?: string
  product?: string
  /** Código ISO del tipo de cuenta (CACC, SVGS, CARD, LOAN…). */
  type?: string
  /** No es solo tuya. */
  shared?: boolean
  /** Descubierto o crédito que admite. */
  limit?: number
  bic?: string
  /** Otros IBAN de la misma cuenta (Revolut tiene uno lituano y otro español). */
  also?: string[]
}

/** Credencial de la aplicación de Enable Banking del usuario. Solo en este dispositivo: no va en las copias. */
export interface BankSecret {
  id: 'enablebanking'
  /** Id de la aplicación (el nombre del archivo .pem). */
  appId: string
  privateKeyPem: string
  /** Dirección de vuelta registrada en el panel de Enable Banking. */
  redirectUrl: string
}

export type Every = 'month' | 'quarter' | 'year'

/** Algo que llega solo cada cierto tiempo en una cuenta virtual. */
interface Scheduled {
  every: Every
  /** Cuándo toca la próxima vez. Al apuntarse pasa a la siguiente, así que lo que borres no vuelve. */
  next: ISODate
  /** Día del mes (el 31 es el último): `next` en un mes corto no lo dice. */
  day: number
}

export interface Interest extends Scheduled {
  /** Interés anual, en % (TIN). */
  rate: number
  /** Retención que descuenta el banco, en %. */
  tax: number
}

export interface Fee extends Scheduled {
  amount: number
}

/** `other` son las cuentas virtuales: las que no se pueden conectar. */
export interface Account {
  id: string
  name: string
  kind: AccountKind
  color: string
  order: number
  archived?: boolean
  /** Icono elegido (de `iconRegistry`); si no, el de su tipo. */
  icon?: string
  /** Cuentas sin banco: lo que había antes de lo apuntado. Saldo = esto + la suma de sus movimientos. */
  opening?: number
  /** Cuándo se dijo cuánto había (ms): los traspasos del banco anteriores ya están dentro de ese saldo. */
  balanceAt?: number
  /** Es para ahorrar: lo que mandas aquí cuenta como ahorro. */
  saving?: boolean
  /** Cómo se reconocen en tus bancos los traspasos con esta cuenta: su IBAN o lo que pone el concepto. */
  match?: { ibans?: string[]; words?: string[] }
  interest?: Interest
  fee?: Fee
  bank?: BankLink
}

export interface Category {
  id: string
  name: string
  kind: Kind
  parentId: string | null
  color: string
  icon: string
  budgetMonthly?: number
  order: number
}

export interface Merchant {
  id: string
  name: string
  aliases: string[]
}

export interface Rule {
  id: string
  name: string
  matchType: 'contains' | 'equals' | 'regex'
  pattern: string
  set: { categoryId?: string; merchantId?: string }
  priority: number
  enabled: boolean
}

/** Una decisión tomada en Clasificar: qué se puso y cómo estaba antes, para poder cambiarla o deshacerla. */
export interface ClassifiedEntry {
  id: string
  at: number
  /** El comercio, tal como se enseñaba. */
  name: string
  categoryId: string
  /** Por si la categoría se borra después. */
  categoryName: string
  items: { id: string; categoryId: string; kind: Kind }[]
  /** La regla que se creó para los que lleguen después. */
  ruleId?: string
  /** Las reglas que se fueron con ellos (vuelven al deshacer). */
  movedRules?: string[]
  /** La categoría entera cambió de tipo sin moverse nada: cómo eran ella y las que colgaban de ella. */
  turned?: Pick<Category, 'id' | 'kind' | 'parentId'>[]
}

export interface GoalContribution {
  id: string
  date: ISODate
  /** Positivo = aportación; negativo = retirada. */
  amount: number
  note?: string
}

export interface Goal {
  id: string
  name: string
  icon: string
  color: string
  target: number
  deadline?: ISODate
  /** Lo que ya había ahorrado al crear el objetivo. */
  initial: number
  /** Desde cuándo cuentan las transferencias de las categorías vinculadas. */
  startDate: ISODate
  /**
   * Categorías de transferencia cuyo dinero apartado va a este objetivo (p. ej. «Ahorro vivienda»).
   * Una categoría solo puede alimentar un objetivo.
   */
  linkedCategoryIds: string[]
  /** Aportaciones apuntadas a mano. */
  contributions: GoalContribution[]
  priority: number
  createdAt: number
  archived?: boolean
}

export type LeakStatus = 'kept' | 'cancel' | 'ignored'

/** Lo que el usuario decidió sobre una fuga detectada. El id es el de la fuga (estable entre análisis). */
export interface LeakDecision {
  id: string
  status: LeakStatus
  decidedAt: number
  /** Coste anual que tenía al decidir (para el «ahorrarías» de lo marcado para cancelar). */
  yearlyCost: number
}

export interface ImportBatch {
  id: string
  fileName: string
  importedAt: number
  count: number
}

export type ThemeName = 'neon' | 'polar' | 'system'
export type Quality = 'auto' | 'high' | 'low'

export interface Settings {
  id: 'settings'
  currency: string
  locale: string
  /** Mes (1–12) en el que empieza el año fiscal/personal. */
  fiscalYearStart: number
  theme: ThemeName
  quality: Quality
  /** Detector de fugas: importe máximo de un «gasto hormiga». */
  leakAntMax?: number
  /** Detector de fugas: días entre dos cargos iguales para considerarlos duplicados. */
  leakDupDays?: number
  /** Cuándo se hizo la última copia de seguridad (ms). */
  lastBackupAt?: number
  /** Último mes («aaaa-mm») cuyo cierre se ha visto o descartado: no se vuelve a proponer. */
  lastClosedMonth?: string
  /** Nómina inteligente: los ingresos mensuales cuentan para el mes que pagan (activado si no se dice nada). */
  paydayShift?: boolean
  /** Cada cuántas horas se sincronizan los bancos solos (PSD2 permite hasta 4 lecturas al día sin ti delante). */
  bankSyncHours?: number
  /** Ya se separaron los colores que se repetían entre categorías (hasta la 0.26 solo había 8 tonos). */
  colorsSpread?: boolean
}

/** Escenario guardado del Laboratorio: palancas y supuestos con nombre. */
export interface Scenario {
  id: string
  name: string
  levers: Lever[]
  assumptions: Assumptions
  createdAt: number
}

export interface Backup {
  app: 'gastopolis'
  version: 1
  exportedAt: string
  settings: Settings
  categories: Category[]
  movements: Movement[]
  merchants: Merchant[]
  rules: Rule[]
  goals: Goal[]
  batches: ImportBatch[]
  decisions?: LeakDecision[]
  scenarios?: Scenario[]
  accounts?: Account[]
  classified?: ClassifiedEntry[]
}
