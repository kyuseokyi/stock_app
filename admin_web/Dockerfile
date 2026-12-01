# ---- build stage ----
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# VITE_* 는 빌드타임에 정적 파일로 인라인된다 → docker build args 로 주입.
ARG VITE_API_BASE_URL
ARG VITE_AUTH_BASE_URL
ARG VITE_STOCK_API_URL
# 트레이딩 게임 코치·기능 설정 화면(선택): 비면 "게임 서버 미연결"(빌드는 성공)
ARG VITE_GAME_API_URL
# 시장 데이터 웹 링크(선택): 비면 사이드바 링크를 숨김
ARG VITE_MARKET_WEB_URL
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL \
    VITE_AUTH_BASE_URL=$VITE_AUTH_BASE_URL \
    VITE_STOCK_API_URL=$VITE_STOCK_API_URL \
    VITE_GAME_API_URL=$VITE_GAME_API_URL \
    VITE_MARKET_WEB_URL=$VITE_MARKET_WEB_URL
RUN npm run build

# ---- serve stage (정적 SPA 서버 — nginx 미사용) ----
FROM node:20-alpine
WORKDIR /app
RUN npm install -g serve@14.2.6
COPY --from=build /app/dist ./dist
EXPOSE 3000
CMD ["serve", "dist", "-l", "3000"]
