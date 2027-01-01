import { normalizeKey } from '../lib/text'
import { ibansOf } from './accounts'
import { sameAccount } from './iban'
import { shopKey } from './mcc'
import type { Account, Category, Kind, Movement } from './types'

/**
 * Clasificación automática de movimientos por su concepto, sin red: un catálogo de comercios y palabras habituales en
 * los extractos de bancos españoles, más tres pistas que salen de tus propios datos (tu nombre, quién te paga la nómina
 * y quién te paga otros trabajos) y lo que dice el banco aparte del concepto (el IBAN del otro lado, el tipo de comercio).
 * Lo usan la sincronización con el banco (para lo nuevo), Clasificar y la revisión de lo
 * que no cuadra (`model/review.ts`). Siempre por detrás de tus reglas y de lo que tú hayas clasificado a mano.
 */

export interface AutoCategory {
  key: string
  name: string
  kind: Kind
  /** Otros nombres con los que puede existir ya la categoría (se reutiliza en vez de crear otra). */
  aliases?: string[]
}

const cat = (key: string, name: string, kind: Kind, aliases: string[] = []): AutoCategory => ({ key, name, kind, aliases })

export const AUTO_CATEGORIES = {
  // Gastos
  supermarket: cat('supermarket', 'Supermercado', 'expense', ['Supermercados', 'Comida', 'Alimentación', 'Compra', 'Super']),
  restaurants: cat('restaurants', 'Restaurantes y bares', 'expense', ['Restaurantes', 'Bares', 'Comer fuera', 'Cenas', 'Restauración']),
  delivery: cat('delivery', 'Comida a domicilio', 'expense', ['Delivery', 'Glovo', 'Uber Eats']),
  fuel: cat('fuel', 'Gasolina', 'expense', ['Combustible', 'Gasolinera', 'Carburante']),
  transport: cat('transport', 'Transporte', 'expense', ['Transporte público', 'Taxi', 'Movilidad']),
  vehicle: cat('vehicle', 'Coche y moto', 'expense', ['Coche', 'Moto', 'Vehículo', 'Taller']),
  travel: cat('travel', 'Viajes', 'expense', ['Vacaciones', 'Viaje', 'Hoteles']),
  online: cat('online', 'Compras online', 'expense', ['Amazon', 'Compras', 'Online']),
  clothes: cat('clothes', 'Ropa y calzado', 'expense', ['Ropa', 'Moda']),
  tech: cat('tech', 'Tecnología', 'expense', ['Electrónica', 'Informática']),
  leisure: cat('leisure', 'Ocio y espectáculos', 'expense', ['Ocio', 'Entradas', 'Conciertos', 'Cine']),
  subscriptions: cat('subscriptions', 'Suscripciones', 'expense', ['Suscripción', 'Streaming']),
  health: cat('health', 'Salud', 'expense', ['Farmacia', 'Médico', 'Sanidad']),
  beauty: cat('beauty', 'Cuidado personal', 'expense', ['Belleza', 'Peluquería', 'Perfumería']),
  tobacco: cat('tobacco', 'Tabaco y vapers', 'expense', ['Tabaco', 'Vapers', 'Vaper', 'Vapeo', 'Estanco']),
  sport: cat('sport', 'Deporte', 'expense', ['Gimnasio', 'Gym', 'Deportes']),
  betting: cat('betting', 'Apuestas y juego', 'expense', ['Apuestas', 'Juego', 'Lotería']),
  home: cat('home', 'Hogar', 'expense', ['Casa', 'Vivienda', 'Alquiler', 'Bricolaje', 'Muebles']),
  bills: cat('bills', 'Suministros', 'expense', ['Luz', 'Agua', 'Gas', 'Teléfono', 'Internet', 'Facturas']),
  insurance: cat('insurance', 'Seguros', 'expense', ['Seguro']),
  education: cat('education', 'Educación', 'expense', ['Formación', 'Estudios', 'Cursos', 'Libros']),
  fees: cat('fees', 'Comisiones bancarias', 'expense', ['Comisiones', 'Banco']),
  taxes: cat('taxes', 'Impuestos y tasas', 'expense', ['Impuestos', 'Tasas', 'Multas']),
  gifts: cat('gifts', 'Regalos', 'expense', ['Regalo', 'Navidad']),
  bizumOut: cat('bizumOut', 'Bizum enviados', 'expense', ['Bizum', 'Pagos a amigos']),
  // Lo que te devuelven no es un ingreso: entra en una categoría de gasto y resta de lo gastado.
  bizumIn: cat('bizumIn', 'Bizum recibidos', 'expense', ['Bizum']),
  refunds: cat('refunds', 'Devoluciones de compras', 'expense', ['Devoluciones', 'Reembolsos', 'Reembolso']),
  // Ingresos
  payroll: cat('payroll', 'Nómina', 'income', ['Nóminas', 'Sueldo', 'Salario', 'Trabajo']),
  work: cat('work', 'Trabajos y colaboraciones', 'income', ['Trabajos', 'Colaboraciones', 'Freelance', 'Otros trabajos']),
  taxRefund: cat('taxRefund', 'Devolución de Hacienda', 'income', ['Hacienda', 'Devolución IRPF', 'Renta']),
  interest: cat('interest', 'Intereses y rendimientos', 'income', ['Intereses', 'Rendimientos', 'Dividendos']),
  sales: cat('sales', 'Ventas de segunda mano', 'income', ['Ventas', 'Wallapop', 'Vinted']),
  bonus: cat('bonus', 'Bonificaciones y promociones', 'income', ['Bonificaciones', 'Promociones', 'Cashback']),
  // Traspasos (dinero que cambia de bolsillo)
  ownTransfer: cat('ownTransfer', 'Traspasos entre mis cuentas', 'transfer', ['Traspasos', 'Traspaso']),
  savings: cat('savings', 'Ahorro e inversión', 'transfer', ['Inversión', 'Inversiones', 'Ahorro', 'Fondos']),
} satisfies Record<string, AutoCategory>

export type AutoKey = keyof typeof AUTO_CATEGORIES

/** «Compra En Amazon*Mk2» → « compra en amazon mk2 »: palabras sueltas, sin tildes ni símbolos, con espacios en los bordes. */
export function words(concept: string): string {
  return ` ${normalizeKey(concept)
    .replace(/[^a-z0-9ñ]+/g, ' ')
    .trim()} `
}

