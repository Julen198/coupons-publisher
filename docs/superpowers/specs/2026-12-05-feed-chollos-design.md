# Chollos de los catálogos de producto (feeds de Awin)

Fecha: 2026-12-05 · Pedido en el chat: «usar feeds y nosotros detectar chollos aparte de lo que nos llega».

## Por qué

Del 9-nov al 4-dic los chollos (producto a precio) dieron ~4 clics por oferta frente a ~2 de los códigos y ~1,7 de los
descuentos, y el 95 % de la comisión (117 € de 124 €, sobre todo tecnología cara de Samsung). Hoy los chollos solo
llegan si la tienda los sube como promoción. Los catálogos de producto de las tiendas que ya nos aceptaron en Awin
traen precio, stock, imagen y enlace de cada producto: con nuestro propio historial de precios podemos encontrar bajadas
reales nosotros.

## Objetivos / no objetivos

- Sí: chollos de producto con precio, de 3-5 tiendas de Awin al principio (por número de productos y conversión:
  Samsung, PcComponentes, Fnac…), con enlace con seguimiento como cualquier cupón de Awin.
- Sí: «antes» = el precio más bajo de los últimos 30 días (art. 20 LOCM / Omnibus). Nunca el «precio anterior» del
  feed como verdad.
- No (de momento): comparador entre tiendas, alertas por producto, otras redes, copiar catálogos enteros.
- Anti-objetivo: inundar la web de falsos chollos o de 40 variantes del mismo móvil.

## Enfoques considerados

1. **Feed «Enhanced» JSONL de la API (token actual).** Sin clave nueva. Descartado: `awinfeeds/download/<id>-retail-es_ES`
   da 404 para Samsung, Fnac y PcComponentes (probado el 2026-12-05).
2. **Feed CSV clásico (Create-a-Feed) con su clave de feeds.** Elegido. Necesita la clave de Awin → Toolbox →
   Create-a-Feed (no es el token de la API). La lista `ui.awin.com/productdata-darwin-download/publisher/<id>/<clave>/1/feedList`
   dice qué anunciantes tienen feed, cuántos productos y su enlace de descarga.
3. **Leer las webs de las tiendas.** Descartado: frágil, sin enlace de afiliado, problemas legales.

## Cómo funciona (cron diario `/api/feeds/cron`)

1. Lee `feedList` de cada cuenta de Awin nuestra con clave de feeds; se queda con los feeds activos en español de las
   tiendas elegidas (`stores.network = 'awin'`, `merchant_id` = anunciante).
2. Descarga cada feed en streaming (gzip → texto → CSV por líneas, sin cargarlo entero). Por fila: en stock, precio ≥
   50 €, URL en el dominio de la tienda.
3. Estado de precios, no catálogo: `feed_products` (tienda, id de producto, precio actual, primera vez visto, última
   vez visto) y `feed_prices` (una fila solo cuando el precio cambia). Mínimo 30 días = el menor entre los precios que
   rigieron en los 30 días anteriores a hoy.
4. Regla de chollo:
   - **Con historial** (producto visto hace ≥ 30 días): precio ≤ 85 % del mínimo de 30 días → se publica solo.
   - **Sin historial**: el precio anterior del feed es ≥ 15 % más alto → va a revisión (`review = 'pending'`), con la
     nota «precio anterior según la tienda, sin historial propio».
5. Oferta = fila de `coupons`: `kind = 'deal'`, `source = 'awin'`, `external_id = 'feedawin:<id de producto>'`, título
   «<producto> por 393,10 €», badge «-18 %», descripción con «Precio más bajo de los últimos 30 días: X €», imagen,
   `target_url` = enlace del producto en la tienda, `publisher_id` = cuenta que tiene el feed. Mismo `source` que el
   resto de Awin: el enlace con seguimiento, la auditoría y «la red ya cubre esta tienda» funcionan sin cambios; el
   archivado del sync de promociones no lo toca (solo mira `awin:%`).
6. Vida de cada chollo: en cada ejecución se re-precia (título y badge) o se archiva si el precio sube por encima del
   umbral, se agota o desaparece del feed.
7. Control: variantes agrupadas (mismo EAN o mismo nombre sin talla/color), sin duplicar una promoción de Awin viva con la
   misma página, máximo 10 chollos nuevos por tienda y ejecución (los de más % primero). Telegram ya los manda a la cola
   del admin (Publicar / Descartar), no al canal directamente.

## Pendiente de confirmar con datos reales

Formato exacto de la URL de descarga y nombres de columnas: se leen de `feedList` y de la cabecera de un feed real
antes de escribir el lector. Tamaño de los feeds (si alguno pasa de ~200k productos se filtra por categoría).

## Datos y despliegue

`feed_products`, `feed_prices` en SCHEMA_SQL; el cron los crea si faltan (como campañas). El cron va en `vercel.json`, en
la lista del proxy y en `hosts.test.ts`. Se mide 2-3 semanas: clics y comisiones de `feedawin:%` frente al resto.
