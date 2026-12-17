// Economía · descarga indicadores oficiales de España y los guarda en data/indicadores.json
// Fuentes: INE (API JSON Tempus3), Seguridad Social (datos abiertos), ISTAC/SEPE, Eurostat (API) y BCE (Data Portal).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const UA = 'Economia/1.0 (+https://github.com/economyastur/economia)';
const leer = (f, def) => { try { return JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')); } catch { return def; } };
const escribir = (f, o) => fs.writeFileSync(path.join(DATA, f), JSON.stringify(o, null, 1) + '\n');

const reintentable = e => e.status == null || e.status === 408 || e.status === 429 || e.status >= 500;

async function pedir(url, { tipo = 'json', intentos = 3, timeoutMs = 30e3 } = {}) {
  let ultimo;
  for (let i = 0; i < intentos; i++) {
    try {
      const accept = tipo === 'json' ? 'application/json' : tipo === 'text' ? 'text/html,text/plain,*/*' : '*/*';
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: accept }, signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) {
        const err = new Error(`HTTP ${r.status}`);
        err.status = r.status;
        throw err;
      }
      if (tipo === 'json') return await r.json();
      if (tipo === 'text') return await r.text();
      return Buffer.from(await r.arrayBuffer());
    } catch (e) {
      ultimo = e;
      if (!reintentable(e) || i === intentos - 1) break;
      await new Promise(s => setTimeout(s, 2000 * (i + 1)));
    }
  }
  throw new Error(`${ultimo.message} en ${url}`);
}

const fmtCache = new Map();
function fmtValor(v, { dec, unidad }) {
  let nf = fmtCache.get(dec);
  if (!nf) {
    nf = new Intl.NumberFormat('es-ES', { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: 'always' });
    fmtCache.set(dec, nf);
  }
  const numTxt = nf.format(v);
  if (!unidad) return numTxt;
  return unidad === '%' ? `${numTxt} %` : `${numTxt} ${unidad}`;
}

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const MESES_LARGO = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };
// Periodo normalizado: { p: '2026-10' | '2026-T3' | '2025', etq: 'oct 2026' | '3T 2026' | '2025' }
const mes = (a, m) => ({ p: `${a}-${String(m).padStart(2, '0')}`, etq: `${MESES[m - 1]} ${a}` });
const trim = (a, t) => ({ p: `${a}-T${t}`, etq: `${t}T ${a}` });
const anio = a => ({ p: String(a), etq: String(a) });
const ordenarPorPeriodo = lista => [...new Map(lista.map(d => [d.p, d])).values()].sort((a, b) => a.p.localeCompare(b.p));

// ---------- INE ----------
const INE = 'https://servicios.ine.es/wstempus/js/ES';
async function ine(cod, n = 40) {
  const j = await pedir(`${INE}/DATOS_SERIE/${cod}?nult=${n}`);
  const datos = ordenarPorPeriodo((j.Data ?? []).filter(d => d.Valor != null).map(d => {
    const per = d.FK_Periodo >= 19 && d.FK_Periodo <= 22 ? trim(d.Anyo, d.FK_Periodo - 18) : d.FK_Periodo >= 1 && d.FK_Periodo <= 12 ? mes(d.Anyo, d.FK_Periodo) : anio(d.Anyo);
    return { ...per, v: Math.round(d.Valor * 100) / 100 };
  }));
  return { nombre_serie: j.Nombre?.trim(), serie: datos };
}

// ---------- Eurostat ----------
async function eurostat(ds, q) {
  const desde = new Date().getUTCFullYear() - 11;
  const j = await pedir(`https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/${ds}?format=JSON&lang=EN&geo=ES&${q}&sinceTimePeriod=${desde}`);
  const idx = j.dimension.time.category.index;
  const serie = ordenarPorPeriodo(Object.entries(idx).sort((a, b) => a[1] - b[1]).map(([t, i]) => {
    const v = j.value[String(i)]; if (v == null) return null;
    const m = t.match(/^(\d{4})-Q(\d)$/);
    return { ...(m ? trim(+m[1], +m[2]) : anio(+t)), v };
  }).filter(Boolean));
  return { serie, actualizado_fuente: j.updated };
}

