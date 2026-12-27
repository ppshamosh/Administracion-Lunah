#!/bin/sh
# Uso: DATABASE_URL=postgres://...servidor-de-pruebas/postgres sh supabase/tests/probar.sh
# Crea una base temporal "lunah_prueba" y la borra al final. No usar contra Supabase.
set -e
cd "$(dirname "$0")/.."
U="${DATABASE_URL:-postgres:///postgres}"
psql "$U" -qc 'drop database if exists lunah_prueba' -c 'create database lunah_prueba'
T="${U%/*}/lunah_prueba"
R=0
{ psql "$T" -qv ON_ERROR_STOP=1 -f tests/entorno.sql &&
  cat migrations/*.sql | psql "$T" -qv ON_ERROR_STOP=1 &&
  psql "$T" -qAt -o /dev/null -f tests/reglas.sql; } || R=1
psql "$U" -qc 'drop database lunah_prueba'
exit $R
