# Revisión Stripe — Planner oficial vs `worker/src/billing.js` (2026-12-14)

> Cuenta conectada: **Sandbox** (modo prueba). Guía del planner: `iguide_61VvxikYWcpcUSVit41CZruu5PQdT`.
> Productos pedidos: **Payments + Invoicing + Tax**.

## 1. Camino recomendado por Stripe (y lo que ya cumplimos)
| Decisión | Recomendación Stripe | Estado actual |
|---|---|---|
| Cobro | Checkout alojado por Stripe (redirect) | ✅ `mode=subscription` |
| Precio | Tarifa plana mensual | ✅ 11,17 €/mes (`STRIPE_PRICE_ID`) |
| Prueba | Free trial con tarjeta | ✅ `payment_method_collection=always` + `trial_period_days` |
| Autogestión | Customer Portal | ✅ `/billing_portal/sessions` |
| Pagos fallidos | Smart Retries + emails + card updater | ⚙️ Solo Dashboard (pendiente) |
| Webhooks | Firma en body crudo, dedupe, re-leer objeto fresco | ✅ firma + anti-replay 300s + `stripe_events` · ⚠️ ver G4 |
| Tax | Stripe Tax con cobro (IVA) | ❌ No implementado |
| Invoicing | Facturas automáticas de la suscripción + branding + historial en Portal | ⚙️ Las genera Stripe; falta configurar |

## 2. Brechas y mejoras (por prioridad)
- **G1 · Stripe Tax en Checkout:** agregar `automatic_tax[enabled]=true`, `billing_address_collection=required`, `customer_update[address]=auto`, `customer_update[name]=auto`, `tax_id_collection[enabled]=true` (B2B con P.IVA/NIF/CUIT). Producto con `tax_code` de servicios electrónicos (SaaS) y precio con `tax_behavior` definido (inclusive/exclusive → **decisión de Pablo**).
- **G2 · Registros fiscales (Dashboard → Tax):** dirección de sede, registro Italia + **OSS UE** si corresponde. Sin registro, Stripe Tax solo monitorea umbrales (no cobra IVA).
- **G3 · Facturación electrónica Italia (SDI):** el PDF de Stripe **no** cumple SDI. Si el emisor tiene Partita IVA, las facturas a clientes italianos deben salir por SDI (app externa tipo conector de fatturazione elettronica o export vía API). **Requiere consulta a `ASD-Control`.**
- **G4 · Eventos `customer.subscription.*`:** hoy se aplica el payload del evento; Stripe pide **re-leer la suscripción por ID** (como ya hacemos en `invoice.*`) para que un evento viejo no pise uno nuevo.
- **G5 · `billing_mode` flexible:** agregar `subscription_data[billing_mode][type]=flexible` (default recomendado para nuevas suscripciones).
- **G6 · Idioma Checkout:** `locale: 'es'` fijo → `'auto'` (instructores en IT/ES/AR).
- **G7 · Conciliación:** sumar `charge.refunded` y `credit_note.created` → registrar devolución en `subscription_payments`.
- **G8 · Idempotencia de Checkout:** doble toque crea 2 sesiones (mitigado por `ALREADY_SUBSCRIBED`); opcional `Idempotency-Key` por usuario+ventana corta.

## 3. Configuración en Dashboard (Sandbox primero) — Quién: Pablo
1. **Producto + precio** 11,17 EUR/mes (lo puede crear el agente vía MCP en Sandbox).
2. **Portal de clientes:** historial de facturas, actualizar tarjeta, cancelar al final del período, editar datos fiscales.
3. **Billing → Revenue recovery:** Smart Retries ON, emails de pago fallido ON, al agotar reintentos → `cancel` (encaja con la gracia de 7 días).
4. **Branding + emails:** logo CHS, color, envío automático de factura/recibo.
5. **Webhook** `https://chs-red-api.chs-red-api.workers.dev/webhooks/stripe` con: `checkout.session.completed`, `customer.subscription.created|updated|deleted`, `invoice.paid`, `invoice.payment_failed` (+ `charge.refunded`, `credit_note.created` si se hace G7).
6. **Secretos** (nunca en chat): `npx.cmd wrangler secret put STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` / `STRIPE_PRICE_ID`.

## 4. Alternativa a evaluar
**Managed Payments** (Stripe actúa como vendedor registrado y gestiona IVA/cumplimiento) evitaría G2/G3, si la cuenta es elegible (solo bienes digitales, país elegible). Validar con `ASD-Control` antes de decidir.

## 5. Respuesta de `ASD-Control` (2026-12-14, [ver chat](conversation://e10a9681-2e5d-42a0-ab6f-1de25dfb9d14))
- **La ASD no puede vender** la suscripción (estatuto sin fin de lucro, sin P.IVA). *Prestazione occasionale* tampoco (es un abono habitual).
- **Emisor correcto:** Pablo con **Partita IVA italiana** (ej. *Regime Forfettario*), por residencia en Arezzo. Facturar desde Argentina con cuenta Stripe IT = **alto riesgo** (fiscal + bloqueo KYC).
- **IVA (Forfettario):** sin IVA a clientes IT y AR; UE B2B reverse charge; UE B2C sin IVA extranjero hasta 10.000 €/año, después **OSS**.
- **Facturas:** el PDF de Stripe no es factura fiscal. B2B por **SdI** + autofactura `TD17` por comisiones Stripe; B2C e-commerce exento salvo pedido del cliente.
- **Merchant of Record** (Stripe Managed Payments / Paddle) resuelve el IVA ante el cliente final, pero **no exime de P.IVA**.
- **Antes de cobrar en vivo:** consulta con *commercialista* italiano (residencia fiscal, compatibilidad P.IVA con permiso y Co.Co.Co.).

**Impacto técnico:** el código queda listo; `STRIPE_AUTOMATIC_TAX` sigue apagado. Con Forfettario no se cobra IVA → `tax_behavior: exclusive` no suma nada hasta OSS. Seguir solo en **modo prueba** hasta la definición del commercialista.
