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

## Cómo funciona (cron diario `/api/feeds/cron`, 04:20 UTC)

1. Lee la lista de feeds (`feedList`) con `AWIN_FEED_KEY` (clave de Create-a-Feed de la cuenta 324419, la de Runnea, la
   misma que usa `mp_queue`) y `AWIN_FEED_PUBLISHER_ID`. Se queda con los feeds activos, en español, para ES, formato
   Awin, ≤ 250k productos, de los anunciantes elegidos: Samsung, Honor, PcComponentes, Myprotein, Aosom, JD Sports y
   Atmosfera Sport (`FEED_ADVERTISERS`). Fnac y El Corte Inglés (300-500k productos por feed) quedan fuera.
2. Descarga cada feed en streaming (gzip → texto → CSV). Una tienda con varios feeds (Honor) se lee entera antes de
   planificar. Probado el 2026-12-05: las 7 tiendas en ~15 s, ≤ 60 MB de memoria.
3. Estado de precios, no catálogo: `feed_products` (precio actual, primer día visto) y `feed_prices` (una fila por
   cambio). Se guardan todos los productos a la venta, también los baratos, para que 80 → 45 → 60 no parezca chollo.
4. Regla de chollo (`dealToday`), solo entre 50 y 3.000 €:
   - **Con historial**: el precio actual es ≥ 15 % más bajo que el mínimo de los 30 días anteriores **al día en que
     empezó** ese precio, y lo vimos esos 30 días enteros → se publica solo. Sigue siendo chollo 14 días mientras el
     precio se mantenga; después es su precio normal y se archiva.
   - **Sin historial**: el PVP recomendado de la tienda es ≥ 15 % más alto (y no más del triple) → va a revisión
     (`review = 'pending'`) con el texto «PVP recomendado por <tienda>: X €». Se aprueba o descarta en Panel → Revisión →
     «Chollos de catálogos».
5. Oferta = fila de `coupons`: `kind = 'deal'`, `source = 'awin'`, `external_id = 'feedawin:<id de producto>'`, título
   «<producto> por 393,10 €» (nombre recortado a 100 caracteres), badge «18%», descripción con «Precio más bajo en
   <tienda> en los 30 días anteriores: X €», imagen, `target_url` = página del producto, `publisher_id` = 324419. El
   enlace con seguimiento, la auditoría y «la red ya cubre esta tienda» funcionan igual que con cualquier cupón de Awin;
   el archivado del sync de promociones no lo toca (solo mira `awin:%`).
6. Vida: cada ejecución re-precia los chollos vivos o los archiva (precio de vuelta, agotado, fuera del feed) marcando
   `review_reason` con «feed: retirado por la sincronización»; solo esos pueden volver. Uno que archiva o descarta un
   editor no vuelve nunca.
7. Control: variantes agrupadas por nombre (sin colores ni tallas; el EAN no sirve, cada talla tiene el suyo), sin
   duplicar una promoción viva con la misma página, máx. 10 nuevos con historial por tienda y ejecución (más % primero)
   y máx. 10 pendientes por tienda (más euros ahorrados primero: el mayor % suele ser el PVP más inflado).

## Panel → Chollos (añadido el 2026-12-05)

Se empieza solo con **Samsung** (`FEED_ADVERTISERS`) y solo con sus líneas más buscadas según Google Trends ES
(sept–dic 2026): **TV, Galaxy S26, Galaxy Watch, Galaxy A57 y Galaxy Tab** (`feed-catalog.ts` `productLine`, por
nombre; fundas, correas, teclados y marcos fuera). Search Console apenas tenía búsquedas de Samsung (25 impresiones en
90 días): todo por ganar. Los precios se guardan de todos los productos; los chollos y el panel, solo de esas líneas.

- `feed_products` guarda además `line`, `name`, `url`, `image`, `old` (PVP) y `seen` (último día en el feed) de los
  productos seguidos (~150).
- `/panel/chollos`: lista con filtros por línea, estado y nombre; PVP, precio actual, mínimo de los 30 días antes,
  mini gráfica de 90 días y estado (publicado, pendiente, precio normal, descartado, retirado, fuera del catálogo).
- `/panel/chollos/<id de Awin>`: PVP, precio actual, mínimo de 30 días, mínimo/máximo visto, gráfica (30/90/365
  días), tabla de cambios y vista previa del texto en la web. **Publicar chollo** a mano solo si el precio está por
  debajo del mínimo de 30 días o del PVP (`manualDeal`); a precio normal no hay «antes» que decir. Se marca
  `review_reason = 'feed: publicado a mano'`: la sincronización no lo toca mientras el precio se mantenga y lo retira
  si cambia o desaparece del feed. **Retirar/Descartar** lo archiva para siempre.

### Más tiendas (2026-12-05)

Líneas por tienda en `feed-catalog.ts` (`CATALOG`), en el orden de la cola de revisión, cada una con su listón sobre
el PVP mientras no haya 30 días de historial:

- **Samsung**: Galaxy S26, A57, Watch, Tab (15 %) y TV (55 %: su PVP es el de lanzamiento, todas estaban al 30-50 %).
- **PcComponentes**: iPhone 16/17, Consolas (Switch 2, Xbox Series; no hay PS5 en el feed), AirPods, MacBook,
  tarjetas gráficas RTX 5060-5090, portátiles gaming con RTX 50 y robots aspiradores (15 %). Sus precios se mueven de
  verdad (el «precio anterior» suele ser el mismo): el historial propio es el que encontrará los chollos.
- **Honor**: móviles (40 %: el Magic V5 salía «al −50 %»), tablets y relojes (15 %). Sin reacondicionados.

~850 productos seguidos (unos 125 de Honor y Samsung juntos, unos 690 de PcComponentes); los precios se guardan de
todo el catálogo (~150k filas el primer día por PcComponentes, después solo los cambios). Panel → Chollos filtra por
tienda y línea. Fuera: Myprotein (vive en «−45 %»), Aosom; JD Sports y Atmosfera (zapatillas), segunda fase.

**Ojo, día 31:** los chollos aprobados por PVP recomendado pasan a juzgarse con historial propio; los que no tengan una
bajada real se archivan a la vez.

## Datos y despliegue

`feed_products`, `feed_prices` en SCHEMA_SQL (`feed-schema.ts`); el cron los crea si faltan (como campañas). Variables
en Vercel: `AWIN_FEED_KEY`, `AWIN_FEED_PUBLISHER_ID=324419`; sin ellas el cron responde 200 y no hace nada. El cron va en `vercel.json`, en
la lista del proxy y en `hosts.test.ts`. Se mide 2-3 semanas: clics y comisiones de `feedawin:%` frente al resto.
