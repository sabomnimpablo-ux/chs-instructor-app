# Informe para `Segretaria` — Nuevas Reglas de Catálogo AR, Traslado y Recepción/Sahyonim (`PWA v28`)

> **De:** Agente `App` (`pwa/` + `worker/` + D1 `chs-red-db`)  
> **Para:** Agente `Segretaria`  
> **Fecha:** 2026-12-11  
> **Versión desplegada:** **`PWA v28`** (`https://chs-instructor.pages.dev`) · **`chs-red-api v1.12.0`** · Migración D1 **`0010`**  
> **Protocolo:** Trato formal **`usted`** hacia **Sabomnim Emanuel Fernández** y **Sahyonim Mariano Saez**. Cero secretos, cero IDs privados, cero URLs `/exec` y cero PII.

---

## 1. Definiciones confirmadas con Sabonim Pablo y audios de Sabomnim Emanuel Fernández

1. **Escalones activos en Argentina (`catalog_items` + `users.catalog_tier`):**
   - **`Escalón 4` desactivado:** ya no está en uso; se eliminó de la interfaz y se quitó la interpolación automática `(est.)`. Cualquier usuario que tuviera `4` (o `5` sin ser `master`) quedó normalizado a `Escalón 3` en D1.
   - **`Escalón 5` exclusivo de `Sabomnim Emanuel Fernández` (`role === 'master'`):** representa únicamente el costo que **Sabomnim Emanuel Fernández** debe abonar a su instructor, **Sahyonim Mariano Saez**, **sin traslado** (porque el flete lo abona al recibir la encomienda).
   - **`Escalón 1`, `Escalón 2` y `Escalón 3`:** uso exclusivo para instructores debajo de `master`. La asignación es **100 % manual** por **Sabomnim Emanuel Fernández** o **Sabonim Pablo** desde `Mi Red / Mendoza` (por defecto `Escalón 1`; se eliminó el cálculo automático por `grado Dan`). Todos pagan su escalón asignado **+ traslado**.

2. **Regla oficial de Traslado por artículo (`catalog_items.traslado_ars`):**
   - El traslado se suma **tanto al costo del instructor (`Escalón 1–3`) como al Precio al Público** (`/f/:slug/catalogo` y tarjeta del instructor), protegiendo así el margen en artículos donde la diferencia base entre `Escalón 1` y `Público` es menor al flete (ej. `Dobok Gups Gran Marc T1`).
   - En la PWA del instructor (`Más → Stock`), el costo muestra el desglose **`Base $X + Traslado $Y`**. En el enlace público (`/f/:slug/catalogo`) el alumno ve únicamente el **precio público final** (sin desglose ni escalones internos; además se filtraron notas internas de catálogo para no exponer costos/márgenes en el link público).
   - **Sabomnim Emanuel Fernández (`master`)** siempre liquida a **Sahyonim Mariano Saez** en `Escalón 5` **sin traslado** (`miTrasladoARS = 0`), y el monto de traslado de cada artículo es **editable** por él y por **Sabonim Pablo** desde la App.
   - **Distribución precargada en D1 (65 artículos):**
     - **`+$2.000 ARS` (`29` artículos):** Doboks Gups `T1`–`T10`, Doboks especiales Danes (`Invictus`, `Canadiense`, `Canadiense Bordado`), Manual del Instructor, Enciclopedias, Escudos Mini/Potencia, Bolsas (`90/110/150 cm`), Simulador de Rotura `1"`, Protectores de Lucha (`Sparring`, `Gladiador`, `Profesional`, `Invictus`), Tibial, Cabezales y Pechera.
     - **`+$1.000 ARS` (`18` artículos):** Remera de entrenamiento, Indumentaria CHS (`Chomba`, `Remera Negra`, `Equipo Deportivo`, `Bermuda`, `Campera Canguro`, `Calza Térmica`, `Corbata`), Banderas, Cartel Lona/Adhesivo, Palmeta, Foco, Simulador de Rotura `1/2"`, Bolsos e Inguinales.
     - **`$0 ARS` (`18` artículos):** Ribetes, Cinturones, Puntas, Escudo Bordado, Parche Union ITF, Jinetas, Tarjetas de Cuotas (`x100`), Bucal, Silbato, Calco Color, Bengalas, Pin/Medalla/Traba Corbatas y `Libreta Oficial`.

3. **Precios base vigentes:**
   - Se mantienen los importes oficiales vigentes (`26/06/2026` + `Libreta Oficial` `01/11/2026`) sin aplicar inflación estimada; cuando la escuela envíe planillas nuevas, se cargan directo en la App.

---

## 2. Nuevo módulo exclusivo para Sabomnim Emanuel Fernández: `Recepción / Sahyonim`

- Acceso restringido exclusivamente a `role === 'master'` (disponible dentro de `Más → Red Global / Mendoza → Catálogo y Pedidos Red AR → Recepción / Sahyonim` y con acceso directo desde `Más → Stock → Recepción / Sahyonim`).
- **Qué resuelve:**
  - Permite registrar cada pedido recibido indicando **fecha de pedido**, **fecha de llegada**, artículos/variantes y cantidades recibidas.
  - Calcula automáticamente el total a pagar a **Sahyonim Mariano Saez** en **`Escalón 5` sin traslado**.
  - Permite marcar cada recepción como **`Pendiente`** o **`Pagado`** (con fecha de pago), copiar un resumen formal con **`usted`** para enviarle por WhatsApp a **Sahyonim Mariano Saez**, y **sumar automáticamente** las cantidades recibidas a **`Mi Stock`** (`stock_items` en D1).

---

## 3. Impacto en `gas_bot` / `gas_mendoza` y respaldo semanal (`/backup_d1`)

- **Sin cambios requeridos en Apps Script (`gas_bot` ni `gas_mendoza`):** toda la lógica de catálogo, escalones, traslado y recepciones vive en D1 (`chs-red-db`) y el Worker (`chs-red-api v1.12.0`).
- **Respaldo automático a Drive cubierto:** el endpoint `BRIDGE_EXPORT_BACKUP` inspecciona dinámicamente `sqlite_master`, por lo que la nueva tabla **`master_receipts`** y la columna **`catalog_items.traslado_ars`** ya quedan incluidas automáticamente en el backup semanal de Drive y en `/backup_d1`.
- **Invariantes preservados:** `0` PII de alumnos y `0` caja privada hacia arriba; comisión de red `$0` en Indumentaria y Libretas.
