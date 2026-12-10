# Fuentes primarias

Consulta del 10 de diciembre de 2026. La disponibilidad de productos, modelos, scopes y features depende del plan y del tenant. Al activar el piloto registra versiones resueltas, snapshots del tool catalog y fecha de verificación.

| Decisión | Referencia primaria |
| --- | --- |
| Validar y aclarar requisitos; relacionar spec, plan y tareas | [GitHub Spec Kit](https://github.com/github/spec-kit/blob/main/docs/quickstart.md) |
| Aislamiento, locators orientados al usuario y aserciones web-first | [Playwright Best Practices](https://playwright.dev/docs/best-practices) |
| Separar POM y teardown por fixture | [Page object models](https://playwright.dev/docs/pom) · [Fixtures](https://playwright.dev/docs/test-fixtures) |
| Planner, generator y healer como referencia de responsabilidades | [Playwright agents](https://playwright.dev/docs/test-agents) |
| Retries, failOnFlakyTests, proyectos y lista de tests | [TestConfig](https://playwright.dev/docs/api/class-testconfig) · [CLI](https://playwright.dev/docs/test-cli) |
| Reporter, resultados por ejecución y generación de Allure 3 | [Allure Playwright](https://allurereport.org/docs/playwright-configuration/) · [Generar reportes](https://allurereport.org/docs/v3/generate-report/) |
| Selección manual y contexto de eventos en Actions | [Manual dispatch](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow) · [Eventos](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows) |
| Protección de entornos, CODEOWNERS y PRs propios | [Environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) · [Code owners](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners) · [PR approvals](https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/approving-a-pull-request-with-required-reviews) |
| Pinning, permisos y check sobre el commit | [Secure use](https://docs.github.com/en/actions/reference/security/secure-use) · [Check runs](https://docs.github.com/en/rest/checks/runs) |
| Reglas con tipos y verificación de formato | [typescript-eslint](https://typescript-eslint.io/getting-started/typed-linting/) · [Prettier CLI](https://prettier.io/docs/cli) |
| Ignorar archivos, alcance del index y submódulos | [Git ignore](https://git-scm.com/docs/gitignore) · [Git submodules](https://git-scm.com/docs/gitsubmodules) |
| Catálogo de modelos y capacidades del proveedor | [Astra](https://developers.openai.com/api/docs/models/gpt-6.2-astra) · [Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol) · [Catálogo](https://developers.openai.com/api/docs/models) |
| Contextos especializados y coste de delegación | [Experiencia multiagente de Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system). Estudio sobre investigación; verificar el efecto en QA con una evaluación propia. |
| Herramientas MCP, consentimiento y control de cliente | [Especificación MCP de herramientas](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) |
| Conectores de plataforma y navegador | [Rovo MCP](https://developer.atlassian.com/cloud/rovo-mcp/) · [Azure DevOps MCP](https://github.com/microsoft/azure-devops-mcp) · [Playwright MCP](https://github.com/microsoft/playwright-mcp) |
| Canales de comunicación y disponibilidad de operaciones | [Slack MCP](https://docs.slack.dev/ai/slack-mcp-server/) · [Microsoft Teams SDK/MCP](https://learn.microsoft.com/en-us/microsoftteams/platform/teams-sdk/in-depth-guides/ai/mcp/mcp-server) · [Graph: enviar un mensaje](https://learn.microsoft.com/en-us/graph/api/chatmessage-post?view=graph-rest-1.0) |

**Políticas propias de esta propuesta.** El máximo de seis casos enfocados más un E2E, Astra obligatorio, doble verificación local y CI, aprobación humana en todas las fases y owner único provienen del encargo. Los umbrales de triage, el perfil de coste, la retención, la separación entre repositorio candidato y control y los valores de concurrencia son decisiones de diseño sometidas a G0.
