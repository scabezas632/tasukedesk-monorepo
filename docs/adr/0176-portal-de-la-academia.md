# ADR-0176: Portal de la academia para cualquier empresa

- Estado: Aceptada (2026-12-28). La etapa 3 necesita su propia aceptación (§7)
- Implementación: Parcial (la etapa 1 está completa en Tasuke Desk: §1 a §5, con la guía y el ejemplo para copiar en
  `docs/06-integraciones.md`. La página de iBuilder que firma y entrega el token, §8, y su portal están encendidos en
  producción. Las etapas 2 y 3 no empezaron)
- Fecha: 2026-12-28
- Decidido por el dueño del producto, 2026-12-28:
  - Tasuke Desk ofrece un portal de academia personalizable, que cualquier empresa pueda usar de manera sencilla. No es un
    sitio de iBuilder.
  - Las etapas van en este orden: la cuenta del producto, el avance por empresa de quien trabaja con varias, y el código por
    correo (§8).
  - La sesión del cliente en el portal dura 8 horas, igual para todos los portales (§5).
  - Una organización con un solo portal usa el mismo dominio para los enlaces públicos de los certificados (§2).
- Modifica a:
  - [ADR-0170](0170-academia-para-clientes.md) (§8: `academy.…` deja de ser solo para páginas públicas; §10, en la etapa 2: la
    marca de quien sigue a su empresa puede valer para más de una)
  - [ADR-0023](0023-identidad-del-cliente-en-el-widget.md) (un segundo token del producto, que abre una sesión en el portal, y
    un token propio de Tasuke Desk para esa sesión)
  - [ADR-0044](0044-origenes-permitidos-del-widget.md) (el dominio de un portal encendido cuenta como origen permitido)
  - [ADR-0163](0163-marca-y-paginas-publicas.md) (el portal es una superficie más de la marca)
- Modificada por: [ADR-0182](0182-color-de-destacado-e-imagen-de-los-cursos.md) (§3: el portal usa el color de destacado de la marca, y sus
  cursos se ven con su imagen), [ADR-0183](0183-color-propio-del-encabezado-del-portal.md) (§3: el portal puede tener su propio color
  de encabezado), [ADR-0186](0186-portal-sin-columna-lateral.md) (§3: la portada va arriba, y ninguna página tiene columna lateral) y
  [ADR-0188](0188-direccion-propia-de-cada-pagina-de-la-academia.md) (§4: al entrar se vuelve a la página que se pidió)
