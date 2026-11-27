# Subasta Cloud — Puesta en marcha

Sistema web de subasta electrónica conectado a PostgreSQL en **Supabase**. Sin instalaciones: solo configurar un archivo y abrir `index.html`.

Incluye dos perfiles:

- **Administrador:** panel CRUD completo de lotes (crear, editar con **Guardar / Cancelar**, borrado lógico, restauración y borrado físico), contador de pujas e historial.
- **Cliente:** catálogo profesional de subastas activas con cuenta regresiva, montos mínimos, puja en un clic, indicador *"vas ganando / fuiste superado"*, historial de ofertas y actualización en tiempo real.

> **Toda la información vive en la nube.** No hay base de datos local, ni modo demostración con datos falsos: lotes, perfiles y pujas se leen y escriben en Supabase.

---

## ⚠️ Importante si ya tenías el proyecto instalado

El proyecto ya tiene la URL y la anon key configuradas. Si **todavía no ejecutaste la migración de pujas**:

1. Supabase Dashboard → **SQL Editor** → **New query**.
2. Pega todo `supabase/migration-pujas.sql` y pulsa **Run** (debe decir `Success. No rows returned`).

Si la versión anterior creó pujas semilla en lotes activos y quieres probar la **primera puja real**, ejecuta también `supabase/limpiar-pujas-demo.sql`. Borra todas las pujas de demostración y deja `precio_actual = precio_inicial`. Después recarga la web y entra como `cliente@subasta.demo`.

Si creas el proyecto desde cero, ejecuta solamente `supabase/schema.sql` (ya incluye la sección de pujas y **no** crea pujas semilla) y continúa con el paso 3.

---

## Paso 1 · Crear el proyecto en Supabase (solo si es nuevo)

1. Entra a <https://supabase.com> y crea una cuenta.
2. **New project** → ponle un nombre (por ejemplo `subasta-cloud`) y una contraseña de base de datos.
3. Espera a que el proyecto pase a estado *Active*.

## Paso 2 · Crear las tablas (solo si es nuevo)

1. Menú lateral: **SQL Editor** → **New query**.
2. Copia **todo** `supabase/schema.sql`, pégalo y pulsa **Run**.
3. Comprueba en **Table Editor** que existen 6 tablas: `roles`, `perfiles`, `categorias`, `estados_lote`, `lotes` y `pujas`.

## Paso 3 · Habilitar login por correo

1. **Authentication → Sign In / Providers → Email**.
2. Activa el proveedor (viene activo por defecto).
3. Para esta demostración, desactiva **Confirm email** → **Save**.

## Paso 4 · Crear los dos usuarios

**Authentication → Users → Add user → Create new user** (dos veces):

| Email | Contraseña | Auto Confirm User |
|---|---|---|
| `admin@subasta.demo` | `Admin12345!` | ✔ activado |
| `cliente@subasta.demo` | `Cliente12345!` | ✔ activado |

## Paso 5 · Asignar el rol a cada usuario

**SQL Editor → New query**, pega y ejecuta:

```sql
insert into public.perfiles (id_perfil, id_rol, nombre_completo)
select u.id, r.id_rol, 'Administrador Demo'
from auth.users u
cross join public.roles r
where u.email = 'admin@subasta.demo'
  and r.nombre = 'administrador'
on conflict (id_perfil) do nothing;

insert into public.perfiles (id_perfil, id_rol, nombre_completo)
select u.id, r.id_rol, 'Cliente Demo'
from auth.users u
cross join public.roles r
where u.email = 'cliente@subasta.demo'
  and r.nombre = 'cliente'
on conflict (id_perfil) do nothing;
```

> Si vuelves a ejecutar el script, `on conflict` evita duplicados. Los perfiles se usan también para identificar al autor de cada puja.

## Paso 6 · Conectar la web

1. **Project Settings → API**.
2. Copia **Project URL** y la clave **anon public** (*nunca la service_role*).
3. Abre `config.js` y verifica los valores:

```js
SUPABASE_URL: 'https://abcdefgh.supabase.co',
SUPABASE_ANON_KEY: 'eyJhbGciOi...',
PUJA_INCREMENTO_PCT: 0.05
```

4. Ajusta `LOCALE` y `MONEDA` si lo deseas (por defecto `es-CO` / `COP`).
   El incremento mínimo debe coincidir con el `1.05` de la función `realizar_puja()`.

## Paso 7 · Abrir el sistema

Doble clic en `index.html`. El indicador superior debe mostrar **Conectado · ⟨proyecto⟩.supabase.co**.

> **Si la sesión no se mantiene al recargar** (algunos navegadores restringen `localStorage` con `file://`), abre un servidor local en esta carpeta:
>
> ```powershell
> python -m http.server 5500
> ```
>
> y visita `http://localhost:5500`.

---

## Cómo participar como cliente

