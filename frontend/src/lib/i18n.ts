import { useSyncExternalStore } from "react";

const ruCommon = {
  common: {
    close: "Закрыть",
    cancel: "Отмена",
    save: "Сохранить",
    delete: "Удалить",
    add: "Добавить",
    create: "Создать",
    edit: "Изменить",
    loading: "Загрузка…",
    none: "Нет вариантов",
    notSpecified: "Не указано",
    noOptions: "Нет вариантов",
    chooseValue: "Выбрать значение",
    closeNotification: "Закрыть уведомление",
    error: "Ошибка",
    retry: "Повторить",
    back: "Назад",
    more: "Ещё действия",
  },
  brand: { name: "Лапка" },
  nav: {
    materials: "Материалы",
    collections: "Идеи",
    projects: "Изделия",
    profile: "Профиль",
    add: "Добавить",
    timer: "Таймер",
    mainAria: "Основная навигация",
    mainMobileAria: "Нижняя навигация",
  },
  login: {
    createOwner: "Создайте свой вход",
    welcomeBack: "С возвращением",
    setupHint: "Первый запуск: придумайте логин и пароль.",
    username: "Логин",
    password: "Пароль",
    confirmPassword: "Повторите пароль",
    passwordMin: "Минимум 8 символов",
    passwordMismatch: "Пароли не совпадают",
    signIn: "Войти",
    checking: "Проверка…",
    error: "Неверный логин или пароль",
    showPassword: "Показать пароль",
    hidePassword: "Скрыть пароль",
    createAndSignIn: "Создать и войти",
    tabLogin: "Вход",
    tabRegister: "Регистрация",
    registerTitle: "Новый аккаунт",
    registerSubmit: "Создать аккаунт",
    displayNameOptional: "Имя (необязательно)",
    emailOptional: "Email (необязательно)",
    forgotPassword: "Забыли пароль?",
    resetTitle: "Сброс пароля",
    resetConfirmTitle: "Новый пароль",
    resetIdentifier: "Email или логин",
    resetIdentifierRequired: "Укажите email или логин",
    resetToken: "Код сброса",
    resetTokenRequired: "Введите код сброса из письма",
    resetSend: "Отправить код",
    resetConfirmSubmit: "Сохранить пароль",
    resetSent: "Если аккаунт с таким email существует, код сброса отправлен.",
    resetSmtpUnavailable: "Сброс по почте недоступен (SMTP не настроен).",
    haveResetCode: "У меня есть код",
    backToLogin: "Назад ко входу",
  },
  queue: {
    title: "Очередь синхронизации",
    subtitle: "Изменения без сети отправляются по порядку при появлении соединения.",
    empty: "Очередь пуста",
    pendingChip: "В очереди: {{count}}",
    conflictChip: "Конфликт: {{count}}",
    statusPending: "Ожидает",
    statusConflict: "Конфликт",
    retryNow: "Повторить сейчас",
    syncing: "Синхронизация…",
    syncedToast: "Синхронизировано изменений: {{count}}",
    conflictsToast: "Конфликты синхронизации: {{count}}",
    savedOffline: "Сохранено в очередь (отправится при появлении сети)",
    savedPhotoSkipped: "Сохранено в очередь без фото (добавьте фото при сети)",
    addMaterial: "Добавить материал: {{name}}",
    addBatch: "Добавить партию: {{name}}",
    adjustStock: "Корректировка: {{name}}",
    updatePlan: "План: {{name}}",
    reserve: "Отложить: {{name}}",
    consume: "Расход: {{name}}",
    orderPayment: "Оплата заказа: {{name}}",
    buyMaterial: "Покупка: {{name}}",
    addShopping: "В список покупок: {{name}}",
  },
  timer: {
    pauseTitle: "Пауза",
    resumeTitle: "Продолжить",
    stopSession: "Завершить сессию",
    pauseTimer: "Пауза таймера",
    resumeTimer: "Продолжить таймер",
    startTimer: "Запустить таймер",
    activeLabel: "Активная сессия таймера",
    project: "Изделие",
    stageOptional: "Этап работы (необязательно)",
    stageNone: "Без этапа",
    inWork: "в работе",
    startWork: "Начать работу",
    activeSessionFallback: "Рабочая сессия",
    menuMaterial: "Материал",
    menuOrder: "Заказ",
    menuProject: "Изделие",
    menuCollection: "Идея",
    workNoStage: "Работа над изделием",
    longRunning: "Таймер идёт уже {{hours}} ч. Не забыли его остановить?",
    offlineSuffix: "сохранено офлайн",
    sheetTitle: "Таймер работы",
    sheetHint: "Выберите изделие и этап. Паузу можно ставить кнопкой «Таймер» в любой момент.",
    noActiveProjects: "Активных изделий нет — сначала создайте изделие.",
    started: "Таймер запущен: {{name}}",
    savedOffline: "Действие сохранено офлайн и отправится при появлении сети",
    startFailed: "Не удалось запустить таймер",
    sessionFinished: "Рабочая сессия завершена",
    actionFailed: "Не удалось выполнить действие таймера",
  },
  install: {
    title: "Установить Лапку",
    androidText: "Значок на экране телефона, работает и без интернета",
    iosText: "Нажмите «Поделиться», затем «На экран „Домой“»",
    install: "Установить",
    dismiss: "Закрыть подсказку установки",
  },
  lightbox: {
    viewPhoto: "Просмотр фото",
    closeView: "Закрыть просмотр",
    previous: "Предыдущее фото",
    zoomIn: "Увеличить",
    zoomOut: "Уменьшить",
    next: "Следующее фото",
  },
};

