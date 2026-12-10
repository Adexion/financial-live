# FinGuard as a plain docker container (the Home Assistant add-on uses ha-addon/Dockerfile).
# Needs FINGUARD_PASSWORD, otherwise the server binds to 127.0.0.1 and is unreachable via -p.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm test && npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8099 \
    STATIC_DIR=/app/dist \
    DATA_DIR=/data
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
VOLUME /data
EXPOSE 8099
CMD ["node", "dist-server/server.cjs"]
