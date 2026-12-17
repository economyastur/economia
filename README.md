# Economía · Datos de España

App web con los principales indicadores económicos de España, tomados **directamente de fuentes oficiales** y comprobados cada hora en días laborables. Registra cada dato nuevo o revisado en «Novedades».

| Indicador | Fuente | Serie |
|---|---|---|
| Tasa de paro | INE · EPA | `EPA452434` |
| Paro registrado | SEPE, publicado por el ISTAC como datos abiertos | `E59021A_000001` |
| Afiliados a la Seguridad Social | Seguridad Social · datos abiertos (afiliación media mensual) | Serie mensual oficial (`EST291` · XLSX) |
| Coste salarial por trabajador | INE · Encuesta Trimestral de Coste Laboral | `ETCL67` |
| Crecimiento del PIB | INE · Contabilidad Nacional Trimestral | `CNTR6654` |
| Producción industrial | INE · Índice de Producción Industrial | `IPI15374` |
| IPC | INE · Índice de Precios de Consumo | `IPC290750` |
| Precio de la vivienda | INE · Índice de Precios de Vivienda | `IPV1376` |
| Compraventa de viviendas | INE · Transmisiones de Derechos de la Propiedad | `ETDP1826` |
| Euríbor a 12 meses | BCE · mercado monetario (media mensual) | `FM.M.U2.EUR.RT.MM.EURIBOR1YD_.HSTA` |
| Prima de riesgo | BCE · tipos de interés a largo plazo (ES − DE) | `IRS.M.{ES,DE}.L.L40.CI.0000.EUR.N.Z` |
| Déficit público | Eurostat | `gov_10dd_edpt1` |
| Deuda pública | Eurostat | `gov_10q_ggdebt` |
| Presión fiscal | Eurostat | `gov_10a_taxag` |

## Cómo funciona

- `scripts/update.mjs` consulta en paralelo (con límite por dominio) las APIs oficiales y guarda `data/indicadores.json` (último dato, anterior y serie) y `data/novedades.json` (datos nuevos y revisiones detectadas). Solo escribe nuevos commits cuando hay cambios reales en los datos, han pasado más de 20 h o se fuerza con `--force`.
- La GitHub Action **Actualizar indicadores** lo ejecuta cada hora de 8 a 15 h en días laborables y una vez al día el resto.
- La web es estática (GitHub Pages) e instalable en el móvil. Ninguna fuente necesita clave.
