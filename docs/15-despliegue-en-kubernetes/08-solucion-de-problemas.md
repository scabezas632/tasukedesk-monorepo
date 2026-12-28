---
# Published on the documentation site by apps/site (Starlight).
title: "Solución de problemas"
description: "Síntomas frecuentes de un despliegue en Kubernetes, su causa probable y qué hacer."
slug: guias/despliegue-en-kubernetes/solucion-de-problemas
sidebar:
  order: 3.08
---

# Solución de problemas

Síntomas frecuentes de un despliegue en Kubernetes, su causa probable y qué hacer. Forma parte de la guía de [despliegue en Kubernetes](../15-despliegue-en-kubernetes.md).

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| Cualquier síntoma, para empezar | — | `helm test tasuke-desk -n tasuke --logs`: cada problema trae su código, su causa y qué hacer ([14](../14-operacion/05-diagnostico-y-limites.md#diagnóstico)) |
| La Ingress no tiene dirección | El controlador no encuentra subredes o no tiene permisos | `kubectl describe ingress -n tasuke` y los logs del AWS Load Balancer Controller; revisar las etiquetas de las subredes |
| El ALB responde 502 o 503 | Ningún destino sano: pods sin listos o un grupo de seguridad que no deja llegar al puerto 3000 de los pods | `kubectl get pods -n tasuke`; grupos de destino en la consola de EC2 |
| `helm` falla con `pre-install` o `pre-upgrade` | Falló el Job de migraciones | `kubectl logs job/tasuke-desk-migrate -n tasuke`; ver «Si el Job falla» |
| El Job queda en `CreateContainerConfigError` | Falta un Secret o una clave | `kubectl describe pod -n tasuke -l app.kubernetes.io/component=migrate`; crear el Secret (paso 3) |
| La API no pasa `/v1/health/ready` o el Job no conecta | Atlas no acepta la conexión | Acceso de red de Atlas (paso 2), DNS SRV desde el cluster y usuario y contraseña de `MONGODB_URI` |
| La API reinicia con `Invalid environment configuration: …` | Un valor inválido o de ejemplo | El error nombra la variable (nunca el valor); corregir el Secret o los valores |
| El certificado no aparece en el ALB | ARN de otra región, certificado sin emitir o nombres que no cubre | Estado `Issued` en ACM, misma región que el cluster, todos los nombres incluidos |
| Google responde `redirect_uri_mismatch` | La dirección de retorno no coincide | La misma URI, exacta, en la consola de Google y la que usa la API: `<publicUrl>/auth/oidc/callback`, o la de `redirectUris` |
| `helm upgrade` falla: `the Secret … with the generated keys is missing on an upgrade` | Se borró el Secret de las claves generadas | Restaurarlo del respaldo (`kubectl apply -f …`); solo a sabiendas, `generatedSecrets.createOnUpgrade=true` |
| `helm` falla: `set publicUrl … or hosts.panel and hosts.api` | Se definieron los dos modos, o ninguno | Dejar uno: `publicUrl` (recomendado) o `hosts.panel` y `hosts.api` |
| `helm` falla: `customerPublicUrl must be …` | No es un origen `https` en minúsculas, o es el nombre de la instalación | Un origen con un nombre propio, sin ruta ([Dirección para clientes](04-valores-e-instalacion.md#dirección-para-clientes)) |
| `helm` falla: `academyPublicUrls …` | Lo mismo que con `statusPublicUrls`, o la lista repite `customerPublicUrl` | Una lista de orígenes con nombres propios, sin la dirección para clientes ([Dominios para los portales de la academia](04-valores-e-instalacion.md#dominios-para-los-portales-de-la-academia)) |
| `helm` falla: `statusPublicUrls …` | No es una lista, una entrada no es un origen `https` en minúsculas, o su nombre ya está en uso (el error dice cuál) | Una lista de orígenes, cada uno con un nombre propio ([Dominios para las páginas de estado](04-valores-e-instalacion.md#dominios-para-las-páginas-de-estado)) |
| El registro DNS no aparece con external-dns | external-dns no ve la Ingress, el nombre no está en su `domain_name` o su rol no puede escribir la zona | `kubectl logs -n external-dns deploy/external-dns`; `ingress.externalDns.enabled` y la zona del módulo |
| Los pods de la API no quedan listos y el log dice `attachment_store_probe_failed` | El rol de IRSA no puede escribir, leer o borrar en `<bucket>/<prefijo>/*`, o el bucket o la región están mal | El log nombra el permiso (`permission=s3:PutObject`); revisar el rol, `serviceAccount.irsaRoleArn` y `api.attachments` |
| Todos los ingresos del panel reciben `RATE_LIMITED` a la vez | `TRUSTED_PROXIES` no cubre el panel o el ALB | `api.trustedProxies` con las subredes del ALB y las de los pods del panel |
