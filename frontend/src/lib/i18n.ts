import i18n from "i18next";
import { initReactI18next } from "react-i18next";

import enFromRu from "./i18n-en.json";

const enCommon = {
  common: {
    close: "Close",
    cancel: "Cancel",
    save: "Save",
    delete: "Delete",
    add: "Add",
    create: "Create",
    edit: "Edit",
    loading: "Loading…",
    none: "None",
    notSpecified: "Not specified",
    noOptions: "No options",
    chooseValue: "Choose a value",
    closeNotification: "Dismiss notification",
    error: "Error",
    retry: "Retry",
    dragToClose: "Drag down to close",
  },
  nav: {
    materials: "Materials",
    collections: "Collections",
    projects: "Projects",
    profile: "Profile",
    add: "Add",
    homeAria: "Swatch — go to home",
    mainAria: "Main navigation",
    mainMobileAria: "Main mobile navigation",
  },
  login: {
    tagline: "Your sewing workshop",
    createOwner: "Create the owner",
    welcomeBack: "Welcome back",
    setupHint: "The app has no user yet. Create the single owner account — there is no public registration.",
    username: "Username",
    password: "Password",
    signIn: "Sign in",
    checking: "Checking…",
    error: "Sign-in failed",
    createAndSignIn: "Create and sign in",
  },
  timer: {
    pauseTitle: "Pause",
    resumeTitle: "Resume",
    stopSession: "Finish session",
    pauseTimer: "Pause timer",
    resumeTimer: "Resume timer",
    startTimer: "Start timer",
    activeLabel: "Active work session",
    project: "Project",
    projectAria: "Project for timer",
    stageAria: "Work stage",
    inWork: "in progress",
    startWork: "Start work",
    activeSessionFallback: "Work session",
    stageOptional: "Work stage (optional)",
    stageNone: "No stage",
    menuMaterial: "Material",
    menuProject: "Project",
    menuCollection: "Collection",
    workNoStage: "Working on the project",
    longRunning: "The timer has been running for {{hours}} h. Check that you did not forget to stop it.",
    offlineSuffix: "offline",
    sheetTitle: "Work timer",
    sheetHint: "Pick a project and a stage. During work you can pause with the central button at the bottom of the screen.",
    noActiveProjects: "No active projects yet — create one in the Projects section.",
    started: "Timer started: {{name}}",
    startFailed: "Could not start the timer",
    sessionFinished: "Work session finished",
    actionFailed: "Could not perform the timer action",
  },
  install: {
    title: "Install Swatch",
    androidText: "App on your home screen, works offline",
    iosText: "Tap",
    iosText2: "“Share”, then “Add to Home Screen”",
    install: "Install",
    dismiss: "Dismiss install hint",
  },
  lightbox: {
    viewPhoto: "View photo",
    closeView: "Close viewer",
    previous: "Previous photo",
    next: "Next photo",
  },
};

const ruCommon = {
  common: {
    close: "Закрыть",
    cancel: "Отмена",
    save: "Сохранить",
    delete: "Удалить",
    add: "Добавить",
    create: "Создать",
    edit: "Edit",
    loading: "Загрузка…",
    none: "Нет вариантов",
    notSpecified: "Не указано",
    noOptions: "Нет вариантов",
    chooseValue: "Выбрать значение",
    closeNotification: "Закрыть уведомление",
    error: "Ошибка",
    retry: "Повторить",
    dragToClose: "Потянуть вниз, чтобы закрыть",
  },
  nav: {
    materials: "Материалы",
    collections: "Подборки",
    projects: "Изделия",
    profile: "Профиль",
    add: "Добавить",
    homeAria: "Swatch — на главную",
    mainAria: "Основная",
    mainMobileAria: "Основная мобильная",
  },
  login: {
    tagline: "Ваша швейная мастерская",
    createOwner: "Создайте владельца",
    welcomeBack: "С возвращением",
    setupHint: "В приложении пока нет пользователя. Создайте единственный аккаунт владельца — публичной регистрации нет.",
    username: "Логин",
    password: "Пароль",
    signIn: "Войти",
    checking: "Проверяем…",
    error: "Ошибка входа",
    createAndSignIn: "Создать и войти",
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
    projectAria: "Изделие для таймера",
    stageAria: "Этап работы",
    inWork: "в работе",
    startWork: "Начать работу",
    activeSessionFallback: "Рабочая сессия",
    stageOptional: "Этап работы (необязательно)",
    stageNone: "Без этапа",
    menuMaterial: "Материал",
    menuProject: "Изделие",
    menuCollection: "Подборку",
    workNoStage: "Работа над изделием",
    longRunning: "Таймер работает уже {{hours}} ч. Проверьте, не забыли ли вы его остановить.",
    offlineSuffix: "офлайн",
    sheetTitle: "Таймер работы",
    sheetHint: "Выберите изделие и этап. Во время работы таймер можно ставить на паузу центральной кнопкой внизу экрана.",
    noActiveProjects: "Активных изделий нет — сначала создайте изделие в разделе «Изделия».",
    started: "Таймер запущен: {{name}}",
    startFailed: "Не удалось запустить таймер",
    sessionFinished: "Рабочая сессия завершена",
    actionFailed: "Не удалось выполнить действие таймера",
  },
  install: {
    title: "Установить Swatch",
    androidText: "Приложение на домашнем экране и работает офлайн",
    iosText: "Нажмите",
    iosText2: "«Поделиться», затем «На экран „Домой“»",
    install: "Установить",
    dismiss: "Закрыть подсказку установки",
  },
  lightbox: {
    viewPhoto: "Просмотр фотографии",
    closeView: "Закрыть просмотр",
    previous: "Предыдущее фото",
    next: "Следующее фото",
  },
};

