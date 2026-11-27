# Sistema de Subasta Electrónica con Base de Datos en la Nube

**Actividad:** Implementación de un sistema CRUD con base de datos en la nube
**Fecha de entrega:** 27 de noviembre de 2026, 9:00
**Nombre del estudiante:** _______________________________
**Repositorio / carpeta:** `subasta-cloud-crud`

---

## 1. Propuesta del sistema

Se desarrolla una **subasta electrónica** de pequeña escala para administrar un catálogo de **lotes subastables** y permitir que los clientes **participen realizando pujas**. El sistema permite registrar artículos, consultarlos con filtros, modificar su información (con botones explícitos de **Guardar** y **Cancelar**) y eliminarlos de dos formas distintas: **lógica** (el dato permanece en la base de datos pero deja de mostrarse) y **física** (la fila se elimina definitivamente).

### Actores

| Rol | Responsabilidades en el sistema |
|---|---|
| **Administrador** | Ingresar, ver, editar, eliminar lógicamente, restaurar y eliminar físicamente los lotes. Ver todos los registros y el historial completo de pujas. Puede cambiar a *Vista cliente* para probar el flujo de puja. |
| **Cliente** | Iniciar sesión, consultar los lotes filtrando por **estado** (activas, cerradas, canceladas), categoría o texto, y **realizar pujas** con monto mínimo, cuenta regresiva e historial. Puede abrir el ojo para leer la descripción completa. No ve botones de modificación de lotes y la base de datos rechaza cualquier intento de escribir fuera de la función segura de puja. |

### Alcance

- Una entidad central (`lotes`) sobre la que se aplican las cuatro operaciones CRUD.
- Catálogos de apoyo normalizados (`categorias`, `estados_lote`, `roles`) y perfiles de usuario.
- Una entidad de participación (`pujas`) con una función `SECURITY DEFINER` que valida y registra cada oferta de forma atómica.
- Autenticación con correo y contraseña; autorización mediante **RLS (Row Level Security)** en la base de datos.
- Visualización en tiempo real de nuevas pujas mediante Supabase Realtime, con respaldo de actualización periódica.
- **Fuera de alcance:** pagos, notificaciones por correo y subida de imágenes a Storage.

---

## 2. Tecnologías seleccionadas

| Capa | Tecnología | Justificación |
|---|---|---|
| Base de datos | **Supabase (PostgreSQL 15+)** | Motor relacional administrado: permite diseñar tablas con claves foráneas, restricciones y normalización hasta 3FN. |
| API de datos | **PostgREST** (incluido en Supabase) | Expone cada tabla como un endpoint REST. El navegador envía `SELECT/INSERT/UPDATE/DELETE` sin necesidad de servidor propio. |
| Autenticación | **Supabase Auth (GoTrue)** | Login por correo/contraseña y sesiones JWT sin implementar un backend. |
| Seguridad | **RLS + políticas PostgreSQL** | La autorización se ejecuta en la base de datos, no solo en la interfaz. |
| Frontend | **HTML5, CSS3, JavaScript (ES6+) puro** | Sin compilación ni dependencias locales: se abre `index.html` y funciona. |
| Diseño visual | **Bootstrap 5.3 + Bootstrap Icons** (CDN) | Interfaz responsive y consistente con poco código. |
| Cliente de BD | **@supabase/supabase-js v2** (CDN, build UMD) | Permite usar la variable global `supabase`; compatible con `file://`. |

### ¿Por qué PostgreSQL y no MongoDB?

El requerimiento pide **varias tablas normalizadas hasta la tercera forma normal (3FN)** y un control de acceso por roles. La normalización es un concepto del modelo relacional: en MongoDB se modelaría con documentos embebidos (categoría y estado dentro de cada lote), lo que **repite información** y no permite demostrar dependencias funcionales ni 3FN. Supabase resuelve además el login y las políticas de filas en el mismo servicio, por lo que es la opción que cumple todos los criterios de evaluación con menos piezas móviles. (Comparativa completa en el **Anexo A**.)

---

## 3. Diseño de la base de datos

### 3.1 Modelo entidad-relación

