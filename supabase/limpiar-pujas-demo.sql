-- =============================================================================
--  SUBASTA CLOUD · LIMPIAR PUJAS DE DEMOSTRACIÓN
-- -----------------------------------------------------------------------------
--  Ejecutar SOLAMENTE si quieres que las subastas activas empiecen en 0 pujas.
--  ⚠️  Borra TODAS las pujas registradas (incluye las pujas semilla que creó
--      la versión anterior del esquema) y deja precio_actual = precio_inicial.
--  No se puede deshacer: úsalo solo en el proyecto de demostración.
--
--  Supabase Dashboard -> SQL Editor -> New query -> pegar todo -> Run.
-- =============================================================================

delete from public.pujas;

update public.lotes
set precio_actual = precio_inicial
where eliminado_logico = false;

-- Comprobación rápida: debe devolver 0.
select count(*) as pujas_restantes from public.pujas;

-- =============================================================================
-- FIN
-- Recarga la web. Cada lote activo mostrará "0" pujas y el botón Pujar ahora
-- registrará la primera oferta real del cliente.
-- =============================================================================
