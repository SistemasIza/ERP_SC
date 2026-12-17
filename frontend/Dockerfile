# syntax=docker/dockerfile:1
# Frontend ERP_SC - build de Vite + Nginx (SPA + proxy /api al backend)

FROM node:22-alpine AS build
WORKDIR /app

# VITE_API_URL debe apuntar al backend público, ej: https://api.tudominio.com/api
# o https://tudominio.com/api si nginx enruta /api al backend.
ARG VITE_API_URL
ENV VITE_API_URL=${VITE_API_URL}

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
