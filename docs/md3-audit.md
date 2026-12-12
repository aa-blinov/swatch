# Сопоставление UI с Material Design 3

Аудит по официальным спецификациям m3.material.io. Фирменный мир из ТЗ
(шалфей `#A8B5A2`, пудра `#D7B8A7`, Manrope + Cormorant, masonry) сохранён —
выравнивались размеры, состояния и паттерны, а не цвета/шрифты.

| Компонент / токен | MD3 | Swatch сейчас | Статус |
|---|---|---|---|
| Цвета | Роли primary/secondary/tertiary/surface/on-surface… | Токены ТЗ отображаются на роли: primary = ink (авто-инверсия в тёмной), secondary = sage, tertiary = powder, error = success-зелёный наоборот (`#527A64` — success из ТЗ) | Соответствует по структуре ролей; палитра — фирменная ТЗ |
| Типографика | Display/Headline/Title/Body/Label шкала | Cormorant ≈ display/headline, Manrope = title/body/label; body 16sp, label 14sp medium | Соответствует |
| Text field | Контейнер 56dp, target 56dp, padding 16dp | `inputCls` min-h-14 (56px), padding 16px | Соответствует |
| Buttons | Filled/Outlined 40dp, label large | Pill-кнопки min-h-12 (48 — тач-цель), label 14 semibold/medium, hover + press-состояния | Соответствует (выше минимума) |
| Filter chips | Target 48×48dp, gap 8dp; при нехватке места — горизонтальная прокрутка, иначе перенос | Пилюли min-h-12, gap 8px; на телефоне одна прокручиваемая строка, на десктопе — перенос | Соответствует |
| Navigation bar | 80dp, вертикальные пункты в compact, активный indicator-pill 64×32 за иконкой | Моб.: пункты min-h-20 (80px), indicator-пилюля sage за иконкой; десктоп: горизонтальные пункты в шапке | Соответствует |
| Tabs | Primary tabs: лейбл + индикатор-подчёркивание 3dp у активного | Разделы профиля — подчёркивающие вкладки с `role=tablist`; фильтры периода при этом остаются chips | Соответствует |
| FAB | Medium 56dp, форма 16dp (не круг), справа над nav bar | 56px, rounded-2xl (16px), правый нижний угол над навигацией | Соответствует |
| Bottom sheet | Модальный: scrim 32%, верхние углы 28dp, max-width 640dp, drag handle 32×4 в 48dp-зоне, закрытие свайпом вниз | Всё то же + тяга за ручку с закрытием (на мобильных; на десктопе — диалог по центру) | Соответствует |
| Snackbar | Внизу, inverse surface, с действием | Тосты внизу над навигацией, inverse surface (ink), без action | Соответствует (action не нужен текущим операциям) |
| Dialog/Popover (Select) | Меню: surface, углы 4dp…28dp по плотности | Кастомный Select: панель surface, радиус 16px, индикатор-галочка, клавиатура | Соответствует по паттерну; вместо нативного попапа |
| Cards | Filled/elevated, углы medium 12dp | Карточки 16–24px по ТЗ §3.4 (бриф главнее), elevation плоская без теней | Отклонение по ТЗ |
| Motion | Emphasized easing cubic-bezier(0.2,0,0,1), короткие длительности | Sheet/fade — emphasized, 200–250 мс | Соответствует |
| State layers | Hover 8%, focus 10%, pressed 12% | Hover-подложка на ghost/pill, видимый focus-outline, press-scale | Приближенно соответствует |
| Touch targets | Минимум 48dp | Основные действия min-h-12 (48px); иконки-кнопки 44–48px | Соответствует |
| Elevation | Тональные поверхности вместо теней | Плоские поверхности + граница; тень только у модальных шитов | Соответствует |
| Masonry-сетка | В MD3 отсутствует (есть staggered grid в expressive) | Pinterest-masonry по ТЗ §3.1 — фирменный приём продукта | Отклонение по ТЗ |

## Сознательные отклонения

- Палитра и шрифты — зафиксированы ТЗ §3.2–3.3, MD3 dynamic color не применяется.
- Радиусы карточек 16–24px и masonry — требования ТЗ, главнее MD3 medium shape.
- Тёмная тема — полноценная, с теми же ролями (primary инвертируется через ink-токен).
