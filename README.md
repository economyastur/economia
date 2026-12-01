# Economía · Datos de España

App web con los principales indicadores económicos de España, tomados **directamente de fuentes oficiales** y comprobados cada hora en días laborables. Registra cada dato nuevo o revisado en «Novedades».

| Indicador | Fuente | Serie |
|---|---|---|
| Tasa de paro | INE · EPA | `EPA452434` |
| Afiliados a la Seguridad Social | Seguridad Social · datos abiertos (afiliación media mensual) | CSV PXWeb |
| Crecimiento del PIB | INE · Contabilidad Nacional Trimestral | `CNTR6654` |
| IPC | INE · Índice de Precios de Consumo | `IPC290750` |
| Precio de la vivienda | INE · Índice de Precios de Vivienda | `IPV1376` |
| Prima de riesgo | BCE · tipos de interés a largo plazo (ES − DE) | `IRS.M.{ES,DE}.L.L40.CI.0000.EUR.N.Z` |
| Déficit público | Eurostat | `gov_10dd_edpt1` |
| Deuda pública | Eurostat | `gov_10q_ggdebt` |
| Presión fiscal | Eurostat | `gov_10a_taxag` |

## Cómo funciona

- `scripts/update.mjs` consulta las APIs y guarda `data/indicadores.json` (último dato, anterior y serie) y `data/novedades.json` (datos nuevos y revisiones detectadas).
- La GitHub Action **Actualizar indicadores** lo ejecuta cada hora de 8 a 15 h en días laborables y una vez al día el resto.
- La web es estática (GitHub Pages) e instalable en el móvil. Ninguna fuente necesita clave.
