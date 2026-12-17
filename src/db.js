const { Pool } = require('pg');

// Все параметры подключения приходят из переменных окружения.
// DB_HOST в compose.yaml равен "db" — это имя сервиса СУБД.
const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER || 'notes',
  password: process.env.DB_PASSWORD || 'notes',
  database: process.env.DB_NAME || 'notes',
});

module.exports = pool;
