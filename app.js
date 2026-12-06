'use strict';
// Economía · app web. Lee data/indicadores.json y data/novedades.json, generados por la GitHub Action.

const ORDEN = ['paro', 'parored', 'afiliados', 'salario', 'pib', 'ipi', 'ipc', 'vivienda', 'compraventas', 'euribor', 'prima', 'deficit', 'deuda', 'presion'];
const ICO = { paro: '👥', afiliados: '🧾', pib: '📈', ipc: '🛒', vivienda: '🏠', prima: '🏦', deficit: '⚖️', deuda: '💶', presion: '🧮', parored: '📋', salario: '💼', ipi: '🏭', compraventas: '🔑', euribor: '📉' };
// Cómo se expresa la variación respecto al dato anterior
const DIF = { afiliados: 'abs', parored: 'abs', prima: 'pb', salario: 'pct', compraventas: 'pct' }; // el resto: puntos porcentuales
// Punto con el que se compara: el anterior o, en series estacionales, el mismo periodo del año anterior
const previoDe = (x, s, i) => x.comparar === 'interanual' ? s.find(q => q.p === s[i].p.replace(/^\d{4}/, a => String(+a - 1))) : s[i - 1];

const $ = id => document.getElementById(id);
const fmt = (v, dec) => new Intl.NumberFormat('es-ES', { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(v);
const fechaHora = t => new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' }).format(new Date(t));
function hace(t) {
  const m = Math.round((Date.now() - new Date(t)) / 60000);
  if (m < 1) return 'ahora'; if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60); return h < 24 ? `hace ${h} h` : `hace ${Math.round(h / 24)} d`;
}
const estado = { ind: null, nov: [] };

async function cargar(f) { const r = await fetch(`data/${f}?v=${Date.now()}`, { cache: 'no-store' }); if (!r.ok) throw new Error(f); return r.json(); }
async function actualizar() {
  const [a, b] = await Promise.allSettled([cargar('indicadores.json'), cargar('novedades.json')]);
  if (a.value) estado.ind = a.value;
  if (b.value) estado.nov = b.value.lista ?? [];
  pintar();
}

// ---------- formato de valores y variaciones ----------
function valorHTML(x, grande = false) {
  const v = x.ultimo?.v; if (v == null) return '—';
  const u = x.unidad === '%' ? '%' : x.unidad === 'pb' ? 'pb' : x.unidad.replace(/^% /, '% ');
  return `${fmt(v, x.dec)}${u ? `<small>${u}</small>` : ''}`;
}
function variacion(x) {
  const a = x.ultimo?.v, b = x.anterior?.v; if (a == null || b == null) return null;
  const d = a - b, modo = DIF[x.id];
  const clase = Math.abs(d) < 1e-9 ? 'igual' : d > 0 ? 'sube' : 'baja';
  const flecha = clase === 'igual' ? '=' : d > 0 ? '▲' : '▼';
  let txt;
  if (modo === 'abs') txt = `${d > 0 ? '+' : d < 0 ? '−' : ''}${fmt(Math.abs(d), 0)}`;
  else if (modo === 'pct') txt = `${d > 0 ? '+' : d < 0 ? '−' : ''}${fmt(Math.abs(d / b * 100), 1)} %`;
  else if (modo === 'pb') txt = `${d > 0 ? '+' : d < 0 ? '−' : ''}${fmt(Math.abs(d), 0)} pb`;
  else txt = `${d > 0 ? '+' : d < 0 ? '−' : ''}${fmt(Math.abs(d), x.dec)} pts`;
  return { clase, flecha, txt, contra: x.anterior.etq };
}
function spark(serie, w = 70, h = 26) {
  const s = serie.slice(-12).map(p => p.v); if (s.length < 2) return '';
  const min = Math.min(...s), max = Math.max(...s), r = max - min || 1;
  const pts = s.map((v, i) => `${(i * w / (s.length - 1)).toFixed(1)},${(h - 3 - (h - 6) * (v - min) / r).toFixed(1)}`);
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts.join(' ')}" fill="none" stroke="var(--acento)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${pts.at(-1).split(',')[0]}" cy="${pts.at(-1).split(',')[1]}" r="2.8" fill="var(--acento)"/></svg>`;
}
// Datos nuevos o revisados que aún no se han abierto (se guarda en este navegador)
const LEIDOS = 'economia-leidos';
let leidos = null;
try { leidos = JSON.parse(localStorage.getItem(LEIDOS)); } catch {}
const guardarLeidos = () => { try { localStorage.setItem(LEIDOS, JSON.stringify(leidos)); } catch {} };
function sinLeer(id, x) {
  if (!x?.publicado_detectado || !estado.nov.some(n => n.id === id && n.t === x.publicado_detectado)) return false;
  return leidos[id] !== x.publicado_detectado;
}
function marcarLeido(id) {
  const x = estado.ind?.indicadores?.[id]; if (!x?.publicado_detectado || leidos?.[id] === x.publicado_detectado) return;
  leidos[id] = x.publicado_detectado; guardarLeidos();
}
const esNuevo = x => x.publicado_detectado && Date.now() - Date.parse(x.publicado_detectado) < 3 * 86400e3 && estado.nov.some(n => n.id === x.id && n.t === x.publicado_detectado);

