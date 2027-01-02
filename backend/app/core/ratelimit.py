"""Лимиты попыток: вход, регистрация, сброс пароля."""
import time
from ipaddress import ip_address, ip_network
from threading import Lock

from fastapi import Request

from app.core.errors import err

# ponytail: счётчики в памяти, процесс один. Перезапуск их обнуляет; для нескольких процессов нужна таблица или Redis.
_hits: dict[str, list[float]] = {}  # ключ -> когда истекает каждая попытка
_lock = Lock()
_MAX_KEYS = 10_000


def client_ip(request: Request) -> str:
    """X-Real-IP всегда ставит наш nginx, подделать его снаружи нельзя. IPv6 считаем по /64: это одна сеть одного абонента."""
    raw = request.headers.get("x-real-ip") or (request.client.host if request.client else "?")
    try:
        ip = ip_address(raw)
    except ValueError:
        return raw
    return str(ip_network(f"{ip}/64", strict=False)) if ip.version == 6 else raw


def allow(key: str, limit: int, seconds: int) -> bool:
    """Занимает попытку до проверки пароля, чтобы пачка параллельных запросов не проскочила мимо лимита."""
    now = time.monotonic()
    with _lock:
        if len(_hits) >= _MAX_KEYS:
            for k in [k for k, v in _hits.items() if v[-1] <= now]:
                del _hits[k]
        live = [t for t in _hits.get(key, ()) if t > now]
        if len(live) >= limit:
            return False
        _hits[key] = [*live, now + seconds]
        return True


def limit(key: str, count: int, seconds: int) -> None:
    if not allow(key, count, seconds):
        raise err("too_many_attempts", "Слишком много попыток. Попробуйте позже", 429)


def forgive(key: str) -> None:
    with _lock:
        _hits.pop(key, None)


def allow_login(ip: str, ident: str) -> bool:
    return allow(f"login:{ip}:{ident.strip().lower()}", 10, 300) and allow(f"login:{ip}", 50, 900)


def login_ok(ip: str, ident: str) -> None:
    """Удачный вход не считается. Общий счётчик адреса не обнуляем, иначе свой аккаунт сбрасывал бы перебор чужих."""
    forgive(f"login:{ip}:{ident.strip().lower()}")
    with _lock:
        if hits := _hits.get(f"login:{ip}"):
            hits.pop()
            if not hits:
                del _hits[f"login:{ip}"]
