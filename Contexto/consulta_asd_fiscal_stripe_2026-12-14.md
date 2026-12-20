# Consulta fiscal a ASD-Control — Suscripción App CHS vía Stripe (2026-12-14)

**Origen:** App · **OK de Pablo:** sí ("pero pregunta") · **Tipo:** consulta solo lectura.

## Contexto
- La App CHS Instructor cobra a instructores (Italia, España, Argentina) una suscripción de **11,17 €/mes** con Stripe (tarjeta, mensual, renovación automática).
- Pablo quiere que **11,17 € netos le lleguen a él**: si corresponde IVA, se suma aparte (precio "+ IVA").
- Pablo dice que **factura como persona física en Argentina**, pero la cuenta Stripe actual está creada con **país Italia (IT), moneda EUR**. Stripe no admite cuentas directas con sede en Argentina.

## Preguntas (respuesta breve, máx. 10 líneas)
1. ¿Quién debería ser el **emisor/vendedor** de la suscripción: Pablo persona física en Argentina (monotributo/exportación de servicios), Pablo en Italia (P.IVA / prestación ocasional) o la ASD? ¿La ASD puede cobrar esto por su fin/estatuto?
2. Según el emisor: ¿hay que **cobrar IVA** a clientes UE (Italia/España, B2C y B2B con reverse charge) y registrarse en **OSS**? ¿Y a clientes argentinos?
3. ¿Hace falta **factura electrónica SDI** (Italia) o **factura E de AFIP/ARCA** (Argentina)? ¿Alcanza el recibo/factura PDF de Stripe?
4. ¿Es compatible una **cuenta Stripe Italia** cobrando dinero que fiscalmente factura Pablo en Argentina? ¿Qué riesgo ves y qué recomendás (ej. Stripe como "merchant of record" con Managed Payments)?

**Devolver:** recomendación concreta (emisor + IVA sí/no + tipo de factura) y lo que Pablo debe hacer él mismo.
