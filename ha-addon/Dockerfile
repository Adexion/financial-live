# Home Assistant add-on image. HA builds it on the host from this folder only, so the app
# source is fetched from GitHub (public repo) instead of being copied from the build context.
FROM node:24-alpine AS build
RUN apk add --no-cache git
ARG FINGUARD_REPO=https://github.com/Adexion/financial-live
# Tag set in build.yaml (= config.yaml version); a new tag changes the arg and invalidates the cache
ARG FINGUARD_REF=main
RUN git clone --depth 1 --branch "${FINGUARD_REF}" "${FINGUARD_REPO}" /app
WORKDIR /app
RUN npm ci --no-audit --no-fund && npm test && npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8099 \
    STATIC_DIR=/app/dist \
    DATA_DIR=/data
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
CMD ["node", "dist-server/server.cjs"]
