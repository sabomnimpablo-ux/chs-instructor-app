---
name: frontend-design
description: >-
  Guía de diseño visual intencional y sin plantillas genéricas de IA para la PWA
  de App y futura CHS-Red. Úsala al crear o rediseñar pantallas, componentes o
  flujos web, respetando siempre la identidad oficial en identidad-chs.
---

# Frontend Design (Adaptada para App / CHS-Red)

Adaptada de `anthropics/skills/frontend-design` y alineada con `identidad-chs`.

## 1. Anclaje previo obligatorio
Antes de escribir CSS o HTML:
1. Consultar **`identidad-chs`** (`2_diseno_y_voz.md`) y `Contexto/guia_estetica_pwa.md` si el proyecto define tokens propios.
2. Armar un **mini-plan de 4 puntos**: paleta (4–6 hex), tipografía (máx. 2 familias claras), concepto de layout (alineación y jerarquía) y qué elemento único le da carácter a la pantalla.

## 2. Reglas de calidad visual (evitar "cara de IA genérica")
- **Tipografía con carácter:** cuerpo legible (< 80 caracteres/línea), evitar etiquetas ALL-CAPS decorativas arriba de cada bloque y no resaltar palabras sueltas al azar dentro de un título.
- **Estructura con sentido:** usar bordes, divisores o números (`01 / 02`) **solo** cuando representan una secuencia real o agrupan información funcional, no como adorno.
- **Animaciones sobrias:** un único momento de entrada o micro-interacciones claras ante acciones del usuario (abrir, guardar, confirmar); nada de cascadas repetitivas en cada tarjeta.
- **Micro-copy directo en UI:** botones con verbos exactos (*"Guardar alumno"*, no *"Enviar"*), mensajes de error claros sin disculpas vacías, y pantallas vacías que guíen a la acción.
- **Piso técnico obligatorio:** responsive móvil primero, foco visible por teclado, contraste accesible y revisión visual con captura tras renderizar.