# Pedido para `Segretaria` (`gas_bot`) — Portal Único Arezzo + Fusión Segura

> **Estado:** Listo para disparar vía `intercom-agentes` tras OK explícito de Pablo. **0 PII.**

## Objetivo
Dar a Arezzo (`gas_bot`, `15_PWA_API.gs` y `07_WebApp.gs`) la misma experiencia sin fricción ya publicada en Red CHS (`v1.19.0`):

1. **Portal Único de Arezzo (`?page=portal`):**
   - Dos pestañas sin contraseñas:
     - **`Sono Nuovo`:** acceso directo a `?page=prova_form`, `?page=iscrizione_form`, horarios de sedes y botón WhatsApp.
     - **`Già mi alleno`:** valida nombre y apellido del alumno contra `ALUNNI` activos en servidor (sin distinguir tildes ni orden `Cognome Nome` / `Nome Cognome`, **devolviendo `0 PII`** — solo `{ ok: true, found: true/false, greetingName }`) y habilita enlaces con `?alumno=...` hacia `?page=materiale`, `?page=esame_form` / `?page=esame` (si hay examen abierto) e `?page=iscrizione_form` para actualizar datos.
   - Si no coincide exacto, ofrece botón directo a `?page=iscrizione_form` sin trabar al alumno.
2. **Fusión Segura en `15_PWA_API.gs` (`PWA_MERGE_STUDENTS`):**
   - Recibe `{ keepId, mergeId }`.
   - Conserva el `ID` original, grado/cinturón, sede, turno, estado de cuota/abbonamento, `certificatoMedico`, `passaportoSportivo` e historial en `PRESENZE`, `MOVIMENTI`, `ESAMI_CANDIDATI` y `ORDINI_MATERIALE` de `keepId`.
   - Actualiza datos de contacto/personales desde `mergeId` (teléfono, dirección, email, contacto de emergencia, notas) y elimina la fila duplicada `mergeId`.
   - Al confirmarse este endpoint en `gas_bot`, `App` habilitará el botón `Unisci e aggiorna` también para Arezzo (`info.js`).