```mermaid
erDiagram
    AUTH_USERS ||--o| PERFILES : "1:1"
    ROLES ||--o{ PERFILES : "asigna"
    CATEGORIAS ||--o{ LOTES : "clasifica"
    ESTADOS_LOTE ||--o{ LOTES : "define"
    LOTES ||--o{ PUJAS : "recibe"
    PERFILES ||--o{ PUJAS : "realiza"

    ROLES {
        smallint id_rol PK
        text nombre UK
        text descripcion
    }
    PERFILES {
        uuid id_perfil PK
        smallint id_rol FK
        text nombre_completo
        boolean activo
        timestamptz created_at
    }
    CATEGORIAS {
        bigint id_categoria PK
        text nombre UK
        text descripcion
    }
    ESTADOS_LOTE {
        smallint id_estado PK
        text nombre UK
        text descripcion
    }
    LOTES {
        bigint id_lote PK
        text titulo
        text descripcion
        bigint id_categoria FK
        smallint id_estado FK
        numeric precio_inicial
        numeric precio_actual
        timestamptz fecha_cierre
        text url_imagen
        boolean eliminado_logico
        timestamptz fecha_eliminacion
        timestamptz created_at
        timestamptz updated_at
    }
    PUJAS {
        bigint id_puja PK
        bigint id_lote FK
        uuid id_perfil FK
        numeric monto
        timestamptz created_at
    }
```

> `auth.users` es una tabla administrada por Supabase Auth; **no la creamos ni la modificamos**. Nuestro `perfiles.id_perfil` apunta a ella con `ON DELETE CASCADE`.

### 3.2 Diccionario de datos

#### `roles` — catálogo de roles

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id_rol` | smallint | PK, identity | Identificador del rol. |
| `nombre` | text | UNIQUE, CHECK (`administrador`, `cliente`) | Nombre del rol. |
| `descripcion` | text | — | Descripción del catálogo. |

#### `perfiles` — datos propios de cada usuario

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id_perfil` | uuid | PK, FK → `auth.users(id)` ON DELETE CASCADE | Mismo UUID que el usuario de Auth. |
| `id_rol` | smallint | FK → `roles(id_rol)` ON DELETE RESTRICT | Rol asignado. |
| `nombre_completo` | text | NOT NULL | Nombre mostrado en la interfaz. |
| `activo` | boolean | NOT NULL, DEFAULT `true` | Permite deshabilitar un usuario. |
| `created_at` | timestamptz | DEFAULT `now()` | Fecha de creación. |

#### `categorias` — catálogo de categorías

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id_categoria` | bigint | PK, identity | Identificador. |
| `nombre` | text | UNIQUE, NOT NULL | Electrónica, Deportes, Libros, etc. |
| `descripcion` | text | — | Texto descriptivo. |

#### `estados_lote` — catálogo del ciclo de vida

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id_estado` | smallint | PK, identity | Identificador. |
| `nombre` | text | UNIQUE, CHECK (`activa`, `cerrada`, `cancelada`) | Estado de la subasta. |
| `descripcion` | text | — | Texto descriptivo. |

#### `lotes` — entidad central del CRUD

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id_lote` | bigint | PK, identity | Identificador del lote. |
| `titulo` | text | NOT NULL, CHECK longitud 3–120 | Título de la subasta. |
| `descripcion` | text | NOT NULL, DEFAULT `''` | Descripción del artículo. |
| `id_categoria` | bigint | FK → `categorias` RESTRICT | Categoría (solo la clave, no su nombre). |
| `id_estado` | smallint | FK → `estados_lote` RESTRICT | Estado (solo la clave). |
| `precio_inicial` | numeric(12,2) | CHECK `>= 0` | Precio base. |
| `precio_actual` | numeric(12,2) | CHECK `>= precio_inicial` | Precio vigente. |
| `fecha_cierre` | timestamptz | NOT NULL | Fecha y hora de cierre. |
| `url_imagen` | text | CHECK `^https?://` | Imagen opcional del lote. |
| `eliminado_logico` | boolean | NOT NULL, DEFAULT `false` | `true` = borrado lógico aplicado. |
| `fecha_eliminacion` | timestamptz | CHECK coherente con el flag | Cuándo se aplicó el borrado lógico. |
| `created_at` | timestamptz | DEFAULT `now()` | Auditoría de creación. |
| `updated_at` | timestamptz | DEFAULT `now()` + trigger | Auditoría de modificación. |

#### `pujas` — participación de los clientes

