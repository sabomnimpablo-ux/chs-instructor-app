# Puente `App` → `Segretaria` — Endpoint Autenticado `PWA_GET_ASD_BANK_INFO` en `gas_bot`

> **Regla Single Writer:** `Segretaria` edita únicamente dentro de `C:\Users\gilme\Desktop\Segretaria\`. No modificar archivos en `Desktop\App\` ni `Desktop\ASD-Control\`.
> **Regla de Privacidad y Seguridad:** **NUNCA** hardcodear el IBAN, Codice Fiscale ni datos bancarios reales en archivos `.gs`/`.html` versionados ni en páginas públicas `doGet`. Guardarlos exclusivamente en `PropertiesService.getScriptProperties()` y servirlos solo detrás de sesión PWA autenticada (`channel: "pwa"`, `token` válido).

---

## 1. Contexto
`PWA v30` (`Desktop\App`) ya incluye el selector **"🏦 Dati Bonifico / IBAN ASD"** (en *WhatsApp Express* y en *Más → Enlaces y Tarjetas*) para que Sabonim Pablo Gil pueda enviar en 1 toque a sus alumnos el IBAN oficial de `TAEKWONDO ITALIA A.S.D.` con la *causale* exacta y protección por sede (`Paso Pa'Lante` / `Gold Star Gym` bloqueados para cuotas de curso; habilitados para `Panta Sport`, exámenes y material).

La PWA ya consulta automáticamente `PWA_GET_ASD_BANK_INFO` (con fallback transparente si el endpoint aún no existe).

---

## 2. Qué Implementar en `gas_bot` (`15_PWA_API.gs`)
1. **Leer los valores oficiales verificados** directamente desde el informe generado por `ASD-Control`:
   `C:\Users\gilme\Desktop\ASD-Control\docs\INFORME_ASD_PARA_APP_DATOS_ALUMNOS.md` (Sección A + Sección D.4).
2. **Agregar acción autenticada `PWA_GET_ASD_BANK_INFO`** dentro del router PWA protegido por token de sesión (`15_PWA_API.gs`):
   - Leer de `PropertiesService.getScriptProperties().getProperty('ASD_BANK_JSON')` (o propiedades individuales `ASD_INTESTATARIO`, `ASD_IBAN`, `ASD_BANCA`, `ASD_BIC`, `ASD_CF`, `ASD_SEDE_LEGALE`, `ASD_UISP`, `ASD_RASD`, `ASD_SAFEGUARDING_NAME`, `ASD_SAFEGUARDING_EMAIL`).
   - Responder con el contrato exacto que ya consume `pwa/js/asdBonifico.js`:
     ```json
     {
       "ok": true,
       "data": {
         "intestatario": "...",
         "iban": "...",
         "banca": "...",
         "bic": "...",
         "codiceFiscale": "...",
         "sedeLegale": "...",
         "uisp": "...",
         "rasd": "...",
         "safeguardingName": "...",
         "safeguardingEmail": "..."
       }
     }
     ```
   - Si todavía no se cargó `ASD_BANK_JSON` en `ScriptProperties`, devolver `{ ok: true, data: { iban: "" } }` (sin error 500) o error claro de configuración.
3. **Configuración segura en `ScriptProperties` (sin dejar el IBAN en código fuente):**
   - Proveer un comando de Telegram privado de Pablo o un helper temporal de inicialización sin hardcodear el IBAN en el código guardado en repo, o ejecutar la carga en `ScriptProperties` y verificar que `PWA_GET_ASD_BANK_INFO` responda con sesión válida y rechace sin token (`AUTH_EXPIRED`).
4. **Desplegar nueva versión de `gas_bot` (`v8.28`)** manteniendo el mismo Deployment ID `/exec`.
