# Protocolo del human gate

## Ejemplo de lo que recibe Rubén

**Solicitud borrador · DRAFT-17 / exploración / revisión 2**

- Aplicación y build: editor de borradores, QA, build inmutable identificado por digest.
- Entrada: spec v2, los 2 casos enfocados + 1 E2E aceptados, namespace de datos exclusivo.
- Acciones: abrir la lista y el editor; rellenar Título; hacer click en Guardar y en los enlaces del borrador; consultar el resultado; crear/borrar los registros propios de los tres casos.
- Evidencia: oráculo, actual, selector, método y ruta normalizada; capturas de fallo solo en carpeta privada local. Sin destinatarios externos.
- Límite: usuario y tenant de prueba, orígenes enumerados, tres registros, tiempo de vida y presupuesto establecidos. Se contempla el cleanup de los recursos iniciados aunque la sesión falle.
- Decisión: aprobar esta revisión, pedir cambio concreto o rechazarla. El broker muestra el contenido, firma y guarda el recibo. El orquestador sigue al recibir confirmación vinculada a esta fase.

## Ciclo de la decisión

1. **Draft.** Trabaja en área aislada sin credenciales. El manifiesto incluye proyecto, historia/revisión, fase, candidato, artefactos, aprobaciones padre, herramientas con argv/esquema, destinos, límites, owner, expiración y nonce. Los bytes exactos del artefacto y del manifiesto se conservan por SHA-256. En G0, antes de que exista Git, se aprueba el hash del paquete; al iniciar el piloto se vincula el primer commit protegido.
2. **Aprobación.** El owner se autentica en una superficie fuera del sandbox del agente. La clave privada permanece fuera del worker y del repo; una opción es firma Ed25519 en el dispositivo del owner o un servicio con autenticación fuerte. Se muestra el diff exacto que se pretende aplicar. Revocación, rechazo y vencimiento se registran explícitamente.
3. **Aplicación.** El broker carga la clave pública y el manifiesto de su almacén, reconstruye el estado esperado y verifica la decisión. Una transacción compara versión de historia, fase, decisión padre y artefacto vigente; reserva el nonce y crea el recibo. El executor verifica el digest de cada archivo/argumento en el momento de uso. La llamada lleva una clave de idempotencia o un identificador que permita reconciliar.
4. **Evidencia.** Registrar identidad efectiva, hash del plan, operación, recurso, resultado y recibo posterior en un log privado append-only. Los medios y detalles sensibles tienen referencias opacas y retención limitada. Un worker reemplazado no hereda el permiso de otra fase.
5. **Desvíos.** Al editar el draft o cambiar datos relevantes, las autorizaciones pendientes y la evidencia dependiente se invalidan. Si hubo timeout después de enviar un comando, la operación pasa a reconciliación. Consultar su estado antes de repetir. Un proceso recuperador revisa reservas huérfanas por caída del broker y las reconcilia por recibo. La expiración impide iniciar acciones nuevas; la compensación acotada a recursos ya creados se establece en el manifiesto original.
6. **Release.** Los validadores son parte del plano de control protegido, fuera de la rama candidata. Verificar recibos y resultados independientes en cada uso, incluida la revisión final del SHA. Producción solo obtiene credenciales de corta vida tras aprobar el release correspondiente.

## Pruebas mínimas del broker real para activar el piloto

Dos solicitudes concurrentes con el mismo nonce se reducen a un efecto. Una firma de otro actor se rechaza. Alterar SHA, fase, lista de casos o destino invalida la decisión. Un reinicio entre claim y finish resulta en reconciliación. Un fallo durante seed dispara compensación. Un texto incrustado en una historia que pida un click fuera de alcance se trata como dato. Una rama candidata que edite su propio workflow no obtiene acceso al entorno de release. Un cambio de política o del owner exige el procedimiento de recuperación fuera de la cuenta del agente.

El núcleo incluido demuestra firmas, comparación y dispatch contra puertos. Las pruebas sintéticas usan un store efímero. Los requisitos de almacenamiento, identidad, idempotencia del servidor y concurrencia real deben verificarse por separado en el piloto.
