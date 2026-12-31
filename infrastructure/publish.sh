#!/bin/sh
# Публикация сборки фронта в том /srv/web без перезапуска nginx.
# releases/<id>: html и конфиг, current: ссылка на текущий, переключается одним rename.
# assets: общий для всех релизов, чтобы открытые вкладки докачивали свои старые чанки.
set -eu
src=/release
cd /srv/web
mkdir -p releases assets .tmp
rm -rf .tmp/* releases/*.tmp

cp -r "$src/html/assets/." .tmp/
mv -f .tmp/* assets/

id=$(cd "$src" && find . -type f | sort | xargs md5sum | md5sum | cut -c1-12)
if [ ! -d "releases/$id" ]; then
  cp -r "$src" "releases/$id.tmp"
  rm -rf "releases/$id.tmp/html/assets"
  mv "releases/$id.tmp" "releases/$id"
fi
touch "releases/$id"

prev=$(readlink current || true)
switch() {
  ln -sfn "$1" .current
  mv -fT .current current
}
switch "releases/$id"
if ! nginx -t; then
  [ -z "$prev" ] || switch "$prev"
  echo "nginx отверг конфиг, вернули ${prev:-ничего}" >&2
  exit 1
fi

# Храним 5 релизов; старые чанки живут 30 дней (у чанков текущей сборки дата только что обновилась)
ls -1t releases | tail -n +6 | while read -r old; do rm -rf "releases/$old"; done
find assets -type f -mtime +30 -delete
echo "Опубликован релиз $id"