/** Alguna de estas palabras o frases, enteras («bp» no casa con «bpm»). Admiten fragmentos de regex. */
const any = (...terms: string[]) => new RegExp(` (?:${terms.join('|')}) `)
/** «ES Zurbalejos»: estación de servicio, si es lo primero del concepto. */
const STATION = /^ es [a-z]{3}/
/** Pasarelas que van delante del comercio: manda lo que viene detrás («Klarna*Zara» es Zara). */
const GATEWAY = /^ (?:klarna|paypal|sumup|zettle|izettle|sp|mgp|stripe) (?=[a-zñ])/

/**
 * Lo que escribe el propio banco cuando mueves dinero dentro de él (Revolut: huchas, divisas, cripto, inversión). Se mira
 * antes que nada: «Move to save día 12» no es el supermercado, ni «Exchanged to BTC» un envío a alguien.
 */
const INTERNAL: [AutoKey, RegExp][] = [
  ['savings', any('robo portfolio', 'investment account', 'exchanged (?:to|from) (?!eur |usd |gbp |chf )[a-z]+', 'revolut x')],
  ['ownTransfer', any('exchanged (?:to|from) [a-z]+', 'top up by', '(?:off|move) to save', 'payment from self', 'redondeo')],
  ['ownTransfer', /^ (?:(?:to|from) (?:eur|usd|gbp|chf) |(?:on hold|release) $)/],
]