// ---------- BCE: tipos a largo plazo y Euríbor, mensual ----------
const bce = pais => bceSerie(`IRS/M.${pais}.L.L40.CI.0000.EUR.N.Z`);
async function bceSerie(clave) {
  const desde = `${new Date().getUTCFullYear() - 4}-01`;
  const j = await pedir(`https://data-api.ecb.europa.eu/service/data/${clave}?format=jsondata&startPeriod=${desde}`);
  const obs = Object.values(j.dataSets[0].series)[0].observations;
  const per = j.structure.dimensions.observation[0].values;
  return Object.entries(obs).map(([k, v]) => ({ t: per[+k].id, v: v[0] })).sort((a, b) => a.t.localeCompare(b.t));
}

// ---------- Paro registrado (SEPE, publicado como datos abiertos por el ISTAC) ----------
const ISTAC_PARO = 'https://datos.canarias.es/api/estadisticas/statistical-resources/v1.0/datasets/ISTAC/E59021A_000001/~latest.csv?dim=TERRITORIO:ES:SEXO:_T:EDAD:_T';
async function paroRegistrado() {
  const buf = await pedir(ISTAC_PARO, { tipo: 'bin' });
  const filas = new TextDecoder('utf-8').decode(buf).split(/\r?\n/)
    .filter(l => l.includes(',España,ES,Total,_T,Total,_T,')).map(l => l.split(','))
    .filter(f => /^\d{4}-M\d{2}$/.test(f[1]) && f[8] !== '');
  const serie = ordenarPorPeriodo(filas.map(f => ({ ...mes(+f[1].slice(0, 4), +f[1].slice(6)), v: Number(f[8]) }))).slice(-60);
  if (!serie.length) throw new Error('CSV de paro registrado sin filas válidas');
  return { serie, metodo: 'Total nacional, ambos sexos, todas las edades' };
}

// ---------- Seguridad Social: afiliados medios (serie oficial EST291 en XLSX) ----------
const SS_EST291 = 'https://www.seg-social.es/wps/portal/wss/internet/EstadisticasPresupuestosEstudios/Estadisticas/EST8/EST10/EST290/EST291';
const SS_XLSX_FALLBACK = 'https://www.seg-social.es/wps/wcm/connect/wss/5ccf558a-868f-48b3-b832-04fe9f524960/19_Serie+afiliaci%C3%B3n+media+por+reg%C3%ADmenes+%28Total+Sistema%29.xlsx?MOD=AJPERES';

function decodeXml(s) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function unzipEntries(buf, wanted) {
  const entries = {};
  let pos = buf.length - 22;
  while (pos >= 0 && buf.readUInt32LE(pos) !== 0x06054b50) pos--;
  if (pos < 0) throw new Error('Archivo XLSX/ZIP sin directorio central');
  const cdOffset = buf.readUInt32LE(pos + 16);
  const cdCount = buf.readUInt16LE(pos + 10);
  let off = cdOffset;
  for (let i = 0; i < cdCount; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.subarray(off + 46, off + 46 + nameLen).toString('utf8');
    off += 46 + nameLen + extraLen + commLen;
    if (!wanted.has(name)) continue;
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const start = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(start, start + compSize);
    entries[name] = (method === 8 ? zlib.inflateRawSync(raw) : method === 0 ? raw : (() => { throw new Error(`Método ZIP no soportado: ${method}`); })()).toString('utf8');
  }
  return entries;
}

