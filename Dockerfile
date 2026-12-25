# Production build for learn.peregrineacademy.in (Coolify Dockerfile build pack).
# Replaces the Railpack build, whose helper cannot reach GitHub's container host from this server (IPv6).
# Same Node major as the previous production container (22.x), same lockfile, same `next build` / `next start`.
FROM node:22.23.3-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:22.23.3-bookworm-slim AS build
WORKDIR /app
# Values inlined into the browser bundle at build time (Coolify passes build-time variables as build args).
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_RAZORPAY_KEY_ID
ARG NEXT_PUBLIC_STOREFRONT_ORIGIN
ARG NEXT_PUBLIC_LESSON_PAGE_DIAGNOSTICS
# My Learning Package: on in production. Set this variable to false in Coolify and redeploy to hide it.
ARG NEXT_PUBLIC_LEARNING_PACKAGE_ENABLED=true
ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY=$NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY \
    NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    NEXT_PUBLIC_RAZORPAY_KEY_ID=$NEXT_PUBLIC_RAZORPAY_KEY_ID \
    NEXT_PUBLIC_STOREFRONT_ORIGIN=$NEXT_PUBLIC_STOREFRONT_ORIGIN \
    NEXT_PUBLIC_LESSON_PAGE_DIAGNOSTICS=$NEXT_PUBLIC_LESSON_PAGE_DIAGNOSTICS \
    NEXT_PUBLIC_LEARNING_PACKAGE_ENABLED=$NEXT_PUBLIC_LEARNING_PACKAGE_ENABLED \
    NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22.23.3-bookworm-slim
# Same runtime packages the Railpack image installed (curl/wget also serve Coolify's health check).
RUN apt-get update && apt-get install -y --no-install-recommends curl wget libatomic1 ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build /app ./
EXPOSE 3000
# Server-side secrets (Supabase service role, Razorpay, LMS_API_KEY, Google) are injected at runtime by Coolify.
CMD ["npm", "run", "start"]
