"""Официальная интеграция с Pinterest API v5 (OAuth 2.0 + синхронизация выбранных досок)."""
from __future__ import annotations

import base64
import hashlib
import html
import http.cookiejar
import json
import logging
import re
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.errors import ApiError, err
from app.database.models import (
    Collection,
    CollectionItem,
    PinterestBoardLink,
    PinterestConnection,
    PinterestSyncedPin,
)
from app.services.inventory import aware
from app.services.media import check_quota, media_full, process_upload

PINTEREST_AUTH_URL = "https://www.pinterest.com/oauth/"
logger = logging.getLogger("swatch.pinterest")
PINTEREST_SCOPES = "user_accounts:read,boards:read,boards:read_secret,pins:read,pins:read_secret"
MAX_IMAGE_BYTES = 10 * 1024 * 1024
USER_AGENT = "LapkaStudio/1.0 (+https://pinterest.com)"

PINIMG_HOST_RE = re.compile(r"^[a-z0-9-]+\.pinimg\.com$", re.IGNORECASE)
PINTEREST_HOST_RE = re.compile(r"^(?:[a-z0-9-]+\.)?pinterest\.(?:com|info|[a-z]{2}|com?\.[a-z]{2})$", re.IGNORECASE)
PIN_IT_RE = re.compile(r"^pin\.it$", re.IGNORECASE)
PINIMG_URL_RE = re.compile(
    r"https://i\.pinimg\.com/(?:originals|736x|564x|474x|236x)/[a-zA-Z0-9/_.-]+\.(?:jpg|jpeg|png|webp)",
    re.IGNORECASE,
)
PIN_ID_RE = re.compile(r"/pin/(\d+)", re.IGNORECASE)
BROKEN_PIN_LINK_RE = re.compile(r"/pin/e1_", re.IGNORECASE)
PIDGETS_IMAGE_KEY_ORDER = ("orig", "originals", "1200x", "736x", "564x", "474x", "236x", "237x")
IMG_SRC_RE = re.compile(r'<img[^>]+src="([^"]+)"', re.IGNORECASE)
TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)
RESERVED_PUBLIC_USERS = {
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
BROWSER_UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
IMAGE_KEY_ORDER = ("1200x", "600x", "originals", "400x300")
# ponytail: до 1000 пинов на доску, больше добавлять, если такие доски появятся
FEED_PAGE_SIZE = 250
FEED_MAX_PAGES = 4
WHOLE_BOARD_EVERY = timedelta(hours=6)
# Привязка -> сколько пинов было на доске и когда её последний раз забрали целиком
_whole_board_seen: dict[Any, tuple[int, datetime]] = {}


def is_configured(settings: Settings) -> bool:
    return bool(settings.pinterest_client_id and settings.pinterest_client_secret)


def is_allowed_pinimg_url(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(url.strip())
    except Exception:
        return False
    if parsed.scheme != "https" or not parsed.hostname:
        return False
    return bool(PINIMG_HOST_RE.match(parsed.hostname.lower()))


def is_allowed_pinterest_url(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(url.strip())
    except Exception:
        return False
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False
    return bool(PINTEREST_HOST_RE.match(parsed.hostname.lower()))


def resolve_redirect_uri(settings: Settings, request_base_url: str) -> str:
    if settings.pinterest_redirect_uri:
        return settings.pinterest_redirect_uri
    base = (settings.app_base_url or request_base_url).rstrip("/")
    return f"{base}/api/v1/pinterest/oauth/callback"


def delete_board_links(db: Session, user_id, collection_id) -> None:
    """Привязки доски вместе с журналом пинов: сама доска удаляется навсегда."""
    links = select(PinterestBoardLink.id).where(
        PinterestBoardLink.user_id == user_id, PinterestBoardLink.collection_id == collection_id)
    db.execute(delete(PinterestSyncedPin).where(PinterestSyncedPin.link_id.in_(links)),
               execution_options={"synchronize_session": False})
    db.execute(delete(PinterestBoardLink).where(
        PinterestBoardLink.user_id == user_id, PinterestBoardLink.collection_id == collection_id),
               execution_options={"synchronize_session": False})


def sanitize_return_to(raw: str | None) -> str:
    if not raw:
        return "/profile?tab=settings"
    val = raw.strip()
    if not val.startswith("/") or val.startswith("//"):
        return "/profile?tab=settings"
    return val[:255]


def append_query(path: str, params: dict[str, str]) -> str:
    parsed = urllib.parse.urlsplit(path)
    existing = urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
    keys = set(params.keys())
    merged = [(k, v) for k, v in existing if k not in keys]
    for k, v in params.items():
        merged.append((k, v))
    query = urllib.parse.urlencode(merged)
    return urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, parsed.path, query, parsed.fragment))


def build_authorize_url(client_id: str, redirect_uri: str, state: str) -> str:
    qs = urllib.parse.urlencode({
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": PINTEREST_SCOPES,
        "state": state,
    })
    return f"{PINTEREST_AUTH_URL}?{qs}"


def _basic_auth_header(settings: Settings) -> str:
    raw = f"{settings.pinterest_client_id}:{settings.pinterest_client_secret}".encode()
    return f"Basic {base64.b64encode(raw).decode('ascii')}"


RATE_LIMIT_MESSAGE = "Pinterest просит подождать, попробуем позже"


def _api_request(
    method: str,
    url: str,
    *,
    headers: dict[str, str],
    body: bytes | None = None,
    timeout: int = 15,
) -> tuple[int, dict[str, Any]]:
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            try:
                data = json.loads(raw) if raw else {}
            except json.JSONDecodeError:
                data = {}
            return resp.status, data if isinstance(data, dict) else {}
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace") if exc.fp else ""
        try:
            data = json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            data = {"message": raw[:300]}
        return exc.code, data if isinstance(data, dict) else {}


def _fetch_image_bytes(url: str, *, max_bytes: int = MAX_IMAGE_BYTES, timeout: int = 10) -> tuple[bytes, str]:
    class _NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            return None

    opener = urllib.request.build_opener(_NoRedirect)
    current = url
    for _ in range(5):
        if not is_allowed_pinimg_url(current):
            raise err("invalid_image_url", "Разрешены только изображения с pinimg.com", 400)
        req = urllib.request.Request(current, headers={"User-Agent": USER_AGENT})
        try:
            with opener.open(req, timeout=timeout) as resp:
                data = resp.read(max_bytes + 1)
                if len(data) > max_bytes:
                    raise err("file_too_large", "Файл превышает допустимый размер", 400)
                return data, resp.headers.get("Content-Type", "")
        except urllib.error.HTTPError as exc:
            if exc.code in (301, 302, 303, 307, 308):
                loc = exc.headers.get("Location")
                if not loc:
                    raise
                current = urllib.parse.urljoin(current, loc)
                continue
            raise
    raise err("invalid_image_url", "Слишком много перенаправлений", 400)


def exchange_code_for_tokens(settings: Settings, code: str, redirect_uri: str) -> dict[str, Any]:
    form = urllib.parse.urlencode({
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": redirect_uri,
        "continuous_refresh": "true",
    }).encode("utf-8")
    status, data = _api_request(
        "POST",
        f"{settings.pinterest_api_base}/oauth/token",
        headers={
            "Authorization": _basic_auth_header(settings),
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": USER_AGENT,
        },
        body=form,
    )
    if status < 200 or status >= 300 or not data.get("access_token"):
        msg = data.get("message") or data.get("error_description") or "Не удалось получить токен Pinterest"
        raise err("pinterest_oauth_failed", str(msg)[:240], 502)
    return data


def refresh_access_token(settings: Settings, refresh_token: str) -> dict[str, Any]:
    if not refresh_token:
        raise err("pinterest_reauth_required", "Сессия Pinterest истекла — войдите заново", 401)
    form = urllib.parse.urlencode({
        "grant_type": "refresh_token",
        "refresh_token": refresh_token,
    }).encode("utf-8")
    status, data = _api_request(
        "POST",
        f"{settings.pinterest_api_base}/oauth/token",
        headers={
            "Authorization": _basic_auth_header(settings),
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": USER_AGENT,
        },
        body=form,
    )
    if status < 200 or status >= 300 or not data.get("access_token"):
        raise err("pinterest_reauth_required", "Сессия Pinterest истекла — войдите заново", 401)
    return data


def get_valid_access_token(db: Session, conn: PinterestConnection, settings: Settings) -> str:
    now = datetime.now(UTC)
    if conn.access_token and aware(conn.token_expires_at) > now + timedelta(minutes=5):
        return conn.access_token
    if not is_configured(settings):
        raise err("pinterest_not_configured", "Pinterest OAuth не настроен на сервере", 503)
    try:
        tokens = refresh_access_token(settings, conn.refresh_token or "")
    except Exception:
        conn.last_error = "Сессия Pinterest истекла — войдите заново"
        conn.updated_at = now
        db.commit()
        raise err("pinterest_reauth_required", "Сессия Pinterest истекла — войдите заново", 401)
    conn.access_token = str(tokens["access_token"])
    if tokens.get("refresh_token"):
        conn.refresh_token = str(tokens["refresh_token"])
    expires_in = int(tokens.get("expires_in") or 2592000)
    conn.token_expires_at = now + timedelta(seconds=expires_in)
    if tokens.get("refresh_token_expires_in"):
        conn.refresh_expires_at = now + timedelta(seconds=int(tokens["refresh_token_expires_in"]))
    if tokens.get("scope"):
        conn.scopes = str(tokens["scope"])[:300]
    conn.last_error = ""
    conn.updated_at = now
    db.commit()
    return conn.access_token


def fetch_user_account(settings: Settings, access_token: str) -> dict[str, Any]:
    status, data = _api_request(
        "GET",
        f"{settings.pinterest_api_base}/user_account",
        headers={"Authorization": f"Bearer {access_token}", "User-Agent": USER_AGENT},
    )
    if status == 401:
        raise err("pinterest_reauth_required", "Сессия Pinterest истекла — войдите заново", 401)
    if status < 200 or status >= 300:
        raise err("pinterest_api_error", "Не удалось загрузить профиль Pinterest", 502)
    return data


def _normalize_board_url(board: dict[str, Any]) -> str:
    raw = str(board.get("url") or "").strip()
    if raw:
        if raw.startswith("/"):
            return f"https://www.pinterest.com{raw}"
        if is_allowed_pinterest_url(raw):
            return raw
    owner = board.get("owner") or {}
    username = str(owner.get("username") or "").strip() if isinstance(owner, dict) else ""
    if username:
        return f"https://www.pinterest.com/{urllib.parse.quote(username)}/"
    return ""


def fetch_boards(settings: Settings, access_token: str) -> list[dict[str, Any]]:
    boards: list[dict[str, Any]] = []
    bookmark: str | None = None
    for _ in range(5):
        params: dict[str, str] = {"privacy": "ALL", "page_size": "100"}
        if bookmark:
            params["bookmark"] = bookmark
        url = f"{settings.pinterest_api_base}/boards?{urllib.parse.urlencode(params)}"
        status, data = _api_request(
            "GET",
            url,
            headers={"Authorization": f"Bearer {access_token}", "User-Agent": USER_AGENT},
        )
        if status == 401:
            raise err("pinterest_reauth_required", "Сессия Pinterest истекла — войдите заново", 401)
        if status < 200 or status >= 300:
            msg = data.get("message") or "Не удалось получить список досок Pinterest"
            raise err("pinterest_api_error", str(msg)[:240], 502)
        for item in data.get("items") or []:
            if not isinstance(item, dict) or not item.get("id"):
                continue
            media = item.get("media") if isinstance(item.get("media"), dict) else {}
            cover = media.get("image_cover_url") or None
            if not cover:
                thumbs = media.get("pin_thumbnail_urls") or []
                if isinstance(thumbs, list) and thumbs:
                    cover = thumbs[0]
            if cover and not is_allowed_pinimg_url(str(cover)):
                cover = None
            boards.append({
                "id": str(item["id"]),
                "name": str(item.get("name") or "Доска Pinterest")[:200],
                "description": str(item.get("description") or "")[:400],
                "privacy": str(item.get("privacy") or "PUBLIC").upper(),
                "pin_count": int(item.get("pin_count") or 0),
                "cover_url": str(cover) if cover else None,
                "board_url": _normalize_board_url(item),
            })
        bookmark = data.get("bookmark") or None
        if not bookmark:
            break
    return boards


def _collect_image_dict_urls(images: Any, out: list[str], seen: set[str]) -> None:
    if not isinstance(images, dict):
        return
    ordered_keys = [k for k in IMAGE_KEY_ORDER if k in images]
    ordered_keys.extend(k for k in images if k not in IMAGE_KEY_ORDER)
    for k in ordered_keys:
        entry = images.get(k)
        url = str(entry.get("url") or "").strip() if isinstance(entry, dict) else ""
        if url and url not in seen and is_allowed_pinimg_url(url):
            seen.add(url)
            out.append(url)


def extract_pin_image_urls(pin: dict[str, Any]) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    media = pin.get("media")
    if isinstance(media, dict):
        _collect_image_dict_urls(media.get("images"), out, seen)
        cover_url = str(media.get("cover_image_url") or "").strip()
        if cover_url and cover_url not in seen and is_allowed_pinimg_url(cover_url):
            seen.add(cover_url)
            out.append(cover_url)
        items = media.get("items")
        if isinstance(items, list) and items and isinstance(items[0], dict):
            _collect_image_dict_urls(items[0].get("images"), out, seen)
    return out


def download_pinimg_image(candidates: list[str]) -> tuple[bytes, str]:
    valid = [u for u in candidates if is_allowed_pinimg_url(u)]
    if not valid:
        raise err("invalid_image_url", "Разрешены только изображения с pinimg.com", 400)
    last_err: Exception | None = None
    for cand in valid:
        try:
            data, ct = _fetch_image_bytes(cand, max_bytes=MAX_IMAGE_BYTES, timeout=10)
            if ct and not ct.lower().startswith("image/"):
                raise err("invalid_file", "Ответ сервера не является изображением", 400)
            ext = ".png" if "png" in ct.lower() else ".webp" if "webp" in ct.lower() else ".jpg"
            return data, f"pinterest{ext}"
        except ApiError:
            raise
        except Exception as exc:
            last_err = exc
    raise err("pinterest_download_failed", f"Не удалось скачать изображение пина ({last_err})", 502)


def _put_first(db: Session, col: Collection, items: list[CollectionItem]) -> None:
    """Новые пины ставит в начало доски, а саму доску поднимает в общей ленте."""
    if not items:
        return
    lowest = int(db.execute(
        select(func.coalesce(func.min(CollectionItem.sort_order), 0)).where(CollectionItem.collection_id == col.id)
    ).scalar_one())
    for idx, item in enumerate(items):
        item.sort_order = lowest - len(items) + idx
    col.updated_at = datetime.now(UTC)


def sync_board_link(
    db: Session,
    user_id: Any,
    conn: PinterestConnection,
    link: PinterestBoardLink,
    settings: Settings,
    *,
    limit: int = 20,
) -> dict[str, Any]:
    col = db.get(Collection, link.collection_id)
    if not col or col.user_id != user_id:
        raise err("not_found", "Подборка не найдена", 404)
    check_quota(user_id)
    access_token = get_valid_access_token(db, conn, settings)

    synced_ids = set(
        db.execute(
            select(PinterestSyncedPin.pin_id).where(PinterestSyncedPin.link_id == link.id)
        ).scalars().all()
    )
    existing_urls = set(
        db.execute(
            select(CollectionItem.url).where(
                CollectionItem.collection_id == col.id,
                CollectionItem.url != "",
            )
        ).scalars().all()
    )
    max_order = int(
        db.execute(
            select(func.coalesce(func.max(CollectionItem.sort_order), -1)).where(
                CollectionItem.collection_id == col.id
            )
        ).scalar_one()
    )

    added = 0
    skipped = 0
    new_items: list[CollectionItem] = []
    newer_count = 0  # сколько из них новее уже знакомых пинов
    has_more = False
    bookmark: str | None = None
    max_pages = 10

    for page_idx in range(max_pages):
        params: dict[str, str] = {"page_size": "50"}
        if bookmark:
            params["bookmark"] = bookmark
        url = f"{settings.pinterest_api_base}/boards/{urllib.parse.quote(link.board_id)}/pins?{urllib.parse.urlencode(params)}"
        status, data = _api_request(
            "GET",
            url,
            headers={"Authorization": f"Bearer {access_token}", "User-Agent": USER_AGENT},
        )
        if status == 401:
            conn.last_error = "Сессия Pinterest истекла — войдите заново"
            link.last_error = conn.last_error
            db.commit()
            raise err("pinterest_reauth_required", conn.last_error, 401)
        if status == 429:
            link.last_error = RATE_LIMIT_MESSAGE
            db.commit()
            raise err("pinterest_rate_limited", RATE_LIMIT_MESSAGE, 429)
        if status < 200 or status >= 300:
            msg = str(data.get("message") or "Не удалось получить пины доски")[:240]
            link.last_error = msg
            link.updated_at = datetime.now(UTC)
            db.commit()
            raise err("pinterest_api_error", msg, 502)

        pins = data.get("items") or []
        next_bookmark = data.get("bookmark") or None
        for idx, pin in enumerate(pins):
            if not isinstance(pin, dict) or not pin.get("id"):
                continue
            pin_id = str(pin["id"])
            pin_url = f"https://www.pinterest.com/pin/{pin_id}/"
            if pin_id in synced_ids:
                newer_count = len(new_items)
                skipped += 1
                continue
            if pin_url in existing_urls:
                db.add(PinterestSyncedPin(user_id=user_id, link_id=link.id, pin_id=pin_id))
                synced_ids.add(pin_id)
                skipped += 1
                continue
            if added >= limit or media_full(user_id):
                has_more = True
                break
            candidates = extract_pin_image_urls(pin)
            if not candidates:
                db.add(PinterestSyncedPin(user_id=user_id, link_id=link.id, pin_id=pin_id))
                synced_ids.add(pin_id)
                skipped += 1
                continue
            try:
                raw_bytes, filename = download_pinimg_image(candidates)
            except ApiError as exc:
                if exc.code == "invalid_image_url":
                    db.add(PinterestSyncedPin(user_id=user_id, link_id=link.id, pin_id=pin_id))
                    synced_ids.add(pin_id)
                skipped += 1
                continue
            try:
                asset = process_upload(user_id, raw_bytes, filename, owner_type="collection", owner_id=col.id)
            except ApiError as exc:
                if exc.code != "invalid_file":
                    raise
                # Гифку или битое фото не сохранить никогда: отмечаем пин, иначе доска застрянет на нём
                db.add(PinterestSyncedPin(user_id=user_id, link_id=link.id, pin_id=pin_id))
                synced_ids.add(pin_id)
                skipped += 1
                continue
            db.add(asset)
            db.flush()
            max_order += 1
            title = str(pin.get("title") or pin.get("description") or "").strip()[:200]
            item = CollectionItem(
                user_id=user_id,
                collection_id=col.id,
                kind="media",
                media_id=asset.id,
                url=pin_url[:500],
                title=title,
                sort_order=max_order,
            )
            db.add(item)
            new_items.append(item)
            db.add(PinterestSyncedPin(user_id=user_id, link_id=link.id, pin_id=pin_id))
            synced_ids.add(pin_id)
            existing_urls.add(pin_url)
            if not col.cover_media_id:
                col.cover_media_id = asset.id
            added += 1
            if added >= limit and (idx < len(pins) - 1 or next_bookmark):
                has_more = True
                break

        if has_more:
            break
        if not next_bookmark:
            break
        if page_idx == max_pages - 1:
            has_more = True
            break
        bookmark = next_bookmark

    _put_first(db, col, new_items[:newer_count])
    now = datetime.now(UTC)
    link.last_synced_at = now
    link.last_sync_count = added
    link.last_error = ""
    link.updated_at = now
    db.commit()
    return {
        "link_id": str(link.id),
        "collection_id": str(link.collection_id),
        "added": added,
        "skipped": skipped,
        "has_more": has_more,
        "last_synced_at": now.isoformat(),
    }


# ---------------------------------------------------------------- public board by URL
def is_public_board_link(link_or_board_id: str | PinterestBoardLink) -> bool:
    raw = link_or_board_id.board_id if isinstance(link_or_board_id, PinterestBoardLink) else link_or_board_id
    return str(raw or "").startswith("public:")


def is_allowed_pinterest_or_pinit_url(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(url.strip())
    except Exception:
        return False
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False
    host = parsed.hostname.lower()
    return bool(PINTEREST_HOST_RE.match(host) or PIN_IT_RE.match(host))


def _upgrade_pinimg_url(url: str) -> str:
    return re.sub(r"/(?:236x|474x|564x)/", "/736x/", url, count=1)


def _ascii_url(url: str) -> str:
    parts = urllib.parse.urlsplit(url.strip())
    path = urllib.parse.quote(urllib.parse.unquote(parts.path), safe="/:@!$&'()*+,;=-._~")
    query = urllib.parse.quote(urllib.parse.unquote(parts.query), safe="=&/:@!$()*+,;-._~")
    fragment = urllib.parse.quote(urllib.parse.unquote(parts.fragment), safe="/:@!$&'()*+,;=-._~")
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc, path, query, fragment))


