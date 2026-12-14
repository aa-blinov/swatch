# Компонентная база

Единый набор примитивов интерфейса. Новые экраны собираются из них, а не из
«голых» `button` и `div` с длинными списками классов.

## Токены

| Что | Где | Значения |
|---|---|---|
| Цвета | `frontend/src/styles/index.css`, `lib/dynamic-color.ts` | роли MD3: `primary`, `primary-container`, `tertiary-container`, `surface`, `surface-container`, `on-*`, `outline`, `error` |
| Формы (shape) | `@theme` в `index.css` | `rounded-xs` 4, `rounded-sm` 8, `rounded-md` 12, `rounded-lg` 16, `rounded-xl` 28, `rounded-full` |
| Движение | `:root` в `index.css` | `--ease-out`, `--ease-in`, `--ease-emph`; классы `animate-sheet`, `animate-fade`, `animate-rise`, `animate-toast` и их `-out` |
| Отступы | `--spacing: 0.25rem` | шаг 4 dp |

### Кто какой формы

| Форма | Компоненты |
|---|---|
| `rounded-full` | кнопки, иконочные кнопки, поиск, переключатель, индикатор навигации, бейджи |
| `rounded-xl` (28) | шит, диалог |
| `rounded-lg` (16) | FAB |
| `rounded-md` (12) | карточки, мини-FAB, пустые состояния |
| `rounded-sm` (8) | чипы, плитки, строки списков |
| `rounded-xs` (4) | поля ввода |

## Примитивы (`frontend/src/components/ui.tsx`)

`PrimaryButton`, `GhostButton`, `Pill` (фильтр-чип), `FilterButton`, `Field`
+ `inputCls`, `Select`, `Sheet` + `SheetActions`, `ConfirmDialog`, `Lightbox`,
`EmptyState`, `ErrorState`, `SkeletonGrid`, `ImgWithFallback`/`PhotoFallback`,
`Logo`, `usePresence` (плавный уход оверлеев).

Правила:
- Действие экрана это `PrimaryButton`; вторичное `GhostButton`.
- Низ шита с кнопками всегда `SheetActions`, не самодельный `sticky`.
- Оверлеи монтируются через `usePresence`, чтобы уход был анимированным.
- Всё, что анимируется, имеет путь `prefers-reduced-motion` (только прозрачность).

## Состояния и поля

- Нажатие: MD3 ripple от точки касания (`src/lib/ripple.ts`, слои в `index.css`),
  hover-слой 8%. Работает на любом `button`, карточке `a.md3-card` и `[role=tab]`.
- Поле (`Field`): MD3 outlined, подпись сидит на верхней рамке.
- Иконочные кнопки 48 px это `IconButton`; переключатель сегментов это `Segmented`.

## Что остаётся нестандартным

Круглая кнопка таймера в нижней навигации выступает над панелью: это фича
продукта, не MD3. Остальные иконочные кнопки с особой геометрией (стрелки
просмотра фото, плавающие кнопки на карточках) собраны вручную.
