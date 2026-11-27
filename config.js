/* =============================================================================
 *  SUBasta CLOUD · Configuración
 * -----------------------------------------------------------------------------
 *  ÚNICO archivo que debes editar.
 *
 *  1. En Supabase: Project Settings > API
 *  2. Copia "Project URL"  -> SUPABASE_URL
 *  3. Copia "anon public"  -> SUPABASE_ANON_KEY   (NO uses la service_role key)
 *
 *  La clave anon es PÚBLICA por diseño: la seguridad real está en las
 *  políticas RLS de supabase/schema.sql, no en ocultar esta clave.
 * ============================================================================= */

window.APP_CONFIG = {
  SUPABASE_URL: 'https://sawntuokuhbcolmcigtc.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNhd250dW9rdWhiY29sbWNpZ3RjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU2MDE2ODYsImV4cCI6MjExMTE3NzY4Nn0.0tjmjGKKqjjT85nQD67hpiUF4NKKsTqcca9HMNmlmwE',

  APP_NAME: 'Subasta Cloud',

  // Formato de precios en la interfaz (cámbialo si tu proyecto usa otra moneda).
  LOCALE: 'es-CO',
  MONEDA: 'COP',

  // Incremento mínimo entre pujas (5 %). Debe coincidir con el 1.05 usado por
  // la función realizar_puja() en supabase/migration-pujas.sql.
  PUJA_INCREMENTO_PCT: 0.05,

  // Muestra atajos para rellenar el login con las cuentas de la demostración.
  // Crea estas cuentas en Authentication > Users antes de usar el sistema.
  MOSTRAR_CREDENCIALES_DEMO: true,
  CREDENCIALES_DEMO: [
    { rol: 'Administrador', email: 'admin@subasta.demo', password: 'Admin12345!' },
    { rol: 'Cliente',       email: 'cliente@subasta.demo', password: 'Cliente12345!' }
  ],

  // Plantillas de campos específicos por categoría.
  // Al elegir una categoría en el formulario aparecen sus campos. Se guardan
  // dentro de la columna JSONB "atributos" de la tabla lotes.
  // Para agregar un tipo de producto nuevo: crea la categoría en Supabase y
  // añade aquí su plantilla. No hace falta modificar tablas ni código de la app.
  CAMPOS_POR_CATEGORIA: {
    'Electrónica': [
      { clave: 'marca', etiqueta: 'Marca', tipo: 'text', placeholder: 'Ej. Sony' },
      { clave: 'modelo', etiqueta: 'Modelo', tipo: 'text', placeholder: 'Ej. WH-1000XM5' },
      { clave: 'garantia_meses', etiqueta: 'Garantía (meses)', tipo: 'number', placeholder: 'Ej. 12' }
    ],
    'Arte y coleccionismo': [
      { clave: 'autor', etiqueta: 'Autor', tipo: 'text', placeholder: 'Ej. Canon' },
      { clave: 'anio', etiqueta: 'Año', tipo: 'number', placeholder: 'Ej. 1978' },
      { clave: 'tecnica', etiqueta: 'Técnica', tipo: 'text', placeholder: 'Ej. Réflex 35 mm' }
    ],
    'Hogar y muebles': [
      { clave: 'material', etiqueta: 'Material', tipo: 'text', placeholder: 'Ej. Roble' },
      { clave: 'medidas', etiqueta: 'Medidas', tipo: 'text', placeholder: 'Ej. 78 x 82 x 75 cm' },
      { clave: 'color', etiqueta: 'Color', tipo: 'text', placeholder: 'Ej. Gris' }
    ],
    'Deportes': [
      { clave: 'talla', etiqueta: 'Talla', tipo: 'text', placeholder: 'Ej. M' },
      { clave: 'peso_kg', etiqueta: 'Peso (kg)', tipo: 'number', placeholder: 'Ej. 13.5' }
    ],
    'Libros': [
      { clave: 'isbn', etiqueta: 'ISBN', tipo: 'text', placeholder: 'Ej. 978-84-206-4321-0' },
      { clave: 'editorial', etiqueta: 'Editorial', tipo: 'text', placeholder: 'Ej. Editorial Clásica' },
      { clave: 'anio_publicacion', etiqueta: 'Año de publicación', tipo: 'number', placeholder: 'Ej. 1948' }
    ]
  }
};
