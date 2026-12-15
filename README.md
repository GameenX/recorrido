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

## Servicios que usa (gratis, sin clave)
- Mapa: tiles estándar de OpenStreetMap (en modo oscuro se invierten con CSS).
- Búsqueda: Photon (komoot), con Nominatim de respaldo.
- Rutas y matriz de tiempos: OSRM en routing.openstreetmap.de.

Son servidores públicos para uso moderado/personal. Para uso comercial o intensivo conviene cambiar a un proveedor propio (las URLs están arriba de todo en `app.js`).

## Archivos
`index.html`, `styles.css`, `app.js`, `manifest.webmanifest`, `sw.js`, `icons/`, `vendor/` (Leaflet 1.9.4).
