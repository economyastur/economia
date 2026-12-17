'use strict';
// Economía · app web. Lee data/indicadores.json y data/novedades.json, generados por la GitHub Action.

const ORDEN = ['paro', 'parored', 'afiliados', 'salario', 'pib', 'ipi', 'ipc', 'vivienda', 'compraventas', 'euribor', 'prima', 'deficit', 'deuda', 'presion'];
const ICO = { paro: '👥', afiliados: '🧾', pib: '📈', ipc: '🛒', vivienda: '🏠', prima: '🏦', deficit: '⚖️', deuda: '💶', presion: '🧮', parored: '📋', salario: '💼', ipi: '🏭', compraventas: '🔑', euribor: '📉' };
// Cómo se expresa la variación respecto al dato anterior
const DIF = { afiliados: 'abs', parored: 'abs', prima: 'pb', salario: 'pct', compraventas: 'pct' }; // el resto: puntos porcentuales

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const urlSegura = u => /^https?:\/\//i.test(u ?? '') ? u : '#';

const NF = new Map();
function fmt(v, dec) {
  let nf = NF.get(dec);
  if (!nf) {
    nf = new Intl.NumberFormat('es-ES', { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: 'always' });
    NF.set(dec, nf);
  }
  return nf.format(v);
}
const DF = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' });
const fechaHora = t => DF.format(new Date(t));

function hace(t) {
  const ms = Date.now() - Date.parse(t);
  if (!Number.isFinite(ms) || ms < 60e3) return 'ahora';
  const m = Math.floor(ms / 60e3);
  if (m < 60) return `hace ${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `hace ${h} h` : `hace ${Math.floor(h / 24)} d`;
}

const estado = { ind: null, nov: [], novPorId: new Map() };
let cargando = false, ultimoFetch = 0, ultimaFirma = '', tarjetasPintadas = false;
let limpiarCursor = null;

async function cargar(f) {
  const r = await fetch(`data/${f}`, { cache: 'no-cache' });
  if (!r.ok) throw new Error(f);
  return r.json();
}

async function actualizar(manual = false) {
  if (cargando) return;
  if (!manual && ultimoFetch && Date.now() - ultimoFetch < 60e3) {
    if (estado.ind) $('hora-txt').textContent = `Comprobado ${hace(estado.ind.actualizado)}`;
    return;
  }
  cargando = true;
  const btn = $('refrescar');
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  try {
    const [a, b] = await Promise.allSettled([cargar('indicadores.json'), cargar('novedades.json')]);
    if (a.status === 'fulfilled') {
      estado.ind = a.value;
      ultimoFetch = Date.now();
      $('aviso').hidden = true;
    } else if (manual) {
      $('aviso').textContent = estado.ind
        ? 'No se pudo conectar; mostrando últimos datos guardados.'
        : 'No se pudieron cargar los datos. Comprueba tu conexión y vuelve a intentarlo.';
      $('aviso').hidden = false;
    }
    if (b.status === 'fulfilled') {
      estado.nov = b.value.lista ?? [];
      const m = new Map();
      for (const n of estado.nov) if (!m.has(n.id)) m.set(n.id, n);
      estado.novPorId = m;
    }
    if (estado.ind) {
      $('hora-txt').textContent = `Comprobado ${hace(estado.ind.actualizado)}`;
      const firma = `${estado.ind.actualizado ?? ''}|${estado.nov.length}|${estado.nov[0]?.t ?? ''}`;
      if (firma !== ultimaFirma || !tarjetasPintadas) {
        ultimaFirma = firma;
        pintar();
      }
    } else {
      $('hora-txt').textContent = 'Sin datos aún';
    }
  } finally {
    cargando = false;
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
  }
}

// ---------- formato de valores y variaciones ----------
function valorHTML(x) {
  const v = x.ultimo?.v;
  if (v == null) return '—';
  const u = x.unidad ?? '';
  return `${esc(fmt(v, x.dec))}${u ? `<small>${esc(u)}</small>` : ''}`;
}

function variacion(x) {
  const a = x.ultimo?.v, b = x.anterior?.v;
  if (a == null || b == null) return null;
  const d = a - b, modo = DIF[x.id];
  const clase = Math.abs(d) < 1e-9 ? 'igual' : d > 0 ? 'sube' : 'baja';
  const flecha = clase === 'igual' ? '=' : d > 0 ? '▲' : '▼';
  let txt;
  if (modo === 'abs') txt = `${d > 0 ? '+' : d < 0 ? '−' : ''}${fmt(Math.abs(d), 0)}`;
  else if (modo === 'pct') txt = Math.abs(b) < 1e-12 ? '—' : `${d > 0 ? '+' : d < 0 ? '−' : ''}${fmt(Math.abs(d / b * 100), 1)} %`;
  else if (modo === 'pb') txt = `${d > 0 ? '+' : d < 0 ? '−' : ''}${fmt(Math.abs(d), 0)} pb`;
  else txt = `${d > 0 ? '+' : d < 0 ? '−' : ''}${fmt(Math.abs(d), x.dec)} pts`;
  return { clase, flecha, txt, contra: x.anterior.etq };
}

function spark(serie, w = 70, h = 26) {
  const s = serie.slice(-12).map(p => p.v);
  if (s.length < 2) return '';
  const min = Math.min(...s), max = Math.max(...s), r = max - min || 1;
  const pts = s.map((v, i) => `${(i * w / (s.length - 1)).toFixed(1)},${(h - 3 - (h - 6) * (v - min) / r).toFixed(1)}`);
  const [lx, ly] = pts.at(-1).split(',');
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts.join(' ')}" fill="none" stroke="var(--acento)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${lx}" cy="${ly}" r="2.8" fill="var(--acento)"/></svg>`;
}

