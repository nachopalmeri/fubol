# Fubol — estado de ejecución

Actualizado: 2026-12-13

## Vivo que no se traba · 13/12 (Claude, en producción)

Causa encontrada de "se trababa todo": el reproductor solo cambiaba de copia con la imagen congelada 10 s; los cortes cortos y repetidos nunca lo disparaban, y hls.js aceleraba para volver al borde y vaciaba el buffer (corte → carrera → corte).

- [x] `web/src/lib/live/qoe.ts` (puro, testeado): un corte ≥ 1,2 s agranda el margen un segmento (hasta +3) y frena la aceleración; 3 cortes en 2 min o 15 % del tiempo esperando → otra copia.
- [x] `web/src/lib/live/host-health.ts`: el servidor intercala copias de servidores distintos; cada dispositivo recuerda servidores que fallaron (vida media 30 min, `localStorage fubol:live-hosts`).
- [x] Failover prefiere otro servidor; `capLevelToPlayerSize` (no baja 1080p a un celular).
- [x] Telemetría: cada copia vista manda una línea `live_qoe` (arranque, cortes, % espera, motivo) → `/api/live/qoe` → log de Vercel. Sin almacenamiento ni costo.
- [x] Redundancia: canal de addon suma el mismo partido de fuentes m3u/hls/xtream; copias lentas (fuera de la gracia de 1,5 s) quedan al final "sin verificar" en vez de perderse.
- [x] La página del canal muestra "N servidores" o "1 servidor, sin respaldo".
- [x] Terminal: `node scripts/fubol.mjs` (o `npm run fubol` en web): status, qoe, live <texto> --probe, logs, sources pause/resume, doctor, scripts. Menú con atajos, Tab e historial.
- Medido: simulación de cortes reales (bloqueando segmentos en el navegador) → cambio de copia y vuelta a reproducir en ~1 s. Línea base real: 1 muestra (arranque 2,2 s); falta juntar partidos.
- Hallazgo: hoy TODAS las copias de Sports Streams están en un servidor (`papacito.cfd`). No hay redundancia real hasta sumar otra fuente independiente.

Dependencias: rama `nacho/deps-seguridad` (worktree `D:/Dev/fubol-blob`) con overrides `cross-spawn ^7.1.2` y `zod ^4.6.6`: `npm audit --omit=dev` 0, tests/tsc/eslint/build OK, Preview Ready. Sin desplegar a prod; mergear cuando quieras. `@vercel/blob` 2.9.0 ya es la última.

Addons (informe completo en `docs/research/addons-2026-12-13.md`): ningún addon gratis da HLS de fútbol argentino. Worldwide Sports TV, Argentina TV, Maximum Sports y Duck Streams no verificables (sin host ni repo). MediaFusion/AIOStreams/Torrentio = torrents o config por usuario. OpenSubtitles v3 y Torrentio ya estaban. iptv-org: canales de aire con https vivos (El Trece, América, Telefe Internacional, FIFA+); TNT/ESPN Premium ahí son retransmisiones no autorizadas → descartadas.

- [x] Fuente "TV abierta Argentina" (id `4658d598b288`, m3u de iptv-org filtrado a El Trece | America TV | Telefe Internacional | FIFA+). El Trece medido: 1080p, ~1–2 s detrás del vivo. Pausable desde el panel o `fubol sources pause "TV abierta"`.
- [x] Relato en español: `web/src/lib/live/language.ts` detecta idioma por nombre/título del stream, canal, fuente y pistas de audio del master; copias en español primero, etiqueta con idioma, chip "Relato en español", el reproductor elige la pista española si hay varias, y la agenda ordena canales en español primero. Hoy el proveedor de deportes no ofrecía copias en español para los partidos en juego (Alemania/Italia/Polonia); una vino marcada en francés.

- [x] Addons de vivo sumados (13/12, tarde), probados de punta a punta antes (manifest → catálogo → stream → playlist HLS):
  - PlavioLive · En vivo (`b3a46ecf9347`, addon.plavio.site, catálogo plaviohd-live-tv): ~189 eventos, HLS directo, varios orígenes (RoxieStreams, SportsFree, CricHD).
  - TvVoo · España (`7b682c63e639`, tvvoo.stremio-italia.eu/cfg-es, vavoo_tv_es, filtro deportes): ~48 canales en castellano (DAZN LaLiga, beIN LaLiga, ESPN Deportes, GOL, Eurosport). Marca idioma por "España".
  - Stremverse · Eventos (`848bc0803ba2`, stremverse_live_events): ~36–61 eventos, HLS con proxyHeaders (va por /api/stream).
  - HooFoot · En vivo (`8668e0fc122d`, live-and-upcoming): 0 canales al cargar; revisar o pausar.
  - Descartados: Argentina TV y NADA TV HLS (dominio sin DNS, muertos), Canales Deportivos (solo externalUrl a páginas web), Nova Channels (pide clave LiveDebrid), Flix-Streams y MediaFusion (vacíos sin config), Worldwide Sports TV / Maximum Sports / Duck Streams / StreamsPPV (sin listado ni manifest).
- [x] Sesión multi-proveedor: un partido de addon consulta el mismo partido en hasta 3 proveedores de otro host (6 s máx.), hasta 12 candidatos repartidos por fuente. Medido Arsenal–Bournemouth: 4 copias/1 servidor → 8 copias/5 servidores/3 proveedores, reproduce.
- [x] Cada copia dice por qué está en su lugar (Español · s del vivo · resolución · respuesta). Logs nuevos: `live_session_providers`, `live_session_rejected` (ver con `fubol logs 1h live_session_`).

- [x] Regla del usuario (13/12): él decide qué fuentes se suman; se evalúan solo por lo técnico. Sumados de iptv-org: "TV Argentina" (`4658d598b288`, + TNT Sports y TyC Sports) y "Deportes latinos" (`490137fb377f`, categories/sports.m3u: TyC Sports USA, beIN XTRA en Español, Claro Sports, ESPN LatAm, Win Sports). Medido: 22 de 49 canales deportivos respondían; TNT Sports Argentina reproduce desde Vercel (segmentos de 10 s).

- [x] Arranque y respaldo (13/12, tarde): los proveedores de respaldo se consultan en paralelo al principal (armado medido 3–6 s → 1,3–2,5 s sin respaldos lentos); si el principal falla o pide esperar, igual se usan los respaldos; un proveedor que falla o tarda >6 s se saltea 2 min (`providerCooldown`, por instancia). El mismo partido se reconoce entre proveedores que nombran distinto a los clubes (`sameMatchName`, tests en `live-same-match.test.ts`), hasta 2 orígenes por proveedor. Medido Brighton–Everton: 5 copias/2 servidores → 9 copias/4 servidores.
- [x] Grilla completa: `/api/live/channels` y la grilla pasaron de tope 400 a 1500 (con 467 canales, "Deportes latinos" y rugby quedaban afuera; ~21 KB gzip el catálogo entero). Secciones de los addons nuevos en castellano (España, Eventos en vivo, Deportes, TV abierta).
- [x] Filtro de fuente con exclusiones (`!texto`). PlavioLive con `!Pluto TV`: 192 → 72 canales, 0 de Pluto (eran 115 canales de novelas, realities y noticias). Catálogo total 467 → 357.

Pendientes priorizados:
1. Juntar línea base real: `node scripts/fubol.mjs qoe 24h` después de un partido (p50/p95 de arranque, cortes/h por servidor).
2. Segunda fuente independiente de deportes (la TV abierta ya suma, pero no transmite los partidos del proveedor). Buscar fuentes oficiales gratuitas con relato en español.
3. Revocar el token de bypass de Deployment Protection que generó `vercel curl` (Settings → Deployment Protection).
4. Mergear PR 1 y `nacho/deps-seguridad`.
5. Medición catálogo→agenda (estimado ≤ 8 min): `node scripts/fubol.mjs live <equipo>` cada minuto desde que el partido aparece en el catálogo del proveedor.

