# API 镜像（NestJS）。前端见 web/Dockerfile，数据库见 docker-compose.yml。
# 运行阶段只装生产依赖：迁移与生产初始化都走编译产物，
#   docker compose run --rm api npx typeorm migration:run -d dist/database/data-source.js
#   docker compose run --rm api node dist/seed/seed-runner.js --production
# 不再需要 ts-node 与完整源码。

FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
# 显式安装 devDependencies：构建用的 nest CLI 在这里
RUN npm ci --include=dev || (echo 'npm ci 崩溃，重试一次' && npm cache clean --force && npm ci --include=dev)
COPY shared ./shared
COPY server ./server
RUN npm run build -w server

FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -S erp && adduser -S erp -G erp
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev --no-audit --no-fund || npm ci --omit=dev --no-audit --no-fund; npm cache clean --force
COPY --from=build /app/server/dist ./server/dist
RUN mkdir -p /app/server/uploads && chown -R erp:erp /app/server/uploads
USER erp
WORKDIR /app/server
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "dist/main.js"]