| Columna | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id_puja` | bigint | PK, identity | Identificador de la oferta. |
| `id_lote` | bigint | FK → `lotes(id_lote)` ON DELETE CASCADE | Lote sobre el que se puja. |
| `id_perfil` | uuid | FK → `perfiles(id_perfil)` ON DELETE CASCADE | Autor de la oferta. |
| `monto` | numeric(12,2) | CHECK `> 0` | Valor ofertado. |
| `created_at` | timestamptz | DEFAULT `now()` | Momento de la puja. |

### 3.3 Normalización hasta 3FN

| Forma normal | Cómo se cumple |
|---|---|
| **1FN** | Todos los atributos son atómicos. No hay listas ni grupos repetitivos: un lote tiene **una** categoría y **un** estado, representados por claves foráneas. |
| **2FN** | Todas las tablas tienen clave primaria de **una sola columna**, por lo que no puede existir una dependencia parcial. |
| **3FN** | Ningún atributo no clave depende de otro atributo no clave. En `lotes` **no** se guarda `nombre_categoria` ni `nombre_estado` (se resuelven por FK). En `perfiles` **no** se guarda `nombre_rol` ni `correo` (el correo vive en `auth.users`). Por eso cambiar el nombre de una categoría se hace en **una sola fila** y se refleja en todos los lotes. |

> **Nota sobre `precio_actual`:** es un atributo derivado de la puja máxima que se conserva en `lotes` por rendimiento (evita un `MAX()` sobre `pujas` en cada listado). Se mantiene coherente porque `realizar_puja()` inserta la oferta y actualiza el precio **en la misma transacción**. La otra alternativa —calcularlo con una vista— se descarta para no recalcular agregados en cada consulta.

### 3.4 Eliminación lógica vs. eliminación física

| Mecanismo | Operación SQL | Efecto | Reversible | Uso en el sistema |
|---|---|---|---|---|
| **Lógica** | `UPDATE lotes SET eliminado_logico = true, fecha_eliminacion = now()` | La fila sigue en la tabla, pero desaparece de las consultas del cliente. | Sí, botón *Restaurar*. | Acción por defecto al pulsar "Eliminar". |
| **Física** | `DELETE FROM lotes WHERE id_lote = …` | La fila desaparece de PostgreSQL. | No. | Botón "Eliminar definitivamente" con doble confirmación. |

El trigger `chk_fecha_borrado` garantiza que `eliminado_logico = true` siempre tenga su `fecha_eliminacion` y viceversa, evitando estados incoherentes.

### 3.5 Seguridad y matriz de permisos (RLS)

| Acción | Administrador | Cliente |
|---|:---:|:---:|
| Leer lotes según estado / categoría / texto | ✔ | ✔ |
| Leer lotes con borrado lógico | ✔ | ✘ (RLS) |
| Crear lote (INSERT) | ✔ | ✘ (RLS) |
| Editar lote (UPDATE) | ✔ | ✘ (RLS) |
| Borrado lógico (UPDATE) | ✔ | ✘ (RLS) |
| Restaurar (UPDATE) | ✔ | ✘ (RLS) |
| Borrado físico (DELETE) | ✔ | ✘ (RLS) |
| Leer catálogos | ✔ | ✔ |
| Leer perfiles | Todos | Solo el suyo |
| Leer pujas de lotes visibles | ✔ | ✔ |
| Insertar puja directamente (INSERT) | ✘ (sin política) | ✘ (RLS) |
| Registrar puja mediante `realizar_puja()` | ✔ | ✔ |

La función `public.es_admin()` se declara `SECURITY DEFINER` para evitar recursión entre las políticas de `perfiles` y de `lotes`. La **anon key** es pública por diseño: la protección real son estas políticas.

`pujas` no tiene política de `INSERT`, `UPDATE` ni `DELETE`: la única vía de escritura es `realizar_puja()`, declarada también `SECURITY DEFINER`. Dentro de la función se comprueba la sesión (`auth.uid()`), que el perfil esté activo, que el lote exista y esté `activa` y sin borrado lógico, que no haya vencido, que el monto tenga dos decimales y supere el mínimo del 5 %, y que el participante no sea ya el líder. El `SELECT … FOR UPDATE` bloquea la fila del lote para serializar pujas simultáneas: no se puede perder una oferta por concurrencia ni falsificar un precio desde el navegador.

---

## 4. Arquitectura de la conexión

```mermaid
flowchart LR
    A[Navegador<br/>HTML + Bootstrap + JS] --> B["@supabase/supabase-js<br/>config.js: URL + anon key"]
    B -->|HTTPS REST| C[PostgREST<br/>API de Supabase]
    B -->|HTTPS| D[GoTrue<br/>Supabase Auth]
    C -->|POST /rpc/realizar_puja| F[(Función SECURITY DEFINER<br/>valida + inserta + actualiza precio)]
    F --> E[(PostgreSQL<br/>lotes, pujas, categorias,<br/>estados, perfiles, roles)]
    E -->|Realtime| A
    D --> E
    E -->|RLS aplica la política<br/>según el JWT| C
    C -->|JSON| A