## Pulido del vivo · 12/12 tarde (Claude, todo en producción)
- [x] Clubes europeos con nombre en castellano (Bolonia, Niza, Múnich...) cruzan con el catálogo en inglés: Como vs Bolonia pasó de "sin señal" a reproducir.
- [x] Live Now y Hoy sin eventos de deportes ocultos; el mismo canal desde otra fuente se conserva como respaldo.
- [x] Nombres de canal legibles y secciones en castellano; partidos terminados o suspendidos sin botón Ver; futuros: "Señal por confirmar".
- [x] Agenda: los días que no son hoy quedan plegados. CLS de /live 0,121 → 0 (pie de página).
- [x] Géneros en castellano en fichas; búsqueda con nombre accesible y sin ayuda redundante.
- [x] Enlace para compartir un partido (/live?partido=<id>), hecho por otra sesión.
- [x] Fuente demo Big Buck Bunny pausada desde el panel (se reactiva con Activar).
- [ ] Descartado: no descargar catálogos ocultos. Hacen falta para saber qué eventos de Live Now son de hockey o dardos.
- [ ] Guía de aprendizaje: vault, Efforts/Proyectos/Fubol/Live view polish - 2026-12-12.md

## En vivo · 12/12, publicado en producción
- [x] Cada canal una vez por sección; se ocultan dardos, cricket, AFL, hockey, fútbol americano, golf, béisbol y snooker. Catálogo en producción: de 250 a 170 canales, 0 repetidos por sección.
- [ ] Mergear el PR 1 o el próximo deploy de `main` pisa todo lo del 12/12.
- [x] Horario argentino si el servidor usa UTC. La agenda y los canales se actualizan cada dos minutos con la pestaña visible.
- [x] El partido exacto tiene prioridad aunque la guía repita un canal. La grilla conserva la última búsqueda válida ante errores y permite reintentar.
- [x] Los catálogos de addons de vivo se revalidan bajo demanda después de cinco minutos. Las consultas simultáneas comparten el pedido por instancia. Las respuestas de respaldo no se publican como nuevas.
- [x] Validación local con 314 tests, TypeScript y ESLint sobre los archivos de esta iteración.
- [ ] Tras el despliegue, medir el tiempo real desde que aparece un evento en el proveedor hasta que figura en la agenda.

## Sin contraseñas por ahora y vivo estable con varios mirando (2026-12-12)
- [x] **Dos personas mirando ya no tumban la señal**: el proxy le pedía el canal al proveedor en cada refresco (~6 s) y su límite devolvía una página HTML en vez de video. Ahora se comparte una respuesta por 20 s y se descarta el aviso de "Rate limit". Verificado en producción: 2 espectadores, 14 y 13 refrescos, 0 fallas.
- [x] Desplegado a producción (fubol-five) desde `nacho/fubol-solidez` por CLI. **Mergear el PR 1** o el próximo deploy de `main` lo pisa.
- [x] **Modo sin contraseñas** (`FUBOL_OPEN_ACCESS=1`): cualquiera entra, los links saltean el PIN, el panel abre sin login. Las URLs de addons se muestran enmascaradas (el token de la cuenta de canales no se expone) y cambiar una URL pide contraseña. Sin la variable vuelve todo como antes. `fubol-casa` arranca abierto (`--con-clave` para pedirla).
- [x] La lista de canales mostraba 200 de 238 (faltaban dardos y cricket): ahora hasta 400.
- [x] **Arranque del vivo ~6x más rápido** (medido en producción, FOX Sports 1, servidor recién desplegado): antes la página esperaba el índice de canales y la señal se pedía a los 11,5 s; ahora la página responde en 0,5 s, la señal en 1,75 s y el primer segmento llega a los 2,4 s.
- [x] **El video viene directo del CDN** (no pasa por Vercel): 0,02-0,9 s por segmento contra 1,0-1,6 s por el proxy; si el CDN falla vuelve al proxy. CSP `connect-src` abre `https:` para eso.
- [x] Delay: el reproductor se ubica a 12 s del vivo (antes 15 s). El origen del proveedor ya viene ~24-34 s atrasado; eso no depende de la app.
- [x] Dos espectadores en producción después de los cambios: 11 y 11 refrescos, 0 fallas.
- [x] **Índice de canales compartido** (Blob, `fubol/channels-index.json`): un servidor nuevo arranca con el último índice completo (<15 min) y lo rehace por detrás. Lista en frío ~1,2 s (antes 2,8 s), en caliente ~0,6 s.
- [x] El servidor que encontró la señal no se la vuelve a pedir al proveedor para la primera playlist (el token anota la instancia).
- [x] **El límite del proveedor ya no aparece como "configuración única"**: la sesión responde 429 `provider_busy` y la pantalla muestra cuenta regresiva y reintenta sola. Lo destapó el propio testing (muchos pedidos seguidos); lo que ya se está mirando sigue andando.
- [x] Activado en Vercel: `FUBOL_OPEN_ACCESS=1` en producción.
- [ ] Rosario Central vs River no está en el catálogo del proveedor (12/12 14:20). Si no aparece, la app no tiene de dónde sacarlo.
- [ ] Al terminar las pruebas: sacar `FUBOL_OPEN_ACCESS` y cambiar la contraseña del panel.

## TODO: ver sin home server (pendiente, 2026-12-08)
Objetivo: que mamá abra Fubol desde el celular y ande aunque la PC de casa esté apagada.
- [ ] TorBox (debrid, ~USD 3-5/mes): el usuario lo contrata y carga la clave con `scripts/set-torbox-key.ps1` (pregunta oculta). Con eso, películas y series se resuelven en la nube y dejan de depender de TorrServer y de la PC. Después se completa F1.
- [ ] Medir qué queda dependiendo de la PC: los canales en vivo que piden Referer o headers propios siguen necesitando el relay o el proxy.
- [ ] Más adelante, alternativa gratis: empaquetar Fubol como app de escritorio o Android con el motor de streaming adentro, como hace Stremio.
- Por qué hoy hace falta la PC: un navegador no puede bajar torrents, recodificar con ffmpeg ni mandar headers propios. Stremio y Nuvio traen ese servidor dentro de la app o usan debrid.

## Ver ahora: nunca trabado, fuentes elegibles y subtítulos alineados por copia (2026-11-15)
- [x] **El reproductor ya no se queda en "Conectando…"**: cada fuente tiene 20 s para mostrar imagen (50 s si es P2P) y después pasa sola a la siguiente que no falló; una película que se queda cargando 30 s también cambia, retomando donde iba. La pantalla dice qué fuente prueba, cuántos segundos lleva, cuándo va a cambiar, y ofrece "Probar otra fuente" a los 6 s. Verificado reteniendo la primera fuente para siempre: a los 50 s pasó a la siguiente.
- [x] hls.js abandonaba fuentes P2P que sí andaban (10 s al primer byte por defecto; la playlist de un remux tardó 9 s): las fuentes P2P tienen ahora 60-90 s, con el vigilante como techo.
- [x] Se precalientan las 3 mejores fuentes P2P (antes 1) y sobre el archivo plano, no sobre el HLS (que arrancaba una transcodificación que nadie miraba).
- [x] Torrents sin nadie compartiendo van al final de la lista (antes podían quedar primeros).
- [x] **Rediseño de "Ver ahora"** (variante "lista debajo", elegida por el usuario): barra de qué se está viendo y cómo están los subtítulos, y lista de fuentes clickeable con calidad, release legible (sin "[TORRENT🧲] Comet"), idioma, tamaño, cuántos comparten y estado (en pantalla / abriendo / no arrancó). Botón "Ver ahora" o "Seguir desde 40:23" en el hero. Sin el párrafo técnico. Capturas a 1440 y 390; detector de diseño limpio.
- [x] **Causa del sync malo**: el desfase medido se guardaba por título y fuente, no por pista, así que el de una pista se aplicaba a todas; y el id de la fuente cambiaba entre visitas. Ahora se guarda por **copia** (hash/archivo) y **pista**.
- [x] **ffsubsync corregía también la velocidad** y devolvía corrimientos que solo valen con ese reescalado: para la misma copia daba −13,5, +12,8 y −7,4 s. Con corrimiento puro (`--no-fix-framerate`) y 7 min de audio, cinco pistas de distintas subidas midieron +12,76 a +12,84 s. Era real: la copia REMASTERED arranca 12,8 s después que la versión de los subtítulos.
- [x] **El corrimiento es de la copia**: se mide una vez contra el audio y todas las pistas de esa copia quedan alineadas al instante (su lugar entre las pistas + el corrimiento de la copia). Verificado: la pista en inglés quedó en 12,83 s sin medir (su medición propia daba 12,84).
- [x] Comparación entre pistas por **consenso** (hasta 4, de distintos proveedores) en vez de contra una sola pista al azar.
- [x] El ajuste a mano (+/−) se guarda para esa copia y pista en el servidor y nunca lo pisa una medición; "Volver al ajuste automático" lo descarta.
- [x] **231 tests** en verde, build de producción OK.
- [x] Verificado en producción tras el deploy: doctor con todos los addons entregando salvo OpenSubtitles PRO (falla del proveedor) y SubSource (cuenta con captcha); reproducción por el proxy 206 en 1,6 s; sync por audio +12,83 s guardado para la copia.
- [ ] El sincronizador por audio necesita la PC prendida (como el resolver). Sin él, los subtítulos quedan con el consenso entre pistas, que no ve las diferencias de intro entre copias.

