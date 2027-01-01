# Administración Lunah

App para los pagos del conjunto:

1. La **administradora** sube el comprobante de lo que se tiene que pagar y elige el área.
2. El **área** (Insumos, Nómina, Mantenimiento o Actividades) lo autoriza o lo rechaza con un motivo.
3. El **tesorero** paga lo autorizado desde una de las 2 chequeras o la caja chica, y lleva los saldos.

Lo que la administradora ya pagó en efectivo lo sube como gasto de **Caja chica**: el área lo autoriza igual, pero en
vez de pasar por pagar se descuenta de su saldo. El tesorero registra ahí el dinero que le entrega y la app dice
cuánto trae por comprobar o cuánto se le debe. Lo puede usar cualquier persona marcada con **Lleva caja chica**.

En **Casas** se carga el mantenimiento de cada mes a las 26 casas, se registran sus pagos y se lleva el estado de
cuenta de cada una. Los pagos los registra el tesorero y entran solos a la chequera o caja que elija. La
administradora y quien configura la app también ven los estados de cuenta y pueden agregar cargos.

El mantenimiento se puede cargar solo el día 1 de cada mes (**Cargo automático**, con `pg_cron` en la base de datos).
**Por cobrar** lista las casas que deben, desde cuándo y un recordatorio listo para WhatsApp. Los pagos cubren
primero lo más antiguo.

En **Reporte**, el tesorero y quien configura la app sacan el resumen de cada mes para los vecinos: cuánto entró, cuánto
se gastó por área y cuánto queda en cada cuenta. Se manda por WhatsApp o se guarda en PDF. Los traspasos y el dinero que
se entrega para caja chica no cuentan como gasto; los gastos de caja chica cuentan en su área al autorizarse, en el mes
de su comprobante.

Cada persona que autoriza ve solo sus áreas. Los saldos los ven el tesorero y quien configura la app.
Nada se borra: los errores se cancelan o anulan con un motivo y quedan en el historial.

## Ponerla a funcionar

**Supabase**

1. Crea un proyecto nuevo en <https://supabase.com/dashboard/new>.
2. En **SQL Editor**, pega todo el archivo [`supabase/migrations/20261227000000_inicial.sql`](supabase/migrations/20261227000000_inicial.sql) y presiona **Run**.
   Haz lo mismo con [`20261231190000_casas.sql`](supabase/migrations/20261231190000_casas.sql),
   [`20270101170000_caja_chica.sql`](supabase/migrations/20270101170000_caja_chica.sql) y
   [`20270101181500_morosidad.sql`](supabase/migrations/20270101181500_morosidad.sql). Cada uno se ejecuta una sola vez, en ese orden.
3. En **Authentication**, proveedor **Email**, apaga **Confirm email**. El correo de prueba de Supabase solo
   escribe a miembros de tu organización; el acceso lo das tú dentro de la app.

**Vercel**

1. Importa este repositorio en <https://vercel.com/new>.
2. Agrega las variables `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` (en Supabase, botón **Connect**).
   Usa la llave *publishable*, nunca la *secret*.
3. Presiona **Deploy**.

**La primera persona que crea su cuenta en la app queda como quien configura**, así que regístrate tú antes de
compartir la liga. Los demás crean su cuenta y tú les das acceso en **Configurar**.

Si alguien olvida su contraseña, por ahora no hay recuperación por correo: requiere conectar un servicio de correo (SMTP) en Supabase.

## Desarrollo

```sh
cp .env.example .env.local   # y llena los dos valores
npm install
npm run dev
```

Las reglas de permisos y de dinero viven en la base de datos. Para probarlas en un Postgres local:

```sh
DATABASE_URL=postgres://usuario:clave@localhost/postgres sh supabase/tests/probar.sh
```
