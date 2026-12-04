FROM node:22-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY index.mjs ./
# Runs as root on purpose: files copied to a NAS share from Windows are often
# owner-only (0600/0700), so a non-root user cannot read the code or the secret
# files. The container publishes no ports and only connects out.
CMD ["node", "index.mjs"]