/** Catálogo: el primero que casa gana, así que lo específico va antes que lo general. */
const CATALOG: [AutoKey, RegExp][] = [
  // Traspasos y ahorro
  [
    'savings',
    any(
      'robinhood',
      'etoro',
      'xtb',
      'bit2me',
      'crypto com',
      'myinvestor',
      'indexa',
      'indexa capital',
      'trade republic',
      'degiro',
      'interactive brokers',
      'bitpanda',
      'binance',
      'coinbase',
      'kraken',
      'finizens',
      'inbest',
      'openbank broker',
      'plan de pensiones',
      'fondo de inversion',
      'fondo',
      'fondos',
      'aportacion',
    ),
  ],
  [
    'ownTransfer',
    any(
      'revolut',
      'traspaso',
      'traspasos',
      'interna',
      'interno',
      'trans interna',
      'transferencia interna',
      'transferencia propia',
      'hucha',
      'entre cuentas',
      'mi cuenta',
      'n26',
      'wise',
      'paypal recarga',
    ),
  ],
  // De una misma marca, cosas distintas: la suscripción no es un viaje ni un pedido.
  ['subscriptions', any('uber one', 'bolt plus', 'glovo prime')],
  // Antes que las tiendas online: se paga con ellas («Klarna*vapeo»).
  ['tobacco', any('vapers?', 'vapeo', 'vape', 'vapes', 'vape ?shop', 'vapsolo', 'tabacos?', 'tabacalera', 'estanco', 'expendeduria')],
  // Comida
  ['delivery', any('uber eats', 'eats', 'glovo', 'just eat', 'justeat', 'deliveroo', 'telepizza', 'dominos', 'domino s pizza')],
  [
    'supermarket',
    any(
      'mercadona',
      'carrefour',
      'lidl',
      'dia',
      'dia market',
      'alcampo',
      'mialcampo',
      'eroski',
      'aldi',
      'ahorramas',
      'hipercor',
      'supercor',
      'consum',
      'simply',
      'froiz',
      'gadis',
      'bonpreu',
      'condis',
      'caprabo',
      'masymas',
      'covirán',
      'coviran',
      'spar',
      'family cash',
      'lupa',
      'el arbol',
      'hiper',
      'supermercado',
      'supermercados',
      'super',
      'carref',
      'fruteria',
      'fruta',
      'charcuteria',
      'carniceria',
      'panaderia',
      'pescaderia',
      'mercado',
    ),
  ],
  // Movilidad
  [
    'fuel',
    any(
      'e s',
      'bp',
      'repsol',
      'cepsa',
      'moeve',
      'galp',
      'shell',
      'plenergy',
      'plenoil',
      'petroprix',
      'ballenoil',
      'petronor',
      'avia',
      'campsa',
      'disa',
      'meroil',
      'bonarea',
      'gasolinera',
      'gasolineras',
      'carburante',
      'carburantes',
      'estacion de servicio',
      'area de servicio',
    ),
  ],
  [
    'tech',
    any(
      'instant gaming',
      'eneba',
      'kinguin',
      'g2a',
      'cdkeys',
      'royalcdkeys',
      'epic games',
      'riot games',
      'backmarket',
      'back market',
      'pccomponentes',
      'pc componentes',
      'media markt',
      'mediamarkt',
      'fnac',
      'worten',
      'apple store',
      'apple com store',
      'xiaomi',
      'samsung',
      'coolmod',
      'aussar',
      'game',
      'steam',
      'playstation',
      'nintendo',
      'xbox',
    ),
  ],
  [
    'travel',
    any(
      'booking',
      'booking com',
      'airbnb',
      'edreams',
      'expedia',
      'vueling',
      'ryanair',
      'iberia',
      'easyjet',
      'air europa',
      'volotea',
      'binter',
      'hotel',
      'hoteles',
      'hostal',
      'apartamentos',
      'viajes',
      'viaje',
      'ski',
      'forfait',
      'trainline',
      'aena',
      'aeropuerto',
      'aeroport',
      'wizz',
      'wizz air',
      'rumbo',
      'logitravel',
      'destinia',
      'nh hotel',
      'melia',
      'parador',
    ),
  ],
  [
    'transport',
    any(
      'flixbus',
      'sncf',
      'trenitalia',
      'italo',
      'deutsche bahn',
      'db vertrieb',
      'comboios',
      'eurostar',
      'movilidad',
      'bicimad',
      'tribbu',
      'tribbuappcom',
      'ubr',
      'tussam',
      'tmb',
      'fgc',
      'ferrocarriles',
      'uber',
      'cabify',
      'bolt',
      'free now',
      'freenow',
      'taxi',
      'renfe',
      'ouigo',
      'iryo',
      'metro',
      'emt',
      'crtm',
      'alsa',
      'avanza',
      'blablacar',
      'parking',
      'aparcamiento',
      'empark',
      'telpark',
      'peaje',
      'autopista',
      'via t',
      'avis',
      'rent a car',
      'rent a c',
      'europcar',
      'sixt',
      'hertz',
      'goldcar',
      'wiber',
      'centauro',
      'enterprise',
      'zity',
      'share now',
      'cooltra',
      'acciona',
      'lime',
    ),
  ],
  [
    'vehicle',
    any(
      'taller',
      'talleres',
      'itv',
      'neumaticos',
      'norauto',
      'feu vert',
      'midas',
      'motor',
      'motos',
      'moto',
      'motozem',
      'recambios',
      'lavado',
      'autolavado',
      'concesionario',
      'dgt',
    ),
  ],
  // Compras
  [
    'subscriptions',
    any(
      'hetzner',
      'hostinger',
      'godaddy',
      'namecheap',
      'ovh',
      'cloudflare',
      'digitalocean',
      'vercel',
      'github',
      'anthropic',
      'claude',
      'cursor',
      'perplexity',
      'midjourney',
      'elevenlabs',
      'suno',
      'figma',
      'linkedin',
      'zoom us',
      'zapier',
      'n8n',
      'instantly',
      'nordvpn',
      'proton',
      'duolingo',
      'crunchyroll',
      'movistar plus',
      'premium plan',
      'plan fee',
      'apple com bill',
      'itunes',
      'icloud',
      'netflix',
      'spotify',
      'hbo',
      'max',
      'disney',
      'disney plus',
      'prime video',
      'amazon prime',
      'youtube',
      'google',
      'google one',
      'openai',
      'chatgpt',
      'adobe',
      'microsoft',
      'ionos',
      'dazn',
      'filmin',
      'audible',
      'patreon',
      'twitch',
      'strava',
      'dropbox',
      'canva',
      'notion',
    ),
  ],
  [
    'online',
    any(
      'amazon',
      'amzn',
      'aliexpress',
      'alipay',
      'shein',
      'temu',
      'ebay',
      'klarna',
      'zalando',
      'miravia',
      'wallapop',
      'vinted',
      'milanuncios',
      'todocoleccion',
    ),
  ],
  [
    'clothes',
    any(
      'primark',
      'zara',
      'pull bear',
      'bershka',
      'stradivarius',
      'massimo dutti',
      'mango',
      'h m',
      'hm',
      'lefties',
      'nike',
      'nikepos',
      'adidas',
      'new balance',
      'puma',
      'jd sports',
      'foot locker',
      'footlocker',
      'futbolmania',
      'springfield',
      'cortefiel',
      'kiabi',
      'uniqlo',
      'vans',
      'zapatos',
      'zapateria',
      'urban rider',
    ),
  ],
  // C&A, no «Zurba S.C.A.» (sin lookbehind: hay iPhone que no lo entienden).
  ['clothes', /(?:^|[^ ]{2}| [^s]) c a /],
  [
    'sport',
    any(
      'decathlon',
      'gimnasio',
      'gym',
      'fitness',
      '[a-z]fitness',
      'basic fit',
      'basicfit',
      'mcfit',
      'altafit',
      'vivagym',
      'go fit',
      'padel',
      'bicicletas',
      'bicis',
      'ciclismo',
      'running',
      'sprinter',
      'forum sport',
      'arbitro',
    ),
  ],
  [
    'home',
    any(
      'bazar',
      'flying tiger',
      'tedi',
      'action',
      'muy mucho',
      'ikea',
      'leroy merlin',
      'bricomart',
      'bricoman',
      'brico depot',
      'bricolaje',
      'aki',
      'conforama',
      'jysk',
      'maisons du monde',
      'zara home',
      'alquiler',
      'comunidad',
      'ferreteria',
      'muebles',
      'jardin',
      'vivero',
    ),
  ],
  [
    'bills',
    any(
      'iberdrola',
      'endesa',
      'naturgy',
      'holaluz',
      'totalenergies',
      'octopus',
      'canal de isabel',
      'canal isabel',
      'aguas',
      'agua',
      'gas natural',
      'vodafone',
      'movistar',
      'telefonica',
      'orange',
      'digi',
      'pepephone',
      'lowi',
      'simyo',
      'o2',
      'masmovil',
      'yoigo',
      'jazztel',
      'finetwork',
    ),
  ],
  [
    'insurance',
    any(
      'mutua',
      'mutua madrilena',
      'mapfre',
      'axa',
      'allianz',
      'linea directa',
      'generali',
      'reale',
      'zurich',
      'santalucia',
      'ocaso',
      'verti',
      'qualitas',
      'seguro',
      'seguros',
      'adeslas',
      'sanitas',
      'dkv',
      'asisa',
    ),
  ],
  [
    'health',
    any(
      'farmacia',
      'farmacias',
      'farmaciasdirect',
      'parafarmacia',
      'clinica',
      'clin',
      'dental',
      'dentista',
      'psicologia',
      'psicologo',
      'fisio',
      'fisioterapia',
      'medico',
      'hospital',
      'optica',
      'opticas',
      'ortopedia',
      'ortoprime',
      'podologo',
      'quiron',
      'vithas',
      'laboratorio',
      'analisis',
    ),
  ],
  ['beauty', any('peluqueria', 'barberia', 'barber', 'primor', 'druni', 'sephora', 'perfumeria', 'perfumerias', 'douglas', 'estetica', 'manicura', 'kiko')],
  [
    'leisure',
    any(
      'fever',
      'ticketswap',
      'ticketmaster',
      'entradas',
      'entradas com',
      'enterticket',
      'eventbrite',
      'dice',
      'cine',
      'cines',
      'yelmo',
      'cinesa',
      'kinepolis',
      'teatro',
      'concierto',
      'festival',
      'museo',
      'parque',
      'bolera',
      'karting',
      'escape',
      'discoteca',
      'sala',
      'tomorrowland',
    ),
  ],
  [
    'betting',
    any(
      'winamax',
      'bet365',
      // Casas de apuestas que cobran y pagan con el nombre de su empresa.
      'hillside',
      'artxibet',
      'codere',
      'sportium',
      'bwin',
      'pokerstars',
      'william hill',
      'betfair',
      'luckia',
      'retabet',
      'kirolbet',
      'loterias',
      'loteria',
      'once',
      'casino',
    ),
  ],
  [
    'education',
    any('universidad', 'udemy', 'coursera', 'academia', 'curso', 'cursos', 'colegio', 'escuela', 'libreria', 'casa del libro', 'matricula', 'formacion'),
  ],
  ['fees', any('comision', 'comisiones', 'cuota tarjeta', 'cuota anual', 'mantenimiento cuenta', 'mantenimiento', 'descubierto', 'intereses deudores')],
  [
    'taxes',
    any(
      'aeat',
      'agencia tributaria',
      'hacienda',
      'impuesto',
      'impuestos',
      'ibi',
      'ivtm',
      'tasa',
      'tasas',
      'ayuntamiento',
      'multa',
      'tgss',
      'seguridad social',
      'autonomos',
    ),
  ],
  [
    'restaurants',
    any(
      'coffee',
      'cofee',
      'cafes',
      'areas s a u',
      'areas sau',
      'autogrill',
      'lounge',
      'pub',
      'gastrobar',
      'brunch',
      'bakery',
      'ristorante',
      'trattoria',
      'pizza',
      'ramen',
      'poke',
      'wok',
      'buffet',
      'cantina',
      'chiringuito',
      'hamburgueseria',
      'santagloria',
      'granier',
      'dunkin',
      'tim hortons',
      'llaollao',
      'la tagliatella',
      'tagliatella',
      'ginos',
      'udon',
      'papa johns',
      'tgb',
      'the good burger',
      'the fitzgerald',
      'manolo bakes',
      'restaurante',
      'restaurant',
      'rest',
      'taberna',
      'meson',
      'bar',
      'bares',
      'cafeteria',
      'cafe',
      'cerveceria',
      'pizzeria',
      'burger',
      'burger king',
      'mcdonalds',
      'mc donalds',
      'kfc',
      'foster s',
      'vips',
      'tgi',
      '100 montaditos',
      'tapas',
      'sushi',
      'kebab',
      'asador',
      'grill',
      'brasa',
      'starbucks',
      'tasca',
      'bodega',
      'churreria',
      'heladeria',
      'pasteleria',
      'goiko',
      'five guys',
      'taco bell',
      'popeyes',
      'rodilla',
      'pans company',
    ),
  ],
  ['gifts', any('regalo', 'regalos', 'reyes', 'cumple', 'cumpleanos', 'navidad', 'floristeria', 'flores')],
]

