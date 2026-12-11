# 前端镜像：构建静态资源后交给 nginx 托管，并反向代理 /api 到 API 服务。
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci
COPY shared ./shared
COPY web ./web
RUN npm run build -w web

FROM nginx:1.27-alpine
COPY web/deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/web/dist /usr/share/nginx/html
EXPOSE 80
