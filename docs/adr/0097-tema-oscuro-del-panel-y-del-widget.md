# ADR-0097: Tema oscuro del panel y del widget

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-11-02
- Aceptada: 2026-11-02 (dueño del producto)
- Relacionada con: [ADR-0091](0091-etiquetas-de-tickets-y-empresas.md) (§1: la paleta fija de las etiquetas)
- Modificada por: [ADR-0100](0100-paleta-oscura-sumi-y-anil-del-panel.md) (los valores oscuros del panel; el widget no cambia)
- Modificada por: [ADR-0101](0101-selector-de-tema-en-todas-las-pantallas-previas-al-ingreso.md) (§4: el selector de tema en todas las pantallas previas al ingreso, no solo en el inicio de sesión)
- Modificada por: [ADR-0102](0102-perfil-del-agente.md) (§5: la preferencia de tema se guarda en el agente; el navegador conserva una copia)
- Modificada por: [ADR-0160](0160-colores-del-panel-que-se-distinguen.md) (§8: en el panel, el sello de resuelto es verde; el widget no cambia)

## Contexto
El panel de administración y el widget solo tienen un tema claro, pero cada uno responde a un dueño distinto. El panel
es el espacio de trabajo completo de los agentes (ADR-0037), que pasan en él jornadas enteras y hoy no pueden elegir una
apariencia oscura. El widget vive dentro de la web de otro producto, y es esa web la que debe decidir cómo se ve.

### Panel
El punto de partida es favorable y tiene cuatro límites concretos:

- **Los colores ya son tokens.** `apps/admin/app/assets/css/tokens.css` los define en `:root`, y los archivos `.vue` y
  `.css` del panel no tienen otros colores hexadecimales, `rgb()` ni `oklch()`.
- **La profundidad depende del claro.** `DESIGN.md` define las capas con superficies blancas que se distinguen por su
  sombra, «nunca por un color nuevo». Una sombra apenas se ve sobre un fondo oscuro, así que esta regla no se puede
  trasladar tal cual.
- **El contraste se prueba solo en claro.** `contrast.spec.ts`, `layers.spec.ts` y `feedback-colors.spec.ts` fijan los
  pares de colores del tema actual.
- **El panel no tiene SSR** (`ssr: false`). El servidor no conoce la preferencia al entregar la página, así que hay que
  aplicar el tema antes de la primera pintura para evitar un destello claro.

Además, dos recursos no dependen de los tokens de color: el chevrón de los `select` es un SVG con el color escrito en
el propio token, y el logotipo completo (`logo-lockup`) solo se usa sobre fondos claros (`PRODUCT.md`).

### Widget
La web anfitriona ya puede cambiar `--tasuke-ink`, `--tasuke-surface`, `--tasuke-edge` y `--tasuke-accent`, y los demás
neutros se mezclan a partir de la tinta y la superficie. Eso no alcanza para un tema oscuro:

- **Hay colores fijos.** En `packages/widget/src/theme/theme.ts`, la tinta sobre el acento (`#ffffff`), el peligro
  (`#b42318`) y el sello (`#bf3a2d`) no se pueden cambiar con una propiedad pública.
- **Un solo acento no sirve para los dos fondos.** El acento se usa como fondo de botones con texto blanco y como color
  de enlaces sobre la superficie. Un color con 4.5:1 frente al blanco no llega a 4.5:1 frente a una superficie oscura
  salvo que esta sea casi negra, así que en oscuro la tinta sobre el acento tiene que poder cambiar.
- **Cada anfitrión tendría que armar la paleta.** Hoy tendría que elegir cada color y comprobar su contraste por su cuenta.

## Decisión

### Alcance

1. Cada superficie tiene su propia preferencia, y **ninguna depende de la otra**: el panel la toma del agente y el widget
   de la web que lo aloja. No cambian los correos, la página de la encuesta ni los mensajes de Slack.

### Panel

2. **Superficies:** el tema oscuro cubre todo el panel, incluidos el inicio de sesión y las pantallas de la organización
   y de los productos.