/** Ingresos por concepto (antes de mirar si es un comercio que te devuelve algo). */
const NOMINA = any('nomina', 'nominas', 'salario', 'haberes', 'paga extra', 'paga extraordinaria')
const INCOME_CATALOG: [AutoKey, RegExp][] = [
  ['taxRefund', any('irpf', 'declaracion', 'devolucion renta', 'aeat', 'agencia tributaria', 'hacienda')],
  ['payroll', NOMINA],
  ['interest', any('intereses', 'interes', 'dividendo', 'dividendos', 'rendimiento', 'rendimientos', 'remuneracion', 'cupon')],
  ['sales', any('wallapop', 'vinted', 'mangopay', 'milanuncios', 'todocoleccion', 'ebay')],
  ['bonus', any('bonificacion', 'bonificaciones', 'cashback', 'promocion', 'recompensa', 'premio', 'campana fidelizacion')],
]

/**
 * Bizum: lo que dice el concepto manda («Bizum - cena» va a restaurantes); si no dice nada útil, a Bizum. El primero que
 * casa gana. Son palabras que escribe una persona, no el nombre de un comercio.
 */
const BIZUM = any('bizum')
const BIZUM_HINTS: [AutoKey, RegExp][] = [
  // Antes que «navidad» (regalos) o «casa» (hogar).
  ['betting', any('loteria', 'loterias', 'decimos?', 'quiniela', 'primitiva', 'euromillones?', 'porra', 'apuestas?')],
  ['online', any('wallapop', 'vinted', 'milanuncios', 'segunda mano', 'amazon', 'aliexpress')],
  ['tobacco', any('vapers?', 'vapeo', 'tabaco')],
  [
    'restaurants',
    any(
      'cenas?',
      'cenita',
      'cenaca',
      'comidas?',
      'comer',
      'almuerzos?',
      'desayunos?',
      'meriendas?',
      'cafes?',
      'cafelito',
      'cervezas?',
      'cerves?',
      'cervecitas?',
      'canas',
      'birras?',
      'tercios?',
      'jarras?',
      'copas?',
      'cubatas?',
      'mojitos?',
      'vinos?',
      'aperitivos?',
      'coca ?colas?',
      'refrescos?',
      'tapas',
      'tortillas?',
      'croquetas?',
      'empanadas?',
      'paella',
      'barbacoa',
      'bbq',
      'pizzas?',
      'sushi',
      'kebab',
      'burgers?',
      'burguers?',
      'hamburguesas?',
      'bocatas?',
      'bocadillos?',
      'sandwich(?:es)?',
      'helados?',
      'papeo',
      'vips',
      'mcdonalds?',
      'burger king',
      'italiano',
      'mexicano',
      'restaurante',
      'bar',
      'propinas?',
      'propins?',
    ),
  ],
  ['fuel', any('gasolina', 'gasofa', 'gasoil', 'gasoleo', 'diesel')],
  ['transport', any('tribbu', 'blablacar', 'taxis?', 'ubers?', 'cabify', 'bolt', 'metro', 'bus', 'autobus', 'tren', 'parking', 'peajes?')],
  ['vehicle', any('coche', 'taller', 'bateria', 'itv', 'moto', 'ruedas')],
  ['gifts', any('regalos?', 'regalitos?', 'reyes', 'cumple', 'cumpleanos', 'navidad', 'boda', 'amigo invisible', 'flores', 'ramo')],
  ['travel', any('viaje', 'hotel', 'airbnb', 'apartamentos?', 'casa rural', 'vuelos?', 'billetes?', 'excursion')],
  [
    'leisure',
    any(
      'entradas?',
      'conciertos?',
      'festival',
      'festi',
      'monegros',
      'tomorrowland',
      'cine',
      'teatro',
      'pulsera',
      'fiesta',
      'discoteca',
      'bolos',
      'escape room',
    ),
  ],
  ['health', any('terapia', 'psicolog[oa]', 'psicologia', 'fisio', 'fisioterapia', 'dentista', 'medico', 'farmacia', 'medicinas?', 'medicamentos?')],
  ['sport', any('gym', 'gimnasio', 'padel', 'futbol', 'tenis', 'pista', 'escalada', 'yoga', 'crossfit', 'dorsal', 'decathlon')],
  ['beauty', any('peluqueria', 'peluquer[oa]', 'corte de pelo', 'colonia', 'perfume', 'maquillaje')],
  ['clothes', any('ropa', 'zapatillas', 'camisetas?', 'zapatos', 'primark', 'zara', 'shein')],
  [
    'tech',
    any(
      'ssd',
      'disco duro',
      'ordenador',
      'portatil',
      'lenovo',
      'placa base',
      'grafica',
      'monitor',
      'teclado',
      'movil',
      'iphone',
      'ipad',
      'cargador',
      'auriculares',
      'disipador',
    ),
  ],
  ['subscriptions', any('netflix', 'spotify', 'hbo', 'disney', 'youtube', 'suscripcion', 'icloud', 'vpn', 'chatgpt')],
  ['supermarket', any('mercadona', 'carrefour', 'lidl', 'aldi', 'supermercado', 'super', 'ingredientes')],
  ['home', any('alquiler', 'luz', 'agua', 'internet', 'wifi', 'piso', 'casa', 'ikea', 'muebles?')],
]
/** Lo que te pagan por algo tuyo que has vendido: eso sí es un ingreso. */
const SOLD = any('wallapop', 'vinted', 'milanuncios', 'segunda mano', 'vendid[oa]s?', 'venta')
/** «comidaaa» → «comida», «cenaa» → «cena»: letras repetidas de quien escribe con prisa o con ganas. */
const calm = (w: string) => w.replace(/([a-zñ])\1{2,}/g, '$1').replace(/([aeo])\1+(?= )/g, '$1')
/** Y si así no se reconoce, también la primera: «ccumple» → «cumple» (no antes: «ssd» es «ssd»). */
const hintIn = (said: string) => firstMatch(BIZUM_HINTS, said) ?? firstMatch(BIZUM_HINTS, said.replace(/ ([a-zñ])\1(?=[a-zñ])/g, ' $1'))