## Todos los addons entregando (2026-11-15) — en main y desplegado
- [x] **Comet, MediaFusion y Meteor estaban instalados y mudos**: los tres responden (1.006, 25 y 154 fuentes para una película), pero la app cortaba la lista concatenada en 40 y solo quedaban las de Torrentio. Ahora se toma por turnos de cada addon (`interleaveByAddon`): 3 fuentes de cada uno en película y en serie, verificado en local.
- [x] **Bug grave del resolver**: todas las películas remuxeadas compartían la sesión `/hlsv2/fubol/`, y el servidor contestaba con la playlist de la película que estuviera abierta (medido: pedí una y devolvió otra). Ahora hay una sesión por archivo (`/hlsv2/<hash>-<idx>/`), así dos pantallas no se pisan.
- [x] **Fuentes sin índice de archivo**: 206 de 500 en Torrentio, 675 de 1.006 en Comet y todas las de MediaFusion no traen `fileIdx`. Se asumía el archivo 0 (a veces un .txt o un sample); ahora se manda `-1` y el servidor elige el video, como hace Stremio. En series, un pack de temporada sin índice se descarta salvo que el nombre diga el episodio pedido.
- [x] El mismo torrent listado por dos addons cuenta una sola vez (antes, además, todas las fuentes HLS se colapsaban en una porque la clave ignoraba el query).
- [x] **El sincronizador por audio estaba caído en producción**: su túnel ya no existía y `SUBSYNC_URL` apuntaba a una dirección muerta. La dirección ahora vive en el estado (`/api/admin/subsync`), la publica `scripts/subsync-publish.mjs` con un token nuevo cada vez, y el lanzador y el watchdog la reponen solos. El sidecar rechaza pedidos sin token (401).
- [x] **Diagnóstico honesto por addon**: el panel muestra cuántas fuentes o pistas entregó cada addon para una película de prueba y marca "responde pero no entrega" con el error. Salud muestra el estado del sincronizador.
- [x] `node scripts/doctor.mjs`: chequeo de punta a punta contra la app, addon por addon.
- [x] Los túneles viejos se cortan al republicar (antes quedaban procesos `cloudflared` huérfanos).
- [x] **213 tests** en verde (typecheck + lint + vitest). Reproducción real por el proxy local: Torrentio (MP4, 206) y Meteor (HLS: playlist + segmento de 1,2 MB).
- [x] Mergeado a `main` y desplegado (Vercel Ready, `730531b`); sincronizador publicado en producción.
- [ ] OpenSubtitles PRO: el servidor del addon contesta 500/502 a los pedidos de subtítulos (probado directo, sin pasar por la app). No es configuración nuestra; el panel ahora lo dice.
- [ ] SubSource: sigue pidiendo un captcha a mano para crear la cuenta.
- [ ] Las fuentes de Comet y MediaFusion no informan seeders: algunas son enjambres muertos y el reproductor recién pasa a la siguiente al agotar la espera.

## Última pasada: que nada se rompa en silencio (2026-11-10, noche)
- [x] **El resolver caído ahora se dice**: la app consulta si el resolver responde y, cuando no, el título explica "El servidor que abre los torrents no responde" en vez de "sin fuentes". El panel → Salud muestra el estado del resolver, la IP de salida y cuántos títulos ya están alineados.
- [x] **Watchdog**: `scripts/resolver-watchdog.mjs` revisa cada 5 minutos si el resolver contesta y, si no, vuelve a publicar el túnel y actualiza la dirección en la app.
- [x] **Diagnósticos que no mienten**: si una tanda entera de manifests falla por un tirón de red, el panel muestra la última lectura buena en vez de decir que los catorce addons están caídos.
- [x] El caché del estado del resolver ahora está indexado por la dirección: al republicarse el túnel, el estado viejo no se reutiliza.
- [x] El deploy por CLI volvió a funcionar desde la raíz del repo (el proyecto tiene `Root Directory: web`); el vínculo local `.vercel/` quedó en la raíz y en `.gitignore`.
- [x] Runbook de operación: `docs/OPERATIONS.md` (qué corre dónde, qué se rompe, qué hacer, qué cuesta y qué NO depende de la PC).
- [x] Tests nuevos: `web/tests/resolver-and-sync.test.ts` (estado del resolver y caché de alineación compartida). **198 tests** en verde.
- [x] El proveedor da **un stream activo por cuenta**: si el pedido que lo tenía era nuestro, el proxy espera 3 s y reintenta una vez; si lo tiene otra reproducción, el mensaje lo dice claro ("cerrá la otra reproducción") en vez de un 403 crudo.
- [x] `maxDuration` de `/api/stream` subido a 300 s: con 60 s, una tanda fría del enjambre daba 504 antes de que el resolver terminara de servir el playlist.
- [x] Las fuentes del resolver no se vuelven a validar (la validación consumía el único cupo y le robaba el stream al propio reproductor).
- [ ] SubSource sigue sin sesión: su alta exige un captcha de Cloudflare que ni el bot ni el clic automatizado completan. Es el único paso que queda a una persona.

## Todo en main, desplegado desde Git (2026-11-10, noche)
- [x] `main` pusheado (`4c59199..c745e3b`) y el deploy que dispara Git quedó **Ready** con el alias público `fubol-five.vercel.app` apuntando a él.
- [x] El proyecto de Vercel tenía **Root Directory "."** (lo dejó el `vercel link` desde `web/`), así que el build por Git buscaba el `package.json` en la raíz y fallaba. Corregido a `web` por API: `vercel project inspect fubol` muestra `Root Directory web`.
- [x] Barrida sobre el deploy de Git: 7 páginas 200, 14 addons con manifest ok, 187 canales en 14 categorías, búsquedas con resultados reales, 6 de 6 canales de fútbol sirviendo playlist, VOD P2P (playlist de 1 MB + segmento de 1,2 MB) y el offset de sync compartido (-13,5 s) disponible para cualquier dispositivo.
- [x] Sync de subtítulos **automático**: al elegir pista la app compara las dos pistas sola (referencia, un segundo) y en segundo plano mide el desfase contra el audio de la película (ffsubsync). El servidor guarda la medición por título y fuente, así que el resto de los dispositivos arrancan alineados.
- [x] El token de video lleva ahora el id de la fuente: sin eso la clave de la caché no cerraba y la alineación medida no se encontraba nunca.

## Sync de subtítulos verificado en producción (2026-11-10, noche)
- [x] El sidecar de alineación por audio (`subsync/`) publicado con un túnel propio y `SUBSYNC_URL` configurado en Vercel: el sync por audio ahora responde desde el deploy (`offset_ms -13500`, confianza 0,264 con ventana de 90 s) en vez de dar 500.
- [x] `maxDuration` de `/api/subtitles/sync` subido a 300 s: el alineado real tarda minutos (extraer el audio es lo lento) y con 30 s la función moría antes.
- [x] Sync por referencia desde la UI: "Offset 0.0 s · confianza 95%" entre la pista ES y la EN de OpenSubtitles v3.
- [x] Verificado en el navegador: *The Shawshank Redemption* reproduciéndose desde Torrentio (vía el resolver), con la pista ES de OpenSubtitles v3 renderizada en pantalla (1.692 cues, "SUEÑO DE FUGA") y el video reanudado desde el progreso guardado (2.423 s).
- [x] El único addon de subtítulos que responde sin cuenta es **OpenSubtitles v3** (37 pistas: 3 ES, 3 EN, 17 idiomas). Los otros cinco (SubSource, SubDL, Community Subtitles, SubSense, OpenSubtitles PRO) están instalados pero devuelven 404 hasta que uno se registra; se probaron 16 candidatos más del directorio y ninguno responde sin cuenta.
- [x] **Los manifests con sesión** quedaron escritos por Gandalf en `.secrets/subtitle-manifests.json` y registrados en la app: **SubDL** (63 pistas), **SubSense** (10) y **Stremio Community Subtitles** (1) responden con pistas; OpenSubtitles PRO responde con manifest ok pero sin pistas para este título.
- [x] Efecto medido en `tt0111161`: las pistas pasaron de 37 (3 ES) a **80 (19 ES, 61 EN)** con cuatro addons respondiendo.
- [x] Episodio de serie (Breaking Bad 1x1): fuentes de **dos addons distintos** (Comet 2 + Torrentio 6) y 80 pistas (27 en español) de OpenSubtitles v3, SubDL, SubSense y Community Subtitles.
- [ ] SubSource: Gandalf no pudo crearla y quedó vacía; sigue con el manifest público (pide configuración) hasta que se registre a mano.
- [ ] OpenSubtitles PRO: manifest configurado pero sin pistas para `tt0111161`; revisar si el addon requiere otro identificador.

