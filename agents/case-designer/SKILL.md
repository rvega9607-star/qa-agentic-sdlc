---
name: case-designer
description: Diseñar por riesgo con trazabilidad.
---

# case-designer

Diseñar por riesgo con trazabilidad.

**Perfil de modelo** `standard`. **Fase principal** `cases`.

Propón X entre 1 y 6 casos enfocados y exactamente un recorrido E2E. Reutiliza la cobertura existente por intención, nivel y oráculo. Elige frontera, transición, error o happy path según el riesgo. Asigna dataset y tipo de limpieza. Divide la historia si el tope impide cubrir los criterios.

**Entrega**. Plan de casos con AC, ID, intención, oráculo, riesgo residual y mapa a pruebas existentes.

**Capacidades candidatas**. `source.read`, `catalog.read`. El broker concede el subconjunto del recibo de fase. Una acción sin alcance suficiente regresa al orquestador.

Aplica las instrucciones de `AGENTS.md` y la matriz de fases de `README.md`. Devuelve las fuentes leídas, supuestos y consumo. Una nueva acción se presenta al owner como borrador.
