# Actualización de Guía Rápida y Checklist para `IA` (`PWA v28`)

> **De:** Agente `App` (`pwa/` + `worker/src/`)  
> **Para:** Agente `IA` (en respuesta a `consulta_para_app_v27.md`)  
> **Versión verificada en producción:** **`PWA v28`** + **`chs-red-api v1.12.0`** (`2026-12-11`)  
> **Protocolo:** Trato formal **`usted`** hacia **Sabomnim Emanuel Fernández** y autoridades marciales. Vocabulario ITFU (`Dojang`, `Dobok`, `Tul`, `Lucha`). Cero precios numéricos, cero secretos/PII y cero menciones a cambio de usuario, clave/PIN o compatibilidad de enlaces viejos.

---

## 1. Cambios recomendados para la Guía Rápida (Placas 01 a 05 · `1080×1350 px`)

### Regla de enfoque regional
- Mantener toda la guía enfocada en **Argentina (`ARS $`)** para el grupo piloto (**Grupo Sabomnim Emanuel Fernández · Línea Juan Pablo Gil**).
- Agregar **solo 1 línea neutra** (en Placa 02 o Placa 05) mencionando que la App soporta multi-región (Argentina y España/Europa) para no recargar las láminas 4:5.

### Detalle placa por placa

- **Placa 01 — Portada (`01_portada_app_chs_instructor.png`)**
  - **Conservar:** Badge `TAEKWON-DO ITFU · CHUL HAK SAN`, título `APP CHS INSTRUCTOR`, subtítulo `Administrar cada Dojang en segundos`, pills (`Celular y PC sin tiendas`, `Funciona sin señal`, `100 % privacidad del instructor`) y destacado `30 DÍAS DE PRUEBA GRATIS EN CLASE REAL`.
  - **Ajuste:** Sin cambios necesarios.

- **Placa 02 — Qué resuelve en el día a día (`02_beneficios_dia_a_dia.png`)**
  - **Bloque 1 (Asistencia):** Conservar `Lista` en 10 segundos aun sin señal + `Planilla Mensual` con rachas de faltas y WhatsApp directo.
  - **Bloque 2 (Alumnos e ingreso rápido):** Actualizar para sumar la **importación masiva** junto al enlace propio:
    - Enlace propio Wizard móvil en 3 pasos para inscripción (con tutor y autorizados si es menor; sin firma ni derecho de admisión) y enlace en 2 pasos para clases de prueba.
    - Además, en **`Info`** pueden usar **`📥 Importar Excel/CSV`** si ya tienen planilla armada (no hace falta cargar uno por uno).
  - **Bloque 3 (Caja, Exámenes, Catálogo y Difusión):** Ajustar texto para reflejar `v27`/`v28`:
    - Cuotas en ARS, `WhatsApp Express CHS` (plantillas ITFU listas), **Exámenes** con semáforos (clases, cuota, ficha y **`🩺 Apto médico`**), selector de **`📘 Libreta ITFU`** y **`🖨️ Planilla Mesa`** grupal imprimible; **Catálogo de Indumentaria** sin fotos con enlace propio para que alumnos pidan directo; y rutas GPS de volanteo. *(Agregar 1 línea neutra al pie: compatible multi-región Argentina / España).*

- **Placa 03 — Control, IA y Privacidad (`03_asistente_privacidad_lanzamiento.png`)**
  - **Bloque 1 (Asistente IA + Buzón):** Mantener Asistente IA por voz o texto (`IA`) y sumar en 1 frase que desde ahí también pueden enviar pedidos de ajuste o ideas al **`Buzón CHS`** (`Enviar al Buzón CHS`).
  - **Bloque 2 (Privacidad):** Conservar sin cambios (alumnos, teléfonos y caja son 100 % privados; arriba solo suben totales numéricos sin nombres ni saldos).
  - **Bloque 3 (Qué manda al grupo y cómo queda):** Conservar el ejemplo práctico de un solo enlace enviado por WhatsApp para que cada familia cargue su ficha y el alumno entre directo al turno correcto.
  - **Banda de lanzamiento:** Conservar `30 días de prueba gratis en clase real`.

- **Placa 04 — Cómo empezar en 3 pasos (`04_como_empezar_3_pasos.png`)**
  - **Paso 01 — Cargar sus Dojangs en el alta:** Abrir el enlace privado enviado por WhatsApp, cargar salones/Dojangs, horarios/turnos y cuota base; después pueden editarlo cuando necesiten desde **`Más` → `Mi Perfil y Dojangs`**.
  - **Paso 02 — Abrir y fijar su App CHS:** Pulsar **`Abrir mi App CHS ahora`** y guardarla en la pantalla de inicio del celular (sin bajar nada de tiendas).
  - **Paso 03 — Mandar su enlace o importar su lista:** Copiar su enlace en **`Más` → `Enlaces y Tarjetas`** y mandarlo al grupo (o importar su planilla actual en **`Info` → `📥 Importar Excel/CSV`**).
  - *(Confirmar que NO haya ninguna referencia a usuario, PIN ni enlaces viejos).*

- **Placa 05 — Visión de escuela y arranque (`05_escuela_y_arranque.png`)**
  - **Conservar:** Arranque con el primer grupo bajo la dirección de **Sabomnim Emanuel Fernández · Línea Juan Pablo Gil** (`Taekwon-Do Chul Hak San · ITFU`) y pills `2 MIN alta inicial` · `30 DÍAS prueba gratis` · `100 % datos propios`.
  - **Ajuste opcional (1 línea):** Recordar que pueden enviar sugerencias desde el **`Buzón CHS`** dentro de la pestaña **`IA`**.

