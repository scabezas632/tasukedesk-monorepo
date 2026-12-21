# ADR-0160: Colores del panel que se distinguen entre sí

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-12-21
- Aceptada: 2026-12-21 (dueño del producto, sobre una maqueta con el estado actual y la propuesta, en claro y en oscuro, de
  la tabla, el detalle y el kanban)
- Modifica: [ADR-0100](0100-paleta-oscura-sumi-y-anil-del-panel.md) (§2 y §4: valores oscuros del panel) y
  [ADR-0097](0097-tema-oscuro-del-panel-y-del-widget.md) (§8: el bermellón reservado para el sello de resuelto, solo en el panel)
- Relacionada con: [ADR-0158](0158-quien-escribe-en-la-conversacion.md) (§6: cuándo se muestra «Enviada»)

## Contexto
Las pruebas de color del panel miden el contraste de cada color contra su fondo. Ninguna medía la distancia entre dos colores
que significan cosas distintas. Por eso varios pares cumplían con AA y, aun así, eran casi el mismo color.

La distancia se mide en OKLab, multiplicada por 100: 0 es el mismo color, y por debajo de 5 cuesta distinguirlos.

| Par | Tema | Distancia |
|---|---|---|
| Sello de resuelto y cinta urgente | claro | 2.0 |
| «Enviada» y «No se pudo enviar» | claro | 2.0 |
| Nota interna y aviso | claro | 1.1 |
| Nota interna y aviso | oscuro | 2.3 |
| Cinta de la nota y borde del aviso | oscuro | 0.0 |
| Sello nuevo y sello en curso | oscuro | 5.3 |
| Panel del ticket y lista que está a su lado | oscuro | 2.2 |
| Cintas ALTA y NORM, con deuteranopía | oscuro | 3.6 |

El primer par es el más grave: un ticket resuelto, que no pide nada, llevaba el rojo de un ticket urgente.

## Decisión

### 1. Resuelto es verde
El rojo significa urgente, vencido o fallido, y nunca hecho. El sello de resuelto pasa a verde en los dos temas. La forma del
sello, el kanji 済 y el movimiento de estampado no cambian, y son los que conservan la identidad del hanko. `--seal-solved` se
usa solo en el sello, en su palabra y en el nodo de resuelto del editor del flujo de trabajo.

### 2. El estado de entrega tiene color propio y una marca
- «Enviada» usa `--color-success-ink`, un token nuevo, con una marca de verificación.
- «No se pudo enviar» y «No entregado» usan `--color-error-line`, con un triángulo de alerta. Ya no usan el color de la cinta
  urgente, que marca solo prioridad.

Las marcas son necesarias: con protanopía, el verde y el rojo del tema claro quedan a 5.3.

### 3. Valores
| Papel | Tema | Antes | Ahora |
|---|---|---|---|
| Sello de resuelto (`--seal-solved`) | claro | `#bf3a2d` | `#0e653f` |
| Nota interna (`--note-bg`) | claro | `#fff4cf` | `#ffecb0` |
| Fondo de aviso (`--color-warning-bg`) | claro | `#fef6d8` | `#ffecd4` |
| Borde de aviso (`--color-warning-line`) | claro | `#9a6700` | `#ba5d1d` |
| Sello de resuelto (`--seal-solved`) | oscuro | `#ff9a88` | `#8ee0ab` |
| Sello nuevo (`--seal-new`) | oscuro | `#9dbcff` | `#81daef` |
| Cinta ALTA (`--triage-high`) | oscuro | `#6b3024` | `#a64734` |
| Tinta de la cinta ALTA (`--triage-high-ink`) | oscuro | `#ffd9cf` | `#ffe6df` |
| Cinta NORM (`--triage-normal`) | oscuro | `#5c4a12` | `#483c13` |
| Nota interna (`--note-bg`) | oscuro | `#3b3013` | `#463708` |
| Fondo de aviso (`--color-warning-bg`) | oscuro | `#322c12` | `#3a250b` |
| Borde de aviso (`--color-warning-line`) | oscuro | `#d9a514` | `#eb9259` |
| Panel del ticket (`--color-surface-pane`) | oscuro | `#26221e` | `#2a2621` |
| Lo que flota (`--color-surface-pop`) | oscuro | `#2e2a25` | `#322d28` |
| Línea (`--color-line`) | oscuro | `#3b362f` | `#443d35` |

`--color-success-ink` es `#17602d` en claro y `#aeeac3` en oscuro, los valores que ya tenía la palabra de «Encendido»;
`--color-state-on-ink` pasa a ser un alias. Se eliminan `--brand-coral`, `--brand-amber` y `--brand-blue`, que nadie usaba.

### 4. Una prueba mide la distancia
`color-families.spec.ts` fija una distancia mínima para cada par de la tabla del contexto, en los dos temas, y para las cuatro
cintas también con protanopía y deuteranopía. También comprueba que el fondo de «En riesgo» no se confunda con ninguna cinta.

### 5. Lo que no cambia
- **El widget.** Conserva su sello bermellón: allí no hay cinta de prioridad con la que confundirlo.
- El índigo de lo que se puede presionar, las etiquetas y los tonos de los agentes.
- Los nombres de los tokens, salvo el nuevo y los tres eliminados.

## Consecuencias
- Un ticket resuelto lleva un color distinto en el panel y en el widget.
- Los fondos de aviso y de error quedan más cerca entre sí en claro (de 4.3 a 3.2) y en oscuro (de 7.2 a 5.8). Se distinguen
  por el borde, el ícono y las palabras.
- En oscuro, la acción llena sobre la capa que flota baja de 2.56:1 a 2.45:1. Se acepta por la misma razón que en ADR-0100: su
  texto blanco (5.56:1) la identifica.
- La palabra del sello cerrado mide 4.59:1 sobre la capa que flota y pasa a ser el texto más ajustado del tema oscuro.
- Un color nuevo con significado propio tiene que agregar su par a la prueba.

## Alternativas descartadas
- **Conservar el rojo del hanko y mover la cinta urgente.** El rojo ya significa urgencia y error en todo el panel, y es lo que
  se espera de él.
- **Diferenciar resuelto solo por la forma del sello.** En el kanban y en la tabla el color se ve antes que el kanji.
- **Usar solo color en el estado de entrega.** No alcanza para quien no distingue el rojo del verde.
