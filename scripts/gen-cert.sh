#!/usr/bin/env sh
# Самоподписанный сертификат для локальной проверки HTTPS (CN=localhost).
# Для публичного сервера замените на сертификат доверенного ЦС.
set -eu
mkdir -p infrastructure/certs
docker run --rm -v "$(pwd)/infrastructure/certs:/certs" alpine sh -c \
  "apk add -q openssl && openssl req -x509 -newkey rsa:2048 -nodes \
   -keyout /certs/key.pem -out /certs/cert.pem -days 365 \
   -subj '/CN=localhost' -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1'"
echo "Сертификат: infrastructure/certs/cert.pem (приватный ключ не коммитить)"
