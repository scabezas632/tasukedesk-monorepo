---
# Published on the documentation site by apps/site (Starlight).
title: "Solución de problemas"
description: "Síntomas frecuentes de una instalación con Docker Compose, su causa probable y qué hacer."
slug: guias/instalacion/solucion-de-problemas
sidebar:
  order: 1.08
---

# Solución de problemas

Síntomas frecuentes de una instalación con Docker Compose, su causa probable y qué hacer. Forma parte de la guía de [instalación autohospedada](../13-instalacion.md).

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| Cualquier síntoma, para empezar | — | `docker compose run --rm api doctor`: cada problema trae su código, su causa y qué hacer ([14](../14-operacion/05-diagnostico-y-limites.md#diagnóstico)) |
| `api` no llega a `healthy` | Configuración inválida o un valor de ejemplo sin reemplazar | `docker compose logs api`: el error de arranque nombra la variable (`Invalid environment configuration: …`), nunca el valor |
| `install.sh: this installation is already configured` | Ya existe `.env`, `api.env` o `panel.env`; el instalador no pisa una instalación | Editar esos archivos, o `./scripts/install.sh --force` (conserva las credenciales de MongoDB y los archivos de secretos) |
| `install.sh: no answer for: …` | Las respuestas por tubería se terminaron antes que las preguntas | Completar las respuestas, o `--non-interactive` con opciones y variables de entorno |
| `mongo` queda `unhealthy` después de cambiar contraseñas en `.env` | Los usuarios se crean solo con el volumen vacío: el cambio en `.env` no cambia la base | Volver al valor anterior, o cambiar la contraseña en la base con `docker compose exec mongo mongosh -u root -p` (`db.getSiblingDB("admin").changeUserPassword(…)`) y después en `.env` |
| `mongo` no arranca: `MONGO_REPLICA_SET_KEY is not set` | Falta la clave del replica set en `.env` | Generarla (paso 5) |
| Caddy no obtiene el certificado | El DNS no apunta al servidor, el puerto 80 está cerrado o se alcanzó el límite de Let's Encrypt | `docker compose logs caddy`; corregir el DNS o el firewall y `docker compose restart caddy` |
| `api` no arranca: `Invalid environment configuration: PUBLIC_URL` | `PUBLIC_URL` no es un origen `https` (o `http` en `localhost`), tiene un camino, o la API corre con `TENANCY_MODE=hosted` | Dejar solo el origen, por ejemplo `https://desk.tuempresa.com` |
| `api` no arranca: `Invalid environment configuration: CUSTOMER_PUBLIC_URL` | No es un origen `https` (o `http` en `localhost`), tiene un camino, o algo escrito después del nombre, como una barra (`it must be the origin alone, with no slash at the end`), usa el mismo nombre que `PUBLIC_URL` (`the same host as PUBLIC_URL`), o la API corre con `TENANCY_MODE=hosted` | Dejar solo el origen, con un nombre propio, por ejemplo `https://academia.tuempresa.com` ([Dirección para clientes](03-configuracion.md#dirección-para-clientes)) |
| `api` no arranca: `Invalid environment configuration: ACADEMY_PUBLIC_URLS` (y quizá tampoco Caddy) | Los mismos motivos que con `STATUS_PUBLIC_URLS`, o la lista repite la dirección para clientes (`the same host as CUSTOMER_PUBLIC_URL`) | Corregir la lista en `.env`, sin la dirección para clientes, y `docker compose up -d` ([Dominios para los portales de la academia](03-configuracion.md#dominios-para-los-portales-de-la-academia)) |
| `api` no arranca: `Invalid environment configuration: STATUS_PUBLIC_URLS` (y quizá tampoco Caddy) | Falta un espacio después de una coma (`put a space after each comma`), o la entrada que dice el error (`entry 2: …`) no es un origen o usa el nombre de otra dirección (`the same host as …`). También si la API corre con `TENANCY_MODE=hosted` | Corregir la lista en `.env` y `docker compose up -d` ([Dominios para las páginas de estado](03-configuracion.md#dominios-para-las-páginas-de-estado)) |
| La dirección para clientes dice «Esta página no existe» | Ahí responden las páginas públicas (certificados y páginas de estado). Su inicio existe solo si un portal de la academia encendido usa esa dirección | Probarla con el enlace de una página, o revisar el portal en Tasuke Dojo |
| El dominio de un portal de la academia dice «Esta página no existe» | Ningún portal encendido usa ese dominio, o la dirección tiene algo después del nombre | Encenderlo en Tasuke Dojo, en Configuración › Portal de la academia, y abrir solo el dominio |
| El portal dice «No pudimos completar el ingreso» | Algo del token que firma el producto, o la visita venció | `docker compose logs api`: `academy_portal_sign_in_failed reason=…`, y su fila en [Portal de la academia](../06-integraciones.md#portal-de-la-academia) |
| El enlace de un certificado dice «Este certificado no está disponible» | Está mal copiado, la persona lo dejó privado, el producto apagó «Certificados con enlace público» o está desactivado; la página nunca dice cuál | Revisar ese ajuste en Tasuke Dojo, en Configuración; lo otro lo decide la persona, en «Mis certificados» |
| El enlace de una página de estado dice «Esta página no está disponible» | Está mal copiado, la página está apagada, su grupo no tiene componentes o, en un dominio propio, ninguna página lo tiene; nunca dice cuál | Revisarla en Tasuke Shirase, en «Página de estado», y copiar el enlace de ahí |
| `api` no arranca: `AGENT_IDENTITY_PROVIDERS (entry N: redirectUris is required when PUBLIC_URL is not set)` | Una entrada OIDC o Google sin `redirectUris` y sin `PUBLIC_URL` | Definir `PUBLIC_URL`, o escribir `redirectUris` en la entrada |
| `api` no arranca: `Invalid environment configuration: AGENT_TOKEN_SIGNING_KEY, AGENT_TOKEN_KEY_ID` | No se corrió `scripts/init.sh` (falta `api.secrets.env`) | Correr `./scripts/init.sh` y `docker compose up -d --wait` |
| No aparece `installation_setup_code` en el log | Ya hay un administrador activo, o `BOOTSTRAP_ADMIN_*` está definido | `curl <PUBLIC_URL>/v1/installation/setup`: `CLAIMED` significa que ya se reclamó |
| «Configurar Tasuke» dice que el código no es válido | Vencido (24 horas), ya usado, mal copiado o de otro arranque cuyo código se quemó | Reiniciar la API y usar el código nuevo del log |
| «Configurar Tasuke» no ofrece ningún botón | No hay un proveedor del flujo de código (Google Workspace, Google u OIDC) | Configurar `AGENT_IDENTITY_PROVIDERS`; un proveedor puente usa `BOOTSTRAP_ADMIN_*` |
| `Pool overlaps with other one on this address space` al arrancar | La subred interna `172.30.70.0/24` choca con otra red del servidor | Definir `TASUKE_EDGE_SUBNET` en `.env` con una subred libre (por ejemplo `172.31.70.0/24`) |
| Google responde `redirect_uri_mismatch` | La dirección de retorno no coincide | La misma URI, exacta, en la consola de Google y la que usa la API: `<PUBLIC_URL>/auth/oidc/callback`, o la de `redirectUris` si la entrada la declara |
| El ingreso vuelve a `/login` con `AUTHENTICATION_FAILED` | La cuenta no es del dominio de `allowedDomains`, o no tiene agente | Revisar el dominio; la primera persona entra por «Configurar Tasuke». El motivo está en el log de la API (`oidc_sign_in_failed reason=…`) |
| `environment_identity_provider_discovery_failed` en el log | La API no pudo leer el descubrimiento de Google (sin salida a internet) | Permitir la salida HTTPS del servidor y reiniciar la API |
| `ready` responde 503 con `attachment_store_probe_failed` en el log | El almacén de adjuntos no permite escribir, leer o borrar | Dar el permiso que nombra el log al rol de la API, o corregir el bucket, la región o el `ATTACHMENT_S3_ENDPOINT` |
| El editor de artículos no ofrece subir un video | La instalación no tiene un almacén para ellos | Configurarlo ([Videos de los artículos](03-configuracion.md#videos-de-los-artículos)) |
| El editor convierte el video y termina en «No pudimos subir el video» | El bucket no deja subir desde el panel (falta la regla CORS), o al rol de la API le falta `s3:PutObject` | `docker compose run --rm api doctor`: la comprobación «Videos de artículos» dice cuál de los dos es |
| Los videos se suben, pero al agregar un audio dice «No pudimos traer el video para unirle el audio» | La regla CORS del bucket permite `PUT` y no `GET` | Agregar `GET` a la regla ([Videos de los artículos](03-configuracion.md#videos-de-los-artículos)) |
| Dojo no ofrece «Generar» los subtítulos de un video | La instalación no tiene un servicio que los escriba, o los videos no están en S3 de AWS | Configurarlo ([Subtítulos de los videos](03-configuracion.md#subtítulos-de-los-videos)) |
| La API no arranca y nombra `ARTICLE_CAPTIONS_GENERATOR` | Amazon Transcribe necesita los videos en S3 de AWS | Quitar la variable, o guardar los videos en S3 sin `ARTICLE_VIDEO_S3_ENDPOINT` |
| Un video de la academia no se reproduce en la página del producto, y sí en el panel | La CSP de esa página no permite el almacén | Agregar su dirección a `media-src` ([Videos de los artículos](03-configuracion.md#videos-de-los-artículos)) |
| El panel muestra el botón pero no responde la API | El panel usa su lista de respaldo (`NUXT_AGENT_PROVIDERS`) porque la API no contesta | `docker compose ps` y `docker compose logs api` |
