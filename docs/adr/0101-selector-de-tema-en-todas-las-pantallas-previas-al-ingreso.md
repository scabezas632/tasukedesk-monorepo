# ADR-0101: Selector de tema en todas las pantallas previas al ingreso

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-11-05
- Aceptada: 2026-11-05 (dueño del producto, con el marco «Agenda abierta» del inicio de sesión)
- Modifica: [ADR-0097](0097-tema-oscuro-del-panel-y-del-widget.md) (§4: dónde se elige el tema antes de entrar)

## Contexto
ADR-0097 §4 pone el selector de tema en el panel, junto a la acción de cerrar sesión, y, antes de entrar, solo en la
pantalla de inicio de sesión. `DESIGN.md` lo repetía: «ninguna otra pantalla lo lleva».

Antes de entrar hay más pantallas que el inicio de sesión: la invitación de un agente, la configuración inicial de una
instalación propia y las pantallas de la organización de un panel alojado (el formulario de la dirección, la organización
que no existe y la que no se pudo comprobar). Quien llega por un enlace de invitación ve el tema del sistema y no puede
cambiarlo hasta terminar de entrar. Con el tema oscuro forzado por el sistema, o con un claro que encandila de noche, eso
pesa justo en la primera impresión.

El marco «Agenda abierta» (aprobado el 2026-11-05) junta esas pantallas en un solo componente, `AuthFrame`, con la tapa
índigo a la izquierda y la página a la derecha. El selector tiene un lugar natural al pie de la tapa, en todas ellas.

## Decisión
1. **Dónde se elige:** en el panel, junto a la acción de cerrar sesión, y en **todas las pantallas previas al ingreso**: el
   inicio de sesión, la invitación, la configuración inicial y las pantallas de la organización. Lo dibuja el marco
   (`AuthFrame`), así que una pantalla nueva sobre el marco lo trae sin más.
2. **Dónde va en el marco:** al pie de la tapa índigo, con el aspecto del riel. Cuando el marco mide menos de 48 rem y la
   tapa se vuelve una franja arriba, el selector baja al pie de la página, con el aspecto de una superficie.
3. **Lo que no cambia de ADR-0097:** las opciones (Sistema, Claro, Oscuro), el valor por defecto (Sistema), dónde se guarda
   (`tasuke.theme` en `localStorage`, nunca en la API), el script del `head` que lo aplica antes de pintar y la etiqueta
   visible. Es la misma preferencia en todas las pantallas: lo que se elige antes de entrar sigue al entrar.
4. **Fuera de alcance:** el widget, que sigue el tema de la página que lo aloja (ADR-0097), y el catálogo de componentes
   (`/_design`), que tiene su propia vista previa del tema y muestra el marco sin selector.

## Consecuencias
- Las cuatro pantallas previas al ingreso se pueden ver en oscuro o en claro sin entrar, también al abrir una invitación.
- Una pantalla previa al ingreso que no use el marco (las páginas de error, cuando lleguen) tiene que pasarse al marco
  para cumplir esta decisión.
- `DESIGN.md` describe el selector en el pie del marco, y deja de decir que solo el inicio de sesión lo lleva.

## Alternativas descartadas
- **Dejarlo solo en el inicio de sesión:** es lo que dice ADR-0097 §4. Deja sin elección a quien llega por una invitación o
  configura la instalación, justo las personas que todavía no conocen el panel.
- **Un selector distinto en cada pantalla:** repite el mismo control con medidas distintas; el marco común lo resuelve una
  vez.
