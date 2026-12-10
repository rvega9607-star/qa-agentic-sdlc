# Workflow agéntico de QA para el SDLC

**Borrador G0 para Rubén Vega · 10 de diciembre de 2026 · decisión solicitada: arquitectura del piloto.**

Una historia conserva una cadena verificable desde su fuente hasta el build desplegado. Astra distribuye las subtareas; cada especialista propone una entrega y un manifiesto de acciones. Rubén ve qué cambiaría y decide si se aplica esa versión. Puede aprobar en una sola decisión los clics y comandos conocidos de una fase. El siguiente cambio de fase vuelve a requerir su decisión.

## Qué hay para revisar

| Pieza | Estado del borrador |
| --- | --- |
| Orquestador, 12 especialistas y perfiles de modelo | 13 tarjetas de proyecto en agents/, instrucciones comunes y configuración por proyecto |
| Plan de casos y trazabilidad | Política TypeScript, ejemplo de 2 casos + 1 E2E y criterios de cobertura |
| Autorización y transiciones | Código de referencia que verifica firma y contenido, solicita consumo atómico y deriva el próximo estado. Persistencia, identidad humana y broker de producción corresponden al piloto |
| Reportes y promoción | Conciliador TypeScript y política de paridad local/CI con verificaciones sintéticas; requieren adaptadores para recibir evidencia auténtica |
| Playwright, POM, ESLint, TypeScript, Prettier y Allure | Configuraciones y tres scripts de ejemplo en reference/. El contrato de la app es ficticio |
| GitHub Actions, CODEOWNERS y MCP | Interfaz de dispatch, plantilla de propiedad, contratos y onboarding. Para activar se requiere owner y proyecto reales, implementación del reusable protegido y aprobación específica |
| Persistencia del aprendizaje | Contrato, tarjeta del learner, conjunto de evaluación propuesto y gate de promoción |

**Alcance de G0.** Aprobar este diseño permite preparar el PR de fundación del piloto en un repositorio acordado. Abrir ese PR, conectar un MCP, explorar una aplicación y ejecutar o desplegar una revisión son acciones con sus propios recibos. El ZIP se puede inspeccionar sin instalar dependencias.

## Fases, responsables y decisiones

Cada fila pasa por borrador → revisión humana → aplicación exacta → evidencia. Si la fase es de lectura, se anticipan la fuente, los campos y el destino de la información. Cuando ya existe un resultado aprobado aguas arriba, se reutiliza su referencia y hash.

| Fase | Responsable | Qué revisa Rubén antes de aplicar | Evidencia de salida |
| --- | --- | --- | --- |
| 0 · Fundación | Orquestador Astra | Proyecto, owner, proveedores, límites de datos, herramientas y primer alcance | Configuración versionada y recibo |
| 1 · Validación | Spec validator | Fuentes, revisión, AC verificables, conflictos y preguntas | StorySnapshot con trazabilidad y resolución de ambigüedades |
| 2 · Casos | Case designer | X casos de mayor valor, E2E, cobertura previa y riesgo pendiente | Plan con 1–6 casos enfocados + exactamente 1 E2E |
| 3 · Exploración | Feature expert + manual tester | Rutas, build, usuario de prueba, clics permitidos, dataset y cleanup | Mapa de feature y ejecución manual por caso, con esperado/actual |
| 4 · Autoría | Coder | Plan de cambio y diff de TS, POM, fixtures, pruebas y documentación | Parche candidato trazado a los casos aprobados |
| 5 · Review | Reviewer independiente | Code review, doc review, hallazgos, duplicados, flakiness y privacidad | Dictamen identificable por hash del diff y disposición de cada bloqueo |
| 6 · Commit y PR | PR steward | Archivos exactos, staged diff, commit, base/head y texto del PR | Commit, SHA y PR pequeño/mediano con referencias |
| 7 · Local | Runner | SHA, build, ambiente, selección y comandos | Evidencia local atestada, cleanup y Allure |
| 8 · CI | Runner | Branch/SHA, ambiente y tests elegidos en GitHub, recibo y selección resuelta | Evidencia independiente de Actions para el candidato |
| D · Diagnóstico | Diagnostician | Causa probable y experimento acotado; decisión de reparar o escalar | Bug de producto, propuesta de parche o diagnóstico pendiente |
| 9 · Salud | Pipeline health | Correspondencia entre catálogo, resultados, Allure, datos y checks | Informe de salud y elegibilidad para ese candidato |
| 10 · Merge | Release + Rubén | HEAD final, base vigente y checks requeridos | SHA resultante del merge |
| 11 · Deploy | Release + Rubén | Nueva comprobación de paridad sobre SHA final, digest y rollback | Recibo de promoción del mismo build |
| 12 · Observación | Release | Smoke, señales del servicio y ventana de observación | Resultado del release o borrador de rollback |
| 13 · Aprendizaje | Learner | Causa, cambio sugerido, evaluación antes/después y reversión | Regla/skill propuesta; si se aprueba, nueva versión y seguimiento |