```

**No hay base de datos local.** No hay archivos `.db`, `.sqlite` ni servidor instalado. Si se borra la carpeta del proyecto y se vuelve a abrir desde otro equipo, los datos siguen en Supabase.

### Flujo de una petición (ejemplo: crear un lote)

1. El administrador rellena el formulario y pulsa *Crear lote*.
2. `app.js` construye el objeto `payload` y llama a `sb.from('lotes').insert(payload)`.
3. El SDK envía `POST /rest/v1/lotes` con el **JWT** de la sesión en la cabecera `Authorization`.
4. PostgreSQL evalúa la política `lotes_insertar_admin`: comprueba `public.es_admin()`.
5. Si es administrador, se inserta la fila; si es cliente, la respuesta es un error de RLS.
6. El SDK devuelve el resultado y la interfaz recarga el listado con `SELECT`.

### Flujo de una puja (ejemplo: cliente)

1. El cliente elige un monto sugerido o escribe su oferta y pulsa *Confirmar puja*.
2. `app.js` llama a `sb.rpc('realizar_puja', { p_id_lote, p_monto })`, que envía `POST /rest/v1/rpc/realizar_puja` con el JWT.
3. La función `SECURITY DEFINER` valida la sesión, el perfil, el lote, el estado, la fecha, el mínimo del 5 % y el liderazgo; bloquea la fila con `FOR UPDATE`.
4. Inserta la fila en `pujas` y actualiza `lotes.precio_actual` en la misma transacción. Cualquier validación fallida lanza una excepción y no escribe nada.
5. PostgREST devuelve el resultado; la interfaz recarga lotes, pujas propias y contadores. Realtime notifica a los demás participantes.

---

## 5. Explicación técnica de la solución

- **Estado de la aplicación:** `app.js` es un IIFE que mantiene en memoria el rol, la vista activa, los catálogos, los lotes y las pujas propias. Cada operación (CRUD o puja) vuelve a consultar la nube (`cargarDatos()`), de modo que la pantalla siempre refleja el estado real de PostgreSQL.
- **Dos vistas, un mismo navegador:** el rol determina la vista inicial; el administrador puede alternar con *Panel* / *Vista cliente*. Los elementos `.admin-only` se ocultan para el cliente y las acciones siguen protegidas por RLS.
- **Sesión:** `sb.auth.onAuthStateChange()` reacciona a `INITIAL_SESSION`, `SIGNED_IN` y `SIGNED_OUT`. Al iniciar sesión se consulta `perfiles` para obtener el rol; si el usuario de Auth no tiene perfil, se cierra la sesión con un aviso.
- **Permisos en dos capas:** la interfaz oculta los botones con `.admin-only`, pero la **barrera real** es RLS. Aunque un cliente modifique el JavaScript con las DevTools, el `INSERT`/`UPDATE`/`DELETE` será rechazado en la base de datos.
- **Consulta con relaciones:** el `select` usa `categorias(nombre)` y `estados_lote(nombre)`, que PostgREST resuelve automáticamente a partir de las claves foráneas. Así se demuestra en pantalla el nombre de la categoría sin haberlo duplicado en `lotes`.
- **Auditoría:** el trigger `trg_lotes_updated_at` actualiza `updated_at` en cada modificación, incluidos el borrado lógico y la restauración.
- **Restricciones de integridad:** `CHECK (precio_actual >= precio_inicial)` y `CHECK` de coherencia de borrado se ejecutan en el servidor, no en el navegador. La interfaz ajusta `precio_actual` para no violar la primera.
- **Editor profesional:** el modal de lote mantiene siempre visibles **Cancelar** y **Guardar cambios** en un pie fijo; detecta cambios sin guardar y pide confirmación antes de descartarlos. Los campos dinámicos por categoría se recalculan al cambiar la categoría y se persisten en la columna JSONB `atributos` (antes se mostraban pero no se guardaban).
- **Pujas atómicas:** `realizar_puja()` valida en servidor y usa `FOR UPDATE`; dos pujas simultáneas se serializan y `precio_actual` nunca queda desincronizado del historial. No se insertan pujas semilla: cada subasta activa empieza en 0 para poder comprobar el flujo completo desde el cliente.
- **Filtrado del cliente:** el `SELECT` acepta categoría, texto y estado; el refresco automático (20 s) vuelve a leer con esos mismos filtros. Si hay un modal abierto se suspende para no cambiar la pantalla mientras se lee o se puja. La descripción completa se consulta con el botón *ojo*.
- **Tiempo real y resiliencia:** `supabase.channel('subasta-cloud-cambios')` escucha `INSERT` en `pujas` y `UPDATE` en `lotes`. Si el proyecto no publica esos eventos, un refresco automático cada 20 s mantiene la vista al día. La cuenta regresiva se actualiza cada segundo en el navegador.
- **Manejo de errores:** los mensajes de RLS, JWT, red y validación de puja se traducen a avisos comprensibles en un *toast* o dentro del modal de puja.

---

## 6. Guion de demostración paso a paso (10–12 min)

| # | Acción en pantalla | Qué decir | Verificación |
|---|---|---|---|
| 1 | Mostrar `config.js` y la esquina superior derecha | "La URL y la anon key apuntan a nuestro proyecto Supabase; el indicador confirma la conexión." | Badge verde *Conectado · ⟨proyecto⟩.supabase.co* |
| 2 | Ingresar como `admin@subasta.demo` | "El perfil y el rol también vienen de la nube; por eso aparece el badge *Administrador*." | Aparecen los botones *Nuevo lote* y las acciones. |
| 3 | Listar y usar buscador / filtros | "El `SELECT` se ejecuta en Supabase con RLS; los filtros se traducen a parámetros de la API REST." | La tabla se actualiza. |
| 4 | **CREATE** → *Nuevo lote*, rellenar y guardar | "Insertamos una fila en `lotes` con sus claves foráneas a categoría y estado." | Toast verde + nuevo registro arriba. |
| 5 | Abrir Supabase → Table Editor → `lotes` → Refresh | "Aquí está la fila recién creada, con `eliminado_logico = false`." | Fila visible en la consola cloud. |
| 6 | **UPDATE** → lápiz, cambiar precio y estado, guardar | "Es un `UPDATE`; el trigger actualiza `updated_at` automáticamente." | Toast + precio nuevo en la tabla y en Table Editor. |
| 7 | **DELETE lógico** → icono archivo → confirmar | "No es un `DELETE`: es un `UPDATE` que marca `eliminado_logico = true`." | El lote desaparece del listado. |
| 8 | En Table Editor, filtrar `eliminado_logico = true` | "La fila sigue en la base de datos; por eso se puede recuperar." | Fila presente con la marca y su `fecha_eliminacion`. |
| 9 | Activar *Ver eliminados* → *Restaurar* | "Volvemos a poner el flag en `false`." | El lote reaparece. |
| 10 | **DELETE físico** → icono papelera → confirmar | "Ahora sí ejecutamos `DELETE FROM lotes`: es irreversible." | Toast de eliminación definitiva. |
| 11 | En Table Editor → Refresh | "La fila ya no existe en PostgreSQL." | Registro ausente. |
| 12 | En el editor, modificar un campo y pulsar *Cancelar* | "El botón Guardar y el botón Cancelar siempre están visibles; si hay cambios sin guardar, se pide confirmación antes de descartarlos." | Modal *¿Descartar los cambios?* y valores originales conservados. |
| 13 | Cerrar sesión y entrar como `cliente@subasta.demo` | "El cliente ve las subastas con precio, mínimo y cuenta regresiva; puede filtrar por estado y no tiene botones de modificación." | Tarjetas legibles, filtro *Estado*, botón ojo y sin botones CRUD. |
| 14 | Cambiar el filtro *Estado* a *cerrada* y volver a *activa* | "El `SELECT` se reenvía con el estado elegido. El refresco automático respeta el filtro y no cambia la pantalla con un modal abierto." | Aparecen las subastas cerradas; al volver, las activas. |
| 15 | Pulsar el botón *ojo* de una tarjeta | "Se abre la ficha con la descripción completa y los atributos guardados en JSONB." | Modal de detalle sin texto recortado. |
| 16 | Pulsar *Pujar ahora* en una subasta activa (sin pujas), elegir +5 % y confirmar | "Llamamos a `realizar_puja()`; PostgreSQL valida el monto y actualiza `precio_actual` en la misma transacción." | Toast verde, contador pasa de 0 a 1 y la tarjeta muestra *Vas ganando*. |
| 17 | Abrir Supabase → Table Editor → `pujas` → Refresh | "Aquí está la fila de la puja con el `id_perfil` del cliente." | Fila nueva con su `monto` y `created_at`. |
| 18 | Pulsar *Ver historial* en la tarjeta | "El historial se lee con RLS: el cliente ve su nombre; los demás aparecen como *Participante*." | Lista ordenada, oferta ganadora marcada. |
| 19 | (Opcional) intentar una puja menor al mínimo o sobre una subasta cerrada | "La base de datos rechaza la operación aunque la interfaz se haya modificado." | Mensaje *La puja mínima es …* / *La subasta ya cerró*. |
| 20 | (Opcional) desde DevTools intentar un `insert` directo en `pujas` | "No hay política de INSERT: solo se puede escribir mediante la función segura." | Error de *row-level security*. |

---

## 7. Checklist de verificación en la plataforma cloud

Marca cada casilla mientras haces la demostración.

| ✔ | Operación | Dónde mirar en Supabase | Resultado esperado |
|:---:|---|---|---|
| ☐ | Conexión | Project Settings → API | La URL y la anon key coinciden con `config.js`. |
| ☐ | Estructura | Table Editor | Existen 6 tablas: `roles`, `perfiles`, `categorias`, `estados_lote`, `lotes`, `pujas`. |
| ☐ | Normalización | Table Editor → `lotes` | La tabla tiene `id_categoria` e `id_estado`, **no** columnas con los nombres. |
| ☐ | Usuarios | Authentication → Users | Aparecen `admin@subasta.demo` y `cliente@subasta.demo` con email confirmado. |
| ☐ | Roles | Table Editor → `perfiles` | Cada usuario tiene el `id_rol` correcto. |
| ☐ | CREATE | Table Editor → `lotes` → Refresh | Aparece el lote nuevo con `created_at` reciente. |
| ☐ | READ | Table Editor → `lotes` | Los datos mostrados en la web coinciden con la tabla. |
| ☐ | UPDATE | Table Editor → `lotes` | El precio/estado cambió y `updated_at` es posterior. |
| ☐ | Borrado lógico | Table Editor → filtro `eliminado_logico = true` | La fila sigue existiendo con `fecha_eliminacion` no nula. |
| ☐ | Restauración | Table Editor → filtro `eliminado_logico = false` | La misma fila vuelve a aparecer. |
| ☐ | Borrado físico | Table Editor → Refresh | La fila desaparece definitivamente. |
| ☐ | Pujas | Table Editor → `pujas` → Refresh | Aparece la puja del cliente con `monto`, `id_lote` e `id_perfil`. |
| ☐ | Precio sincronizado | Table Editor → `lotes` | `precio_actual` coincide con la puja ganadora y `updated_at` es posterior. |
| ☐ | Atributos JSONB | Table Editor → `lotes` → `atributos` | Los campos por categoría se guardan (marca, modelo, ISBN…). |
| ☐ | Seguridad | Authentication → Policies / SQL Editor | Las políticas RLS de `lotes` y `pujas` están activas; `pujas` no tiene política de INSERT. |
| ☐ | Función | SQL Editor → Database → Functions | Existe `realizar_puja(bigint, numeric)` como `SECURITY DEFINER`. |
| ☐ | Realtime | Logs → Realtime (o Network del navegador) | Suscripción a `pujas` / `lotes` activa; otra pestaña recibe el cambio. |
| ☐ | Tráfico | Logs → API / PostgREST (plan de pago) o pestaña Network del navegador | Se observan llamadas a `/rest/v1/lotes` y `POST /rest/v1/rpc/realizar_puja`. |

---

## 8. Evidencias sugeridas para la entrega

1. Captura del proyecto Supabase con las 6 tablas en Table Editor.
2. Captura del formulario *Nuevo lote* y del registro en Table Editor (CREATE).
3. Captura antes/después de editar un lote (UPDATE), con los botones *Guardar cambios* y *Cancelar* visibles.
4. Captura con `eliminado_logico = true` en Supabase (DELETE lógico).
5. Captura del `DELETE` físico y la tabla sin la fila.
6. Captura de la vista cliente: tarjetas, cuenta regresiva y estado *Vas ganando*.
7. Captura del modal de puja y de la fila correspondiente en Table Editor → `pujas`.
8. Captura del historial de pujas con la oferta ganadora marcada.
9. (Opcional) grabación de 3–5 minutos siguiendo el guion de la sección 6.

---

## 9. Solución de problemas frecuentes

| Síntoma | Causa probable | Solución |
|---|---|---|
| Aviso amarillo *"Falta configurar la conexión"* | `config.js` todavía tiene los marcadores. | Pegar Project URL y anon key. |
| `Invalid API key` | Se copió la **service_role** key. | Usar la clave **anon public**. |
| `new row violates row-level security policy` | El usuario de Auth no tiene fila en `perfiles`. | Ejecutar el `INSERT` en `perfiles` del README. |
| El login dice *"Email not confirmed"* | Confirmación de correo activada. | Authentication → Providers → Email → desactivar *Confirm email* (demo) o confirmar el correo. |
| La sesión no persiste al recargar con `file://` | Algunos navegadores limitan `localStorage` en archivos locales. | Abrir con un servidor estático: `python -m http.server 5500` y visitar `http://localhost:5500`. |
| Las imágenes de ejemplo no cargan | El servicio `placehold.co` no responde. | Es solo decorativo: sustituir la URL por otra imagen HTTPS. |
| Error en el precio al editar | `precio_inicial` quedó mayor que `precio_actual`. | La app ajusta automáticamente `precio_actual`; verificar el CHECK en la BD. |
| Aviso *"Las pujas todavía no están habilitadas"* | No se ejecutó la migración. | Ejecutar `supabase/migration-pujas.sql` en SQL Editor. |
| *"La puja mínima es …"* | La oferta no supera el 5 % del precio actual. | Pujar al menos ese valor; los botones sugeridos ya lo calculan. |
| *"Ya eres la puja líder"* | El participante intentó superar su propia oferta ganadora. | Esperar a otro participante. |
| *"La subasta ya cerró"* | `fecha_cierre` pasó o el estado no es `activa`. | Elegir otro lote activo. |
| Los atributos por categoría no aparecen guardados | Versión anterior de `app.js` que no enviaba `atributos`. | La versión actual incluye `payload.atributos`; verificar el JSONB en Table Editor. |

