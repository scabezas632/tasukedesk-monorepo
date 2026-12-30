# ADR-0183: Color propio del encabezado en el portal de la academia

- Estado: Aceptada (2026-12-29)
- Implementación: Completa (2026-12-29)
- Fecha: 2026-12-29
- Decidido por el dueño del producto, 2026-12-29: el portal puede tener su propio color de encabezado, «pero que por defecto
  tome el color de la marca».
- Modifica a: [ADR-0176](0176-portal-de-la-academia.md) (§3: un color sí se configura en el portal)
- Relacionada con: [ADR-0163](0163-marca-y-paginas-publicas.md) (qué se hereda de la marca),
  [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (grupos de productos) y
  [ADR-0182](0182-color-de-destacado-e-imagen-de-los-cursos.md) (color de destacado)

**En resumen:** el encabezado del portal usa el color de la marca, salvo que en el portal se elija otro. Ese otro color no cambia
el botón de ayuda ni ninguna otra página.

## Contexto

En el portal, el color del encabezado ocupa mucho más que en el widget: llena el panel lateral y la bienvenida. Un color que
funciona en un botón puede cansar en una superficie así, y puede no dejar que se distinga el destacado (ADR-0182 §1).

Hasta ahora, cambiarlo obligaba a cambiar también lo demás. El portal de un grupo usa la apariencia del widget del grupo: otro
encabezado para el portal era otro encabezado para el botón de ayuda, en todos los productos donde está puesto.

## Decisión

- El portal, de un producto o de un grupo, tiene una opción más: **el fondo del encabezado**. Está en «Portal de la academia», en
  Dojo, con el mismo permiso que las demás.
- **Es opcional.** Sin él, el portal usa el de su marca, y lo sigue si la marca cambia. El panel muestra cuál es, y «Volver a
  heredar» lo recupera.
- **Es un solo color para el tema claro y el oscuro.**
- Lo que se escribe encima no se elige: es la tinta o el blanco, el que mejor se lea, como sobre el destacado.
- Se usa en todo lo que en el portal lleva el color del encabezado: la bienvenida, la portada y el menú.
- **Solo cambia el portal.** El widget, la academia dentro de un producto y las demás páginas públicas no lo leen.
- El logotipo, los bordes y los demás colores siguen saliendo de la marca (ADR-0176 §3).

## Consecuencias

- Los portales que ya existen se ven igual, sin migrar datos.
- La API agrega dos campos: `headerColor`, que se lee y se cambia (`null` es heredar), e `inheritedHeaderColor`, que solo se lee.
- «Marca» compara el destacado con el encabezado de la marca, no con el del portal. Con un color propio, ese aviso puede no
  corresponder a lo que se ve en el portal; la vista previa sí lo muestra.

## Alternativas

- **Cambiar el encabezado en la marca o en el grupo.** Cambia también el botón de ayuda de todos los productos del grupo.
- **Repetir en el portal todas las opciones de la marca.** Habría que mantener dos marcas iguales a mano, que es lo que evita
  ADR-0176 §3.
- **Un color para cada tema.** Son dos decisiones donde alcanza con una: el texto de encima ya se adapta.

## Fuera de alcance

Un destacado propio del portal, y avisos de contraste en su configuración.