3. **Opciones:** cada agente elige **Sistema**, **Claro** u **Oscuro**. El valor por defecto es **Sistema**, que sigue
   `prefers-color-scheme` y reacciona si el sistema operativo cambia mientras el panel está abierto.
4. **Dónde se elige:** en el panel, junto a la acción de cerrar sesión y, antes de entrar, en la pantalla de inicio de
   sesión. Los textos pasan por claves de i18n.
5. **Dónde se guarda:** en `localStorage` de cada navegador, igual que la disposición de la bandeja
   (`tasuke.inbox.layout`). No se envía a la API: es presentación, no dominio, y no hace falta para aplicar el tema. Si el
   navegador rechaza el almacenamiento, el panel usa Sistema.
6. **Cómo se aplica:** un script mínimo en el `head` resuelve la preferencia y fija `data-theme="light|dark"` en `<html>`
   antes de la primera pintura. Sistema se resuelve a uno de esos dos valores, de modo que el CSS tiene un solo bloque
   oscuro y no lo duplica en una media query. El bloque también fija `color-scheme`, para los controles nativos y las
   barras de desplazamiento.
7. **Tokens:** `tokens.css` redefine los tokens de color bajo `:root[data-theme='dark']`. Los nombres no cambian, así
   que los componentes no se tocan salvo que una prueba visual muestre un problema. Tipografía, espaciado, formas y
   movimiento son los mismos en ambos temas.
8. **Identidad visual:**
   - **Capas:** en oscuro, una capa más alta es una superficie más clara, con un borde tenue. La sombra queda como
     refuerzo de lo que flota sobre la página (diálogos, menús, avisos). `DESIGN.md` documenta esta excepción.
   - **Acción:** el índigo de acción se aclara, y su tinta cambia para mantener el contraste. Sigue siendo el único color
     de lo que se puede presionar. En el panel, ADR-0100 reemplaza este punto y los valores oscuros: la acción es un
     índigo lleno con texto blanco, y un token aparte la lleva como texto.
   - **Significado:** cinta de prioridad, sello de estado, notas internas, errores y etiquetas conservan su familia de
     color y su significado, con valores propios para el fondo oscuro. El bermellón sigue reservado para el sello de
     resuelto y la cinta urgente.
   - **Marca:** en oscuro se usa la marca `logo-mark-on-dark` en lugar de `logo-lockup`. Tasu conserva sus imágenes
     si se leen bien sobre el fondo oscuro; si no, se le agrega un fondo claro.

### Widget

9. **Atributo `theme`:** todos los elementos `<tasuke-*>` aceptan `theme="light|dark|auto"`, también como propiedad:
   - `light`: el tema actual. Es el valor si falta el atributo o si trae un valor desconocido.
   - `dark`: la paleta oscura de Tasuke.
   - `auto`: sigue `prefers-color-scheme` del navegador del visitante.

   ```html
   <tasuke-launcher theme="dark" api-url="…" product-key="…"></tasuke-launcher>
   ```

10. **Quién decide:** la web anfitriona. El widget no lee la preferencia del panel, no guarda ninguna preferencia ni
    muestra un selector. Una web con su propio selector de tema cambia el atributo cuando cambia su tema; `auto` solo
    sirve a la que sigue al sistema operativo.
11. **Valor por defecto `light`:** una integración existente se ve igual al actualizar el widget. `auto` podría volver
    oscuro un widget dentro de una web clara.
12. **Precedencia:** las propiedades `--tasuke-*` del anfitrión ganan en cualquier tema; `theme` solo cambia los valores
    por defecto. Una integración que hoy define su propia tinta y superficie conserva esos colores.
13. **Nueva propiedad `--tasuke-accent-ink`:** es la tinta sobre el acento, blanca en claro y oscura en el tema oscuro. Quien
    defina su propio acento en oscuro la define también. El cambio es aditivo: no rompe ninguna integración.
14. **Colores fijos:** el peligro y el sello pasan a tener un valor por tema, pero siguen sin ser públicos. El sello
    continúa siendo la marca de Tasuke, y `brand="off"` lo sigue quitando.
