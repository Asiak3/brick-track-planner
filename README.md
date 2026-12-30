# Brick Track Planner

Planificador de layouts de vías de tren LEGO City (60205, 60238, 60335 y otros sets). Español, inglés y alemán.

```
npm install
npm run dev      # abrir la dirección que muestra
npm test         # pruebas de geometría, edición y presupuesto
npm run build    # versión estática en dist/
```

- `src/core/catalog.ts`: piezas, atajos y contenido de los sets (datos de Rebrickable, 2026-12-30). Para añadir un set, añade una línea a `SETS`.
- `src/core/geometry.ts`: medidas y puntos de conexión, en studs (1 stud = 8 mm).
- `src/core/layout.ts`: imán, uniones, solapes y plantillas.
- `src/core/flex.ts`: curvado automático de la vía flexible.
- `src/core/close.ts`: botón «Cerrar circuito» (busca el camino más corto entre dos extremos).
- `src/core/fast.ts`: geometría precalculada para las búsquedas.
- `src/core/sections.ts`: tramos de piezas iguales y su recuento.
- `src/core/generate.ts`: modo «Consumir», circuitos al azar.
- `src/core/taste.ts`: aprende de las puntuaciones qué circuitos prefieres.
- `src/core/budget.ts`: recuento y packs que comprar.
- `src/i18n.ts`: textos.

Al subir cambios a la rama `main`, `.github/workflows/pages.yml` publica la app en GitHub Pages.

Los layouts se guardan en el navegador; usa «Guardar archivo» para tener una copia.

Herramienta no oficial. LEGO® es una marca del Grupo LEGO, que no la patrocina ni avala.