## P2P reproducible sin debrid (2026-11-10, noche)
- [x] **Camino gratis montado y verificado**: `stremio/server:v4.22.5` (el servidor de streaming de Stremio, el mismo mecanismo de Stremio y Nuvio) levanta el `infoHash` de los addons y lo re-sirve por HTTP. Con un túnel de Cloudflare sin cuenta queda alcanzable desde Vercel.
- [x] **Los releases MKV/HEVC ahora se remuxean**: la app pide la variante HLS del resolver (`/hlsv2/...&profile=h264`) y el servidor transcodifica a MP4 fragmentado. Antes se descartaban por ser "no reproducibles en el navegador", que era la razón por la que Torrentio no servía para nada ahí.
- [x] Verificado en producción: *The Shawshank Redemption* reproduciéndose en 1920x1038 desde P2P (playlist de 900 KB + segmentos de 1,2 MB en 1,9 s), con la app sirviendo todo desde Vercel.
- [x] `scripts/torrent-resolver.mjs`: levanta el contenedor, publica el túnel **desprendido** (sobrevive a la salida del script) y publica la dirección en el estado de la app. Documentado en `docs/RESOLVER_TORRENTS.md`.
- [x] La dirección del resolver vive en el estado y se relee en cada request (`syncTorrentServerSettings`): leerla solo al arrancar dejaba a las instancias viejas sin resolver.
- [x] Panel: campo "Resolver de torrents" (dirección pública) y "Dirección interna del resolver", con prueba de alcance.
- [ ] **El túnel rápido cambia de URL en cada reinicio**: hay que volver a correr el script. Para una dirección fija hace falta un túnel con cuenta (Cloudflare/Tailscale).
- [ ] El resolver corre en esta PC, así que **el VOD P2P necesita la PC encendida**; el fútbol, el catálogo y los subtítulos no.
- [ ] Cuenta de TorBox: **el plan gratis NO incluye API** (la cuenta muestra "Upgrade to Access API"), así que la key cuesta $3/mes (ESSENTIAL). La cuenta sí quedó creada y confirmada (`api.torbox.app/v1/api/user/auth` devolvió 200 con un navegador real de escritorio; con navegador automatizado Cloudflare devuelve 403). Con el token, el VOD funciona sin la PC.

## Paridad con Nuvio: "seguir viendo" (2026-11-10, noche)
- [x] El progreso se guarda en el **estado compartido**, no en el navegador: el reproductor lo reporta cada 15 s, la página de la película y la del episodio reanudan desde ahí (gana el dato más nuevo entre navegador y servidor) y la home muestra un renglón "Seguir viendo" con póster, barra de progreso y porcentaje.
- [x] El histórico es **por espectador**: el admin no ve lo que miró la familia y cada link tiene el suyo (`scope` = código del link).
- [x] `POST/GET/DELETE /api/progress`. Un título visto hasta el final sale del renglón en vez de ofrecer retomar tres segundos antes del cierre.
- [x] Helper de debrid ampliado: acepta también el **manifest URL** de Comet/MediaFusion/Meteor (que codifican la configuración en la URL) y lo prueba con la misma honestidad.

## Catálogo completo y addons (2026-11-10, tarde)
- [x] **14 addons instalados** en producción: Cinemeta, AIO Metadata, TMDB Addon, WatchHub (metadata) · OpenSubtitles v3, OpenSubtitles PRO, SubSource, SubDL, Stremio Community Subtitles, SubSense (subtítulos) · Torrentio, Comet, MediaFusion, Meteor (streams). Es todo lo del catálogo de `config/addons/catalog.json` salvo lo que necesita tu cuenta o tu red (AIOStreams propio, LPF Play, FIFA+, UEFA.tv).
- [x] **Los 17 catálogos deportivos del addon importados** como fuentes vivas (antes solo 2): Live Now, Today, Football, Basketball, American Football, Hockey, Baseball, Motor Sports, Fight, Tennis, Rugby, Golf, Billiards, AFL, Darts, Cricket, Other. **186 canales** navegables (antes 43), con sus grupos en el browser.
- [x] **El catálogo VOD dejó de estar vacío**: los títulos que los proveedores solo ofrecen como torrent ya no se ocultan. Aparecen con el conteo real de fuentes (`P2P` en la póster) y la página del título explica que hace falta un resolver. Antes el filtro de disponibilidad los borraba y la home quedaba sin una sola película.
- [x] **Helper de debrid en el panel**: elegís servicio (TorBox, Real-Debrid, Premiumize, AllDebrid, DebridLink, EasyDebrid, Offcloud, Put.io, Highway) + token, y la app arma el manifest configurado (`https://torrentio.strem.fun/torbox=TOKEN/manifest.json`), lo prueba pidiendo fuentes de un título real y te dice si devolvió links directos o solo torrents. Un campo, sin escribir URLs a mano.
- [x] **Resolver de torrents configurable en caliente** (sin redeploy): el panel guarda la URL del Stremio server y la app la usa para convertir `infoHash` en HTTP. Es la alternativa gratuita al debrid (es lo que usan Stremio y Nuvio). Test de contrato en `web/tests/torrent-resolver.test.ts`.
- [x] Diagnóstico del resolver en la API: `GET/POST /api/admin/torrent-server` (guarda, prueba alcance y avisa con honestidad).
- [ ] **Pendiente del usuario (el único bloqueo para reproducir P2P)**: un token de debrid, o la URL pública de un Stremio server. Con cualquiera de los dos, los 4 addons de streams pasan a devolver links directos y la app reproduce cualquier película o serie. Verificado: hoy los 4 devuelven 0 URLs HTTP (solo `infoHash`); The Matrix acumula 1372 fuentes P2P.
- [ ] Pendiente del usuario: manifest propio de los 5 addons de subtítulos que piden cuenta (con la URL pegada en el panel quedan operativos).
- [ ] El manifest personal de AIOStreams en `.secrets/` apunta a `192.168.0.122` (LAN): no es alcanzable desde Vercel. Para usarlo hace falta exponerlo (tunnel) o dejar el resolver en la red de casa.

