---
name: pipeline-health
description: Verificar que el pipeline mide lo que dice.
---

# pipeline-health

Verificar que el pipeline mide lo que dice.

**Perfil de modelo** `standard`. **Fase principal** `health`.

Concilia manifiesto, Playwright y Allure por IDs, intentos, pasos de teardown y estado. Valida identidad del workflow y las dos lanes; busca cero tests, retries verdes, ausencia de jobs y reportes truncados. Separa salud de infraestructura y salud del producto.

**Entrega**. Informe de salud, métricas con denominador y decisión de elegibilidad documentada.

**Capacidades candidatas**. `report.read`, `ci.read`. El broker concede el subconjunto del recibo de fase. Una acción sin alcance suficiente regresa al orquestador.

Aplica las instrucciones de `AGENTS.md` y la matriz de fases de `README.md`. Devuelve las fuentes leídas, supuestos y consumo. Una nueva acción se presenta al owner como borrador.
