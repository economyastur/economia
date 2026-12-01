// Economía · descarga indicadores oficiales de España y los guarda en data/indicadores.json
// Fuentes: INE (API JSON Tempus3), Seguridad Social (datos abiertos), Eurostat (API) y BCE (Data Portal).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const UA = 'Economia/1.0 (+https://github.com/economyastur/economia)';
const leer = (f, def) => { try { return JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')); } catch { return def; } };
const escribir = (f, o) => fs.writeFileSync(path.join(DATA, f), JSON.stringify(o, null, 1) + '\n');

async function pedir(url, { tipo = 'json', intentos = 3 } = {}) {
  let ultimo;
  for (let i = 0; i < intentos; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: tipo === 'json' ? 'application/json' : '*/*' }, signal: AbortSignal.timeout(60e3) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return tipo === 'json' ? await r.json() : Buffer.from(await r.arrayBuffer());
    } catch (e) { ultimo = e; await new Promise(s => setTimeout(s, 3000 * (i + 1))); }
  }
  throw new Error(`${ultimo.message} en ${url}`);
}

const num = v => new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 }).format(v);
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
// Periodo normalizado: { p: '2026-10' | '2026-T3' | '2025', etq: 'oct 2026' | '3T 2026' | '2025' }
const mes = (a, m) => ({ p: `${a}-${String(m).padStart(2, '0')}`, etq: `${MESES[m - 1]} ${a}` });
const trim = (a, t) => ({ p: `${a}-T${t}`, etq: `${t}T ${a}` });
const anio = a => ({ p: String(a), etq: String(a) });

// ---------- INE ----------
const INE = 'https://servicios.ine.es/wstempus/js/ES';
async function ine(cod, n = 40) {
  const j = await pedir(`${INE}/DATOS_SERIE/${cod}?nult=${n}`);
  const datos = (j.Data ?? []).filter(d => d.Valor != null).map(d => {
    const per = d.FK_Periodo >= 19 && d.FK_Periodo <= 22 ? trim(d.Anyo, d.FK_Periodo - 18) : d.FK_Periodo >= 1 && d.FK_Periodo <= 12 ? mes(d.Anyo, d.FK_Periodo) : anio(d.Anyo);
    return { ...per, v: Math.round(d.Valor * 100) / 100 };
  });
  return { nombre_serie: j.Nombre?.trim(), serie: datos };
}

// ---------- Eurostat ----------
async function eurostat(ds, q) {
  const j = await pedir(`https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/${ds}?format=JSON&lang=EN&geo=ES&${q}&sinceTimePeriod=2015`);
  const idx = j.dimension.time.category.index;
  const serie = Object.entries(idx).sort((a, b) => a[1] - b[1]).map(([t, i]) => {
    const v = j.value[String(i)]; if (v == null) return null;
    const m = t.match(/^(\d{4})-Q(\d)$/);
    return { ...(m ? trim(+m[1], +m[2]) : anio(+t)), v };
  }).filter(Boolean);
  return { serie, actualizado_fuente: j.updated };
}

// ---------- BCE: tipos a largo plazo (convergencia), mensual ----------
const bce = pais => bceSerie(`IRS/M.${pais}.L.L40.CI.0000.EUR.N.Z`);
async function bceSerie(clave) {
  const j = await pedir(`https://data-api.ecb.europa.eu/service/data/${clave}?format=jsondata&startPeriod=2018-01`);
  const obs = Object.values(j.dataSets[0].series)[0].observations;
  const per = j.structure.dimensions.observation[0].values;
  return Object.entries(obs).map(([k, v]) => ({ t: per[+k].id, v: v[0] })).sort((a, b) => a.t.localeCompare(b.t));
}

// ---------- Seguridad Social: afiliados medios (datos abiertos, CSV de PXWeb) ----------
// ---------- Paro registrado (SEPE, publicado como datos abiertos por el ISTAC) ----------
const ISTAC_PARO = 'https://datos.canarias.es/api/estadisticas/statistical-resources/v1.0/datasets/ISTAC/E59021A_000001/~latest.csv';
async function paroRegistrado() {
  const buf = await pedir(ISTAC_PARO, { tipo: 'bin' });
  const filas = new TextDecoder('utf-8').decode(buf).split(/\r?\n/)
    .filter(l => l.includes(',España,ES,Total,_T,Total,_T,')).map(l => l.split(','))
    .filter(f => /^\d{4}-M\d{2}$/.test(f[1]) && f[8] !== '').sort((a, b) => a[1].localeCompare(b[1]));
  const serie = filas.slice(-60).map(f => ({ ...mes(+f[1].slice(0, 4), +f[1].slice(6)), v: Number(f[8]) }));
  return { serie, metodo: 'Total nacional, ambos sexos, todas las edades' };
}

