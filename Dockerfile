# syntax=docker/dockerfile:1

############################
# Стадия 1: подготовка зависимостей
############################
FROM node:22-alpine AS deps
WORKDIR /app

# Сначала копируем ТОЛЬКО манифесты зависимостей.
# Пока package.json и package-lock.json не меняются,
# следующий слой (npm ci) берётся из кэша.
COPY package.json package-lock.json ./

# Ставим только production-зависимости строго по lock-файлу.
RUN npm ci --omit=dev && npm cache clean --force

############################
# Стадия 2: запуск
############################
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app

# Из первой стадии переносим только готовый каталог node_modules
# (без кэша npm и прочих артефактов установки).
COPY --from=deps /app/node_modules ./node_modules

# Исходники копируем ПОСЛЕДНИМИ: их правка инвалидирует
# только этот слой, а не установку зависимостей.
COPY package.json ./
COPY src ./src

# Не запускаем приложение от root.
USER node

EXPOSE 3000
CMD ["node", "src/server.js"]