const ruExtra = {
  units: { m: "м", cm: "см", pcs: "шт.", g: "г", kg: "кг", spool: "катушка", pack: "упаковка" },
  statuses: {
    idea: "Идея", planned: "Планируется", waiting_materials: "Ожидает материалы",
    in_progress: "В работе", paused: "Пауза", completed: "Завершено",
    archived: "В архиве", cancelled: "Отменено",
  },
  materialTypes: {
    fabric: "Ткань", accessory: "Фурнитура", thread: "Нитки", lining: "Подкладка",
    interfacing: "Прокладочная", decorative: "Декор", consumable: "Расходник", other: "Прочее",
  },
  format: {
    priceUnknown: "цена не указана",
    hours: "{{h}}\u00A0ч",
    hoursMin: "{{h}}\u00A0ч {{m}}\u00A0мин",
    minutes: "{{m}}\u00A0мин",
    seconds: "{{s}}\u00A0сек",
  },
  settings: {
    language: "Язык интерфейса",
    email: "Email",
    securityTitle: "Безопасность и пароль",
    currentPassword: "Текущий пароль",
    newPassword: "Новый пароль",
    confirmNewPassword: "Повторите новый пароль",
    changePassword: "Сменить пароль",
    passwordChanged: "Пароль обновлён",
    autoBackupAt: "Автокопия включена: данные и фото сохраняются каждый день ({{date}})",
    autoBackupWithS3At: "Автокопия включена: данные и фото сохраняются каждый день ({{date}})",
    autoBackupPending: "Автокопия на сервере: включена (база и фото, раз в сутки) — первой копии ещё нет, запустится по расписанию",
    autoBackupDisabled: "Автокопия на сервере не подключена — сохраняйте копию (база и фото) кнопкой ниже",
    autoBackupNone: "ещё не создавалась",
    storagePlain: "записи и фото хранятся на сервере мастерской; полную копию можно скачать одной кнопкой.",
    storagePlainPostgres: "записи и фото хранятся на сервере мастерской; полную копию можно скачать одной кнопкой.",
    offlineQueueDesc: "просмотр, таймер, оплаты заказов, покупки, откладывание и списание материалов сохраняются в очередь.",
    storageTechLive: "Движок: {{engine}}, медиа: {{media}} (фото до 1920 px WebP), копий на сервере: {{count}}, последняя автокопия: {{last}}.",
  },
  orderStatuses: {
    new: "Новый", confirmed: "Подтверждён", waiting_materials: "Ожидает материалы",
    in_work: "В работе", ready: "Готов", issued: "Выдан", cancelled: "Отменён",
  },
  orders: {
    title: "Заказы",
    subtitle: "Клиенты, сроки, оплаты и прибыль",
    newOrder: "Новый заказ",
    editOrder: "Заказ клиента",
    client: "Клиент",
    contact: "Телефон или мессенджер",
    whatToSew: "Что шьём",
    projects: "Изделия заказа",
    currentNow: "Текущее",
    makeCurrent: "В работу",
    createAnotherProject: "Ещё изделие",
    selectProjectsHint: "Отметьте все изделия этого заказа и выберите текущее.",
    noProjectsAvailable: "Изделий пока нет. После сохранения добавьте их из карточки заказа.",
    currentChanged: "Текущее изделие переключено",
    createProject: "Создать изделие",
    deadline: "Срок",
    status: "Статус",
    loadFailed: "Не удалось загрузить заказы",
    priceLabel: "Цена заказа",
    prepaymentLabel: "Оплачено",
    notes: "Заметки",
    balanceDue: "Остаток к оплате",
    profitPlanned: "Прибыль по плану",
    profitPlannedNoHours: "Прибыль по плану, без будущих часов",
    profitSnapshot: "Прибыль по факту",
    profitUnknown: "Добавьте материалы, чтобы посчитать прибыль",
    markPaid: "Оплачен остаток: {{sum}}",
    paidToast: "Оплата отмечена",
    plannedCost: "Себестоимость по плану",
    actualCost: "Себестоимость по факту",
    unknownCosts: "Есть позиции без цены",
    save: "Сохранить заказ",
    create: "Создать заказ",
    archive: "Архивировать",
    restore: "Восстановить из архива",
    archived: "Заказ в архиве",
    restored: "Заказ восстановлен из архива",
    saved: "Заказ сохранён",
    emptyTitle: "Заказов пока нет",
    emptyText: "Добавьте первого клиента, срок, цену и предоплату.",
    search: "Имя, телефон или заметка",
    archiveFilter: "Архив",
    clientRequired: "Укажите имя клиента",
    badMoney: "Введите число не меньше нуля",
    prepayTooBig: "Предоплата больше цены заказа",
    overdue: "Просрочен",
    dueSoon: "Скоро срок",
    partialPay: "Доплата",
    partialAmount: "Сумма",
    recordPay: "Записать",
    partialTooBig: "Сумма больше остатка",
    createProjectTitle: "Новое изделие для заказа",
    createProjectForClient: "Клиент: {{name}}. Изделие привяжется и станет текущим.",
    createAndOpen: "Создать и открыть",
    projectLinked: "Изделие создано и связано с заказом",
    edit: "Изменить",
    sortDeadline: "По сроку",
  },
  onboarding: {
    title: "Добро пожаловать в Лапку",
    subtitle: "Короткая настройка — займёт меньше минуты.",
    step1Title: "Расскажите о себе",
    step1Hint: "Валюту и ставку можно в любой момент изменить в настройках.",
    nameLabel: "Как называть вашу мастерскую?",
    namePlaceholder: "Например, Мастерская Анны",
    currencyLabel: "Основная валюта",
    rateLabel: "Почасовая ставка (необязательно)",
    rateHint: "Нужно, чтобы автоматически считать стоимость вашей работы в изделиях. Можно указать позже.",
    step2Title: "Как вы шьёте?",
    step2Hint: "От этого зависит, показывать ли раздел «Заказы» в главном меню.",
    modeSelf: "Для себя и близких",
    modeSelfDesc: "Ткани, идеи, выкройки, изделия и учёт времени — без клиентов и долгов.",
    modeOrders: "На заказ",
    modeOrdersDesc: "Клиенты, мерки, сроки, предоплаты и прибыль по каждому заказу.",
    modeBoth: "Для себя и на заказ",
    modeBothDesc: "Всё вместе: личный гардероб и заказы клиентов.",
    step3Title: "С чего начнём?",
    step3Hint: "Не обязательно вносить весь шкаф сразу — начните с одной ткани или посмотрите готовый пример.",
    sampleTitle: "Посмотреть на готовом примере",
    sampleText: "Добавим учебную ткань, платье в работе, идею и выкройку — увидите, как считается себестоимость. Пример удаляется одной кнопкой.",
    ctaMaterial: "Добавить первую ткань",
    ctaDemo: "Открыть учебный пример",
    skipAndLook: "Пропустить и осмотреться",
    back: "Назад",
    skip: "Пропустить",
    next: "Далее",
    stepOf: "{{current}} из {{total}}",
    done: "Готово",
    stepDone: "Готово",
    showAgain: "Показать быстрый старт",
    demoBanner: "Открыт учебный пример",
    demoOpenProject: "Открыть платье",
    demoRemove: "Убрать пример",
    demoLoaded: "Учебный пример добавлен",
    demoRemoved: "Учебный пример убран",
    checklistTitle: "Первые шаги",
    checklistDismiss: "Скрыть подсказку",
    checkMaterial: "Добавить первую ткань",
    checkRate: "Указать почасовую ставку",
    checkIdea: "Сохранить идею или Pinterest",
    checkProject: "Создать первое изделие",
  },
  mcp: {
    intro: "Подключите ИИ-помощника (Claude, Cursor и другие MCP-клиенты), чтобы через чат вести ткани, изделия, таймер, заказы, идеи и покупки.",
    tabClaude: "Claude (веб, телефон)",
    tabAdvanced: "Claude Code и другие",
    oauthNoTokenNote: "Токен создавать не нужно — вход идёт по вашему логину и паролю от Лапки.",
    serverUrlLabel: "Адрес MCP-сервера",
    step1Title: "Скопируйте адрес сервера",
    step2Title: "Добавьте коннектор в Claude",
    step2Body: "Откройте Claude.ai, Claude Desktop или приложение на телефоне → Настройки → Connectors → Add custom connector. Вставьте адрес выше, а поля Client ID и Client Secret оставьте пустыми.",
    step3Title: "Подтвердите вход",
    step3Body: "Нажмите Connect — откроется страница Лапки. Войдите своим логином и паролем и подтвердите доступ.",
    tryTitle: "Как проверить, что работает",
    tryPromptDisplay: "«Покажи мои ткани и активные изделия в Лапке»",
    tryPromptCopy: "Покажи мои ткани и активные изделия в Лапке",
    claudeCodeTitle: "Claude Code (терминал)",
    claudeCodeHint: "Выполните в терминале — вход через браузер (OAuth) откроется автоматически:",
    copy: "Скопировать",
    copied: "Скопировано",
    copyFailed: "Не удалось скопировать",
    personalTokenTitle: "Личный API-токен",
    personalTokenHint: "Нужен только если клиент не поддерживает вход через браузер (OAuth) — например, для Cursor, Codex, JSON-конфига или скриптов.",
    tokenNameLabel: "Название токена",
    createToken: "Создать токен",
    tokenCreated: "Токен создан",
    tokenRevoked: "Доступ отозван",
    copyNowTitle: "Скопируйте токен сейчас",
    copyNowNote: "В целях безопасности токен показывается только один раз. Ниже готовы токен, команда для терминала и JSON-конфиг.",
    snippetToken: "Токен",
    snippetCli: "Команда для Claude Code с токеном",
    snippetJson: "JSON-конфиг (Cursor, Claude Desktop и др.)",
    activeConnectionsTitle: "Активные подключения",
    noTokens: "Активных подключений и токенов пока нет",
    kindToken: "Токен",
    createdAt: "создан",
    lastUsedAt: "использован",
    revoke: "Отозвать",
    revokeConfirmTitle: "Отозвать доступ MCP?",
    revokeConfirmText: "Подключение «{{name}}» сразу потеряет доступ к вашей мастерской.",
  },
};

