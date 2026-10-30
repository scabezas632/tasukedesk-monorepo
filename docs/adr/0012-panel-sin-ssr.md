# ADR-0012: Panel como SPA sin renderizado en el servidor

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-10-03

## Contexto
El panel (`apps/admin`) es una herramienta interna detrás del login, sin páginas públicas ni
necesidad de SEO. Los agentes lo abren y lo mantienen abierto durante la jornada. Varias
pantallas dependen del navegador (editor de workflows, dashboards con gráficos, aviso con
cuenta regresiva para deshacer un envío). El servidor de Nuxt ya existe por ser BFF
(ADR-0009, `docs/09-autenticacion.md`): maneja el login, la sesión cifrada `httpOnly` y las
rutas del servidor que llaman a la API mediante el SDK.

## Decisión
El panel se ejecuta con `ssr: false`. El servidor de Nuxt (Nitro) se mantiene solo como BFF:
rutas en `server/`, sesión y llamadas a la API a través de `@tasuke/sdk`. Un middleware de
servidor rechaza o redirige al login las solicitudes sin sesión antes de servir la aplicación.
Si en el futuro aparece una página pública, se habilita el renderizado en el servidor solo
para esa ruta con `routeRules`, con un nuevo ADR.

## Consecuencias
- Se eliminan los errores de hidratación y la necesidad de `<ClientOnly>` en componentes
  que dependen del navegador.
- La carga de datos ocurre una sola vez, en el cliente, y no hace falta reenviar cookies
  manualmente en el servidor (`useRequestFetch`).
- Menor superficie de seguridad: no hay datos serializados en el HTML ni islas de componentes.
- El primer pintado es algo más lento, lo que no es relevante para una herramienta interna.
- La sesión y los tokens siguen fuera del JavaScript del navegador, como exige el BFF.

## Alternativas consideradas
- **SSR completo:** mejor primer pintado, pero agrega hidratación, doble ejecución de la
  carga de datos y reenvío de cookies sin beneficio real detrás del login.
- **Híbrido con `routeRules` desde el inicio:** flexibilidad que hoy no se necesita; queda
  disponible para cuando exista una ruta pública.