const SS_CSV = 'https://w6.seg-social.es/PXWeb/sq/0708f938-0031-438a-8c2d-00fdb99b16a8';
async function afiliados() {
  const buf = await pedir(SS_CSV, { tipo: 'bin' });
  const txt = new TextDecoder('latin1').decode(buf);
  const filas = txt.split(/\r?\n/).map(l => l.split(';').map(c => c.replace(/^"|"$/g, '').trim())).filter(f => /^\d{6}$/.test(f[0]));
  if (!filas.length) throw new Error('CSV de afiliados sin filas reconocibles');
  const porPeriodo = new Map();
  for (const f of filas) {
    const p = f[0], region = f[1], total = Number(f[2]);
    if (!Number.isFinite(total)) continue;
    const e = porPeriodo.get(p) ?? { suma: 0, total: null };
    if (/total|nacional|españa/i.test(region)) e.total = total; else e.suma += total;
    porPeriodo.set(p, e);
  }
  const serie = [...porPeriodo.entries()].sort().slice(-60).map(([p, e]) => ({ ...mes(+p.slice(0, 4), +p.slice(4)), v: Math.round(e.total ?? e.suma) }));
  return { serie, metodo: [...porPeriodo.values()].at(-1).total != null ? 'fila total' : 'suma de comunidades' };
}