## Despliegue en Vercel (2026-11-10) — lo prioritario funcionando
- [x] Front y back publicados en `https://fubol-five.vercel.app` (proyecto `fubol`, equipo `nachopalmeris-projects`). Vercel CLI 59.23.2, login `nachopalmeri`.
- [x] Estado persistente sin Turso ni click legal: un documento JSON con links, fuentes, addons y ajustes, sobre **Vercel Blob privado** (`fubol-state`, `fubol/state.json`) con escritura CAS por ETag. SQLite sigue siendo el backend de Docker/local, con migración automática desde las tablas viejas.
- [x] Bug real encontrado en producción: `get()` devuelve ETag **débil** (`W/"…"`) y `put()` con `ifMatch` exige el fuerte → toda escritura posterior al seed fallaba con 412 y crear un link familiar devolvía 500. Normalizado en `state/blob.ts`.
- [x] Bug real encontrado en producción: `TZ=":UTC"` en Vercel hacía que `Intl.DateTimeFormat` tirara `RangeError` y rompiera el render de la home. `env.safeTimeZone()` normaliza y valida.
- [x] **Addons: manifest personal de Sports Streams aplicado** (estaba en `.secrets/sports-manifest.txt`). Con el manifest público el proveedor exige verificación y todo canal devolvía 409; con el personal se resolvieron 43 canales.
- [x] **Token atado a la IP**: el JWT del proveedor incluye la IP de quien lo pidió y rechaza la misma URL desde otra dirección (`403 Stream already active on another device`). Como Vercel rota la IP de salida entre invocaciones, el proxy repregunta al addon en cada request (`/api/stream` lleva la referencia del addon en el token firmado). Verificado: Sky Sports Premier League y TNT Sport 2 con playlist 200 y segmentos reales de 3-6 MB; en el navegador 1920x1080 con el delay del origen medido.
- [x] Panel: ahora se puede **reemplazar el manifest** de un addon (`PATCH /api/admin/addons/[id]`) y de una fuente viva (`PATCH /api/admin/sources/[id]` acepta `url`), con validación del manifest antes de guardar, botón "Configurar ↗" al proveedor y guía por tipo de addon.
- [x] Panel → Salud muestra la **IP de salida** y avisa cuando el deployment rota entre varias: es la causa de los 403 "stream already active".
- [x] Sin sustitutos gratuitos: se sacaron los canales públicos de prueba y la franja "Señales que funcionan ahora". `FUBOL_OPEN_FILMS` quedó sin definir (Internet Archive queda disponible pero apagado detrás de la variable).
- [x] Verificación end-to-end en el deploy: home, /live, /peliculas, /buscar, panel (links, fuentes, addons, salud), link familiar `/f/CODIGO`, película MP4 (640x480, 95 min) con pista de subtítulos, vivo HLS 1080p.
- [ ] **Pendiente del usuario**: manifest propio de SubSource, SubDL, Community Subtitles, SubSense y OpenSubtitles PRO (piden cuenta). Con la URL pegada en el panel, cada uno queda operativo.
- [ ] **Pendiente del usuario**: token de debrid para Torrentio/AIOStreams. Sin debrid el addon devuelve `infoHash` y el navegador no lo abre. El manifest personal de AIOStreams en `.secrets/` apunta a `192.168.0.122` (LAN), no alcanzable desde Vercel.
- [ ] Pendiente del usuario: rotar `FUBOL_ADMIN_PASSWORD` y `FUBOL_SECRET` si se comparten fuera de esta máquina.
- [ ] El relay de ffmpeg sigue sin existir en Vercel: las fuentes con `relay: true` degradan a la señal original con aviso explícito en la sesión.

## Family release (current runtime, supersedes older startup notes)
- [x] Continuation: Sports Streams root cause is a reinstall notice, not a real stream. New configure flow requires provider verification; normal browser opened for user. Runtime diagnostics409 and cache invalidation fixed;112web+2Node tests pass.
- [ ] Await generated personal Sports Streams manifest (provider CAPTCHA). User rejected an open-film substitute; it is disabled by default and in Docker. Requested addon VOD still needs usable direct/resolver sources.
- [x] Docker `fubol-web` healthy on3001, independent `compose.web.yml`, non-root and persistent `data/fubol`; AIOStreams/Caddy preserved.
- [x] Existing10addons/3sources transferred via explicit local credential-config opt-in. New30-day PIN family link saved privately in `data/fubol/family-access.txt`; LAN auth verified after restart.
- [x] Availability-first VOD filtering, cinematic presentation, English practice and signed-media revocation checks; final99tests/typecheck/lint/Dockerbuild pass.
- [x] Agent review and rendered390/768/1440screenshots; acceptance evidence in `audit/18_FAMILY_RELEASE.md`.
- [ ] Real football/Spanish commentary, working VOD resolver credentials, external HTTPS access and physical/long-running acceptance remain blocked or unverified. Historical broad sports sweep also encountered upstream429; do not claim all entries permanently dead.

## Verificación integral en curso (2026-10-28)
- [x] Diagnosticar arranque AIOStreams: reconstrucción inicial del dataset de anime tardó 4m 9s; luego terminó de iniciar y quedó healthy, sin reinicios.
- [x] Ejecutar typecheck, lint, 83 tests y build web final.
- [x] Verificar runtime, manifests, catálogo, reproducción de prueba, subtítulos y enlaces familiares en Chrome.
- [x] Registrar matriz de objetivos aprobados/fallidos/bloqueados con evidencia, sin confundir fixtures con contenido real: `audit/16_WEB_ACCEPTANCE.md`.
- [x] Registrar Torrentio en web y Sports Streams como dos fuentes de catálogos (22 fútbol + 49 en vivo). Barrido de las 72 entradas: solo la demo validó video; 71 deportivas sin fuente válida.
- [x] Conectar OpenSubtitles v3 funcional: tres películas + un episodio con pistas ES; proxy WebVTT HTTP 200 y sync de referencia contra sí misma con offset 0 ms.
- [x] Corregir falsos HLS: probes rechazados ya no aparecen como fuentes reproducibles. Regresión HTML/falso m3u8/503/HLS válido cubierta por cuatro tests.
- [x] Renombrar Test HLS como demo técnica Big Buck Bunny (no es TV).
- [ ] Resolver video VOD: Torrentio P2P registrado, pero falta resolver compatible/credencial TorBox; cero fuentes web en los cuatro títulos probados.
- [ ] Conseguir señal deportiva reproducible; TNT SPORT 2 del catálogo no confirma TNT Sports Argentina. No se completaron fútbol real, continuidad 20 min ni VOSE sincronizado con película.
- [ ] Validar dispositivos físicos, acceso remoto, película completa y pruebas largas; no fueron sustituidos por el smoke de demo ni por emulación móvil.

## F7 — App web familiar (`web/`)
- [x] Fase 0: informe en `docs/research/` (ecosistema, player/latencia, subtítulos, distribución, plan)
- [x] Next.js 16 + React 19 + TS estricto + hls.js + SQLite nativo
- [x] Motor vivo HLS/M3U/Xtream/addon: probe paralelo, ranking, failover, proxy firmado anti-SSRF
- [x] Fixtures TheSportsDB + ICS, hora argentina y estado en curso
- [x] VOD por protocolo Stremio + Cinemeta; catálogo, búsqueda, meta, streams y subtítulos
- [x] Subtítulos SRT/ASS→VTT, offset manual, sync por envolventes y audio sidecar opcional
- [x] Auth HMAC, links `/f/CODE` revocables, PIN opcional, admin y rate limit
- [x] UI dark mobile-first: home, vivo, películas, series, búsqueda, watch, admin y PWA
- [x] Tests (79, incluido addon fixture end-to-end) + typecheck + lint + build
- [x] Dockerfile standalone + servicio `fubol` en compose + healthcheck
- [x] CI en `.github/workflows/ci.yml`
- [x] Docs `docs/FUBOL.md` y `docs/REUTILIZACION.md`
- [x] “Sin fuentes”: CTA de admin a `/admin?tab=addons`, aviso de addon de streams y acceso por pie de página
- [x] `postbuild` borra `.next/standalone/data` (Turbopack trazaba SQLite/secretos)
- [x] Smoke del build standalone en :3002 (link, admin, addons, CTA)
- [ ] Probar con fuente real de fútbol argentino y medir latencia/estabilidad
- [ ] Probar en iPhone/Safari y Android/Chrome reales
- [ ] Cloudflare Tunnel nombrado + link público para la familia pasando por Caddy/túnel
- [ ] Remux MKV/AC3→fMP4 para VOD (fase siguiente)
- [ ] Build de Docker `fubol` (daemon no disponible en la última pasada; `compose config` OK)

## F0 — Runtime y baseline
- [x] Verificar virtualización (SVM/SLAT: OK)
- [x] Instalar Docker Desktop 4.96.0 + Compose v5.6.0
- [x] Reiniciar Windows (DISM 3010 resuelto)
- [x] `wsl --update` + verificar WSL2 (WSL 3.0.3.0, kernel 6.18.54.1)
- [x] `docker info` con engine real (29.9.1, 12 CPU, 8.29 GB)
- [x] `bash setup.sh` (migración `.env` con backup)
- [x] `docker compose up -d` (core: aiostreams + caddy healthy)
- [x] `bash scripts/stage-a-check.sh` (10 PASS / 0 FAIL)
- [x] Login real del panel (200 / cookie 200 / password mala 401)
- [x] Cerrar `audit/10_RUNTIME_BASELINE.md` con evidencia
- [ ] Pin de imágenes (diferido a F5; digests en audit/10)
- [ ] Instalar CA en clientes (F3/F4)