// __MORE_RESOURCES__

const enExtra = {
  units: { m: "m", cm: "cm", pcs: "pcs", g: "g", kg: "kg", spool: "spool", pack: "pack" },
  statuses: {
    idea: "Idea", planned: "Planned", waiting_materials: "Waiting for materials",
    in_progress: "In progress", paused: "Paused", completed: "Completed",
    archived: "Archived", cancelled: "Cancelled",
  },
  materialTypes: {
    fabric: "Fabric", accessory: "Notions", thread: "Thread", lining: "Lining",
    interfacing: "Interfacing", decorative: "Decorative", consumable: "Consumable", other: "Other",
  },
  format: {
    priceUnknown: "price not specified",
    hoursMin: "{{h}} h {{m}} min",
    minutes: "{{m}} min",
    seconds: "{{s}} s",
  },
  settings: {
    language: "Interface language",
  },
  onboarding: {
    title: "Let's start with the basics",
    subtitle: "Five short steps — and your workshop is ready. You can reopen this guide anytime in Profile → Settings.",
    step1Title: "Add your first fabric",
    step1Text: "Photo, metres, width and price per metre — a minute in the quick form.",
    step2Title: "Fill in the fabric details",
    step2Text: "Composition, density and care notes live in the material card.",
    step3Title: "Collect a moodboard",
    step3Text: "Fabrics, references and photos for a future project in one place.",
    step4Title: "Create your first project",
    step4Text: "Pick materials, enter the planned metres — the cost estimate appears right away.",
    step5Title: "Sew with the timer",
    step5Text: "The central button at the bottom starts and pauses time tracking from any screen.",
    skip: "Skip",
    done: "Got it",
    showAgain: "Show the guide again",
    firstAddSlice: "Add fabric first",
  },
};

const ruExtra = {
  units: { m: "м", cm: "см", pcs: "шт.", g: "г", kg: "кг", spool: "катушка", pack: "упаковка" },
  statuses: {
    idea: "Идея", planned: "Планируется", waiting_materials: "Ожидает материалы",
    in_progress: "В работе", paused: "Приостановлено", completed: "Завершено",
    archived: "Архивировано", cancelled: "Отменено",
  },
  materialTypes: {
    fabric: "Ткань", accessory: "Фурнитура", thread: "Нитки", lining: "Подкладочная",
    interfacing: "Прокладочная", decorative: "Декоративная", consumable: "Расходная", other: "Прочее",
  },
  format: {
    priceUnknown: "цена не указана",
    hoursMin: "{{h}} ч {{m}} мин",
    minutes: "{{m}} мин",
    seconds: "{{s}} сек",
  },
  settings: {
    language: "Язык интерфейса",
  },
  onboarding: {
    title: "Начнём с основ",
    subtitle: "Пять коротких шагов — и ваша мастерская готова. Гид можно открыть снова в Профиль → Настройки.",
    step1Title: "Добавьте первую ткань",
    step1Text: "Фото, метраж, ширина и цена за метр — быстрая форма на минуту.",
    step2Title: "Заполните параметры ткани",
    step2Text: "Состав, плотность и рекомендации по уходу лежат в карточке материала.",
    step3Title: "Соберите подборку",
    step3Text: "Ткани, референсы и фото для будущего проекта в одном месте.",
    step4Title: "Создайте первое изделие",
    step4Text: "Выберите материалы, введите плановый метраж — предварительная себестоимость появится сразу.",
    step5Title: "Шейте с таймером",
    step5Text: "Центральная кнопка внизу экрана запускает и ставит учёт времени на паузу с любого экрана.",
    skip: "Пропустить",
    done: "Понятно",
    showAgain: "Показать обучение снова",
    firstAddSlice: "Сначала добавить ткань",
  },
};

function flatten(obj: Record<string, any>, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object") Object.assign(out, flatten(v, key));
    else out[key] = String(v);
  }
  return out;
}

const en = { ...flatten(enCommon), ...flatten(enExtra), ...(enFromRu as Record<string, string>) };
const ru = { ...flatten(ruCommon), ...flatten(ruExtra) };

const stored = (() => {
  try { return localStorage.getItem("swatch-language"); } catch { return null; }
})();
const initialLng = stored || (navigator.language || "").toLowerCase().startsWith("ru") ? (stored || "ru") : "en";

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ru: { translation: ru } },
  lng: stored || ((navigator.language || "").toLowerCase().startsWith("ru") ? "ru" : "en"),
  fallbackLng: "ru",
  keySeparator: false,
  nsSeparator: false,
  interpolation: { escapeValue: false },
});

export function changeLanguage(lng: string) {
  try { localStorage.setItem("swatch-language", lng); } catch { /* noop */ }
  void i18n.changeLanguage(lng);
}
export { initialLng };
export default i18n;