function flatten(obj: Record<string, unknown>, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object") Object.assign(out, flatten(v as Record<string, unknown>, key));
    else out[key] = String(v);
  }
  return out;
}

const ru: Record<string, string> = { ...flatten(ruCommon), ...flatten(ruExtra) };
export const ruDict: Readonly<Record<string, string>> = ru;
let enDict: Record<string, string> | null = null;
let enPromise: Promise<void> | null = null;
let version = 0;
const listeners = new Set<() => void>();

function notify() {
  version += 1;
  for (const fn of listeners) fn();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return version;
}

const stored = (() => {
  try {
    return localStorage.getItem("swatch-language");
  } catch {
    return null;
  }
})();

let currentLng: "ru" | "en" =
  stored === "en" || stored === "ru"
    ? stored
    : (navigator.language || "").toLowerCase().startsWith("ru")
      ? "ru"
      : "en";

document.documentElement.lang = currentLng;

function translate(key: string, params?: Record<string, unknown>): string {
  const raw = currentLng === "en" && enDict ? enDict[key] ?? ru[key] ?? key : ru[key] ?? key;
  if (!params) return raw;
  return raw.replace(/\{\{(\w+)\}\}/g, (_, k: string) =>
    params[k] != null ? String(params[k]) : "",
  );
}