async function afiliados() {
  let xlsxUrl = SS_XLSX_FALLBACK;
  try {
    const html = await pedir(SS_EST291, { tipo: 'text', intentos: 2, timeoutMs: 20e3 });
    const lm = html.match(/href="([^"]*Serie(?:\+|%20)afiliaci[^"]*\.xlsx[^"]*)"/i);
    if (lm) xlsxUrl = new URL(lm[1].replace(/&amp;/g, '&'), SS_EST291).href;
  } catch { /* Usa URL directa de respaldo si falla la portada */ }

  const buf = await pedir(xlsxUrl, { tipo: 'bin' });
  const entries = unzipEntries(buf, new Set(['xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml']));
  const sheet = entries['xl/worksheets/sheet1.xml'];
  if (!sheet) throw new Error('XLSX de afiliados sin sheet1.xml');

  const ss = entries['xl/sharedStrings.xml']
    ? [...entries['xl/sharedStrings.xml'].matchAll(/<si>([\s\S]*?)<\/si>/g)]
      .map(m => decodeXml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join('')))
    : [];

  let totalCol = null;
  const puntos = [];
  for (const rm of sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = {};
    for (const cm of rm[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const col = cm[1], attrs = cm[2], body = cm[3] || '';
      if (!body) continue;
      if (/\bt="inlineStr"/.test(attrs)) {
        row[col] = decodeXml([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join(''));
        continue;
      }
      const vm = body.match(/<v>([\s\S]*?)<\/v>/);
      if (!vm) continue;
      row[col] = /\bt="s"/.test(attrs) ? ss[+vm[1]] : vm[1];
    }
    if (!totalCol) {
      for (const [col, val] of Object.entries(row)) {
        if (/total\s+sistema/i.test(String(val))) totalCol = col;
      }
      continue;
    }
    const perMatch = String(row.A ?? '').trim().match(/^([A-Za-zÁÉÍÓÚáéíóú]+)\s+(\d{4})$/);
    if (!perMatch) continue;
    const mNum = MESES_LARGO[perMatch[1].toLowerCase()];
    const v = Number(row[totalCol]);
    if (mNum && Number.isFinite(v)) puntos.push({ ...mes(+perMatch[2], mNum), v: Math.round(v) });
  }
  const serie = ordenarPorPeriodo(puntos).slice(-60);
  if (!serie.length) throw new Error('XLSX de afiliados sin filas reconocibles');
  return { serie, metodo: 'Total Sistema (serie mensual oficial)' };
}

// ---------- Definición de indicadores ----------
const INDICADORES = [
  { id: 'paro', host: 'ine', titulo: 'Tasa de paro', unidad: '%', dec: 2, periodicidad: 'Trimestral (EPA)', fuente: 'INE · Encuesta de Población Activa',
    url: 'https://www.ine.es/dyngs/INEbase/es/operacion.htm?c=Estadistica_C&cid=1254736176918&menu=ultiDatos&idp=1254735976595',
    nota: 'Porcentaje de población activa (personas que trabajan o buscan empleo) que se encuentra en paro, según la Encuesta de Población Activa. Mide el desempleo con criterios internacionales (OIT), por lo que suele ser superior al paro registrado.',
    obtener: () => ine('EPA452434') },
  { id: 'parored', host: 'istac', titulo: 'Paro registrado', unidad: '', dec: 0, periodicidad: 'Mensual (último día del mes)', fuente: 'SEPE · vía ISTAC (datos abiertos)', comparar: 'interanual',
    url: 'https://www.sepe.es/HomeSepe/que-es-el-sepe/estadisticas/datos-avance/datos.html',
    nota: 'Demandantes de empleo parados inscritos en las oficinas públicas de empleo el último día del mes. No es la tasa de paro de la EPA: mide otra cosa y suele dar una cifra menor. Se compara con el mismo mes del año anterior porque el paro registrado tiene mucha estacionalidad.',
    obtener: paroRegistrado },
  { id: 'afiliados', host: 'ss', titulo: 'Afiliados a la Seguridad Social', unidad: '', dec: 0, periodicidad: 'Mensual (media del mes)', fuente: 'Seguridad Social · datos abiertos',
    url: SS_EST291,
    nota: 'Afiliación media del mes, todos los regímenes.', obtener: afiliados },
  { id: 'salario', host: 'ine', titulo: 'Coste salarial', unidad: '€/mes', dec: 0, periodicidad: 'Trimestral', fuente: 'INE · Encuesta Trimestral de Coste Laboral', comparar: 'interanual',
    url: 'https://www.ine.es/dyngs/INEbase/es/operacion.htm?c=Estadistica_C&cid=1254736045053&menu=ultiDatos&idp=1254735976596',
    nota: 'Coste salarial total por trabajador y mes (salario bruto, incluidas pagas extra y atrasos), todos los sectores. Se compara con el mismo trimestre del año anterior porque las pagas extra hacen que cada trimestre sea distinto.',
    obtener: () => ine('ETCL67') },
  { id: 'pib', host: 'ine', titulo: 'Crecimiento del PIB', unidad: '% interanual', dec: 1, periodicidad: 'Trimestral', fuente: 'INE · Contabilidad Nacional Trimestral',
    url: 'https://www.ine.es/dyngs/INEbase/es/operacion.htm?c=Estadistica_C&cid=1254736164439&menu=ultiDatos&idp=1254735576581',
    nota: 'Volumen encadenado, corregido de estacionalidad y calendario.', obtener: () => ine('CNTR6654') },
  { id: 'ipi', host: 'ine', titulo: 'Producción industrial', unidad: '% anual', dec: 1, periodicidad: 'Mensual', fuente: 'INE · Índice de Producción Industrial',
    url: 'https://www.ine.es/dyngs/INEbase/es/operacion.htm?c=Estadistica_C&cid=1254736145519&menu=ultiDatos&idp=1254735976583',
    nota: 'Variación anual del índice general (total industria), corregida de efectos estacionales y de calendario.', obtener: () => ine('IPI15374') },
  { id: 'ipc', host: 'ine', titulo: 'IPC', unidad: '% anual', dec: 1, periodicidad: 'Mensual (adelantado y definitivo)', fuente: 'INE · Índice de Precios de Consumo',
    url: 'https://www.ine.es/dyngs/INEbase/es/operacion.htm?c=Estadistica_C&cid=1254736176802&menu=ultiDatos&idp=1254735976607',
    nota: 'Índice general nacional, variación anual. El último mes puede ser el indicador adelantado, que se confirma a mediados del mes siguiente.', obtener: () => ine('IPC290750', 60) },
  { id: 'vivienda', host: 'ine', titulo: 'Precio de la vivienda', unidad: '% anual', dec: 1, periodicidad: 'Trimestral', fuente: 'INE · Índice de Precios de Vivienda',
    url: 'https://www.ine.es/dyngs/INEbase/es/operacion.htm?c=Estadistica_C&cid=1254736152838&menu=ultiDatos&idp=1254735976607',
    nota: 'Variación anual del índice general (vivienda nueva y de segunda mano).', obtener: () => ine('IPV1376') },
  { id: 'compraventas', host: 'ine', titulo: 'Compraventa de viviendas', unidad: '', dec: 0, periodicidad: 'Mensual', fuente: 'INE · Estadística de Transmisiones de Derechos de la Propiedad', comparar: 'interanual',
    url: 'https://www.ine.es/dyngs/INEbase/es/operacion.htm?c=Estadistica_C&cid=1254736171438&menu=ultiDatos&idp=1254735576757',
    nota: 'Número de compraventas de viviendas (libres y protegidas) inscritas en los registros de la propiedad en el mes. Refleja operaciones firmadas uno o dos meses antes. Se compara con el mismo mes del año anterior.',
    obtener: () => ine('ETDP1826') },
  { id: 'euribor', host: 'ecb', titulo: 'Euríbor a 12 meses', unidad: '%', dec: 3, periodicidad: 'Mensual (media del mes)', fuente: 'BCE · tipos del mercado monetario',
    url: 'https://data.ecb.europa.eu/data/datasets/FM/FM.M.U2.EUR.RT.MM.EURIBOR1YD_.HSTA',
    nota: 'Media mensual del Euríbor a un año, el índice de referencia de la mayoría de las hipotecas a tipo variable en España.',
    obtener: async () => ({ serie: ordenarPorPeriodo((await bceSerie('FM/M.U2.EUR.RT.MM.EURIBOR1YD_.HSTA')).map(x => { const [a, m] = x.t.split('-').map(Number); return { ...mes(a, m), v: Math.round(x.v * 1000) / 1000 }; })) }) },
  { id: 'deficit', host: 'eurostat', titulo: 'Déficit público', unidad: '% del PIB', dec: 1, periodicidad: 'Anual (notificaciones de abril y octubre)', fuente: 'Eurostat · notificación de déficit y deuda',
    url: 'https://ec.europa.eu/eurostat/databrowser/view/gov_10dd_edpt1/default/table?lang=es',
    nota: 'Necesidad de financiación de las Administraciones Públicas, cifra notificada a la UE. Se muestra en positivo.',
    obtener: async () => { const r = await eurostat('gov_10dd_edpt1', 'unit=PC_GDP&sector=S13&na_item=B9'); r.serie = r.serie.map(x => ({ ...x, v: -x.v })); return r; } },
  { id: 'deuda', host: 'eurostat', titulo: 'Deuda pública', unidad: '% del PIB', dec: 1, periodicidad: 'Trimestral', fuente: 'Eurostat · deuda de las Administraciones Públicas',
    url: 'https://ec.europa.eu/eurostat/databrowser/view/gov_10q_ggdebt/default/table?lang=es',
    nota: 'Deuda según el Protocolo de Déficit Excesivo.', obtener: () => eurostat('gov_10q_ggdebt', 'unit=PC_GDP&sector=S13&na_item=GD') },
  { id: 'presion', host: 'eurostat', titulo: 'Presión fiscal', unidad: '% del PIB', dec: 1, periodicidad: 'Anual', fuente: 'Eurostat · ingresos fiscales',
    url: 'https://ec.europa.eu/eurostat/databrowser/view/gov_10a_taxag/default/table?lang=es',
    nota: 'Impuestos y cotizaciones sociales netas sobre el PIB.', obtener: () => eurostat('gov_10a_taxag', 'unit=PC_GDP&sector=S13_S212&na_item=D2_D5_D91_D61_M_D995') },
  { id: 'prima', host: 'ecb', titulo: 'Prima de riesgo', unidad: 'pb', dec: 0, periodicidad: 'Mensual (media del mes)', fuente: 'BCE · tipos de interés a largo plazo',
    url: 'https://data.ecb.europa.eu/data/datasets/IRS',
    nota: 'Diferencia entre la rentabilidad media mensual del bono a 10 años de España y la de Alemania, en puntos básicos.',
    obtener: async () => {
      const [es, de] = await Promise.all([bce('ES'), bce('DE')]);
      const mde = new Map(de.map(x => [x.t, x.v]));
      const serie = ordenarPorPeriodo(es.filter(x => mde.has(x.t)).map(x => { const [a, m] = x.t.split('-').map(Number); return { ...mes(a, m), v: Math.round((x.v - mde.get(x.t)) * 100), es: x.v, de: mde.get(x.t) }; }));
      return { serie };
    } },
];

// ---------- Pool con límite global y por dominio ----------
async function ejecutarPool(tareas, { maxGlobal = 6, maxPorHost = 2 } = {}) {
  const resultados = new Array(tareas.length);
  const pendientes = tareas.map((t, idx) => ({ t, idx }));
  const porHost = new Map();
  let activas = 0;

  await new Promise(resolve => {
    const lanzar = () => {
      if (!pendientes.length && activas === 0) return resolve();
      while (activas < maxGlobal) {
        const pos = pendientes.findIndex(({ t }) => (porHost.get(t.host) ?? 0) < maxPorHost);
        if (pos === -1) break;
        const { t, idx } = pendientes.splice(pos, 1)[0];
        activas++;
        porHost.set(t.host, (porHost.get(t.host) ?? 0) + 1);
        t.run().then(res => { resultados[idx] = res; }).finally(() => {
          activas--;
          porHost.set(t.host, porHost.get(t.host) - 1);
          lanzar();
        });
      }
    };
    lanzar();
  });
  return resultados;
}

const huella = inds => JSON.stringify(Object.entries(inds ?? {}).map(([k, v]) => {
  const { comprobado, ...resto } = v;
  return [k, resto];
}));

// ---------- principal ----------
fs.mkdirSync(DATA, { recursive: true });
const previo = leer('indicadores.json', { indicadores: {} });
const novedades = leer('novedades.json', { lista: [] });
const novedadesAntes = JSON.stringify(novedades.lista);
const ahora = new Date().toISOString();
const tInicio = Date.now();

const resultados = await ejecutarPool(INDICADORES.map(ind => ({
  host: ind.host,
  run: async () => {
    const { obtener, host, ...meta } = ind;
    const ant = previo.indicadores?.[ind.id];
    const t0 = Date.now();
    try {
      const r = await obtener();
      if (!r.serie?.length) throw new Error('serie vacía');
      const ult = r.serie.at(-1);
      // Series estacionales: se comparan con el mismo periodo del año anterior
      const pAnt = ult.p.replace(/^\d{4}/, a => String(+a - 1));
      const penult = ind.comparar === 'interanual' ? r.serie.find(x => x.p === pAnt) ?? null : r.serie.at(-2) ?? null;

      // Detecta dato nuevo o revisión visible en último o penúltimo periodo
      const antUlt = ant?.ultimo;
      let cambio = null;
      let revisionPrevia = null;
      if (antUlt) {
        if (antUlt.p !== ult.p) {
          cambio = { tipo: 'nuevo', texto: `Nuevo dato de ${ult.etq}: ${fmtValor(ult.v, ind)} (antes ${antUlt.etq}: ${fmtValor(antUlt.v, ind)})` };
          const antEnSerie = r.serie.find(x => x.p === antUlt.p);
          if (antEnSerie && fmtValor(antUlt.v, ind) !== fmtValor(antEnSerie.v, ind)) {
            revisionPrevia = { tipo: 'revision', texto: `Revisado ${antEnSerie.etq}: ${fmtValor(antUlt.v, ind)} → ${fmtValor(antEnSerie.v, ind)}`, periodo: antEnSerie.etq, valor: antEnSerie.v };
          }
        } else if (fmtValor(antUlt.v, ind) !== fmtValor(ult.v, ind)) {
          cambio = { tipo: 'revision', texto: `Revisado ${ult.etq}: ${fmtValor(antUlt.v, ind)} → ${fmtValor(ult.v, ind)}` };
        }
        if (!revisionPrevia && ant?.anterior && ant.anterior.p !== antUlt.p) {
          const prevEnSerie = r.serie.find(x => x.p === ant.anterior.p);
          if (prevEnSerie && fmtValor(ant.anterior.v, ind) !== fmtValor(prevEnSerie.v, ind)) {
            revisionPrevia = { tipo: 'revision', texto: `Revisado ${prevEnSerie.etq}: ${fmtValor(ant.anterior.v, ind)} → ${fmtValor(prevEnSerie.v, ind)}`, periodo: prevEnSerie.etq, valor: prevEnSerie.v };
          }
        }
      }

      const ms = Date.now() - t0;
      const dato = {
        ...meta, ok: true, comprobado: ahora,
        publicado_detectado: cambio || !ant ? ahora : ant.publicado_detectado ?? ahora,
        ultimo: ult, anterior: penult, serie: r.serie.slice(-40),
        ...(r.metodo ? { metodo: r.metodo } : {}), ...(r.actualizado_fuente ? { actualizado_fuente: r.actualizado_fuente } : {}),
      };
      return { id: ind.id, titulo: ind.titulo, ind, ok: true, dato, ult, cambio, revisionPrevia, ms };
    } catch (e) {
      const ms = Date.now() - t0;
      const msg = e.message.slice(0, 200);
      const dato = ant ? { ...ant, ...meta, ok: false, error: msg } : { ...meta, ok: false, error: msg };
      return { id: ind.id, titulo: ind.titulo, ind, ok: false, dato, error: msg, ms };
    }
  }
})));

const salida = { actualizado: ahora, indicadores: {} };
const nuevasNovedades = [];
let fallos = 0;

for (const res of resultados) {
  salida.indicadores[res.id] = res.dato;
  if (res.ok) {
    if (res.revisionPrevia) nuevasNovedades.push({ t: ahora, id: res.id, titulo: res.titulo, ...res.revisionPrevia });
    if (res.cambio) nuevasNovedades.push({ t: ahora, id: res.id, titulo: res.titulo, ...res.cambio, periodo: res.ult.etq, valor: res.ult.v });
    console.log(`[${res.id}] ok (${res.ms} ms) · ${res.ult.etq} = ${fmtValor(res.ult.v, res.ind)}${res.cambio ? ' · ' + res.cambio.texto : ''}`);
  } else {
    fallos++;
    console.error(`[${res.id}] ERROR (${res.ms} ms): ${res.error}`);
    if (process.env.GITHUB_ACTIONS) console.log(`::warning title=Indicador ${res.id} con error::${res.error}`);
  }
}

if (nuevasNovedades.length) novedades.lista = [...nuevasNovedades.reverse(), ...novedades.lista].slice(0, 200);

const forzar = process.argv.includes('--force');
const sinCambiosDatos = previo.indicadores && huella(previo.indicadores) === huella(salida.indicadores) && novedadesAntes === JSON.stringify(novedades.lista);
const edadMs = previo.actualizado ? Date.now() - Date.parse(previo.actualizado) : Infinity;
const debeEscribir = !sinCambiosDatos || forzar || edadMs >= 20 * 3600e3;

if (debeEscribir) {
  escribir('indicadores.json', salida);
  if (novedadesAntes !== JSON.stringify(novedades.lista) || !fs.existsSync(path.join(DATA, 'novedades.json'))) {
    escribir('novedades.json', novedades);
  }
  console.log(`Actualizado en ${Date.now() - tInicio} ms (fallos: ${fallos}/${INDICADORES.length}).`);
} else {
  console.log(`Sin cambios en los datos (última actualización hace ${Math.round(edadMs / 3600e3)} h); se omite escritura (${Date.now() - tInicio} ms).`);
}

if (process.env.GITHUB_STEP_SUMMARY) {
  const filas = resultados.map(r => `| ${r.ok ? '✅' : '⚠️'} | \`${r.id}\` | ${r.ok ? `${r.ult.etq} (${fmtValor(r.ult.v, r.ind)})` : '—'} | ${r.ms} ms | ${r.ok ? (r.cambio?.texto ?? 'Sin cambios') : r.error} |`).join('\n');
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Actualización de indicadores (${Date.now() - tInicio} ms)\n\n| Estado | ID | Último | Tiempo | Detalle |\n|---|---|---|---|---|\n${filas}\n`);
}

if (fallos === INDICADORES.length) process.exit(1);