// ---------- Definición de indicadores ----------
const INDICADORES = [
  { id: 'paro', titulo: 'Tasa de paro', unidad: '%', dec: 2, periodicidad: 'Trimestral (EPA)', fuente: 'INE · Encuesta de Población Activa',
    url: 'https://www.ine.es/dyngs/INEbase/es/operacion.htm?c=Estadistica_C&cid=1254736176918&menu=ultiDatos&idp=1254735976595',
    obtener: () => ine('EPA452434') },
  { id: 'parored', titulo: 'Paro registrado', unidad: '', dec: 0, periodicidad: 'Mensual (último día del mes)', fuente: 'SEPE · vía ISTAC (datos abiertos)', comparar: 'interanual',
    url: 'https://www.sepe.es/HomeSepe/que-es-el-sepe/estadisticas/datos-avance/datos.html',
    nota: 'Demandantes de empleo parados inscritos en las oficinas públicas de empleo el último día del mes. No es la tasa de paro de la EPA: mide otra cosa y suele dar una cifra menor. Se compara con el mismo mes del año anterior porque el paro registrado tiene mucha estacionalidad.',
    obtener: paroRegistrado },
  { id: 'afiliados', titulo: 'Afiliados a la Seguridad Social', unidad: '', dec: 0, periodicidad: 'Mensual (media del mes)', fuente: 'Seguridad Social · datos abiertos',
    url: 'https://www.seg-social.es/wps/portal/wss/internet/EstadisticasPresupuestosEstudios/Estadisticas/EST8',
    nota: 'Afiliación media del mes, todos los regímenes.', obtener: afiliados },
  { id: 'salario', titulo: 'Coste salarial', unidad: '€/mes', dec: 0, periodicidad: 'Trimestral', fuente: 'INE · Encuesta Trimestral de Coste Laboral', comparar: 'interanual',
    url: 'https://www.ine.es/dyngs/INEbase/es/operacion.htm?c=Estadistica_C&cid=1254736045053&menu=ultiDatos&idp=1254735976596',
    nota: 'Coste salarial total por trabajador y mes (salario bruto, incluidas pagas extra y atrasos), todos los sectores. Se compara con el mismo trimestre del año anterior porque las pagas extra hacen que cada trimestre sea distinto.',
    obtener: () => ine('ETCL67') },
  { id: 'pib', titulo: 'Crecimiento del PIB', unidad: '% interanual', dec: 1, periodicidad: 'Trimestral', fuente: 'INE · Contabilidad Nacional Trimestral',
    url: 'https://www.ine.es/dyngs/INEbase/es/operacion.htm?c=Estadistica_C&cid=1254736164439&menu=ultiDatos&idp=1254735576581',
    nota: 'Volumen encadenado, corregido de estacionalidad y calendario.', obtener: () => ine('CNTR6654') },
  { id: 'ipi', titulo: 'Producción industrial', unidad: '% anual', dec: 1, periodicidad: 'Mensual', fuente: 'INE · Índice de Producción Industrial',
    url: 'https://www.ine.es/dyngs/INEbase/es/operacion.htm?c=Estadistica_C&cid=1254736145519&menu=ultiDatos&idp=1254735976583',
    nota: 'Variación anual del índice general (total industria), corregida de efectos estacionales y de calendario.', obtener: () => ine('IPI15374') },
  { id: 'ipc', titulo: 'IPC', unidad: '% anual', dec: 1, periodicidad: 'Mensual (adelantado y definitivo)', fuente: 'INE · Índice de Precios de Consumo',
    url: 'https://www.ine.es/dyngs/INEbase/es/operacion.htm?c=Estadistica_C&cid=1254736176802&menu=ultiDatos&idp=1254735976607',
    nota: 'Índice general nacional, variación anual. El último mes puede ser el indicador adelantado, que se confirma a mediados del mes siguiente.', obtener: () => ine('IPC290750', 60) },
  { id: 'vivienda', titulo: 'Precio de la vivienda', unidad: '% anual', dec: 1, periodicidad: 'Trimestral', fuente: 'INE · Índice de Precios de Vivienda',
    url: 'https://www.ine.es/dyngs/INEbase/es/operacion.htm?c=Estadistica_C&cid=1254736152838&menu=ultiDatos&idp=1254735976607',
    nota: 'Variación anual del índice general (vivienda nueva y de segunda mano).', obtener: () => ine('IPV1376') },
  { id: 'compraventas', titulo: 'Compraventa de viviendas', unidad: '', dec: 0, periodicidad: 'Mensual', fuente: 'INE · Estadística de Transmisiones de Derechos de la Propiedad', comparar: 'interanual',
    url: 'https://www.ine.es/dyngs/INEbase/es/operacion.htm?c=Estadistica_C&cid=1254736171438&menu=ultiDatos&idp=1254735576757',
    nota: 'Número de compraventas de viviendas (libres y protegidas) inscritas en los registros de la propiedad en el mes. Refleja operaciones firmadas uno o dos meses antes. Se compara con el mismo mes del año anterior.',
    obtener: () => ine('ETDP1826') },
  { id: 'euribor', titulo: 'Euríbor a 12 meses', unidad: '%', dec: 3, periodicidad: 'Mensual (media del mes)', fuente: 'BCE · tipos del mercado monetario',
    url: 'https://data.ecb.europa.eu/data/datasets/FM/FM.M.U2.EUR.RT.MM.EURIBOR1YD_.HSTA',
    nota: 'Media mensual del Euríbor a un año, el índice de referencia de la mayoría de las hipotecas a tipo variable en España.',
    obtener: async () => ({ serie: (await bceSerie('FM/M.U2.EUR.RT.MM.EURIBOR1YD_.HSTA')).map(x => { const [a, m] = x.t.split('-').map(Number); return { ...mes(a, m), v: Math.round(x.v * 1000) / 1000 }; }) }) },
  { id: 'deficit', titulo: 'Déficit público', unidad: '% del PIB', dec: 1, periodicidad: 'Anual (notificaciones de abril y octubre)', fuente: 'Eurostat · notificación de déficit y deuda',
    url: 'https://ec.europa.eu/eurostat/databrowser/view/gov_10dd_edpt1/default/table?lang=es',
    nota: 'Necesidad de financiación de las Administraciones Públicas, cifra notificada a la UE. Se muestra en positivo.',
    obtener: async () => { const r = await eurostat('gov_10dd_edpt1', 'unit=PC_GDP&sector=S13&na_item=B9'); r.serie = r.serie.map(x => ({ ...x, v: -x.v })); return r; } },
  { id: 'deuda', titulo: 'Deuda pública', unidad: '% del PIB', dec: 1, periodicidad: 'Trimestral', fuente: 'Eurostat · deuda de las Administraciones Públicas',
    url: 'https://ec.europa.eu/eurostat/databrowser/view/gov_10q_ggdebt/default/table?lang=es',
    nota: 'Deuda según el Protocolo de Déficit Excesivo.', obtener: () => eurostat('gov_10q_ggdebt', 'unit=PC_GDP&sector=S13&na_item=GD') },
  { id: 'presion', titulo: 'Presión fiscal', unidad: '% del PIB', dec: 1, periodicidad: 'Anual', fuente: 'Eurostat · ingresos fiscales',
    url: 'https://ec.europa.eu/eurostat/databrowser/view/gov_10a_taxag/default/table?lang=es',
    nota: 'Impuestos y cotizaciones sociales netas sobre el PIB.', obtener: () => eurostat('gov_10a_taxag', 'unit=PC_GDP&sector=S13_S212&na_item=D2_D5_D91_D61_M_D995') },
  { id: 'prima', titulo: 'Prima de riesgo', unidad: 'pb', dec: 0, periodicidad: 'Mensual (media del mes)', fuente: 'BCE · tipos de interés a largo plazo',
    url: 'https://data.ecb.europa.eu/data/datasets/IRS',
    nota: 'Diferencia entre la rentabilidad media mensual del bono a 10 años de España y la de Alemania, en puntos básicos.',
    obtener: async () => {
      const [es, de] = await Promise.all([bce('ES'), bce('DE')]);
      const mde = new Map(de.map(x => [x.t, x.v]));
      const serie = es.filter(x => mde.has(x.t)).map(x => { const [a, m] = x.t.split('-').map(Number); return { ...mes(a, m), v: Math.round((x.v - mde.get(x.t)) * 100), es: x.v, de: mde.get(x.t) }; });
      return { serie };
    } },
];

