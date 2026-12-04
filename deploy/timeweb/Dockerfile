FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npx --yes npm@11.19.1 ci --include=dev --no-audit --no-fund
COPY . .
RUN sed -i 's/preset: "vercel"/preset: "node-server"/' vite.config.ts && npm run build && test -s .output/server/index.mjs
FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=build /app/.output .output
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
USER node
CMD ["node",".output/server/index.mjs"]
