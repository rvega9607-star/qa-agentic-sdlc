# Cómo cambia de proyecto el workflow

## Registro de un proyecto

Una instancia define su ID, owner verificado (ID numérico y login de GitHub), repositorios permitidos, fuente canónica de la historia, tenants, ambientes, orígenes, contratos para fixtures, catálogo de tests, build verificable, modelos disponibles, presupuesto y destinos de mensajes. La configuración de ejemplo arranca sin destinos, secretos ni ejecución en producción. El broker rechaza aliases desconocidos. Se propone login OAuth por persona o identidad de servicio por ambiente, con secretos en el almacén del host y permisos que puedan revocarse.

## Entrada canónica

| Fuente | Transformación propuesta | Invalida al cambiar |
| --- | --- | --- |
| Spec Kit | Lee spec.md, plan.md, tasks.md y constitution cuando existan; contratos y data-model relevantes. Extrae actores, stories, AC, casos de error y términos no resueltos. Una tarea técnica constituye evidencia de diseño. | SHA de los archivos y revisiones de contratos referenciados |
| Jira Cloud | Adaptador Rovo MCP. Descubre herramientas y campos de cada proyecto. Mapea issue key, descripción estructurada, campo configurable de AC, adjuntos permitidos y dependencias. Conserva la revisión/updated y hash del contenido normalizado. | Issue actualizado, campos o adjuntos relevantes modificados |
| Azure DevOps | Adaptador del MCP de Azure DevOps. Lee proyecto, tipo de work item, ID, rev y campos por nombre de referencia. Convierte descripción/AC HTML a texto estructurado y resuelve links habilitados. | rev nueva o cambio de relación de la que dependa la historia |
| Otra plataforma | Implementa StorySource en TypeScript. También admite un snapshot JSON firmado/consentido para un piloto offline. | change token del proveedor + hash del snapshot |

Si dos fuentes discrepan, el intake entrega ambas referencias, el fragmento afectado y una pregunta concreta. Rubén elige cuál rige y queda el recibo. El parser conserva orden y significado, filtra contenido activo y excluye comentarios y adjuntos privados salvo alcance explícito.

## Capacidad MCP y clics

| Adaptador | Capacidad por defecto en el catálogo | Límite del recibo de fase |
| --- | --- | --- |
| Playwright MCP | Abrir URL, snapshot accesible, click, fill, select, navegación y observación de tráfico saneado | Orígenes, entorno, cuenta de prueba, pasos/casos, efectos permitidos, TTL y cuotas |
| Repositorio / Spec Kit | Lectura del código de la feature y contratos | Archivos y revisión inmutable |
| Jira / ADO | Leer/escribir work items, comentarios y vínculos mediante herramientas disponibles | Proyecto, operación, IDs, campos y diff aprobado |
| Slack | Buscar contexto autorizado y preparar/publicar comunicación | Canal, destinatarios y hash del texto final. Reintentos deduplicados por recibo |
| Teams | Adaptador MCP habilitado por tenant. Si carece de envío, proponer un servidor del proyecto que exponga Microsoft Graph con permiso delegado adecuado | Tenant, chat/canal exacto, identidad y contenido. Comprobar herramientas y consentimiento en onboarding |
| GitHub | PR, checks y lectura de estado; merge/deploy vía identidad y broker diferenciados | Repo, base, head SHA, operación y política protegida |
| Runner de comandos | Ejecutar alias de instalación, calidad, Playwright, Allure y limpieza | Binario y argv tipados, working dir, red, ambiente, ownership de data, límite de tiempo y recursos |

El owner puede conceder todas las capacidades necesarias al proyecto. El broker las distribuye justo a la fase aprobada. Una aprobación de exploración puede cubrir todos los clics ordinarios y las operaciones de fixture enumeradas en ese plan. No hace falta preguntar por cada click. Si el siguiente click compra, envía un mensaje, usa una cuenta distinta o sale del dominio/efecto acordado, el propio plan queda corto y se devuelve para ampliación. La conexión de un servidor empieza con descubrimiento de tools/list, esquema, OAuth, host y prueba del permiso efectivo. Solo se habilitan capacidades realmente disponibles.

Un sandbox de navegador contiene perfil temporal, almacenamiento de sesión privado, proxy de salida por orígenes y un tenant de datos propio. Aplica la restricción también en red tras redirects. El navegador por sí solo no constituye una frontera de seguridad. Para Teams/Slack el acceso de UI es un fallback de la acción previamente delimitada cuando el tenant lo admite. El modo operativo usa un perfil de prueba distinto al del owner.

## Mapa de aplicación y expertos

Mantén un índice general de features, rutas y dependencias. Cada mapa guarda actor, entradas, rol accesible, acción, estado visible, endpoint/operación, evento, estado posterior, oráculo y fuentes por SHA. Un snapshot de DOM y un request pueden probar un efecto observable. Para afirmar que cambió una variable interna, exige referencia de código que vincule handler y mutación o instrumentación aprobada. Etiqueta lo inferido con confianza y pendiente. Cuando falta el código, documenta el comportamiento público. En el handoff conserva pretarea, datos, pasos, esperado/actual, build, locators estables, ownership y recibo de limpieza.

Crea un experto al aparecer complejidad o historial de fallos repetidos. Reutiliza mapas validados; carga primero el índice y la feature actual. Una historia simple la trabaja un solo especialista por vez. Las dependencias entre features se delegan con su contrato mínimo. Un cambio de selector no invalida toda la app: invalida los mapas dependientes y vuelve a verificarlos. Los valores por defecto de dos expertos simultáneos y dos iteraciones de diagnóstico son hipótesis del piloto. Mide tokens reales de entrada/salida, llamadas MCP, coste, errores hallados por el reviewer y duración por historia aceptada. Compara con el mismo conjunto de historias y un agente generalista; aumenta la especialización solo donde el resultado medido la justifique.

## Extensiones y submódulos

El núcleo importa interfaces. Un módulo versiona feature ID, capacidades, adaptadores y suites, y aporta fixtures y POM acotados. Activa módulos mediante config del proyecto. Los repos externos se consumen optativamente como workspaces npm o Git submodules en vendor/<feature> con commit fijo. Registra URL y SHA en la propuesta, revisa .gitmodules y cada actualización del gitlink. En CI inicializa únicamente submódulos autorizados y sus SHAs esperados. El código de módulos se ejecuta aislado, nunca en el proceso que firma y consume autorizaciones. Las contribuciones acompañan pruebas de contrato, IDs con namespace y documentación de instalación/reversión.