// ---------- pintado ----------
function pintar() {
  const d = estado.ind; if (!d) { $('refrescar').textContent = 'Sin datos aún'; return; }
  $('refrescar').textContent = `Comprobado ${hace(d.actualizado)}`;
  // Primera vez: se da por visto lo anterior; solo avisan los datos de los últimos 3 días y los que lleguen después
  if (!leidos) { leidos = Object.fromEntries(Object.entries(d.indicadores).filter(([, x]) => !esNuevo(x)).map(([k, x]) => [k, x.publicado_detectado])); guardarLeidos(); }
  $('tarjetas').innerHTML = ORDEN.filter(k => d.indicadores[k]).map(k => {
    const x = d.indicadores[k], va = variacion(x), nl = sinLeer(k, x);
    const tipo = nl && estado.nov.find(n => n.id === k && n.t === x.publicado_detectado)?.tipo === 'revision' ? 'revisado' : 'nuevo';
    return `<a class="tarjeta${nl ? ' sin-leer' : ''}" href="#i/${k}"${nl ? ` aria-label="${x.titulo}: dato ${tipo} sin leer"` : ''}>
      ${x.ok ? '' : '<span class="t-error" title="La última consulta falló; se muestra el último dato válido">⚠︎</span>'}
      <div class="t-cab"><span class="t-tit">${x.titulo}</span><span class="t-ico">${ICO[k] ?? ''}</span></div>
      <div class="t-val${fmt(x.ultimo?.v ?? 0, x.dec).length > 7 ? ' largo' : ''}">${valorHTML(x)}</div>
      <div class="t-per">${x.ultimo?.etq ?? ''}${nl || esNuevo(x) ? ` <span class="etq nuevo">${nl ? tipo : 'nuevo'}</span>` : ''}</div>
      <div class="t-pie">${va ? `<span class="var ${va.clase}">${va.flecha} ${va.txt}</span>` : '<span></span>'}${spark(x.serie ?? [])}</div>
    </a>`;
  }).join('');
  $('novedades').innerHTML = novedadesHTML(estado.nov.slice(0, 8));
  if (location.hash.startsWith('#i/')) pintarDetalle(location.hash.slice(3));
}
function novedadesHTML(lista) {
  if (!lista.length) return '<li class="vacio">Aún no hay novedades. Cuando una fuente publique un dato nuevo o revise uno anterior, aparecerá aquí con la fecha en que se detectó.</li>';
  return lista.map(n => `<li>${n.tipo === 'revision' ? '✏️' : '🆕'} <a href="#i/${n.id}"><b>${n.titulo}</b></a>: ${n.texto}<small>Detectado el ${fechaHora(n.t)}</small></li>`).join('');
}