// Datos nuevos o revisados que aún no se han abierto (se guarda en este navegador)
const LEIDOS = 'economia-leidos';
let leidos = null;
try {
  const raw = JSON.parse(localStorage.getItem(LEIDOS));
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) leidos = raw;
} catch {}
const guardarLeidos = () => { try { localStorage.setItem(LEIDOS, JSON.stringify(leidos)); } catch {} };

function esReciente(id, x) {
  const n = estado.novPorId.get(id);
  return Boolean(x?.publicado_detectado && n?.t === x.publicado_detectado && Date.now() - Date.parse(x.publicado_detectado) < 3 * 86400e3);
}

function infoNovedad(id, x) {
  const n = estado.novPorId.get(id);
  if (!x?.publicado_detectado || !n || n.t !== x.publicado_detectado) return { tipo: null, sinLeer: false, mostrarEtq: false };
  const tipo = n.tipo === 'revision' ? 'revisado' : 'nuevo';
  const sinLeer = leidos?.[id] !== x.publicado_detectado;
  const reciente = Date.now() - Date.parse(x.publicado_detectado) < 3 * 86400e3;
  return { tipo, sinLeer, mostrarEtq: sinLeer || reciente };
}

function marcarLeido(id) {
  const x = estado.ind?.indicadores?.[id];
  if (!x?.publicado_detectado || leidos?.[id] === x.publicado_detectado) return;
  if (!leidos) leidos = {};
  leidos[id] = x.publicado_detectado;
  guardarLeidos();
  const card = document.querySelector(`#tarjetas a[href="#i/${CSS.escape(id)}"]`);
  if (card) {
    card.classList.remove('sin-leer');
    card.querySelector('.sr-only')?.remove();
  }
}

