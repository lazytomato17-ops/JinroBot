FROM node:22-bookworm-slim AS build

WORKDIR /app
COPY legacy/package.json legacy/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund

COPY legacy/tsconfig.json legacy/offline-smoke.cjs legacy/offline-lobby.cjs legacy/offline-round.cjs ./legacy/
COPY legacy/src ./legacy/src
COPY src/ranking.ts src/scheduled-event.ts src/recruit-start.ts ./src/
RUN npx --no-install tsc -p legacy/tsconfig.json && node --test legacy/offline-round.cjs && node legacy/offline-smoke.cjs

FROM node:22-bookworm-slim AS runner

ENV NODE_ENV=production
WORKDIR /app
COPY legacy/package.json legacy/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/legacy/dist ./dist

EXPOSE 10000
CMD ["node", "dist/legacy/src/index.js"]
