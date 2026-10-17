---
# Published on the documentation site by apps/site (Starlight).
title: "Despliegue en Kubernetes (EKS, MongoDB Atlas y ALB)"
description: "Instalar Tasuke Desk en Amazon EKS con MongoDB Atlas, ALB y ACM usando el chart de Helm publicado y los secretos en AWS Secrets Manager."
slug: guias/despliegue-en-kubernetes
sidebar:
  order: 3
  label: Introducción
---

# 15 — Despliegue en Kubernetes (EKS, MongoDB Atlas y ALB)

Guía para instalar Tasuke Desk en Amazon EKS con MongoDB Atlas, un Application Load Balancer (ALB) con certificado de
ACM y los secretos en AWS Secrets Manager. Usa el chart de Helm publicado (`oci://ghcr.io/scabezas632/charts/tasuke-desk`,
el mismo que `deploy/helm/tasuke-desk`), las imágenes publicadas ([16](16-versiones-y-publicacion.md)) y los ejemplos de
Terraform de `deploy/terraform`. Es la alternativa al kit de Docker Compose de [13](13-instalacion.md) para una organización que
ya opera su propia infraestructura en AWS: mismas imágenes, mismo perfil liviano
([ADR-0031](adr/0031-perfiles-de-instalacion.md)) y una sola organización (modo `single`,
[ADR-0030](adr/0030-workspace-multi-tenant.md)). Lo que no cambia respecto de [13](13-instalacion.md) y
[14](14-operacion.md) (cliente OAuth de Google, primer administrador, migraciones de datos) se enlaza en lugar de
repetirse.

## La ruta corta

Desde [ADR-0052](adr/0052-instalacion-sin-friccion.md) la instalación vive en **un solo nombre** (`publicUrl`, por
ejemplo `https://desk.tuempresa.com`): `/v1` va a la API y el resto al panel, con un solo certificado. El chart genera
y guarda las claves de la instalación; el operador solo aporta el nombre, la cadena de conexión de MongoDB y los datos de
Google.

**Recomendado: delegar un subdominio a Route 53 una vez, y todo lo demás es automático.**

1. Con los módulos de Terraform (paso 4): `dns-zone` crea la zona del subdominio (por ejemplo `desk.tuempresa.com`) y
   da el registro NS que hay que crear **una sola vez** en el proveedor de DNS actual de `tuempresa.com`;
   `acm-certificate` emite el certificado validado por DNS en esa zona; `external-dns` crea y mantiene el registro que
   apunta al ALB.
2. Un Secret con `MONGODB_URI` y `GOOGLE_CLIENT_SECRET` (paso 3). Opcional: el módulo `atlas` crea el cluster de
   Atlas, su usuario y el acceso privado desde la VPC, y da la `MONGODB_URI` ([Atlas con Terraform](15-despliegue-en-kubernetes/03-terraform.md#atlas-con-terraform-opcional)).
3. `helm upgrade --install` con `publicUrl`, el `clientId` y el dominio de Google, el ARN del certificado e
   `ingress.externalDns.enabled: true` (pasos 5 y 6).
4. Abrir `https://desk.tuempresa.com/setup` y escribir el código de configuración del log de la API
   (`kubectl logs deploy/tasuke-desk-api -n tasuke | grep installation_setup_code`): esa persona queda como
   administradora ([13 §6](13-instalacion/04-arranque-y-verificacion.md#6-primer-administrador)).

**Sin Route 53: dos registros a mano.** El CNAME de validación que muestra ACM para el certificado y el registro del
nombre (CNAME, o alias si el DNS es Route 53) hacia el ALB. Nada más cambia.

**Plan B, sin dominio:** `publicUrl: http://localhost:3001`, `ingress.enabled: false` y `kubectl port-forward` (ver
[Sin dominio: port-forward](15-despliegue-en-kubernetes/04-valores-e-instalacion.md#sin-dominio-port-forward)).

## Contenido

1. [Qué se despliega y requisitos](15-despliegue-en-kubernetes/01-componentes-y-requisitos.md) — qué despliega el chart y qué hace falta antes de empezar.
2. [Imágenes, MongoDB Atlas y secretos](15-despliegue-en-kubernetes/02-imagenes-atlas-y-secretos.md) — los pasos 1 a 3: las imágenes, la base en MongoDB Atlas y los secretos.
3. [Terraform: bucket de adjuntos, DNS y certificado](15-despliegue-en-kubernetes/03-terraform.md) — el paso 4: la infraestructura de AWS (y, opcionalmente, de Atlas) con los ejemplos de Terraform.
4. [Valores del chart e instalación](15-despliegue-en-kubernetes/04-valores-e-instalacion.md) — los pasos 5 y 6: escribir los valores del chart e instalarlo.
5. [Primer producto, Gmail y Slack](15-despliegue-en-kubernetes/05-producto-gmail-y-slack.md) — lo que sigue a la instalación: el primer producto y las integraciones.
6. [Actualizar y volver atrás](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md) — cómo pasar a una versión nueva y cómo volver a la anterior.
7. [Respaldo, logs y salud](15-despliegue-en-kubernetes/07-operacion.md) — la operación diaria en Kubernetes: respaldo, logs, salud y límites del piloto.
8. [Solución de problemas](15-despliegue-en-kubernetes/08-solucion-de-problemas.md) — síntomas frecuentes de un despliegue en Kubernetes, su causa probable y qué hacer.
