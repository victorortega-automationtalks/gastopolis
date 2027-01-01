import type { AutoKey } from './autocat'

/**
 * Tipo de comercio (MCC, ISO 18245): el código de cuatro cifras con el que cada tienda está dada de alta para cobrar con
 * tarjeta. Dice qué vende aunque el nombre no diga nada («INV GESTHOST SL» es un restaurante).
 */

/** Códigos o tramos, cómo se llama y a qué categoría va, si está claro. Los específicos, antes que los tramos. */
const TYPES: [codes: string, label: string, key?: AutoKey][] = [
  ['5411', 'Supermercado', 'supermarket'],
  ['5422', 'Carnicería', 'supermarket'],
  ['5441', 'Dulces', 'supermarket'],
  ['5451', 'Lácteos', 'supermarket'],
  ['5462', 'Panadería', 'supermarket'],
  ['5499', 'Alimentación', 'supermarket'],
  ['5300', 'Almacén mayorista', 'supermarket'],
  ['5921', 'Bodega', 'supermarket'],
  ['5811', 'Catering', 'restaurants'],
  ['5812', 'Restaurante', 'restaurants'],
  ['5813', 'Bar', 'restaurants'],
  ['5814', 'Comida rápida', 'restaurants'],
  ['5541 5542', 'Gasolinera', 'fuel'],
  ['5552', 'Recarga de coche eléctrico', 'fuel'],
  ['4011 4112', 'Tren', 'transport'],
  ['4111', 'Transporte público', 'transport'],
  ['4121', 'Taxi o VTC', 'transport'],
  ['4131', 'Autobús', 'transport'],
  ['4784', 'Peaje', 'vehicle'],
  ['4789', 'Transporte', 'transport'],
  ['7523', 'Aparcamiento', 'vehicle'],
  ['5511 5521 5551 5561 5571 5592 5598 5599', 'Concesionario', 'vehicle'],
  ['5013 5531 5532 5533', 'Recambios de coche', 'vehicle'],
  ['7531 7534 7535 7538', 'Taller', 'vehicle'],
  ['7542', 'Lavado de coches', 'vehicle'],
  ['7549', 'Grúa', 'vehicle'],
  ['3000-3350 4511', 'Aerolínea', 'travel'],
  ['3351-3500 7512 7513 7519', 'Alquiler de coches', 'travel'],
  ['3501-3999 7011', 'Hotel', 'travel'],
  ['4411', 'Crucero', 'travel'],
  ['4582', 'Aeropuerto', 'travel'],
  ['4722 4723', 'Agencia de viajes', 'travel'],
  ['7012 7032 7033', 'Alojamiento', 'travel'],
  ['5309', 'Tienda libre de impuestos', 'travel'],
  ['5262', 'Mercado online', 'online'],
  ['5961 5964 5965', 'Venta por internet', 'online'],
  ['5611-5651 5655 5681 5691 5697-5699 5137', 'Ropa', 'clothes'],
  ['5661 5139', 'Zapatería', 'clothes'],
  ['5948', 'Marroquinería', 'clothes'],
  ['7296', 'Alquiler de ropa', 'clothes'],
  ['5045 5732 5734', 'Electrónica e informática', 'tech'],
  ['5946', 'Fotografía', 'tech'],
  ['7372 7379', 'Servicios informáticos', 'tech'],
  ['5815', 'Música, cine y libros digitales', 'subscriptions'],
  ['5816', 'Videojuegos', 'leisure'],
  ['5817 5818', 'Apps y contenido digital', 'subscriptions'],
  ['4899', 'Televisión de pago', 'subscriptions'],
  ['5968', 'Suscripción', 'subscriptions'],
  ['7829 7832 7841', 'Cine', 'leisure'],
  ['7911', 'Baile', 'leisure'],
  ['7922', 'Teatro y conciertos', 'leisure'],
  ['7929', 'Espectáculos', 'leisure'],
  ['7932 7933', 'Billar y bolos', 'leisure'],
  ['7991 7996 7998', 'Atracciones y visitas', 'leisure'],
  ['7993 7994', 'Recreativos', 'leisure'],
  ['7999', 'Ocio', 'leisure'],
  ['5733 5735', 'Música', 'leisure'],
  ['5942 5192', 'Librería', 'leisure'],
  ['5945', 'Juguetes y aficiones', 'leisure'],
  ['5994', 'Prensa', 'leisure'],
  ['5122 5912', 'Farmacia', 'health'],
  ['5975 5976 5047', 'Ortopedia y audífonos', 'health'],
  ['8042-8044', 'Óptica', 'health'],
  ['8021', 'Dentista', 'health'],
  ['8062', 'Hospital', 'health'],
  ['8071', 'Laboratorio', 'health'],
  ['4119 8011 8031 8041 8049 8050 8099', 'Salud', 'health'],
  ['5977 5997', 'Perfumería', 'beauty'],
  ['7230', 'Peluquería y belleza', 'beauty'],
  ['7297 7298', 'Masajes y bienestar', 'beauty'],
  ['5993', 'Estanco', 'tobacco'],
  ['5940', 'Bicicletas', 'sport'],
  ['5941', 'Tienda de deportes', 'sport'],
  ['7941 7992 7997', 'Gimnasio y club deportivo', 'sport'],
  ['7800-7802 7995', 'Juego y apuestas', 'betting'],
  ['5200 5211 5231 5251 5072 5074 5198 5039', 'Ferretería y bricolaje', 'home'],
  ['5261 5193 0780', 'Jardinería', 'home'],
  ['5712-5719 5021 5950', 'Muebles y decoración', 'home'],
  ['5722', 'Electrodomésticos', 'home'],
  ['6513', 'Inmobiliaria', 'home'],
  ['1520 1711 1731 1740 1750 1761 1771 1799', 'Obras y reformas', 'home'],
  ['7210 7211 7216 7217', 'Lavandería', 'home'],
  ['7342 7349', 'Limpieza', 'home'],
  ['7622 7623 7629 7641 7692 7699', 'Reparaciones', 'home'],
  ['4812 4814 4815 4816 4821', 'Telefonía e internet', 'bills'],
  ['4900 5983', 'Luz, agua o gas', 'bills'],
  ['5960 6300 6381 6399', 'Seguros', 'insurance'],
  ['8211 8220 8241 8244 8249 8299', 'Enseñanza', 'education'],
  ['8351', 'Guardería', 'education'],
  ['5111 5943', 'Papelería', 'education'],
  ['9211 9222 9223', 'Multas y juzgados', 'taxes'],
  ['9311 9399', 'Impuestos y administración', 'taxes'],
  ['5947', 'Regalos', 'gifts'],
  ['5992', 'Floristería', 'gifts'],
  ['5944 5094 7631', 'Joyería y relojería', 'gifts'],
  ['8398', 'ONG'],
  ['0742', 'Veterinario'],
  ['5995', 'Mascotas'],
  ['4214 4215 4225', 'Mensajería y mudanzas'],
  ['9402', 'Correos'],
  ['6010 6011', 'Cajero'],
  ['6012 6051 4829', 'Servicios financieros'],
  ['6211', 'Inversión'],
  ['5310 5311 5331 5399', 'Grandes almacenes y bazares'],
  ['5931-5937', 'Segunda mano y antigüedades'],
  ['5949 5970-5973', 'Manualidades y arte'],
  ['7221 7333 7395', 'Estudio de fotografía'],
  ['7261', 'Funeraria'],
  ['8111 8931 7276', 'Asesoría y abogados'],
  ['8641 8651 8661 8675 8699', 'Asociación'],
  ['5999', 'Tienda'],
]

const INDEX = new Map<string, { label: string; key?: AutoKey }>()
const RANGES: { from: string; to: string; label: string; key?: AutoKey }[] = []
for (const [codes, label, key] of TYPES)
  for (const c of codes.split(' ')) {
    const [from, to] = c.split('-')
    if (to) RANGES.push({ from, to, label, key })
    else if (!INDEX.has(c)) INDEX.set(c, { label, key })
  }

const find = (mcc?: string) => (mcc ? (INDEX.get(mcc) ?? RANGES.find((r) => mcc >= r.from && mcc <= r.to)) : undefined)

/** Qué tipo de comercio es, en una o dos palabras. */
export const shopType = (mcc?: string): string | undefined => find(mcc)?.label

/** A qué categoría va lo que se compra ahí, si el código lo deja claro. */
export const shopKey = (mcc?: string): AutoKey | undefined => find(mcc)?.key

/** Para comprobar que no hay códigos repetidos. */
export const MCC_TYPES = TYPES
