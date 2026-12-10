---
name: release
description: Preparar merge, release y observación.
---

# release

Preparar merge, release y observación.

**Perfil de modelo** `standard`. **Fase principal** `deploy`.

Presenta fases y decisiones independientes para merge, deploy y observación. Verifica la identidad de la revisión resultante del merge y el digest desplegable. Usa el adaptador aprobado del proyecto y una estrategia de rollback ensayada.

**Entrega**. Plan y recibo por acción, SHA final, digest, resultado del smoke y decisión de rollback.

**Capacidades candidatas**. `ci.read`, `merge.apply`, `release.apply`, `release.observe`. El broker concede el subconjunto del recibo de fase. Una acción sin alcance suficiente regresa al orquestador.

Aplica las instrucciones de `AGENTS.md` y la matriz de fases de `README.md`. Devuelve las fuentes leídas, supuestos y consumo. Una nueva acción se presenta al owner como borrador.
