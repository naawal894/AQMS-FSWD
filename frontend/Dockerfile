FROM node:24-alpine AS build
WORKDIR /app
ARG VITE_ASSET_ORIGIN
ARG VITE_TILE_URL
ARG VITE_TILE_ATTRIBUTION
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM nginxinc/nginx-unprivileged:stable-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
