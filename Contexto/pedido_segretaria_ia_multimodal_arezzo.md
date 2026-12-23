# Pedido a `Segretaria` — IA Contextual Multimodal en Arezzo (`gas_bot`)

> **Origen:** `App` (`PWA v53` + `chs-red-api v1.27.0` en vivo) · **Autorización:** Pablo (`2026-12-21`)

En **`PWA v53`** (ya en vivo en `https://chs-instructor.pages.dev`) la IA pasó de estar solo en el chat a integrarse directamente con botón **`✨ IA`** en **Alumnos**, **Caja** y **Stock** (Inventario + Pedidos), además del Chat IA secundario (`✨` en barra superior).

Hoy **Arezzo** ya funciona con modo híbrido (intenta `gas_bot` y, mientras no exista, usa `chs-red-api` en modo `stateless` sin guardar nada en D1, más fallback secuencial a `PWA_UPSERT_STUDENT`). Cuando `gas_bot` implemente `PWA_AI_ANALYZE_IMAGE` de forma nativa (con la clave Gemini de Arezzo), la PWA lo usará automáticamente sin cambios en el frontend.

## 1. Endpoint `PWA_AI_ANALYZE_IMAGE`
- **Request (`POST ?api=pwa`):**
  ```json
  {
    "action": "PWA_AI_ANALYZE_IMAGE",
    "token": "<sesion>",
    "reqId": "<uuid>",
    "payload": {
      "context": "auto | alumnos | caja | stock_inventory | stock_order",
      "images": [{ "mimeType": "image/jpeg", "data": "<base64_sin_prefijo>" }],
      "text": "texto/dictado opcional cuando no hay imagen",
      "caption": "texto opcional del usuario"
    }
  }
  ```
- **Response (`ok: true`):**
  ```json
  {
    "ok": true,
    "data": {
      "intent": "students | caja_expense | caja_fee | caja_income | caja_batch | stock_inventory | stock_order | unknown",
      "docType": "lista | ficha | ticket | comprobante | remito | pedido | voice | otro",
      "reply": "Mensaje resumen breve",
      "rows": [
        {
          "apellido": "",
          "nombre": "",
          "grado": "10° Gup (Blanco)",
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
      "items": [],
      "actions": [],
      "advertencias": []
    }
  }
  ```
- **Forma de `items[]` según `context`:**
  - `caja`: `{ "kind": "gasto|ingreso|cuota", "amount": 25, "account": "Efectivo", "metodo": "Contanti", "concept": "...", "studentId": "", "studentName": "", "notes": "", "dudosos": [] }`
  - `stock_inventory`: `{ "articulo": "Dobok ITFU 160", "categoria": "Dobok", "precio": 58, "disponible": 2, "inArrivo": 0, "asignadoNota": "", "dudosos": [] }`
  - `stock_order`: `{ "allievo": "Rossi Lorenzo", "resumen": "Dobok ITFU 150 cm", "sede": "", "telefono": "", "quotaIndicativa": 58, "dudosos": [] }`
- **Reglas clave:** no guardar la imagen recibida y no extraer datos médicos/sensibles (`saluteNoteMediche`).

## 2. Opcional: `PWA_IMPORT_STUDENTS`
- `PWA v53` ya hace fallback automático y secuencial a `PWA_UPSERT_STUDENT` en Arezzo, por lo que `PWA_IMPORT_STUDENTS` en `15_PWA_API.gs` queda como optimización opcional.
