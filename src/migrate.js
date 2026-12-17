// Создание схемы. Запускается отдельным сервисом "migrate" в compose.yaml
// перед стартом приложения. Идемпотентно: можно запускать сколько угодно раз.
const pool = require('./db');

async function main() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS notes (
      id         SERIAL PRIMARY KEY,
      title      TEXT NOT NULL,
      body       TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  console.log('migration: table "notes" is ready');
  await pool.end();
}

main().catch((err) => {
  console.error('migration failed:', err.message);
  process.exit(1);
});
