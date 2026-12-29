"""Безопасный разбор и импорт публичных досок, профилей и пинов Pinterest."""
from __future__ import annotations

import html
import re
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from typing import Any

from app.core.errors import err

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
RESERVED_USERS = {
    "pin",
    "search",
    "ideas",
    "today",
    "business",
    "settings",
    "login",
    "logout",
    "about",
    "categories",
    "explore",
    "videos",
    "shop",
    "_",
}
MAX_IMAGE_BYTES = 10 * 1024 * 1024
MAX_BOARD_RSS_ITEMS = 40
MAX_BOARD_HTML_ITEMS = 30
PINTEREST_HOST_RE = re.compile(r"^(?:[a-z0-9-]+\.)?pinterest\.[a-z.]+$", re.IGNORECASE)
PIN_IT_RE = re.compile(r"^pin\.it$", re.IGNORECASE)
PINIMG_HOST_RE = re.compile(r"^[a-z0-9-]+\.pinimg\.com$", re.IGNORECASE)
PINIMG_URL_RE = re.compile(
    r"https://i\.pinimg\.com/(?:originals|736x|564x|474x|236x)/[a-zA-Z0-9/_.-]+\.(?:jpg|jpeg|png|webp)",
    re.IGNORECASE,
)
TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)
IMG_SRC_RE = re.compile(r'<img[^>]+src="([^"]+)"', re.IGNORECASE)


