# Plan Aprobado — Suscripción App CHS (`11,17 €/mes` con Stripe + Respaldo Manual)

> **Estado:** ✅ Implementado y desplegado (`2026-12-13`): `chs-red-api v1.13.0` (migración `0011` aplicada en D1 remoto) + `PWA v31`. El respaldo manual ya funciona; **Stripe queda inactivo hasta que Pablo cargue los 3 secretos** (ver §3). Mientras falten, la App muestra *"El pago con tarjeta se habilitará muy pronto"* y el webhook responde `503`.
> **Alcance implementado:** `worker/src/billing.js` (nuevo), `auth.js`, `handlers.js`, `index.js`, `publicPages.js`, `bridge.js`, `worker/migrations/0011_stripe_subscriptions.sql`, `pwa/js/app.js`, `pwa/js/views/mendoza.js`, `pwa/js/mockData.js`, `pwa/sw.js`, `.agents/hooks/secret_rules.mjs`.
> **Decisión a confirmar por Pablo:** `tomas_martini` (Dirección de Línea) deja de estar auto-exento y queda en prueba hasta `2027-01-09`; si debe seguir exento, marcar **Cortesía** desde su ficha.

---

## 1. Modelo comercial aprobado (`11,17 €/mes` EUR · plan `red_chs_1117`)

1. **Días 1 a 7 (Prueba express sin tarjeta):**
   - El alta de instructor (`/f/:slug/alta_instructor` o desde panel) pide únicamente datos de ficha, Dojangs y turnos (sin tarjeta ni pasarela).
   - La cuenta nace **100 % activa** durante **7 días** (`subscription_status = 'trial'`, `paid_until = date('now', '+7 days')`, `trial_used = 0`).
   - En los últimos **2 días** de esta prueba express se muestra un aviso amable para activar el mes gratis con tarjeta.

2. **Día 8 (Activación del mes gratis de 30 días con tarjeta):**
   - Al vencer los 7 días sin tarjeta pasa directo a estado **`trial_card_required`** (modo solo lectura, 0 pérdida de alumnos/caja, formularios públicos pausados con mensaje amable sin jerga interna, **sin** 7 días de gracia gratis adicionales sin tarjeta).
   - CTA principal en **Ajustes → Mi Suscripción**: *"Activar mis 30 días gratis con tarjeta (11,17 €/mes desde el día 31)"*.
   - Si el instructor carga su tarjeta **antes** del día 8, conserva los días restantes sumados (`trial_period_days = Math.min(37, 30 + remainingExpressDays)`).

3. **Días 8 a 37 (Mes gratis Stripe, `trial_used = 1`) → Día 31 del mes gratis:**
   - Stripe Checkout (`mode=subscription`, `payment_method_collection=always`, `allow_promotion_codes=true`) guarda la tarjeta y activa los **30 días gratis**.
   - El **día 31** del mes gratis Stripe cobra automáticamente la primera cuota de **`11,17 €/mes`**.
   - `trial_used = 1` impide obtener un segundo mes gratis si el instructor cancela y vuelve más adelante.

4. **Gracia de 7 días y modo solo lectura:**
   - Los **7 días de gracia** (`grace` / `past_due`) aplican únicamente sobre suscripciones ya activas con tarjeta en Stripe o acreditadas manualmente (`active`), para no cortar la app en medio de una clase por un fallo puntual de cobro.
   - Si transcurren los 7 días sin regularizar el pago, la cuenta pasa a `suspended` (solo lectura, sin pérdida de datos; puede reactivarse en cualquier momento desde **Mi Suscripción**).

5. **Quién paga y quién queda exento (`Cortesía`):**
   - Pagan todos los instructores y **todos los nuevos `director_line`** (eliminar auto-exento `|| role === 'director_line'` en `computeSubscriptionState` de `worker/src/auth.js`).
   - Quedan exentos únicamente: **Sabomnim Emanuel Fernández** (`role === 'master'`), **Pablo** (`id === 'pablo'`, `billing_exempt = 1`) y las cuentas marcadas explícitamente con `Cortesía`.

6. **Permisos de gestión (`canManageBilling`):**
   - Restringir `adminUpdateSubscription`, `saveBillingInstructions`, botón `Datos de cobro`, `+30d`, `Cortesía` y `Suspender` exclusivamente a `isBillingAdmin(user)` (`user.role === 'master' || user.id === 'pablo'`).
   - Los `director_line` pagadores mantienen la vista de estado de su línea en solo lectura (0 datos de tarjeta, 0 caja), sin poder otorgar días gratis ni cortesías.
   - El respaldo manual (`superiorBilling` para transferencias / WhatsApp) lee prioritariamente las instrucciones de `pablo`.

---

## 2. Arquitectura y archivos a modificar al implementar

