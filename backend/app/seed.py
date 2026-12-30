"""Optional, repeatable synthetic examples: python -m app.seed."""
from uuid import NAMESPACE_URL, uuid5

from .database import SessionLocal
from .models import Workspace, WORKSPACE_ID
from .projects import create_project
from .records import create_record
from .schemas import ProjectCreate, RecordCreate


def seed():
    with SessionLocal() as db:
        if not db.get(Workspace, WORKSPACE_ID):
            db.add(Workspace(id=WORKSPACE_ID, name="我的科研空间"))
            db.commit()
    examples = [
        ("可复用净水材料的筛选与验证", "探索材料在连续使用过程中的性能变化。", "找到在连续使用中保持稳定去除率的材料。", "第二轮照光 20 分钟后的去除率至少达到 90%。"),
        ("电极表面状态与催化选择性", "对比初次使用与预运行后的电极表现。", "研究电极使用历史与目标产物选择性的联系。", "相同条件下的选择性、稳定性及重复样片表现。"),
    ]
    for index, (name, description, goal, criteria) in enumerate(examples):
        with SessionLocal() as db:
            project = create_project(ProjectCreate(request_id=uuid5(NAMESPACE_URL, f"gewulab:seed:project:{index}"), name=name,
                                    description=description, goal=goal, criteria=criteria), db)
        with SessionLocal() as db:
            create_record(RecordCreate(request_id=uuid5(NAMESPACE_URL, f"gewulab:seed:record:{index}"),
                project_id=project["id"], title=["M17 样片连续使用观察（合成示例）", "材料 A 电极预运行观察（合成示例）"][index],
                experiment_date="2026-12-30", body={"type": "doc", "content": [{"type": "paragraph", "content": [
                    {"type": "text", "text": ["07 号片第一杯去除率为 94%，第二杯为 43%。记录两轮处理条件，准备进一步核对。", "预运行后电流逐渐稳定。保留同一片电极的使用历史与原始读数，供后续比较。"][index]}]}]},
                conditions="相同初始浓度与水量，分别记录每一轮处理时长。", thoughts="复核影响比较的关键条件。", next_steps="安排相同条件下的重复测量。"), db)
    print("Synthetic examples imported. Repeating this command will not duplicate them.")


if __name__ == "__main__":
    seed()
