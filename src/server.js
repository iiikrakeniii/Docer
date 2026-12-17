const path = require('path');
const express = require('express');
const pool = require('./db');

const app = express();
app.use(express.json());

// Логируем каждый запрос: метод, путь, статус, время ответа.
// Пишем в stdout — именно его Docker собирает в `docker compose logs`.
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    if (req.path === '/health') return; // healthcheck каждые 5 с — не засоряем лог
    console.log(`${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - start} ms)`);
  });
  next();
});

// Веб-страница с заметками: http://localhost:8080/
app.use(express.static(path.join(__dirname, 'public')));

// Проверка, что сам процесс жив (не трогает БД).
app.get('/health', (req, res) => res.json({ status: 'ok' }));

// Список заметок
app.get('/notes', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM notes ORDER BY id');
    res.json(rows);
  } catch (err) {
    console.error('GET /notes failed:', err.message);
    res.status(503).json({ error: 'database unavailable', detail: err.message });
  }
});

// Одна заметка
app.get('/notes/:id', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM notes WHERE id = $1', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'not found' });
    res.json(rows[0]);
  } catch (err) {
    console.error('GET /notes/:id failed:', err.message);
    res.status(503).json({ error: 'database unavailable', detail: err.message });
  }
});

// Создать заметку
app.post('/notes', async (req, res) => {
  const { title, body = '' } = req.body || {};
  if (!title) return res.status(400).json({ error: 'title is required' });
  try {
    const { rows } = await pool.query(
      'INSERT INTO notes (title, body) VALUES ($1, $2) RETURNING *',
      [title, body]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error('POST /notes failed:', err.message);
    res.status(503).json({ error: 'database unavailable', detail: err.message });
  }
});

// Ошибки простаивающих соединений пула не должны ронять процесс,
// когда СУБД останавливают.
pool.on('error', (err) => console.error('pg pool error:', err.message));

// Создание схемы при старте. IF NOT EXISTS делает это безопасным при каждом
// запуске: на пустом томе таблица создаётся, на существующем ничего не меняется.
async function ensureSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS notes (
      id         SERIAL PRIMARY KEY,
      title      TEXT NOT NULL,
      body       TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  console.log('schema: table "notes" is ready');
}

// Сначала схема, потом HTTP-сервер: запрос не придёт раньше, чем появится таблица.
const port = Number(process.env.APP_PORT || 3000);
ensureSchema()
  .then(() => app.listen(port, () => console.log(`notes-api listening on port ${port}`)))
  .catch((err) => {
    // Без схемы работать нельзя: выходим с ошибкой, Docker перезапустит контейнер.
    console.error('schema init failed:', err.message);
    process.exit(1);
  });