### Base de datos D1 (`worker/migrations/`)
- **`worker/migrations/0011_stripe_subscriptions.sql`** *(nuevo)*:
  - Añadir a `users`: `stripe_customer_id`, `stripe_subscription_id`, `stripe_status`, `stripe_cancel_at_period_end`, `trial_used`.
  - Índices sobre `stripe_customer_id` y `stripe_subscription_id`.
  - Tabla `stripe_events` para deduplicación idempotente de webhooks (`event_id` PK).
  - Tabla `subscription_payments` para auditoría de cobros (`source` `'stripe' | 'manual'`, `amount_cents = 1117`, `currency = 'EUR'`, `period_end`, `external_ref`, `note`).
  - `UPDATE` explícito que asegura `billing_exempt = 1`, `subscription_status = 'active'`, `plan_code = 'exempt'` para `role = 'master'` o `id = 'pablo'`, sin bloquear cuentas activas/beta existentes.

### Backend Worker (`worker/src/`)
- **`worker/src/billing.js`** *(nuevo, 0 dependencias externas, `fetch` + Web Crypto `crypto.subtle` HMAC-SHA256)*:
  - Constantes: `SUBSCRIPTION_PRICE_CENTS = 1117`, `SUBSCRIPTION_PRICE_LABEL = '11,17 €/mes'`, `SUBSCRIPTION_TRIAL_DAYS = 30`, `EXPRESS_TRIAL_DAYS = 7`, `PLAN_CODE_DEFAULT = 'red_chs_1117'`.
  - `isStripeConfigured(env)` validando `env.STRIPE_SECRET_KEY` y `env.STRIPE_PRICE_ID`.
  - `verifyStripeSignature(rawBody, sigHeader, secret)` con ventana anti-replay de `300s` y comparación en tiempo constante (`timingSafeEqualHex`).
  - `ensureStripeCustomer(db, env, user)` (crea o reutiliza Customer en Stripe con `metadata[user_id]`).
  - `createCheckoutSessionForUser(db, env, user, options)` (`mode=subscription`, `payment_method_collection=always`, `allow_promotion_codes=true`, `trial_period_days` calculado según `trial_used` y días restantes de la prueba express).
  - `createPortalSessionForUser(db, env, user)` para gestionar tarjeta, facturas y cancelación al final del período.
  - `syncCheckoutSessionStatus(db, env, user, sessionId)` para reflejar el alta de inmediato al regresar desde Stripe.
  - `handleStripeWebhook(request, env)` atendiendo `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid` e `invoice.payment_failed`.
- **`worker/src/auth.js`**:
  - `isBillingAdmin(user)` (`role === 'master' || id === 'pablo'`).
  - Corregir `computeSubscriptionState(user)` quitando auto-exento a `director_line`, añadiendo `trial_card_required` (sin gracia gratis tras los 7 días sin tarjeta), `past_due` con gracia de 7 días y campos seguros (`priceEur: 11.17`, `priceLabel: '11,17 €/mes'`, `trialEligible`, `hasStripeCustomer`, `hasStripeSubscription`, `stripeStatus`, `cancelAtPeriodEnd`).
  - En `buildUserProfile(db, user, env)`: añadir `subscription.stripeEnabled`, prioridad de `superiorBilling` desde `pablo` y `features.canManageBilling`.
- **`worker/src/index.js`**:
  - Interceptar `POST /webhooks/stripe` antes del `JSON.parse` general para validar firma sobre `rawBody`.
  - Pasar `env` a `handlePublicPagePost`, `handleLogin` y `getProfileFresh`.
  - Registrar fuera de `TENANT_WRITE_ACTIONS`: `PWA_BILLING_CREATE_CHECKOUT`, `PWA_BILLING_CREATE_PORTAL`, `PWA_BILLING_SYNC_SESSION`.
  - Mensaje específico si `status === 'trial_card_required'` vs `suspended`.
  - Bump de versión a `'1.13.0'`.
- **`worker/src/handlers.js`**:
  - Restringir `adminUpdateSubscription` y `saveBillingInstructions` a `isBillingAdmin(user)`.
  - Registrar acreditaciones manuales `+30d` en `subscription_payments` (`source = 'manual'`).
  - `adminCreateInstructor`: crear nuevos instructores con 7 días sin tarjeta (`subscription_status = 'trial'`, `paid_until = date('now', '+7 days')`, `trial_used = 0`, `plan_code = 'red_chs_1117'`) y soportar `billingExempt: true` solo si llama `isBillingAdmin(user)`.
  - Exponer `canManageBilling` en `getMendozaNetworkData` y `getRedGlobalData`.
