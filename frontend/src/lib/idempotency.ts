const STORE = "swatch-idempotency";
// Дольше часа такое же нажатие уже скорее новая запись, а не повтор неудавшейся
const HOLD_MS = 60 * 60 * 1000;

type Held = Record<string, { key: string; at: number }>;
let memory: Held = {};

function read(): Held {
  try {
    memory = JSON.parse(localStorage.getItem(STORE) || "{}") as Held;
  } catch {
    /* хранилище недоступно: работаем из памяти */
  }
  return Object.fromEntries(Object.entries(memory).filter(([, v]) => Date.now() - v.at < HOLD_MS));
}

function write(held: Held) {
  memory = held;
  try {
    localStorage.setItem(STORE, JSON.stringify(held));
  } catch {
    /* noop */
  }
}

/** Возврат из корзины, отключение и синхронизацию повторять безопасно, а «вернул, удалил, вернул» не должно сойти за повтор. */
export const needsKey = (method: string, path: string) =>
  method === "POST" && !path.startsWith("/api/v1/auth/") && !/\/(restore|disconnect|sync)$/.test(path);

export const signature = (path: string, body: string | undefined) =>
  `${path} ${(body ?? "").replace(/"idempotency_key":"[^"]*"/, "")}`;

/** Ключ живёт, пока не пришёл ответ: повтор того же запроса уйдёт с тем же ключом, и сервер вернёт прежнюю запись. */
export function holdKey(sig: string): string {
  const held = read();
  held[sig] ??= { key: crypto.randomUUID(), at: Date.now() };
  write(held);
  return held[sig].key;
}

export function releaseKey(sig: string) {
  const held = read();
  delete held[sig];
  write(held);
}

export const clearKeys = () => write({});
