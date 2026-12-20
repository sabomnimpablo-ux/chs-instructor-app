# Pedido Puente para `Segretaria` — Nuevo Catálogo Visual de Arezzo (`Materiale.html`)

> **Origen:** `App` · **Destino:** `Segretaria` (`c:\Users\gilme\Desktop\Segretaria\scripts\gas_bot\`)  
> **Fecha:** 2026-12-12  
> **Motivo:** Reemplazar la interfaz actual orientada a formulario por una vitrina **visual-first** móvil/escritorio, manteniendo **100 % compatible** el backend `13_Materiale.gs`, `07_WebApp.gs` y las fotos reales actuales de `07c_MaterialAssets.gs`.

---

## 1. Archivo listo para aplicar

- **Archivo fuente verificado en `App`:** [catalogo_visual_arezzo_Materiale.html](file:///C:/Users/gilme/Desktop/App/Contexto/catalogo_visual_arezzo_Materiale.html)
- **Archivo destino en `Segretaria`:** `c:\Users\gilme\Desktop\Segretaria\scripts\gas_bot\Materiale.html`

> **Sin cambios de backend ni assets requeridos ahora:**
> - **NO** hace falta tocar `13_Materiale.gs`, `07_WebApp.gs` ni `07b_BrandAssets.gs`.
> - Funciona inmediatamente con las 9 fotos actuales de `07c_MaterialAssets.gs` y, además, detecta automáticamente si `IA` agrega más adelante fotos compuestas `pack_completo` o `pack_junior` en `MATERIAL_IMAGES_MAP`.
> - Mantiene intactas las directivas Apps Script (`<?!= chsBrandCss ?>`, `<?!= chsLogoUri ?>`, `<?!= metaJson ?>`), el contrato `google.script.run.apiPublicSubmitMaterialRequest(payload)`, el formato de `dettaglioPack`, el interruptor `MATERIAL_SHOW_PRICES` y el consentimiento **Art. 13 GDPR** (sin venta ni pago online).

---

## 2. Qué cambia para los alumnos y familias

- **Vitrina visual desde el primer toque:** Cabecera compacta + filtros rápidos (`Tutti · Dobok · Pack · Singoli` + botón `📏 Taglie`) mostrando el Dobok arriba, los 2 Packs con tira visual de las 5 piezas incluidas y grilla de **2 columnas en móvil** (`3` en escritorio) para protecciones individuales.
- **Cero párrafos ni desplegables en la portada:** Al tocar un artículo se abre un *Bottom Sheet* con foto ampliable, descripción, selector de color (`Rosso` / `Blu`), chips táctiles de talle (con calculador de altura integrado en el Dobok) y opción recomendada *"Da provare in palestra"* por defecto en Packs.
- **Formulario limpio al cierre:** El resumen visual con miniaturas, datos de contacto, nota GDPR y envío a `PEDIDOS_MATERIAL` se abre en un panel dedicado al tocar la barra flotante inferior.

---

## 3. Pasos de ejecución en `Segretaria`

1. Copiar el contenido completo de `c:\Users\gilme\Desktop\App\Contexto\catalogo_visual_arezzo_Materiale.html` sobre `c:\Users\gilme\Desktop\Segretaria\scripts\gas_bot\Materiale.html`.
2. Verificar que en `Materiale.html` sigan intactos los 3 tags Apps Script (`<?!= chsBrandCss ?>`, `<?!= chsLogoUri ?>`, `<?!= metaJson ?>`) y la llamada a `.apiPublicSubmitMaterialRequest(payload)`.
3. Ejecutar en `c:\Users\gilme\Desktop\Segretaria\scripts\gas_bot\` el flujo habitual de `clasp` manteniendo fija la URL pública `/exec` vigente (`clasp push` + `clasp version` + `clasp deploy -i <DEPLOYMENT_ID>`).
4. **Prueba rápida post-despliegue en `?page=materiale`:**
   - Abrir desde celular (`390×844` o teléfono real), confirmar que cargan todas las imágenes, probar un Pack + un Dobok con `Da provare in palestra` y enviar una solicitud de prueba (luego eliminar la fila de prueba en `PEDIDOS_MATERIAL` si corresponde).
   - Confirmar que si `MATERIAL_SHOW_PRICES` está en `NO`, no aparece ningún precio en `€`.

---

## 4. Coordinación con `IA` (en paralelo o después)

Existe un pedido paralelo para `IA` en [pedido_fotos_catalogo_arezzo_para_ia.md](file:///C:/Users/gilme/Desktop/App/Contexto/pedido_fotos_catalogo_arezzo_para_ia.md) para limpiar stickers (`NEW PRODUCT` en guantes/calzari), sombras (`casco_maschera`), fondo recortado (`maschera_singola`) y opcionalmente generar composiciones fieles `pack_completo` / `pack_junior` en `07c_MaterialAssets.gs`.  
**No hay bloqueo:** este `Materiale.html` puede desplegarse **hoy mismo** y tomará automáticamente las fotos mejoradas cuando `IA` entregue su actualización para `07c_MaterialAssets.gs`.
