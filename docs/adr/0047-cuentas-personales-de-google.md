# ADR-0047: Cuentas personales de Google

- Estado: Aceptada (2026-10-10)
- Implementación: Completa
- Modifica: [ADR-0046](0046-proveedores-de-identidad-por-organizacion.md) (§1, los tipos de proveedor; §13, el alta
  automática)
- Fecha: 2026-10-10

## Contexto
[ADR-0046](0046-proveedores-de-identidad-por-organizacion.md) ofrece tres tipos de proveedor: `BRIDGE`, `OIDC` y
`GOOGLE_WORKSPACE`. Este último exige `hd`: solo entran cuentas de un Workspace de la organización. Hay organizaciones de
una sola persona (o muy pequeñas) que trabajan con una cuenta personal de Gmail y no tienen Workspace; hoy no pueden
entrar con Google.

Además, nada impedía configurar un proveedor `OIDC` con el emisor de Google (`https://accounts.google.com`): así se
podía entrar con cualquier cuenta de Google sin la restricción de `hd`, sin que la organización lo eligiera a sabiendas.
Y el alta automática (JIT) aceptaba cualquier dominio verificado, también uno público como `gmail.com`, donde cualquiera
puede abrir una cuenta.

## Decisión
1. Un tipo nuevo, `GOOGLE`, para cuentas personales de Google, separado de `GOOGLE_WORKSPACE`. Usa el emisor de Google
   (fijo; el ID token puede decir `https://accounts.google.com` o `accounts.google.com`), no exige `hd` ni admite
   `allowedDomains`, y se autentica con secreto de cliente (Google no admite `private_key_jwt`). Se puede configurar por la
   API de administración y como entrada de `AGENT_IDENTITY_PROVIDERS` en el modo `single`.
2. El tipo genérico `OIDC` rechaza el emisor de Google en cualquier forma de escribirlo, con un error de validación que
   indica usar `GOOGLE` o `GOOGLE_WORKSPACE`. Así `hd` no se puede saltar.
3. El alta automática exige siempre `email_verified: true` y su lista de dominios no puede tener un dominio de correo
   público. El dominio guarda una lista con nombre (`PUBLIC_EMAIL_DOMAINS`: al menos `gmail.com`, `googlemail.com`,
   `outlook.com`, `hotmail.com`, `live.com`, `yahoo.com`, `icloud.com`, `proton.me`, `protonmail.com`). Vale para todos los
   tipos. Un agente con una dirección de esos dominios entra solo cuando un administrador vincula su identidad.
   Aclaración (F60): en el tipo `GOOGLE` no hay alta automática, ni siquiera con un dominio propio, porque cualquiera puede
   abrir una cuenta personal de Google con una dirección corporativa y la conserva verificada después de irse.

## Consecuencias
- Una organización sin Workspace entra con Gmail: el administrador crea el proveedor `GOOGLE` y vincula la identidad
  de cada agente (F60: el tipo `GOOGLE` no admite JIT).
- Ningún proveedor `OIDC` existente puede usar el emisor de Google; no hay datos desplegados que migrar.
- El evento `identity.identity-provider-created` puede decir `kind: GOOGLE`; la respuesta ya declaraba `kind` como
  enumeración extensible.

## Alternativas consideradas
- **Bloquear Google fuera de Workspace.** Deja fuera a las organizaciones más pequeñas, justo las que más se benefician de
  un alta sin fricción.
- **Permitir `OIDC` con el emisor de Google.** Funciona, pero borra la diferencia con `GOOGLE_WORKSPACE`: un proveedor
  configurado así deja entrar cualquier cuenta de Google sin que la organización lo vea en el tipo, y abre el camino para
  saltarse `hd`.
