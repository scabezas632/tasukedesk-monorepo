# ADR-0189: De un artículo a la pantalla que explica

- Estado: Aceptada (2026-12-31)
- Implementación: Completa
- Fecha: 2026-12-31
- Decidido por el dueño del producto, 2026-12-31, al aprobar el rediseño del portal
- Modifica a: [ADR-0170](0170-academia-para-clientes.md) (§1: un artículo puede llevar además la pantalla que explica)
- Relacionada con: [ADR-0186](0186-portal-sin-columna-lateral.md) (el rediseño del portal),
  [ADR-0176](0176-portal-de-la-academia.md) (el portal es un sitio aparte del producto) y
  [ADR-0172](0172-articulos-en-varios-idiomas.md) (cada idioma tiene su contenido)

**En resumen:** quien termina de leer cómo se hace algo tiene un botón que abre, en otra pestaña, la pantalla donde se hace.

## Contexto

El portal está fuera del producto. Quien aprende ahí a subir un documento tiene que volver al sistema y encontrar la pantalla por su
cuenta. Un enlace dentro del texto no alcanza: cada autor lo pone en un lugar distinto, y puede quedar en medio de los pasos.

## Decisión

- **Un artículo puede llevar una pantalla (`screen`):** su nombre y su dirección. Es opcional.
- **Es de cada idioma,** como el título. Una traducción que no tiene la suya no muestra ninguna: el nombre va escrito en un botón.
- **Es parte del contenido.** Se guarda en el borrador, los clientes la ven al publicar y queda en cada versión.
- **El cliente la ve en el portal,** en una tarjeta con el título «Hazlo ahora» y el botón «Abrir {nombre}».
  - Va después del texto, o a su lado cuando hay un video y espacio.
  - Abre otra pestaña y lo dice. La lección queda donde estaba, y no se da por leída.
- **Las frases de la tarjeta son fijas.** El autor escribe solo el nombre y la dirección.
- **Dentro de un producto no se muestra.** Ahí el cliente ya está en el sistema, y otra pestaña lo sacaría de donde estaba.

## Límites

| Dato | Regla |
|---|---|
| Nombre | Una línea de hasta 40 caracteres |
| Dirección | `https`, hasta 500 caracteres, sin usuario ni contraseña |

- Van los dos o ninguno.
- La dirección es la misma para todos los clientes, así que no puede llevar datos de una cuenta. El editor lo dice al lado del campo.

## Consecuencias

- Tasuke Desk no comprueba que la dirección exista ni sabe si el cliente tiene permiso para esa pantalla. Eso lo decide el producto.
- No se registra quién usa el botón. La página que se abre no recibe desde dónde llegó el cliente (`noreferrer`).
- Los artículos que ya existen no cambian: no tienen pantalla hasta que alguien la escribe.
- Guardar un artículo sin mencionar `screen` la deja como estaba, para no borrarla desde un cliente de la API anterior a este cambio.

## Alternativas

- **Una frase libre en la tarjeta.** Se dibujó así. Se descartó porque habría que escribirla y traducirla en cada artículo, y el texto ya
  explica los pasos.
- **Una pantalla para todos los idiomas.** El botón quedaría en español dentro de un artículo en inglés.
- **Un bloque dentro del texto.** Podría ir en cualquier parte y repetirse, que es el problema que ya tienen los enlaces.
