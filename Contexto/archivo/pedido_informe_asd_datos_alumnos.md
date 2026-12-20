# Pedido de Informe Oficial — `App` → `ASD-Control` (Datos Bancarios, Causales y Textos para Alumnos)

> **Regla Single Writer:** `ASD-Control` trabaja exclusivamente dentro de `C:\Users\gilme\Desktop\ASD-Control\`. Guardar el informe final dentro de `C:\Users\gilme\Desktop\ASD-Control\docs\INFORME_ASD_PARA_APP_DATOS_ALUMNOS.md` y devolver la ruta exacta a Pablo para que `App` (y `Segretaria` si se carga en `gas_bot`) puedan leerlo.
> **Privacidad y Seguridad:** No incluir PII de socios individuales, certificados médicos ni datos privados de terceros en este pedido ni en plantillas públicas. Si el informe incluye el IBAN oficial de la ASD, aclarar que `App` lo guardará detrás de sesión autenticada (nunca hardcodeado en el frontend estático público).

---

## 1. Contexto y Necesidad Real de Pablo
Pablo quiere poder enviar **directamente desde la PWA CHS Instructor** (en 1 toque por WhatsApp o copiando el bloque listo al portapapeles) los datos correctos para que alumnos y familias realicen un *bonifico* (como el caso actual de dos alumnos que necesitan transferir), sin errores de causal ni problemas fiscales/ASD posteriores.

Además, queremos aprovechar este relevamiento para dejar a 1 toque en la App **todo lo demás que `ASD-Control` considere necesario o conveniente que reciban alumnos y familias** al momento de pagar, inscribirse o consultar requisitos.

---

## 2. Qué se Solicita en el Informe

### A) Datos Bancarios y Fiscales Oficiales para Transferencias
1. **Intestatario / Ragione Sociale exacta** tal como debe copiarlo la familia en su home banking.
2. **IBAN oficial de la cuenta de `TAEKWONDO ITALIA A.S.D.`** (cuenta MPS institucional), **Banca** y **BIC/SWIFT** (por si transfieren desde banco extranjero/Revolut).
3. **Codice Fiscale** de la ASD (útil para recibos o consultas de familias), **Código de afiliación UISP** y **ID RASD** si corresponde mostrar alguno en tarjetas informativas.

### B) Catálogo Oficial de *Causali* de *Bonifico* (en italiano, listas para copiar/autocompletar)
Por favor redactar las *causali* exactas (usando placeholders claros como `[Cognome Nome Allievo]`, `[Mese/Periodo]`, `[Taglia/Articolo]`) para cada concepto:
1. **Quota associativa annuale 2026/2027 + Tesseramento UISP** (€ 30,00).
2. **Contributo corso / Abbonamento Taekwondo** (mensual, trimestral, semestral, anual y caso de 2+ hermanos/familia en un mismo *bonifico*). Confirmar qué redacción protege la **detrazione fiscale 19% (Art. 15 TUIR, menores de 5 a 18 años)**.
3. **Esame di passaggio di grado** (€ 50,00) — y aclarar cómo redactar cuando en el mismo pago se suma la Quota associativa/UISP (€ 30,00 = € 80,00 total) o si conviene pedir dos causales/dos transferencias separadas.
4. **Rimborso spese acquisto materiale sportivo (Dobok / Protezioni)** como *gruppo d'acquisto* sin margen (Art. 148 c. 4 TUIR).
5. **Stage / Gare / Eventi istituzionali** (si aplica).
6. **Lista explícita de palabras prohibidas o riesgosas** a evitar en la causal y en mensajes WhatsApp de cobro (por ausencia de Partita IVA).

### C) Mapa Obligatorio por Sede / Gimnasio (Cuándo SÍ y cuándo NO pasar el IBAN ASD)
Confirmar con precisión operativa para evitar confusiones en la App:
- En qué casos **SÍ** corresponde pasar el IBAN de `TAEKWONDO ITALIA A.S.D.` (ej. Panta Sport, socios directos, exámenes organizados por la ASD, material en *gruppo d'acquisto*).
- En qué casos **NO** corresponde pasar el IBAN de la ASD (ej. abbonamenti cobrados por `Paso Pa'Lante` o `Gold Star Gym`), para que la PWA bloquee o advierta antes de mandar el IBAN equivocado según la sede del alumno.

### D) Otros Avisos y Datos Clave que Conviene Tener a 1 Toque en la App
Relevar qué breves bloques de texto o reglas institucionales conviene incluir junto al IBAN o en **Enlaces y Tarjetas**:
1. **Aviso obligatorio post-transferencia:** envío de *contabile/ricevuta del bonifico* por WhatsApp, validez del pago trazable para **detrazione 19%**, y plazo/forma de emisión de la *ricevuta non fiscale* (`REC-2026-X`).
2. **Regla de 1ª clase / prueba (Panta Sport y nuevos socios):** encuentro de observación gratuito, práctica en el Dojang solo con tessera UISP + certificado médico (salvo exención 0–6 años) y 1ª semana bonificada.
3. **Reglas de Certificado Médico:** diferencia práctica entre *non agonistico*, *agonistico* y exención `0–6` años.
4. **Safeguarding (D.Lgs. 39/2021):** texto corto y contacto oficial de la Responsabile Safeguarding (nombre completo y e-mail dedicado) para publicar/compartir cuando corresponda.
5. **Cualquier otro dato, enlace o PDF** que `ASD-Control` detecte que falte hoy en la App para alumnos o familias.

### E) Retorno Necesario hacia `ASD-Control`
Indicar qué datos mínimos necesita `ASD-Control` cuando Pablo registre un pago por *bonifico* o en efectivo en la App/Segretaria para emitir la *ricevuta* y conciliar `Soci` / `Pagos` sin doble carga manual.