def _is_resolved_pinterest_target(url: str) -> bool:
    if not is_allowed_pinterest_url(url):
        return False
    parsed = urllib.parse.urlsplit(url)
    host = (parsed.hostname or "").lower()
    if host == "api.pinterest.com" or parsed.path.startswith("/url_shortener/"):
        return False
    segs = [s for s in parsed.path.split("/") if s]
    return len(segs) >= 2


def _extract_html_redirect_url(body_text: str) -> str | None:
    patterns = (
        r'<link[^>]+rel=["\']canonical["\'][^>]+href=["\']([^"\']+)["\']',
        r'<link[^>]+href=["\']([^"\']+)["\'][^>]+rel=["\']canonical["\']',
        r'<meta[^>]+property=["\']og:url["\'][^>]+content=["\']([^"\']+)["\']',
        r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+property=["\']og:url["\']',
        r'<meta[^>]+http-equiv=["\']refresh["\'][^>]+content=["\'][^"\']*url=([^"\';\s]+)',
    )
    for pat in patterns:
        m = re.search(pat, body_text, re.IGNORECASE)
        if m:
            candidate = html.unescape(m.group(1).strip())
            if is_allowed_pinterest_url(candidate):
                return candidate
    return None


def _expand_pinit_url(url: str, *, timeout: int = 10) -> str:
    class _NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            return None

    opener = urllib.request.build_opener(
        _NoRedirect,
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
    )
    current = url
    for _ in range(8):
        if not is_allowed_pinterest_or_pinit_url(current):
            raise err("invalid_pinterest_url", "Недопустимый адрес перенаправления", 400)
        safe_current = _ascii_url(current)
        host = (urllib.parse.urlsplit(safe_current).hostname or "").lower()
        next_loc: str | None = None
        last_exc: Exception | None = None
        ua_profiles = (BROWSER_UA, USER_AGENT)
        for ua_idx, ua in enumerate(ua_profiles):
            headers = {
                "User-Agent": ua,
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7",
            }
            retry_next_ua = False
            last_exc = None
            for method in ("HEAD", "GET"):
                req = urllib.request.Request(safe_current, headers=headers, method=method)
                try:
                    with opener.open(req, timeout=timeout) as resp:
                        if method == "HEAD":
                            continue
                        last_exc = None
                        body = resp.read(64 * 1024).decode("utf-8", errors="ignore")
                        found = _extract_html_redirect_url(body)
                        if found:
                            return found
                        break
                except urllib.error.HTTPError as exc:
                    if exc.code in (301, 302, 303, 307, 308):
                        next_loc = exc.headers.get("Location")
                        last_exc = None
                        break
                    last_exc = exc
                    logger.warning(
                        "pin.it expand failed host=%s method=%s err=%s",
                        host,
                        method,
                        exc,
                    )
                    if method == "HEAD":
                        continue
                    if exc.code in (400, 403, 429) and ua_idx < len(ua_profiles) - 1:
                        retry_next_ua = True
                        break
                    raise
                except (urllib.error.URLError, OSError) as exc:
                    logger.warning(
                        "pin.it expand failed host=%s method=%s err=%s",
                        host,
                        method,
                        exc,
                    )
                    raise
            if next_loc or not retry_next_ua:
                break
        if not next_loc:
            if last_exc is not None:
                raise last_exc
            break
        next_url = urllib.parse.urljoin(safe_current, next_loc)
        if not is_allowed_pinterest_or_pinit_url(next_url):
            raise err("invalid_pinterest_url", "Недопустимый адрес перенаправления", 400)
        if _is_resolved_pinterest_target(next_url):
            return next_url
        current = next_url
    return current


def _fetch_public_bytes(url: str, *, max_bytes: int = 6 * 1024 * 1024, timeout: int = 12) -> tuple[bytes, str, str]:
    class _NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            return None

    opener = urllib.request.build_opener(
        _NoRedirect,
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
    )
    current = url
    for _ in range(8):
        if not is_allowed_pinterest_or_pinit_url(current):
            raise err("invalid_pinterest_url", "Недопустимый адрес перенаправления", 400)
        safe_current = _ascii_url(current)
        path_lower = urllib.parse.urlsplit(safe_current).path.lower()
        if path_lower.endswith(".rss"):
            accept = "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8"
        elif "/v3/pidgets/" in path_lower or path_lower.startswith("/resource/"):
            accept = "application/json, text/plain, */*;q=0.8"
        else:
            accept = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
        ua_profiles = (BROWSER_UA, USER_AGENT)
        next_loc: str | None = None
        for ua_idx, ua in enumerate(ua_profiles):
            req = urllib.request.Request(
                safe_current,
                headers={
                    "User-Agent": ua,
                    "Accept": accept,
                    "Accept-Language": "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7",
                    # Без этого заголовка лента сайта отвечает 403
                    **({"X-Pinterest-PWS-Handler": "www/[username].js"} if path_lower.startswith("/resource/") else {}),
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
                    next_loc = loc
                    break
                if exc.code in (400, 403, 429) and ua_idx < len(ua_profiles) - 1:
                    logger.warning(
                        "Public Pinterest fetch got HTTP %s for %s, retrying with fallback UA",
                        exc.code,
                        safe_current,
                    )
                    continue
                raise
        if next_loc is not None:
            current = urllib.parse.urljoin(safe_current, next_loc)
            continue
    raise err("invalid_pinterest_url", "Слишком много перенаправлений", 400)


def resolve_public_board_url(raw_url: str) -> tuple[str, str, str, str]:
    url = raw_url.strip()
    url_match = re.search(r"https?://\S+", url, re.IGNORECASE)
    if url_match:
        url = url_match.group(0).rstrip(".,);>]\"'")
    if not url:
        raise err(
            "invalid_pinterest_url",
            "Укажите ссылку на публичную доску Pinterest, например https://pinterest.com/имя/доска/",
            400,
        )
    if not re.match(r"^https?://", url, re.IGNORECASE):
        url = "https://" + url
    if not is_allowed_pinterest_or_pinit_url(url):
        raise err(
            "invalid_pinterest_url",
            "Укажите ссылку на публичную доску Pinterest, например https://pinterest.com/имя/доска/",
            400,
        )
    parsed = urllib.parse.urlparse(url)
    if parsed.hostname and PIN_IT_RE.match(parsed.hostname.lower()):
        try:
            url = _expand_pinit_url(url, timeout=10)
        except ApiError:
            raise
        except Exception as exc:
            logger.warning("Failed to expand pin.it URL: %s (%s)", type(exc).__name__, exc)
            raise err("pinterest_empty_or_private", "Не удалось раскрыть короткую ссылку pin.it", 422)
        parsed = urllib.parse.urlparse(url)
        if not parsed.hostname or PIN_IT_RE.match(parsed.hostname.lower()) or not is_allowed_pinterest_url(url):
            logger.warning("pin.it URL remained unresolved: host=%s", parsed.hostname or "")
            raise err("pinterest_empty_or_private", "Не удалось раскрыть короткую ссылку pin.it", 422)

    segs = [s for s in parsed.path.split("/") if s]
    if len(segs) < 2 or segs[0].lower() in RESERVED_PUBLIC_USERS:
        raise err(
            "invalid_pinterest_url",
            "Укажите ссылку на публичную доску Pinterest, например https://pinterest.com/имя/доска/",
            400,
        )
    user_decoded = urllib.parse.unquote(segs[0]).strip()
    board_decoded = re.sub(r"\.rss$", "", urllib.parse.unquote(segs[1]).strip(), flags=re.IGNORECASE)
    if not user_decoded or not board_decoded or board_decoded.lower() == "feed":
        raise err(
            "invalid_pinterest_url",
            "Укажите ссылку на публичную доску Pinterest, например https://pinterest.com/имя/доска/",
            400,
        )
    user_quoted = urllib.parse.quote(user_decoded, safe="-_.~")
    board_quoted = urllib.parse.quote(board_decoded, safe="-_.~")
    board_url = f"https://www.pinterest.com/{user_quoted}/{board_quoted}/"
    rss_url = f"https://www.pinterest.com/{user_quoted}/{board_quoted}.rss"
    raw_id = f"public:{user_decoded.lower()}/{board_decoded.lower()}"
    board_id = raw_id if len(raw_id) <= 128 else f"public:{hashlib.sha1(raw_id.encode()).hexdigest()}"
    fallback_title = board_decoded.replace("-", " ").strip().capitalize() or "Доска Pinterest"
    return board_id, board_url, rss_url, fallback_title[:200]


def parse_public_board_pidgets(json_text: str, *, limit: int = 50) -> tuple[str, str, list[dict[str, Any]]]:
    try:
        payload = json.loads(json_text)
    except json.JSONDecodeError:
        return "", "", []
    if not isinstance(payload, dict):
        return "", "", []
    data = payload.get("data")
    if not isinstance(data, dict):
        return "", "", []
    board = data.get("board") if isinstance(data.get("board"), dict) else {}
    title = html.unescape(str(board.get("name") or "").strip())
    desc = html.unescape(str(board.get("description") or "").strip())
    seen: set[str] = set()
    items: list[dict[str, Any]] = []
    for pin in data.get("pins") or []:
        if not isinstance(pin, dict):
            continue
        images = pin.get("images")
        raw_urls: list[str] = []
        seen_urls: set[str] = set()
        if isinstance(images, dict):
            ordered_keys = [k for k in PIDGETS_IMAGE_KEY_ORDER if k in images]
            ordered_keys.extend(k for k in images if k not in PIDGETS_IMAGE_KEY_ORDER)
            for k in ordered_keys:
                entry = images.get(k)
                url = str(entry.get("url") or "").strip() if isinstance(entry, dict) else ""
                if url and url not in seen_urls and is_allowed_pinimg_url(url):
                    seen_urls.add(url)
                    raw_urls.append(url)
        if not raw_urls:
            continue
        primary = raw_urls[0]
        upgraded = _upgrade_pinimg_url(primary)
        candidates = [upgraded] + [u for u in raw_urls if u != upgraded]
        legacy_pin_id = hashlib.sha256(upgraded.encode()).hexdigest()[:24]
        raw_id = str(pin.get("id") or "").strip()
        if raw_id.isdigit():
            pin_id = raw_id
            pin_url = f"https://www.pinterest.com/pin/{raw_id}/"
        else:
            pin_id = legacy_pin_id
            pin_url = ""
        if pin_id in seen:
            continue
        seen.add(pin_id)
        pin_title = html.unescape(str(pin.get("title") or pin.get("description") or "").strip())[:200]
        items.append({
            "pin_id": pin_id,
            "legacy_pin_id": legacy_pin_id,
            "pin_url": pin_url,
            "title": pin_title,
            "candidates": candidates,
        })
        if len(items) >= limit:
            break
    return title, desc, items


def parse_public_board_rss(xml_text: str, *, limit: int = 40) -> tuple[str, str, list[dict[str, Any]]]:
    root = ET.fromstring(xml_text)
    channel = root.find("channel")
    if channel is None:
        return "", "", []
    title = html.unescape((channel.findtext("title") or "").strip())
    desc = html.unescape((channel.findtext("description") or "").strip())
    seen: set[str] = set()
    items: list[dict[str, Any]] = []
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
        upgraded = _upgrade_pinimg_url(thumb)
        pin_match = PIN_ID_RE.search(link)
        if pin_match:
            pin_id = pin_match.group(1)
            pin_url = f"https://www.pinterest.com/pin/{pin_id}/"
        else:
            pin_id = hashlib.sha256(upgraded.encode()).hexdigest()[:24]
            pin_url = "" if BROKEN_PIN_LINK_RE.search(link) else (link if is_allowed_pinterest_url(link) else "")
        if pin_id in seen:
            continue
        seen.add(pin_id)
        candidates = [upgraded]
        if thumb != upgraded:
            candidates.append(thumb)
        items.append({
            "pin_id": pin_id,
            "pin_url": pin_url,
            "title": raw_title[:200],
            "candidates": candidates,
        })
        if len(items) >= limit:
            break
    return title, desc, items


def parse_public_board_html(html_text: str, board_url: str, *, limit: int = 30) -> tuple[str, list[dict[str, Any]]]:
    tm = TITLE_RE.search(html_text)
    title = html.unescape(tm.group(1).strip()) if tm else ""
    if "|" in title:
        title = title.split("|", 1)[0].strip()
    seen: set[str] = set()
    items: list[dict[str, Any]] = []
    for match in PINIMG_URL_RE.findall(html_text):
        if "/236x/" in match:
            continue
        upgraded = _upgrade_pinimg_url(match)
        if not is_allowed_pinimg_url(upgraded):
            continue
        pin_id = hashlib.sha256(upgraded.encode()).hexdigest()[:24]
        if pin_id in seen:
            continue
        seen.add(pin_id)
        candidates = [upgraded]
        if match != upgraded and is_allowed_pinimg_url(match):
            candidates.append(match)
        items.append({
            "pin_id": pin_id,
            "pin_url": board_url if is_allowed_pinterest_url(board_url) else "",
            "title": "",
            "candidates": candidates,
        })
        if len(items) >= limit:
            break
    return title, items


def _pin_time(pin: dict[str, Any]) -> float:
    try:
        return parsedate_to_datetime(str(pin.get("created_at"))).timestamp()
    except (TypeError, ValueError):
        return 0.0


def fetch_board_feed(board_id: str) -> list[dict[str, Any]]:
    """Вся доска из ленты сайта Pinterest, новые пины первыми.

    Лента неофициальная. Номера пинов без входа в ней зашифрованы и каждый раз новые, поэтому пин узнаём по картинке.
    """
    pins: list[dict[str, Any]] = []
    options: dict[str, Any] = {"board_id": board_id, "field_set_key": "grid_item", "page_size": FEED_PAGE_SIZE}
    for _ in range(FEED_MAX_PAGES):
        query = urllib.parse.urlencode({"source_url": "", "data": json.dumps({"options": options})})
        body, _, _ = _fetch_public_bytes(f"https://www.pinterest.com/resource/BoardFeedResource/get/?{query}")
        page = json.loads(body)["resource_response"]
        for pin in page.get("data") or []:
            images = pin.get("images") if isinstance(pin, dict) else None
            if not isinstance(images, dict) or pin.get("type") != "pin" or pin.get("is_promoted"):
                continue
            size = "736x" if "736x" in images else "orig"
            pins.append({
                "created_at": pin.get("created_at"),
                "title": pin.get("title") or pin.get("grid_title") or pin.get("description"),
                "images": {size: images.get(size)},
            })
        bookmark = page.get("bookmark")
        if not bookmark or bookmark == "-end-":
            break
        options["bookmarks"] = [bookmark]
    pins.sort(key=_pin_time, reverse=True)
    return parse_public_board_pidgets(json.dumps({"data": {"pins": pins}}), limit=len(pins) + 1)[2]


def _add_older_pins(items: list[dict[str, Any]], pidgets_json: str, link_id: Any) -> None:
    """Виджет отдаёт только 50 последних пинов, остальные берём из ленты сайта, если доска изменилась."""
    board = json.loads(pidgets_json)["data"].get("board") or {}
    board_id, total = str(board.get("id") or ""), int(board.get("pin_count") or 0)
    if not board_id.isdigit() or total <= len(items):
        return
    now = datetime.now(UTC)
    seen_total, seen_at = _whole_board_seen.get(link_id, (0, now))
    if seen_total == total and now - seen_at < WHOLE_BOARD_EVERY:
        return
    have = {item["legacy_pin_id"] for item in items}
    items.extend(item for item in fetch_board_feed(board_id) if item["legacy_pin_id"] not in have)
    _whole_board_seen[link_id] = (total, now)


def fetch_public_board_pins(board_url: str, *, whole_for: Any = None) -> tuple[str, str, list[dict[str, Any]]]:
    """Пины доски, новые первыми. С whole_for (id привязки) добирает и те, что старше 50 последних."""
    _, canonical_url, rss_url, fallback_title = resolve_public_board_url(board_url)
    title = ""
    desc = ""
    items: list[dict[str, Any]] = []
    rate_limited = False
    segs = [s for s in urllib.parse.urlsplit(canonical_url).path.split("/") if s]
    if len(segs) >= 2:
        pidgets_url = f"https://api.pinterest.com/v3/pidgets/boards/{segs[0]}/{segs[1]}/pins/"
        try:
            body, _, _ = _fetch_public_bytes(pidgets_url)
            title, desc, items = parse_public_board_pidgets(body.decode("utf-8", errors="ignore"))
        except Exception as exc:
            logger.warning(
                "Public Pinterest Pidgets fetch failed for %s: %s (%s)",
                pidgets_url,
                type(exc).__name__,
                exc,
            )
            items = []
            rate_limited |= getattr(exc, "code", None) == 429
        if items and whole_for is not None:
            try:
                _add_older_pins(items, body.decode("utf-8", errors="ignore"), whole_for)
            except Exception as exc:
                logger.warning("Pinterest board feed failed for %s: %s (%s)", canonical_url, type(exc).__name__, exc)
    if not items:
        try:
            body, _, _ = _fetch_public_bytes(rss_url)
            title, desc, items = parse_public_board_rss(body.decode("utf-8", errors="ignore"))
        except Exception as exc:
            logger.warning("Public Pinterest RSS fetch failed for %s: %s (%s)", rss_url, type(exc).__name__, exc)
            items = []
            rate_limited |= getattr(exc, "code", None) == 429
    if not items:
        try:
            body, _, _ = _fetch_public_bytes(canonical_url)
            title, items = parse_public_board_html(body.decode("utf-8", errors="ignore"), canonical_url)
        except Exception as exc:
            logger.warning("Public Pinterest HTML fetch failed for %s: %s (%s)", canonical_url, type(exc).__name__, exc)
            items = []
            rate_limited |= getattr(exc, "code", None) == 429
    if not items and rate_limited:
        raise err("pinterest_rate_limited", RATE_LIMIT_MESSAGE, 429)
    if not items:
        raise err(
            "pinterest_empty_or_private",
            "Не удалось получить пины — проверьте, что доска публичная (не секретная) и ссылка верная",
            422,
        )
    return (title[:200] or fallback_title), desc[:400], items


def sync_public_board_link(
    db: Session,
    user_id: Any,
    link: PinterestBoardLink,
    *,
    limit: int = 25,
) -> dict[str, Any]:
    col = db.get(Collection, link.collection_id)
    if not col or col.user_id != user_id:
        raise err("not_found", "Подборка не найдена", 404)
    check_quota(user_id)
    try:
        _, _, pins = fetch_public_board_pins(link.board_url, whole_for=link.id)
    except ApiError as exc:
        link.last_error = exc.message[:240]
        link.updated_at = datetime.now(UTC)
        db.commit()
        raise

    synced_ids = set(
        db.execute(
            select(PinterestSyncedPin.pin_id).where(PinterestSyncedPin.link_id == link.id)
        ).scalars().all()
    )
    existing_urls = set(
        db.execute(
            select(CollectionItem.url).where(
                CollectionItem.collection_id == col.id,
                CollectionItem.url != "",
            )
        ).scalars().all()
    )
    max_order = int(
        db.execute(
            select(func.coalesce(func.max(CollectionItem.sort_order), -1)).where(
                CollectionItem.collection_id == col.id
            )
        ).scalar_one()
    )

    added = 0
    skipped = 0
    has_more = False

    def keys(pin: dict[str, Any]) -> set[str]:
        return {str(pin["pin_id"]), str(pin.get("legacy_pin_id") or pin["pin_id"])}

    def remember(pin_keys: set[str], **extra: Any) -> None:
        for key in pin_keys - synced_ids:
            db.add(PinterestSyncedPin(user_id=user_id, link_id=link.id, pin_id=key, **extra))
        synced_ids.update(pin_keys)

    last_known = max((idx for idx, pin in enumerate(pins) if keys(pin) & synced_ids), default=-1)
    newer: list[CollectionItem] = []
    for idx, pin in enumerate(pins):
        pin_id = str(pin["pin_id"])
        pin_keys = keys(pin)
        pin_url = str(pin.get("pin_url") or "")
        is_numeric_pin = pin_id.isdigit()
        if pin_keys & synced_ids:
            # Дата привязки, а не сегодняшняя: по дате последнего пина решаем, как часто сверять доску
            remember(pin_keys, created_at=link.created_at)
            skipped += 1
            continue
        if is_numeric_pin and pin_url and pin_url in existing_urls:
            remember(pin_keys)
            skipped += 1
            continue
        if added >= limit or media_full(user_id):
            has_more = True
            break
        candidates = pin.get("candidates") or []
        if not candidates:
            remember(pin_keys)
            skipped += 1
            continue
        try:
            raw_bytes, filename = download_pinimg_image(candidates)
            asset = process_upload(user_id, raw_bytes, filename, owner_type="collection", owner_id=col.id)
        except ApiError as exc:
            if exc.code == "invalid_image_url":
                remember(pin_keys)
            else:
                logger.warning("Pinterest pin %s skipped: %s", pin_id, exc.message)
            skipped += 1
            continue
        db.add(asset)
        db.flush()
        max_order += 1
        item = CollectionItem(
            user_id=user_id,
            collection_id=col.id,
            kind="media",
            media_id=asset.id,
            url=pin_url[:500],
            title=str(pin.get("title") or "")[:200],
            sort_order=max_order,
        )
        db.add(item)
        if idx < last_known:
            newer.append(item)
        remember(pin_keys)
        if pin_url:
            existing_urls.add(pin_url)
        if not col.cover_media_id:
            col.cover_media_id = asset.id
        added += 1
        if added >= limit and idx < len(pins) - 1:
            has_more = True
            break

    _put_first(db, col, newer)
    if has_more:
        _whole_board_seen.pop(link.id, None)  # остаток доберём следующей сверкой
    now = datetime.now(UTC)
    link.last_synced_at = now
    link.last_sync_count = added
    link.last_error = ""
    link.updated_at = now
    db.commit()
    return {
        "link_id": str(link.id),
        "collection_id": str(link.collection_id),
        "added": added,
        "skipped": skipped,
        "has_more": has_more,
        "last_synced_at": now.isoformat(),
    }