/** Las categorías de Bizum: dicen cómo se pagó, no en qué. */
export const isBizumKey = (key: string) => key === 'bizumOut' || key === 'bizumIn'

/** A quién va un envío de Revolut y similares: «Cena To Luis P» → luis, p. */
const recipient = (w: string) => / to ((?:[a-zñ]+ ){1,4})$/.exec(w)?.[1].trim().split(' ')
/** Quién te lo manda: «Luis Pérez cena From Luis P» → luis, p; «Cena Payment from Ana Gil» → ana, gil. Nunca una empresa. */
function sender(w: string): string[] | undefined {
  const m = / (payment )?from ((?:[a-zñ]+ ){1,4})$/.exec(w)
  const who = m?.[2].trim().split(' ')
  if (!who) return undefined
  if (m![1]) return who.length > 1 && who.some((t) => GIVEN.has(t)) && !COMPANY.test(` ${who.join(' ')} `) ? who : undefined
  return w.startsWith(` ${who[0]} `) ? who : undefined
}
/** Lo que dice quien paga, sin el nombre de nadie: «Bizum de Luis» o «Luis Casa Reyes cena To Luis C» → cena. */
function saidIn(w: string, who?: string[]): string {
  if (!who) return w.replace(/ (?:bizum )+(?:de|a|para) [a-zñ ]+$/, ' ')
  const said = w.replace(/ (?:payment )?(?:to|from) [a-zñ ]+$/, ' ').replace(new RegExp(`^ ${who[0]} [a-zñ]+(?= )`), '')
  // Si solo queda «Reyes» o «Flores», es el segundo apellido.
  return /^ (?:reyes|flores|casas?) $/.test(said) ? ' ' : said
}

/** Empresas: S.L., S.A., S.L.U., España, Consulting… (para reconocer a quien te paga). */
const COMPANY = any(
  's l',
  's l u',
  'sl',
  'slu',
  's a',
  's a u',
  'sa',
  'sau',
  'sociedad',
  'consulting',
  'consultores',
  'espana',
  'group',
  'grupo',
  'services',
  'servicios',
  'ltd',
  'limited',
  'gmbh',
  'inc',
  'bv',
  'sas',
  'srl',
  'federacion',
  'asociacion',
  'fundacion',
  'school',
  'universidad',
  'club',
  'ayuntamiento',
  'comunidad de madrid',
  'cooperativa',
)

/** ¿Es el nombre de una empresa? */
export const isCompany = (name: string) => COMPANY.test(words(name))

/** Organismos y entidades que pagan trabajos (arbitrajes, clases, colaboraciones), aunque su nombre suene a tienda. */
const INSTITUTION = any('federacion', 'asociacion', 'fundacion', 'school', 'universidad', 'ayuntamiento', 'club', 'comunidad de madrid', 'cooperativa')

/** Palabras que nunca forman parte de un nombre de persona en un extracto (tampoco las de las huchas: «Off To Save»). */
const NOT_NAME = new Set(
  (
    'pago ingreso bizum compra transferencia transf trf traspaso recibo cargo abono devolucion tarjeta cajero cuenta periodica de del la el los las en y a s l sa sl slu con por para ' +
    'to from off save move payment refund top up release on hold exchanged interno interna propia hucha principal ahorro ahorros redondeo dia desde hacia enviada enviado recibida recibido ' +
    'super extra fondo fondos eur usd gbp btc eth pro revolut portfolio robo investment account'
  ).split(' '),
)

/** Nombres de pila corrientes en España: distinguen a una persona de una hucha o de una tienda. */
const GIVEN = new Set(
  (
    'antonio manuel jose francisco david juan javier daniel carlos alejandro miguel rafael pedro pablo angel sergio fernando jorge luis alberto alvaro adrian diego raul ivan ruben enrique oscar ' +
    'ramon vicente andres joaquin santiago victor eduardo mario roberto jaime marcos ignacio alfonso jordi hugo ricardo salvador guillermo emilio gabriel marc gonzalo julio tomas julian mohamed ' +
    'martin jesus agustin nicolas ismael joan samuel cristian aitor hector felix lucas iker josep alex alfredo sebastian domingo cesar felipe rodrigo mariano xavier gregorio esteban ernesto borja ' +
    'abel kevin jonathan brian christian eric mateo leo marco bruno oliver gerard pau pol oriol arnau gael unai jon ander mikel inaki gorka xabier brais dario isaac jacobo rodolfo ' +
    'maria carmen ana isabel laura cristina marta dolores lucia josefa elena antonia pilar paula francisca sara raquel mercedes rosario beatriz rosa silvia teresa julia patricia irene alba andrea ' +
    'montserrat rocio nuria angela monica alicia concepcion sandra yolanda sonia marina margarita susana natalia claudia eva esther angeles ines carla sofia veronica carolina nerea miriam lorena ' +
    'inmaculada noelia amparo daniela victoria catalina consuelo lourdes gloria emilia esperanza luisa aurora celia olga fatima virginia alejandra clara ainhoa leire lidia vanesa jessica tamara gema ' +
    'belen blanca noa martina valeria vera lola adriana gabriela ariadna aroa candela elsa helena jimena mireia nora olivia triana zoe laia aina gemma anna montse uxia iria amaia maite miren itziar'
  ).split(' '),
)