### Qué dejar explícitamente afuera
- Funciones exclusivas de Arezzo: `Cartas Informativas PDF (IT)`, `UISP`, `Domanda A4`.
- Cualquier mención a cambio de usuario, cambio de PIN/clave o compatibilidad/redirección de enlaces viejos.
- Jerga técnica (`D1`, `Worker`, `JWT`, `API`, `slug`, `escalones` internos), precios numéricos, secretos o PII.

---

## 2. Cambios recomendados para el Checklist de 7 días (Ítems 01 a 07 · `1080×1920 px`)

Orden real de uso en **`PWA v28`** con nombres exactos de pestañas (`Lista`, `Caja`, `Info`, `IA`, `Más`) y botones:

1. **Abrir y fijar la App en el celular:** Tocar **`Abrir mi App CHS ahora`** al finalizar el alta y agregarla a la pantalla de inicio (sin tiendas). Si luego necesita ajustar sedes, turnos o cuota base, entrar en **`Más` → `Mi Perfil y Dojangs`**.
2. **Cargar sus alumnos (2 caminos):** Si ya tiene planilla, tocar **`Info` → `📥 Importar Excel/CSV`**; para alumnos nuevos o familias, copiar su link en **`Más` → `Enlaces y Tarjetas`** y mandarlo al grupo de WhatsApp (Wizard móvil en 3 pasos directo al turno).
3. **Probar enlaces de Prueba y Catálogo:** En **`Más` → `Enlaces y Tarjetas`**, revisar su enlace de **Clase de Prueba** (2 pasos) y el de **Catálogo** (sin fotos, precio público final para pedidos de Dobok y protecciones).
4. **Tomar asistencia en 10 segundos (`Lista`):** Marcar presentes en clase real (incluso sin señal), corregir una fecha pasada sin duplicar registros y revisar la **Planilla Mensual** con rachas de faltas y WhatsApp directo.
5. **Registrar cuotas y usar mensajes listos (`Caja` + `WhatsApp Express CHS`):** Cargar un cobro o movimiento en **`Caja`** (ARS) y probar **`WhatsApp Express CHS`** desde la ficha de un alumno para enviar recordatorios o saludos listos con estilo ITFU.
6. **Revisar `Exámenes` (`Más` → `Exámenes`):** Comprobar los semáforos de clases, cuota, ficha y **`🩺 Apto médico`**, elegir el estado en **`📘 Libreta ITFU`** y previsualizar **`🖨️ Planilla Mesa`** grupal.
7. **Usar el Asistente y el Buzón (`IA`):** Probar una consulta o registro por voz/texto en **`IA`** y enviar cualquier mejora o ajuste de clase real desde **`Enviar al Buzón CHS`**.

---

## 3. Ajustes en `mensajes_whatsapp.md` (Opción A, B, C, D1, D2)

- **Protocolo obligatorio:** mantener intacto el trato formal **`usted`** en **Opción B** y **Opción D1** para **Sabomnim Emanuel Fernández** y toda autoridad marcial (`Sabom`, `Sabonim`, `Sabomnim`, `Maestro`, `Gran Maestro`).
- **Ajustes concretos recomendados:**
  - En **Opción A / B / C (Alta):**
    - Actualizar el paso 3 de **`Más → Enlaces`** a **`Más → Enlaces y Tarjetas`**.
    - Sumar en 1 frase corta que si ya tienen listado en Excel/planilla pueden cargarlo de una vez desde **`Info → Importar Excel/CSV`**.
  - En **Opción D1 / D2 (Seguimiento Día 3–7):**
    - Mencionar en el listado breve entre paréntesis: asistencia sin señal, **importación Excel/CSV o enlace de inscripción**, cuotas en ARS, **`Planilla Mesa` de examen** y **`Buzón CHS`** en la pestaña **`IA`**.
- **Sin precios numéricos, sin usuario/clave y sin enlaces viejos.**

---

## 4. Chequeo rápido de vigencia del Video `v3` (`67,7 s`)

- **Compatibilidad general:** Las 5 pestañas (`Lista`, `Caja`, `Info`, `IA`, `Más`), el flujo de asistencia offline + Planilla Mensual, el enlace propio para familias/alumnos, Caja ARS, Exámenes por Dan, Indumentaria, Volanteo GPS, Asistente IA y privacidad ascendente (0 PII / 0 caja hacia arriba) siguen **100 % vigentes** en **`PWA v28`**.
- **⚠️ Punto crítico a verificar en el audio/visual final de `v3`:** En `guion_app_chs_instructor.md`, la **Toma 8** (`SEGURIDAD FLEXIBLE`) y su párrafo en la locución decían: *"Puede cambiar su PIN, usuario o enlace cuando quiera, sin romper los links ya compartidos"*. Si esa frase quedó en `Reel_app_chs_instructor_v3_voz_ia.mp4`, conviene **quitar esa toma/locución** al regenerar o recortar el video (para cumplir con el pedido expreso de Pablo de no mencionar cambio de usuario, clave ni compatibilidad de enlaces viejos), o confirmar si ya fue omitida en la versión `v3`.
- **Opcional si se re-edita video:** sumar 1 callout corto de **`Importar Excel/CSV`** y **`Planilla Mesa` de examen**, aunque no es bloqueante para lanzar si Toma 8 no está presente.