/** Ответы сервера, где внутри подставлено значение: в словаре лежат шаблоном. */
const SERVER_TEMPLATES = [
  "Не найдено: {{a}}",
  "Единица «{{a}}» не подходит: материал учитывается в «{{b}}»",
  "Заказ №{{a}} ещё не готов",
  "Из статуса «{{a}}» нельзя перейти в «{{b}}»",
  "Не удалось отправить письмо: {{a}}",
  "Не удалось скачать изображение пина ({{a}})",
  "Не хватает остатка: доступно {{a}}",
  "Не хватает свободного остатка: доступно {{a}}",
  "Недопустимый статус отреза: {{a}}",
  "Неизвестный статус заказа: {{a}}",
  "Неизвестный статус изделия: {{a}}",
  "Неизвестный тип записи: {{a}}",
  "Уже отмечена выплата: {{a}}. Сначала отмените её в «Сдельной оплате»",
  "Формат {{a}} не поддерживается",
  "Проверьте введённые данные: {{a}}",
].map((key) => ({
  key,
  re: new RegExp(`^${key.replace(/[.()]/g, "\\$&").replace(/\{\{(\w)\}\}/g, "(?<$1>.+)")}$`, "s"),
}));

export function translateServer(message: string): string {
  if (currentLng === "en" && enDict && !(message in enDict)) {
    for (const { key, re } of SERVER_TEMPLATES) {
      const m = re.exec(message);
      if (m) return translate(key, m.groups);
    }
  }
  return translate(message);
}

async function ensureEnglishLoaded(): Promise<void> {
  if (enDict) return;
  if (!enPromise) {
    enPromise = import("./i18n-en.json").then((mod) => {
      enDict = mod.default as Record<string, string>;
    });
  }
  await enPromise;
}

const i18n = {
  get language(): "ru" | "en" {
    return currentLng;
  },
  t: translate,
};

export function useTranslation() {
  useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return { t: translate, i18n };
}

export function changeLanguage(lng: string) {
  const next: "ru" | "en" = lng === "en" ? "en" : "ru";
  try {
    localStorage.setItem("swatch-language", next);
  } catch {
    /* noop */
  }
  currentLng = next;
  document.documentElement.lang = next;
  if (next === "en" && !enDict) {
    notify();
    void ensureEnglishLoaded().then(() => {
      if (currentLng === "en") notify();
    });
    return;
  }
  notify();
}

if (currentLng === "en") {
  void ensureEnglishLoaded().then(() => {
    if (currentLng === "en") notify();
  });
}

export default i18n;