1. Ingresa con `cliente@subasta.demo` / `Cliente12345!` (o pulsa el acceso rápido **Cliente**).
2. Verás las subastas con precio actual, puja mínima y cuenta regresiva. Usa el filtro **Estado** para ver todas, solo las activas, las cerradas o las canceladas; también puedes buscar por texto y categoría. **Las subastas activas empiezan sin pujas**, para que puedas hacer la primera.
3. Pulsa **Pujar ahora**. Elige un monto sugerido (+5 %, +10 %, +20 %) o escribe tu oferta.
4. Pulsa **Confirmar puja**. La función `realizar_puja()` valida en PostgreSQL:
   - sesión y perfil activo;
   - lote existente, no eliminado y en estado `activa`;
   - fecha de cierre no vencida;
   - monto mínimo (5 % sobre el precio actual) y máximo dos decimales;
   - que no seas ya el líder.
5. La puja se inserta en `pujas` y actualiza `lotes.precio_actual` **en la misma transacción**. Los demás participantes ven el cambio al instante (Realtime, con respaldo de actualización automática cada 20 s).
6. El botón **ojo** abre la ficha completa del lote (descripción sin recortar, datos y atributos). El botón **reloj** muestra el historial de pujas, marca la oferta ganadora y resalta las tuyas.

> La pantalla se actualiza sola cada 20 s para reflejar pujas de otros participantes, pero **no cambia mientras tengas abierto un modal** y respeta los filtros que hayas elegido.

El administrador puede usar **Vista cliente** en la barra superior para probar el flujo sin cerrar sesión.

---

## Operaciones disponibles

| Operación | Administrador | Cliente |
|---|:---:|:---:|
| Crear / editar lote (Guardar y Cancelar) | ✔ | — |
| Ver lotes / buscar / filtrar por categoría y estado | ✔ | ✔ |
| Borrado lógico + restaurar | ✔ | — |
| Borrado físico | ✔ | — |
| Realizar pujas | ✔ | ✔ |
| Ver historial de pujas | ✔ (todos) | ✔ (lotes visibles) |
| Ver pujas propias y estado *vas ganando* | ✔ | ✔ |

**Seguridad:** la interfaz oculta los botones, pero la barrera real son las políticas RLS. La escritura de pujas no es un `INSERT` directo: se hace mediante una función `SECURITY DEFINER` con bloqueo de fila, así que ni modificando el JavaScript se puede falsificar un monto o pujar en una subasta cerrada.

---

## Guion de demostración y verificación

Consulta `documento.md`, secciones **6** (guion paso a paso) y **7** (checklist en la plataforma cloud).

---

## Solución de problemas frecuentes

| Síntoma | Causa probable | Solución |
|---|---|---|
| Aviso amarillo *"Falta configurar la conexión"* | `config.js` todavía tiene los marcadores. | Pegar Project URL y anon key. |
| Aviso *"Las pujas todavía no están habilitadas"* | Falta la tabla `pujas`. | Ejecutar `supabase/migration-pujas.sql`. |
| `Invalid API key` | Se copió la **service_role** key. | Usar la clave **anon public**. |
| `new row violates row-level security policy` | El usuario de Auth no tiene fila en `perfiles`. | Ejecutar el `INSERT` en `perfiles` del paso 5. |
| *"La puja mínima es …"* | La oferta es menor al 5 % del precio actual. | Pujar al menos ese monto. |
| *"Ya eres la puja líder"* | Intentaste mejorar tu propia oferta ganadora. | Esperar a otro participante. |
| *"La subasta ya cerró"* | La fecha de cierre pasó. | Elegir otro lote activo. |
| La subasta activa ya muestra pujas | Se ejecutó una versión anterior con pujas semilla. | Ejecutar `supabase/limpiar-pujas-demo.sql` y recargar. |
| El login dice *"Email not confirmed"* | Confirmación de correo activada. | Desactivar *Confirm email* o confirmar el correo. |
| La sesión no persiste al recargar con `file://` | Restricción de `localStorage`. | Abrir con `python -m http.server 5500`. |
| Las imágenes de ejemplo no cargan | `placehold.co` no responde. | Sustituir la URL por otra imagen HTTPS. |
| Error en el precio al editar | `precio_inicial` mayor que `precio_actual`. | La app ajusta automáticamente `precio_actual`. |

---

## Estructura de archivos del proyecto

```
subasta-cloud-crud/
├── index.html                  Interfaz web (login, panel admin y vista cliente)
├── styles.css                  Estilos personalizados sobre Bootstrap
├── app.js                      Sesión, roles, CRUD y registro de pujas
├── config.js                   URL, anon key e incremento mínimo ( ÚNICO archivo a editar )
├── supabase/
│   ├── schema.sql              Tablas, RLS, trigger, pujas y datos semilla (sin pujas semilla)
│   ├── migration-pujas.sql     Migración para proyectos que ya tenían el esquema anterior
│   └── limpiar-pujas-demo.sql  Borra pujas de prueba y reinicia precio_actual
├── README.md                   Esta guía
└── documento.md                Memoria/documentación de la actividad
```

---

## Records

- La clave **anon es pública**: la seguridad real está en las políticas RLS y en `realizar_puja()`.
- **No hay base de datos local** ni modo demo: todos los datos se leen y escriben en Supabase.
- `precio_actual` se mantiene sincronizado con la puja ganadora mediante la función atómica.
- Para reiniciar la demo, borra los lotes desde Table Editor (se borrarán sus pujas por `ON DELETE CASCADE`) y vuelve a ejecutar la parte de datos semilla de `schema.sql`. No se crean pujas semilla: las subastas siempre arrancan en 0.
