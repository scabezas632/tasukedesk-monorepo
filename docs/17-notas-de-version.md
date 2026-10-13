---
# Published on the documentation site by apps/site (Starlight).
title: "Notas de versión"
description: "Qué trae cada versión de Tasuke Desk, cómo actualizar y qué publica cada una."
slug: guias/notas-de-version
sidebar:
  order: 5
---

# Notas de versión

Cada versión se publica con un tag `vX.Y.Z` (ver [Versiones y publicación](16-versiones-y-publicacion.md)). Mientras
Tasuke Desk esté en `0.x`, una versión menor puede traer cambios que rompen; se indica siempre en su sección.

## 0.1.0 — 2026-10-13

Primera versión instalable, pensada para el **piloto en instalación propia**: una organización, correo como primer
canal y el panel como espacio de trabajo completo.

### Qué trae

**Canal de correo (Gmail / Google Workspace)**

- Conexión de la casilla de soporte existente desde el panel (Organización › Casillas de correo), con el
  consentimiento OAuth de la propia casilla. Tasuke solo accede a esa casilla.
- Lectura cada 15 segundos, sin exponer nada a internet. Se ignoran el spam (según Gmail), los correos automáticos y
  los que envía la propia casilla. Un correo dirigido a dos casillas crea un solo ticket.
- Hilos por `Message-ID`, `In-Reply-To` y `References`; un remitente solo se suma a un ticket existente si está
  verificado (SPF o DKIM alineado) y ya participa. El asunto nunca se usa para unir correos.
- Modo **solo lectura** por casilla, para probar Tasuke junto a otro sistema de soporte sin enviar nada a los clientes.
- Los correos que no se pueden procesar se apartan con la etiqueta `Tasuke/Error`; una caída momentánea nunca manda
  correos a cuarentena.

**Respuestas al cliente**

- Respuesta con ventana para deshacer (configurable por producto), reintentos y reenvío si falla.
- Nombre del remitente configurable (agente + producto, o solo producto) y firma con campos del agente y del producto.
- Acuse de recibo configurable por producto (apagado por defecto) y aviso fijo para correos a tickets descartados como
  «no es soporte».

**Adjuntos**

- Entrada y salida de adjuntos en GridFS (instalación en un servidor) o S3 (con IRSA en EKS), con límites, validación
  del tipo por contenido y descarga solo con permisos.

**Triage**

- Bandeja de triage para todo agente con al menos un equipo: notas, descarte y asignación de producto.

**Instalación y operación**

- Imágenes de la API y del panel (amd64 y arm64), chart de Helm para Kubernetes y kit de Docker Compose con instalador
  interactivo.
- Una sola dirección pública (`PUBLIC_URL`), secretos generados automáticamente y primer administrador con un código de
  un solo uso que aparece en el log.
- Diagnóstico (`doctor`, también como `helm test`), página «Instalación» en el panel y guía «Primeros pasos».
- Migraciones de datos al arrancar o como paso aparte (`migrate`), y backups verificables con manifiesto.
- Módulos de Terraform opcionales: bucket de S3 con IRSA, DNS y certificado automáticos, y MongoDB Atlas.

### Cómo instalar

- Kubernetes (EKS): [Despliegue en Kubernetes](15-despliegue-en-kubernetes.md).
- Un servidor con Docker Compose: [Instalación](13-instalacion.md).

Las imágenes y el chart son **privados** mientras no se decida la licencia: descargarlos necesita acceso al repositorio
(ver [Versiones y publicación](16-versiones-y-publicacion.md)).

### Migraciones de datos

- `2026-10-11-001-directory-baseline` y `2026-10-11-002-organization-baseline`: marcan el esquema inicial; no cambian
  datos. A partir de esta versión, la API se niega a arrancar si encuentra migraciones de una versión más nueva.

### Cambios que rompen

Ninguno: es la primera versión.

### Limitaciones conocidas

- Gmail es el único proveedor de correo (IMAP/SMTP queda para más adelante); el manejo de rebotes no está.
- El widget todavía no muestra adjuntos.
- Hay comportamientos de Gmail real que se validan en el piloto: que conserve el `Message-ID` de las respuestas y el
  formato de `Authentication-Results`.
- Sin métricas todavía: la observación es por logs y por el diagnóstico.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.1.0` (`sha256:6d8e065985105d712613be35593d8b4317fac2d46295b297320ca4e1a54e840c`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.1.0` (`sha256:37a8c5567605f5bb76b5907d509e2f5a8ed50987f4f740b7e37adcd8afc7db8b`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.1.0` (`sha256:71b222b1365a2a25ed8cba3e11bb22436272c751098d847fddd096f82a3d0641`) |