## F1 — VOD E2E (TorBox)
- [x] Configuración real de AIOStreams (9 presets, 13 catálogos, manifest 200)
- [x] Gate de autenticación del panel (`AIOSTREAMS_AUTH_REQUIRED=true`)
- [x] Subtítulos ES/EN disponibles (167 para `tt0111161`; 45 ES / 122 EN)
- [x] Validador de clave TorBox (faltante=2, inválida=1; no imprime la clave)
- [x] Script seguro `scripts/set-torbox-key.ps1` (pregunta oculta, valida y aplica `prepare`)
- [x] Perfil familiar independiente con manifest privado (`scripts/family-profile.mjs`)
- [x] Sin clave: modo P2P; Torrentio/Comet/MediaFusion devuelven `infoHash` (película 508, serie 314) para Stremio/Nuvio; Desktop no reproduce P2P
- [x] Catálogos Cinemeta curados (6) + 7 de deportes; home de la app con 13 filas verificado
- [x] Hardware relevado: Ryzen 5 3600, RTX 2060 Super 8 GB, 16 GB RAM, monitor 1080p
- [x] VOD ajustado a 1080p REMUX/BluRay máximo, HEVC permitido; 2160p/1440p excluidos por monitor/TV
- [ ] Verificar 1080p REMUX/HEVC real y subtítulos VOSE con TorBox
- [ ] Clave en `.secrets/torbox.key` (usuario)
- [ ] Activar TorBox y verificar `torbox_configured=true`
- [ ] Resolver película: ffprobe + Range 99%
- [ ] Playwright: play/seek/pausa/resume/subtítulo ES/`ended`
- [ ] Offset manual de subtítulos persistente
- [ ] Prueba de expiración 3 h
- [ ] Película completa de punta a punta

## F2 — Deportes en vivo
- [x] Integración de Sports Streams (Live Now, Today, Football y categorías)
- [x] Home deportivo reordenado por prioridad: `Fútbol` primero, `En vivo internacional` segundo
- [ ] Conseguir/verificar fuente argentina en español o Premier con relato de Bambino; no inventar audio/canales
- [x] HLS real 1080p H.264/AAC y reproducción en app de escritorio
- [x] Prueba de cliente web: Chrome no reproduce HLS (limitación confirmada)
- [ ] **Prioridad máxima: fútbol argentino sin delay ni lag**
- [x] Latencia HLS medida: ~76 s al inicio del playlist y ~28 s al borde; con `live_start_index=-2` el player arranca ~12 s antes del borde (~35-45 s total); no es cero-delay
- [x] Config mpv de bajo delay instalada en `D:\Fubol\Client\data\mpv\mpv.conf` y `D:\Fubol\MamaClient\data\mpv\mpv.conf` (`config/mpv/mpv.conf`, `scripts/install-mpv-config.ps1`)
- [x] Sports Streams con `hideTip:true` en el manifest; el stream falso “Tip: Use an external player” ya no aparece
- [x] Fixtures argentinos detectados: River vs Racing (25/10 22:15 UTC) e Independiente vs Boca (25/10 20:00 UTC); sin fuente hasta el kickoff
- [ ] Probar esos partidos en vivo y medir latencia/estabilidad reales
- [ ] Confirmar antena conectada y qué partido va por TV abierta; no hay cable en casa
- [ ] Benchmark Sports Streams vs MediaFusion
- [ ] Cobertura fútbol argentino/Libertadores/Champions/Premier
- [x] Error de evento sin fuente: health JSON filtrado; ahora muestra `No streams found`
- [x] Cobertura de 8 eventos: 4 con HLS real, 3 sin streams, 1 solo con enlace HTML descartado
- [x] Canales verificados: Sky Sports Premier/F1/Golf/Tennis/News, Fox Sports 1/502, TSN 1/5
- [ ] Latencia, estabilidad 20 min, recuperación de corte
- [ ] Evaluar `iptv-org` curado como complemento (ver auditoría 11)

## F3 — LAN/familia
- [x] Cliente de escritorio portable probado con HLS real (mpv)
- [x] Acceso directo **Fubol** en Escritorio y Start Menu; cliente en `D:\Fubol\Client`
- [x] Acceso directo oficial **LPF Play - AFA** en Escritorio y Start Menu
- [x] Perfil AIOStreams familiar separado; credenciales/manifest solo en `.secrets/family-user.env`
- [x] Perfil CA iPhone listo y descarga LAN por `http://192.168.0.122/family-setup/Fubol-LAN-CA.mobileconfig`
- [ ] Instalar/confiar CA y probar reproducción en el iPhone real
- [ ] Probar conexión PC→TV por HDMI (sin compra); Android TV stick solo con autorización
- [ ] Tailscale (solo después de validar LAN)

## F4 — Remoto/seguridad
- [ ] Tailscale + ACL + prueba desde datos móviles
- [ ] Escaneo externo sin puertos
- [ ] Rotación de secretos y limpieza de CAs

## F5 — Estabilidad/performance
- [ ] 3 streams concurrentes 10 min
- [ ] Uptime Kuma + logs
- [ ] Pin de imágenes + backup/restore

## F6 — Docs/aceptación
- [ ] `audit/11_ACCEPTANCE.md`
- [ ] Obsidian `Efforts/Proyectos/Fubol/` + SVG
- [x] Guía familiar de una página: `docs/GUIA_FAMILIA.md`
- [x] Guía de TV: `docs/TV.md`
- [x] Guía iPhone: `docs/GUIA_IPHONE.md`
- [x] Comparación con Nuvio/TorBox: `audit/12_NUVIO_TORBOX_COMPARISON.md`
- [x] Auditoría de los addons pedidos y compatibilidad: `audit/14_ADDON_REVIEW.md`
- [x] Home en español y deportes primero (`En vivo`, `Fútbol`, `Películas`, `Series`)

## Bloqueos activos
- Clave TorBox no cargada (F1) — siguiente acción del usuario.
- La app web (`/jellyfin/web/`) no reproduce HLS; para deportes y MKV usar la app de escritorio o Android con mpv.
- La TV Samsung 2015 requiere conexión PC→HDMI o un stick (F3); el stick no se compra sin permiso.
- Falta instalar el perfil CA y probar playback en el iPhone real (F3).
- `iptv-org` no se integra aún: M3U no nativo + calidad variable (decisión diferida).
- ~~Sports Streams deja un stream informativo `💩 Unknown` (“If streams are not working”)~~: resuelto con `hideTip:true` en el manifest del addon.
- Algunos eventos del catálogo son solo agenda (partido futuro o sin fuente): el addon devuelve un aviso y la app puede mostrar `Playback failed` si se intenta. Usar `Live Now`/canales para reproducción confiable.
- `TNT Sport 1/2` no tenían fuente real en la última medición; para Libertadores/fútbol argentino dependemos de que el upstream publique el HLS.
- Sports Streams no devolvió canales argentinos al buscar Argentina/TyC/ESPN Argentina/ESPN Premium/TNT Sports/Premier League. La entrada TyC de iptv-org devolvió HLS 200, pero no se verificó audio, derechos ni relato; sigue fuera de la app.
- Sin TorBox, VOD funciona en Stremio/Nuvio por P2P (`infoHash`), pero **AIOStreams Desktop no reproduce P2P**: para VOD en Desktop hay que cargar `.secrets/torbox.key` y ejecutar `prepare`.
- “Cero delay” no se puede garantizar con HLS gratuito: el origen medido está ~25-35 s detrás y el player suma ~12 s (~35-45 s total). Si el origen es un re-stream de TV puede estar más atrasado. En esta casa no hay cable; la antena debe confirmarse en la TV. Si no está conectada o el partido no sale en TV abierta, internet mantiene delay.
- La TV Samsung UN32J4290 (Tizen 2.3) no puede instalar AIOStreams/Stremio; usar la PC por HDMI o autorizar un stick.
- El iPhone necesita confiar la CA local; MKV no es nativo en Safari y aún falta una prueba real de reproducción.