/** Palabras de un concepto que parece un nombre de persona («Ana García López»): 2 a 4 palabras, solo letras. */
function personTokens(concept: string): string[] | undefined {
  const ws = words(concept)
    .replace(/^ (?:to|from) /, ' ')
    .trim()
    .split(' ')
    .filter((w) => !/\d/.test(w))
  if (ws.length < 2 || ws.length > 4) return undefined
  if (ws.some((w) => w.length < 2 || NOT_NAME.has(w))) return undefined
  if (COMPANY.test(` ${ws.join(' ')} `)) return undefined
  return ws
}

/** Un ingreso así de grande puede ser quien te paga: si no dice que es una devolución, no se da por hecho. */
const BIG = 600

/** Lo que se aprende de tus propios movimientos antes de clasificar. */
export interface AutoContext {
  /** Tu nombre, en palabras: un movimiento a tu nombre es un traspaso entre tus cuentas. */
  selfTokens: string[]
  /** Tu nombre entero, como lo escribe cada banco que lo dice. */
  holders?: string[][]
  /** Quien te paga la nómina (dos primeras palabras del concepto). */
  payroll: Set<string>
  /** Empresas que te pagan algo que no es nómina (trabajos, colaboraciones…). */
  work: Set<string>
  /** Los IBAN de tus cuentas: lo que va a uno de ellos o viene de él es un traspaso, ponga lo que ponga. */
  ibans?: string[]
}

const payerKey = (concept: string) => words(concept).trim().split(' ').slice(0, 2).join(' ')

type Sample = Pick<Movement, 'concept' | 'amount' | 'date'>

/** El titular de una cuenta, en palabras, si es una sola persona: «GARCÍA LÓPEZ, ANA» → garcia, lopez, ana. */
function holderTokens(name: string): string[] | undefined {
  if (/[/;&]| y /i.test(name) || COMPANY.test(words(name))) return undefined
  const ws = words(name)
    .trim()
    .split(' ')
    .filter((t) => t.length > 1 && !NOT_NAME.has(t))
  return ws.length >= 2 && ws.some((t) => GIVEN.has(t)) ? ws : undefined
}

/** ¿Es el nombre de una o varias personas? Hay bancos que llaman a cada cuenta como a su titular. */
export const isPersonName = (name: string) => name.split(/[/;&]| y /i).some((x) => !!holderTokens(x))

/** El nombre y el primer apellido: con eso se te reconoce aunque un banco no ponga el segundo. */
function shortName(ws: string[]): string[] {
  const surname = ws.find((t) => !GIVEN.has(t))
  return [...ws.filter((t) => GIVEN.has(t)), ...(surname ? [surname] : [])]
}

/**
 * Pistas de tus propios datos:
 * - Tu nombre: el nombre de persona que aparece tanto en lo que entra como en lo que sale (te mandas dinero de una
 *   cuenta a otra). Se queda con las palabras comunes del par más repetido («Ana García» y «Ana García López» → ana garcia).
 *   Un nombre de pila manda sobre lo demás (una hucha también va y viene), y tus hermanos comparten apellidos, no nombre.
 *   Si el banco dice de quién es la cuenta (`accounts`), eres tú y nadie más: con tu pareja también va y viene dinero.
 * - Nómina: una empresa que te paga al menos tres meses distintos, con una mediana de 600 € o más.
 * - Trabajos: el resto de empresas que te pagan y a las que no compras nada.
 */
export function autoContext(movements: Sample[], accounts: Pick<Account, 'bank' | 'match'>[] = []): AutoContext {
  const me = accounts.map((a) => holderTokens(a.bank?.info?.holder ?? '')).filter((x) => !!x)
  const ins = new Map<string, { tokens: string[]; n: number }>()
  const outs = new Map<string, { tokens: string[]; n: number }>()
  const payers = new Map<string, { months: Set<string>; amounts: number[]; named: boolean }>()
  /** A quién le compras: lo que llega de ahí es una devolución, no un trabajo. */
  const shops = new Set<string>()
  for (const m of movements) {
    if (BIZUM.test(words(m.concept))) continue
    const p = personTokens(m.concept)
    if (p) {
      const side = m.amount > 0 ? ins : outs
      const k = [...p].sort().join(' ')
      const e = side.get(k) ?? { tokens: p, n: 0 }
      e.n++
      side.set(k, e)
    }
    const w = words(m.concept)
    if (m.amount < 0) shops.add(payerKey(m.concept))
    if (m.amount > 0 && (COMPANY.test(w) || NOMINA.test(w))) {
      const k = payerKey(m.concept)
      const e = payers.get(k) ?? { months: new Set(), amounts: [], named: false }
      e.months.add(m.date.slice(0, 7))
      e.amounts.push(m.amount)
      e.named ||= NOMINA.test(w)
      payers.set(k, e)
    }
  }
  const pairs: { tokens: string[]; n: number; given: boolean }[] = []
  for (const a of ins.values())
    for (const b of outs.values()) {
      const common = a.tokens.filter((t) => b.tokens.includes(t))
      const given = common.some((t) => GIVEN.has(t))
      if (me.length && !me.some((name) => common.every((t) => name.includes(t)))) continue
      if (common.length >= 2 && (given || ![...a.tokens, ...b.tokens].some((t) => GIVEN.has(t)))) pairs.push({ tokens: common, n: a.n + b.n, given })
    }
  pairs.sort((a, b) => Number(b.given) - Number(a.given) || b.n - a.n || b.tokens.length - a.tokens.length)
  // El par más repetido, en su forma más corta: «Ana García» reconoce también a «Ana García López».
  const best =
    pairs[0] && pairs.filter((p) => p.n >= 3 && p.tokens.every((t) => pairs[0].tokens.includes(t))).sort((a, b) => a.tokens.length - b.tokens.length)[0]
  const payroll = new Set<string>()
  const work = new Set<string>()
  for (const [k, e] of payers) {
    const sorted = [...e.amounts].sort((x, y) => x - y)
    const median = sorted[Math.floor(sorted.length / 2)]
    if (e.named || (e.months.size >= 3 && median >= BIG)) payroll.add(k)
    else if (!shops.has(k)) work.add(k)
  }
  // Una compra y su devolución en una tienda con nombre de persona también van y vienen: con dos no basta.
  return { selfTokens: best?.tokens ?? (me[0] ? shortName(me[0]) : []), holders: me, payroll, work, ibans: accounts.flatMap(ibansOf) }
}