def is_allowed_pinterest_url(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(url.strip())
    except Exception:
        return False
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False
    host = parsed.hostname.lower()
    return bool(PINTEREST_HOST_RE.match(host) or PIN_IT_RE.match(host))


def is_allowed_pinimg_url(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(url.strip())
    except Exception:
        return False
    if parsed.scheme != "https" or not parsed.hostname:
        return False
    return bool(PINIMG_HOST_RE.match(parsed.hostname.lower()))


def upgrade_pinimg_url(url: str) -> str:
    return re.sub(r"/(?:236x|474x|564x)/", "/736x/", url, count=1)


def _fetch_bytes(url: str, *, max_bytes: int = 4 * 1024 * 1024, timeout: int = 10) -> tuple[bytes, str, str]:
    """Загружает URL с проверкой Content-Type и лимитом размера (без произвольных редиректов)."""
    class _NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            return None

    opener = urllib.request.build_opener(_NoRedirect)
    current = url
    for _ in range(5):
        if not (is_allowed_pinterest_url(current) or is_allowed_pinimg_url(current)):
            raise err("invalid_pinterest_url", "Недопустимый адрес перенаправления", 400)
        req = urllib.request.Request(
            current,
            headers={
                "User-Agent": USER_AGENT,
                "Accept-Language": "ru,en;q=0.9",
            },
        )
        try:
            with opener.open(req, timeout=timeout) as resp:
                data = resp.read(max_bytes + 1)
                if len(data) > max_bytes:
                    raise err("file_too_large", "Файл превышает допустимый размер", 400)
                return data, resp.headers.get("Content-Type", ""), current
        except urllib.error.HTTPError as exc:
            if exc.code in (301, 302, 303, 307, 308):
                loc = exc.headers.get("Location")
                if not loc:
                    raise
                current = urllib.parse.urljoin(current, loc)
                continue
            raise
    raise err("invalid_pinterest_url", "Слишком много перенаправлений", 400)


def resolve_pinterest_url(raw_url: str) -> str:
    url = raw_url.strip()
    if not url:
        raise err("invalid_pinterest_url", "Укажите ссылку на доску, профиль или пин Pinterest", 400)
    if not re.match(r"^https?://", url, re.IGNORECASE):
        url = "https://" + url
    if not is_allowed_pinterest_url(url):
        raise err("invalid_pinterest_url", "Укажите ссылку на доску, профиль или пин Pinterest", 400)
    parsed = urllib.parse.urlparse(url)
    if parsed.hostname and PIN_IT_RE.match(parsed.hostname.lower()):
        class _NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, req, fp, code, msg, headers, newurl):
                return None

        opener = urllib.request.build_opener(_NoRedirect)
        current = url
        for _ in range(4):
            if not is_allowed_pinterest_url(current):
                raise err("invalid_pinterest_url", "Укажите ссылку на доску, профиль или пин Pinterest", 400)
            req = urllib.request.Request(current, headers={"User-Agent": USER_AGENT})
            try:
                with opener.open(req, timeout=10) as resp:
                    return resp.geturl()
            except urllib.error.HTTPError as exc:
                if exc.code in (301, 302, 303, 307, 308) and exc.headers.get("Location"):
                    current = urllib.parse.urljoin(current, exc.headers["Location"])
                    continue
                break
            except Exception:
                break
        if not is_allowed_pinterest_url(current) or PIN_IT_RE.match((urllib.parse.urlparse(current).hostname or "").lower()):
            raise err("pinterest_empty_or_private", "Не удалось раскрыть короткую ссылку pin.it", 422)
        return current
    return url


def parse_rss_feed(xml_text: str, *, limit: int = MAX_BOARD_RSS_ITEMS) -> tuple[str, str, list[dict[str, str]]]:
    root = ET.fromstring(xml_text)
    channel = root.find("channel")
    if channel is None:
        return "", "", []
    title = html.unescape((channel.findtext("title") or "").strip())
    desc = html.unescape((channel.findtext("description") or "").strip())
    seen: set[str] = set()
    items: list[dict[str, str]] = []
    for node in channel.findall("item"):
        link = (node.findtext("link") or "").strip()
        raw_title = html.unescape((node.findtext("title") or "").strip())
        raw_desc = html.unescape(node.findtext("description") or "")
        m = IMG_SRC_RE.search(raw_desc)
        thumb = m.group(1).strip() if m else ""
        if not thumb or not is_allowed_pinimg_url(thumb):
            pm = PINIMG_URL_RE.search(raw_desc)
            thumb = pm.group(0) if pm else ""
        if not thumb or not is_allowed_pinimg_url(thumb):
            continue
        image_url = upgrade_pinimg_url(thumb)
        dedupe_key = link or image_url
        if dedupe_key in seen:
            continue
        seen.add(dedupe_key)
        items.append({
            "pin_url": link if is_allowed_pinterest_url(link) else "",
            "title": raw_title[:200],
            "image_url": image_url,
            "thumb_url": thumb,
        })
        if len(items) >= limit:
            break
    return title, desc, items


def parse_board_html(html_text: str, source_url: str, *, limit: int = MAX_BOARD_HTML_ITEMS) -> tuple[str, list[dict[str, str]]]:
    tm = TITLE_RE.search(html_text)
    title = html.unescape(tm.group(1).strip()) if tm else ""
    if "|" in title:
        title = title.split("|", 1)[0].strip()
    seen: set[str] = set()
    items: list[dict[str, str]] = []
    for match in PINIMG_URL_RE.findall(html_text):
        if "/236x/" in match:
            continue
        upgraded = upgrade_pinimg_url(match)
        if upgraded in seen or not is_allowed_pinimg_url(upgraded):
            continue
        seen.add(upgraded)
        items.append({
            "pin_url": source_url if is_allowed_pinterest_url(source_url) else "",
            "title": "",
            "image_url": upgraded,
            "thumb_url": match,
        })
        if len(items) >= limit:
            break
    return title, items


def preview_pinterest(raw_url: str) -> dict[str, Any]:
    resolved = resolve_pinterest_url(raw_url)
    parsed = urllib.parse.urlparse(resolved)
    # Сохраняем процентную кодировку для кириллических названий досок
    segs = [s for s in parsed.path.split("/") if s]
    if not segs:
        raise err("invalid_pinterest_url", "Укажите ссылку на доску, профиль или пин Pinterest", 400)

    if segs[0].lower() == "pin" and len(segs) >= 2:
        pin_url = f"https://www.pinterest.com/pin/{segs[1]}/"
        try:
            body, _, _ = _fetch_bytes(pin_url)
            html_text = body.decode("utf-8", errors="ignore")
        except Exception:
            raise err("pinterest_empty_or_private",
                      "Не удалось получить пины — проверьте, что ссылка публичная и верная.", 422)
        tm = TITLE_RE.search(html_text)
        title = html.unescape(tm.group(1).strip()) if tm else ""
        candidates = PINIMG_URL_RE.findall(html_text)
        chosen = next((u for u in candidates if "/originals/" in u), None)
        if not chosen:
            chosen = next((u for u in candidates if "/736x/" in u), None)
        if not chosen:
            chosen = next((u for u in candidates if "/564x/" in u), None)
        if not chosen and candidates:
            chosen = upgrade_pinimg_url(candidates[0])
        if not chosen or not is_allowed_pinimg_url(chosen):
            raise err("pinterest_empty_or_private",
                      "Не удалось получить пины — проверьте, что пин публичный (не секретный).", 422)
        return {
            "kind": "pin",
            "source_url": pin_url,
            "board_title": title[:160] or "Пин Pinterest",
            "board_description": "",
            "items": [{
                "pin_url": pin_url,
                "title": title[:200],
                "image_url": chosen,
                "thumb_url": chosen,
            }],
        }

    user_seg = segs[0]
    if user_seg.lower() in RESERVED_USERS:
        raise err("invalid_pinterest_url", "Укажите ссылку на доску, профиль или пин Pinterest", 400)

    if len(segs) >= 2 and not segs[1].lower().endswith(".rss"):
        board_seg = segs[1]
        source_url = f"https://www.pinterest.com/{user_seg}/{board_seg}/"
        rss_url = f"https://www.pinterest.com/{user_seg}/{board_seg}.rss"
        title = ""
        desc = ""
        items: list[dict[str, str]] = []
        try:
            body, _, _ = _fetch_bytes(rss_url)
            title, desc, items = parse_rss_feed(body.decode("utf-8", errors="ignore"))
        except Exception:
            items = []
        if not items:
            try:
                body, _, _ = _fetch_bytes(source_url)
                title, items = parse_board_html(body.decode("utf-8", errors="ignore"), source_url)
            except Exception:
                items = []
        if not items:
            raise err(
                "pinterest_empty_or_private",
                "Не удалось получить пины — проверьте, что доска публичная (не секретная) и ссылка верная.",
                422,
            )
        return {
            "kind": "board",
            "source_url": source_url,
            "board_title": title[:160] or urllib.parse.unquote(board_seg).replace("-", " ").title(),
            "board_description": desc[:400],
            "items": items,
        }

    # Профиль пользователя: /{user}/feed.rss
    source_url = f"https://www.pinterest.com/{user_seg}/"
    rss_url = f"https://www.pinterest.com/{user_seg}/feed.rss"
    try:
        body, _, _ = _fetch_bytes(rss_url)
        title, desc, items = parse_rss_feed(body.decode("utf-8", errors="ignore"))
    except Exception:
        items = []
        title = ""
        desc = ""
    if not items:
        raise err(
            "pinterest_empty_or_private",
            "Не удалось получить пины — проверьте, что профиль публичный и ссылка верная.",
            422,
        )
    return {
        "kind": "profile",
        "source_url": source_url,
        "board_title": title[:160] or urllib.parse.unquote(user_seg),
        "board_description": desc[:400],
        "items": items,
    }


def download_pinimg_image(image_url: str, thumb_url: str | None = None) -> tuple[bytes, str]:
    if not is_allowed_pinimg_url(image_url):
        raise err("invalid_image_url", "Разрешены только изображения с pinimg.com", 400)
    if thumb_url and not is_allowed_pinimg_url(thumb_url):
        raise err("invalid_image_url", "Разрешены только изображения с pinimg.com", 400)
    candidates = [image_url]
    if thumb_url and thumb_url != image_url:
        candidates.append(thumb_url)
    last_err: Exception | None = None
    for cand in candidates:
        try:
            data, ct, _ = _fetch_bytes(cand, max_bytes=MAX_IMAGE_BYTES, timeout=10)
            if ct and not ct.lower().startswith("image/"):
                raise err("invalid_file", "Ответ сервера не является изображением", 400)
            ext = ".png" if "png" in ct.lower() else ".webp" if "webp" in ct.lower() else ".jpg"
            return data, f"pinterest{ext}"
        except Exception as exc:
            last_err = exc
    raise err("pinterest_download_failed", f"Не удалось скачать изображение пина ({last_err})", 502)
