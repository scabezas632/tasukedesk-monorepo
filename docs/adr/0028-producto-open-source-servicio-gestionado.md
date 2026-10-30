# ADR-0028: Producto open source autohospedable; se cobra el servicio gestionado

- Estado: Aceptada
- Implementación: Parcial (el repositorio aún no tiene archivo de licencia; la licencia concreta depende de ADR-0029,
  que sigue en propuesta)
- Relacionada con: [01 Visión y alcance](../01-vision-y-alcance.md) (amplía el alcance, que sigue vigente para el primer despliegue); [ADR-0015](0015-panel-exclusivo-de-tasuke.md) y [ADR-0016](0016-api-first-y-consumidores.md) (se apoya en el carácter agnóstico y API-first)
- Fecha: 2026-10-04

## Contexto
Tasuke Desk nació como mesa de ayuda interna (ver 01). Se quiere que cualquiera pueda
usarlo y levantarlo en su propio servidor, y a futuro ofrecer una versión pagada para
quienes no quieren operar infraestructura. En el mercado, el precio por asiento y las
funciones detrás de muros de pago son las quejas principales. Los helpdesks open source
van desde todo incluido (Zammad) hasta módulos pagados (FreeScout) o una edición
enterprise propietaria (Chatwoot); Bitwarden cobra funciones mediante un archivo de
licencia.

## Decisión
El núcleo y el front (panel, widget y SDK) son libres y completos. Se cobra el servicio
gestionado: hosting, backups, actualizaciones, correo entrante y entregabilidad, app de
Slack publicada, IA gestionada y soporte. El uso interno de la empresa es el primer
despliegue.

## Consecuencias
- La instalación propia debe ser simple de levantar y operar (ADR-0031).
- La versión alojada requiere multi-tenancy (ADR-0030).
- La licencia debe definirse antes de publicar el repositorio (ADR-0029).
- El negocio depende de que operar Tasuke cueste más que pagar el servicio; riesgo aceptado.
- Amplía 01 Visión y alcance, que sigue vigente para el primer despliegue.

## Alternativas consideradas
Front pagado (el self-hosted quedaría como una API sin interfaz y casi nadie lo
adoptaría); funciones pagadas por licencia, como Bitwarden (incentiva reimplementaciones
como Vaultwarden); módulos pagados, como FreeScout; open source sin oferta comercial.
