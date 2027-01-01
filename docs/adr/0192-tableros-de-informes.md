# ADR-0192: Tableros de informes personalizados

- Estado: Aceptada (2026-12-31)
- Implementación: Completa
- Fecha: 2026-12-31
- Decidido por el dueño del producto, 2026-12-31:
  - Un informe personalizado es un **tablero**: una página con varios gráficos que cada equipo compone (§1).
  - Primero, tableros de **un producto**, que cuentan también sus derivaciones y sus solicitudes internas. Los de varios
    productos van en una segunda etapa (§8).
  - Los supervisores y los administradores del producto crean los tableros, y en cada uno eligen quién lo ve (§4).
  - La primera etapa mide volumen, tiempos de atención, cumplimiento de SLA y tiempo en cada estado (§2).
  - También trae un tablero inicial, abrir los tickets que hay detrás de una cifra y exportar a CSV. El envío por correo
    queda fuera (§6 y §7).
  - El informe de satisfacción sigue aparte (2026-11-20).
- Después de probarlo decidió cómo se arma un tablero, el 2026-12-31 y el 2027-01-01 (§1): con un modo «edición» sobre el propio
  tablero, tarjetas que se arrastran a cualquier lugar y cambian de tamaño desde cualquier borde o esquina, y una grilla que las
  alinea y **no se ve**. Reemplaza lo que decía este ADR: dos anchos fijos y botones para ordenar.
- El 2027-01-01 confirmó que las derivaciones y las solicitudes internas de un ticket descartado cuentan (§2).
- El 2026-12-31 aceptó el resto, con los valores propuestos, y qué pasa con la página fija «Tiempo en estado» («Pregunta resuelta»).
- El 2027-01-01 autorizó la segunda etapa y decidió que los tableros de varios productos tienen su propia sección en
  «Organización», que los crean los supervisores de **todos** sus productos, y que «Tiempo en estado» se retira en esta etapa (§8).
  Antes de retirarla pidió sumar a los tableros las dos cosas que solo tenía esa página: el tiempo acumulado (§2) y el grupo y el
  alias del widget (§3).