/**
 * Un movimiento a tu nombre: lleva todas las palabras de tu nombre y como mucho otra más (un segundo apellido, un
 * «Pago»…). «Gimnasio + tu nombre» es una compra, no un traspaso. Si dice a quién va o de quién viene («Pago Luis -
 * cuota To Ana Garcia»), manda eso, ponga lo que ponga delante; «To Ana G» solo si tu nombre entero está también.
 */
function isSelf(w: string, self: string[]): boolean {
  if (self.length < 2) return false
  const whole = self.every((t) => w.includes(` ${t} `))
  const other = recipient(w) ?? sender(w)
  if (other) {
    const mine = other.filter((t) => self.includes(t)).length
    if (mine >= 2 && other.length - mine <= 1) return true
    if (whole && mine >= 1 && other.every((t) => self.includes(t) || (t.length === 1 && self.some((s) => s.startsWith(t))))) return true
    return false
  }
  if (!whole) return false
  const rest = w
    .trim()
    .split(' ')
    .filter((t) => !self.includes(t) && !/\d/.test(t) && !NOT_NAME.has(t))
  return rest.length <= 1
}

const EMPTY: AutoContext = { selfTokens: [], payroll: new Set(), work: new Set() }

const firstMatch = (list: [AutoKey, RegExp][], w: string) => list.find(([, re]) => re.test(w))?.[0]

/** «Ana García Refund from Zara», «Devolución de Zara»: quién devuelve. */
const REFUND = / (?:refund|reembolso|devolucion(?:es)?|abono)(?: compra| tarj(?:eta)?)?(?: from| de| en)? (.+)$/
/** El comercio del catálogo, mirando detrás de la pasarela («Klarna*Zara» → Zara). */
function merchantOf(w: string): AutoKey | undefined {
  const shop = w.replace(GATEWAY, ' ')
  return firstMatch(CATALOG, shop) ?? (STATION.test(shop) ? 'fuel' : w.startsWith(' klarna ') ? 'online' : undefined)
}

/**
 * Categoría propuesta para un movimiento, o nada si no hay pista. A lo que sale le toca un gasto o un traspaso. A lo que
 * entra, un ingreso o un traspaso si lo es; y si es dinero que te devuelven (un comercio, un amigo que te paga su parte de
 * la cena), la categoría de gasto de la que resta: no has ganado nada, has gastado menos.
 */
export function classify(m: Pick<Movement, 'concept' | 'amount' | 'details'>, ctx: AutoContext = EMPTY): AutoCategory | undefined {
  return isBetweenMine(m, ctx) || isToMe(m, ctx) ? AUTO_CATEGORIES.ownTransfer : (byConcept(m, ctx) ?? pick(byCodes(m)))
}

const pick = (k?: AutoKey) => (k ? AUTO_CATEGORIES[k] : undefined)

/** El otro lado es una cuenta tuya: lo dice su IBAN. */
export const isBetweenMine = (m: Pick<Movement, 'details'>, ctx: AutoContext): boolean => {
  const account = m.details?.peer?.account
  return !!account && !!ctx.ibans?.some((i) => sameAccount(i, account))
}

/** Operaciones que no mueven dinero de una cuenta a otra, aunque el banco ponga tu nombre en los dos lados. */
const NOT_MOVED = any(
  'compras?',
  'tarj(?:eta)?',
  'recibos?',
  'adeudo',
  'cuota',
  'comision(?:es)?',
  'intereses',
  'liquidacion',
  'cajero',
  'reintegro',
  'impuestos?',
  'prestamo',
  'hipoteca',
  'devolucion',
  'refund',
)
const NOT_MOVED_CODE = /^(?:CCRD|MCRD|RDDT|IDDT|CNTR|CHRG|FEES|COM[METI]|INTR|TAXE|SALA|CWDL|CDPT|POSD)$/

/**
 * El banco dice que quien envía o recibe eres tú: dinero tuyo que cambia de sitio, aunque hayas escrito «viajes». Vale con
 * que a uno de los dos nombres le falte un apellido, pero no con que sea otro: padres e hijos comparten lo demás.
 */
export function isToMe({ concept, details: d }: Pick<Movement, 'concept' | 'details'>, { holders = [], selfTokens }: AutoContext): boolean {
  const other = d?.peer?.name ? holderTokens(d.peer.name) : undefined
  if (!other || d?.mcc || d?.card || d?.mandate) return false
  if ([d?.op?.code, d?.op?.sub].some((c) => c && NOT_MOVED_CODE.test(c)) || NOT_MOVED.test(words(concept))) return false
  const me = holders.length ? holders : selfTokens.length > 1 ? [selfTokens] : []
  return me.some((name) => (name.length < other.length ? name.every((t) => other.includes(t)) : other.every((t) => name.includes(t))))
}

/** Si el concepto no dice nada, lo que dicen los códigos del banco: qué operación es o qué vende el comercio. */
function byCodes({ amount, details }: Pick<Movement, 'amount' | 'details'>): AutoKey | undefined {
  const op = details?.op?.sub ?? ''
  if (/^(?:CHRG|FEES|COM[METI])$/.test(op)) return 'fees'
  if (op === 'TAXE') return 'taxes'
  if (op === 'INTR') return amount > 0 ? 'interest' : 'fees'
  if (op === 'SALA' && amount > 0) return 'payroll'
  return shopKey(details?.mcc)
}