// ---------- pintado ----------
function pintar() {
  const d = estado.ind;
  if (!d) { $('hora-txt').textContent = 'Sin datos aún'; return; }
  $('hora-txt').textContent = `Comprobado ${hace(d.actualizado)}`;
  // Primera vez: se da por visto lo anterior; solo avisan los datos de los últimos 3 días y los que lleguen después
  if (!leidos) {
    leidos = Object.fromEntries(Object.entries(d.indicadores).filter(([k, x]) => !esReciente(k, x)).map(([k, x]) => [k, x.publicado_detectado]));
    guardarLeidos();
  }
  $('tarjetas').innerHTML = ORDEN.filter(k => d.indicadores[k]).map(k => {
    const x = d.indicadores[k], va = variacion(x), novInfo = infoNovedad(k, x);
    const errBadge = x.ok ? '' : '<span class="t-error" title="La última consulta falló; se muestra el último dato válido" aria-label="Aviso: última consulta fallida">⚠︎</span>';
    return `<a class="tarjeta${novInfo.sinLeer ? ' sin-leer' : ''}" href="#i/${esc(k)}">
      <div class="t-cab"><span class="t-tit">${esc(x.titulo)}</span><span class="t-der">${errBadge}<span class="t-ico" aria-hidden="true">${ICO[k] ?? ''}</span></span></div>
      <div class="t-val${fmt(x.ultimo?.v ?? 0, x.dec).length > 7 ? ' largo' : ''}">${valorHTML(x)}</div>
      <div class="t-per">${esc(x.ultimo?.etq ?? '')}${novInfo.mostrarEtq ? ` <span class="etq nuevo">${novInfo.tipo}${novInfo.sinLeer ? '<span class="sr-only"> (sin leer)</span>' : ''}</span>` : ''}</div>
      <div class="t-pie">${va ? `<span class="var ${va.clase}">${va.flecha} ${esc(va.txt)}</span>` : '<span></span>'}${spark(x.serie ?? [])}</div>
    </a>`;
  }).join('');
  tarjetasPintadas = true;
  $('novedades').innerHTML = novedadesHTML(estado.nov.slice(0, 8));
  if (location.hash.startsWith('#i/')) ir();
}

function novedadesHTML(lista) {
  if (!lista.length) return '<li class="vacio">Aún no hay novedades. Cuando una fuente publique un dato nuevo o revise uno anterior, aparecerá aquí con la fecha en que se detectó.</li>';
  return lista.map(n => `<li>${n.tipo === 'revision' ? '✏️' : '🆕'} <a href="#i/${esc(n.id)}"><b>${esc(n.titulo)}</b></a>: ${esc(n.texto)}<small>Detectado el ${esc(fechaHora(n.t))}</small></li>`).join('');
}