15. **Cómo se aplica:** con CSS dentro de la sombra (`:host([theme='dark'])` y la media query de `auto`), sin JavaScript
    para resolver el tema. La propiedad se refleja en el atributo, para que funcione también si un framework la asigna
    como propiedad. `<tasuke-launcher>` pasa su `theme` a los elementos que renderiza dentro.
16. **Documentación:** el README del widget documenta el atributo, la precedencia y la nueva propiedad.

### Ambos

17. **Contraste:** el tema oscuro cumple los mismos umbrales que el claro: 4.5:1 para texto y 3:1 para elementos
    gráficos y bordes de controles. Las pruebas cubren los dos temas, y en el panel un token de color sin valor oscuro hace
    fallar una prueba. El catálogo de diseño (`/_design`) muestra ambos.
18. **Entrega:** cada superficie se publica completa, sin un estado intermedio con pantallas a medio adaptar, y pueden
    salir en versiones distintas. Como no tocan la API ni los datos, no requieren migración.

## Alternativas descartadas

- **Guardar la preferencia del panel en el perfil del agente:** la seguiría entre dispositivos, pero agrega un endpoint y
  un campo a la API para algo de presentación. Además, sin una copia local no se podría aplicar antes de la primera
  pintura. Se puede agregar más adelante sin cambiar el resto de esta decisión.
- **Seguir solo al sistema en el panel, sin selector:** es más simple, pero no sirve a quien quiere el panel en un tema
  distinto al de su sistema operativo.
- **Claro como valor por defecto del panel:** nadie vería un cambio sin pedirlo, pero quien ya usa su sistema en oscuro
  tendría que descubrir la opción por su cuenta.
- **Un archivo CSS por tema en el panel:** agrega una carga más y otro punto donde puede aparecer el destello, sin ventaja
  frente a redefinir los mismos tokens.
- **Temas del panel por producto u organización:** la apariencia es una necesidad de cada persona, y ningún pedido actual
  justifica sumar configuración.
- **Que el widget solo use propiedades CSS, sin atributo:** no agrega superficie pública, pero cada anfitrión tendría que
  armar y probar su propia paleta, y los colores fijos seguirían sin adaptarse.
- **Que el widget detecte el tema de la web anfitriona:** no hay una forma común de leerlo (`data-theme`, clases, colores
  calculados), y una detección que falla da un widget ilegible. Declararlo es explícito y predecible.
- **Configurar el tema del widget por producto en el panel:** lo decidiría un administrador de Tasuke y no la web donde
  está alojado, y no podría seguir el selector de tema de esa web.

## Consecuencias

### Panel

- Cada token de color nuevo necesita dos valores, y las pruebas lo exigen.
- `DESIGN.md` pasa a describir dos temas, incluida la excepción de las capas.
- Hay que revisar a mano las pantallas con más color: bandeja, kanban, ticket y pizarra del flujo.
- La preferencia no acompaña al agente entre navegadores: en uno nuevo vuelve a Sistema.
- `nuxt-auth-utils` lee `localStorage` sin protegerse, lo que dejaba todo el panel en su página de error si el navegador
  rechazaba el almacenamiento. Un plugin que corre antes lo reemplaza entonces por uno que dura solo la visita
  (`utils/refused-storage.ts`).
- Si el panel adopta más adelante una Content Security Policy, tendrá que permitir el script del `head`, por ejemplo con
  su hash. Hoy el panel no define una.

### Widget

- `theme` y `--tasuke-accent-ink` pasan a ser superficie pública: cambiarlos después puede romper integraciones.
- El contraste solo se garantiza con la paleta de Tasuke. Quien cambie los colores en oscuro responde por el suyo, como
  ya ocurre en claro.
- Tasu debe leerse bien sobre la superficie oscura, y hay que revisarlo con el resto del widget.
- Las pruebas de navegador del widget (`packages/widget/test/styling.spec.ts`) suman los temas, la precedencia y el paso
  de `theme` desde `<tasuke-launcher>`.
