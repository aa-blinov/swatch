"""Создание владельца: python -m app.cli create-owner --username NAME --password-stdin"""
import argparse
import getpass
import sys

from sqlalchemy import select

from app.core.security import hash_password
from app.database.models import Base, User
from app.database.seed import seed_user_defaults
from app.database.session import SessionLocal, engine


def main() -> int:
    parser = argparse.ArgumentParser(prog="swatch")
    sub = parser.add_subparsers(dest="cmd", required=True)
    create = sub.add_parser("create-owner")
    create.add_argument("--username", required=True)
    create.add_argument("--password-stdin", action="store_true")
    demo = sub.add_parser("seed-demo")
    demo.add_argument("--username", required=True)
    args = parser.parse_args()
    if args.cmd == "seed-demo":
        from decimal import Decimal

        from app.database.models import Material
        from app.services import inventory as inv
        from app.services.projects import complete_project
        from app.services.timer import manual_session

        Base.metadata.create_all(bind=engine)
        with SessionLocal() as db:
            user = db.execute(select(User).where(User.username == args.username)).scalar_one_or_none()
            if not user:
                print("Сначала создайте владельца: create-owner", file=sys.stderr)
                return 1
            material = Material(user_id=user.id, name="Лён шалфейный (демо)", base_unit="m",
                                material_type="fabric", width_mm=1500, composition="100% лён")
            db.add(material)
            db.flush()
            inv.receive_batch(db, user_id=user.id, material=material, qty=Decimal(5), unit="m",
                              unit_cost=Decimal(3500),
                              cuts=[{"length_mm": 5000, "width_mm": 1500}])
            from app.database.models import Project

            project = Project(user_id=user.id, name="Летнее платье (демо)", status="idea")
            db.add(project)
            db.flush()
            manual_session(db, user_id=user.id, project=project, duration_seconds=3600 * 2)
            complete_project(db, user_id=user.id, project=project, consumptions=[{
                "material_id": str(material.id), "actual_qty": "2.2", "unit": "m",
                "idempotency_key": "demo-complete"}])
            db.commit()
        print("Демо-данные созданы: ткань 5 м, платье завершено с расходом 2,2 м")
        return 0
    if args.cmd == "create-owner":
        Base.metadata.create_all(bind=engine)
        password = sys.stdin.read().strip() if args.password_stdin else getpass.getpass("Пароль: ")
        if len(password) < 8:
            print("Пароль должен содержать не менее 8 символов", file=sys.stderr)
            return 2
        with SessionLocal() as db:
            if db.execute(select(User).where(User.username == args.username)).scalar_one_or_none():
                print("Пользователь уже существует", file=sys.stderr)
                return 1
            user = User(username=args.username, password_hash=hash_password(password))
            db.add(user)
            db.flush()
            seed_user_defaults(db, user.id)
            db.commit()
        print(f"Владелец «{args.username}» создан")
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