function pintarDetalle(id) {
  const x = estado.ind?.indicadores?.[id]; if (!x) return;
  marcarLeido(id);
  $('d-ico').textContent = ICO[id] ?? '';
  $('d-titulo').textContent = x.titulo;
  $('d-periodicidad').textContent = x.periodicidad;
  $('d-valor').innerHTML = valorHTML(x, true);
  const va = variacion(x);
  $('d-periodo').innerHTML = `${x.ultimo?.etq ?? ''}${va ? ` · <span class="var ${va.clase}">${va.flecha} ${va.txt}</span> frente a ${va.contra}` : ''}`;
  $('d-nota').textContent = x.nota ?? '';
  $('d-ficha').innerHTML = [
    ['Fuente', x.fuente], ['Periodicidad', x.periodicidad], ['Último periodo', x.ultimo?.etq],
    ['Comprobado', x.comprobado ? `${fechaHora(x.comprobado)} (${hace(x.comprobado)})` : '—'],
    ...(x.actualizado_fuente ? [['Actualizado en la fuente', fechaHora(x.actualizado_fuente)]] : []),
    ...(!x.ok ? [['Aviso', `La última consulta falló (${x.error}); se muestra el último dato válido.`]] : []),
  ].map(([a, b]) => `<dt>${a}</dt><dd>${b ?? '—'}</dd>`).join('');
  $('d-fuente').href = x.url;
  $('grafica').innerHTML = grafica(x) + (x.comparar === 'interanual' ? `<div class="leyenda"><span><i class="l-dato"></i>Dato de cada ${/T\d$/.test(x.ultimo?.p ?? '') ? 'trimestre' : 'mes'}</span><span><i class="l-tend"></i>Tendencia (sin estacionalidad)</span></div>` : '');
  cursor(x);
  const nov = estado.nov.filter(n => n.id === id);
  $('d-novedades').innerHTML = novedadesHTML(nov.slice(0, 10));
}