En cada bifurcación se conserva lo que pasó. Spec ambigua vuelve a aclaración. Un defecto observado del producto bloquea la historia. Un fallo del test o del runner entra a diagnóstico. Un parche regresa a autoría, review y verificación. Si el merge genera otro SHA, ambas lanes vuelven a correr sobre ese SHA antes de promoverlo. Un resultado rojo no se vuelve verde por omitir el caso.

## Modelos y especialización

| Rol | Perfil propuesto | Criterio |
| --- | --- | --- |
| Orquestador | gpt-6.2-astra, razonamiento high, sin fallback | Coordina dependencias, alcance, presupuestos y decisiones sin firmarlas |
| Coder y reviewer | Instancias independientes de gpt-6.2-astra, razonamiento max | El reviewer reconstruye la intención desde la spec y busca fallos en el diff |
| Intake, diseño, exploración, runner, salud y aprendizaje | gpt-6.2-sol, razonamiento medium por defecto | Subtareas acotadas. Si exceden su capacidad, el orquestador presenta la escalación |

El onboarding comprueba que el proveedor de la cuenta permite los IDs y opciones requeridos. Crea mapas por feature con referencias a fuente y build, y carga solo los relevantes. Un sandbox aísla permisos y estado. La precisión y el coste se verifican con un conjunto de historias y mediciones. Compara tasa de errores, tokens, retrabajo y hallazgos reales contra una línea base simple.

## Organización del paquete

| Ruta | Uso |
| --- | --- |
| AGENTS.md · agents/<rol>/SKILL.md | Reglas comunes y competencias, inputs, outputs y límites de cada especialista |
| config/project.example.json | Perfiles, owner, ambientes, MCP, suites y política de evidencia |
| src/orchestrator.ts · src/policy.ts | Dispatch autorizado, transiciones, cobertura y elegibilidad |
| src/ports.ts · src/health.ts | Contratos de entrada/extensión, mapa de la app, handoff, aprendizaje y conciliación |
| examples/ | Historia con trazabilidad e informe manual pendiente de observación |
| reference/tests/{pages,fixtures,specs}/ | POM, seed de alcance individual, cleanup y tres casos de muestra |
| reference/ · reference/workflows/ | Calidad, reporter Allure y contrato de dispatch de GitHub |
| checks/ | Verificaciones reproducibles de los invariantes del borrador |
| docs/integracion.md | Spec Kit/Jira/ADO, Teams/Slack/Playwright, permisos, expertos y submódulos |
| docs/gates.md · docs/calidad-y-release.md | Protocolo del owner, CI, triage, release y post-release |
| docs/fuentes.md | Documentación primaria y distinción entre práctica documentada y política del equipo |

## Primer piloto y criterios de aceptación

| Incremento | Resultado que merece aprobación |
| --- | --- |
| PR 1 · Fundación | Un proyecto y una feature de bajo riesgo. Registro de owner/clave, almacén transaccional, Astra, schema validado, dry run del broker y denegación demostrada de recibos caducados, duplicados o con scope alterado. |
| PR 2 · Intake y exploración | Spec Kit y una fuente de tickets de tu elección; X + E2E aprobados; cada clic relevante llega al mapa con evidencia. Una segunda fuente se cuelga del mismo contrato. |
| PR 3 · Automatización y revisión | Primera historia real con POM y datos propios; se induce fallo de test y se demuestra cleanup incluso al fallar. Reviewer independiente detecta un defecto introducido en un ejercicio controlado. |
| PR 4 · CI y resultados | Selector de branch, IDs/suite y ambiente; Allure para un run verde y otro rojo, conciliación de inventarios, y check asociado al HEAD exacto. Un manifiesto vacío y un reporte borrado deben bloquear. |
| PR 5 · Release y mejora | Paridad local/CI, rechazo de SHA cambiado, primer deploy autorizado a sandbox, smoke y ensayo de rollback. Learner demuestra en casos reservados si su primera propuesta mejora la base. |
| Expansión | Completar ADO/Jira y Slack/Teams según tenant, permisos y necesidades. Añadir otra feature o submódulo demuestra portabilidad sin modificar el núcleo. |

**Decisión pendiente.** Aprobar, pedir cambios o rechazar G0. Para preparar la fundación real se necesitan el repositorio o el nombre deseado, el login de GitHub de Rubén y una primera app/feature con ambiente de QA. Se propone dejar producción para cuando el piloto haya demostrado el camino completo.

**Verificación reproducible del núcleo.** En un directorio extraído y con Node 24.12 o superior de la rama 24, ejecuta `npm run test:policy`. Usa únicamente datos sintéticos y módulos estándar. Las integraciones, autenticación, checks nativos y E2E sobre una app necesitan sus propios gates y una ejecución en el proyecto elegido.
