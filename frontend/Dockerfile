FROM node:24-alpine AS build
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build
RUN node -e ' \
  const fs = require("fs"), path = require("path"), zlib = require("zlib"); \
  const exts = new Set([".js", ".css", ".svg", ".html", ".json", ".webmanifest"]); \
  const walk = (d) => { \
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) { \
      const p = path.join(d, ent.name); \
      if (ent.isDirectory()) walk(p); \
      else if (exts.has(path.extname(ent.name))) { \
        const buf = fs.readFileSync(p); \
        if (buf.length > 512) { \
          fs.writeFileSync(p + ".br", zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } })); \
          fs.writeFileSync(p + ".gz", zlib.gzipSync(buf, { level: 9 })); \
        } \
      } \
    } \
  }; \
  walk("/app/dist"); \
'

FROM alpine:3.21
RUN apk add --no-cache nginx nginx-mod-http-brotli \
    && ln -sf /dev/stdout /var/log/nginx/access.log \
    && ln -sf /dev/stderr /var/log/nginx/error.log \
    && mkdir -p /usr/share/nginx/html /run/nginx
COPY infrastructure/security-headers.conf /etc/nginx/security-headers.conf
COPY infrastructure/nginx.conf /etc/nginx/http.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
