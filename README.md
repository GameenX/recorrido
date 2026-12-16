# Recorrido

Web app (PWA) para iPhone: cargás un inicio, varias paradas y un final, y calcula el orden más rápido para pasar por todas.

## Cómo instalarla en el iPhone
1. Subí esta carpeta a cualquier hosting con HTTPS (GitHub Pages, Netlify Drop o Cloudflare Pages; todos son gratis).
2. Abrí la dirección en **Safari**.
3. Tocá **Compartir → Agregar a inicio**. Queda con ícono propio y se abre en pantalla completa, como una app.

> Tiene que ser HTTPS: sin eso, iOS no deja usar la ubicación ni instalarla.

## Qué hace
- Buscar lugares o direcciones, o mantener apretado el mapa para soltar un punto.
- Inicio con "Mi ubicación", paradas ilimitadas (hasta 40) y tres formas de terminar: ir a un final, volver al inicio o quedarte en la última parada.
- En auto, en bici o a pie.
- Calcula el orden óptimo. Con hasta 12 paradas es exacto (Held–Karp); con más usa vecino más cercano + 2-opt + or-opt. Usa tiempos de viaje reales por calle, no distancia en línea recta.
- Muestra cuánto tiempo ahorrás frente al orden en que cargaste las paradas.
- Abre cada parada en Apple Maps para navegar, o todo el recorrido en Google Maps (de a 9 paradas por tramo, que es el límite de Google).
- Tocando el número de una parada la marcás como hecha, y el botón principal pasa a la siguiente.
- Guarda el recorrido en el teléfono y funciona en modo claro y oscuro.
- Lugares guardados con un nombre propio (estrella), que aparecen primero en el buscador.
- Tránsito opcional con TomTom para "En auto": ordena las paradas según el tránsito, muestra la demora y la hora de llegada, y permite elegir la hora de salida ("Salgo a las…") con el tránsito previsto.
- Capa de tránsito en el mapa (TomTom, flujo en colores), con un botón para mostrarla u ocultarla; oculta no hace pedidos.

## Servicios que usa (gratis, sin clave)
- Mapa: tiles estándar de OpenStreetMap (en modo oscuro se invierten con CSS).
- Búsqueda: Photon (komoot), con Nominatim de respaldo.
- Rutas y matriz de tiempos: OSRM en routing.openstreetmap.de.
- Tránsito (opcional): TomTom Matrix Routing v2 y Calculate Route. Cada usuario pega su propia clave gratis en la app; queda solo en su teléfono. Cupo gratis mensual: 200.000 imágenes de la capa de tránsito (se piden de 512 px y solo cuando el mapa se queda quieto), 2.500 transacciones de matriz (N puntos cuestan 5×N, o N² si son 5 o menos) y 20.000 rutas. La app cuenta el uso del mes y, si el cupo de matriz no alcanza, ordena sin tránsito pero calcula el tiempo con tránsito.

Son servidores públicos para uso moderado/personal. Para uso comercial o intensivo conviene cambiar a un proveedor propio (las URLs están arriba de todo en `app.js`).

## Archivos
`index.html`, `styles.css`, `app.js`, `manifest.webmanifest`, `sw.js`, `icons/`, `vendor/` (Leaflet 1.9.4).

## App de iOS (.ipa)
La misma app web va dentro de una app nativa hecha con [Capacitor](https://capacitorjs.com) (`ios/`).
El workflow **App de iOS (.ipa sin firmar)** (`.github/workflows/ios.yml`) la compila en GitHub Actions
y publica `Recorrido.ipa` como release. Se lanza a mano desde la pestaña Actions o con un tag `ios-v*`.

El `.ipa` sale **sin firmar**: para instalarlo, usá [Sideloadly](https://sideloadly.io) o AltStore desde la
computadora con tu Apple ID. Con un Apple ID gratis, la app dura 7 días y después hay que volver a cargarla.

Para trabajar en local: `npm install`, `npm run ios:sync` (necesita Node 24) y abrir `ios/App/App.xcodeproj` en Xcode.
