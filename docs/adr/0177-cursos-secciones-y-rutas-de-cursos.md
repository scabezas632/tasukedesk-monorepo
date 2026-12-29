# ADR-0177: Cursos con secciones, y rutas que agrupan cursos

- Estado: Aceptada (2026-12-28)
- Implementación: Completa (2026-12-28, etapas 1 y 2)
- Fecha: 2026-12-28
- Decidido por el dueño del producto, 2026-12-28:
  - El cliente lee «Curso» donde hoy lee «Ruta».
  - Sigue siendo posible crear rutas.
  - Un curso se puede dividir en secciones, para agrupar mejor sus artículos.
  - El certificado de una ruta es configurable: cada ruta lo ofrece o no.
  - Una ruta lleva solo cursos, no artículos sueltos.
  - «Avance de tu empresa» también muestra las rutas.
  - El código cambia de nombre junto con la pantalla. No hay datos guardados que migrar.
- Modifica a:
  - [ADR-0170](0170-academia-para-clientes.md) (§5: lo que hoy es una ruta pasa a llamarse curso y admite secciones, y la
    ruta pasa a agrupar cursos; §6 y §7: el examen y el certificado «de la ruta» son los del curso; §8: el menú de la
    academia; §10: lo que ve la empresa suma las rutas)
  - [ADR-0172](0172-articulos-en-varios-idiomas.md) (§5: también tienen textos por idioma las secciones y las rutas nuevas)
- Modificada por: [ADR-0178](0178-duracion-de-los-cursos-y-para-quien-son.md) (2026-12-28; §1 y §4: un curso dice cuánto dura y
  para quién es)
- Relacionada con: [ADR-0176](0176-portal-de-la-academia.md) (el portal de la academia, cuyos textos también dicen «ruta»)

**En resumen:** la academia pasa a tener la forma que se espera de un curso en línea. Un curso reúne artículos, si hace falta
en secciones, y una ruta reúne cursos. Todo lo que ya existe sigue igual: cada ruta de hoy es un curso sin secciones, con su
avance, su examen y su certificado.

| Lo que ve el cliente | Qué es | ¿Obligatorio? | Hoy se llama |
|---|---|---|---|
| **Ruta** | Una lista ordenada de cursos, con certificado opcional | No | No existe |
| **Curso** | Una lista ordenada de artículos, con examen y certificado opcionales | No | Ruta |
| *(el título de la sección)* | Un grupo de artículos dentro de un curso | No | No existe |
| **Artículo** | Texto siempre, video opcional | Sí | Artículo |

## Contexto

Una ruta es hoy una lista plana de hasta 50 artículos (ADR-0170 §5). Con videos en los artículos, el equipo quiere armar
cursos más largos, y una lista plana no muestra de qué trata cada parte.

Una investigación del 2026-12-28 comparó plataformas de cursos y academias de empresas de software:

- **Curso, sección y lección es la forma común.** La usan, entre otras,
  [Teachable](https://support.teachable.com/en/articles/11682425-navigate-and-view-course-content) y
  [Fin Academy](https://www.intercom.com/help/en/articles/4322440-how-to-use-fin-academy).
- **En varias academias, «ruta» es un grupo de cursos.** Así la usan [Alegra](https://academy.alegra.com/) y
  [Buildertrend](https://buildertrend.com/buildertrend-learning-academy/).
- **No se encontró evidencia de que las secciones ni el orden obligatorio hagan terminar más cursos.** Las secciones se
  justifican porque ordenan, no por un efecto medido.

## Decisión

### 1. El curso es la ruta de hoy, con otro nombre

- **Cambian los textos, no las reglas.** Los límites, los estados, el avance, el examen y el certificado de ADR-0170 valen
  igual para el curso.
- **El panel también dice «Curso»**. Si Tasuke Dojo siguiera diciendo «Ruta», quien escribe y quien lee
  llamarían distinto a lo mismo, y «Ruta» tendría dos significados en el panel.
- **El código dice lo mismo que la pantalla.** El curso pasa a ser `Course`, también en la API, los eventos y las colecciones,
  y `LearningPath` queda para la ruta que agrupa cursos. El glosario de [03](../03-modelo-de-dominio.md) lo recoge.

### 2. Secciones de un curso

- **Son opcionales y de un solo nivel.** Un curso sin secciones se ve como hoy.
- **Una sección es un título**: sin descripción, examen, certificado ni avance propios.
- **Con secciones, cada artículo está en una**. Un artículo aparece una sola vez en el curso, como hoy.
- **Hasta 20 secciones**. El límite de 50 artículos es del curso completo.
- **El cliente ve cuánto lleva de cada una,** por ejemplo «2 de 5». Se cuenta con el avance de los artículos y no se guarda
  aparte.
- **Una sección sin artículos publicados no se ve,** igual que un artículo en borrador.
- **No bloquean.** Se puede abrir cualquier artículo de cualquier sección (ADR-0170 §5: el orden guía).
- **Mover un artículo o cambiar un título no toca el avance de nadie.** Quien terminó el curso lo conserva terminado.
- El título se escribe por idioma. Si falta la traducción, se muestra el original (ADR-0172 §5).

### 3. Rutas de cursos

- **Una ruta tiene título, descripción y una lista ordenada de cursos** del mismo producto. No lleva artículos sueltos: uno que
  haga falta va en un curso corto.
- **Un curso puede estar en varias rutas,** sin copiarse. Completarlo una vez cuenta en todas.
- **Sigue las reglas del curso:** borrador, publicada y archivada; sus cambios se ven enseguida; la arma un Editor; tiene
  textos por idioma.
- **El cliente ve solo los cursos publicados.** Una ruta conserva siempre al menos uno.
- **Se termina al completar todos los cursos que se ven,** y desde entonces queda terminada, aunque después se sume otro.
- **El certificado se elige en cada ruta** y viene apagado, como el de un curso. No depende del de sus cursos: puede darlo
  la ruta, cada curso, los dos o ninguno.
  - Se gana al terminar la ruta. También lo recibe quien ya la había terminado cuando se encendió.
  - Dice «Completó», porque la ruta no tiene examen propio. Lo que se aprueba lo certifica cada curso.
  - En lo demás sigue ADR-0170 §7: el diseño y la firma del producto, el enlace público, y que se conserva como se emitió.
- **Hasta 20 cursos por ruta y 50 rutas por producto**.

### 4. Dónde se ven

- **«Cursos»** reemplaza a «Rutas» en el menú de la academia.
- **«Rutas» aparece solo si hay una publicada.** Una academia chica no muestra un nivel vacío.
- **La página de una ruta** muestra sus cursos en orden, con el avance de cada uno, y destaca el que sigue.
- **El inicio sigue llevando al paso que sigue** del primer curso sin terminar.
- **«Avance de tu empresa» suma las rutas** a los cursos y artículos, en sus dos vistas. Por persona, dice qué rutas terminó
  y cuándo. Por contenido, dice cuántas personas terminaron cada ruta, y quiénes.
  - Sigue ADR-0170 §10: muestra lo que se terminó. No dice quién falta ni quién va por la mitad.
- **El portal de [ADR-0176](0176-portal-de-la-academia.md)** usa los mismos nombres.

### 5. Compatibilidad

- **Las secciones se suman a la respuesta de la API** sin quitar la lista plana de artículos, de la que dependen el avance,
  el examen y el cierre del curso.
- **Quien guarda un curso sin mencionar las secciones las deja como están,** igual que con los idiomas. Si el curso tiene
  secciones y cambia su lista de artículos, hay que enviarlas: nadie más sabe dónde va cada uno.
- **Cambian direcciones de la API:** `learning-paths` pasa a `courses`, y después vuelve con otro significado. El panel, el SDK
  y la academia salen en la misma versión, y no se conoce otro consumidor.
- **No se migran datos,** porque no hay rutas guardadas. Antes de cada despliegue se comprueba que `learning_paths` esté vacía
  y que ningún examen, avance ni certificado sea de una ruta. Si aparece alguno, hace falta una migración: se leería como
  una ruta de cursos.
- **El avance por artículo de antes se sigue leyendo.** Lo guardó 0.45.0 sin cursos, y eso cuenta como no haber terminado ninguno.
  Lo que guarda esta versión también lo puede leer 0.45.0, mientras conviven o si se vuelve atrás.
- **`academy/sections/:id` ya designa los temas de la academia.** Las secciones de un curso no tienen dirección propia: son el
  campo `sections` del curso.

### 6. Etapas

| Etapa | Qué incluye | Antes hace falta |
|---|---|---|
| 1. Cursos y secciones | «Curso» en la academia y en el panel; secciones en el editor y en la academia | Nada: la etapa 1 de ADR-0176, que cambió las mismas pantallas, ya está en `main` |
| 2. Rutas de cursos | Crear, ordenar y publicar rutas; su página, su avance y su certificado; las rutas en «Avance de tu empresa» | La etapa 1 |

La etapa 1 conviene publicarla **antes de la primera ruta en uso**, para que ningún cliente aprenda un nombre que después
cambia.

## Fuera de alcance

- Orden obligatorio, requisitos previos y fechas límite.
- Examen de una sección o de una ruta, y certificado de una sección.
- Rutas con cursos de varios productos.
- La duración de cada curso y para quién es. La investigación las recomienda, y no dependen de este ADR.

## Consecuencias

**Positivas**

- Un curso largo se entiende de un vistazo, y el nombre coincide con el que usan otras academias.
- El código y la pantalla usan las mismas palabras.
- Un producto con pocos artículos no ve niveles que no usa.

**Negativas**

- Quien use la API por su cuenta tiene que cambiar las direcciones. Las notas de la versión lo dicen.
- Los clientes que ya vieron «Rutas» encuentran otro nombre. Las notas de la versión lo explican.
- La ruta suma pantallas, permisos y pruebas, y sirve solo cuando hay varios cursos.

## Alternativas consideradas

- **Dejar «Ruta» para la lista de artículos y buscar otro nombre para el grupo de cursos.** Descartada: el dueño del
  producto eligió «Curso», y en otras academias «ruta» ya es el grupo.
- **Dejar `LearningPath` para el curso y llamar `CourseTrack` a la ruta nueva.** Descartada por el dueño del producto: el código
  diría una cosa y la pantalla otra, y no hay datos que lo justifiquen.
- **Usar temas en lugar de secciones.** Descartada: un tema ordena toda la academia y viene de los tickets. Una sección solo
  tiene sentido dentro de su curso.
- **Que una sección sea un curso pequeño, y el curso una ruta de ellos.** Descartada: cada parte tendría su propio estado y su
  certificado, y publicar un curso exigiría publicar todas sus partes.
- **Rutas que mezclan cursos y artículos sueltos.** Descartada por el dueño del producto: el avance «2 de 4» dejaría
  de decir cuánto falta.