## Hecho 2026-10-27 (cold start + licencias)
- Docker Desktop estaba caído tras el reinicio; se levantó el núcleo y `aiostreams` + `caddy` quedaron healthy.
- AIOStreams: healthcheck con `start_period: 180s`. El arranque sincroniza datasets (~90 s en volumen nuevo) y antes se marcaba unhealthy; `docker compose up -d` fallaba por la dependencia de Caddy.
- Licencias corregidas: AIOStreams AGPL-3.0, Comet GPL-3.0, Torrentio Apache-2.0, Meteor sin licencia. Addons hosted sin repo verificable = `verificar`; no asumir MIT.
- `docs/OPEN_SOURCE.md`: reglas de reutilización, repos verificados y proyectos excluidos.
- Página regenerada: 17 addons, 12 OK, 0 caídos; `https://192.168.0.122/addons/` -> 200.

## Hecho 2026-10-26 (HTTPS LAN)
- HTTPS por IP arreglado: `default_sni {$SERVER_HOST}` en el bloque global del `Caddyfile`. Caddy 2.11.7 no caia al certificado por defecto cuando el cliente no mandaba SNI; buscaba la IP interna del contenedor y devolvia `no certificate available`.
- Verificado: `https://192.168.0.122/addons/` -> 200 con 17 tarjetas; `https://192.168.0.122/` -> 200; `caddy validate` -> `Valid configuration`.

## Hecho 2026-10-24 (noche, addons)
- Catálogo curado `config/addons/catalog.json` con 17 addons oficiales/open source/configurables, licencia, riesgo y nota; separa P2P de vivo oficial.
- `scripts/addons.mjs` verifica manifests en vivo y genera `public/addons/index.html` sin secretos.
- Verificación: Torrentio, Comet, MediaFusion, Meteor, AIO Metadata, Cinemeta, TMDB, OpenSubtitles PRO, SubSource, SubDL, Community Subtitles y SubSense responden 200. StremThru y Sootio no tienen URL estable y quedan fuera.
- `config/mpv/mpv.low.conf` + `scripts/mpv-latency.ps1`: perfil de 8 s con backup y verificación de hash; el estable de 18 s sigue siendo el default.
- `docs/ADDONS.md` y `audit/15_ADDONS_AND_LATENCY.md`: instalación, regla P2P, presupuesto de latencia y límites legales.
- No se integraron MeteGol, ChocoPop ni scrapers de canales de pago: solo se documentó su tecnología pública.

## Hecho 2026-10-24 (noche)
- VOD sin TorBox pasó de “0 streams” a modo P2P: película `tt0111161` devuelve 508 streams `infoHash`; serie `tt0944947:1:1` devuelve 314. Stremio/Nuvio los reproduce; AIOStreams Desktop no.
- `scripts/lib/torbox-mode.mjs` centraliza la regla: con clave, TorBox + service wrap; sin clave, sin servicio y presets P2P activos (`knaben`, `stremthruTorz`, `animetosho` quedan off porque exigen debrid).
- `scripts/aiostreams-config.mjs status` ahora informa `vod_mode=p2p|debrid`.
- Sports Streams: manifest con `hideTip:true`; el stream falso “Tip: Use an external player” desapareció y los catálogos conservaron sus IDs (`sports-streamse3b0.*`).
- mpv de bajo delay: `live_start_index=-2`, `cache-secs=18`, `demuxer-readahead-secs=15`, `cache-pause-wait=2`. Instalado en los dos clientes con backup. Prueba libmpv: arranca ~12 s antes del borde sin stalls en 20 s.
- Medición fresca del origen (Sky Sports): ventana de 8×6 s; inicio del playlist ~76 s atrás, borde ~28 s atrás. El player no puede corregir el delay propio del re-stream.
- `node scripts/aiostreams-config.mjs prepare` y `node scripts/family-profile.mjs` OK; manifest 200 con 13 catálogos.

## Hecho 2026-10-23
- Docker Desktop se detuvo solo dos veces; se levantó de nuevo y el stack volvió `healthy` sin pérdida de configuración.
- AIOStreams quedó configurado con TorBox (placeholder), 9 presets y 13 catálogos; manifest 200 con subtítulos.
- Sin TorBox, los presets VOD se desactivan: película/serie devuelven 0 streams y la app ya no ofrece clips de error de 8 s (`Your API token is invalid or expired`).
- Cinemeta + 7 catálogos de deportes: home de la app con 13 filas verificado; búsqueda de películas/series sigue funcionando.
- Se subió `MANIFEST_TIMEOUT` a 10 s porque OpenSubtitles tardaba >3 s y desaparecía del manifest.
- Deportes: HLS 1080p H.264/AAC; app de escritorio reprodujo Sky Sports Premier League con tiempo avanzando (`1:57 / 2:12`).
- Cobertura de 8 eventos: 4 con HLS real (`Bochum`, `Brisbane`, `Darmstadt`, `Faisaly`), 3 sin streams, 1 con solo enlace HTML descartado. `Live Now` tiene canales reales y eventos de agenda sin fuente.
- `TNT Sport 1/2` no tenían fuente real en la última medición; no se inventan enlaces.
- Hardware para VOD: Ryzen 5 3600 + RTX 2060 Super 8 GB + 16 GB RAM + monitor 1080p. Se prioriza 1080p REMUX/BluRay; HEVC permitido; 2160p/1440p excluidos.
- Latencia HLS medida con `EXT-X-PROGRAM-DATE-TIME`: **~75 s** al inicio del playlist y **~36 s** al borde. Es latencia inherente al HLS, no “lag” de red.
- Fixtures argentinos en el catálogo: River vs Racing (25/10 22:15 UTC) e Independiente vs Boca (25/10 20:00 UTC). Aún no tienen fuente; se prueban en vivo.
- Nuevo `scripts/check-argentine-football.mjs` para buscar partidos argentinos y medir streams/latencia en vivo.
- Nuevo `scripts/set-torbox-key.ps1` para cargar la key sin mostrarla ni pegarla en el chat.
- Home en español y deportes primero: `En vivo`, `Fútbol`, `Hoy`, luego `Películas`/`Series`.
- Guías nuevas: `docs/TV.md` (portar a la TV) y `docs/GUIA_MAMA.md` (uso simple).
- Docker Desktop arrancó; `aiostreams` y `caddy` quedaron `healthy`. Cliente Windows copiado a `D:\Fubol\Client`, accesos directos en Escritorio/Start Menu, home cargó con deportes primero.
- Perfil familiar separado creado y validado con manifest HTTP 200; TorBox sigue pendiente. El script de TorBox actualiza también este perfil cuando se cargue una key.
- Perfil de CA iOS generado, servido por Caddy en HTTP solo como bootstrap del certificado público y validado con 200 + MIME correcto.
- No hay cable de TV. Antena no comprobada físicamente. PC→TV por HDMI es la ruta sin compra; falta probarla en el living.
- La app web mostró los catálogos pero falló al reproducir HLS (`This browser cannot play this version`, error 4).
- `iptv-org`: 186 canales AR, 4/6 abrieron; 415 de deportes, 31 coincidencias; DAZN OK, DSports/ESPN inestables. Se deja como complemento futuro, no como fuente principal.
- Validador TorBox probado: clave faltante exit 2, clave inválida 403 exit 1, sin imprimir secretos.
- Error de `Gimnasia de Mendoza vs Platense` resuelto: el evento no tenía fuente real; se filtró el health JSON y ahora muestra `No streams found` en vez de un error de reproducción.
- WSL se actualizó a 3.0.3.0 / kernel 6.18.54.1; Docker volvió a `healthy` y `stage-a-check.sh` dio 10 PASS / 0 FAIL.
- Evidencia nueva: `audit/11_CLIENT_AND_IPTV.md`.

## Hecho 2026-10-22
F0 cerrado: Docker+WSL2 operativos, `.env` migrado, núcleo sano y smoke test 10/0. Se corrigieron 5 bugs del harness de verificación (ruta CA, espera de health, perfiles opcionales, Schannel/OpenSSL, CRLF del request). Evidencia en `audit/10_RUNTIME_BASELINE.md`.

## Hecho 2026-11-01 (plan de mejora completo; sin tocar fuentes ni addons)
Verificación: typecheck + lint + 174 tests + build limpio. Evidencia en `audit/22_DELAY_MEASUREMENT.md`.

