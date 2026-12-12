"""order projects: one order can contain several projects, one of them current

Revision ID: d91e4b7a2c3f
Revises: b7c1a2d3e4f5
Create Date: 2026-12-12 12:30:00.000000
"""
import uuid
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'd91e4b7a2c3f'
down_revision: Union[str, None] = 'b7c1a2d3e4f5'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table('order_projects',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('user_id', sa.Uuid(), nullable=False),
    sa.Column('order_id', sa.Uuid(), nullable=False),
    sa.Column('project_id', sa.Uuid(), nullable=False),
    sa.Column('sort_order', sa.Integer(), nullable=False),
    sa.Column('is_current', sa.Boolean(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(['order_id'], ['orders.id'], ),
    sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('order_id', 'project_id', name='uq_order_project_pair'),
    sa.UniqueConstraint('project_id', name='uq_order_project_single')
    )
    op.create_index(op.f('ix_order_projects_order_id'), 'order_projects', ['order_id'], unique=False)
    op.create_index(op.f('ix_order_projects_user_id'), 'order_projects', ['user_id'], unique=False)

    # Переносим существующие одиночные связи; связанное изделие становится текущим.
    bind = op.get_bind()
    rows = bind.execute(sa.text(
        "SELECT id, user_id, project_id FROM orders WHERE project_id IS NOT NULL")).fetchall()
    for order_id, user_id, project_id in rows:
        bind.execute(sa.text(
            "INSERT INTO order_projects (id, user_id, order_id, project_id, sort_order, is_current, created_at) "
            "VALUES (:id, :user_id, :order_id, :project_id, 0, :is_current, CURRENT_TIMESTAMP)"),
            {"id": uuid.uuid4(), "user_id": user_id, "order_id": order_id,
             "project_id": project_id, "is_current": True})

    if bind.dialect.name != "sqlite":
        op.drop_constraint('uq_order_project', 'orders', type_='unique')
    with op.batch_alter_table('orders') as batch_op:
        batch_op.drop_column('project_id')


def downgrade() -> None:
    with op.batch_alter_table('orders') as batch_op:
        batch_op.add_column(sa.Column('project_id', sa.Uuid(), nullable=True))
    bind = op.get_bind()
    rows = bind.execute(sa.text(
        "SELECT order_id, project_id FROM order_projects WHERE is_current = 1")).fetchall()
    for order_id, project_id in rows:
        bind.execute(sa.text("UPDATE orders SET project_id = :project_id WHERE id = :order_id"),
                     {"project_id": project_id, "order_id": order_id})
    bind.execute(sa.text(
        "UPDATE orders SET project_id = ("
        "SELECT project_id FROM order_projects "
        "WHERE order_projects.order_id = orders.id ORDER BY sort_order LIMIT 1) "
        "WHERE project_id IS NULL"))
    if bind.dialect.name != "sqlite":
        op.create_unique_constraint('uq_order_project', 'orders', ['project_id'])
    op.drop_index(op.f('ix_order_projects_user_id'), table_name='order_projects')
    op.drop_index(op.f('ix_order_projects_order_id'), table_name='order_projects')
    op.drop_table('order_projects')