// ---------- principal ----------
fs.mkdirSync(DATA, { recursive: true });
const previo = leer('indicadores.json', { indicadores: {} });
const novedades = leer('novedades.json', { lista: [] });
const ahora = new Date().toISOString();
const salida = { actualizado: ahora, indicadores: {} };
let fallos = 0;

for (const ind of INDICADORES) {
  const { obtener, ...meta } = ind;
  const ant = previo.indicadores?.[ind.id];
  try {
    const r = await obtener();
    if (!r.serie?.length) throw new Error('serie vacía');
    const ult = r.serie.at(-1);
    // Series estacionales: se comparan con el mismo periodo del año anterior
    const pAnt = ult.p.replace(/^\d{4}/, a => String(+a - 1));
    const penult = ind.comparar === 'interanual' ? r.serie.find(x => x.p === pAnt) ?? null : r.serie.at(-2) ?? null;
    // Detecta un dato nuevo o una revisión del último dato
    const antUlt = ant?.ultimo;
    let cambio = null;
    if (!antUlt) cambio = null;
    else if (antUlt.p !== ult.p) cambio = { tipo: 'nuevo', texto: `Nuevo dato de ${ult.etq}: ${num(ult.v)} (antes ${antUlt.etq}: ${num(antUlt.v)})` };
    else if (antUlt.v !== ult.v) cambio = { tipo: 'revision', texto: `Revisado ${ult.etq}: ${num(antUlt.v)} → ${num(ult.v)}` };
    if (cambio) novedades.lista.unshift({ t: ahora, id: ind.id, titulo: ind.titulo, ...cambio, periodo: ult.etq, valor: ult.v });
    salida.indicadores[ind.id] = {
      ...meta, ok: true, comprobado: ahora,
      publicado_detectado: cambio || !ant ? ahora : ant.publicado_detectado ?? ahora,
      ultimo: ult, anterior: penult, serie: r.serie.slice(-40),
      ...(r.metodo ? { metodo: r.metodo } : {}), ...(r.actualizado_fuente ? { actualizado_fuente: r.actualizado_fuente } : {}),
    };
    console.log(`[${ind.id}] ok · ${ult.etq} = ${ult.v}${cambio ? ' · ' + cambio.texto : ''}`);
  } catch (e) {
    fallos++;
    console.error(`[${ind.id}] ERROR: ${e.message}`);
    salida.indicadores[ind.id] = ant ? { ...ant, ...meta, ok: false, error: e.message.slice(0, 200) } : { ...meta, ok: false, error: e.message.slice(0, 200) };
  }
}
novedades.lista = novedades.lista.slice(0, 200);
escribir('indicadores.json', salida);
escribir('novedades.json', novedades);
if (fallos === INDICADORES.length) process.exit(1);