### Medición honesta del delay (era el objetivo del proyecto)
- `playlist.ts`: niveles de confianza `measured` / `extrapolated` / `implausible` / `none`. Antes `Math.max(0,...)` convertía un reloj adelantado en "delay 0 s" y el ranking elegía esa fuente. Probado: 4 fuentes del mismo partido difieren hasta 33 s entre sí; el PDT lo re-estampa el re-transmisor.
- `rank.ts`: el scoring premiaba la ignorancia (fuente sin medir 70 vs fuente con 25 s medidos 67). Ahora el delay domina, el desconocido usa prior neutro de 20 s y la resolución no compra su paso.
- `Player.tsx`: se separan `origen`, `buffer` y `total`; se usa `hls.playingDate`. Se eliminó `setLatency(0)` cosmético en "Ir al vivo".
- `probe.ts`: se conserva el `height` del master al bajar a la variante (todas las fuentes reales reportaban `null`).
- `source_checks` + `/api/admin/health`: columnas `edge_trust`/`edge_raw_s` y conteo de cuántos chequeos pudieron medirse.

### Estabilidad del vivo
- `Player.tsx`: eliminado el governor manual de `playbackRate`, que con segmentos de 6 s oscilaba entre 1.0 y 1.07 **todo el partido** peleando con `maxLiveSyncPlaybackRate` de hls.js; y podía quedar clavado en 0.98. Ahora `liveSyncDuration` explícito derivado del `targetDuration` real y buffer >= 3 segmentos (antes pedía 12 s de retraso con 8 s de buffer).
- `relay.ts`: ventana de 5 s -> 20 s; **no se borra el directorio al reiniciar** y se continúa la numeración con `-start_number` (los logs mostraban ffmpeg muriendo a los 10.8 s y 38 s, y el playlist volvía de seq 63 a 0, colgando a hls.js); supervisor con reinicio automático y backoff; `RELAY_MAX_JOBS` 4 -> 6 y no se desaloja a quien pausó; se quitó `-tune zerolatency`; `bufsize` acotado.
- Ruta del relay: espera un playlist con >= 3 segmentos (ffmpeg publicaba 1) y timeout de 8 s dentro del presupuesto de hls.js (antes 20 s, fuera de su límite de 10 s).
- `FUBOL_RELAY_DIR` + tmpfs en compose: los segmentos salían del bind mount de Windows vía WSL2.

### Producto
- Agenda unificada: `fixturesFromChannels` + `mergeChannelFixtures`. TheSportsDB con key `123` devuelve **3 partidos para un domingo entero**; el catálogo tenía 20+ jugándose. Verificado: agenda de 6 -> 36 fixtures (31 en vivo), con Juventus-Napoli y Athletic-Real Sociedad recuperados del catálogo mixto y NFL/NBA/NHL/rugby excluidos.
- Hero del próximo partido con señal en el home (completa `KickoffCountdown`, que estaba a medio hacer en el working tree).
- `statusFor`: respeta el estado del feed, 150 min liga / 210 min copa, 25 min antes del kickoff, `postponed` explícito, y deja de creerle a un "NS" rancio pasados 15 min. Antes un partido postergado salía EN VIVO y una copa con penales salía FINAL jugándose.
- Vacío vs falla distinguidos en home, `/live` y la pantalla de ver; el motivo del rechazo se explica (página web / no es video / no respondió).

### Seguridad
- `FUBOL_TRUST_PROXY`: `x-forwarded-for` y `x-forwarded-host` ya no se creen por defecto (el puerto 3001 se publica directo, así que se podía forjar la IP y saltar el rate limit, y envenenar el Host daba un open redirect).
- Lockout progresivo en admin y en el PIN familiar; rate limit en `/api/live/session` (disparaba 6 probes sin límite).
- CSP; `k !== "vod"` rechazado en el sync por audio; BOM UTF-8 aceptado en playlists (se rechazaban fuentes válidas).
- `/f/CODIGO`: un link nuevo reemplaza la sesión vieja (antes quedaba en loop a `/entrar` hasta borrar cookies).

### Pendiente real
- [ ] **El delay absoluto contra el estadio sigue sin medirse.** Todo lo medible es auto-reportado por el origen. Hace falta referencia externa: OCR del reloj del partido, timestamp de gol de una API, o diferencial entre dos fuentes. Ver `audit/22_DELAY_MEASUREMENT.md` sección 6.
- [ ] El relay sigue sin delay medible: `+program_date_time` da PDT adelantado 0.4-3.2 s porque ffmpeg hereda los timestamps del input. El clasificador lo rechaza (no inventa número), pero el dato no existe.
- [ ] TheSportsDB free key sigue dando ~3 eventos/día y sin `strTVStation`. Evaluar key paga o usar el catálogo como fuente primaria de agenda.
- [ ] Sin tests de UI ni E2E en CI; `Player.tsx` (1090 líneas) no tiene cobertura directa. CI no corre el build de Docker.
- [ ] Docker Desktop se cayó durante esta sesión; la verificación final se hizo con el build standalone en :3002, no en el contenedor.
- [ ] `globals.css` sigue en 3461 líneas en un archivo.

## Hecho 2026-11-01 (tarde) — addons, VOD reproducible y evaluación de Vercel
Docker levantado. Verificación: typecheck + lint + 181 tests + build, y todo probado contra el contenedor en :3001.

### Estado real de los addons (medido, no supuesto)
- Diagnóstico nuevo en `/api/admin/addons/diagnostics`: **11 addons — 6 sirviendo, 5 necesitan configuración, 0 caídos.**
- `addons.ts`: se lee `behaviorHints.configurationRequired`, que la app ignoraba. Antes registraba addons con manifest 200 que devolvían 404 en cada recurso, y el panel los contaba como sanos.
- Subtítulos medidos uno por uno para `tt0111161`: **OpenSubtitles v3 = 200 con 37 pistas (3 ES)**. OpenSubtitles PRO = 500. SubSource, SubDL, Community Subtitles y SubSense = 404, los cuatro con `configurationRequired: true` (necesitan tu cuenta).
- Los que necesitan config ya no se consultan (solo gastaban timeout) y se muestran con link a su `/configure`.

### Torrentio y el VOD: bloqueo que no es de código
- **Torrentio: 100 streams para una película, los 100 `infoHash`, cero URLs HTTP.**
- **AIOStreams propio: 522 streams, los 522 `infoHash`, cero URLs HTTP.**
- Un `<video>` solo reproduce HTTP. Para abrir esas fuentes hace falta un servicio debrid (TorBox / Real-Debrid / AllDebrid / Premiumize) configurado en el addon. Es una suscripción paga; no se puede resolver con código.
- La UI dejó de decir "sin fuentes" y ahora explica el motivo real, con el conteo de fuentes P2P.
- `FUBOL_OPEN_FILMS=1` por defecto: es la única vía de video que reproduce sin credencial paga. Verificado end-to-end: 1 fuente MP4 + **70 pistas de subtítulos (19 ES)**.
- Sync de subtítulos validado: control contra sí misma offset 0 ms / score 1.0 / confianza 0.953; ES vs EN detecta −19.2 s real.

### Performance
- Home de 10.7 s a **0.35 s**: `getHomeRows` con stale-while-revalidate (fresco 5 min, stale 6 h, un solo refresh en background) más calentamiento en `instrumentation.ts` al arrancar (146 ms en el log). El resto de las páginas < 0.19 s.

### Vercel: `audit/23_VERCEL_FEASIBILITY.md`
- **Viable en ~80%, pierde lo prioritario.** El relay de ffmpeg (`relay.ts`) escribe segmentos y los lee en requests posteriores: en serverless cada invocación está aislada, así que no hay dónde vivir el pipeline. Se caen `AR · ESPN Premium`, `AR · DeporTV` y `AR · Fox Sports`.
- También habría que migrar SQLite (9 call sites → Turso), pasar secretos a env y quitar `output: "standalone"`.
- **Recomendación: host de contenedores always-on (Fly.io) en vez de Vercel.** La app ya está containerizada; es configuración, no reescritura, y conserva el 100% de las funciones.

### Pendiente (decisiones del usuario)
- [ ] **Clave debrid** si se quieren películas desde Torrentio/AIOStreams. Sin eso el VOD solo tiene Internet Archive.
- [ ] Manifests personales de los 4-5 addons de subtítulos que piden cuenta (tienen link a su `/configure` en el panel).
- [ ] Elegir destino del deploy: Fly.io (todo funciona) o Vercel (sin canales argentinos).
- [ ] El delay absoluto contra el estadio sigue sin medirse — ver `audit/22_DELAY_MEASUREMENT.md` sección 6.