function pintarDetalle(id) {
  const x = estado.ind?.indicadores?.[id];
  if (!x) return;
  marcarLeido(id);
  document.title = `${x.titulo} · Economía`;
  $('d-ico').textContent = ICO[id] ?? '';
  $('d-titulo').textContent = x.titulo;
  $('d-periodicidad').textContent = x.periodicidad;
  $('d-valor').innerHTML = valorHTML(x);
  const va = variacion(x);
  $('d-periodo').innerHTML = `${esc(x.ultimo?.etq ?? '')}${va ? ` · <span class="var ${va.clase}">${va.flecha} ${esc(va.txt)}</span> frente a ${esc(va.contra)}` : ''}`;
  $('d-nota').textContent = x.nota ?? '';
  $('d-ficha').innerHTML = [
    ['Fuente', x.fuente], ['Periodicidad', x.periodicidad], ['Último periodo', x.ultimo?.etq],
    ['Comprobado', x.comprobado ? `${fechaHora(x.comprobado)} (${hace(x.comprobado)})` : '—'],
    ...(x.actualizado_fuente ? [['Actualizado en la fuente', fechaHora(x.actualizado_fuente)]] : []),
    ...(!x.ok ? [['Aviso', `La última consulta falló (${x.error}); se muestra el último dato válido.`]] : []),
  ].map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b ?? '—')}</dd>`).join('');
  $('d-fuente').href = urlSegura(x.url);
  $('grafica').innerHTML = grafica(x) + (x.comparar === 'interanual' ? `<div class="leyenda"><span><i class="l-dato"></i>Dato de cada ${/T\d$/.test(x.ultimo?.p ?? '') ? 'trimestre' : 'mes'}</span><span><i class="l-tend"></i>Tendencia (sin estacionalidad)</span></div>` : '');
  cursor(x);
  const nov = estado.nov.filter(n => n.id === id);
  $('d-novedades').innerHTML = novedadesHTML(nov.slice(0, 10));
}

// ---------- gráfica con cursor ----------
const W = 640, H = 240, PL = 72, PR = 22, PT = 14, PB = 36;
let G = null;

// Tendencia de las series estacionales: media de los últimos 12 meses o 4 trimestres
function tendencia(x, s) {
  if (x.comparar !== 'interanual') return null;
  const k = /T\d$/.test(s.at(-1)?.p ?? '') ? 4 : 12;
  return s.map((_, i) => i < k - 1 ? null : s.slice(i - k + 1, i + 1).reduce((a, p) => a + p.v, 0) / k);
}

function escalaY(min, max, dec) {
  let span = max - min;
  if (span === 0) span = Math.abs(max) * 0.1 || 1;
  const rough = span / 3.8;
  const pow = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / pow;
  const mult = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  const step = mult * pow;
  let y0 = Math.floor(min / step) * step;
  let y1 = Math.ceil(max / step) * step;
  if (min >= 0 && y0 < 0) y0 = 0;
  if (y0 === y1) { y0 -= step; y1 += step; }
  const count = Math.round((y1 - y0) / step);
  const ticks = [];
  for (let k = 0; k <= count; k++) {
    const v = +(y0 + k * step).toFixed(10);
    ticks.push(Object.is(v, -0) ? 0 : v);
  }
  y0 = ticks[0];
  y1 = ticks.at(-1);

  let etq;
  if (Math.abs(y1) >= 1e6 || Math.abs(y0) >= 1e6) {
    let d = 1;
    while (d < 3 && new Set(ticks.map(v => fmt(v / 1e6, d))).size < ticks.length) d++;
    etq = v => `${fmt(v / 1e6, d)} M`;
  } else if (Math.abs(y1) >= 1e4 || Math.abs(y0) >= 1e4) {
    const d = step < 1 ? Math.min(dec, 1) : 0;
    etq = v => fmt(v, d);
  } else {
    const tieneDec2 = ticks.some(v => Math.abs(v * 10 - Math.round(v * 10)) > 1e-6);
    const tieneDec1 = ticks.some(v => Math.abs(v - Math.round(v)) > 1e-6);
    let d = tieneDec2 ? Math.min(Math.max(dec, 1), 2) : tieneDec1 ? Math.min(Math.max(dec, 1), 1) : 0;
    while (d < Math.max(dec, 2) && new Set(ticks.map(v => fmt(v, d))).size < ticks.length) d++;
    etq = v => fmt(v, d);
  }
  return { y0, y1, ticks, etq };
}

function grafica(x) {
  const s = x.serie ?? [];
  if (s.length < 2) { G = null; return '<p class="gris">Sin suficientes datos.</p>'; }
  const vals = s.map(p => p.v), min = Math.min(...vals), max = Math.max(...vals);
  const { y0, y1, ticks, etq } = escalaY(min, max, x.dec);
  const n = s.length;
  const xp = i => PL + (W - PL - PR) * i / (n - 1);
  const yp = v => PT + (H - PT - PB) * (1 - (v - y0) / (y1 - y0));
  const tend = tendencia(x, s);
  const porPeriodo = new Map(s.map(p => [p.p, p]));
  G = { xp, yp, s, tend, porPeriodo };

  let g = '';
  for (const v of ticks) {
    const y = yp(v).toFixed(1);
    g += `<line x1="${PL}" x2="${W - PR}" y1="${y}" y2="${y}" stroke="var(--bd)"/><text x="${PL - 8}" y="${(+y + 5).toFixed(1)}" text-anchor="end">${esc(etq(v))}</text>`;
  }
  if (y0 < 0 && y1 > 0) g += `<line x1="${PL}" x2="${W - PR}" y1="${yp(0).toFixed(1)}" y2="${yp(0).toFixed(1)}" stroke="var(--tx3)" stroke-dasharray="4 4"/>`;

  const xIdxs = [0];
  const numTicks = Math.min(n, 5);
  if (numTicks > 2) {
    for (let k = 1; k < numTicks - 1; k++) {
      const idx = Math.round(k * (n - 1) / (numTicks - 1));
      if (xp(idx) - xp(xIdxs.at(-1)) >= 85 && xp(n - 1) - xp(idx) >= 85) xIdxs.push(idx);
    }
  }
  if (n > 1) xIdxs.push(n - 1);
  for (let idxPos = 0; idxPos < xIdxs.length; idxPos++) {
    const i = xIdxs[idxPos];
    const anchor = idxPos === 0 ? 'start' : idxPos === xIdxs.length - 1 ? 'end' : 'middle';
    const tx = idxPos === 0 ? PL : idxPos === xIdxs.length - 1 ? W - PR : xp(i).toFixed(1);
    g += `<text x="${tx}" y="${H - 8}" text-anchor="${anchor}">${esc(s[i].etq)}</text>`;
  }

  const yBase = yp(Math.max(y0, Math.min(0, y1))).toFixed(1);
  const ptsStr = s.map((p, i) => `${xp(i).toFixed(1)},${yp(p.v).toFixed(1)}`);
  const area = `M${xp(0).toFixed(1)},${yBase}L${ptsStr.join('L')}L${xp(n - 1).toFixed(1)},${yBase}Z`;
  const tendPts = tend ? tend.map((v, i) => v == null ? null : `${xp(i).toFixed(1)},${yp(v).toFixed(1)}`).filter(Boolean).join(' ') : '';

  return `<svg viewBox="0 0 ${W} ${H}" tabindex="0" role="img" aria-label="Evolución de ${esc(x.titulo)}. Usa las flechas izquierda y derecha para recorrer la serie.">${g}
    <path d="${area}" fill="var(--acento)" opacity=".10"/>
    <polyline points="${ptsStr.join(' ')}" fill="none" stroke="var(--acento)" stroke-width="${tend ? 1.6 : 2.6}" opacity="${tend ? .4 : 1}" stroke-linejoin="round" stroke-linecap="round"/>
    ${tendPts ? `<polyline points="${tendPts}" fill="none" stroke="var(--tx)" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>` : ''}
    <circle cx="${xp(n - 1).toFixed(1)}" cy="${yp(s.at(-1).v).toFixed(1)}" r="5" fill="var(--acento)"/></svg>`;
}

function cursor(x) {
  limpiarCursor?.();
  limpiarCursor = null;
  const svg = $('grafica').querySelector('svg'), out = $('lectura');
  if (!svg || !G) {
    out.classList.remove('doble', 'activa');
    out.innerHTML = '';
    return;
  }

  const NS = 'http://www.w3.org/2000/svg';
  const g = document.createElementNS(NS, 'g');
  const linea = document.createElementNS(NS, 'line');
  linea.setAttribute('y1', PT);
  linea.setAttribute('y2', H - PB);
  linea.setAttribute('stroke', 'var(--tx)');
  linea.setAttribute('stroke-width', '1.2');
  linea.setAttribute('opacity', '.5');
  const punto = document.createElementNS(NS, 'circle');
  punto.setAttribute('r', '5.5');
  punto.setAttribute('fill', 'var(--acento)');
  punto.setAttribute('stroke', 'var(--s1)');
  punto.setAttribute('stroke-width', '2');
  g.append(linea, punto);
  svg.appendChild(g);

  const { xp, yp, s, tend, porPeriodo } = G, n = s.length;
  const tieneBono = s.some(p => p.es != null);
  const tieneDoble = Boolean(tend || tieneBono);
  out.classList.toggle('doble', tieneDoble);

  let activo = false, ultimoI = -1, ultimoAct = null, idxActual = n - 1;
  let rect = null;
  const medir = () => { rect = svg.getBoundingClientRect(); };
  let ro = null;
  if ('ResizeObserver' in window) {
    ro = new ResizeObserver(medir);
    ro.observe(svg);
  }
  limpiarCursor = () => { ro?.disconnect(); };

  const pintarI = i => {
    idxActual = i;
    if (i !== ultimoI) {
      ultimoI = i;
      const p = s[i];
      const cx = xp(i).toFixed(1), cy = yp(p.v).toFixed(1);
      linea.setAttribute('x1', cx);
      linea.setAttribute('x2', cx);
      punto.setAttribute('cx', cx);
      punto.setAttribute('cy', cy);

      const prev = x.comparar === 'interanual'
        ? porPeriodo.get(p.p.replace(/^\d{4}/, a => String(+a - 1))) ?? null
        : s[i - 1] ?? null;
      const va = prev ? variacion({ ...x, ultimo: p, anterior: prev }) : null;
      const uTxt = x.unidad ? ` ${esc(x.unidad)}` : '';
      let extra = '';
      if (tend) {
        extra = tend[i] != null
          ? `<div class="gris">Tendencia (media ${/T\d$/.test(p.p) ? 'de 4 trimestres' : 'de 12 meses'}): ${esc(fmt(tend[i], x.dec))}${uTxt}</div>`
          : '<div class="gris">Tendencia: disponible tras completar un año</div>';
      } else if (p.es != null) {
        extra = `<div class="gris">Bono 10 años: España ${esc(fmt(p.es, 2))} % · Alemania ${esc(fmt(p.de, 2))} %</div>`;
      }
      out.innerHTML = `<div><b>${esc(p.etq)}</b> · <b>${esc(fmt(p.v, x.dec))}</b>${uTxt}${va ? ` <span class="var ${va.clase}">${va.flecha} ${esc(va.txt)}</span> <span class="gris">vs ${esc(prev.etq)}</span>` : ''}${i === n - 1 ? ' <span class="etq">último</span>' : ''}</div>${extra}`;
    }
    if (activo !== ultimoAct) {
      ultimoAct = activo;
      out.classList.toggle('activa', activo);
    }
  };

  const indice = e => {
    if (!rect || !rect.width) medir();
    const vx = (e.clientX - rect.left) * W / (rect.width || W);
    return Math.max(0, Math.min(n - 1, Math.round((vx - PL) / ((W - PL - PR) / (n - 1)))));
  };

  svg.onpointerenter = () => { medir(); };
  svg.onpointerdown = e => {
    activo = true;
    medir();
    svg.setPointerCapture?.(e.pointerId);
    pintarI(indice(e));
  };
  svg.onpointermove = e => {
    if (activo || e.pointerType === 'mouse') {
      if (e.pointerType === 'mouse') activo = true;
      pintarI(indice(e));
    }
  };
  const soltar = e => {
    if (e?.pointerId != null && svg.hasPointerCapture?.(e.pointerId)) svg.releasePointerCapture(e.pointerId);
    activo = false;
    pintarI(n - 1);
  };
  svg.onpointerup = svg.onpointercancel = soltar;
  svg.onpointerleave = e => {
    if (!svg.hasPointerCapture?.(e.pointerId)) {
      activo = false;
      pintarI(n - 1);
    }
  };
  svg.onkeydown = e => {
    let ni = idxActual;
    if (e.key === 'ArrowLeft') ni = Math.max(0, idxActual - 1);
    else if (e.key === 'ArrowRight') ni = Math.min(n - 1, idxActual + 1);
    else if (e.key === 'Home') ni = 0;
    else if (e.key === 'End') ni = n - 1;
    else return;
    e.preventDefault();
    activo = ni !== n - 1;
    pintarI(ni);
  };

  pintarI(n - 1);
}

// ---------- navegación ----------
let scrollInicio = 0, desdeInicio = false, vistaActual = 'inicio';

function ir() {
  const h = location.hash;
  const det = h.startsWith('#i/');
  const id = det ? h.slice(3) : null;

  if (det && estado.ind && !estado.ind.indicadores?.[id]) {
    history.replaceState(null, '', '#inicio');
    vistaActual = 'inicio';
    $('v-inicio').classList.add('activa');
    $('v-detalle').classList.remove('activa');
    document.title = 'Economía · Datos de España';
    if (!tarjetasPintadas) pintar();
    scrollTo({ top: scrollInicio });
    return;
  }

  if (det && vistaActual === 'inicio') {
    scrollInicio = window.scrollY;
    desdeInicio = true;
  }

  vistaActual = det ? 'detalle' : 'inicio';
  $('v-inicio').classList.toggle('activa', !det);
  $('v-detalle').classList.toggle('activa', det);

  if (det) {
    pintarDetalle(id);
    scrollTo({ top: 0 });
  } else {
    document.title = 'Economía · Datos de España';
    if (estado.ind && !tarjetasPintadas) pintar();
    scrollTo({ top: scrollInicio });
  }
}

$('volver').onclick = e => {
  if (desdeInicio && history.length > 1) {
    e.preventDefault();
    desdeInicio = false;
    history.back();
  }
};
addEventListener('hashchange', ir);
$('refrescar').onclick = () => actualizar(true);
document.addEventListener('visibilitychange', () => { if (!document.hidden) actualizar(false); });
ir();
actualizar(false);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