// ---------- gráfica con cursor ----------
const W = 640, H = 230, PL = 64, PR = 10, PT = 10, PB = 30;
let G = null;
// Tendencia de las series estacionales: media de los últimos 12 meses o 4 trimestres
function tendencia(x, s) {
  if (x.comparar !== 'interanual') return null;
  const k = /T\d$/.test(s.at(-1)?.p ?? '') ? 4 : 12;
  return s.map((_, i) => i < k - 1 ? null : s.slice(i - k + 1, i + 1).reduce((a, p) => a + p.v, 0) / k);
}
function grafica(x) {
  const s = x.serie ?? []; if (s.length < 2) return '<p class="gris">Sin suficientes datos.</p>';
  const vals = s.map(p => p.v), min = Math.min(...vals), max = Math.max(...vals);
  const pad = (max - min) * .12 || Math.abs(max) * .05 || 1;
  let y0 = min - pad, y1 = max + pad;
  if (min >= 0 && y0 < 0) y0 = 0;
  const n = s.length, xp = i => PL + (W - PL - PR) * i / (n - 1), yp = v => PT + (H - PT - PB) * (1 - (v - y0) / (y1 - y0));
  const tend = tendencia(x, s);
  G = { xp, yp, s, tend };
  const dec = x.dec;
  const etqY = v => max >= 1e6 ? `${fmt(v / 1e6, 1)} M` : max >= 1e5 ? `${fmt(v / 1e6, 2)} M` : fmt(v, Math.min(dec, 1));
  let g = '';
  for (let k = 0; k <= 3; k++) { const v = y0 + (y1 - y0) * k / 3; g += `<line x1="${PL}" x2="${W - PR}" y1="${yp(v)}" y2="${yp(v)}" stroke="var(--bd)"/><text x="${PL - 8}" y="${yp(v) + 6}" text-anchor="end">${etqY(v)}</text>`; }
  if (y0 < 0 && y1 > 0) g += `<line x1="${PL}" x2="${W - PR}" y1="${yp(0)}" y2="${yp(0)}" stroke="var(--tx3)" stroke-dasharray="4 4"/>`;
  const paso = Math.max(1, Math.round(n / 5));
  for (let i = 0; i < n; i += paso) g += `<text x="${xp(i)}" y="${H - 8}" text-anchor="middle">${s[i].etq}</text>`;
  const area = `M${xp(0)},${yp(Math.max(y0, 0) === y0 ? y0 : 0)}L${s.map((p, i) => `${xp(i)},${yp(p.v)}`).join('L')}L${xp(n - 1)},${yp(Math.max(y0, 0) === y0 ? y0 : 0)}Z`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolución de ${x.titulo}">${g}
    <path d="${area}" fill="var(--acento)" opacity=".10"/>
    <polyline points="${s.map((p, i) => `${xp(i)},${yp(p.v)}`).join(' ')}" fill="none" stroke="var(--acento)" stroke-width="${tend ? 1.6 : 2.6}" opacity="${tend ? .4 : 1}" stroke-linejoin="round" stroke-linecap="round"/>
    ${tend ? `<polyline points="${tend.map((v, i) => v == null ? null : `${xp(i)},${yp(v)}`).filter(Boolean).join(' ')}" fill="none" stroke="var(--tx)" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>` : ''}
    <circle cx="${xp(n - 1)}" cy="${yp(s.at(-1).v)}" r="5" fill="var(--acento)"/></svg>`;
}
function cursor(x) {
  const svg = $('grafica').querySelector('svg'), out = $('lectura');
  if (!svg || !G) { out.innerHTML = ''; return; }
  const g = document.createElementNS('http://www.w3.org/2000/svg', 'g'); svg.appendChild(g);
  const { xp, yp, s, tend } = G, n = s.length;
  let activo = false;
  const pintarI = i => {
    const p = s[i], prev = previoDe(x, s, i);
    g.innerHTML = `<line x1="${xp(i)}" x2="${xp(i)}" y1="${PT}" y2="${H - PB}" stroke="var(--tx)" stroke-width="1.2" opacity=".5"/><circle cx="${xp(i)}" cy="${yp(p.v)}" r="5.5" fill="var(--acento)" stroke="var(--s1)" stroke-width="2"/>`;
    const va = prev ? variacion({ ...x, ultimo: p, anterior: prev }) : null;
    out.innerHTML = `<b>${p.etq}</b> · <b>${fmt(p.v, x.dec)}</b> ${x.unidad}${va ? ` <span class="var ${va.clase}">${va.flecha} ${va.txt}</span> <span class="gris">vs ${prev.etq}</span>` : ''}${tend?.[i] != null ? `<br><span class="gris">Tendencia (media ${/T\d$/.test(p.p) ? 'de 4 trimestres' : 'de 12 meses'}): ${fmt(tend[i], x.dec)} ${x.unidad}</span>` : ''}${p.es != null ? `<br><span class="gris">Bono 10 años: España ${fmt(p.es, 2)} % · Alemania ${fmt(p.de, 2)} %</span>` : ''}${i === n - 1 ? ' <span class="etq">último</span>' : ''}`;
    out.classList.toggle('activa', activo);
  };
  const indice = e => { const r = svg.getBoundingClientRect(), vx = (e.clientX - r.left) * W / r.width; return Math.max(0, Math.min(n - 1, Math.round((vx - PL) / ((W - PL - PR) / (n - 1))))); };
  svg.onpointerdown = e => { activo = true; pintarI(indice(e)); };
  svg.onpointermove = e => { if (activo || e.pointerType === 'mouse') { if (e.pointerType === 'mouse') activo = true; pintarI(indice(e)); } };
  svg.onpointerup = svg.onpointercancel = svg.onpointerleave = () => { activo = false; pintarI(n - 1); };
  pintarI(n - 1);
}

// ---------- navegación ----------
function ir() {
  const h = location.hash;
  const det = h.startsWith('#i/');
  $('v-inicio').classList.toggle('activa', !det);
  $('v-detalle').classList.toggle('activa', det);
  if (det) pintarDetalle(h.slice(3)); else if (estado.ind) pintar();
  scrollTo({ top: 0 });
}
addEventListener('hashchange', ir);
$('refrescar').onclick = actualizar;
document.addEventListener('visibilitychange', () => { if (!document.hidden) actualizar(); });
ir();
actualizar();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
