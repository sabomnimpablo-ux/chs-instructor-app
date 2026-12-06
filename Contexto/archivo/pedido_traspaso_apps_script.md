# Pedido de Relevamiento Técnico — Traspaso de Apps Script a App de Instructor

## Contexto y objetivo
Pablo necesita gestionar su actividad diaria como instructor desde el celular, con foco inicial en **Asistencia**, **Caja** e **Información**.
Se evaluará montar la app en **AppSheet** sobre el Google Sheet actual (manteniendo Apps Script en segundo plano para automatizaciones) o en una **PWA** si la lógica existente ya lo justifica. Por el momento la app será de uso exclusivo para Pablo; los alumnos seguirán respondiendo formularios y más adelante se evaluará abrirles vistas/accesos sin forzar descargas.

**Entregable esperado:** Generá un informe completo y estructurado en:
`c:\Users\gilme\Desktop\App\Contexto\relevamiento_apps_script.md`

---

## Regla de privacidad y seguridad (obligatoria)
- Incluí **únicamente esquemas, estructuras, nombres de pestañas, encabezados de columnas, funciones y lógica de negocio**.
- **NO** vuelques datos personales reales de alumnos o familias (nombres reales, DNI, teléfonos, correos, direcciones, pagos reales).
- **NO** incluyas claves API, tokens, IDs secretos ni credenciales. Si necesitás referenciar una integración, indicá solo el nombre del servicio o variable.

---

## Secciones requeridas en `relevamiento_apps_script.md`

### 1. Mapa del proyecto
- Ruta local exacta del proyecto en disco (y si usa `clasp` o Git, indicarlo).
- Listado de todos los archivos (`.gs`, `.html`, `appsscript.json`, etc.) con un resumen de **1 línea** de qué hace cada uno.

### 2. Estructura del Google Sheet
Para cada pestaña del libro de cálculo, detallar:
- **Nombre exacto de la pestaña**.
- **Encabezados de columnas (fila 1)** en orden.
- **Tipo de dato** por columna (texto, número, moneda, fecha, booleano, lista/desplegable, fórmula, etc.).
- **Origen del valor**: qué columnas se calculan con fórmulas de Google Sheets (incluir la fórmula genérica o lógica), cuáles escribe/actualiza Apps Script y cuáles se cargan a mano o por formulario.
- **Clave única / ID**: qué columna funciona como identificador único de fila (para definir relaciones `Ref` en AppSheet).

### 3. Flujos de los 3 módulos clave
Explicar paso a paso cómo operan hoy:
1. **Asistencia:** qué pestañas lee/escribe, cómo identifica clase/fecha/alumno, qué estados maneja y qué cálculos dispara.
2. **Caja / Cuotas:** qué pestañas lee/escribe, cómo registra ingresos/egresos o pagos de cuotas, categorías, medios de pago, balances y estados de deuda.
3. **Información / Ficha de alumno:** qué datos consulta Pablo rápido (estado de cuota, graduación/cinturón, apto médico, contacto de emergencia, observaciones, etc.) y desde qué pestañas salen.

### 4. Formularios y automatizaciones actuales
- Listado de **formularios** que completan hoy los alumnos/padres, qué campos piden y en qué pestaña impactan.
- **Triggers activos** (`onEdit`, `onFormSubmit`, triggers por tiempo, `doGet`/`doPost` WebApp).
- **Integraciones externas** que conviene conservar en Apps Script (Gmail, Drive, generación de PDF, tarjetas digitales WebApp, Telegram, WhatsApp links, Calendar, etc.).

### 5. Restricciones, reglas críticas y dolores actuales
- Qué tareas resultan hoy lentas, incómodas o propensas a error en el uso diario.
- Reglas de negocio que **no se deben romper** (ej.: no borrar filas históricas, rangos protegidos, formatos obligatorios de fecha/moneda, validaciones de datos, permisos de ejecución).
