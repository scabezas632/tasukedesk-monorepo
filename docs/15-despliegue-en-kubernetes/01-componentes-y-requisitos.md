---
# Published on the documentation site by apps/site (Starlight).
title: "Qué se despliega y requisitos"
description: "Lo que instala el chart de Helm en EKS y lo que necesita la cuenta de AWS antes de empezar."
slug: guias/despliegue-en-kubernetes/componentes-y-requisitos
sidebar:
  order: 3.01
---

# Qué se despliega y requisitos

Qué despliega el chart y qué hace falta antes de empezar. Forma parte de la guía de [despliegue en Kubernetes](../15-despliegue-en-kubernetes.md).

## Qué se despliega

Nombres para una release llamada `tasuke-desk`, la que usa esta guía (con otro nombre `<release>`, los recursos se
llaman `<release>-tasuke-desk-…`):

| Recurso | Para qué |
|---|---|
| Deployment `tasuke-desk-api` | La API con el rol `api` (y el despachador del outbox en el mismo proceso). **Una réplica** (ver «Escala y límites») |
| Deployment `tasuke-desk-panel` | El panel (Nuxt y su BFF). Llama a la API por su Service, dentro del cluster |
| Services `…-api` y `…-panel` | `ClusterIP`; cada uno fija el chequeo de salud del ALB de su grupo de destino (`/v1/health/ready` y `/login`) |
| Ingress `tasuke-desk` | Para el AWS Load Balancer Controller: un ALB con un nombre (`/v1` a la API, `/` al panel; o dos nombres con `hosts.*`), TLS con ACM y redirección de HTTP a HTTPS. Opcional: anotaciones de external-dns |
| Secret `tasuke-desk-generated` | Las claves de la instalación, generadas en la primera instalación y conservadas (`generatedSecrets`, ver paso 3) |
| Job `…-migrate` | Hook de Helm `pre-install,pre-upgrade`: aplica las migraciones de datos (rol `migrate`) antes de cambiar los Deployments |
| ServiceAccount `…-api` | La identidad de la API; con la anotación del rol de IAM (IRSA) para el bucket de adjuntos |
| PodDisruptionBudget | Opcional, apagado por defecto (con una réplica no aporta) |
| NetworkPolicy `…-api` | Opcional, apagada por defecto: a la API solo llegan el panel y el ALB (ver «Proxies de confianza») |

El chart **genera las claves de la instalación** (la de firma de los tokens, el secreto de las sesiones, el llavero que
sella secretos y la contraseña de la cookie del panel) y las guarda en su propio Secret. Lo que solo conoce el operador
(`MONGODB_URI`, el secreto del cliente de Google) viene de un Secret que ya existe (`api.existingSecret`), idealmente
sincronizado desde AWS Secrets Manager por el External Secrets Operator. MongoDB (Atlas), el certificado, el DNS y el
bucket quedan fuera del chart (los módulos de Terraform del paso 4 los crean).

**Un nombre público** (`publicUrl`), como en el kit de Compose ([13](../13-instalacion/01-componentes-y-requisitos.md#qué-se-instala)): el panel y, en
`/v1`, la API (el widget de los productos y sus backends la llaman en `<publicUrl>/v1`). Los dos nombres de antes
(`hosts.panel` y `hosts.api`) siguen disponibles como alternativa; no se combinan con `publicUrl`. Un nombre más, opcional
(`customerPublicUrl`), sirve a los clientes las páginas públicas: las de los certificados y las de estado
([Dirección para clientes](04-valores-e-instalacion.md#dirección-para-clientes)). Las de estado pueden tener además sus
propios dominios (`statusPublicUrls`,
[Dominios para las páginas de estado](04-valores-e-instalacion.md#dominios-para-las-páginas-de-estado)), y también los
portales de la academia (`academyPublicUrls`,
[Dominios para los portales de la academia](04-valores-e-instalacion.md#dominios-para-los-portales-de-la-academia)).

Contenedores endurecidos: usuario sin privilegios (uid 1000), sistema de archivos raíz de solo lectura con un `emptyDir`
en `/tmp`, sin capacidades (`drop: ALL`), sin escalada de privilegios y perfil seccomp `RuntimeDefault`. Ningún pod monta
el token de la API de Kubernetes.

## Requisitos

- **EKS** 1.30 o posterior, con nodos (o Fargate) en subredes privadas con salida a internet por un NAT Gateway: la
  API lee el documento de descubrimiento y las claves de Google, y los nodos descargan las imágenes.
- **AWS Load Balancer Controller** (v2.7 o posterior) instalado, con su IngressClass `alb`. Las subredes llevan las
  etiquetas que usa para ubicar el ALB: `kubernetes.io/role/elb=1` en las públicas (ALB `internet-facing`) o
  `kubernetes.io/role/internal-elb=1` en las privadas (ALB `internal`).
- **Certificado de ACM** en la región del cluster que cubra el nombre (por ejemplo `desk.tuempresa.com`) y, si va a haberlos,
  el de la dirección para clientes y los de las páginas de estado. El módulo `acm-certificate` lo crea y valida en Route 53; si
  el DNS está en otro proveedor, crear allí el CNAME de validación que muestra ACM y esperar el estado `Issued`.
- **MongoDB Atlas**: un cluster dedicado (M10 o superior) de la serie 8.x, en la misma región que EKS. Los dedicados
  admiten VPC peering y PrivateLink, y tienen respaldos continuos con restauración a un punto en el tiempo; los
  compartidos no sirven para producción.
- **AWS Secrets Manager** y el **External Secrets Operator** (o, si no se usa, crear el Secret a mano: ver paso 3).
- **Acceso a las imágenes y al chart publicados** en GHCR, por ahora privados: una cuenta de servicio de GitHub y su
  token con `read:packages` ([16](../16-versiones-y-publicacion.md#acceso-a-los-paquetes-privados)). Recomendado en EKS:
  una caché de extracción de ECR para GHCR (paso 1).
- **DNS**: un subdominio delegado a Route 53 una vez (recomendado), o dos registros a mano (la validación del
  certificado y el nombre hacia el ALB).
- Herramientas: `kubectl`, Helm 3.14 o posterior (o Helm 4), AWS CLI y, para los ejemplos, Terraform 1.6 o posterior.
- Una cuenta de administración de Google Workspace para el cliente OAuth
  ([13 §3](../13-instalacion/02-imagenes-dns-y-google.md#3-cliente-oauth-de-google-workspace)), con `<publicUrl>/auth/oidc/callback` como dirección
  de retorno.