- Modificaría la regla de oro 1 al aceptarse la etapa 3 (§7)
- Relacionada con: [ADR-0011](0011-autenticacion.md) (traspaso firmado de un solo uso, para agentes),
  [ADR-0030](0030-workspace-multi-tenant.md) (dominios propios en el servicio alojado),
  [ADR-0032](0032-contactos-resolucion-y-administracion.md) (contactos y empresas),
  [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (grupos de productos),
  [ADR-0172](0172-articulos-en-varios-idiomas.md) (idiomas),
  [ADR-0173](0173-comunicados-y-estado-del-servicio.md) (§8: dominios de las páginas de estado)

**En resumen:** hoy, para tener una academia, una empresa programa una página y pone ahí `<tasuke-academy>`. Con este ADR,
Tasuke Desk sirve esa página en un dominio de la empresa, con su marca. El cliente entra con la cuenta que ya tiene en el
producto y encuentra el mismo avance y los mismos certificados.

| Tema | Propuesta |
|---|---|
| Qué es | Una página que sirve Tasuke Desk, con la misma academia que se incrusta (§1) |
| De quién es | De un producto o de un grupo de productos (§1) |
| Dónde responde | En un dominio propio, que agrega quien opera la instalación (§2) |
| Qué se personaliza | Nombre, bienvenida, enlaces, idioma y marca, sin HTML ni CSS libre (§3) |
| Cómo entra el cliente | Con la cuenta del producto, por un token firmado de un solo uso (§4) |
| Cuánto dura la sesión | 8 horas (§5) |
| Quién ve a su empresa | Quien el producto marca, como hoy; en la etapa 2, para varias empresas (§6) |
| Empresa que no programa | Código por correo, en la etapa 3 (§7) |

## Contexto

La academia está completa dentro de un producto (ADR-0170, etapas 1 a 3). Quien quiere darle una dirección propia tiene que
construir, publicar y mantener un sitio que haga cuatro cosas: cargar la etiqueta, saber quién es el cliente, llevarlo a
iniciar sesión y traerlo de vuelta.

El 2026-12-28 se hizo ese sitio para iBuilder, en local y sin publicarlo. Dejó tres conclusiones:

- **Casi nada es propio de la empresa.** Cambian el logotipo, los textos y cómo se inicia sesión.
- **La vuelta desde el inicio de sesión es fácil de hacer mal.** La verificación encontró que una dirección mal configurada
  dejaba ejecutar un script. Si cada empresa la programa por su cuenta, cada una puede repetir el error.
- **Un sitio por empresa se atrasa.** La academia se actualiza sola con cada versión de Tasuke Desk, pero no lo que la rodea.

Ya existe casi todo lo demás: `<tasuke-academy>`, la identidad de clientes, la marca de las páginas públicas y los dominios de
las páginas de estado. Falta la sesión del cliente. Tasuke Desk nunca la tuvo, porque el producto le entrega un token nuevo
cada pocos minutos.

## Decisión

### 1. Qué es, y de quién

- **Es la misma academia.** El portal carga la etiqueta de esa instalación, así que cada versión lo actualiza entero. Lo que el
  cliente hizo en un lugar se ve en el otro.
- **Es de un producto o de un grupo,** como el widget (ADR-0116). El de un grupo reúne los artículos y las rutas de sus
  productos.
- **Lo configura quien ya administra la identidad de clientes:** el administrador del producto, o el de la organización si es
  de un grupo. Está en Tasuke Dojo, viene apagado, y cada cambio queda en la auditoría.
- **Solo tiene la academia.** «Mis consultas» y el botón de ayuda quedan fuera (ver «Fuera de alcance»).
- **No reemplaza a la academia incrustada.** Un producto puede tener las dos.
- **Los enlaces de las respuestas llevan al portal** mientras está encendido, si el producto no guardó otra dirección para su
  academia (ADR-0170 §8).

### 2. En qué dirección

- **Siempre en un dominio propio,** como `academy.tuempresa.com`. Sin dominio no se puede encender. En la dirección de la
  instalación está la sesión del equipo, y las dos no deben compartir origen.
- **Lo agrega quien opera la instalación,** en `ACADEMY_PUBLIC_URLS`, con las mismas reglas que los
  dominios de estado: solo el origen, `https`, con su registro DNS y su certificado. El administrador elige en el panel cuál
  usa. El diagnóstico de la instalación comprueba cada uno.
- **Un dominio, un portal.** Ahí responden solo el portal y lo que su academia necesita. Cualquier otra ruta, también las del
  panel, dice «Esta página no existe».
- **Puede ser también la dirección para clientes** (`CUSTOMER_PUBLIC_URL`). Una organización con un solo portal usa ese único
  nombre, y sus certificados se comparten con él. Las páginas públicas se siguen viendo sin iniciar sesión.
  - No se repite en `ACADEMY_PUBLIC_URLS`: el portal la puede elegir con solo definirla. El proxy de Compose no arranca con el
    mismo nombre dos veces.
  - Con varios portales, la dirección para clientes sigue siendo una por organización: la de uno de ellos, u otro nombre.
  - Conviene definirla antes de compartir el primer certificado. Un enlace compartido antes, con la dirección de la
    instalación, sigue sirviendo, porque lleva a la nueva (ADR-0170 §8).
- **En el servicio alojado** espera a que una organización pueda usar dominios propios (ADR-0030 §7).

### 3. Qué se personaliza

| En Dojo, «Portal de la academia» | Detalle |
|---|---|
| Nombre | El «Nombre de la academia» del producto. Un grupo no tiene uno, así que se escribe aquí |
| Dominio | Uno de los que agregó quien opera la instalación |
| Nombre de la cuenta | Va en el botón: «Entrar con iBuilder». El nombre del producto puede no decirle nada al cliente |
| Dirección de ingreso | La página del producto que lo identifica (§4) |
| Idioma | Español, inglés o el del navegador |
| Bienvenida | Un título y un párrafo de texto simple, para quien todavía no entró |
| Enlaces del encabezado | Hasta tres, `https`, con su texto |
| Fondo del encabezado | Opcional. Sin él, el de la marca ([ADR-0183](0183-color-propio-del-encabezado-del-portal.md)) |

- **El logotipo, los bordes y los demás colores no se vuelven a configurar.** El portal de un producto usa los de sus páginas
  públicas, que heredan de «Marca». El de un grupo usa la apariencia del grupo, porque un grupo no tiene una marca aparte
  (ADR-0163 §3), y lo que ahí falta sale de la organización.
- **Sin HTML, CSS ni scripts propios.** Correrían donde el cliente tiene su sesión. Quien necesite un diseño distinto puede
  seguir incrustando la etiqueta en su propio sitio.
- **Una vista previa** muestra la bienvenida y el encabezado antes de encenderlo, en computador y en teléfono.
- **El idioma lo elige el administrador:** español, inglés o el del navegador. Empieza en español, porque mucha gente tiene el
  navegador en inglés sin haberlo elegido (ADR-0172 §2). El selector de idioma de los artículos sigue igual. Con el del
  navegador, la bienvenida y los enlaces se pueden escribir también en inglés; lo que falte se ve en español.

### 4. Entrar con la cuenta del producto

El producto confirma quién es el cliente con un token firmado. Las claves son las que ya configuró en «Identidad de
clientes».

```
Portal     «Entrar con iBuilder» → crea la visita y guarda su número en ese navegador
Producto   recibe el número; si no hay sesión, pide iniciarla; firma el token con el número adentro
Navegador  entrega el token al portal en el cuerpo de un formulario
Portal     comprueba el token y la visita, entrega un código de un solo uso y abre la sesión
```

**Qué firma el producto**
- Los mismos datos que para el widget: `iss`, `sub`, `email`, `name` y, si corresponde, `company` y `companyScope`. **El `sub`
  tiene que ser el mismo** que usa el widget: de eso depende que el avance sea uno solo.
- Además, el número de la visita (`nonce`) y un identificador del token (`jti`).
- Su audiencia es propia: `tasuke-portal`, y ninguna otra a la vez. Un token del widget no abre una sesión, y uno del portal no
  sirve en el widget. Dura 5 minutos como máximo.

**Qué cuida**
- **El token se usa una vez.** Se recuerda hasta que vence, como en el traspaso de agentes.
- **Nunca va en una dirección,** donde quedaría en el historial, en los registros y en el sitio siguiente.
- **La visita tiene que terminar en el navegador que la empezó.** Hacen falta el número guardado al empezar y el código que se
  entrega al volver. Sin esa comprobación, alguien podría empezar una visita, enviarle el enlace a un cliente con sesión y
  quedarse con su acceso.
- **El portal no le dice al producto adónde volver.** El producto tiene configurada la dirección del portal, y así no hay una
  redirección que alguien pueda cambiar. Por su lado, el portal solo va a la «Dirección de ingreso» guardada, que es `https`.
- **Después de entrar se abre lo que se pidió:** el portal recuerda en la visita el artículo del enlace, y nada más.
- **Una visita vence a los 15 minutos,** para dar tiempo a recuperar una contraseña. Vencida, se empieza de
  nuevo.
- **Un fallo no dice la causa** al cliente. Queda en el registro como un código, sin el token, el nombre ni el correo.
- **Nadie es enviado a iniciar sesión sin pulsar el botón.** Si el producto no lograra identificarlo, las dos páginas se
  llamarían sin fin.

**Qué hace la empresa,** una sola vez: una página en su producto que exige sesión, firma el token y lo entrega. La
documentación trae un ejemplo completo para copiar. Si no usa el widget, además crea sus claves y configura la pública.

### 5. La sesión en el portal

- **La guarda Tasuke Desk,** y el navegador tiene solo un identificador al azar, en una cookie que ningún script lee y que vale
  solo para ese dominio.
- **Dura 8 horas,** una jornada, y no se renueva sola. Al vencer, la academia sigue en pantalla con un aviso. Si el cliente
  mantiene su sesión en el producto, vuelve a entrar con un clic.
- **«Salir» la termina** en el portal, no en el producto.
- **La academia no cambia.** El portal le entrega un token corto que emite Tasuke Desk para esa sesión, con emisor y
  audiencia propios (`tasuke-portal` y `tasuke-academy`). Dura 5 minutos como máximo y se comprueba contra la sesión en
  cada pedido. Abre las rutas de la academia y ninguna otra: ni los tickets ni nada del equipo (regla de oro 10).
- **Lo que dijo el producto vale hasta que vence la sesión.** Si le quita el acceso a alguien, esa persona puede seguir leyendo
  hasta 8 horas. Apagar el portal o cambiar la identidad de clientes termina todas las sesiones al instante.
- **La página no se guarda en caché, no se puede mostrar dentro de otra** y solo carga archivos de su propio dominio, salvo los
  videos, que salen del almacén de la instalación.

### 6. Quién ve qué

- **Lo suyo:** el contacto se encuentra por el `sub` del token, como hoy, y a él están atados el avance, los exámenes y los
  certificados. El portal no guarda nada de eso ni puede pedir lo de otra persona.
- **Lo de su empresa:** las condiciones de ADR-0170 §10 no cambian. El producto lo dice en el token con `companyScope`, la
  empresa está registrada en Tasuke Desk y el administrador encendió «Las empresas ven el avance de su gente».
  Una sesión sigue solo a la empresa que nombró el token: si la persona pasa a otra, deja de ver ese avance hasta que vuelva a entrar.

**Quien trabaja con varias empresas (etapa 2)**

Dentro del producto hay una empresa elegida, y el token nombra esa. En el portal no hay ninguna.

- El token del portal puede traer una lista de empresas, y de cada una si la persona la sigue. Con una sola, todo es como hoy.
- «Avance de tu empresa» muestra un selector con las que sigue y están registradas. Nunca suma dos.
- Elegir una no cambia a qué empresa pertenece la persona. Quien completó algo sigue apareciendo solo en la suya.
- La lista vale para el portal. El widget sigue con una empresa por token.

### 7. Código por correo (etapa 3)

Es para la empresa que no puede programar la página de §4. El cliente escribe su correo, recibe un código y entra.

Esta etapa **no quedó aceptada con el resto del ADR**. Antes hay que resolver:

- **La regla de oro 1.** Hoy dice que solo dos páginas públicas piden datos al cliente y qué avisos le llegan. Esta etapa suma
  una página y un correo. La propuesta es que la página pida solo el correo y el código, y que el correo lleve solo el código.
- **Quién puede entrar.** Se propone que sean los contactos que ese producto ya conoce y los correos de un dominio que
  pertenece a una empresa registrada (ADR-0092), nunca cualquiera. La página responde lo mismo si el correo puede entrar o no.
- **Que siga siendo una sola persona.** Quien ya entró con la cuenta del producto tiene que llegar al mismo contacto por su
  correo, sin crear otro avance.
- **Qué no abre.** Un correo no dice si la persona sigue a su empresa, así que esa marca nunca viene de un código.
- **Topes** de envíos y de intentos por correo y por dirección de red, y una instalación con correo saliente.

### 8. Etapas

| Etapa | Entrega | Condición para seguir |
|---|---|---|
| 1. Portal con la cuenta del producto | §1 a §5, con la vista previa, el ejemplo para copiar y la guía de instalación | iBuilder con su portal en uso |
| 2. Varias empresas | La lista de empresas y el selector (§6) | — |
| 3. Código por correo | §7 | Su propia aceptación, con el cambio de la regla de oro 1 |

La etapa 1 ya muestra el avance de la empresa a quien trabaja con una sola, si su producto lo envía.

**iBuilder, el primero**
- Necesita la página que firma y entrega el token. La vuelta desde su inicio de sesión, hecha el 2026-12-28 y todavía sin
  publicar, sirve para volver a esa página.
- Hoy su token lleva nombre, correo y proyectos, pero no la empresa ni `companyScope`. Sin ellos cada cliente ve lo suyo, y
  nadie ve el avance de su empresa. Falta decidir qué roles de iBuilder reciben la marca.
- El sitio que se hizo ese día no se publica. Sus pantallas y sus casos de prueba son la base de la etapa 1.

## Consecuencias

**A favor**
- Una empresa tiene su portal sin construir ni mantener un sitio.
- Todos los portales se actualizan con la instalación, y una corrección de seguridad llega a todos a la vez.
- La parte delicada, volver del inicio de sesión, se hace y se prueba una sola vez.
- La sesión del cliente queda disponible si más adelante se quiere un portal con «Mis consultas».

**En contra**
- Tasuke Desk pasa a tener sesiones de clientes, con lo que eso exige: vencimiento, cierre, topes y limpieza.
- La etapa 1 todavía pide un desarrollo a la empresa, aunque chico. Hasta la etapa 3 no es sencillo para quien no programa.
- Cada portal necesita un registro DNS y a quien opera la instalación.
- Un cliente al que su producto le quitó el acceso puede seguir leyendo unas horas (§5).
- Es otro lugar donde ver la academia, y sus pantallas se prueban en dos contextos.

## Alternativas consideradas

- **Un sitio por empresa, en su propio repositorio.** Descartada: es lo que se hizo para iBuilder, y cada mejora habría que
  copiarla y desplegarla empresa por empresa.
- **Una plantilla que cada empresa publica.** Descartada por lo mismo: se copia una vez y después se atrasa.
- **Servirlo en la dirección de la instalación, sin dominio.** Descartada: compartiría origen con la sesión del equipo.
- **Pedirle al producto un token nuevo cada pocos minutos, como el widget, y no tener sesión.** Descartada: solo funciona si el
  portal y el producto comparten dominio, y obliga a cada empresa a abrir su API a otro origen.
- **Usar el mismo token del widget para entrar.** Descartada: es un token que un script de la página puede leer, y uno robado
  pasaría de valer minutos a valer una sesión.
- **OpenID Connect con el proveedor de identidad de la empresa.** Queda para después. Es un estándar, y a quien ya tiene un
  proveedor le ahorra programar la página de §4. Pero no todas lo tienen, y el identificador que entrega puede no ser el del
  widget, lo que partiría el avance en dos. Se suma como otra forma de entrar cuando una empresa lo pida.
- **Empezar por el código por correo.** Descartada como primera etapa: no asegura que quien entra tenga cuenta en el producto,
  que es lo que pide iBuilder, y cambia una regla de oro.

## Fuera de alcance

- «Mis consultas» y el botón de ayuda en el portal. El portal de clientes completo sigue en el
  [roadmap](../08-roadmap.md) y necesita su propio ADR.
- Usuarios y contraseñas propios de Tasuke Desk para los clientes.
- La lectura sin cuenta, que es la etapa 4 de ADR-0170.
- Que quien sigue a su empresa abra o descargue el certificado de otra persona. Hoy ve quién aprobó y cuándo.
- Páginas propias dentro del portal.

## Preguntas abiertas

Ninguna que frene la etapa 1. Lo que falta para la etapa 3, como quién puede entrar con un código, está en §7.
