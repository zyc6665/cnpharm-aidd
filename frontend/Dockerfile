# syntax=docker/dockerfile:1

# Node 22 与 frontend/package.json 的 engines（>=22.13 <23）及 CI 的 node-version: '22' 对齐
FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
ARG VITE_APP_BASE=/
ARG VITE_API_BASE_URL=/api/v1
ARG VITE_WS_URL=
ARG VITE_APP_ENV=production
ENV VITE_APP_BASE=${VITE_APP_BASE} \
    VITE_API_BASE_URL=${VITE_API_BASE_URL} \
    VITE_WS_URL=${VITE_WS_URL} \
    VITE_APP_ENV=${VITE_APP_ENV}
RUN npm run build

# 安全基线：集团 2026-11-19 nginx 高危漏洞预警要求 nginx >= 1.30.7（1.31.x 须 >= 1.31.9）
FROM nginx:1.30.7-alpine@sha256:caf4e1e032a20f9c3c5e28fc7f25ffd768ad8677b4975c54193075997b3a97e3 AS runtime

# 二级目录部署兼容（例如 VITE_APP_BASE=/aidrug/）：
# 无论外层网关是否剥离前缀，容器内均能正确路由静态资源、SPA 回退与 /api/ 反代；
# 默认根路径 / 时生成空片段，零行为变化。
ARG VITE_APP_BASE=/
RUN mkdir -p /etc/nginx/snippets && \
    base="$(printf '%s' "${VITE_APP_BASE}" | sed -e 's:^/*::' -e 's:/*$::')" && \
    if [ -n "$base" ]; then \
        printf 'location = /%s { return 301 /%s/; }\nrewrite ^/%s(/.*)$ $1 last;\n' "$base" "$base" "$base" > /etc/nginx/snippets/subpath.conf; \
    else \
        printf '# Root path deployment (no subpath rewrite)\n' > /etc/nginx/snippets/subpath.conf; \
    fi

# K8s 中后端 Service 名称不固定：使用 Nginx 官方镜像的模板机制，容器启动时由
# 20-envsubst-on-templates.sh 把模板渲染到 /etc/nginx/conf.d/default.conf。
# NGINX_ENVSUBST_FILTER 限定只替换 BACKEND_UPSTREAM，避免 $host / $http_upgrade
# 等 Nginx 运行时变量被 envsubst 误替换。
ENV BACKEND_UPSTREAM=backend:8000
ENV NGINX_ENVSUBST_FILTER=^BACKEND_UPSTREAM$

COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -qO- http://localhost/health >/dev/null || exit 1