---

## 10. Instalación y reproducción

### 10.1 Crear el proyecto en Supabase
1. Entra a supabase.com → **New project**.
2. Elige nombre, contraseña de base de datos y región.

### 10.2 Ejecutar el esquema
En **SQL Editor → New query**, según el caso:

| Situación | Archivo |
|---|---|
| Proyecto nuevo | `supabase/schema.sql` |
| Proyecto que ya tenía el esquema anterior | `supabase/migration-pujas.sql` |
| Reiniciar pujas para la demo | `supabase/limpiar-pujas-demo.sql` |

Pega el contenido completo y pulsa **Run**.

### 10.3 Crear usuarios demo
1. **Authentication → Users → Add user**.
2. Crea `admin@subasta.demo` / `Admin12345!` y `cliente@subasta.demo` / `Cliente12345!`.
3. Marca **Auto Confirm User**.
4. En **SQL Editor** asigna roles:

```sql
insert into public.perfiles (id_perfil, id_rol, nombre_completo)
select u.id, r.id_rol, 'Administrador Demo'
from auth.users u cross join public.roles r
where u.email = 'admin@subasta.demo' and r.nombre = 'administrador'
on conflict (id_perfil) do nothing;

insert into public.perfiles (id_perfil, id_rol, nombre_completo)
select u.id, r.id_rol, 'Cliente Demo'
from auth.users u cross join public.roles r
where u.email = 'cliente@subasta.demo' and r.nombre = 'cliente'
on conflict (id_perfil) do nothing;
```