- Relacionada con: [ADR-0089](0089-metricas-csat-en-analytics-y-visibilidad-del-informe.md) (rol mínimo de un informe),
  [ADR-0110](0110-solicitudes-internas-a-otro-producto.md) (solicitudes internas),
  [ADR-0114](0114-tiempo-en-cada-estado.md) (marcas de estado),
  [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (grupo y alias por los que entra un ticket),
  [ADR-0118](0118-campos-personalizados-del-ticket.md) (§13: la analítica por campo que quedó para este ADR),
  [ADR-0120](0120-catalogo-de-campos-de-la-organizacion.md) (la dimensión común entre productos),
  [ADR-0164](0164-indicadores-de-soporte-para-un-servidor.md) y
  [ADR-0165](0165-indicadores-de-resolucion-por-tema-para-un-servidor.md) (definiciones que se reutilizan)

**En resumen:** en «Informes», un supervisor arma tableros con gráficos de su producto. En cada gráfico elige qué medir, cómo
agruparlo y con qué filtros. Quien ve el tablero puede cambiar el período, abrir los tickets de una cifra y descargar la tabla.

## Contexto

«Informes» tiene hoy una sola página, «Tiempo en estado», con una forma fija. Nadie puede preguntar en el panel cuántos tickets
entraron por tema, qué equipo recibe más derivaciones o cuánto se cumple el SLA por empresa.

Los datos existen, pero en lugares distintos:

| Dato | Dónde está | Qué le falta |
|---|---|---|
| Resuelto, reabierto, abierto en un momento | `ticket_status_facts` (ADR-0114) | Tema, agente, empresa, prioridad, etiquetas y campos. No incluye los tickets importados |
| Tema, agente, empresa, prioridad, etiquetas, campos, reloj de SLA | El ticket | La fecha de resolución: `solvedAt` se borra al cerrar o reabrir |
| Derivaciones | `escalations` | Un índice por fecha de apertura |
| Solicitudes internas | `ticket_dependency_facts` (ADR-0110) | Un índice por producto de destino |

## Decisión

### 1. Un tablero y sus tarjetas

- Un **tablero** pertenece a un producto. Tiene nombre, un período por defecto, quién lo ve y sus tarjetas, cada una en su lugar.
- Una **tarjeta** es un gráfico: un título, **una** medida, hasta dos agrupaciones, filtros y una forma de verse.
- El período es del tablero y vale para todas las tarjetas. Quien lo mira puede cambiarlo sin modificar el tablero.
- Hay cuatro formas: cifra, barras, línea y tabla. Todo gráfico puede verse también como tabla.

**El lugar de cada tarjeta**

- Es un rectángulo sobre una grilla de 24 columnas: columna, fila, ancho y alto (`place`). Puede haber huecos: nada se corre solo hacia
  la izquierda ni hacia arriba. Dos tarjetas nunca se tapan, y la API rechaza un tablero donde eso pase.
- El lugar no cambia lo que la tarjeta calcula. Por eso la vista previa no lo lleva, y mover una tarjeta no vuelve a pedir sus cifras.
- Una tarjeta que alguien no puede ver por su rol (§4) deja su lugar vacío.
- En una pantalla angosta las tarjetas van una debajo de la otra, en orden de lectura.

**Cómo se arma**

- Se arma en el modo «edición»; fuera de él nada se mueve. La tarjeta se arrastra desde cualquier parte y cambia de tamaño desde sus
  cuatro bordes y sus cuatro esquinas, con el lado opuesto quieto.
- Al soltarla queda alineada a la grilla, que nunca se dibuja: solo un recuadro punteado muestra dónde va a quedar. La que estaba ahí
  cambia de lugar con ella o baja.
- Lo mismo se hace con el teclado (flechas, y con Mayúsculas el tamaño) y con botones en el menú de la tarjeta, sin arrastrar
  (WCAG 2.2, criterio 2.5.7).
- Una tarjeta nueva sale de una lista de tarjetas ya preparadas, o se crea desde cero. Su formulario se abre en un diálogo, con la
  vista previa al lado.
- Cada paso se puede deshacer hasta guardar. En el teléfono se editan las tarjetas, pero no se mueven.

### 2. Qué se mide

Las definiciones son las de los informes y las API que ya existen, para que dos pantallas no den cifras distintas.

| Medida | Qué cuenta | Qué fecha la ubica en el período |
|---|---|---|
| Tickets creados | Los que entraron al producto | Creación |
| Tickets resueltos | Los resueltos **por primera vez** (ADR-0164) | Primera resolución |
| Tickets reabiertos | Los que volvieron de resuelto a trabajo, una vez cada uno | Reapertura |
| Tickets abiertos | Los que seguían abiertos al terminar cada día, semana o mes. No se suman entre sí | Cada corte |
| Tiempo de primera respuesta | Desde la creación hasta la primera respuesta | Creación |
| Tiempo de resolución | Desde la creación hasta la primera resolución | Primera resolución |
| SLA de primera respuesta | Cumplidos sobre cumplidos más vencidos | Creación |
| SLA de resolución | Lo mismo, con el reloj de resolución (ADR-0165) | Primera resolución |
| Tiempo en cada estado | El de ADR-0114 | El tramo dentro del período |
| Derivaciones | Abiertas, resueltas, devueltas y tiempo hasta resolverse | Apertura o cierre |
| Solicitudes internas | Enviadas, recibidas y tiempo de espera (ADR-0110 §6) | Apertura |

- Los tiempos muestran **mediana y promedio**, en horas corridas o en horas hábiles del calendario actual del producto.
- El tiempo en cada estado y la espera de una solicitud muestran además el **acumulado**: cuánto suman todos los tickets juntos. Dice
  dónde se va el tiempo del equipo. En los demás tiempos, la suma no responde ninguna pregunta y no se muestra.
- No cuentan los tickets descartados, pero **sí sus derivaciones y sus solicitudes internas**: esas tarjetas miden el trabajo de cada
  equipo, que existió aunque el ticket se haya descartado después. Puede haber, entonces, derivaciones de tickets que no están en las
  otras tarjetas.
- Los **importados de Zendesk** cuentan en creados y en abiertos, con la aproximación de ADR-0164. No cuentan en las demás medidas
  de tickets, porque no tienen historia de estados. La tarjeta lo dice cuando el período los incluye.

### 3. Agrupar y filtrar

| Medidas | Se agrupan por |
|---|---|
| De tickets | Día, semana o mes; estado o su categoría; prioridad; tema; agente; empresa; canal; etiqueta; grupo de productos y alias del widget; campo personalizado |
| Derivaciones | Día, semana o mes; equipo |
| Solicitudes internas | Día, semana o mes; el otro producto |

- Un campo personalizado sirve para agrupar si es de lista (`SELECT` o `MULTI_SELECT`) o una casilla (`CHECKBOX`). Nunca un texto
  libre, que puede traer datos personales.
- El grupo y el alias son los del widget por el que **entró** el ticket (ADR-0116 §8), y no cambian. Los tickets de otros canales van en
  «Sin grupo» y «Sin alias». Un alias se muestra con su grupo, porque dos grupos pueden tener un alias igual.
- Con etiquetas o un campo `MULTI_SELECT`, un ticket cuenta en cada valor que tiene. La tarjeta avisa que las filas suman más que el total.
- Se agrupa por el valor **actual** del ticket, igual que en ADR-0165. Si hoy cambia el tema de un ticket de marzo, marzo cambia.
- Los filtros son las mismas dimensiones. Si un filtro nombra algo que ya no existe, la tarjeta lo dice y no muestra una cifra: quitar
  el filtro en silencio daría un número que parece correcto.

### 4. Quién crea y quién ve

- Crean, editan y eliminan los `SUPERVISOR` y los `PRODUCT_ADMIN` del producto. Cada cambio queda en la auditoría.
- Cada tablero tiene un rol mínimo: `VIEWER`, `AGENT`, `SUPERVISOR` o `PRODUCT_ADMIN`. Nadie puede elegir uno más alto que el suyo,
  así que un tablero solo para administradores lo crea un administrador, y los supervisores no lo ven.
- **Las cifras por agente son para supervisores y administradores** (decisión del 2026-10-28, ADR-0089). Una tarjeta que agrupa o
  filtra por agente no aparece para los demás, aunque el tablero sea para todos.
- Como en ADR-0089, un administrador de la organización sin rol en el producto no ve sus tableros.
- La regla vive en una policy del caso de uso (regla de oro 9).

### 5. De dónde salen las cifras

Se calculan al pedirlas, **sin una proyección nueva**.

- `analytics` toma de `ticket_status_facts` lo que depende de la historia, y pide a `ticketing` y a `escalations`, por puertos de
  lectura, los valores actuales. Nunca lee la colección de otro contexto (ADR-0089 §1). Es el camino de ADR-0165.
- El tablero guarda solo la definición: ids, medidas y filtros. Nunca resultados.
- Cada tarjeta se pide por separado: una lenta no detiene a las demás.
- **Nunca una cifra parcial.** Una tarjeta que supera su tope se rechaza (422) y pide acortar el período. Un filtro no
  ayuda: se aplica después de leer.
- Se agregan dos índices: uno a `ticket_dependency_facts` por producto de destino, para las solicitudes recibidas, y uno a las
  derivaciones por producto y fecha de apertura.

### 6. De la cifra a los tickets, y a un archivo

- Al elegir una barra, un punto o una cifra se abre al lado la lista de los tickets que la forman. Sale del **mismo cálculo**, no de los
  filtros de la bandeja, que no tienen, por ejemplo, «resueltos por primera vez en marzo» ni «reabiertos».
- `ticketing` arma las filas con las reglas de acceso de siempre. En una solicitud interna se abre el ticket del propio producto, nunca
  el del otro.
- El CSV trae la tabla de la tarjeta: grupos y cifras. Lo arma el panel con el mismo resultado, en el idioma de quien lo descarga. Lleva nombres de empresas y de agentes si se agrupa por ellos, y nunca nombres,
  correos ni teléfonos de clientes. Una celda que empieza como una fórmula se neutraliza.

### 7. El tablero inicial

Cada producto nace con el tablero «General», y una migración lo crea en los que ya existen. Lo ven supervisores y administradores, se
puede editar o eliminar, y si se elimina no vuelve. Trae:

- creados y resueltos por semana, y abiertos hoy;
- tiempo de primera respuesta y de resolución;
- SLA de primera respuesta y de resolución;
- creados por tema y derivaciones por equipo.

Al eliminar un producto (ADR-0115) se eliminan sus tableros.

### 8. Segunda etapa: varios productos

- Un tablero de la organización tiene su **propia lista de productos**, de 2 a 50. No usa los grupos de ADR-0116: estar en un grupo
  decide qué se le ofrece al cliente en el widget, y un producto interno como TI no debe ofrecerse para poder medirlo.
- Lo demás es igual que en un tablero de un producto: tarjetas, medidas, período, edición, tickets detrás de una cifra y CSV.

**Dónde está y quién lo usa**

- Está en «Organización», en su propia sección «Informes». No aparece en los «Informes» de cada producto.
- Lo **ve** quien alcanza el rol mínimo en **todos** los productos de la lista. Así, dos personas nunca leen cifras distintas en el
  mismo tablero.
- Lo **crea, edita y elimina** quien es `SUPERVISOR` o `PRODUCT_ADMIN` en todos ellos. Al cambiar la lista hace falta ese rol en los
  productos de antes y en los nuevos. El rol mínimo que puede elegir es, como mucho, el menor de los suyos.
- Un administrador de la organización sin rol en esos productos no los crea ni los ve (§4).
- Quien no administra la organización ve en «Organización» solo «Informes», y solo si tiene algún tablero para ver o si puede crear
  uno, es decir, si supervisa dos o más productos.

**Agrupar y filtrar**

| Medidas | Se agrupan por |
|---|---|
| De tickets | Día, semana o mes; producto; categoría de estado; prioridad; canal; empresa; grupo de productos y alias del widget; campo de la organización (ADR-0120) |
| Derivaciones | Día, semana o mes; producto; equipo |
| Solicitudes internas | Día, semana o mes; producto; el otro producto |

- Solo entra lo que significa lo mismo en todos. Los temas, los estados, las etiquetas y los campos propios de un producto no se
  mezclan. Tampoco hay cifras por agente.
- En la API, «producto» es `OWN_PRODUCT` y «el otro producto» de una solicitud sigue siendo `PRODUCT`, para que cada dimensión
  signifique siempre lo mismo.
- Cada equipo es de un producto, así que su nombre va con el del producto: dos productos pueden tener un equipo «Tecnología».
- Un ticket que se movió de producto cuenta solo donde está ahora: moverlo descarta el de origen y el tiempo no se traslada (ADR-0095).

**El tiempo**

- Los días son los de la zona horaria del **primer producto** de la lista, que la tarjeta muestra.
- Las horas hábiles se miden con el calendario **del producto** de cada ticket.

**Al eliminar un producto** (ADR-0115), sale de la lista de estos tableros. El que se queda sin productos se elimina.

**Se retira la página «Tiempo en estado»** (ADR-0114), con su ajuste de rol mínimo

- Una migración crea en cada producto el tablero «Tiempo en estado», con esa medida y el **mismo rol mínimo** que tenía la página, para
  que nadie gane ni pierda acceso. Trae las cifras de la página: por categoría y por estado, en tiempo real y en horas hábiles, con el
  acumulado. Como el tablero «General», se puede editar o eliminar, y no vuelve.
- La dirección de la página abre los tableros del producto, para quien la tenga guardada.
- Un producto nuevo no lo trae: la tarjeta está entre las ya preparadas.
- En la API, las lecturas quedan marcadas como obsoletas (`deprecated`) hasta `/v2`. La ruta que guardaba el rol mínimo **se quita**: rompe
  el contrato de `/v1`, y el dueño del producto lo aceptó el 2027-01-01 porque nadie la usa (ADR-0016).
- El tiempo en cada estado de **un ticket**, que se ve en el ticket, no cambia.

### 9. API

| Ruta (`/v1/products/{productId}/report-dashboards`) | Para |
|---|---|
| `GET`, `POST` en la raíz; `GET`, `PUT`, `DELETE` en `/{id}` | Los tableros. Guardar sobre una versión anterior es un 409 |
| `GET /{id}/cards/{cardId}/result` | El resultado de una tarjeta guardada |
| `GET /{id}/cards/{cardId}/tickets` | Los tickets de un grupo, por páginas |
| `POST /preview` | Probar una tarjeta sin guardarla. Solo quien puede crear |

Los tableros de la organización usan las mismas rutas en `/v1/report-dashboards`, con la lista en `productIds`. Uno que la persona no
puede ver es un 404, igual que uno que no existe.

El período va en `from` y `to`, dos días de calendario (`AAAA-MM-DD`) en la zona horaria del producto, los dos incluidos.

Quien solo mira pide tarjetas guardadas, nunca una consulta propia: el rol mínimo y la regla de las cifras por agente se
comprueban siempre sobre algo que un supervisor publicó.

### Valores propuestos

| Tema | Valor |
|---|---|
| Tableros por producto y tarjetas por tablero | 20 y 12 |
| Tableros de la organización | 20, con 2 a 50 productos cada uno |
| Período | Últimos 30 días por defecto, 366 días como máximo |
| Tope por tarjeta | 20 000 tickets; 4 000 si calcula horas hábiles o tiempo en estado, como hoy en ADR-0114. Con varios productos, es la suma de todos |
| Grupos en un gráfico | Los 10 mayores y «Otros»; la tabla y el CSV traen todos, hasta 500. Si hay más, salen primero los que no tienen datos y después los menores, y la tarjeta dice cuántos |
| Quién ve un tablero nuevo | Supervisores y administradores |

Los topes se miden con datos de staging antes de fijarlos.

## Orden de construcción

1. Medidas y agrupaciones en la API, con sus pruebas.
2. Tableros, permisos y tablero inicial en la API.
3. Pantalla: lista, vista y período.
4. Editor de tarjetas con vista previa.
5. Tickets detrás de una cifra y CSV.

La segunda etapa (§8), autorizada el 2027-01-01:

6. El cálculo sobre una lista de productos.
7. Los tableros de la organización en la API: permisos, guardado y rutas.
8. Su sección en el panel.
9. El tiempo acumulado, y el grupo y el alias del widget, en los tableros de las dos etapas.
10. El retiro de «Tiempo en estado», con su migración.

## Consecuencias

- La analítica por campo que ADR-0118 dejó pendiente queda resuelta, sin un informe aparte para cada pregunta.
- **Un período pasado puede cambiar** si cambian el tema, el agente, la empresa o las etiquetas de sus tickets.
- **Un ticket vencido y sin resolver no aparece en el SLA de resolución** hasta que se resuelva. La tarjeta lo aclara.
- Al borrar los datos de una persona (ADR-0191), sus tickets pierden la empresa y pasan a «Sin empresa». Los totales no cambian.
- Un producto muy grande tendrá que usar períodos más cortos. Si eso molesta en la práctica, el paso siguiente es una proyección
  (ver «Alternativas»), sin cambiar los tableros ni la API.
- El panel gana sus primeros gráficos. Los colores de datos se agregan a `apps/admin/DESIGN.md` antes que los componentes. Se dibujan
  con código propio, las columnas y la línea en SVG y las barras acostadas en HTML: son formas simples y no justifican una dependencia.

## Alternativas consideradas

- **Una proyección con una fila por ticket y todas sus dimensiones.** Sería más rápida, pero hoy no se puede llenar solo con eventos:
  `ticket-opened` no lleva la empresa ni los campos personalizados. Exigiría cambiar eventos, una carga inicial y una reparación
  periódica, antes de saber si hace falta.
- **Agrupar por el valor que tenía el ticket en ese momento.** Un período pasado no cambiaría, pero esa historia no está completa, y
  corregir un tema mal puesto no corregiría el informe.
- **Una herramienta externa de análisis** (Metabase o similar). No conoce los roles de Tasuke, agrega un servicio a cada instalación
  y obligaría a darle acceso a la base de datos.
- **Tarjetas de medio ancho o ancho completo, ordenadas con botones.** Fue la primera versión de esta etapa. El dueño del producto la
  probó y pidió ubicarlas libremente.
- **Tarjetas que se acomodan solas hacia la izquierda, o posiciones libres al píxel.** Las probó en prototipos: lo primero se siente
  como un bloqueo y lo segundo deja el tablero desordenado. La grilla invisible da libertad y orden.
- **Una biblioteca para la grilla.** Lo que hace falta son unas pocas reglas sobre rectángulos y los eventos del puntero, con pruebas.
- **Un constructor sin tableros, o solo un listado exportable.** El dueño del producto eligió los tableros.
- **Usar los grupos de productos del widget.** Ver §8.
- **Guardar los tableros de la organización junto a los de un producto.** Una sola colección ahorraría algo de código, pero un
  documento sin producto rompería las lecturas de la versión anterior y el borrado por producto. Tienen su propia colección.
- **Mostrar los de la organización dentro de cada producto.** El mismo tablero aparecería repetido en cada uno.

## Pregunta resuelta

- **¿Qué pasa con la página fija «Tiempo en estado»?** Tiene su propio ajuste de rol mínimo (ADR-0114), y un tablero con esa medida no
  lo usaría: un supervisor podría mostrar esa cifra a sus agentes aunque la página sea solo para administradores. Decidido
  (2026-12-31): la página se mantiene en la primera etapa y se retira, con su ajuste, cuando los tableros la reemplacen. El
  2027-01-01 decidió que eso es en la segunda etapa (§8).

## Fuera de alcance

El envío programado por correo, los tableros personales, comparar con el período anterior, metas dibujadas en un gráfico, compartir un
tablero fuera de Tasuke y las cifras de Dojo y Shirase.
