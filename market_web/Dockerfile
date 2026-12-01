# ---- build stage ----
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# VITE_* 는 빌드타임에 정적 파일로 인라인된다 → docker build args 로 주입.
ARG VITE_AUTH_BASE_URL
ARG VITE_STOCK_API_URL
# 헤더 '관리자 콘솔 ↗' 링크(선택): 비면 링크를 숨긴다
ARG VITE_ADMIN_WEB_URL
ENV VITE_AUTH_BASE_URL=$VITE_AUTH_BASE_URL \
    VITE_STOCK_API_URL=$VITE_STOCK_API_URL \
    VITE_ADMIN_WEB_URL=$VITE_ADMIN_WEB_URL
RUN npm run build

# ---- serve stage (정적 SPA 서버) ----
# 딥링크·캐시 규칙은 dist/serve.json(public/serve.json). '-s' 를 쓰지 않는다(없는 /assets 에 index.html 을 주지 않게)
FROM node:20-alpine
WORKDIR /app
RUN npm install -g serve@14.2.6
COPY --from=build /app/dist ./dist
EXPOSE 3000
CMD ["serve", "dist", "-l", "3000"]