### 10.4 Configurar la conexión
En **Project Settings → API** copia **Project URL** y **anon public**, y pégalos en `config.js`.

### 10.5 Ejecutar la aplicación
```bash
python -m http.server 5500
```
Abre `http://localhost:5500` e inicia sesión con las cuentas demo.

> No abras `index.html` con doble clic: algunos navegadores bloquean `localStorage` en `file://` y la sesión no persiste.

### 10.6 Publicar en GitHub Pages (para la presentación)
Además de la ejecución local, el sistema se publica en GitHub Pages para la demostración:

1. Sube el proyecto a un repositorio de GitHub.
2. Ve a **Settings → Pages**.
3. En **Source**, elige **Deploy from a branch**.
4. Selecciona la rama `main` y la carpeta `/ (root)`.
5. Pulsa **Save**.
6. La URL pública será: `https://TU-USUARIO.github.io/subasta-cloud-crud/`

> El archivo `index.html` debe estar en la raíz del repositorio. Si está en una subcarpeta, selecciona esa carpeta como fuente.

#### Configuración obligatoria en Supabase para GitHub Pages

Si no se configura esto, el login falla en GitHub Pages porque Supabase rechaza redirecciones no autorizadas:

- **Authentication → URL Configuration → Site URL:** `https://TU-USUARIO.github.io/subasta-cloud-crud/`
- **Redirect URLs:** `https://TU-USUARIO.github.io/subasta-cloud-crud/**`

