import uuid

from sqlalchemy.orm import Session

from app.database.models import Category, StorageLocation, UserSettings, WorkStage

DEFAULT_CATEGORIES = [
    ("Ткани", ["Натуральные", "Синтетические", "Шерсть", "Шёлк"]),
    ("Фурнитура", ["Застёжки", "Пуговицы", "Пряжки"]),
    ("Нитки", []),
    ("Подкладочные материалы", []),
    ("Прокладочные материалы", []),
    ("Декоративные материалы", []),
    ("Расходные материалы", []),
    ("Прочее", []),
]

DEFAULT_PROJECT_TYPES = [
    "Платье", "Юбка", "Брюки", "Рубашка", "Блузка", "Жакет", "Пальто", "Костюм", "Форма", "Шторы",
    "Ремонт", "Аксессуары", "Прочее",
]

DEFAULT_STAGES = [
    "Подготовка материалов", "Снятие мерок", "Построение выкройки", "Корректировка выкройки",
    "Раскрой", "Пошив", "Примерка", "Внесение изменений", "Влажно-тепловая обработка",
    "Финишная обработка", "Прочее",
]


def seed_user_defaults(db: Session, user_id: uuid.UUID) -> UserSettings:
    settings = UserSettings(user_id=user_id, project_types=list(DEFAULT_PROJECT_TYPES))
    db.add(settings)
    for i, (name, children) in enumerate(DEFAULT_CATEGORIES):
        parent = Category(user_id=user_id, name=name, sort_order=i)
        db.add(parent)
        db.flush()
        for j, child in enumerate(children):
            db.add(Category(user_id=user_id, name=child, parent_id=parent.id, sort_order=j))
    for i, name in enumerate(DEFAULT_STAGES):
        db.add(WorkStage(user_id=user_id, name=name, sort_order=i))
    db.add(StorageLocation(user_id=user_id, name="Полка"))
    db.add(StorageLocation(user_id=user_id, name="Шкаф"))
    db.flush()
    return settings