- **`worker/src/publicPages.js`**:
  - En `renderInstructorOnboardingPage`: mostrar texto claro y sin jerga interna (Regla #10): *"7 días gratis para empezar solo con tus datos, luego 30 días gratis activando tarjeta y 11,17 €/mes desde el día 31 (cancelable en cualquier momento)."*
  - En `POST /f/:slug/alta_instructor` (`mode === 'register'`): crear cuenta con 7 días sin tarjeta (`paid_until = date('now', '+7 days')`, `trial_used = 0`, `plan_code = 'red_chs_1117'`) y devolver enlace directo a la PWA lista para usar.
  - En páginas públicas de alumnos pausadas por `trial_card_required` o `suspended`, mantener mensaje neutral sin mencionar cobros ni detalles internos.
- **`worker/src/bridge.js`**:
  - Añadir `'stripe_events'` a `BACKUP_EXCLUDED_TABLES`, manteniendo respaldada `subscription_payments` en el backup semanal a Drive.
- **`worker/package.json`**:
  - Subir `"version"` a `"1.13.0"`.

### Frontend PWA (`pwa/`) y Guardarraíles (`.agents/`)
- **`pwa/js/app.js`**:
  - Bump `PWA_VERSION = 'v29'` y `BACKEND_VERSION = 'gas_bot v8.22 / Red CHS D1 v1.13.0'`.
  - Detectar retorno `?billing=success&session_id=...`, `?billing=cancel` y `?billing=portal_return`, ejecutar `PWA_BILLING_SYNC_SESSION` / `PWA_GET_PROFILE`, actualizar sesión y limpiar URL con `history.replaceState`.
  - Actualizar banner superior (`needsSubBanner`) para `trial` express (últimos 2 días), `trial_card_required` (alerta destacada con botón **"Activar 30d gratis"**), `past_due`, `grace` y `suspended`.
  - Rediseñar `openSubscriptionModal()` con plan **`Red CHS · 11,17 €/mes`**, botón Stripe principal contextual (Checkout con 30 días gratis o Portal del Cliente) y sección plegable `<details>` de respaldo manual por transferencia / WhatsApp.
- **`pwa/js/views/mendoza.js`**:
  - Mostrar `Datos de cobro`, botón `+30d`, panel de suscripción en ficha y casilla `Alta con Cortesía` solo cuando `canManageBilling === true`.
  - Mostrar badge/origen claro (`Stripe automático`, `Prueba 7d`, `Falta tarjeta`, `Pago fallido`, `Cancelación programada`, `Manual` o `Cortesía`).
- **`pwa/js/mockData.js`**:
  - Simular `PWA_BILLING_CREATE_CHECKOUT`, `PWA_BILLING_CREATE_PORTAL` y `PWA_BILLING_SYNC_SESSION` en Modo Demo.
- **`pwa/sw.js`**:
  - Incrementar `CACHE_NAME = 'chs-instructor-pwa-v29'`.
- **`.agents/hooks/secret_rules.mjs`**:
  - Agregar regla detectora de claves Stripe (`sk_live_`, `sk_test_`, `rk_live_`, `whsec_`).

---

## 3. Pasos manuales de Pablo (primero en Stripe Test Mode)

| Quién | Dónde toca | Qué hace / pega |
|---|---|---|
| Pablo | Stripe Dashboard (**Modo de prueba**) → **Productos** | Crear `App CHS Instructor — Red CHS` con precio recurrente **`11,17 EUR` / mes** y copiar el ID (`<STRIPE_PRICE_ID>`). |
| Pablo | Stripe Dashboard → **Configuración → Portal de clientes** | Activar actualización de tarjeta, descarga de facturas y cancelación al final del período. |
| Pablo | Stripe Dashboard → **Desarrolladores → Webhooks** | Apuntar a `https://chs-red-api.chs-red-api.workers.dev/webhooks/stripe` con eventos `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed` y copiar `<STRIPE_WEBHOOK_SECRET>`. |
| Pablo | Terminal PowerShell en `c:\Users\gilme\Desktop\App\worker` | Cargar secretos con `npx.cmd wrangler secret put STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` y `STRIPE_PRICE_ID`. |
| Pablo + Contador | Antes de pasar a **Live Mode** | Confirmar encuadre fiscal en Italia/UE (actividad SaaS fuera de la cuota asociativa ASD) y si corresponde activar Stripe Tax / facturación electrónica. |

---

## 4. Verificación planificada al ejecutar

1. `node .agents/skills/pwa-qa-release/scripts/verify_pwa.mjs` (sintaxis JS `pwa/` + `worker/src/`, `APP_SHELL`, versiones sincronizadas y 0 secretos).
2. Tests unitarios locales en `scratch/` para firma HMAC `verifyStripeSignature` y transiciones de `computeSubscriptionState`.
3. Migración `0011`, despliegue de Worker (`v1.13.0`) y Pages (`v29`).
4. E2E en **Stripe Test Mode** (tarjeta de prueba `4242...`):
   - Alta nueva → 7 días activos sin tarjeta (`trial_used = 0`).
   - Simulación de día 8 → bloqueo `trial_card_required` (sin 7d extra gratis) y pausa de formularios públicos.
   - Activación Checkout → paso a 30 días gratis (`trial_used = 1`) y cobro simulado día 31 / renovación / fallo de tarjeta + gracia 7d / cancelación sin segunda prueba gratis.
   - Verificación `403 FORBIDDEN` para un `director_line` pagador al intentar otorgar cortesía o `+30d`.
   - Limpieza de registros de prueba en D1 remoto con `--file=`.
5. QA móvil (`390×844`) con subagente `browser` (`0` errores de consola y `0` overflow horizontal).
