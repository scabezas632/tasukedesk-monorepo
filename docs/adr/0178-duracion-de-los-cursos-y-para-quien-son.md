# ADR-0178: Cuánto dura un curso y para quién es

- Estado: Aceptada (2026-12-28)
- Implementación: Completa (2026-12-28)
- Fecha: 2026-12-28
- Decidido por el dueño del producto, 2026-12-28:
  - La academia muestra los dos datos antes de empezar un curso.
  - La duración se calcula sola: suma los videos y el tiempo de lectura. Nadie la escribe.
  - «Para quién es» es una línea que escribe el editor. Informa, y no le esconde el curso a nadie.
- Modifica a:
  - [ADR-0177](0177-cursos-secciones-y-rutas-de-cursos.md) (§1 y §4: lo que un curso dice de sí mismo y lo que se ve de él)
- Relacionada con: [ADR-0170](0170-academia-para-clientes.md) (§5) y [ADR-0172](0172-articulos-en-varios-idiomas.md) (§5)

**En resumen:** antes de empezar, el cliente lee si el curso le sirve y si tiene tiempo:

> **Primeros pasos en la obra**
> Para quien registra el día a día en terreno
> 4 artículos · unos 12 minutos

## Contexto

La investigación del 2026-12-28 sobre plataformas de cursos recomendó estos dos datos, y el ADR-0177 los dejó fuera de su
alcance. Hoy un curso muestra su título, su descripción y cuántos artículos tiene. Cuatro artículos pueden ser cinco
minutos o una hora.

## Decisión

### 1. La duración

| De qué | Cómo se calcula |
|---|---|
| Un artículo | Las palabras de su texto, a 200 por minuto, más lo que duran sus videos. Se redondea al minuto, y nunca es menos de uno |
| Una sección, un curso o un tema | La suma de los artículos que el cliente ve en él |
| Una ruta | La suma de los cursos que el cliente ve en ella |

- **Es la del idioma en que se lee.** Si el artículo no está en ese idioma, cuenta el original, que es el que se abre.
- **No cuenta las imágenes ni el examen.** Cuánto se tarda en un examen depende de la persona, y la academia ya dice cuántas
  preguntas tiene.
- **Un artículo repetido en dos cursos de una ruta cuenta en los dos.** Es la suma de lo que dice cada curso.
- **No se guarda.** Sale de lo publicado y queda en la memoria de la API por publicación, como las palabras del buscador
  (ADR-0170 §4). Lo que ya está publicado la tiene desde el primer día, sin migrar nada.

### 2. Para quién es

- Es una línea opcional de hasta 120 caracteres, por ejemplo «Para quien administra la cuenta».
- La tiene el curso, no la ruta ni la sección.
- Se escribe una vez en cada idioma, junto al título y la descripción. Si en uno falta, en ese idioma no se muestra. El curso se
  sigue leyendo traducido, porque la línea no es obligatoria.
- No da ni quita permisos, y no ordena ni filtra la lista.

### 3. Dónde se ven

| Lugar | Duración | Para quién es |
|---|---|---|
| Lista de cursos | Sí, mientras no lo empezó; después dice cuánto avanzó | Sí |
| Página del curso | Sí, y también la de cada sección y cada artículo | Sí |
| Lista y página de rutas | Sí, la de la ruta y la de cada curso | En el curso que sigue |
| Temas, buscador y artículo abierto | La del artículo | No |
| Tasuke Dojo | En «Como lo ve el cliente» | Se escribe en el curso, y está en la vista previa |

La vista previa de Dojo cuenta los artículos en su idioma original, así que en el otro idioma puede variar en un minuto o dos.

### 4. API

Solo se agregan campos, así que quien ya usa la API no cambia nada:

- `minutes` en los artículos, las secciones, los cursos y las rutas que lee el cliente, y en las listas de artículos y de cursos
  de Dojo, donde es `null` si no hay nada publicado.
- `audience` en el curso. Quien lo guarda sin mencionarlo lo deja como estaba, igual que los idiomas y las secciones.

## Fuera de alcance

- Que «para quién es» filtre, recomiende o esconda cursos.
- Escribir la duración a mano, o corregir la calculada.
- Medir cuánto tarda de verdad cada persona.
- Decir cuánto falta en un curso empezado.

## Consecuencias

**Positivas**

- El cliente elige sabiendo si el curso es para él y si tiene tiempo.
- La duración no se desactualiza: cambia al publicar otra versión del artículo.
- El editor nota un curso demasiado largo mientras lo arma.

**Negativas**

- Es una estimación. Quien practica mientras lee tarda más, y por eso dice «unos».
- Después de iniciar la API, la primera persona que abre la academia espera a que se lean los textos de los cursos.
- «Para quién es» se puede quedar sin traducir. Dojo lo marca como traducción incompleta.

## Alternativas consideradas

- **Que el editor escriba la duración.** Descartada por el dueño del producto: alguien tendría que acordarse de cambiarla.
- **Guardar la cuenta de palabras al publicar.** Descartada: pide una migración para lo ya publicado, y leer los textos una vez
  por proceso alcanza.
- **Mostrar «para quién es» en el original cuando falta la traducción**, como el título de una sección. Descartada: un título
  hace falta para entender el curso, y esta línea no.
- **Una lista fija de perfiles** en lugar de una línea libre. Descartada por ahora: solo sirve si después filtra o recomienda.
