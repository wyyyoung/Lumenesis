import { expect, test } from "@playwright/test";

test("跨记录复算可核对拆表的基线和目标，后续同结构记录自动加入", async ({
  page,
  request,
}) => {
  const project = await (
    await request.post("/api/v1/projects", {
      data: { name: "复核同来源的测定量", request_id: crypto.randomUUID() },
    })
  ).json();
  const submit = async (
    title: string,
    label: string,
    columns: string[],
    value: string[][],
  ) => {
    const draft = await (
      await request.post("/api/v1/records", {
        data: {
          title,
          project_id: project.id,
          experiment_date: "2026-12-20",
          request_id: crypto.randomUUID(),
          fields: [{ type: "table", label, columns, value }],
        },
      })
    ).json();
    const submission = await request.post(
      "/api/v1/records/" + draft.id + "/submit",
      {
        data: {
          expected_version: draft.version,
          request_id: crypto.randomUUID(),
        },
      },
    );
    expect(submission.ok()).toBeTruthy();
  };
  const columns = ["样品", "时点", "读数（mg）"];
  await submit(
    "编号归属",
    "条件表",
    ["编号", "来源", "条件"],
    [
      ["A", "X", "处理"],
      ["B", "X", "参照"],
      ["C", "X", "处理"],
      ["D", "X", "参照"],
    ],
  );
  await submit("首次", "测定表", columns, [
    ["A", "前", "10"],
    ["B", "前", "20"],
  ]);
  await submit("复测", "测定表", columns, [
    ["D", "后", "12"],
    ["C", "后", "8"],
  ]);
  const visit = async () => {
    await page.goto("/projects/" + project.id);
    await page.getByRole("tab", { name: "原表复算" }).click();
  };
  await visit();
  const panel = page.getByRole("region", { name: "原表复算" });
  await panel.getByRole("button", { name: "跨记录复算" }).click();
  await panel.getByLabel("编号归属 · 条件表 用途").selectOption("conditions");
  for (const title of ["首次", "复测"])
    await panel.getByLabel(title + " · 测定表 用途").selectOption("readings");
  await panel.getByLabel("测量与配对方式").selectOption("source");
  await panel.getByLabel("对照组（各组减此组）").selectOption("参照");
  await panel.getByLabel("计算指标").selectOption("retention");
  await panel.getByLabel("基线时点").selectOption("前");
  await panel.getByLabel("目标时点").selectOption("后");
  await panel.getByRole("button", { name: "预览跨表复算" }).click();
  await expect(panel).toContainText("20 百分点");
  const before = await (
    await request.get("/api/v1/projects/" + project.id + "/calculations")
  ).json();
  expect(before.rules).toEqual([]);
  await panel.getByRole("button", { name: "确认跨表规则与范围" }).click();
  await expect(panel).toContainText("已确认跨表规则 v1");
  await submit("补测", "测定表", columns, [["C", "后", "6"]]);
  await page.setViewportSize({ width: 390, height: 844 });
  await visit();
  await expect(panel).toContainText("3 张读数表");
  const diff = panel.getByRole("article").filter({ hasText: "处理 − 参照" });
  await expect(diff).toContainText("10 百分点");
  await diff.getByText(/核对独立样本与原始单元格/).click();
  await diff.getByText(/X · 70 − 60/).click();
  for (const value of ["10", "20", "12", "8", "6"]) {
    await expect(
      diff.getByRole("cell", { name: value, exact: true }),
    ).toBeVisible();
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
});
