/* =============================================================================
 *  SUBASTA CLOUD · Lógica de la aplicación
 * -----------------------------------------------------------------------------
 *  Este archivo NO contiene credenciales. Usa window.APP_CONFIG (config.js).
 *  Todas las operaciones (CRUD de lotes y REGISTRO DE PUJAS) se envían al SDK de
 *  Supabase, que habla con PostgreSQL en la nube mediante PostgREST.
 *  No existe ninguna base de datos local ni modo demostración con datos falsos.
 * ============================================================================= */

(function () {
  'use strict';

  const CFG = window.APP_CONFIG || {};
  const $  = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.prototype.slice.call(document.querySelectorAll(sel));

  const LOCALE = CFG.LOCALE || 'es-CO';
  const MONEDA = CFG.MONEDA || 'COP';
  const INCREMENTO = Number(CFG.PUJA_INCREMENTO_PCT || 0.05);

  const PLACEHOLDER_IMG = 'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90">' +
    '<rect width="120" height="90" fill="#e9edf3"/>' +
    '<text x="60" y="52" font-family="sans-serif" font-size="10" fill="#98a2b3" text-anchor="middle">SIN IMAGEN</text>' +
    '</svg>'
  );

  let sb = null;
  let sesion = null;
  let perfil = null;
  let rol = 'cliente';
  let vista = 'cliente';
  let catalogos = { categorias: [], estados: [] };
  let lotes = [];
  let misPujas = [];
  let conteoPujas = {};
  let miMaxPorLote = {};
  let pujasDisponibles = true;
  let verEliminados = false;
  let detalleLote = null;
  let formDirty = false;
  let confirmCallback = null;
  let searchTimer = null;
  let refrescoTimer = null;
  let canalRealtime = null;

  let modalLote, modalDetalle, modalConfirm, modalDescartar, modalPuja, modalHistorial;

  /* ---------------------------------------------------------------- helpers */

  function esc(valor) {
    return String(valor === null || valor === undefined ? '' : valor).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtMoney(valor) {
    try {
      return new Intl.NumberFormat(LOCALE, {
        style: 'currency', currency: MONEDA, minimumFractionDigits: 2, maximumFractionDigits: 2
      }).format(Number(valor) || 0);
    } catch (e) {
      return (Number(valor) || 0).toFixed(2);
    }
  }

  function fmtMoneyCorto(valor) {
    const texto = fmtMoney(valor);
    return texto.replace(/\s*COP\b/i, '').trim();
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    try {
      return new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
    } catch (e) {
      return String(iso);
    }
  }

  function fmtHora(iso) {
    if (!iso) return '—';
    try {
      return new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
    } catch (e) {
      return String(iso);
    }
  }

  function toLocalInput(iso) {
    const d = new Date(iso);
    const offset = d.getTimezoneOffset() * 60000;
    return new Date(d.getTime() - offset).toISOString().slice(0, 16);
  }

  function round2(n) {
    return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  }

  function pujaMinima(precioActual) {
    return round2(Math.max(round2(Number(precioActual) * (1 + INCREMENTO)), round2(Number(precioActual) + 0.01)));
  }

  function estadoEsActivo(lote) {
    return !!(lote.estados_lote && lote.estados_lote.nombre === 'activa');
  }

  function idEstadoActivo() {
    const e = (catalogos.estados || []).find(function (x) { return x.nombre === 'activa'; });
    return e ? e.id_estado : null;
  }

  function toast(mensaje, tipo) {
    const iconos = { success: 'check-circle-fill', error: 'exclamation-octagon-fill', warning: 'exclamation-triangle-fill' };
    const el = document.createElement('div');
    el.className = 'toast-msg ' + (tipo || '');
    el.innerHTML = '<i class="bi bi-' + (iconos[tipo] || 'info-circle-fill') + ' me-2"></i><span>' + esc(mensaje) + '</span>';
    $('#toastContainer').appendChild(el);
    window.setTimeout(function () {
      el.style.transition = 'opacity .3s ease';
      el.style.opacity = '0';
      window.setTimeout(function () { el.remove(); }, 320);
    }, 4200);
  }

  function handleError(error, contexto) {
    console.error('[Subasta Cloud]', contexto || '', error);
    let msg = (error && error.message) ? error.message : 'Error desconocido al comunicarse con la nube.';
    if (/row-level security/i.test(msg)) {
      msg = 'La política de seguridad (RLS) rechazó la operación: tu rol no tiene permiso para hacer esto.';
    } else if (/jwt|token|expired/i.test(msg)) {
      msg = 'Tu sesión venció. Cierra sesión y vuelve a ingresar.';
    } else if (/failed to fetch|network|networkerror/i.test(msg)) {
      msg = 'No se pudo contactar con Supabase. Revisa tu conexión y la URL en config.js.';
    } else if (/PGRST205|could not find the table/i.test(msg)) {
      msg = 'Falta ejecutar la migración de pujas en Supabase (supabase/migration-pujas.sql).';
    }
    toast(msg, 'error');
  }

  function llenarSelect(select, items, idKey, placeholder) {
    const anterior = select.value;
    select.innerHTML = '<option value="">' + esc(placeholder) + '</option>' +
      items.map(function (it) {
        return '<option value="' + esc(it[idKey]) + '">' + esc(it.nombre) + '</option>';
      }).join('');
    if (anterior && items.some(function (it) { return String(it[idKey]) === String(anterior); })) {
      select.value = anterior;
    }
  }

  /* ------------------------------------------- atributos dinámicos (JSONB)  */

  function nombreCategoriaSeleccionada() {
    const sel = $('#loteCategoria');
    const opt = sel && sel.selectedOptions && sel.selectedOptions[0];
    return opt ? opt.textContent.trim() : '';
  }

  function plantillaActual() {
    const plantillas = CFG.CAMPOS_POR_CATEGORIA || {};
    return plantillas[nombreCategoriaSeleccionada()] || [];
  }

  function renderCamposDinamicos(valores) {
    const cont = $('#camposDinamicos');
    const nombre = nombreCategoriaSeleccionada();
    $('#catAttrsLabel').textContent = nombre || 'Sin categoría';
    const campos = plantillaActual();

    if (!campos.length) {
      cont.innerHTML = '<p class="text-muted small mb-0">Esta categoría no tiene campos adicionales ' +
        'definidos. Puedes agregarla en <code>config.js</code>.</p>';
      return;
    }

    cont.innerHTML = '<div class="row g-2">' + campos.map(function (c) {
      const tipo = c.tipo === 'number' ? 'number' : 'text';
      const paso = c.tipo === 'number' ? ' step="any"' : '';
      return '<div class="col-md-4">' +
        '<label class="form-label small fw-semibold" for="attr_' + esc(c.clave) + '">' + esc(c.etiqueta) + '</label>' +
        '<input type="' + tipo + '"' + paso + ' class="form-control form-control-sm" id="attr_' + esc(c.clave) +
        '" data-attr="' + esc(c.clave) + '" placeholder="' + esc(c.placeholder || '') + '">' +
        '</div>';
    }).join('') + '</div>';

    campos.forEach(function (c) {
      const input = document.getElementById('attr_' + c.clave);
      if (input && valores && valores[c.clave] !== undefined && valores[c.clave] !== null) {
        input.value = valores[c.clave];
      }
    });
  }

  function recogerAtributos() {
    const plantilla = plantillaActual();
    const atributos = {};
    $$('#camposDinamicos [data-attr]').forEach(function (input) {
      const valor = input.value.trim();
      if (valor === '') return;
      const campo = plantilla.find(function (c) { return c.clave === input.dataset.attr; });
      atributos[input.dataset.attr] = (campo && campo.tipo === 'number') ? Number(valor) : valor;
    });
    return atributos;
  }

  function etiquetaAttr(categoria, clave) {
    const plantillas = CFG.CAMPOS_POR_CATEGORIA || {};
    const campos = plantillas[categoria] || [];
    const encontrado = campos.find(function (c) { return c.clave === clave; });
    return encontrado ? encontrado.etiqueta : clave;
  }

  function resumenAtributos(lote, categoria) {
    const attrs = lote.atributos || {};
    return Object.keys(attrs).slice(0, 3).map(function (k) {
      return esc(etiquetaAttr(categoria, k)) + ': <strong>' + esc(attrs[k]) + '</strong>';
    }).join(' · ');
  }

  /* ------------------------------------------------------------ inicializar */

  var VERSION = '20261125c';

  function verificarDom() {
    const requeridos = [
      'loginAppName', 'appNameNav', 'demoCredentials', 'configError', 'loginBtn',
      'loginError', 'connectionText', 'connectionBadge', 'toastContainer',
      'userName', 'userEmail', 'userRoleBadge', 'pageTitle', 'pageSubtitle',
      'viewSwitch', 'viewAdminBtn', 'viewClienteBtn', 'adminDashboard', 'clienteDashboard',
      'lotesTableBody', 'loteModal', 'loteForm', 'loteGuardarBtn', 'loteCancelBtn',
      'loteId', 'loteTitulo', 'loteCategoria', 'loteEstado', 'lotePrecioInicial',
      'lotePrecioActual', 'loteFechaCierre', 'camposDinamicos', 'catAttrsLabel',
      'loteModalTitle', 'loteModalSubtitle', 'loteGuardarTexto', 'formDirtyBadge',
      'descartarModal', 'confirmModal', 'confirmBtn', 'detalleModal', 'detalleContenido',
      'pujaModal', 'pujaMonto', 'pujaRapidas', 'historialModal', 'historialContenido',
      'clienteGrid', 'clienteEstado', 'cliActivas', 'cliMisPujas',
      'cliLiderando', 'cliCierranPronto', 'pujasSinMigrar'
    ];
    const faltan = requeridos.filter(function (id) { return !document.getElementById(id); });
    if (!faltan.length) return true;

    console.error('[Subasta Cloud ' + VERSION + '] index.html desactualizado. Faltan IDs:', faltan);
    const aviso = document.createElement('div');
    aviso.className = 'alert alert-danger text-center m-0 rounded-0 position-fixed top-0 start-0 w-100';
    aviso.style.zIndex = '99999';
    aviso.innerHTML = '<strong>Estás usando una versión desactualizada de la interfaz.</strong> ' +
      'Recarga la página (<strong>Ctrl+F5</strong>) para obtener el <code>index.html</code> ' +
      'y el <code>app.js</code> actuales. Elementos faltantes: ' + esc(faltan.join(', '));
    document.body.appendChild(aviso);
    return false;
  }

  function init() {
    if (!verificarDom()) return;
    console.info('[Subasta Cloud] app.js versión ' + VERSION);

    modalLote = new bootstrap.Modal($('#loteModal'));
    modalDetalle = new bootstrap.Modal($('#detalleModal'));
    modalConfirm = new bootstrap.Modal($('#confirmModal'));
    modalDescartar = new bootstrap.Modal($('#descartarModal'));
    modalPuja = new bootstrap.Modal($('#pujaModal'));
    modalHistorial = new bootstrap.Modal($('#historialModal'));

    $('#loginAppName').textContent = CFG.APP_NAME || 'Subasta Cloud';
    $('#appNameNav').textContent = CFG.APP_NAME || 'Subasta Cloud';

    if (!CFG.MOSTRAR_CREDENCIALES_DEMO) {
      $('#demoCredentials').classList.add('d-none');
    } else if (Array.isArray(CFG.CREDENCIALES_DEMO)) {
      const preferidos = ['person', 'shield-check'];
      const btnsDemo = $$('.demo-fill');
      if (btnsDemo.length === CFG.CREDENCIALES_DEMO.length) {
        btnsDemo.forEach(function (btn, i) {
          const cred = CFG.CREDENCIALES_DEMO[i];
          btn.dataset.email = cred.email;
          btn.dataset.password = cred.password;
          btn.innerHTML = '<i class="bi bi-' + (preferidos[i] || 'person') + ' me-1"></i>' + esc(cred.rol);
        });
      }
    }

    bindEventos();
    window.setInterval(actualizarCuentas, 1000);

    const url = String(CFG.SUPABASE_URL || '').trim();
    const key = String(CFG.SUPABASE_ANON_KEY || '').trim();

    if (!url || url.indexOf('TU-PROYECTO') !== -1 || !key || key.indexOf('TU_ANON') !== -1) {
      $('#configError').classList.remove('d-none');
      $('#loginBtn').disabled = true;
      $('#connectionText').textContent = 'Sin configurar';
      $('#connectionBadge').classList.add('is-offline');
      return;
    }

    // SDK de Supabase (cargado por CDN en index.html). Sin modo local.
    sb = window.supabase.createClient(url, key, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
    verificarConexion(url);

    sb.auth.onAuthStateChange(function (event, session) {
      if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') {
        _alIniciarSesion(session);
      } else if (event === 'SIGNED_OUT') {
        detenerSuscripcion();
        sesion = null; perfil = null; rol = 'cliente'; vista = 'cliente';
        lotes = []; misPujas = []; conteoPujas = {}; miMaxPorLote = {};
        detalleLote = null;
        $$('.modal.show').forEach(function (m) {
          const inst = bootstrap.Modal.getInstance(m);
          if (inst) inst.hide();
        });
        $('#appView').classList.add('d-none');
        $('#loginView').classList.remove('d-none');
      }
    });
  }

  async function verificarConexion(url) {
    const badge = $('#connectionBadge');
    try {
      const { error } = await sb.from('categorias').select('id_categoria').limit(1);
      if (error) throw error;
      let host = url;
      try { host = new URL(url).hostname; } catch (e) { /* se deja la URL completa */ }
      $('#connectionText').textContent = 'Conectado · ' + host;
      badge.classList.remove('is-offline');
    } catch (e) {
      $('#connectionText').textContent = 'Sin conexión con la nube';
      badge.classList.add('is-offline');
    }
  }

  /* ------------------------------------------------------------------ sesión */

  async function _alIniciarSesion(session) {
    if (!session || !session.user) return;

    sesion = session;
    $('#loginBtn').disabled = true;

    try {
      // El perfil (y por tanto el rol) también vive en la nube.
      const res = await sb.from('perfiles')
        .select('id_perfil, nombre_completo, activo, roles(nombre)')
        .eq('id_perfil', session.user.id)
        .maybeSingle();

      if (res.error) throw res.error;

      if (!res.data) {
        toast('Tu usuario no tiene un perfil asignado en la base de datos.', 'error');
        await sb.auth.signOut();
        return;
      }
      if (!res.data.activo) {
        toast('Este usuario está inactivo. Contacta al administrador.', 'warning');
        await sb.auth.signOut();
        return;
      }

      perfil = res.data;
      rol = (res.data.roles && res.data.roles.nombre === 'administrador') ? 'administrador' : 'cliente';

      $('#userName').textContent = res.data.nombre_completo || session.user.email;
      $('#userEmail').textContent = session.user.email || '—';
      $('#userRoleBadge').textContent = rol === 'administrador' ? 'Administrador' : 'Cliente';
      $('#userRoleBadge').classList.toggle('cliente', rol !== 'administrador');

      $('#loginView').classList.add('d-none');
      $('#appView').classList.remove('d-none');

      aplicarRoles();
      await Promise.all([cargarCatalogos(), cargarDatos()]);
      iniciarSuscripcion();
      toast('¡Hola, ' + (res.data.nombre_completo || 'participante') + '!', 'success');
    } catch (e) {
      handleError(e, 'inicio de sesión');
    } finally {
      $('#loginBtn').disabled = false;
    }
  }

  function aplicarRoles() {
    const esAdmin = rol === 'administrador';
    vista = esAdmin ? 'admin' : 'cliente';

    $$('.admin-only').forEach(function (el) { el.classList.toggle('d-none', !esAdmin); });
    if (!esAdmin) {
      verEliminados = false;
      $('#toggleEliminados').checked = false;
    }

    $('#viewSwitch').classList.toggle('d-none', !esAdmin);
    $('#viewAdminBtn').classList.toggle('active', vista === 'admin');
    $('#viewClienteBtn').classList.toggle('active', vista === 'cliente');
    $('#adminDashboard').classList.toggle('d-none', vista !== 'admin');
    $('#clienteDashboard').classList.toggle('d-none', vista !== 'cliente');

    $('#pageTitle').textContent = vista === 'admin'
      ? 'Administración de lotes'
      : (esAdmin ? 'Vista cliente · Subastas' : 'Subastas activas');
    $('#pageSubtitle').textContent = vista === 'admin'
      ? 'Gestiona el catálogo y revisa las pujas. Operaciones CRUD directas contra la nube.'
      : 'Explora los lotes disponibles y realiza tu oferta. Cada puja se guarda en la base de datos.';
  }

  function cambiarVista(nueva) {
    if (rol !== 'administrador' || (nueva !== 'admin' && nueva !== 'cliente')) return;
    vista = nueva;
    $('#viewAdminBtn').classList.toggle('active', vista === 'admin');
    $('#viewClienteBtn').classList.toggle('active', vista === 'cliente');
    $('#adminDashboard').classList.toggle('d-none', vista !== 'admin');
    $('#clienteDashboard').classList.toggle('d-none', vista !== 'cliente');
    $('#pageTitle').textContent = vista === 'admin' ? 'Administración de lotes' : 'Vista cliente · Subastas';
    $('#pageSubtitle').textContent = vista === 'admin'
      ? 'Gestiona el catálogo y revisa las pujas. Operaciones CRUD directas contra la nube.'
      : 'Explora los lotes disponibles y realiza tu oferta. Cada puja se guarda en la base de datos.';
    // La consulta de lotes depende de la vista: al cambiar hay que volver a leer
    // la nube para que el cliente no vea lotes cerrados ni eliminados.
    cargarDatos().catch(handleError);
  }

  /* -------------------------------------------------------------- catalogos  */

  async function cargarCatalogos() {
    const [cat, est] = await Promise.all([
      sb.from('categorias').select('id_categoria, nombre').order('nombre'),
      sb.from('estados_lote').select('id_estado, nombre').order('id_estado')
    ]);
    if (cat.error) throw cat.error;
    if (est.error) throw est.error;

    catalogos.categorias = cat.data || [];
    catalogos.estados = est.data || [];

    llenarSelect($('#filterCategoria'), catalogos.categorias, 'id_categoria', 'Todas las categorías');
    llenarSelect($('#filterEstado'), catalogos.estados, 'id_estado', 'Todos los estados');
    llenarSelect($('#loteCategoria'), catalogos.categorias, 'id_categoria', 'Seleccione una categoría');
    llenarSelect($('#loteEstado'), catalogos.estados, 'id_estado', 'Seleccione un estado');

    const cliCat = $('#clienteCategoria');
    const valorCat = cliCat.value;
    llenarSelect(cliCat, catalogos.categorias, 'id_categoria', 'Todas las categorías');
    cliCat.value = valorCat;

    // El cliente también puede filtrar por estado (activa, cerrada, cancelada).
    const cliEst = $('#clienteEstado');
    const valorEst = cliEst.value;
    llenarSelect(cliEst, catalogos.estados, 'id_estado', 'Todos los estados');
    cliEst.value = valorEst;

    $('#statEliminados').textContent = '0';
  }

  /* ------------------------------------------------------------ READ en nube */

  async function cargarLotes() {
    let query = sb.from('lotes')
      .select(
        'id_lote, titulo, descripcion, id_categoria, id_estado, ' +
        'precio_inicial, precio_actual, fecha_cierre, url_imagen, atributos, ' +
        'eliminado_logico, fecha_eliminacion, created_at, ' +
        'categorias(nombre), estados_lote(nombre)'
      )
      .order('created_at', { ascending: false });

    const esVistaCliente = vista === 'cliente';

    if (esVistaCliente) {
      // Siempre se ocultan los borrados lógicamente; el estado lo elige el usuario.
      query = query.eq('eliminado_logico', false);

      const idEst = $('#clienteEstado').value;
      if (idEst) query = query.eq('id_estado', Number(idEst));

      const termino = $('#clienteSearch').value.trim();
      if (termino) query = query.ilike('titulo', '%' + termino + '%');

      const idCat = $('#clienteCategoria').value;
      if (idCat) query = query.eq('id_categoria', Number(idCat));
    } else {
      const termino = $('#searchInput').value.trim();
      if (termino) query = query.ilike('titulo', '%' + termino + '%');

      const idCat = $('#filterCategoria').value;
      if (idCat) query = query.eq('id_categoria', Number(idCat));

      const idEst = $('#filterEstado').value;
      if (idEst) query = query.eq('id_estado', Number(idEst));

      if (!verEliminados) query = query.eq('eliminado_logico', false);
    }

    const { data, error } = await query;
    if (error) throw error;
    lotes = data || [];
  }

  async function cargarConteoPujas() {
    try {
      const { data, error } = await sb.from('pujas').select('id_lote');
      if (error) throw error;
      conteoPujas = {};
      (data || []).forEach(function (p) {
        conteoPujas[p.id_lote] = (conteoPujas[p.id_lote] || 0) + 1;
      });
      pujasDisponibles = true;
      $('#pujasSinMigrar').classList.add('d-none');
    } catch (e) {
      console.warn('[Subasta Cloud] Conteo de pujas no disponible:', e);
      conteoPujas = {};
      pujasDisponibles = false;
      $('#pujasSinMigrar').classList.remove('d-none');
    }
  }

  async function cargarMisPujas() {
    try {
      const { data, error } = await sb.from('pujas')
        .select('id_puja, id_lote, monto, created_at, lotes(titulo, precio_actual)')
        .eq('id_perfil', sesion.user.id)
        .order('created_at', { ascending: false });
      if (error) throw error;
      misPujas = data || [];
      miMaxPorLote = {};
      misPujas.forEach(function (p) {
        const actual = miMaxPorLote[p.id_lote] || 0;
        if (Number(p.monto) > actual) miMaxPorLote[p.id_lote] = Number(p.monto);
      });
    } catch (e) {
      console.warn('[Subasta Cloud] Mis pujas no disponibles:', e);
      misPujas = [];
      miMaxPorLote = {};
    }
  }

  async function cargarDatos() {
    await cargarLotes();
    await Promise.all([cargarConteoPujas(), cargarMisPujas()]);
    renderVista();
  }

  function renderVista() {
    if (vista === 'cliente') renderCliente();
    else renderTabla();
  }

  /* -------------------------------------------------------------- ADMIN: tabla */

  function renderTabla() {
    const tbody = $('#lotesTableBody');
    const totalPujas = Object.keys(conteoPujas).reduce(function (sum, k) { return sum + conteoPujas[k]; }, 0);

    $('#emptyState').classList.toggle('d-none', lotes.length > 0);
    $('#resultCount').textContent = lotes.length + ' registro' + (lotes.length === 1 ? '' : 's') +
      ' · ' + totalPujas + ' puja' + (totalPujas === 1 ? '' : 's');
    $('#statTotal').textContent = lotes.length;
    $('#statActivos').textContent = lotes.filter(estadoEsActivo).length;
    $('#statPujas').textContent = totalPujas;
    $('#statEliminados').textContent = lotes.filter(function (l) { return l.eliminado_logico; }).length;

    if (!lotes.length) {
      tbody.innerHTML = '';
      return;
    }

    const esAdmin = rol === 'administrador';

    tbody.innerHTML = lotes.map(function (l) {
      const categoria = l.categorias ? l.categorias.nombre : '—';
      const estado = l.estados_lote ? l.estados_lote.nombre : '—';
      const vencida = new Date(l.fecha_cierre) < new Date();
      const img = l.url_imagen || PLACEHOLDER_IMG;
      const attrsHtml = resumenAtributos(l, categoria);
      const nPujas = conteoPujas[l.id_lote] || 0;

      let acciones = '<button class="btn btn-sm btn-outline-info" data-action="ver" data-id="' + l.id_lote + '" title="Ver detalle"><i class="bi bi-eye"></i></button>';
      acciones += '<button class="btn btn-sm btn-outline-secondary" data-action="pujas" data-id="' + l.id_lote + '" title="Ver pujas"><i class="bi bi-clock-history"></i></button>';

      if (esAdmin && !l.eliminado_logico) {
        acciones += '<button class="btn btn-sm btn-outline-primary" data-action="editar" data-id="' + l.id_lote + '" title="Editar"><i class="bi bi-pencil"></i></button>';
        acciones += '<button class="btn btn-sm btn-outline-warning" data-action="logico" data-id="' + l.id_lote + '" title="Borrado lógico"><i class="bi bi-archive"></i></button>';
      }
      if (esAdmin && l.eliminado_logico) {
        acciones += '<button class="btn btn-sm btn-outline-success" data-action="restaurar" data-id="' + l.id_lote + '" title="Restaurar"><i class="bi bi-arrow-counterclockwise"></i></button>';
      }
      if (esAdmin) {
        acciones += '<button class="btn btn-sm btn-outline-danger" data-action="fisico" data-id="' + l.id_lote + '" title="Borrado físico"><i class="bi bi-trash3"></i></button>';
      }

      return '<tr class="' + (l.eliminado_logico ? 'deleted-row' : '') + '">' +
        '<td>' +
          '<div class="d-flex align-items-center gap-2">' +
            '<img class="thumb" src="' + esc(img) + '" alt="Imagen del lote">' +
            '<div class="overflow-hidden">' +
              '<div class="lote-titulo">' + esc(l.titulo) + '</div>' +
              '<div class="lote-desc">' + esc(l.descripcion) + '</div>' +
              (attrsHtml ? '<div class="lote-attrs">' + attrsHtml + '</div>' : '') +
              (l.eliminado_logico ? '<span class="badge badge-borrado mt-1">Borrado lógico</span>' : '') +
            '</div>' +
          '</div>' +
        '</td>' +
        '<td><span class="badge badge-categoria">' + esc(categoria) + '</span></td>' +
        '<td><span class="badge badge-' + esc(estado) + '">' + esc(estado) + '</span></td>' +
        '<td class="text-end precio">' + fmtMoney(l.precio_actual) + '</td>' +
        '<td class="text-center"><span class="badge badge-pujas">' + nPujas + '</span></td>' +
        '<td><small>' + fmtDate(l.fecha_cierre) + '</small>' +
          (vencida && !l.eliminado_logico ? '<br><small class="text-danger">Vencida</small>' : '') +
        '</td>' +
        '<td><div class="action-btns">' + acciones + '</div></td>' +
      '</tr>';
    }).join('');

    $$('#lotesTableBody img.thumb').forEach(function (img) {
      img.addEventListener('error', function () { img.src = PLACEHOLDER_IMG; });
    });
  }

  /* ------------------------------------------------------------- CLIENTE: cards */

  function renderCliente() {
    const grid = $('#clienteGrid');
    $('#clienteEmpty').classList.toggle('d-none', lotes.length > 0);

    const ahora = Date.now();
    const activas = lotes.filter(function (l) {
      return estadoEsActivo(l) && new Date(l.fecha_cierre).getTime() > ahora;
    });
    const liderando = lotes.filter(function (l) {
      return miMaxPorLote[l.id_lote] && Number(miMaxPorLote[l.id_lote]) === Number(l.precio_actual);
    }).length;
    const pronto = activas.filter(function (l) {
      return new Date(l.fecha_cierre).getTime() - ahora <= 24 * 3600 * 1000;
    }).length;

    $('#cliActivas').textContent = activas.length;
    $('#cliMisPujas').textContent = misPujas.length;
    $('#cliLiderando').textContent = liderando;
    $('#cliCierranPronto').textContent = pronto;

    if (!lotes.length) {
      grid.innerHTML = '';
      return;
    }

    grid.innerHTML = lotes.map(function (l) {
      const categoria = l.categorias ? l.categorias.nombre : '—';
      const estado = l.estados_lote ? l.estados_lote.nombre : '—';
      const img = l.url_imagen || PLACEHOLDER_IMG;
      const minimo = pujaMinima(l.precio_actual);
      const nPujas = conteoPujas[l.id_lote] || 0;
      const miMax = miMaxPorLote[l.id_lote] || 0;
      const esLider = !!miMax && Number(miMax) === Number(l.precio_actual);
      const participo = !!miMax;
      const cerrada = !estadoEsActivo(l) || new Date(l.fecha_cierre).getTime() <= ahora;
      const attrs = resumenAtributos(l, categoria);

      let estadoPill = '';
      if (participo) {
        estadoPill = esLider
          ? '<span class="pill pill-lider"><i class="bi bi-trophy-fill me-1"></i>Vas ganando</span>'
          : '<span class="pill pill-superada"><i class="bi bi-arrow-up-right me-1"></i>Fuiste superado</span>';
      }

      const textoBoton = estado === 'cancelada' ? 'Subasta cancelada'
        : (cerrada ? 'Subasta cerrada' : 'Pujar ahora');
      let boton = '<button class="btn btn-gold w-100 fw-semibold" data-accion="pujar" data-id="' + l.id_lote + '"' + (cerrada ? ' disabled' : '') + '>' +
        '<i class="bi bi-gavel me-1"></i>' + textoBoton + '</button>';
      if (esLider && !cerrada) {
        boton = '<button class="btn btn-outline-success w-100 fw-semibold" disabled>' +
          '<i class="bi bi-trophy-fill me-1"></i>Ya eres la puja líder</button>';
      }
      if (!pujasDisponibles && !cerrada) {
        boton = '<button class="btn btn-outline-warning w-100 fw-semibold" disabled>' +
          '<i class="bi bi-exclamation-triangle me-1"></i>Pujas sin habilitar</button>';
      }

      return '<div class="col-12 col-md-6 col-xl-4">' +
        '<article class="card lot-card h-100" data-lote="' + l.id_lote + '">' +
          '<div class="lot-image-wrap">' +
            '<img class="lot-image" src="' + esc(img) + '" alt="Imagen del lote">' +
            '<span class="badge lot-cat">' + esc(categoria) + '</span>' +
            '<span class="badge badge-' + esc(estado) + ' lot-estado">' + esc(estado) + '</span>' +
          '</div>' +
          '<div class="card-body p-3 d-flex flex-column">' +
            '<div class="d-flex justify-content-between align-items-start gap-2">' +
              '<h5 class="lot-title mb-1">' + esc(l.titulo) + '</h5>' +
              '<span class="bid-count" title="Pujas registradas"><i class="bi bi-hammer me-1"></i>' + nPujas + '</span>' +
            '</div>' +
            '<p class="lot-desc">' + esc(l.descripcion || 'Sin descripción.') + '</p>' +
            (attrs ? '<div class="lot-attrs mb-2">' + attrs + '</div>' : '') +
            (estadoPill || '') +
            '<div class="countdown-box mt-auto" data-countdown data-cierre="' + esc(l.fecha_cierre) + '">' +
              '<span class="countdown-label"><i class="bi bi-clock-history me-1"></i>Cierra en</span>' +
              '<span class="countdown-value">—</span>' +
            '</div>' +
            '<div class="price-row">' +
              '<div><span class="price-label">Puja actual</span><div class="price-value">' + fmtMoneyCorto(l.precio_actual) + '</div></div>' +
              '<div class="text-end"><span class="price-label">Mínimo siguiente</span><div class="price-min">' + fmtMoneyCorto(minimo) + '</div></div>' +
            '</div>' +
            (participo ? '<div class="mi-puja-line"><i class="bi bi-person-check me-1"></i>Tu mejor oferta: <strong>' +
              fmtMoneyCorto(miMax) + '</strong></div>' : '') +
            '<div class="d-flex gap-2 mt-3">' +
              boton +
              '<button class="btn btn-outline-info px-3" data-accion="ver" data-id="' + l.id_lote + '" title="Ver descripción completa">' +
                '<i class="bi bi-eye"></i>' +
              '</button>' +
              '<button class="btn btn-outline-secondary px-3" data-accion="historial" data-id="' + l.id_lote + '" title="Ver historial de pujas">' +
                '<i class="bi bi-clock-history"></i>' +
              '</button>' +
            '</div>' +
          '</div>' +
        '</article>' +
      '</div>';
    }).join('');

    $$('#clienteGrid img.lot-image').forEach(function (img) {
      img.addEventListener('error', function () { img.src = PLACEHOLDER_IMG; });
    });
    actualizarCuentas();
  }

  function actualizarCuentas() {
    $$('[data-countdown]').forEach(function (el) {
      const cierre = new Date(el.dataset.cierre).getTime();
      if (!isFinite(cierre)) return;
      const restante = cierre - Date.now();
      const valor = el.querySelector('.countdown-value') || el;
      const card = el.closest('.lot-card');

      if (restante <= 0) {
        valor.textContent = 'Subasta finalizada';
        el.classList.add('is-closed');
        if (card) {
          const b = card.querySelector('[data-accion="pujar"]');
          if (b && !b.disabled) {
            b.disabled = true;
            b.innerHTML = '<i class="bi bi-lock me-1"></i>Subasta cerrada';
          }
        }
        return;
      }

      const d = Math.floor(restante / 86400000);
      const h = Math.floor((restante % 86400000) / 3600000);
      const m = Math.floor((restante % 3600000) / 60000);
      const s = Math.floor((restante % 60000) / 1000);
      valor.textContent = (d ? d + ' d ' : '') +
        String(h).padStart(2, '0') + ' h ' +
        String(m).padStart(2, '0') + ' m ' +
        String(s).padStart(2, '0') + ' s';
      el.classList.toggle('is-urgent', restante < 3600000);
      el.classList.remove('is-closed');
    });
  }

  /* -------------------------------------------------------- CREATE / UPDATE  */

  function validarFormulario() {
    let ok = true;
    const campos = ['#loteTitulo', '#loteCategoria', '#loteEstado', '#lotePrecioInicial', '#lotePrecioActual', '#loteFechaCierre'];
    campos.forEach(function (sel) { $(sel).classList.remove('is-invalid'); });

    if ($('#loteTitulo').value.trim().length < 3) { $('#loteTitulo').classList.add('is-invalid'); ok = false; }
    if (!$('#loteCategoria').value) { $('#loteCategoria').classList.add('is-invalid'); ok = false; }
    if (!$('#loteEstado').value) { $('#loteEstado').classList.add('is-invalid'); ok = false; }
    if ($('#lotePrecioInicial').value === '' || Number($('#lotePrecioInicial').value) < 0) {
      $('#lotePrecioInicial').classList.add('is-invalid'); ok = false;
    }
    if ($('#lotePrecioActual').value === '' || Number($('#lotePrecioActual').value) < 0) {
      $('#lotePrecioActual').classList.add('is-invalid'); ok = false;
    }
    if (!$('#loteFechaCierre').value) { $('#loteFechaCierre').classList.add('is-invalid'); ok = false; }

    if (!ok) {
      toast('Revisa los campos marcados en rojo.', 'warning');
      const primero = $('#loteForm .is-invalid');
      if (primero) primero.focus();
    }
    return ok;
  }

  function abrirModalLote(lote) {
    if (rol !== 'administrador') {
      toast('Solo un administrador puede modificar lotes.', 'warning');
      return;
    }

    const form = $('#loteForm');
    form.reset();
    $$('#loteForm .is-invalid').forEach(function (el) { el.classList.remove('is-invalid'); });
    formDirty = false;

    if (lote) {
      $('#loteId').value = lote.id_lote;
      $('#loteTitulo').value = lote.titulo;
      $('#loteDescripcion').value = lote.descripcion || '';
      $('#loteCategoria').value = lote.id_categoria;
      $('#loteEstado').value = lote.id_estado;
      $('#lotePrecioInicial').value = lote.precio_inicial;
      $('#lotePrecioActual').value = lote.precio_actual;
      $('#loteFechaCierre').value = toLocalInput(lote.fecha_cierre);
      $('#loteImagen').value = lote.url_imagen || '';
      $('#loteModalTitle').textContent = 'Editar lote #' + lote.id_lote;
      $('#loteModalSubtitle').textContent = 'Guarda los cambios o cancela para conservar los valores originales.';
      $('#loteGuardarTexto').textContent = 'Guardar cambios';
    } else {
      const fecha = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const local = new Date(fecha.getTime() - fecha.getTimezoneOffset() * 60000);
      $('#loteId').value = '';
      $('#loteFechaCierre').value = local.toISOString().slice(0, 16);
      if (catalogos.estados.length) $('#loteEstado').value = catalogos.estados[0].id_estado;
      $('#loteModalTitle').textContent = 'Nuevo lote';
      $('#loteModalSubtitle').textContent = 'Completa los datos y guarda para publicar el lote.';
      $('#loteGuardarTexto').textContent = 'Crear lote';
    }

    renderCamposDinamicos(lote ? (lote.atributos || {}) : {});
    actualizarPreview();
    $('#formDirtyBadge').classList.add('d-none');
    modalLote.show();
  }

  async function guardarLote(event) {
    event.preventDefault();
    if (rol !== 'administrador') return;
    if (!validarFormulario()) return;

    const id = Number($('#loteId').value);
    const fecha = $('#loteFechaCierre').value;

    const precioInicial = Number($('#lotePrecioInicial').value);
    let precioActual = Number($('#lotePrecioActual').value);

    // El constraint CHECK de la BD exige precio_actual >= precio_inicial.
    if (precioActual < precioInicial) precioActual = precioInicial;

    const payload = {
      titulo: $('#loteTitulo').value.trim(),
      descripcion: $('#loteDescripcion').value.trim(),
      id_categoria: Number($('#loteCategoria').value),
      id_estado: Number($('#loteEstado').value),
      precio_inicial: precioInicial,
      precio_actual: precioActual,
      fecha_cierre: new Date(fecha).toISOString(),
      url_imagen: $('#loteImagen').value.trim() || null,
      atributos: recogerAtributos()
    };

    const boton = $('#loteGuardarBtn');
    const htmlOriginal = boton.innerHTML;
    boton.disabled = true;
    boton.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Guardando…';

    try {
      const peticion = id
        ? sb.from('lotes').update(payload).eq('id_lote', id)
        : sb.from('lotes').insert(payload);

      const { error } = await peticion;
      if (error) throw error;

      formDirty = false;
      modalLote.hide();
      toast(id ? 'Cambios guardados en la nube.' : 'Lote creado en la nube.', 'success');
      await cargarDatos();
    } catch (e) {
      handleError(e, 'guardar lote');
    } finally {
      boton.innerHTML = htmlOriginal;
      boton.disabled = false;
    }
  }

  function actualizarPreview() {
    const url = $('#loteImagen').value.trim();
    const img = $('#imgPreview');
    if (url) {
      img.src = url;
      img.classList.remove('d-none');
      img.onerror = function () { img.src = PLACEHOLDER_IMG; };
    } else {
      img.classList.add('d-none');
    }
  }

  /* ------------------------------------------------------- DELETE / DETALLE  */

  function confirmar(titulo, mensajeHtml, textoBoton, callback, claseBoton) {
    $('#confirmTitle').textContent = titulo;
    $('#confirmMessage').innerHTML = mensajeHtml;
    $('#confirmBtn').textContent = textoBoton;
    $('#confirmBtn').className = 'btn btn-sm fw-semibold ' + (claseBoton || 'btn-danger');
    confirmCallback = callback;
    modalConfirm.show();
  }

  function borradoLogico(id) {
    const lote = lotes.find(function (l) { return l.id_lote === id; });
    confirmar(
      'Borrado lógico',
      'El lote <strong>' + esc(lote ? lote.titulo : id) + '</strong> dejará de mostrarse, ' +
      'pero <strong>seguirá existiendo</strong> en la base de datos. Podrás restaurarlo. ¿Continuar?',
      'Eliminar (lógico)',
      async function () {
        try {
          const { error } = await sb.from('lotes').update({
            eliminado_logico: true,
            fecha_eliminacion: new Date().toISOString()
          }).eq('id_lote', id);
          if (error) throw error;
          toast('Borrado lógico aplicado. El registro sigue en Supabase.', 'success');
          await cargarDatos();
        } catch (e) { handleError(e, 'borrado lógico'); }
      },
      'btn-warning text-dark'
    );
  }

  async function restaurar(id) {
    try {
      const { error } = await sb.from('lotes').update({
        eliminado_logico: false,
        fecha_eliminacion: null
      }).eq('id_lote', id);
      if (error) throw error;
      toast('Lote restaurado correctamente.', 'success');
      await cargarDatos();
    } catch (e) { handleError(e, 'restaurar'); }
  }

  function borradoFisico(id) {
    const lote = lotes.find(function (l) { return l.id_lote === id; });
    confirmar(
      'Borrado físico (irreversible)',
      'Se ejecutará <code>DELETE FROM lotes</code> para <strong>' + esc(lote ? lote.titulo : id) +
      '</strong>. La fila <strong>desaparecerá permanentemente</strong> de la base de datos, junto con sus pujas. Esta acción no se puede deshacer.',
      'Eliminar definitivamente',
      async function () {
        try {
          const { error } = await sb.from('lotes').delete().eq('id_lote', id);
          if (error) throw error;
          toast('Registro y pujas eliminados de la nube.', 'success');
          await cargarDatos();
        } catch (e) { handleError(e, 'borrado físico'); }
      },
      'btn-danger'
    );
  }

  function mostrarDetalle(lote) {
    detalleLote = lote;
    const categoria = lote.categorias ? lote.categorias.nombre : '—';
    const estado = lote.estados_lote ? lote.estados_lote.nombre : '—';
    const img = lote.url_imagen || PLACEHOLDER_IMG;
    const nPujas = conteoPujas[lote.id_lote] || 0;

    $('#detalleContenido').innerHTML =
      '<div class="text-center mb-3"><img src="' + esc(img) + '" alt="Imagen del lote" class="img-preview"></div>' +
      '<h5 class="fw-bold mb-2">' + esc(lote.titulo) + '</h5>' +
      '<p class="text-muted small">' + esc(lote.descripcion || 'Sin descripción.') + '</p>' +
      '<table class="table table-sm small mb-0">' +
        '<tbody>' +
          '<tr><th class="text-muted">ID</th><td>#' + lote.id_lote + '</td></tr>' +
          '<tr><th class="text-muted">Categoría</th><td>' + esc(categoria) + '</td></tr>' +
          '<tr><th class="text-muted">Estado</th><td><span class="badge badge-' + esc(estado) + '">' + esc(estado) + '</span></td></tr>' +
          '<tr><th class="text-muted">Precio inicial</th><td>' + fmtMoney(lote.precio_inicial) + '</td></tr>' +
          '<tr><th class="text-muted">Precio actual</th><td class="fw-bold">' + fmtMoney(lote.precio_actual) + '</td></tr>' +
          '<tr><th class="text-muted">Pujas</th><td>' + nPujas + '</td></tr>' +
          '<tr><th class="text-muted">Fecha de cierre</th><td>' + fmtDate(lote.fecha_cierre) + '</td></tr>' +
          '<tr><th class="text-muted">Borrado lógico</th><td>' + (lote.eliminado_logico ? 'Sí · ' + fmtDate(lote.fecha_eliminacion) : 'No') + '</td></tr>' +
          '<tr><th class="text-muted">Creado</th><td>' + fmtDate(lote.created_at) + '</td></tr>' +
        '</tbody>' +
      '</table>';

    $('#detalleEditarBtn').classList.toggle('d-none', rol !== 'administrador');
    const imgEl = $('#detalleContenido img');
    imgEl.addEventListener('error', function () { imgEl.src = PLACEHOLDER_IMG; });
    modalDetalle.show();
  }

  /* ------------------------------------------------------------ PUJAS (nube)  */

  function abrirPuja(lote) {
    if (!lote) return;
    if (!pujasDisponibles) {
      toast('Ejecuta primero la migración de pujas en Supabase.', 'warning');
      return;
    }
    if (!estadoEsActivo(lote) || new Date(lote.fecha_cierre).getTime() <= Date.now()) {
      toast('Esta subasta ya no acepta pujas.', 'warning');
      return;
    }

    const minimo = pujaMinima(lote.precio_actual);
    $('#pujaLoteId').value = lote.id_lote;
    $('#pujaTitulo').textContent = lote.titulo;
    $('#pujaCategoria').textContent = lote.categorias ? lote.categorias.nombre : '—';
    $('#pujaCierre').innerHTML = '<i class="bi bi-clock me-1"></i>' + fmtDate(lote.fecha_cierre);
    $('#pujaActual').textContent = fmtMoney(lote.precio_actual);
    $('#pujaMinima').textContent = fmtMoney(minimo);
    $('#pujaImagen').src = lote.url_imagen || PLACEHOLDER_IMG;
    $('#pujaImagen').onerror = function () { $('#pujaImagen').src = PLACEHOLDER_IMG; };

    $('#pujaMonto').min = minimo;
    $('#pujaMonto').step = 0.01;
    $('#pujaMonto').value = minimo;
    $('#pujaError').classList.add('d-none');

    const multiplicadores = [1 + INCREMENTO, 1 + INCREMENTO * 2, 1 + INCREMENTO * 4];
    $('#pujaRapidas').innerHTML = multiplicadores.map(function (m, i) {
      const monto = round2(Math.max(Number(lote.precio_actual) * m, minimo));
      return '<button type="button" class="quick-bid' + (i === 0 ? ' active' : '') + '" data-monto="' + monto + '">' +
        '<span>+' + Math.round((m - 1) * 100) + '%</span><strong>' + fmtMoneyCorto(monto) + '</strong></button>';
    }).join('');

    modalPuja.show();
  }

  async function confirmarPuja() {
    const id = Number($('#pujaLoteId').value);
    const monto = Number($('#pujaMonto').value);
    const minimo = Number($('#pujaMonto').min);
    const errorBox = $('#pujaError');

    errorBox.classList.add('d-none');
    if (!monto || monto < minimo) {
      errorBox.textContent = 'Tu oferta debe ser al menos ' + fmtMoney(minimo) + '.';
      errorBox.classList.remove('d-none');
      return;
    }

    const boton = $('#pujaConfirmBtn');
    const htmlOriginal = boton.innerHTML;
    boton.disabled = true;
    boton.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Registrando…';

    try {
      // La validación definitiva la hace la función SECURITY DEFINER en PostgreSQL.
      const { error } = await sb.rpc('realizar_puja', { p_id_lote: id, p_monto: monto });
      if (error) throw error;

      modalPuja.hide();
      toast('¡Puja registrada! ' + fmtMoney(monto) + ' es ahora la oferta más alta.', 'success');
      await cargarDatos();
    } catch (e) {
      const msg = (e && e.message) ? e.message : 'No se pudo registrar la puja.';
      errorBox.textContent = msg;
      errorBox.classList.remove('d-none');
      handleError(e, 'realizar puja');
      await cargarDatos().catch(function () {});
    } finally {
      boton.innerHTML = htmlOriginal;
      boton.disabled = false;
    }
  }

  async function mostrarHistorial(id) {
    const lote = lotes.find(function (l) { return l.id_lote === id; });
    $('#historialTitulo').textContent = lote ? lote.titulo : 'Lote #' + id;
    $('#historialContenido').innerHTML =
      '<div class="text-center py-4"><div class="spinner-border spinner-border-sm text-warning"></div></div>';
    modalHistorial.show();

    try {
      const { data, error } = await sb.from('pujas')
        .select('id_puja, monto, created_at, id_perfil, perfiles(nombre_completo)')
        .eq('id_lote', id)
        .order('monto', { ascending: false });
      if (error) throw error;

      if (!data || !data.length) {
        $('#historialContenido').innerHTML =
          '<div class="text-center py-4 text-muted">' +
            '<i class="bi bi-hammer fs-2 d-block mb-2"></i>' +
            '<p class="mb-0 small">Todavía no hay pujas. ¡Puedes ser el primero!</p>' +
          '</div>';
        return;
      }

      const uid = sesion && sesion.user ? sesion.user.id : null;
      $('#historialContenido').innerHTML =
        '<p class="small text-muted mb-3">' + data.length + ' oferta' + (data.length === 1 ? '' : 's') +
        ' registrada' + (data.length === 1 ? '' : 's') + ' en la nube.</p>' +
        data.map(function (p, i) {
          const nombre = (p.perfiles && p.perfiles.nombre_completo)
            ? p.perfiles.nombre_completo
            : (p.id_perfil === uid ? 'Tú' : 'Participante');
          const mia = p.id_perfil === uid;
          return '<div class="bid-item' + (mia ? ' es-mia' : '') + (i === 0 ? ' es-lider' : '') + '">' +
            '<div class="bid-avatar">' + (i === 0 ? '<i class="bi bi-trophy-fill"></i>' : '<i class="bi bi-person"></i>') + '</div>' +
            '<div class="flex-grow-1 min-w-0">' +
              '<div class="fw-semibold small text-truncate">' + esc(nombre) +
                (mia ? ' <span class="badge badge-mia">Tú</span>' : '') +
                (i === 0 ? ' <span class="badge badge-lider">Ganadora</span>' : '') +
              '</div>' +
              '<div class="text-muted" style="font-size:.75rem;">' + fmtDate(p.created_at) + ' · ' + fmtHora(p.created_at) + '</div>' +
            '</div>' +
            '<div class="bid-monto">' + fmtMoney(p.monto) + '</div>' +
          '</div>';
        }).join('');
    } catch (e) {
      const msg = (e && e.message) || 'No se pudo cargar el historial.';
      const texto = /PGRST205|could not find the table/i.test(msg)
        ? 'Las pujas todavía no están habilitadas. Ejecuta supabase/migration-pujas.sql en el SQL Editor de Supabase.'
        : msg;
      $('#historialContenido').innerHTML =
        '<div class="alert alert-danger small mb-0">' + esc(texto) + '</div>';
      handleError(e, 'historial de pujas');
    }
  }

  /* ------------------------------------------------------------ TIEMPO REAL  */

  function iniciarSuscripcion() {
    detenerSuscripcion();
    if (!sb || !sb.channel) return;

    try {
      canalRealtime = sb.channel('subasta-cloud-cambios')
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'pujas' }, programarRefresco)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'lotes' }, programarRefresco)
        .subscribe(function (estado) {
          console.info('[Subasta Cloud] Realtime:', estado);
        });
    } catch (e) {
      console.warn('[Subasta Cloud] Suscripción no disponible:', e);
    }

    // Respaldo: si Realtime no está activo en el proyecto, la vista se actualiza sola.
    window.clearInterval(refrescoTimer);
    refrescoTimer = window.setInterval(function () {
      if (sesion && document.visibilityState === 'visible') programarRefresco();
    }, 20000);
  }

  let timerDebounce = null;
  function programarRefresco() {
    // Si el usuario está leyendo el detalle, pujando o confirmando algo,
    // no cambiamos la pantalla debajo de él. Al cerrar el modal se recargará.
    if (document.querySelector('.modal.show')) return;
    window.clearTimeout(timerDebounce);
    timerDebounce = window.setTimeout(function () {
      if (document.querySelector('.modal.show')) return;
      cargarDatos().catch(function (e) { console.warn('[Subasta Cloud] Refresco:', e); });
    }, 400);
  }

  function detenerSuscripcion() {
    window.clearInterval(refrescoTimer);
    refrescoTimer = null;
    if (canalRealtime && sb) {
      sb.removeChannel(canalRealtime);
      canalRealtime = null;
    }
  }

  /* --------------------------------------------------------------- eventos  */

  function bindEventos() {
    $('#loginForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!sb) return;
      const email = $('#loginEmail').value.trim();
      const password = $('#loginPassword').value;

      $('#loginError').classList.add('d-none');
      $('#loginBtn').disabled = true;

      const { error } = await sb.auth.signInWithPassword({ email: email, password: password });

      if (error) {
        $('#loginError').textContent = 'No se pudo ingresar: ' + error.message;
        $('#loginError').classList.remove('d-none');
        $('#loginBtn').disabled = false;
      }
      // Si todo sale bien, onAuthStateChange se encarga de mostrar la app.
    });

    $$('.demo-fill').forEach(function (btn) {
      btn.addEventListener('click', function () {
        $('#loginEmail').value = btn.dataset.email;
        $('#loginPassword').value = btn.dataset.password;
      });
    });

    $('#logoutBtn').addEventListener('click', async function () { await sb.auth.signOut(); });

    $('#viewAdminBtn').addEventListener('click', function () { cambiarVista('admin'); });
    $('#viewClienteBtn').addEventListener('click', function () { cambiarVista('cliente'); });

    $('#btnNuevo').addEventListener('click', function () { abrirModalLote(null); });
    $('#loteForm').addEventListener('submit', guardarLote);
    $('#loteImagen').addEventListener('input', actualizarPreview);
    $('#loteCategoria').addEventListener('change', function () {
      renderCamposDinamicos({});
      formDirty = true;
      $('#formDirtyBadge').classList.remove('d-none');
    });

    $('#loteForm').addEventListener('input', marcarDirty);
    $('#loteForm').addEventListener('change', marcarDirty);

    $('#loteCancelBtn').addEventListener('click', function () {
      if (formDirty) modalDescartar.show();
      else modalLote.hide();
    });
    $('#loteCloseX').addEventListener('click', function () {
      if (formDirty) modalDescartar.show();
      else modalLote.hide();
    });
    $('#descartarConfirmBtn').addEventListener('click', function () {
      modalDescartar.hide();
      modalLote.hide();
    });
    $('#loteModal').addEventListener('hidden.bs.modal', function () {
      formDirty = false;
      $('#formDirtyBadge').classList.add('d-none');
    });

    $('#confirmBtn').addEventListener('click', async function () {
      const cb = confirmCallback;
      confirmCallback = null;
      modalConfirm.hide();
      if (typeof cb === 'function') await cb();
    });

    $('#lotesTableBody').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const id = Number(btn.dataset.id);
      const lote = lotes.find(function (l) { return l.id_lote === id; });

      switch (btn.dataset.action) {
        case 'ver':
          if (lote) mostrarDetalle(lote);
          break;
        case 'pujas':
          mostrarHistorial(id);
          break;
        case 'editar':
          if (lote) abrirModalLote(lote);
          break;
        case 'logico':
          borradoLogico(id);
          break;
        case 'restaurar':
          restaurar(id);
          break;
        case 'fisico':
          borradoFisico(id);
          break;
      }
    });

    $('#detalleEditarBtn').addEventListener('click', function () {
      if (detalleLote) {
        modalDetalle.hide();
        abrirModalLote(detalleLote);
      }
    });
    $('#detallePujasBtn').addEventListener('click', function () {
      if (detalleLote) {
        modalDetalle.hide();
        mostrarHistorial(detalleLote.id_lote);
      }
    });

    $('#clienteGrid').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-accion]');
      if (!btn) return;
      const id = Number(btn.dataset.id);
      const lote = lotes.find(function (l) { return l.id_lote === id; });
      if (btn.dataset.accion === 'ver') mostrarDetalle(lote);
      if (btn.dataset.accion === 'pujar') abrirPuja(lote);
      if (btn.dataset.accion === 'historial') mostrarHistorial(id);
    });

    $('#pujaRapidas').addEventListener('click', function (e) {
      const btn = e.target.closest('.quick-bid');
      if (!btn) return;
      $$('#pujaRapidas .quick-bid').forEach(function (b) { b.classList.remove('active'); });
      btn.classList.add('active');
      $('#pujaMonto').value = btn.dataset.monto;
      $('#pujaError').classList.add('d-none');
    });
    $('#pujaMonto').addEventListener('input', function () {
      $$('#pujaRapidas .quick-bid').forEach(function (b) { b.classList.remove('active'); });
      $('#pujaError').classList.add('d-none');
    });
    $('#pujaCancelBtn').addEventListener('click', function () { modalPuja.hide(); });
    $('#pujaCloseX').addEventListener('click', function () { modalPuja.hide(); });
    $('#pujaConfirmBtn').addEventListener('click', confirmarPuja);

    $('#btnRefresh').addEventListener('click', async function () {
      try { await cargarDatos(); toast('Datos recargados desde Supabase.', 'success'); }
      catch (e) { handleError(e, 'recargar'); }
    });
    $('#btnRefreshCliente').addEventListener('click', async function () {
      try { await cargarDatos(); toast('Subastas actualizadas.', 'success'); }
      catch (e) { handleError(e, 'recargar cliente'); }
    });

    $('#searchInput').addEventListener('input', function () {
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(function () { cargarDatos().catch(handleError); }, 300);
    });
    $('#clienteSearch').addEventListener('input', function () {
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(function () { cargarDatos().catch(handleError); }, 300);
    });

    $('#filterCategoria').addEventListener('change', function () { cargarDatos().catch(handleError); });
    $('#filterEstado').addEventListener('change', function () { cargarDatos().catch(handleError); });
    $('#clienteCategoria').addEventListener('change', function () { cargarDatos().catch(handleError); });
    $('#clienteEstado').addEventListener('change', function () { cargarDatos().catch(handleError); });
    $('#toggleEliminados').addEventListener('change', function (e) {
      verEliminados = e.target.checked;
      cargarDatos().catch(handleError);
    });
  }

  function marcarDirty() {
    formDirty = true;
    $('#formDirtyBadge').classList.remove('d-none');
  }

  /* ------------------------------------------------------------------ start */

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
