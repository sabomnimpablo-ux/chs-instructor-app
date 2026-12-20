# Pedido a `Segretaria` — Chat IA Multimodal + Importación Masiva en Arezzo (`gas_bot`)

> **Origen:** `App` (`PWA v36` en vivo) · **Autorización:** Pablo (`2026-12-15`)

En Red CHS y Demo ya quedó en producción el **Chat IA multimodal** (`PWA v36`), donde el botón **`📎`** permite mandar fotos (listas/fichas de alumnos o tickets/comprobantes de Caja) y planillas Excel/CSV, y la pestaña **`Info`** quedó limpia con `+ Nuevo` y `⚡ Carga rápida`.

Para habilitar exactamente esa misma experiencia en **Arezzo (`gas_bot`)** sin cambios en el frontend de la PWA (solo activando el flag de perfil cuando `gas_bot` esté listo), necesitamos evaluar e implementar en `gas_bot`:

## 1. Nuevo endpoint `PWA_AI_ANALYZE_IMAGE`
- **Request (`POST ?api=pwa`):**
  ```json
  {
    "action": "PWA_AI_ANALYZE_IMAGE",
    "token": "<sesion>",
    "reqId": "<uuid>",
    "payload": {
      "images": [{ "mimeType": "image/jpeg", "data": "<base64_sin_prefijo>" }],
      "caption": "texto opcional del usuario"
    }
  }
  ```
- **Response (`ok: true`):**
  ```json
  {
    "ok": true,
    "data": {
      "intent": "students | caja_expense | caja_fee | unknown",
      "docType": "lista | ficha | ticket | comprobante | otro",
      "reply": "Mensaje resumen en español/italiano según corresponda",
      "rows": [
        {
          "apellido": "",
          "nombre": "",
          "grado": "10° Kup (Bianca)",
          "cellulare": "",
          "dni": "",
          "dataDiNascita": "",
          "sede": "",
          "turno": "",
          "tutor": "",
          "tutorTelefono": "",
          "email": "",
          "noteFamiglia": "",
          "dudosos": ["cellulare"]
        }
      ],
      "actions": [
        { "tool": "UPDATE_CAJA", "isIncome": false, "amount": 25, "account": "efectivo", "concept": "..." },
        { "tool": "RECORD_STUDENT_FEE", "studentId": "AR-001", "studentName": "...", "amount": 50, "metodo": "Bonifico", "concept": "Cuota mensual" }
      ],
      "advertencias": []
    }
  }
  ```
- **Reglas clave:** no guardar la imagen recibida y no extraer datos médicos/sensibles (`saluteNoteMediche`).

## 2. Importación masiva y acciones en `PWA_AI_EXECUTE`
- Evaluar sumar `PWA_IMPORT_STUDENTS` en `15_PWA_API.gs` (`students: [...]`, `defaultSede`, `defaultTurno`, `skipDuplicates: true`) para cerrar el flujo de planillas/listas desde `📎` en Arezzo (con `bulkImportStudents: true` / `feedbackInbox` o habilitación explícita de `📎` para Arezzo).
- Confirmar soporte en `PWA_AI_EXECUTE` para `UPSERT_STUDENT` (con varios alumnos en un mismo array `actions`) y `RECORD_STUDENT_FEE`.

## 3. Nota de contexto
- Hoy **`⚡ Carga rápida`** en `Info` ya funciona en Arezzo sobre el `PWA_UPSERT_STUDENT` actual (sin cambios en `gas_bot`).
- Quedamos atentos a su análisis y versión de `gas_bot` cuando corresponda desplegarlo para sincronizar `pwa/js/profile.js` (`DEFAULT_AREZZO_PROFILE.features`) y `ia.js` (`canAttach`).