---

## 11. Estructura de archivos del proyecto

```
subasta-cloud-crud/
├── index.html              Interfaz web (login, panel admin y vista cliente)
├── styles.css              Estilos personalizados sobre Bootstrap
├── app.js                  Lógica: sesión, roles, CRUD, pujas y tiempo real
├── config.js               URL, anon key e incremento mínimo (ÚNICO archivo a editar)
├── supabase/
│   ├── schema.sql          Tablas, RLS, trigger, pujas y datos semilla (sin pujas semilla)
│   ├── migration-pujas.sql Migración para proyectos que ya tenían el esquema anterior
│   └── limpiar-pujas-demo.sql  Borra pujas de prueba y reinicia precio_actual
├── README.md               Pasos de instalación y puesta en marcha
└── documento.md            Este documento
```

---

## 12. Trabajo futuro (no implementado)

- Cierre automático de subastas vencidas mediante un cron de Supabase que cambie el estado a `cerrada`.
- Declaración del ganador y generación del comprobante al finalizar cada lote.
- Confirmación de correo y recuperación de contraseña.
- Subida de imágenes a Supabase Storage en lugar de URLs externas.
- Notificaciones por correo al ser superado en una puja.

---

## Anexo A · Alternativa evaluada: MongoDB Atlas

MongoDB Atlas **también es una plataforma válida** según las instrucciones de la actividad (aparece listada explícitamente). No se descartó por inválida, sino porque choca con dos decisiones propias del proyecto: la normalización a 3FN y el login con roles sin backend.

