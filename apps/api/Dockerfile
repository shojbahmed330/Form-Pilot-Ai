# syntax=docker/dockerfile:1

FROM node:26.13.0-bookworm-slim AS build
WORKDIR /workspace

RUN npm install --global pnpm@12.27.0

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.json tsconfig.base.json ./
COPY packages/config/package.json packages/config/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/testing/package.json packages/testing/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/api/package.json apps/api/package.json

RUN pnpm install --frozen-lockfile

COPY packages/config packages/config
COPY packages/shared packages/shared
COPY apps/api apps/api

RUN pnpm --filter @formpilot/api build
RUN pnpm --filter @formpilot/api deploy --prod /app
# Fail the image build (not production startup) if the deployed bundle cannot
# resolve the workspace @formpilot/shared package at runtime.
RUN cd /app && node --input-type=module -e "import { isUuid } from '@formpilot/shared/ids'; if (!isUuid('00000000-0000-4000-8000-000000000000')) process.exit(1); console.log('deploy bundle ok: @formpilot/shared resolved')"

FROM node:26.13.0-bookworm-slim AS runtime
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
WORKDIR /app

COPY --from=build /app /app

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "const port = process.env.PORT || 3000; fetch('http://127.0.0.1:' + port + '/health').then((response) => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/server.js"]