function byConcept(m: Pick<Movement, 'concept' | 'amount'>, ctx: AutoContext): AutoCategory | undefined {
  const w = words(m.concept)
  const out = m.amount < 0
  const isExpense = (k?: AutoKey) => !!k && AUTO_CATEGORIES[k].kind === 'expense'
  // Lo que devuelve un comercio puede llevar delante tu nombre: se mira antes.
  const back = !out && firstMatch(INCOME_CATALOG, w) !== 'taxRefund' ? REFUND.exec(w)?.[1] : undefined
  if (back) {
    const shop = merchantOf(` ${back} `)
    return isExpense(shop) ? pick(shop) : AUTO_CATEGORIES.refunds
  }
  // Entre lo tuyo: lo dice el banco, o va a tu nombre.
  const internal = firstMatch(INTERNAL, w)
  if (internal) return pick(internal)
  if (isSelf(w, ctx.selfTokens)) return AUTO_CATEGORIES.ownTransfer
  // Un pago entre personas (Bizum, o un envío de Revolut) se lee por lo que dice; el nombre no es un comercio.
  const bizum = BIZUM.test(w)
  const who = bizum ? undefined : out ? recipient(w) : sender(w)
  if (bizum || who) {
    const said = calm(saidIn(w, who))
    if (!out && SOLD.test(said)) return AUTO_CATEGORIES.sales
    const hint = hintIn(said)
    if (hint) return pick(hint)
    // A quién va («To Robinhood»), si no es una persona, sí puede ser un comercio.
    const shop = who && out ? merchantOf(` ${who.join(' ')} `) : undefined
    if (shop) return pick(shop)
    return bizum || !out ? pick(out ? 'bizumOut' : 'bizumIn') : undefined
  }
  // «Luis Pérez,interno»: del mismo banco, pero no eres tú.
  const shop = merchantOf(w)
  const merchant = shop === 'ownTransfer' && isSomeoneElse(m.concept, ctx) ? undefined : (shop ?? writtenIn(m.concept, w))
  if (out) return pick(merchant)
  // Lo que entra.
  if (merchant && !isExpense(merchant)) return pick(merchant)
  const income = firstMatch(INCOME_CATALOG, w)
  if (income) return pick(income)
  const payer = payerKey(m.concept)
  if (ctx.payroll.has(payer)) return AUTO_CATEGORIES.payroll
  if (INSTITUTION.test(w)) return AUTO_CATEGORIES.work
  if (merchant && m.amount < BIG) return pick(merchant)
  if (/ (?:dcto|descuento) /.test(w)) return AUTO_CATEGORIES.refunds
  if (merchant) return undefined
  if (ctx.work.has(payer)) return AUTO_CATEGORIES.work
  return undefined
}

/** «Compra teclado Transferencia Interna»: en una transferencia, lo demás lo ha escrito alguien, y se lee como un Bizum. */
const TRANSFER = / (?:transferencias?|transfer|transf|trf) /
const writtenIn = (concept: string, w: string) => (TRANSFER.test(w) && !personIn(concept) ? hintIn(calm(w)) : undefined)

/** ¿Es seguro que no sale de lo tuyo? Lo dice el propio banco, o va a tu nombre (no basta con que sea un bróker o una hucha). */
export function isOwnMoney(concept: string, ctx: AutoContext): boolean {
  const w = words(concept)
  return !REFUND.test(w) && (!!firstMatch(INTERNAL, w) || isSelf(w, ctx.selfTokens))
}

/** Un pago entre personas (Bizum, o un envío con nombre): cada vez es por una cosa, así que no hay comercio que reconocer. */
export function isPersonal(concept: string): boolean {
  const w = words(concept)
  if (BIZUM.test(w)) return true
  if (!/ (?:to|from) /.test(w)) return false
  return !!(recipient(w) ?? sender(w))?.some((t) => GIVEN.has(t))
}

/** «Ingreso Bizum - Sin concepto»: no dice ni en qué ni con quién, así que no se parece a ningún otro. */
export function isBlank(concept: string): boolean {
  const w = words(concept)
  return (
    BIZUM.test(w) && !w.split(' ').some((t) => t.length > 2 && !/^(?:bizum|pago|ingreso|envio|enviado|recibido|sin|concepto|por|para|transferencia)$/.test(t))
  )
}

/** ¿Puede ser un comercio que te devuelve dinero? */
export const canBeRefund = (m: Pick<Movement, 'concept' | 'amount'>) => m.amount > 0 && (m.amount < BIG || REFUND.test(words(m.concept)))

/** ¿Lleva el nombre de una persona? («Transferencia Luis Pérez», «Eva Gil To Eva G»). */
function personIn(concept: string): boolean {
  const w = words(concept)
  const name = w
    .trim()
    .split(' ')
    .filter((t) => !NOT_NAME.has(t))
    .join(' ')
  return !!(recipient(w) ?? sender(w) ?? personTokens(name))?.some((t) => GIVEN.has(t))
}

/** El nombre de otra persona, si se sabe cuál es el tuyo. */
export const isSomeoneElse = (concept: string, ctx: AutoContext) => ctx.selfTokens.length > 0 && personIn(concept) && !isSelf(words(concept), ctx.selfTokens)

type Named = Pick<Category, 'id' | 'name' | 'kind'>
/** «Salud, medicamentos y farmacia» → salud, medicamentos, farmacia. */
const parts = (name: string) =>
  normalizeKey(name)
    .split(/\s*[,/&+]\s*|\s+(?:y|e|o)\s+/)
    .filter(Boolean)

/**
 * La categoría que ya tienes para una propuesta, si la hay: del mismo tipo y con el mismo nombre, un sinónimo o, si es más
 * amplia, uno de sus nombres («Ocio y fiesta» es tu «Ocio»: mejor esa que crear otra casi igual).
 */
export function findCategory(auto: AutoCategory, categories: Named[]): string | undefined {
  const names = [auto.name, ...(auto.aliases ?? [])].map(normalizeKey)
  const same = categories.filter((c) => c.kind === auto.kind)
  const exact = (list: Named[]) => names.map((n) => list.find((c) => normalizeKey(c.name) === n)).find(Boolean)?.id
  return (
    exact(same) ??
    names.map((n) => same.find((c) => parts(c.name).includes(n))).find(Boolean)?.id ??
    // Lo que te devuelven puede seguir en una categoría de ingreso de antes: esa, no otra con el mismo nombre.
    (RETURNS.has(auto.key) ? exact(categories) : undefined)
  )
}
/** Las categorías que solo reciben lo que te devuelven. Hasta la 0.27 eran de ingreso. */
const RETURNS = new Set<string>(['bizumIn', 'refunds'])

const idsOf = (autos: AutoCategory[], categories: Named[]) => new Set(autos.flatMap((a) => findCategory(a, categories) ?? []))
/** «Bizum recibidos» y «Devoluciones de compras»: donde queda lo que te devuelven si no se sabe de qué era. */
export const returnCategoryIds = (categories: Named[]) => idsOf([AUTO_CATEGORIES.bizumIn, AUTO_CATEGORIES.refunds], categories)

/** Las que dicen cómo llegó o se fue el dinero, no en qué: «Bizum enviados», «Bizum recibidos» y «Devoluciones de compras». */
export const isVagueKey = (key: string) => isBizumKey(key) || key === 'refunds'
export const vagueCategoryIds = (categories: Named[]) => new Set([...idsOf([AUTO_CATEGORIES.bizumOut], categories), ...returnCategoryIds(categories)])
