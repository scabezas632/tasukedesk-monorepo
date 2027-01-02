import type { ChangelogRelease } from '../utils/changelog';

/**
 * «Cambios recientes»: what each version brought, in plain words for the people who use the panel, newest first. It travels inside the panel's image, so the page always shows
 * the changes of the version it belongs to. Every release adds its entry on top, in Spanish and in English, with the day of its release notes (docs/16, docs/17), and each
 * change names its `area`: the application it belongs to, or `general` when it is of the whole panel or of more than one. A test
 * fails while a version of the release notes is missing here. The technical side of a release (API, migrations, configuration) stays in the release notes.
 */

export const RELEASES: readonly ChangelogRelease[] = [
  {
    version: '0.54.0',
    date: '2027-01-02',
    changes: [
      {
        area: 'desk',
        title: { es: 'Confirmar antes de descargar un archivo sin revisar', en: 'Confirm before downloading an unchecked file' },
        text: {
          es: 'Si el antivirus no pudo revisar un archivo, por ejemplo porque tiene contraseña, al descargarlo verás un aviso y decidirás si continúas. Al cliente se le pregunta lo mismo en su consulta. Si respondes por correo, el archivo le llega adjunto, sin esa pregunta.',
          en: 'When the antivirus could not check a file, for example because it has a password, you see a notice as you download it and decide whether to go on. Customers are asked the same in their request. If you reply by e-mail, the file arrives attached, without that question.',
        },
      },
    ],
  },
  {
    version: '0.53.0',
    date: '2027-01-02',
    changes: [
      {
        area: 'desk',
        title: { es: 'Los clientes pueden enviar archivos aunque el antivirus no responda', en: 'Customers can send files even when the antivirus does not answer' },
        text: {
          es: 'Antes recibían un error. Ahora su mensaje llega igual y el archivo queda bloqueado hasta que se analice. Mientras tanto, el cliente lee «Estamos revisando este archivo»; si no pasa el análisis, lee «No pudimos aceptar este archivo», y tú puedes pedirle otro. Si adjuntas un archivo tú, tendrás que intentarlo de nuevo cuando el antivirus vuelva.',
          en: 'They used to get an error. Now their message arrives anyway and the file stays blocked until it is checked. Meanwhile the customer reads that the file is being checked; if it does not pass, they read that it could not be accepted, and you can ask for another one. If you attach a file yourself, you have to try again once the antivirus is back.',
        },
      },
      {
        area: 'desk',
        title: { es: 'El antivirus ya no se detiene en cada actualización', en: 'The antivirus no longer stops with every update' },
        text: {
          es: 'En las instalaciones con Kubernetes se reiniciaba con cada versión nueva y durante cerca de un minuto nadie podía adjuntar archivos. Desde la próxima actualización seguirá encendido, salvo que cambie el propio antivirus.',
          en: 'In installations with Kubernetes it restarted with every new version, and for about a minute nobody could attach files. From the next update on it stays up, unless the antivirus itself changes.',
        },
      },
    ],
  },
  {
    version: '0.52.1',
    date: '2027-01-02',
    changes: [
      {
        area: 'general',
        title: { es: 'Un borrado de datos también llega a Slack, Linear y Gmail', en: 'An erasure of data also reaches Slack, Linear and Gmail' },
        text: {
          es: 'Está desde la versión 0.52.0. Cuando se borran los datos de una persona, también se eliminan sus mensajes de Slack, sus correos de Gmail van a la papelera y sus issues de Linear se vacían o se eliminan. Si algo no se pudo eliminar, «Privacidad» dice por qué y deja reintentarlo.',
          en: 'It is there since version 0.52.0. When the data of a person is erased, their Slack messages are deleted too, their Gmail e-mails go to the trash and their Linear issues are emptied or deleted. If something could not be deleted, “Privacy” says why and lets you try again.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Los archivos adjuntos se pueden revisar con un antivirus', en: 'Attached files can be checked by an antivirus' },
        text: {
          es: 'Está desde la versión 0.52.0, si quien administra la instalación lo activó. Cada archivo nuevo se revisa antes de que alguien pueda descargarlo o enviarlo, y uno infectado queda bloqueado. Si el antivirus no puede revisar un archivo, verás «No se pudo analizar»: ábrelo solo si confías en quien lo envió.',
          en: 'It is there since version 0.52.0, if whoever runs the installation turned it on. Each new file is checked before anybody can download or send it, and an infected one is blocked. If the antivirus cannot check a file, it is marked as not scanned: open it only if you trust whoever sent it.',
        },
      },
      {
        area: 'desk',
        title: { es: 'El antivirus empieza con las firmas al día', en: 'The antivirus starts with up-to-date signatures' },
        text: {
          es: 'Después de reiniciarse, el antivirus podía trabajar unos diez minutos con una lista de virus antigua. Ahora usa la nueva apenas la descarga.',
          en: 'After a restart, the antivirus could work for about ten minutes with an old list of viruses. Now it uses the new one as soon as it is downloaded.',
        },
      },
    ],
  },
  {
    version: '0.52.0',
    date: '2027-01-02',
    changes: [
      {
        area: 'general',
        title: { es: 'Alguien puede atender lo que una persona pide sobre sus datos', en: 'Somebody can attend what a person asks about their data' },
        text: {
          es: 'El administrador de la organización elige en «Personas» a un responsable de privacidad. Esa persona registra las solicitudes en «Privacidad», ve cuándo vencen y puede entregar los datos a quien los pide, corregirlos, congelarlos o borrarlos. Un borrado empieza un día después de confirmarlo, y hasta entonces se puede cancelar.',
          en: 'The administrator of the organization chooses a privacy officer in “People”. That person registers the requests in “Privacy”, sees when they are due and can give the data to whoever asks for it, correct it, freeze it or erase it. An erasure starts a day after it is confirmed, and can be cancelled until then.',
        },
      },
      {
        area: 'general',
        title: { es: 'Cada organización decide cuánto guarda sus datos', en: 'Each organization decides how long it keeps its data' },
        text: {
          es: 'En «Retención de datos», el administrador elige cuánto se guardan los tickets terminados, los clientes sin tickets y la auditoría. Antes de guardar un plazo, la página dice cuántos tickets alcanza. Mientras nadie lo guarde, no se borra nada.',
          en: 'In “Data retention”, the administrator chooses how long finished tickets, customers without tickets and the audit trail are kept. Before a period is saved, the page says how many tickets it reaches. Nothing is erased until somebody saves one.',
        },
      },
      {
        area: 'general',
        title: { es: 'Tasu habla según su categoría', en: 'Tasu speaks by its category' },
        text: {
          es: 'Si en «Marca» se eligió una categoría para Tasu, el panel te saluda distinto al iniciar sesión y agrega una frase cuando no hay nada que mostrar.',
          en: 'If a category was chosen for Tasu in “Brand”, the panel greets you in another way when you sign in and adds a line when there is nothing to show.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Arma tableros con los gráficos que necesitas', en: 'Build dashboards with the charts you need' },
        text: {
          es: 'En «Informes», los supervisores y administradores de un producto crean tableros: eligen qué medir, cómo agruparlo y quién lo ve, y ubican cada tarjeta donde quieran. Cada producto empieza con uno, «General».',
          en: 'In “Reports”, the supervisors and administrators of a product create dashboards: they choose what to measure, how to group it and who sees it, and place each card wherever they want. Every product starts with one, “General”.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Tableros de varios productos', en: 'Dashboards of several products' },
        text: {
          es: 'En «Organización», «Informes», quien supervisa dos o más productos puede ver sus cifras juntas en un mismo tablero.',
          en: 'In “Organization”, “Reports”, whoever supervises two or more products can see their figures together in one dashboard.',
        },
      },
      {
        area: 'desk',
        title: { es: '«Tiempo en estado» ahora es un tablero', en: '“Time in status” is a dashboard now' },
        text: {
          es: 'Está entre los tableros de cada producto, con las mismas cifras y para las mismas personas. Como los demás, se puede editar.',
          en: 'It is among the dashboards of each product, with the same figures and for the same people. Like the others, it can be edited.',
        },
      },
      {
        area: 'desk',
        title: { es: 'De una cifra a sus tickets', en: 'From a figure to its tickets' },
        text: {
          es: 'Elige una cifra o una barra de un tablero y se abre la lista de los tickets que la forman. También puedes ver cada gráfico como tabla y descargarla en CSV.',
          en: 'Choose a figure or a bar of a dashboard and the list of the tickets behind it opens. You can also see each chart as a table and download it as CSV.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Un ticket puede decir «Datos eliminados»', en: 'A ticket can say “Data erased”' },
        text: {
          es: 'Es el de una persona que pidió que se borraran sus datos. Conserva su número, sus fechas y sus tiempos para las estadísticas, pero ya no tiene textos ni archivos, y no admite cambios.',
          en: 'It is the ticket of a person who asked for their data to be erased. It keeps its number, its dates and its times for the statistics, but it has no texts or files any more, and cannot be changed.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Un ticket puede decir «Datos congelados»', en: 'A ticket can say “Frozen data”' },
        text: {
          es: 'Es el de una persona que pidió que sus datos se guarden sin usarse. Nadie puede leerlo ni responderlo, salvo el responsable de privacidad, que solo lo lee. Si la persona escribe otra vez, se abre un ticket nuevo que se atiende como siempre.',
          en: 'It is the ticket of a person who asked for their data to be kept without being used. Nobody can read or answer it, except the privacy officer, who can only read it. If the person writes again, a new ticket opens and is attended as usual.',
        },
      },
    ],
  },
  {
    version: '0.51.0',
    date: '2026-12-31',
    changes: [
      {
        area: 'dojo',
        title: { es: 'El portal de la academia tiene un diseño nuevo', en: 'The academy portal has a new design' },
        text: {
          es: 'El video y el texto usan todo el ancho, sin una columna al costado. En una lección, los pasos del curso están al lado del video. «Mi avance» junta los cursos en marcha y los certificados, y «Salir» está en el menú de tres puntos.',
          en: 'The video and the text use the whole width, with no column beside them. In a lesson, the steps of the course are next to the video. “My progress” brings together the courses under way and the certificates, and “Sign out” is in the menu of three dots.',
        },
      },
      {
        area: 'dojo',
        title: { es: 'El buscador encuentra cursos y lo que dicen los videos', en: 'The search finds courses and what the videos say' },
        text: {
          es: 'En el portal, tus clientes encuentran también los cursos. En toda academia encuentran además los artículos cuyo video dice lo que buscan, y el video empieza en ese momento. Para eso, el video tiene que tener subtítulos.',
          en: 'In the portal, your customers also find the courses. In every academy they also find the articles whose video says what they look for, and the video starts at that moment. For that, the video needs subtitles.',
        },
      },
      {
        area: 'dojo',
        title: { es: 'Puedes compartir el enlace a un curso', en: 'You can share the link to a course' },
        text: {
          es: 'Cada página del portal tiene su propia dirección: un curso, una ruta, un tema o un artículo. Quien abre el enlace llega a esa página después de iniciar sesión.',
          en: 'Each page of the portal has its own address: a course, a path, a topic or an article. Whoever opens the link gets to that page after signing in.',
        },
      },
      {
        area: 'dojo',
        title: { es: '«Hazlo ahora»: del artículo a la pantalla que explica', en: '“Do it now”: from the article to the screen it explains' },
        text: {
          es: 'En el editor de un artículo puedes escribir el nombre y la dirección de la pantalla que explica. En el portal, el artículo termina con un botón que la abre en otra pestaña. La dirección es la misma para todos tus clientes, así que no puede llevar datos de una cuenta.',
          en: 'In the editor of an article you can write the name and the address of the screen it explains. In the portal, the article ends with a button that opens it in another tab. The address is the same for all your customers, so it cannot carry data of one account.',
        },
      },
    ],
  },
  {
    version: '0.50.0',
    date: '2026-12-30',
    changes: [
      {
        area: 'dojo',
        title: { es: 'El video de la academia se puede expandir', en: 'The video of the academy can be expanded' },
        text: {
          es: 'En el portal, la barra del video tiene un botón nuevo, «Expandir video»: esconde lo que dice el video y le da ese lugar. «Reducir video» lo devuelve. El curso sigue a la vista, y el navegador recuerda la elección.',
          en: 'In the portal, the bar of the video has a new button, “Expand video”: it hides what the video says and gives the video that place. “Reduce video” brings it back. The course stays in sight, and the browser remembers the choice.',
        },
      },
      {
        area: 'general',
        title: { es: 'Los cambios recientes, por aplicación', en: 'Recent changes, by application' },
        text: {
          es: 'En esta página, los cambios de cada versión se agrupan ahora en Desk, Dojo y Shirase. Los que son de todo el panel, o de más de una aplicación, están en «General».',
          en: 'On this page, the changes of each version are now grouped into Desk, Dojo and Shirase. The ones of the whole panel, or of more than one application, are in “General”.',
        },
      },
    ],
  },
  {
    version: '0.49.0',
    date: '2026-12-30',
    changes: [
      {
        area: 'dojo',
        title: { es: 'Más imágenes para tus cursos, por categoría', en: 'More images for your courses, by category' },
        text: {
          es: 'En el curso de Dojo, «Cambiar imagen» muestra ahora 108 dibujos en nueve categorías, como Construcción, Salud o Finanzas. Cada uno se puede elegir con fondo oscuro o claro. Los cursos que ya tienes conservan su imagen.',
          en: 'In the course in Dojo, “Change image” now shows 108 drawings in nine categories, such as Construction, Health or Finance. Each one can be chosen on a dark or a light background. The courses you already have keep their image.',
        },
      },
      {
        area: 'dojo',
        title: { es: 'El portal puede tener su propio color de encabezado', en: 'The portal can have its own header colour' },
        text: {
          es: 'Si no eliges nada, el portal de la academia sigue usando el de tu marca. Para darle otro, cámbialo en la configuración del portal, en Dojo: el botón de ayuda y las demás páginas no cambian.',
          en: 'If you choose nothing, the academy portal still uses the one of your brand. To give it another, change it in the settings of the portal, in Dojo: the help button and the other pages do not change.',
        },
      },
      {
        area: 'general',
        title: { es: 'Tasu se viste según tu empresa', en: 'Tasu dresses for your company' },
        text: {
          es: 'En «Marca» puedes elegir a Tasu con casco y herramientas de obra, o dejar al de siempre. Tus clientes lo ven en el widget y en la academia, y tu equipo ve en este panel el de la organización.',
          en: 'In “Brand” you can choose Tasu with a hard hat and building tools, or leave the usual one. Your customers see it in the widget and the academy, and your team sees the one of the organization in this panel.',
        },
      },
    ],
  },
  {
    version: '0.48.0',
    date: '2026-12-29',
    changes: [
      {
        area: 'dojo',
        title: { es: 'El portal de la academia se ve distinto', en: 'The academy portal looks different' },
        text: {
          es: 'Si tu organización tiene el portal, sus secciones ahora se distinguen mejor y en el teléfono los pasos del curso empiezan plegados. «Cursos» separa los que están en curso, los que faltan empezar y los terminados, y al terminar uno tu cliente ve con cuál seguir.',
          en: 'If your organization has the portal, its sections are now easier to tell apart, and on a phone the steps of the course start folded. “Courses” separates the ones in progress, to begin and finished, and when your customer finishes one they see which to go on with.',
        },
      },
      {
        area: 'dojo',
        title: { es: 'Cada curso tiene su imagen', en: 'Every course has its image' },
        text: {
          es: 'En el portal, cada curso ya muestra un dibujo, sin que hagas nada. Si prefieres otro, en el curso de Dojo puedes elegir entre doce, subir una imagen tuya o volver al automático.',
          en: 'In the portal, every course already shows a drawing, without you doing anything. If you prefer another one, in the course in Dojo you can choose among twelve, upload an image of yours or go back to the automatic one.',
        },
      },
      {
        area: 'dojo',
        title: { es: 'Un color de destacado en «Marca»', en: 'A highlight colour in “Brand”' },
        text: {
          es: 'Es opcional. En el portal de la academia señala dónde seguir: el botón, el avance y el paso actual. Si se distingue poco del encabezado, «Marca» te avisa y te propone otro.',
          en: 'It is optional. In the academy portal it marks where to go on: the button, the progress and the current step. If it is hard to tell from the header, “Brand” warns you and suggests another.',
        },
      },
      {
        area: 'dojo',
        title: { es: 'El video tiene su propio engranaje', en: 'The video has its own gear' },
        text: {
          es: 'La calidad, los subtítulos, el audio y la velocidad se eligen sobre la imagen, también a pantalla completa. En Dojo ves los mismos controles que tu cliente.',
          en: 'Quality, subtitles, audio and speed are chosen over the picture, also in full screen. In Dojo you see the same controls as your customer.',
        },
      },
      {
        area: 'dojo',
        title: { es: 'El título va arriba del video', en: 'The title goes above the video' },
        text: {
          es: 'Un artículo se lee ahora en este orden: título, resumen, video y texto. En el portal, además, tu cliente puede leer lo que dice el video a su lado y presionar una línea para ir a ese momento.',
          en: 'An article now reads in this order: title, summary, video and text. In the portal, your customer can also read what the video says beside it, and press a line to go to that moment.',
        },
      },
    ],
  },
  {
    version: '0.47.0',
    date: '2026-12-29',
    changes: [
      {
        area: 'dojo',
        title: { es: 'Cada artículo lleva su video arriba de todo', en: 'Every article has its video at the top' },
        text: {
          es: 'En Dojo, «Agrega un video» está ahora arriba del texto, y ahí mismo lo ve tu cliente, con su portada. Un artículo lleva un solo video, el mismo en todos los idiomas. Mientras se convierte puedes seguir escribiendo.',
          en: 'In Dojo, “Add a video” is now above the text, and that is where your customer sees it, with its cover. An article has one video, the same in every language. You can go on writing while it is converted.',
        },
      },
      {
        area: 'dojo',
        title: { es: 'Subtítulos y audio en cada idioma', en: 'Subtitles and audio in each language' },
        text: {
          es: 'Puedes subir los subtítulos de un video en un archivo, corregirlos línea por línea y descargarlos. También puedes subir solo el audio en otro idioma, sin grabar otro video. Tu cliente elige qué escucha y qué lee.',
          en: 'You can upload the subtitles of a video in a file, correct them line by line and download them. You can also upload only the audio in another language, without recording another video. Your customer chooses what to hear and what to read.',
        },
      },
      {
        area: 'dojo',
        title: { es: 'GIF en los artículos', en: 'GIFs in the articles' },
        text: {
          es: 'Para mostrar un paso corto, agrega un GIF en el texto como cualquier imagen. Se puede pausar, y a quien pidió menos movimiento en su equipo se le muestra quieto.',
          en: 'To show a short step, add a GIF to the text like any other image. It can be paused, and whoever asked for less motion on their device sees it still.',
        },
      },
      {
        area: 'dojo',
        title: { es: 'Qué es un artículo, un curso y una ruta', en: 'What an article, a course and a path are' },
        text: {
          es: 'Las tres páginas de Dojo lo explican en una línea, para saber por dónde empezar.',
          en: 'The three pages of Dojo explain it in one line, so you know where to start.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Excel antiguos, si tu organización los acepta', en: 'Old Excel files, if your organization takes them' },
        text: {
          es: 'Un archivo .xls puede entrar en los tickets si no tiene macros ni contraseña. Si los tiene, se rechaza y se explica cómo enviarlo. Lo activa quien administra la instalación.',
          en: 'An .xls file can come into the tickets if it has no macros and no password. If it does, it is refused, with an explanation of how to send it. Whoever runs the installation turns it on.',
        },
      },
    ],
  },
  {
    version: '0.46.0',
    date: '2026-12-29',
    changes: [
      {
        area: 'dojo',
        title: { es: 'La academia ahora tiene cursos, con secciones', en: 'The academy now has courses, with sections' },
        text: {
          es: 'Lo que en Dojo se llamaba «Rutas» ahora se llama «Cursos», y tus clientes leen el mismo nombre. Con «Agregar sección» puedes dividir un curso largo en partes con título, y el cliente ve cuánto lleva de cada una. Un curso corto puede seguir sin secciones.',
          en: 'What Dojo called “Paths” is now called “Courses”, and your customers read the same name. With “Add section” you can divide a long course into parts with a title, and the customer sees how far they are in each. A short course can still go without sections.',
        },
      },
      {
        area: 'dojo',
        title: { es: 'Rutas para juntar varios cursos', en: 'Paths to bring several courses together' },
        text: {
          es: '«Rutas» es ahora una lista ordenada de cursos, por ejemplo todo lo que necesita quien recién empieza. Un curso puede estar en varias rutas, y completarlo una vez cuenta en todas. Si quieres, la ruta da su propio certificado. En la academia aparecen solo cuando publicas una.',
          en: '“Paths” is now an ordered list of courses, for example everything somebody needs when they start. A course can be in several paths, and completing it once counts in all of them. If you want, the path gives a certificate of its own. The academy shows them only once you publish one.',
        },
      },
      {
        area: 'dojo',
        title: { es: 'Cuánto dura un curso y para quién es', en: 'How long a course takes and who it is for' },
        text: {
          es: 'Antes de empezar, tus clientes ven cuánto dura cada artículo, curso y ruta. Se calcula solo, con el texto y los videos. En cada curso puedes escribir además «Para quién es», una línea que ayuda a elegir.',
          en: 'Before they start, your customers see how long each article, course and path takes. It is worked out from the text and the videos. In each course you can also write “Who it is for”, a line that helps them choose.',
        },
      },
    ],
  },
  {
    version: '0.45.0',
    date: '2026-12-28',
    changes: [
      {
        area: 'dojo',
        title: { es: 'Tu academia, en su propio sitio', en: 'Your academy, in a site of its own' },
        text: {
          es: 'En Dojo, «Portal de la academia» le da a la academia de un producto, o de un grupo, una dirección propia con tu marca. Tus clientes entran con la cuenta que ya tienen y encuentran el mismo avance y los mismos certificados. Viene apagado: lo configura el administrador, que lo ve en una vista previa antes de encenderlo. Necesita un dominio y una página en tu producto.',
          en: 'In Dojo, “Academy portal” gives the academy of a product, or of a group, an address of its own with your brand. Your customers sign in with the account they already have and find the same progress and the same certificates. It comes turned off: the administrator sets it up and sees it in a preview before turning it on. It needs a domain and a page in your product.',
        },
      },
      {
        area: 'shirase',
        title: { es: 'Qué enlace cambia al dar una dirección de estado', en: 'Which link changes when you give a status address' },
        text: {
          es: 'Si le das a una página de estado la dirección que otra dejó de mostrar, el panel te dice antes de guardar qué página abre hoy ese enlace.',
          en: 'If you give a status page the address that another one no longer shows, the panel tells you before saving which page that link opens today.',
        },
      },
      {
        area: 'shirase',
        title: { es: 'New Relic, con la indicación completa', en: 'New Relic, with the whole instruction' },
        text: {
          es: 'Para recibir los servicios con el nombre de cada entidad, todas las alertas tienen que tener una. Shirase ahora lo dice al conectar.',
          en: 'To receive the services with the name of each entity, every alert has to have one. Shirase now says so when you connect it.',
        },
      },
    ],
  },
  {
    version: '0.44.0',
    date: '2026-12-28',
    changes: [
      {
        area: 'general',
        title: { es: 'Tus clientes eligen el tamaño del texto', en: 'Your customers choose the size of the text' },
        text: {
          es: 'En el widget, el botón «Aa» de la cabecera deja agrandar o achicar el texto, hasta un 150 %. En la academia, los botones están arriba en cada página. Cambia solo el texto de la ayuda, no el del producto, y el navegador recuerda la elección.',
          en: 'In the widget, the “Aa” button of the header lets them make the text larger or smaller, up to 150 %. In the academy, the buttons are at the top of every page. Only the text of the help changes, not that of the product, and the browser remembers the choice.',
        },
      },
      {
        area: 'shirase',
        title: { es: 'La configuración de la organización, también en Shirase', en: 'The settings of the organization, in Shirase too' },
        text: {
          es: 'Si administras la organización, el menú de Shirase tiene ahora los productos y sus grupos, la marca, las páginas públicas, las personas y el acceso. Son las mismas páginas de Desk, sin salir de Shirase.',
          en: 'If you administer the organization, the menu of Shirase now has the products and their groups, the brand, the public pages, the people and the access. They are the same pages of Desk, without leaving Shirase.',
        },
      },
      {
        area: 'shirase',
        title: { es: 'Direcciones de estado que ya nadie usa', en: 'Status addresses that nobody uses any more' },
        text: {
          es: 'Una página de estado ya no rechaza una dirección que ninguna otra muestra. Y si otra sí la usa, el panel te dice cuál.',
          en: 'A status page no longer refuses an address that no other one shows. And when another one does use it, the panel tells you which.',
        },
      },
      {
        area: 'shirase',
        title: { es: 'New Relic avisa con un nombre que reconoces', en: 'New Relic tells you with a name you recognize' },
        text: {
          es: 'El texto que Shirase te da para New Relic nombra ahora la política de alertas, que siempre está. Si ya lo tenías conectado, lo anterior sigue funcionando.',
          en: 'The text that Shirase gives you for New Relic now names the alert policy, which is always there. If it was already connected, the former one keeps working.',
        },
      },
    ],
  },
  {
    version: '0.43.0',
    date: '2026-12-28',
    changes: [
      {
        area: 'shirase',
        title: { es: 'Una página de estado para tus clientes', en: 'A status page for your customers' },
        text: {
          es: 'En Shirase, «Página de estado» tiene una por sistema y una general. Quien tenga el enlace ve, sin iniciar sesión, cómo está cada componente, los incidentes abiertos, las mantenciones por venir y los últimos 90 días. Vienen apagadas: las enciende el administrador de la organización, y antes el panel le muestra qué se hace público. Un comunicado para algunas empresas nunca sale ahí.',
          en: 'In Shirase, “Status page” has one per system and a general one. Whoever has the link sees, without signing in, how each component is, the open incidents, the maintenances to come and the last 90 days. They come turned off: the administrator of the organization turns them on, and the panel shows first what becomes public. A bulletin for some companies never shows there.',
        },
      },
      {
        area: 'shirase',
        title: { es: 'Los últimos 90 días, como prefieras', en: 'The last 90 days, as you prefer' },
        text: {
          es: 'Una página puede contarlos con una lista por mes o con una barra por día para cada componente. Lo elige el administrador de la organización, y el panel recomienda la barra cuando hay una herramienta de monitoreo conectada.',
          en: 'A page can tell them with a list by month or with a bar per day for each component. The administrator of the organization chooses, and the panel recommends the bars when a monitoring tool is connected.',
        },
      },
      {
        area: 'shirase',
        title: { es: 'Una dirección fácil de recordar', en: 'An address that is easy to remember' },
        text: {
          es: 'Cada página termina en un nombre corto que se puede cambiar, y los enlaces anteriores llevan al nuevo. También puede tener su propio dominio, como status.tuempresa.com, si quien opera la instalación lo agrega.',
          en: 'Each page ends in a short name that can be changed, and the former links lead to the new one. It can also have a domain of its own, such as status.yourcompany.com, if whoever operates the installation adds it.',
        },
      },
      {
        area: 'shirase',
        title: { es: 'Sabes quién lo leerá antes de publicar', en: 'Know who will read it before you publish' },
        text: {
          es: 'El diálogo para publicar un comunicado nombra también las páginas de estado que lo mostrarán, y «Componentes» dice qué se ve en una. Si abres a todas las empresas uno que era para algunas, el panel te avisa que cualquiera podrá leerlo.',
          en: 'The dialog that publishes a bulletin also names the status pages that will show it, and “Components” says what is seen in one. If you open to every company one that was for some, the panel warns you that anybody will be able to read it.',
        },
      },
    ],
  },
  {
    version: '0.42.0',
    date: '2026-12-27',
    changes: [
      {
        area: 'shirase',
        title: { es: 'Tu monitoreo prepara el aviso', en: 'Your monitoring prepares the notice' },
        text: {
          es: 'En Shirase, el administrador de la organización puede conectar New Relic, Datadog, Grafana, Alertmanager u otra herramienta. Cuando algo falla, el incidente espera en «Por revisar» con sus componentes y un texto listo para corregir. Tú dices si está «Con problemas» o «Caído» y decides si se publica: una alerta nunca publica ni cierra nada.',
          en: 'In Shirase, the administrator of the organization can connect New Relic, Datadog, Grafana, Alertmanager or another tool. When something fails, the incident waits in “To review” with its components and a text ready to correct. You say whether it has problems or is down, and decide whether it is published: an alert never publishes or closes anything.',
        },
      },
      {
        area: 'shirase',
        title: { es: 'Entérate apenas llega una alerta', en: 'Know as soon as an alert arrives' },
        text: {
          es: 'Quien publica recibe un aviso con sonido en el panel, estés en Desk, Dojo o Shirase, y también en la campana. Si activaste los mensajes directos de Slack, te llega ahí. En el teléfono, ese borrador se revisa en una sola pantalla.',
          en: 'Whoever publishes gets a notice with a sound in the panel, be it in Desk, Dojo or Shirase, and in the bell too. If you turned on the direct messages of Slack, it reaches you there. On a phone, that draft is reviewed in a single screen.',
        },
      },
      {
        area: 'shirase',
        title: { es: 'Una falla, un solo incidente', en: 'One failure, a single incident' },
        text: {
          es: 'Las alertas que siguen se suman al incidente abierto. Si una trae otro componente, la página lo sugiere y tú lo agregas o lo ignoras. Y si la misma falla llegó como varios borradores, puedes juntarlos en uno o sumarlos a un incidente publicado.',
          en: 'The alerts that follow join the open incident. When one brings another component, the page suggests it and you add it or ignore it. And when the same failure arrived as several drafts, you can join them in one or add them to a published incident.',
        },
      },
      {
        area: 'shirase',
        title: { es: 'Cuando todo se recupera', en: 'When everything recovers' },
        text: {
          es: 'Un incidente publicado te sugiere pasar a «En observación» cuando se recuperan todas sus alertas. Un borrador que nadie publicó se descarta solo al día siguiente. Todo borrador descartado queda guardado en «Descartados», con quién lo hizo y cuándo.',
          en: 'A published incident suggests moving to “Monitoring” once all its alerts have recovered. A draft that nobody published is discarded by itself the next day. Every discarded draft is kept in “Discarded”, with who did it and when.',
        },
      },
      {
        area: 'general',
        title: { es: 'Los textos largos ya no tapan un botón', en: 'Long texts no longer cover a button' },
        text: {
          es: 'En una lista donde se eligen varias opciones, como la de la encuesta de satisfacción, un texto largo quedaba escrito sobre lo que tenía al lado. Ahora se corta donde termina la lista.',
          en: 'In a list where several options are chosen, as the one of the satisfaction survey, a long text was written over what stood beside it. Now it is cut where the list ends.',
        },
      },
    ],
  },
  {
    version: '0.41.0',
    date: '2026-12-27',
    changes: [
      {
        area: 'shirase',
        title: { es: 'Tasuke Shirase: avisa antes de que te escriban', en: 'Tasuke Shirase: tell customers before they write' },
        text: {
          es: 'El menú suma una tercera aplicación, Shirase. Ahí se publican los incidentes y las mantenciones, y los clientes los ven en la ayuda, antes de abrir un ticket. Cada uno ve solo lo que afecta a su sistema, y un comunicado puede ser solo para algunas empresas. Quien tiene un rol en Desk, salvo Lector, puede escribir borradores. Para publicar hace falta el rol Publicador, que da el administrador de la organización.',
          en: 'The menu has a third application, Shirase. Incidents and maintenances are published there, and customers see them in the help, before opening a ticket. Each one sees only what affects their system, and a bulletin can be for some companies only. Whoever has a role in Desk, except Viewer, can write drafts. Publishing takes the Publisher role, which the administrator of the organization gives.',
        },
      },
      {
        area: 'shirase',
        title: { es: 'A cuántas personas les pasa lo mismo', en: 'How many people it happens to' },
        text: {
          es: 'Ante un incidente, un cliente puede decir «Me pasa lo mismo» sin abrir un ticket. Shirase muestra cuántas personas lo dijeron, y la mesa de ayuda puede ver quiénes son.',
          en: 'When there is an incident, a customer can say “This affects me too” without opening a ticket. Shirase shows how many people said it, and the help desk can see who they are.',
        },
      },
      {
        area: 'shirase',
        title: { es: 'Los tickets de un incidente, juntos', en: 'The tickets of an incident, together' },
        text: {
          es: 'Vincula un ticket a un comunicado desde el ticket, o varios a la vez desde el comunicado. Los que el cliente abre por ese problema ya llegan vinculados. Después puedes responder a todos con una sola respuesta, también cuando el incidente se resuelve.',
          en: 'Link a ticket to a bulletin from the ticket, or several at once from the bulletin. Those a customer opens about that problem arrive already linked. Then you can answer them all with a single reply, also when the incident is resolved.',
        },
      },
      {
        area: 'dojo',
        title: { es: 'Artículos, rutas y exámenes en español y en inglés', en: 'Articles, learning paths and exams in Spanish and in English' },
        text: {
          es: 'En Dojo, un artículo puede estar en los dos idiomas, y cada uno se publica por separado. Si cambia el original, la traducción queda «Por actualizar» hasta que alguien la corrija o marque «Sigue al día». El cliente elige en qué idioma leer, y lo que completa en uno vale para el otro.',
          en: 'In Dojo, an article can be in both languages, and each one is published on its own. When the original changes, the translation is left “To update” until somebody corrects it or marks it “Still up to date”. The customer chooses the language to read in, and what they complete in one counts for the other.',
        },
      },
      {
        area: 'dojo',
        title: { es: 'La configuración compartida, también en Dojo', en: 'The shared settings, in Dojo too' },
        text: {
          es: 'Los temas, la marca, la identidad de clientes, los productos, las personas y el acceso están ahora en los dos menús, para quien ya los administraba en Desk. Ya no hace falta salir de Dojo para preparar una academia.',
          en: 'The topics, the brand, the customer identity, the products, the people and the sign-in are now in both menus, for whoever already managed them in Desk. There is no need to leave Dojo to set up an academy.',
        },
      },
      {
        area: 'dojo',
        title: { es: 'Encuentra un tema al lado de los artículos', en: 'Find a topic beside the articles' },
        text: {
          es: 'En Dojo, los temas al lado de los artículos son un árbol que se pliega, con un buscador cuando hay muchos. Y al buscar un artículo, aparece una sola vez aunque esté en varios temas.',
          en: 'In Dojo, the topics beside the articles are a tree that folds, with a search when there are many. And an article you search for appears only once, even when it is in several topics.',
        },
      },
      {
        area: 'general',
        title: { es: 'Los nombres largos se leen completos', en: 'Long names can be read in full' },
        text: {
          es: 'Al elegir temas o etiquetas en una lista larga, un nombre de varios renglones quedaba escrito sobre el siguiente. Ahora cada uno ocupa su lugar.',
          en: 'When choosing topics or tags in a long list, a name of several lines was written over the next one. Now each one takes its own room.',
        },
      },
    ],
  },
  {
    version: '0.40.0',
    date: '2026-12-26',
    changes: [
      {
        area: 'dojo',
        title: { es: 'Tasuke Dojo, la academia para tus clientes', en: 'Tasuke Dojo, the academy for your customers' },
        text: {
          es: 'El menú tiene un selector nuevo, Desk y Dojo. En Dojo el equipo escribe artículos para los clientes, con imágenes y videos, y los ordena en rutas que pueden terminar en un examen y un certificado. Quien tiene un rol en un producto puede leer lo publicado. Para escribir hace falta ser Autor, y para publicar, Editor: esos roles los da el administrador de la organización.',
          en: 'The menu has a new switch, Desk and Dojo. In Dojo the team writes articles for customers, with images and videos, and puts them in order in learning paths that can end in an exam and a certificate. Whoever has a role in a product can read what is published. Writing takes the Author role and publishing, the Editor one: the administrator of the organization gives them.',
        },
      },
      {
        area: 'dojo',
        title: { es: 'Artículos sugeridos antes de abrir un ticket', en: 'Articles suggested before a ticket is opened' },
        text: {
          es: 'Mientras un cliente escribe su consulta en el widget, puede ver hasta tres artículos que quizás la resuelvan. Siempre puede enviarla igual. Viene apagado: lo enciende el administrador del producto en la Configuración de Dojo.',
          en: 'While a customer writes their request in the widget, they can see up to three articles that may solve it. They can always send it anyway. It is off by default: the product administrator turns it on in the Settings of Dojo.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Qué leyó el cliente, junto a su ticket', en: 'What the customer read, next to their ticket' },
        text: {
          es: 'El ticket muestra los artículos que el cliente abrió en las 24 horas anteriores y si dijo que le sirvieron, para no recomendarle lo mismo. Su ficha en Contactos muestra los últimos que abrió. Y con «Insertar artículo» puedes enlazar uno en tu respuesta, cuando el producto tiene una página para su academia.',
          en: 'The ticket shows the articles the customer opened in the 24 hours before it and whether they said they helped, so that you do not recommend the same again. Their page in Contacts shows the last ones they opened. And with “Insert article” you can link one in your reply, when the product has a page for its academy.',
        },
      },
      {
        area: 'dojo',
        title: { es: 'La academia dentro de tu producto', en: 'The academy inside your product' },
        text: {
          es: 'Un producto puede tener una página con todos sus artículos, un buscador y las rutas, donde cada cliente ve su avance y sus certificados. Si el administrador lo enciende, quien sigue la capacitación de una empresa ve también qué completó su gente. La página la agrega quien desarrolla el producto.',
          en: 'A product can have a page with all its articles, a search and the learning paths, where each customer sees their progress and their certificates. If the administrator turns it on, whoever follows the training of a company also sees what its people completed. Whoever develops the product adds the page.',
        },
      },
      {
        area: 'dojo',
        title: { es: 'Certificados con la marca de tu producto', en: 'Certificates with the brand of your product' },
        text: {
          es: 'Quien aprueba un examen o completa una ruta puede recibir un certificado con el logotipo y los colores del producto. El administrador elige su diseño en la Configuración de Dojo: el encabezado, el marco, la medalla, el título y la firma. Si la persona lo hace público, lleva un código QR para comprobar que es auténtico.',
          en: 'Whoever passes an exam or completes a learning path can get a certificate with the logo and the colours of the product. The administrator chooses its design in the Settings of Dojo: the header, the frame, the medal, the title and the signature. If the person makes it public, it carries a QR code to check that it is authentic.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Las bandejas cargan más al bajar', en: 'Queues load more as you scroll' },
        text: {
          es: 'La bandeja, las derivaciones, el triage y cada columna del kanban ya no tienen un botón para ver más: lo que sigue aparece solo mientras bajas. Y la lista ya no se acorta cuando se actualiza.',
          en: 'The inbox, the escalations, the triage queue and each kanban column no longer have a button to see more: what follows appears by itself as you scroll down. And the list no longer gets shorter when it refreshes.',
        },
      },
      {
        area: 'general',
        title: { es: '«Agentes» ahora es «Personas»', en: '“Agents” is now “People”' },
        text: {
          es: 'El administrador de la organización ve ahí todos los roles de cada persona, los de Desk y los de Dojo, y la busca por nombre, aplicación o producto. Quien solo tiene un rol en Dojo nunca ve un ticket.',
          en: 'The administrator of the organization sees there every role of each person, those of Desk and those of Dojo, and finds them by name, application or product. Whoever only has a role in Dojo never sees a ticket.',
        },
      },
    ],
  },
  {
    version: '0.39.0',
    date: '2026-12-24',
    changes: [
      {
        area: 'desk',
        title: { es: 'El historial del correo, como conversación', en: 'The history of an e-mail, as a conversation' },
        text: {
          es: 'Cuando un correo trae una cadena anterior, el ticket la muestra en «Historial del correo», mensaje por mensaje, con quién escribió y cuándo. Ya no hace falta descargar un archivo para leerla. Los autores y las fechas vienen del texto del correo, sin verificar.',
          en: 'When an e-mail brings an earlier thread, the ticket shows it in “E-mail history”, message by message, with who wrote and when. There is no need to download a file to read it. Authors and dates come from the text of the e-mail, not verified.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Más imágenes, y en su lugar', en: 'More images, and in their place' },
        text: {
          es: 'Se aceptan las imágenes cuyo nombre dice otro formato, como las que pega Outlook, y también BMP, TIFF y AVIF. Las imágenes pegadas en un correo de Outlook se ven en su lugar del mensaje. Vale para los correos y archivos que lleguen desde ahora.',
          en: 'Images whose name says another format are accepted, like the ones Outlook pastes, and so are BMP, TIFF and AVIF. The images pasted in an Outlook e-mail show in their place in the message. It applies to the e-mails and files that arrive from now on.',
        },
      },
      {
        area: 'desk',
        title: { es: 'La pausa en espera interna alcanza a los tickets abiertos', en: 'The on-hold pause reaches open tickets' },
        text: {
          es: 'Al activar «Pausar en espera interna» en el SLA de un producto, los tickets abiertos recuperan el tiempo que ya pasaron en espera, por ejemplo mientras estaban derivados. Si tu producto ya la tenía activada, un administrador tiene que desactivarla y volver a activarla una vez.',
          en: 'When you turn on “Pause while on internal hold” in the SLA of a product, open tickets get back the time they already spent on hold, for example while they were escalated. If your product already had it on, an administrator has to turn it off and on again once.',
        },
      },
    ],
  },
  {
    version: '0.38.0',
    date: '2026-12-24',
    changes: [
      {
        area: 'desk',
        title: { es: 'Lo que se resuelve por tema, en otros sistemas', en: 'What is resolved by topic in other systems' },
        text: {
          es: 'Con una clave de API que tenga «Leer métricas», otro sistema de tu empresa puede leer cuántos tickets se resolvieron cada día por tema, cuántos cumplieron el SLA y cuánto tiempo pasaron en cada estado. También puede contar solo los que tengan ciertas etiquetas. Solo recibe conteos y nombres de temas, nunca el contenido de un ticket.',
          en: 'With an API key that has “Read metrics”, another system of your company can read how many tickets were resolved each day by topic, how many met the SLA and how long they spent in each status. It can also count only the ones with certain tags. It only gets counts and topic names, never the content of a ticket.',
        },
      },
    ],
  },
  {
    version: '0.37.0',
    date: '2026-12-23',
    changes: [
      {
        area: 'desk',
        title: { es: 'Los indicadores de soporte, en otros sistemas', en: 'Support indicators in other systems' },
        text: {
          es: 'Con una clave de API que tenga «Leer métricas», otro sistema de tu empresa puede leer cada día los tickets creados, los pendientes, la satisfacción y cuánto se resuelve a tiempo en la mesa de ayuda, en las derivaciones y en las solicitudes internas. Solo recibe conteos, nunca el contenido de un ticket.',
          en: 'With an API key that has “Read metrics”, another system of your company can read every day the tickets created, the ones pending, satisfaction and how much is resolved on time by the help desk, in escalations and in internal requests. It only gets counts, never the content of a ticket.',
        },
      },
    ],
  },
  {
    version: '0.36.0',
    date: '2026-12-22',
    changes: [
      {
        area: 'general',
        title: { es: 'Una sola marca para todo lo que ve el cliente', en: 'One brand for everything the customer sees' },
        text: {
          es: 'El logotipo, los colores y el radio de los bordes se cargan una vez en «Marca», una entrada nueva del menú, y los usan el widget, la encuesta de satisfacción y el formulario de datos. Cada producto hereda la marca de la organización y puede tener la suya.',
          en: 'The logo, the colours and the corner radius are set once in “Brand”, a new entry of the menu, and the widget, the satisfaction survey and the details form use them. Each product inherits the brand of the organization and can have its own.',
        },
      },
      {
        area: 'desk',
        title: { es: 'La encuesta y el formulario, a tu manera', en: 'The survey and the form, your way' },
        text: {
          es: 'La encuesta de satisfacción y el formulario de datos tienen un diseño nuevo. En «Páginas públicas», junto a «Marca», se eligen el encabezado, el fondo, la calificación con caras o números y los textos en español y en inglés, con una vista previa.',
          en: 'The satisfaction survey and the details form have a new design. In “Public pages”, next to “Brand”, you choose the header, the background, ratings with faces or numbers and the texts in Spanish and in English, with a preview.',
        },
      },
      {
        area: 'desk',
        title: { es: 'El cliente puede corregir lo que envió', en: 'Customers can correct what they sent' },
        text: {
          es: 'Desde el mismo enlace del formulario, el cliente agrega archivos o usa «Reemplazar» en lo que ya respondió, si nadie lo cambió después, y ve hasta cuándo puede hacerlo. El historial del ticket dice qué completó, qué reemplazó y dónde agregó archivos, y un archivo reemplazado sigue en el ticket.',
          en: 'From the same link of the form, customers add files or use “Replace” on what they already answered, if nobody changed it since, and see until when they can do it. The history of the ticket says what they completed, what they replaced and where they added files, and a replaced file stays in the ticket.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Archivos más grandes y de Microsoft Project', en: 'Larger files, and Microsoft Project ones' },
        text: {
          es: 'Si está activado en tu instalación, los clientes pueden enviar archivos de más de 10 MB y archivos de Microsoft Project por correo, por el widget y por el formulario. Además, el widget ya acepta los mismos tipos de archivo que el resto de Tasuke Desk.',
          en: 'If it is turned on in your installation, customers can send files over 10 MB and Microsoft Project files by e-mail, from the widget and from the form. Also, the widget now takes the same types of file as the rest of Tasuke Desk.',
        },
      },
    ],
  },
  {
    version: '0.35.0',
    date: '2026-12-21',
    changes: [
      {
        area: 'desk',
        title: { es: 'Las derivaciones, como la bandeja', en: 'Escalations that look like the inbox' },
        text: {
          es: '«Derivaciones» y «Mis derivaciones» abren en «Abiertas» y tienen una pestaña por estado. «Vencidas» y «En riesgo» muestran las derivaciones que apuran, y «Asignadas a mí» deja solo las tuyas. Cada fila muestra el SLA, el estado, el equipo y el responsable, y quien puede tomar una derivación lo hace en un clic.',
          en: '“Escalations” and “My escalations” open on “Open” and have a tab per state. “Breached” and “At risk” show the escalations that are pressing, and “Assigned to me” keeps only yours. Each row shows the SLA, the state, the team and the assignee, and whoever can take an escalation does it in one click.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Ordenar por cualquier columna', en: 'Sort by any column' },
        text: {
          es: 'En la bandeja y en las derivaciones, la cabecera de cada columna ordena la lista, también la de un campo personalizado: un clic ordena, otro invierte y un tercero vuelve al orden habitual. En el tablero y en el teléfono, lo mismo está en «Orden».',
          en: 'In the inbox and in the escalations, the header of every column sorts the list, a custom field’s too: one click sorts, another reverses and a third goes back to the usual order. On the board and on a phone, the same is in “Sort”.',
        },
      },
      {
        area: 'desk',
        title: { es: 'El ticket ampliado conserva su número', en: 'An expanded ticket keeps its number' },
        text: {
          es: 'Al ampliar un ticket, su sello, su número y su asunto quedan al principio de la barra de arriba. Además, las columnas de los campos personalizados de la bandeja vuelven a alinearse con su cabecera.',
          en: 'When a ticket is expanded, its seal, its number and its subject stay at the start of the bar at the top. Also, the custom field columns of the inbox line up with their headers again.',
        },
      },
    ],
  },
  {
    version: '0.34.0',
    date: '2026-12-21',
    changes: [
      {
        area: 'desk',
        title: { es: 'La bandeja, más fácil de leer', en: 'An inbox that is easier to read' },
        text: {
          es: 'La bandeja abre en «Activos» y tiene una pestaña por estado con su cantidad: los tickets resueltos y cerrados están en sus pestañas. Cada dato tiene un lugar fijo, los filtros van en una sola línea con «Vencidos» y «En riesgo» a la vista, y «Asignarme» toma un ticket en un clic. En el kanban, una columna vacía ocupa una franja angosta donde se puede soltar una tarjeta. Las columnas y la densidad están en «Vista».',
          en: 'The inbox opens on “Active” and has a tab per status with its count: solved and closed tickets are in their own tabs. Every fact has a fixed place, the filters are on a single line with “Breached” and “At risk” in sight, and “Assign to me” takes a ticket in one click. In the kanban, an empty column is a narrow strip where a card can still be dropped. Columns and density are under “View”.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Resuelto es verde', en: 'Solved is green' },
        text: {
          es: 'El sello de un ticket resuelto pasa a verde, para que el rojo signifique solo urgente, vencido o fallido. Las notas internas y los avisos ya no se parecen, y una respuesta enviada lleva una marca distinta de la que no pudo salir.',
          en: 'The seal of a solved ticket is now green, so that red only means urgent, breached or failed. Internal notes and warnings no longer look alike, and a reply that was sent carries a different mark from one that could not go out.',
        },
      },
      {
        area: 'desk',
        title: { es: 'El número y el sello, siempre a la vista', en: 'The number and the seal, always in sight' },
        text: {
          es: 'Al desplazar un ticket largo, su número y el sello de su estado quedan en la barra de arriba. Los campos usan todo el ancho y las etiquetas ocupan una línea.',
          en: 'As a long ticket scrolls, its number and the seal of its status stay in the bar at the top. The fields use the whole width and the tags take one line.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Cambiar de producto sin mezclar tickets', en: 'Switching products without mixing tickets' },
        text: {
          es: 'Al elegir otro producto, el ticket o la derivación que estaba abierta se cierra y se ve la lista del producto elegido, sin los filtros que eran del anterior. Cada pestaña del navegador conserva su producto.',
          en: 'Choosing another product closes the open ticket or escalation and shows the list of the chosen product, without the filters that belonged to the previous one. Each browser tab keeps its own product.',
        },
      },
    ],
  },
  {
    version: '0.33.1',
    date: '2026-12-18',
    changes: [
      {
        area: 'desk',
        title: { es: 'Correcciones y mejoras', en: 'Fixes and improvements' },
        text: {
          es: 'La barra de arriba del ticket, con «Derivar», «Más acciones», «Ampliar» o «Reducir», las flechas y el cierre, se queda fija mientras se desplaza el ticket, así esos botones están siempre a mano.',
          en: 'The bar at the top of the ticket, with “Escalate”, “More actions”, “Expand” or “Reduce”, the arrows and the close, stays in place while the ticket scrolls, so those buttons are always at hand.',
        },
      },
    ],
  },
  {
    version: '0.33.0',
    date: '2026-12-17',
    changes: [
      {
        area: 'desk',
        title: { es: 'Se ve quién escribe cada mensaje', en: 'See who wrote each message' },
        text: {
          es: 'En la conversación del ticket, lo que escribe el cliente va a la izquierda y lo que responde la mesa de ayuda, a la derecha, cada mensaje con la marca de quien lo escribió. Arriba de cada mensaje se leen el nombre, el lado («Cliente», «Solicitante» o «Mesa de ayuda») y la hora. Las solicitudes internas siguen la misma idea. «Enviada» aparece unos segundos cuando sale una respuesta y después se va.',
          en: 'In the ticket conversation, what the customer writes sits on the left and what the help desk answers on the right, each message with the mark of who wrote it. The top of each message shows the name, the side (“Customer”, “Requester” or “Help desk”) and the time. Internal requests follow the same idea. “Sent” shows for a few seconds when a reply leaves, then goes away.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Tasu y el sello en la vista previa del widget', en: 'Tasu and the seal in the widget preview' },
        text: {
          es: 'La vista previa del widget suma «Vacío» y «Resuelta», para ver a Tasu y el sello 済 tal como los verán los clientes. Al cambiar uno de esos interruptores, la vista previa muestra dónde aparece.',
          en: 'The widget preview adds “Empty” and “Solved”, to see Tasu and the 済 seal as customers will. Turning one of those switches shows where it appears.',
        },
      },
    ],
  },
  {
    version: '0.32.0',
    date: '2026-12-17',
    changes: [
      {
        area: 'desk',
        title: { es: 'Adjuntos en los asistentes de IA', en: 'Attachments in AI assistants' },
        text: {
          es: 'Un asistente de IA puede leer y descargar los adjuntos de los mensajes que ya puede leer: ve las imágenes y los archivos de texto, y baja cualquier archivo con un enlace que sirve una sola vez. En los archivos de texto se reemplaza el correo del cliente. Está apagado por defecto: la organización lo habilita por cliente en «Asistentes de IA» y por producto con su interruptor «Adjuntos». Cada adjunto obtenido queda en el historial del ticket, como «vía Claude».',
          en: 'An AI assistant can read and download the attachments of the messages it can already read: it sees images and text files, and downloads any file through a link that works only once. The customer’s e-mail is replaced in text files. It is off by default: the organization enables it per client in “AI assistants” and per product with its “Attachments” switch. Every attachment obtained is recorded in the ticket’s history, such as “via Claude”.',
        },
      },
    ],
  },
  {
    version: '0.31.0',
    date: '2026-12-16',
    changes: [
      {
        area: 'desk',
        title: { es: 'Modificar tickets desde los asistentes de IA', en: 'Change tickets from AI assistants' },
        text: {
          es: 'Además de responder, un asistente de IA puede cambiar el estado (nunca a cerrado), el tema, el asignado, la prioridad, las etiquetas y los campos de un ticket, dejar notas internas, derivar a otro equipo y crear el issue de Linear, en nombre del agente. Está apagado por defecto: la organización lo habilita por cliente en «Asistentes de IA» y por producto con sus interruptores, y puede fijar cuántas modificaciones hace cada agente por hora. Lo que hizo un asistente lleva su nombre, como «vía Claude», en el historial y en las notas.',
          en: 'Besides replying, an AI assistant can change a ticket’s status (never to closed), topic, assignee, priority, tags and fields, add internal notes, escalate to another team and create the Linear issue, on the agent’s behalf. It is off by default: the organization enables it per client in “AI assistants” and per product with its switches, and can set how many changes each agent makes per hour. What an assistant did carries its name, such as “via Claude”, in the history and in the notes.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Aviso cuando termina el ticket de origen', en: 'A notice when the origin ticket ends' },
        text: {
          es: 'Una solicitud interna muestra cuándo se resolvió, se cerró o se descartó el ticket que la originó, y su asignado recibe un aviso. Una automatización puede correr en ese momento, por ejemplo para resolver la solicitud y dejar una nota.',
          en: 'An internal request shows when the ticket it came from was solved, closed or discarded, and its assignee gets a notice. An automation can run at that moment, for example to solve the request and leave a note.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Tema y etiquetas en las derivaciones', en: 'Topic and tags in escalations' },
        text: {
          es: 'La tabla y el kanban de las derivaciones muestran, debajo del asunto, el tema y las etiquetas del ticket.',
          en: 'The escalations table and Kanban show the ticket’s topic and tags below the subject.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Sin espacio en blanco en «Probar con un ticket»', en: 'No blank gap in “Try it on a ticket”' },
        text: {
          es: 'Al probar una regla, los selectores como «Derivado a» o «Solicitud a» ya no dejan un espacio en blanco grande encima de «Número de ticket».',
          en: 'When trying a rule, selectors such as “Escalated to” or “Request to” no longer leave a large blank gap above “Ticket number”.',
        },
      },
    ],
  },
  {
    version: '0.30.0',
    date: '2026-12-16',
    changes: [
      {
        area: 'desk',
        title: { es: 'Responder a los clientes desde los asistentes de IA', en: 'Reply to customers from AI assistants' },
        text: {
          es: 'Un asistente de IA como Claude, ChatGPT o Cursor puede responder a un ticket en nombre del agente. Está apagado por defecto: la organización lo habilita por cliente en «Asistentes de IA» y por producto con «Responder desde asistentes de IA», y puede fijar cuántas respuestas por hora envía cada agente. Cada respuesta sale 60 segundos después, se puede deshacer en el panel y se ve «vía» el asistente que la escribió.',
          en: 'An AI assistant such as Claude, ChatGPT or Cursor can reply to a ticket on the agent’s behalf. It is off by default: the organization enables it per client in “AI assistants” and per product with “Reply from AI assistants”, and can set how many replies each agent sends per hour. Each reply goes out 60 seconds later, can be undone in the panel and shows “via” the assistant that wrote it.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Un producto a la vez en «Asistentes de IA»', en: 'One product at a time in “AI assistants”' },
        text: {
          es: 'El catálogo tiene un selector «Producto» y muestra el contenido y las acciones de un producto a la vez. «Todos los productos» cambia un interruptor en cada producto de una vez; los productos que se creen después empiezan apagados.',
          en: 'The catalog has a “Product” selector and shows the content and actions of one product at a time. “All products” changes a switch in every product at once; products created later start off.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Una página «Formulario» más clara', en: 'A clearer “Form” page' },
        text: {
          es: 'Cada campo ocupa una línea con su detalle desplegable, los temas forman un árbol que se pliega, y el formulario, el contexto y los archivados van en pestañas. La sugerencia de pedir por correo los campos que faltan aparece solo en el tema elegido.',
          en: 'Each field takes one line with its details expandable, topics form a collapsible tree, and the form, context and archived fields sit in tabs. The suggestion to ask for missing fields by e-mail appears only on the chosen topic.',
        },
      },
    ],
  },
  {
    version: '0.29.0',
    date: '2026-12-15',
    changes: [
      {
        area: 'desk',
        title: { es: 'Automatizaciones al abrir una solicitud interna', en: 'Automations when an internal request is opened' },
        text: {
          es: 'Una automatización puede correr cuando, desde un ticket, se abre una solicitud interna a otro producto, y preguntar a qué producto fue: por ejemplo, agregar la etiqueta «Tecnología» cuando se le pide algo a TI. Además, cada opción de «¿Cuándo se ejecuta?» explica cuándo corre.',
          en: 'An automation can run when an internal request to another product is opened from a ticket, and ask which product it went to: for example, add the tag “Tecnología” when something is asked of IT. Each option of “When does it run?” now explains when it runs.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Un botón de envío más compacto', en: 'A more compact send button' },
        text: {
          es: 'Al responder un ticket, el botón dice «Enviar» con un ícono y ya no ocupa toda la barra del editor. La sección de Linear del ticket tiene el mismo margen que las demás.',
          en: 'When replying to a ticket, the button reads “Send” with an icon and no longer fills the editor bar. The ticket’s Linear section has the same spacing as the others.',
        },
      },
    ],
  },
  {
    version: '0.28.0',
    date: '2026-12-15',
    changes: [
      {
        area: 'desk',
        title: { es: 'Las respuestas por correo de los agentes llegan al ticket', en: 'Agents’ e-mail replies reach the ticket' },
        text: {
          es: 'Cuando un agente responde desde su correo en el hilo de un ticket, su respuesta queda en el ticket aunque no trabaje en esa mesa: como respuesta, con «Enviada desde su correo», si el cliente la recibió, o como nota interna si no.',
          en: 'When an agent replies from their e-mail in a ticket’s thread, the reply stays on the ticket even if they do not work on that desk: as a reply marked “Sent from their e-mail” when the customer received it, or as an internal note when not.',
        },
      },
    ],
  },
  {
    version: '0.27.0',
    date: '2026-12-15',
    changes: [
      {
        area: 'desk',
        title: { es: 'Reglas para cuando un ticket llega a un equipo', en: 'Rules for when a ticket reaches a team' },
        text: {
          es: 'Una automatización puede correr cada vez que un ticket se deriva a un equipo y preguntar a cuál llegó, por ejemplo para agregar la etiqueta «Tecnología» a los tickets que se derivan a TI. Funciona al derivar, al vincular un ticket a una derivación y al redirigirla.',
          en: 'An automation can run each time a ticket is escalated to a team and check which team it reached, for example to add the “Technology” tag to tickets escalated to IT. It works when you escalate, when you link a ticket to an escalation and when you redirect it.',
        },
      },
    ],
  },
  {
    version: '0.26.0',
    date: '2026-12-14',
    changes: [
      {
        area: 'desk',
        title: { es: 'Pedir los campos que faltan por correo', en: 'Ask for missing fields by e-mail' },
        text: {
          es: 'Cuando a un ticket de correo le faltan campos obligatorios, «Pedir al cliente» prepara una respuesta con un enlace a una página donde el cliente los completa y sube sus archivos. Una automatización también puede pedirlos sola: «Formulario» te sugiere cuál crear.',
          en: 'When an e-mail ticket is missing required fields, “Ask the customer” prepares a reply with a link to a page where the customer completes them and uploads their files. An automation can also ask for them on its own: “Form” suggests which one to create.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Automatizaciones más claras', en: 'Clearer automations' },
        text: {
          es: 'La lista explica cada regla en una frase y dice cuándo se aplicó por última vez. El editor va por pasos, ofrece plantillas y te avisa antes de perder cambios sin guardar.',
          en: 'The list explains each rule in one sentence and says when it last applied. The editor goes step by step, offers templates and warns you before you lose unsaved changes.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Probar una regla con un ticket', en: 'Try a rule on a ticket' },
        text: {
          es: 'Antes de encender una regla, «Probar con un ticket» te dice si se aplicaría, qué condición falla y qué haría, sin cambiar el ticket. El historial de cada regla muestra en qué ticket se aplicó y qué cambió.',
          en: 'Before turning a rule on, “Try it on a ticket” tells you whether it would apply, which condition fails and what it would do, without changing the ticket. Each rule’s history shows which ticket it applied to and what it changed.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Reglas que cambian a un estado específico', en: 'Rules that set a specific status' },
        text: {
          es: 'Una automatización puede llevar el ticket al estado que elijas, y no solo a una categoría. El panel te avisa si el flujo no permite ese cambio.',
          en: 'An automation can take the ticket to the status you choose, not only to a category. The panel warns you when the workflow does not allow that change.',
        },
      },
      {
        area: 'desk',
        title: { es: 'El cliente original en las solicitudes internas', en: 'The original customer in internal requests' },
        text: {
          es: 'Una solicitud interna muestra el nombre y la empresa del cliente del ticket original, en la cabecera y en la bandeja. Quien la abrió aparece en «Solicitada por».',
          en: 'An internal request shows the name and company of the original ticket’s customer, in the header and in the inbox. Whoever opened it appears under “Requested by”.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Paneles laterales a tu medida', en: 'Side panels at your size' },
        text: {
          es: 'Arrastra el borde del ticket abierto junto a la lista para darle más o menos espacio. También funciona en la columna del ticket ampliado y en la pizarra del flujo, y tu navegador recuerda el ancho.',
          en: 'Drag the edge of the ticket open beside the list to give it more or less room. It also works in the expanded ticket’s column and on the workflow board, and your browser remembers the width.',
        },
      },
    ],
  },
  {
    version: '0.25.0',
    date: '2026-12-12',
    changes: [
      {
        area: 'desk',
        title: { es: 'Campo de archivo en el formulario', en: 'File field in the form' },
        text: {
          es: 'El formulario del ticket puede pedirle al cliente archivos, como una foto o una factura, con un campo de tipo «Archivo». Los archivos se ven en la sección «Campos» del ticket, y con «Elegir de la conversación» puedes asignar al campo un archivo que el cliente ya mandó.',
          en: 'The ticket form can ask the customer for files, such as a photo or an invoice, with a field of type “File”. The files show in the ticket’s “Fields” section, and with “Choose from the conversation” you can assign to the field a file the customer already sent.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Quién responde un correo en copia', en: 'Who answers an e-mail in copy' },
        text: {
          es: 'Cuando una persona en copia responde el correo del cliente, la conversación muestra su nombre, y no el del cliente que abrió el ticket.',
          en: 'When a person in copy answers the customer’s e-mail, the conversation shows their name, not that of the customer who opened the ticket.',
        },
      },
    ],
  },
  {
    version: '0.24.0',
    date: '2026-12-11',
    changes: [
      {
        area: 'desk',
        title: { es: 'Pasar los tickets a la versión vigente del flujo', en: 'Move tickets to the current workflow version' },
        text: {
          es: 'Al publicar una versión del flujo, el administrador del producto puede pasar a ella los tickets que siguen en versiones anteriores, eligiendo a qué estado va cada ticket cuyo estado ya no tiene salida. La historia de cada ticket lo registra.',
          en: 'When publishing a workflow version, the product administrator can move to it the tickets still on earlier versions, choosing where each ticket goes when its status has no way out any more. Each ticket’s history records it.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Fechas en un calendario', en: 'Dates on a calendar' },
        text: {
          es: 'Las fechas de la bandeja y de los informes «Informe de satisfacción» y «Tiempo en estado» se eligen en un calendario. Si dejas el período sin fin, en la bandeja vale desde ese día en adelante y en los informes hasta hoy.',
          en: 'Dates in the inbox and in the “Satisfaction report” and “Time in status” reports are picked on a calendar. If you leave the period without an end, it runs from that day on in the inbox and through today in the reports.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Enlaces que el cliente puede abrir', en: 'Links the customer can open' },
        text: {
          es: 'Si copias un mensaje del panel y lo pegas en una respuesta, sus enlaces le llegan al cliente directos, sin pasar por la página de redirección del panel, que el cliente no puede abrir.',
          en: 'If you copy a message from the panel and paste it into a reply, its links reach the customer directly, without the panel’s redirect page, which the customer cannot open.',
        },
      },
    ],
  },
  {
    version: '0.23.0',
    date: '2026-12-07',
    changes: [
      {
        area: 'general',
        title: { es: 'Cambios recientes', en: 'Recent changes' },
        text: {
          es: 'Al tocar el número de la versión, al pie de la barra lateral, ves qué trajo cada versión del panel, explicado en palabras simples. Cuando hay una versión nueva que aún no viste, el número muestra «Nuevo».',
          en: 'Tap the version number at the foot of the sidebar to see what each version of the panel brought, in plain words. When there is a new version you have not seen yet, the number shows “New”.',
        },
      },
      {
        area: 'general',
        title: { es: 'Conexión más segura', en: 'Safer connection' },
        text: {
          es: 'El panel le pide al navegador que siempre se conecte de forma segura. No cambia nada en tu forma de trabajar.',
          en: 'The panel asks your browser to always connect securely. Nothing changes in how you work.',
        },
      },
    ],
  },
  {
    version: '0.22.0',
    date: '2026-12-04',
    changes: [
      {
        area: 'desk',
        title: { es: 'Seguir contactos y empresas', en: 'Follow contacts and companies' },
        text: {
          es: 'En la ficha de un contacto o de una empresa, el botón «Seguir» te avisa en la campana cuando abren un ticket nuevo o cuando un ticket pasa a esa empresa. Los encuentras en «Mis suscripciones», en tu perfil.',
          en: 'On a contact or company page, the “Follow” button lets the bell tell you when they open a new ticket or a ticket moves to that company. You can find them under “My subscriptions” in your profile.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Avisos por mensaje directo de Slack', en: 'Notices by Slack direct message' },
        text: {
          es: 'En tu perfil puedes elegir qué avisos te llegan también por mensaje directo de Slack, cuando la organización lo tiene activado.',
          en: 'In your profile you can choose which notices also reach you as a Slack direct message, when your organization has turned it on.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Personas en copia en tickets de correo', en: 'People in copy on e-mail tickets' },
        text: {
          es: 'La mesa de ayuda puede agregar y quitar personas en copia de un ticket de correo, al responder o desde el encabezado del ticket.',
          en: 'The help desk can add and remove people in copy on an e-mail ticket, when replying or from the ticket header.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Fecha de creación del ticket', en: 'Ticket creation date' },
        text: { es: 'El encabezado del ticket muestra cuándo se creó.', en: 'The ticket header shows when it was created.' },
      },
    ],
  },
  {
    version: '0.21.0',
    date: '2026-12-03',
    changes: [
      {
        area: 'desk',
        title: { es: 'Tablas de los correos en columnas', en: 'E-mail tables in columns' },
        text: {
          es: 'Cuando un correo trae una tabla de datos, por ejemplo pegada desde Excel, ahora se ve ordenada en columnas y, si es muy ancha, puedes desplazarla hacia los lados. Aplica a los correos que lleguen desde ahora.',
          en: 'When an e-mail contains a data table, for example pasted from Excel, it now shows in neat columns and you can scroll sideways if it is wide. It applies to e-mails that arrive from now on.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Descripción del ticket en el hilo de Slack', en: 'Ticket description in the Slack thread' },
        text: {
          es: 'El hilo de un ticket en Slack empieza ahora con el primer mensaje del cliente, para entender el caso sin abrir el panel.',
          en: 'A ticket thread in Slack now starts with the first message from the customer, so you can understand the case without opening the panel.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Formato del tiempo del SLA', en: 'SLA time format' },
        text: {
          es: 'En tu perfil, la preferencia «Tiempo del SLA» elige si los indicadores de SLA muestran el tiempo restante, la fecha y hora, un formato automático o ambos.',
          en: 'In your profile, the “SLA time” preference chooses whether SLA badges show the time left, the date and time, an automatic format, or both.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Responder a quien pidió una solicitud interna', en: 'Reply to the person who made an internal request' },
        text: {
          es: 'En un ticket abierto como solicitud interna, el botón de responder dice «Responder a» y el nombre del producto, en lugar de «Responder al cliente», y nombra a la persona que lo verá.',
          en: 'On a ticket opened as an internal request, the reply button reads “Reply to” and the product name, instead of “Reply to customer”, and names the person who will read it.',
        },
      },
    ],
  },
  {
    version: '0.20.0',
    date: '2026-12-03',
    changes: [
      {
        area: 'desk',
        title: { es: 'Tiempo para tomar opcional por equipo', en: 'Optional time to take, per team' },
        text: {
          es: 'En «Configuración → SLA → General», los administradores del producto pueden apagar «Medir el tiempo para tomar» en los equipos que reparten las derivaciones con «Asignar». Esas derivaciones solo muestran el reloj de resolver.',
          en: 'In “Settings → SLA → General”, product administrators can turn off “Measure the time to take” for teams that hand out escalations with “Assign”. Those escalations only show the resolve clock.',
        },
      },
    ],
  },
  {
    version: '0.19.0',
    date: '2026-12-02',
    changes: [
      {
        area: 'desk',
        title: { es: 'Medir la primera respuesta, por producto', en: 'Measure the first response, per product' },
        text: {
          es: 'En «Configuración → SLA», los administradores del producto pueden apagar «Medir la primera respuesta» para productos que no responden al cliente por un canal público. Los tickets solo muestran el reloj de resolución.',
          en: 'In “Settings → SLA”, product administrators can turn off “Measure the first response” for products that do not reply to customers through a public channel. Tickets then only show the resolution clock.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Filtro «Asignada a» en las derivaciones', en: '“Assigned to” filter on escalations' },
        text: {
          es: 'La cola de derivaciones tiene el filtro «Asignada a», con la opción para ver solo las tuyas. Quien tiene cola de derivaciones pero no es de una mesa de ayuda ve «Mis derivaciones» en el menú.',
          en: 'The escalation queue has an “Assigned to” filter, with an option to see only yours. People who have an escalation queue but are not on a help desk see “My escalations” in the menu.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Tu nombre primero en los selectores', en: 'Your name first in the pickers' },
        text: {
          es: 'En los controles para asignar y en los filtros de personas, tu nombre aparece primero y después el resto, por orden alfabético.',
          en: 'In the assign controls and the people filters, your name comes first and then the others in alphabetical order.',
        },
      },
    ],
  },
  {
    version: '0.18.0',
    date: '2026-12-02',
    changes: [
      {
        area: 'general',
        title: { es: 'Tokens de acceso personal', en: 'Personal access tokens' },
        text: {
          es: 'Si el administrador de la organización lo activa, puedes crear tus propios tokens en «Mi perfil» para conectar scripts o herramientas con tus mismos permisos. Eliges cuánto duran y puedes revocarlos cuando quieras.',
          en: 'If the organization administrator turns it on, you can create your own tokens in “My profile” to connect scripts or tools with your same permissions. You choose how long they last and can revoke them any time.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Más asistentes de IA', en: 'More AI assistants' },
        text: {
          es: 'En «Asistentes de IA», los administradores de la organización pueden habilitar ChatGPT, Cursor y Gemini, y también una opción para Claude Desktop cuando la organización no permite conectores propios. Todos empiezan apagados.',
          en: 'In “AI assistants”, organization administrators can enable ChatGPT, Cursor and Gemini, plus an option for Claude Desktop when the organization does not allow custom connectors. All of them start turned off.',
        },
      },
    ],
  },
  {
    version: '0.17.0',
    date: '2026-12-01',
    changes: [
      {
        area: 'desk',
        title: { es: 'Derivaciones en tabla o kanban', en: 'Escalations as a table or kanban' },
        text: {
          es: '«Derivaciones» y «Mis derivaciones» tienen el selector «Tabla / Kanban», como la bandeja. En el kanban puedes arrastrar una derivación entre columnas para tomarla, responderla o resolverla.',
          en: '“Escalations” and “My escalations” have the “Table / Kanban” switch, like the inbox. In the kanban you can drag an escalation between columns to take it, answer it or resolve it.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Asignar una derivación ya no la toma', en: 'Assigning an escalation no longer takes it' },
        text: {
          es: 'Una derivación asignada queda «Pendiente» y pasa a «En curso» solo cuando alguien la toma, así el tiempo para tomar mide cuándo alguien se hizo cargo de verdad. Cualquier integrante del equipo puede tomarla, y «Soltar» quita la asignación.',
          en: 'An assigned escalation stays “Pending” and moves to “In progress” only when someone takes it, so the time to take reflects when someone really took charge. Any team member can take it, and “Release” removes the assignment.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Filtros por fecha en los tickets', en: 'Date filters on tickets' },
        text: {
          es: 'La bandeja permite filtrar los tickets por fecha de creación y por fecha de resolución.',
          en: 'The inbox lets you filter tickets by creation date and by resolution date.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Archivos de las solicitudes a otros productos', en: 'Files from requests to other products' },
        text: {
          es: 'En el ticket de origen, la pestaña de una solicitud muestra los archivos de la conversación del otro producto: las imágenes a la vista y el resto para descargar.',
          en: 'On the original ticket, a request tab shows the files from the other product conversation: images in place and the rest as downloads.',
        },
      },
    ],
  },
  {
    version: '0.16.2',
    date: '2026-12-01',
    changes: [
      {
        area: 'desk',
        title: { es: 'Correcciones y mejoras', en: 'Fixes and improvements' },
        text: {
          es: 'Los campos personalizados ya aparecen en el widget cuando está incrustado en la página de un producto. Antes, un campo obligatorio podía impedir crear el ticket.',
          en: 'Custom fields now show in the widget when it is embedded in a product page. Before, a required field could prevent creating the ticket.',
        },
      },
    ],
  },
  {
    version: '0.16.1',
    date: '2026-12-01',
    changes: [
      {
        area: 'desk',
        title: { es: 'Pantalla «Formulario» más cómoda', en: 'A more comfortable form screen' },
        text: {
          es: 'Cada columna conserva su altura, la lista de temas y la vista previa se quedan a la vista al desplazar, y con más de diez temas aparece un cuadro «Buscar tema».',
          en: 'Each column keeps its own height, the topic list and the preview stay in view as you scroll, and with more than ten topics a “Search topics” box appears.',
        },
      },
    ],
  },
  {
    version: '0.16.0',
    date: '2026-12-01',
    changes: [
      {
        area: 'desk',
        title: { es: 'Búsqueda en listas largas del widget', en: 'Search in long widget lists' },
        text: {
          es: 'Un campo de selección con más de 10 opciones muestra un cuadro donde el cliente escribe y la lista se filtra, sin importar mayúsculas ni acentos.',
          en: 'A selection field with more than 10 options shows a box where the customer types and the list narrows down, regardless of capital letters or accents.',
        },
      },
    ],
  },
  {
    version: '0.15.0',
    date: '2026-12-01',
    changes: [
      {
        area: 'desk',
        title: { es: 'Contexto copiado en las solicitudes internas', en: 'Context copied into internal requests' },
        text: {
          es: 'Al abrir una solicitud a otro producto se copia la conversación pública del ticket, sus adjuntos y las notas internas que marques. El diálogo te explica qué se copia, para que el otro equipo no tenga que preguntar de nuevo.',
          en: 'When you open a request to another product, the ticket public conversation, its attachments and the internal notes you mark are copied. The dialog explains what is copied, so the other team does not have to ask again.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Estado del ticket según las solicitudes', en: 'Ticket status follows its requests' },
        text: {
          es: 'El ticket de origen pasa solo a «En revisión interna» mientras hay solicitudes abiertas, a «Información solicitada» cuando otro equipo espera una respuesta de la mesa de ayuda, y a «Pendiente de comunicar» o «En progreso» al cerrarse la última.',
          en: 'The original ticket moves by itself to “Under internal review” while requests are open, to “Information requested” when another team waits for a reply from the help desk, and to “Pending to communicate” or “In progress” when the last one closes.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Quién está en copia de un ticket de correo', en: 'Who is in copy on an e-mail ticket' },
        text: {
          es: 'El encabezado de un ticket de correo muestra la fila «En copia» con las personas que recibían el hilo, y el compositor muestra «Para» y «Cc» antes de escribir. Solo la mesa de ayuda del producto ve quiénes son.',
          en: 'The header of an e-mail ticket shows an “In copy” row with the people who received the thread, and the composer shows “To” and “Cc” before you write. Only the help desk of the product sees who they are.',
        },
      },
    ],
  },
  {
    version: '0.14.0',
    date: '2026-11-30',
    changes: [
      {
        area: 'desk',
        title: { es: 'Campos de la organización', en: 'Organization fields' },
        text: {
          es: 'Los administradores de la organización definen campos una sola vez en «Campos de la organización», y cada producto elige cuáles usar desde «Formulario». También se pueden filtrar en la bandeja sin elegir producto.',
          en: 'Organization administrators define fields once under “Organization fields”, and each product picks which ones to use from “Form”. You can also filter by them in the inbox without choosing a product.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Rol «Lector»', en: '“Viewer” role' },
        text: {
          es: 'El administrador de la organización puede dar a una persona el rol «Lector» en un producto: ve los tickets y su conversación, pero no responde ni cambia nada. Es útil para quien solo necesita consultar.',
          en: 'The organization administrator can give a person the “Viewer” role on a product: they see tickets and their conversation but cannot reply or change anything. It suits people who only need to look things up.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Contenido de los tickets en los asistentes de IA', en: 'Ticket content in AI assistants' },
        text: {
          es: 'Los administradores deciden qué contenido pueden leer los asistentes de IA (conversación, notas internas, derivaciones, etiquetas y campos), por asistente y por producto. Todo empieza apagado.',
          en: 'Administrators decide what content AI assistants can read (conversation, internal notes, escalations, tags and fields), per assistant and per product. Everything starts turned off.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Sincronización con Linear', en: 'Linear sync' },
        text: {
          es: 'El administrador de la organización conecta Linear y cada producto elige su equipo. Los tickets nuevos crean un issue, los comentarios y los estados se sincronizan, y en un ticket anterior puedes usar «Crear issue en Linear».',
          en: 'The organization administrator connects Linear and each product picks its team. New tickets create an issue, comments and statuses stay in sync, and on an older ticket you can use “Create issue in Linear”.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Capturas y grabaciones de pantalla en el widget', en: 'Screenshots and screen recordings in the widget' },
        text: {
          es: 'Tus clientes pueden capturar la pantalla o grabarla hasta 60 segundos, con su voz si quieren, y adjuntarla a la consulta. Los videos se reproducen en la conversación.',
          en: 'Your customers can capture the screen or record it for up to 60 seconds, with their voice if they want, and attach it to the inquiry. Videos play in the conversation.',
        },
      },
    ],
  },
  {
    version: '0.13.0',
    date: '2026-11-21',
    changes: [
      {
        area: 'desk',
        title: { es: 'Campos personalizados en los tickets', en: 'Custom fields on tickets' },
        text: {
          es: 'Cada producto puede tener hasta 20 campos propios (texto, número, fecha, casilla, lista o selección múltiple), que administra desde «Formulario». Cada tema decide si un campo se oculta, es opcional u obligatorio.',
          en: 'Each product can have up to 20 fields of its own (text, number, date, checkbox, list or multiple selection), managed from “Form”. Each topic decides whether a field is hidden, optional or required.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Campos en el widget y en el ticket', en: 'Fields in the widget and on the ticket' },
        text: {
          es: 'El cliente completa los campos al crear su consulta y puede editarlos mientras siga abierta. En el ticket, la sección «Campos» muestra los valores, marca los obligatorios que faltan y el historial registra cada cambio.',
          en: 'Customers fill in the fields when creating their inquiry and can edit them while it is open. On the ticket, the “Fields” section shows the values, flags missing required ones, and the history records each change.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Contexto de la página en el ticket', en: 'Page context on the ticket' },
        text: {
          es: 'Los tickets creados desde el widget muestran, solo a los agentes, desde qué página se crearon, el navegador, el tamaño de la ventana y el idioma.',
          en: 'Tickets created from the widget show, to agents only, which page they were created from, the browser, the window size and the language.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Filtros y automatizaciones con campos', en: 'Filters and automations with fields' },
        text: {
          es: 'La bandeja filtra y muestra columnas por los campos del producto. Las automatizaciones pueden usarlos como condición, reaccionar cuando se modifican y llevarlos en sus mensajes.',
          en: 'The inbox filters and shows columns by the product fields. Automations can use them as conditions, react when they change, and include them in their messages.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Avisos de contraste del widget', en: 'Widget contrast warnings' },
        text: {
          es: 'Al personalizar los colores del widget ya no se rechaza el guardado por contraste: el panel muestra un aviso con el color sugerido y puedes decidir si lo usas.',
          en: 'When you customize the widget colors, saving is no longer blocked by contrast: the panel shows a warning with a suggested color and you decide whether to use it.',
        },
      },
    ],
  },
  {
    version: '0.12.0',
    date: '2026-11-20',
    changes: [
      {
        area: 'desk',
        title: { es: 'El cliente cambia el tamaño del widget', en: 'Customers can resize the widget' },
        text: {
          es: 'El panel del widget tiene una manija en la esquina para cambiar su ancho y alto, con mouse, dedo o teclado. El navegador recuerda el tamaño elegido.',
          en: 'The widget panel has a handle in the corner to change its width and height, with mouse, touch or keyboard. The browser remembers the chosen size.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Conversaciones que se actualizan solas', en: 'Conversations that refresh by themselves' },
        text: {
          es: 'El ticket abierto en el panel se actualiza cada 10 segundos, así un mensaje nuevo del cliente aparece sin recargar y sin perder tu borrador. Lo mismo ocurre en el widget con las respuestas de la mesa de ayuda.',
          en: 'An open ticket in the panel refreshes every 10 seconds, so a new customer message appears without reloading and without losing your draft. The same happens in the widget with help desk replies.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Enlaces con texto en los mensajes', en: 'Links with text in messages' },
        text: {
          es: 'En los correos, los enlaces se muestran con su texto en lugar de la dirección larga al lado, cuando el texto y la dirección coinciden.',
          en: 'In e-mails, links show their text instead of the long address beside it, when the text and the address match.',
        },
      },
      {
        area: 'desk',
        title: { es: 'El widget carga más rápido', en: 'The widget loads faster' },
        text: {
          es: 'El inicio del widget aparece enseguida, con un esqueleto de carga, y si falla una actualización las consultas siguen a la vista con la opción de reintentar. Además, el widget ya puede subir adjuntos desde la página de un producto.',
          en: 'The widget home appears right away, with a loading skeleton, and if an update fails the inquiries stay on screen with a retry option. The widget can also upload attachments from a product page now.',
        },
      },
    ],
  },
  {
    version: '0.11.0',
    date: '2026-11-18',
    changes: [
      {
        area: 'desk',
        title: { es: 'Tiempo en cada estado', en: 'Time in each status' },
        text: {
          es: 'El ticket muestra su recorrido de estados y cuánto estuvo en cada uno, en horas hábiles. La nueva sección «Informes» tiene la página «Tiempo en estado», con el promedio por categoría en el periodo que elijas.',
          en: 'A ticket shows its path through statuses and how long it spent in each one, in business hours. The new “Reports” section has the “Time in status” page, with the average per category over the period you choose.',
        },
      },
      {
        area: 'general',
        title: { es: 'Desactivar y eliminar productos', en: 'Deactivate and delete products' },
        text: {
          es: 'En «Organización › Productos», el administrador de la organización puede desactivar un producto, reactivarlo o eliminarlo para siempre si no tiene tickets. Un producto inactivo no recibe tickets nuevos.',
          en: 'In “Organization › Products”, the organization administrator can deactivate a product, reactivate it, or delete it for good if it has no tickets. An inactive product receives no new tickets.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Eliminar temas', en: 'Delete topics' },
        text: {
          es: 'Los administradores del producto pueden eliminar un tema que no tiene tickets ni subtemas. El diálogo avisa qué se verá afectado antes de confirmar.',
          en: 'Product administrators can delete a topic that has no tickets or subtopics. The dialog tells you what will be affected before you confirm.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Un solo widget para varios productos', en: 'One widget for several products' },
        text: {
          es: 'En «Organización › Grupos», el administrador de la organización reúne varios productos en un solo widget. El cliente elige un alias y su ticket llega al producto correcto, sin ver los productos.',
          en: 'In “Organization › Groups”, the organization administrator brings several products together in a single widget. Customers pick an alias and their ticket reaches the right product, without seeing the products.',
        },
      },
    ],
  },
  {
    version: '0.10.0',
    date: '2026-11-15',
    changes: [
      {
        area: 'desk',
        title: { es: 'Mover un ticket a otro producto', en: 'Move a ticket to another product' },
        text: {
          es: 'En «Más acciones», «Mover a otro producto» pasa el ticket a otra mesa de ayuda con su conversación, y quedan enlazados. También puedes dividir un mensaje hacia otro producto.',
          en: 'Under “More actions”, “Move to another product” passes the ticket to another help desk along with its conversation, and the two stay linked. You can also split a message into another product.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Avisos al mover o dividir', en: 'Notices when moving or splitting' },
        text: {
          es: 'Cada producto trae dos reglas listas, «Aviso al mover» y «Aviso al dividir», que avisan al cliente por correo desde el producto nuevo y se pueden editar en Automatizaciones.',
          en: 'Each product comes with two ready-made rules, “Notice when moving” and “Notice when splitting”, which e-mail the customer from the new product and can be edited under Automations.',
        },
      },
    ],
  },
  {
    version: '0.9.1',
    date: '2026-11-14',
    changes: [
      {
        area: 'general',
        title: { es: 'Correcciones y mejoras', en: 'Fixes and improvements' },
        text: {
          es: 'Mejoras internas de estabilidad y seguridad.',
          en: 'Internal stability and security improvements.',
        },
      },
    ],
  },
  {
    version: '0.9.0',
    date: '2026-11-13',
    changes: [
      {
        area: 'desk',
        title: { es: 'Solicitudes a otros productos', en: 'Requests to other products' },
        text: {
          es: 'Desde un ticket, «Abrir solicitud a otro producto» pide ayuda a un servicio como Tecnología, que trabaja en su propio producto. La conversación se organiza en pestañas, y tú recibes avisos cuando responden o resuelven.',
          en: 'From a ticket, “Open a request to another product” asks a service such as Technology for help, working in its own product. The conversation is organized in tabs, and you get notices when they reply or resolve it.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Un widget nuevo para tus clientes', en: 'A new widget for your customers' },
        text: {
          es: 'Cada consulta es una tarjeta con su número y su estado, el inicio muestra primero lo que espera respuesta, y hay una variante de chat. Los colores, el logotipo y las esquinas se personalizan por producto o por organización.',
          en: 'Each inquiry is a card with its number and status, the home shows first what is waiting for a reply, and there is a chat variant. Colors, logo and corners can be customized per product or per organization.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Adjuntos desde el widget', en: 'Attachments from the widget' },
        text: {
          es: 'Los clientes pueden adjuntar archivos al crear una consulta y al responder, con los mismos límites que los adjuntos del correo.',
          en: 'Customers can attach files when creating an inquiry and when replying, with the same limits as e-mail attachments.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Enlaces y canal del ticket', en: 'Links and ticket channel' },
        text: {
          es: 'Las direcciones web en los mensajes ahora son enlaces, que se abren en una pestaña nueva tras un aviso de salida. El encabezado del ticket muestra su canal (widget, correo o API) y la bandeja tiene el filtro «Canal».',
          en: 'Web addresses in messages are now links, which open in a new tab after an exit notice. The ticket header shows its channel (widget, e-mail or API) and the inbox has a “Channel” filter.',
        },
      },
      {
        area: 'general',
        title: { es: 'Versión del panel a la vista', en: 'Panel version in view' },
        text: {
          es: 'El pie de la barra lateral muestra la versión del panel. El idioma y el tema se eligen en «Mi perfil › Preferencias».',
          en: 'The footer of the sidebar shows the panel version. Language and theme are chosen in “My profile › Preferences”.',
        },
      },
    ],
  },
  {
    version: '0.8.2',
    date: '2026-11-10',
    changes: [
      {
        area: 'desk',
        title: { es: 'Correcciones y mejoras', en: 'Fixes and improvements' },
        text: {
          es: 'Los tickets importados desde Zendesk ahora traen también sus archivos adjuntos.',
          en: 'Tickets imported from Zendesk now also bring their attachments.',
        },
      },
    ],
  },
  {
    version: '0.8.1',
    date: '2026-11-09',
    changes: [
      {
        area: 'general',
        title: { es: 'Correcciones y mejoras', en: 'Fixes and improvements' },
        text: {
          es: 'Mejoras internas de estabilidad y seguridad.',
          en: 'Internal stability and security improvements.',
        },
      },
    ],
  },
  {
    version: '0.8.0',
    date: '2026-11-09',
    changes: [
      {
        area: 'general',
        title: { es: 'Mi perfil', en: 'My profile' },
        text: {
          es: 'Desde tu nombre, al pie de la barra lateral, abres «Mi perfil»: sube tu imagen, vincula otras cuentas y elige tu tema, idioma, zona horaria y qué avisos te suenan. Todas las fechas del panel siguen tu zona horaria.',
          en: 'From your name at the bottom of the sidebar you open “My profile”: upload your picture, link other accounts, and choose your theme, language, time zone and which notices make a sound. All dates in the panel follow your time zone.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Asistentes de IA', en: 'AI assistants' },
        text: {
          es: 'Los administradores de la organización habilitan Slackbot y Claude en «Asistentes de IA» para consultar la mesa de ayuda, solo lectura y con tus permisos. Tus conexiones se ven y se revocan en «IAs conectadas», en tu perfil.',
          en: 'Organization administrators enable Slackbot and Claude under “AI assistants” to look up the help desk, read-only and with your permissions. Your connections are listed and revoked under “Connected AIs” in your profile.',
        },
      },
      {
        area: 'general',
        title: { es: 'Inicio de sesión más claro', en: 'A clearer sign-in' },
        text: {
          es: 'Las pantallas de ingreso, invitación y configuración inicial dicen cómo están, explican a quién pedir ayuda si algo falla, y hay una página de error propia. Al cerrar sesión, la pantalla dice «Cerraste sesión».',
          en: 'The sign-in, invitation and first-setup screens say how they are doing and explain who to ask for help if something fails, and there is a dedicated error page. After signing out, the screen says you signed out.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Redactor más ordenado y tema oscuro renovado', en: 'A tidier editor and a refreshed dark theme' },
        text: {
          es: 'Las herramientas del redactor van en una sola barra, los archivos del borrador son fichas dentro del redactor, y el tema oscuro usa fondos y textos cálidos, más cómodos de leer.',
          en: 'Editor tools sit in a single bar, draft files are cards inside the editor, and the dark theme uses warm backgrounds and text that are easier on the eyes.',
        },
      },
    ],
  },
  {
    version: '0.7.0',
    date: '2026-11-05',
    changes: [
      {
        area: 'general',
        title: { es: 'Tema claro, oscuro o del sistema', en: 'Light, dark or system theme' },
        text: {
          es: 'Cada agente elige «Sistema», «Claro» u «Oscuro» para el panel. El widget también acepta un tema claro, oscuro o automático.',
          en: 'Each agent chooses System, Light or Dark for the panel. The widget also supports a light, dark or automatic theme.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Bandeja y barra lateral más estables', en: 'A steadier inbox and sidebar' },
        text: {
          es: 'La bandeja conserva su forma mientras carga, la casilla de cada fila tiene su propio lugar, y el pie de la barra lateral con la salida queda siempre a la vista. La pestaña del navegador nombra la cola que estás viendo.',
          en: 'The inbox keeps its shape while loading, each row checkbox has its own place, and the sidebar footer with the sign-out always stays in view. The browser tab names the queue you are looking at.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Ticket más fácil de leer', en: 'A ticket that is easier to read' },
        text: {
          es: 'Responder y dejar una nota quedan al pie del ticket, las derivaciones son filas que se abren con su recuento, y el selector «Conversación / Historial / Todo» está sobre la actividad. La insignia de SLA lleva colores propios y un reloj.',
          en: 'Reply and note actions sit at the bottom of the ticket, escalations are rows that expand with a count, and the “Conversation / History / All” switch sits above the activity. The SLA badge has its own colors and a clock.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Pizarra del flujo y configuración más claras', en: 'Clearer workflow canvas and settings' },
        text: {
          es: 'La pizarra del flujo muestra cuántos cambios faltan publicar, los estados con su nombre entero y controles de tamaño fijo. La página de SLA y las automatizaciones indican con una etiqueta si están encendidas.',
          en: 'The workflow canvas shows how many changes are left to publish, states with their full name, and fixed-size controls. The SLA page and automations show with a label whether they are on.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Importación desde Zendesk más clara', en: 'A clearer Zendesk import' },
        text: {
          es: 'Cada paso de la importación dice cómo está («Hecho», «Disponible», «En curso», «Falló»), y las marcas de Zendesk se asignan en una tabla antes de guardar el mapeo.',
          en: 'Each import step says how it is going (“Done”, “Available”, “In progress”, “Failed”), and Zendesk brands are mapped in a table before saving the mapping.',
        },
      },
    ],
  },
  {
    version: '0.6.0',
    date: '2026-11-02',
    changes: [
      {
        area: 'desk',
        title: { es: 'Importar solo los tickets recientes', en: 'Import only recent tickets' },
        text: {
          es: 'Al importar desde Zendesk puedes elegir una fecha y traer solo los tickets creados desde entonces. El avance explica por qué algunos tickets quedan fuera.',
          en: 'When importing from Zendesk you can pick a date and bring only the tickets created since then. The progress view explains why some tickets are left out.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Pantalla de Automatizaciones', en: 'Automations screen' },
        text: {
          es: 'Cada producto tiene una pantalla para ordenar, encender y apagar sus reglas, con reglas por tiempo que se revisan cada hora. El acuse de recibo y el aviso al derivar pasan a ser reglas que puedes editar.',
          en: 'Each product has a screen to sort, turn on and turn off its rules, including time-based rules checked every hour. The acknowledgement and the notice on escalation become rules you can edit.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Pizarra para editar el flujo', en: 'A canvas to edit the workflow' },
        text: {
          es: 'En «Flujo» del producto puedes editar los estados como una pizarra, moviendo cada recuadro y ajustando las flechas, además de la lista de siempre.',
          en: 'In the product “Workflow” you can edit the statuses on a canvas, moving each box and adjusting the arrows, as well as the usual list.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Respuestas con formato', en: 'Formatted replies' },
        text: {
          es: 'Al responder o dejar una nota hay un editor con títulos, negrita, listas y enlaces. El correo sale con formato, el widget lo muestra, y la firma del producto admite hasta 3 imágenes. Al deshacer, los archivos vuelven al borrador.',
          en: 'Replies and notes have an editor with headings, bold, lists and links. The e-mail goes out formatted, the widget shows it, and the product signature supports up to 3 images. When you undo, the files return to the draft.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Etiquetas en tickets y empresas', en: 'Tags on tickets and companies' },
        text: {
          es: 'Los administradores del producto crean un catálogo de etiquetas, y cualquier agente puede etiquetar tickets y empresas. La bandeja las muestra y filtra, y son solo internas: el cliente nunca las ve.',
          en: 'Product administrators create a tag catalog, and any agent can tag tickets and companies. The inbox shows and filters by them, and they are internal only: customers never see them.',
        },
      },
    ],
  },
  {
    version: '0.5.0',
    date: '2026-10-25',
    changes: [
      {
        area: 'desk',
        title: { es: 'Cambiarse desde Zendesk', en: 'Moving over from Zendesk' },
        text: {
          es: 'El administrador de la organización puede importar sus tickets de Zendesk desde el panel, con vista previa y avance. El ticket muestra «Zendesk #12345» y la búsqueda lo encuentra por ese número.',
          en: 'The organization administrator can import Zendesk tickets from the panel, with a preview and progress. The ticket shows its Zendesk number and search finds it by that number.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Buscar tickets por lo que dicen', en: 'Search tickets by what they say' },
        text: {
          es: 'El buscador de la bandeja busca en el asunto, en un extracto del mensaje y en el número del ticket.',
          en: 'The inbox search looks in the subject, in an excerpt of the message and in the ticket number.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Acciones en la bandeja', en: 'Inbox actions' },
        text: {
          es: 'Puedes marcar varios tickets y aplicarles una acción a la vez. Cada ticket tiene un menú con «Abrir», «Abrir en otra pestaña» y «Copiar URL», y el estado y la persona asignada se cambian desde la misma fila.',
          en: 'You can select several tickets and apply one action to all of them. Each ticket has a menu with “Open”, “Open in new tab” and “Copy URL”, and status and assignee can be changed from the row itself.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Respuestas rápidas', en: 'Quick replies' },
        text: {
          es: 'Cada producto guarda textos para no escribir lo mismo una y otra vez, con adjuntos incluidos. Se insertan al redactar una respuesta o una nota, nunca se envían solos.',
          en: 'Each product keeps saved texts so you do not type the same thing over and over, attachments included. They are inserted when you write a reply or a note, and are never sent on their own.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Reglas de automatización', en: 'Automation rules' },
        text: {
          es: 'Los administradores del producto crean reglas que cambian la persona asignada, la prioridad, el tema o el estado cuando pasa algo en un ticket. El historial dice qué regla actuó.',
          en: 'Product administrators create rules that change the assignee, priority, topic or status when something happens on a ticket. The history says which rule acted.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Derivaciones más ordenadas', en: 'More orderly escalations' },
        text: {
          es: 'La tarjeta de la derivación se ordena por quién la tiene, y las solicitudes de información, notas y redirecciones van juntas en un solo hilo, como una conversación.',
          en: 'The escalation card is organized by who holds it, and information requests, notes and redirections appear together in a single thread, like a conversation.',
        },
      },
    ],
  },
  {
    version: '0.4.0',
    date: '2026-10-21',
    changes: [
      {
        area: 'desk',
        title: { es: 'Tickets relacionados', en: 'Related tickets' },
        text: {
          es: 'En «Más acciones» › «Relacionar con otro ticket» enlazas tickets del mismo producto, y puedes enviar una misma respuesta a todos los relacionados con un solo «Deshacer». Al derivar, los relacionados se vinculan a la derivación.',
          en: 'Under “More actions” › “Relate to another ticket” you link tickets of the same product, and you can send one reply to all related tickets with a single “Undo”. When escalating, related tickets are linked to the escalation.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Correos más limpios', en: 'Cleaner e-mails' },
        text: {
          es: 'Del correo que llega se quitan enlaces y teléfonos repetidos, y la firma del cliente se pliega tras «Firma». Por defecto, tus respuestas por correo ya no citan el mensaje anterior.',
          en: 'Repeated links and phone numbers are removed from incoming e-mail, and the customer signature is folded behind “Signature”. By default, your e-mail replies no longer quote the previous message.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Retención de adjuntos', en: 'Attachment retention' },
        text: {
          es: 'El administrador de la organización elige cuántos días se conservan los adjuntos. Pasado ese plazo, un adjunto pierde su contenido y deja de poder descargarse.',
          en: 'The organization administrator chooses how many days attachments are kept. After that, an attachment loses its content and can no longer be downloaded.',
        },
      },
      {
        area: 'general',
        title: { es: 'Vuelves a la página que pediste', en: 'You return to the page you asked for' },
        text: {
          es: 'Si abres un enlace al panel sin sesión, después de ingresar llegas a esa misma página.',
          en: 'If you open a link to the panel while signed out, after signing in you land on that same page.',
        },
      },
    ],
  },
  {
    version: '0.3.0',
    date: '2026-10-19',
    changes: [
      {
        area: 'general',
        title: { es: 'Invitar a vincular la cuenta de un agente', en: 'Invite an agent to link their account' },
        text: {
          es: 'En la lista de agentes, el administrador de la organización elige «Invitar a vincular su cuenta» y copia un enlace de un solo uso, válido 72 horas. La persona lo abre, entra con su cuenta y queda vinculada.',
          en: 'In the agent list, the organization administrator chooses “Invite to link their account” and copies a single-use link, valid for 72 hours. The person opens it, signs in with their account and gets linked.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Agentes que abren tickets por correo', en: 'Agents who open tickets by e-mail' },
        text: {
          es: 'Si un agente abre un ticket escribiendo a la casilla de soporte, sus respuestas en ese hilo entran como mensajes suyos y no como notas internas.',
          en: 'If an agent opens a ticket by writing to the support mailbox, their replies in that thread come in as their own messages, not as internal notes.',
        },
      },
    ],
  },
  {
    version: '0.2.0',
    date: '2026-10-19',
    changes: [
      {
        area: 'desk',
        title: { es: 'Derivaciones con notas y colas', en: 'Escalations with notes and queues' },
        text: {
          es: 'La mesa de ayuda y el equipo destino pueden escribir notas en la derivación. Cada equipo tiene su cola, la mesa de ayuda tiene «Mis derivaciones», y un ticket puede vincularse a una derivación abierta del mismo producto.',
          en: 'The help desk and the target team can write notes on the escalation. Each team has its own queue, the help desk has “My escalations”, and a ticket can be linked to an open escalation of the same product.',
        },
      },
      {
        area: 'desk',
        title: { es: 'SLA con calendario laboral', en: 'SLA with a business calendar' },
        text: {
          es: 'Cada producto define su horario semanal y feriados, y mide la primera respuesta y la resolución con metas por política de SLA, por empresa y por nivel de derivación. Los relojes se pausan mientras se espera al cliente.',
          en: 'Each product sets its weekly hours and holidays, and measures first response and resolution with goals per SLA policy, per company and per escalation level. Clocks pause while waiting for the customer.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Trabajo desde Slack', en: 'Working from Slack' },
        text: {
          es: 'Lo que escribes en el hilo de un ticket en Slack queda como nota interna, y puedes trabajar las derivaciones desde el hilo del equipo.',
          en: 'What you write in a ticket thread in Slack becomes an internal note, and you can work on escalations from the team thread.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Campana de avisos y ticket ampliado', en: 'Notification bell and expanded ticket' },
        text: {
          es: 'La campana reúne tus avisos personales (ticket asignado, mensaje del cliente, derivaciones y SLA). «Ampliar» abre el ticket a pantalla ancha en dos columnas.',
          en: 'The bell gathers your personal notices (assigned ticket, customer message, escalations and SLA). “Expand” opens the ticket in a wide two-column view.',
        },
      },
      {
        area: 'general',
        title: { es: 'Renombrar y reactivar', en: 'Rename and reactivate' },
        text: {
          es: 'Se pueden renombrar productos y equipos, y reactivar a un agente desactivado, que vuelve con sus accesos.',
          en: 'Products and teams can be renamed, and a deactivated agent can be reactivated and comes back with their access.',
        },
      },
    ],
  },
  {
    version: '0.1.0',
    date: '2026-10-13',
    changes: [
      {
        area: 'desk',
        title: { es: 'Tickets desde tu correo de soporte', en: 'Tickets from your support mailbox' },
        text: {
          es: 'Primera versión del panel: conecta la casilla de soporte de Gmail o Google Workspace y cada correo se convierte en un ticket, con su hilo ordenado. Puedes probarlo en modo solo lectura sin enviar nada a los clientes.',
          en: 'First version of the panel: connect your Gmail or Google Workspace support mailbox and each e-mail becomes a ticket, with its thread in order. You can try it in read-only mode without sending anything to customers.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Responder con tiempo para deshacer', en: 'Reply with time to undo' },
        text: {
          es: 'Las respuestas al cliente tienen una ventana para deshacer, reintentos si algo falla, un nombre de remitente y una firma configurables, y un acuse de recibo opcional.',
          en: 'Customer replies have a window to undo, retries if something fails, a configurable sender name and signature, and an optional acknowledgement.',
        },
      },
      {
        area: 'desk',
        title: { es: 'Adjuntos y triage', en: 'Attachments and triage' },
        text: {
          es: 'Los adjuntos entran y salen con validación y descarga solo con permisos. La bandeja de triage permite a los agentes agregar notas, descartar lo que no es soporte o asignar un producto.',
          en: 'Attachments come in and go out with validation and permission-only download. The triage inbox lets agents add notes, discard what is not support, or assign a product.',
        },
      },
    ],
  },
];
