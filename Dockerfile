# Stage 1: Build the application
FROM node:20-slim AS builder

WORKDIR /app

# Copy package files and install dependencies deterministically
COPY package*.json ./
RUN npm ci

# Copy the rest of the application code
COPY . .

# Build the NestJS application
RUN npm run build

# Stage 2: Run the application
FROM node:20-slim

WORKDIR /app
ENV NODE_ENV=production

# Install only production dependencies
COPY package*.json ./
RUN npm ci --omit=dev

# Copy the compiled code from the builder stage
COPY --from=builder --chown=node:node /app/dist ./dist

# Run as non-root user for container hardening
USER node

ENV PORT=8080
EXPOSE 8080

CMD ["node", "dist/src/main.js"]