### A.1 Comparativa

| Criterio | Supabase / PostgreSQL (elegido) | MongoDB Atlas |
|---|---|---|
| Modelo | Relacional: tablas, claves foráneas, restricciones | Documentos BSON agrupados en colecciones |
| Normalización hasta 3FN | ✔ Nativa y demostrable con el diagrama ER | ✘ No aplica: lo habitual es embeber y desnormalizar |
| Login administrador / cliente | Supabase Auth + RLS incluidos | Requiere App Services (legacy), backend propio o Auth0 externo |
| CRUD desde HTML + JS puro | SDK JS directo, funciona con `file://` | Necesita Data API con claves extra o un servidor Node |
| Integridad referencial | FKs y `CHECK` ejecutados por el servidor | Se valida manualmente en la aplicación |
| Eliminación lógica / física | `UPDATE flag` / `DELETE` | `$set { eliminadoLogico: true }` / `deleteOne()` |
| Verificación en la nube | Table Editor | Atlas Data Explorer |
| Mejor para | Datos estructurados, roles, reportes y consistencia | Catálogos con atributos muy heterogéneos y alto volumen |

### A.2 Qué cambiaría en el diseño si se usara MongoDB

Un lote se modelaría como un documento autocontenido:

```js
// Colección "lotes" — MODELO ALTERNATIVO, NO IMPLEMENTADO
{
  _id: ObjectId("..."),
  titulo: "Auriculares Sony WH-1000XM5",
  descripcion: "Cancelación de ruido, como nuevos.",
  categoria: { id: 1, nombre: "Electrónica" },   // embebido
  estado: "activa",
  precio: { inicial: 250, actual: 320 },
  fechaCierre: ISODate("2026-11-30T18:00:00Z"),
  eliminadoLogico: false,
  fechaEliminacion: null
}
```

El problema de ese modelo para **esta** actividad es visible en una sola línea: `categoria.nombre` está repetido dentro de cada lote. Cambiar el nombre de "Electrónica" obligaría a recorrer y actualizar todos los documentos que lo contienen — una **anomalía de actualización** exactamente lo que la 3FN evita en `supabase/schema.sql`, donde el nombre vive una sola vez en `categorias` y los lotes solo guardan `id_categoria`.

### A.3 Veredicto

- Se mantiene **Supabase** porque el entregable exige tablas en 3FN, autenticación por roles y una demo sin instalar nada.
- Se migraría a **MongoDB Atlas** si el profesor pidiera específicamente NoSQL, o si el dominio evolucionara a lotes con atributos muy distintos por categoría (por ejemplo: `kilometraje` para vehículos, `técnica` para obras de arte, `ISBN` para libros). En ese caso la flexibilidad del documento compensaría con creces la pérdida de normalización.

## Anexo B · Evidencias de verificación en Supabase

### B.1 Estructura de la base de datos

*Figura 1. Base de datos en Supabase con las seis tablas del sistema.*

### B.2 CREATE

*Figura 2. Registro creado desde el sistema y reflejado en la tabla `lotes`.*

### B.3 UPDATE

*Figura 3. Registro actualizado; el trigger actualizó `updated_at` automáticamente.*

### B.4 DELETE lógico

*Figura 4. Borrado lógico: la fila permanece con `eliminado_logico = true`.*

### B.5 Pujas

*Figura 5. Puja registrada por el cliente mediante `realizar_puja()`.*

### B.6 Precio sincronizado

*Figura 6. `lotes.precio_actual` sincronizado con la puja máxima.*