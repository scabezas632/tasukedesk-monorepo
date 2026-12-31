# ADR-0188: Cada página de la academia tiene su dirección

- Estado: Aceptada (2026-12-31)
- Implementación: Completa
- Fecha: 2026-12-31
- Decidido por el dueño del producto, 2026-12-31, al aprobar el rediseño del portal
- Modifica a: [ADR-0170](0170-academia-para-clientes.md) (§8: además de un artículo, tienen dirección los cursos, las rutas, los temas, los
  certificados y las páginas del menú) y [ADR-0176](0176-portal-de-la-academia.md) (§4: al entrar se vuelve a la página que se pidió, sea
  cual sea)
- Relacionada con: [ADR-0186](0186-portal-sin-columna-lateral.md) (el rediseño del portal)

**En resumen:** se puede compartir el enlace a un curso, recargar una lección sin perder el curso y usar los botones «atrás» y «adelante» del
navegador en toda la academia.

## Contexto

Solo un artículo tenía dirección. Un curso, una ruta, un tema o un certificado compartían la del inicio, y eso traía tres problemas:

- No se podía mandar a nadie el enlace a un curso.
- Al recargar una lección, el artículo quedaba suelto: sin su curso, sin sus pasos y sin el botón para seguir.
- «Atrás» salía de la academia, en vez de volver al curso.

## Decisión

- **La dirección dice todo lo que está abierto**, de la página del menú hacia arriba, con un nombre para cada cosa:
  - `tasuke-page`: una página del menú (`courses`, `paths`, `progress`, `certificates` o `company`). «Mi avance» del portal es `progress`, y «Mis
    certificados» de un producto es `certificates`; cada academia abre la suya con cualquiera de las dos.
  - `tasuke-topic`, `tasuke-path`, `tasuke-course` y `tasuke-article`: un tema, una ruta, un curso y un artículo, por su id.
  - `tasuke-certificate`: el certificado abierto, por el id del artículo, el curso o la ruta que lo entrega.
- **Los enlaces de antes siguen valiendo.** `?tasuke-article=<id>` abre ese artículo, como siempre.
- **La academia no escribe la dirección: lo hace la página que la contiene.** Lee la dirección una vez, al empezar. Después avisa con
  `tasuke:place-changed` cada vez que el cliente cambia de lugar, y la página le devuelve un lugar con la propiedad `place`. El portal ya lo
  hace. Un producto lo suma con el ejemplo del README del paquete.
- **Entrar al portal vuelve a la página pedida.** El lugar viaja en la cookie de la visita, en el navegador, como antes viajaba el artículo.
- **Lo que no puede ser un lugar se ignora.** Cualquiera puede escribir una dirección: un id que no lo es no se le pide a la API, y al entrar
  solo se vuelve a una página del propio portal.

## Qué no va en la dirección

- **Lo que se busca.** Quedaría en el historial del navegador y en los registros (ADR-0170 §11). «Atrás» desde un artículo encontrado vuelve a
  los resultados, porque la academia los conserva en la pantalla.
- **Un examen.** Un enlace no empieza un intento: la dirección es la del artículo o la del curso que lo tiene.

## Consecuencias

- Un enlace no da permiso para ver nada. Cada página pide lo suyo a la API con la cuenta de quien la abre, y un certificado sigue siendo solo
  de su dueño. Para mostrarlo a otra persona está su enlace público (ADR-0170 §7).
- Si lo que nombra un enlace ya no existe, la academia lo dice en esa página y deja el menú a mano.
- Una academia dentro de un producto que no cambie nada sigue igual: solo sus artículos tienen dirección.
