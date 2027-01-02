import { expect, test } from "@playwright/test";

test("确认联合复核方案后，仅按明确关联的新执行记录计算，再由本人采纳", async ({
  page,
  request,
}) => {
  async function post(path: string, body: object) {
    const response = await request.post("/api/v1/" + path, {
      data: { ...body, request_id: crypto.randomUUID() },
    });
    expect(response.ok()).toBeTruthy();
    return response.json();
  }
  const project = await post("projects", { name: "新批次复核" });
  const path = "projects/" + project.id;
  async function submit(title: string, value: string[][]) {
    const row = await post("records", {
      title,
      project_id: project.id,
      experiment_date: "2026-12-30",
      fields: [
        {
          type: "table",
          label: "实测",
          columns: ["编号", "组别", "质量"],
          value,
        },
      ],
    });
    const saved = await post("records/" + row.id + "/submit", {
      expected_version: row.version,
    });
    return { record_id: row.id, version: saved.version, field_index: 0 };
  }
  const source = await submit("历史记录", [
    ["A", "处理", "1"],
    ["B", "对照", "3"],
  ]);
  await post(path + "/calculations/joint", {
    readings: [source],
    mapping: {
      mode: "entity",
      entity: "编号",
      group: "组别",
      value: "质量",
      unit: "g",
      threshold: 5,
    },
  });
  async function visit() {
    await page.goto("/" + path);
    await page.getByRole("tab", { name: "研究问题与判断" }).click();
  }
  await visit();
  await page.getByRole("button", { name: "设计验证", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "设计验证 · 独立讨论" });
  await editor.getByLabel("待验证的问题或行动").fill("实测质量能否达标");
  await editor.getByLabel("可用独立样品数").fill("2");
  await editor.getByLabel("固定条件与分组目的").fill("同批测定");
  await editor.getByLabel("观察指标").fill("质量均值");
  await editor.getByLabel("符合判据的预期与行动").fill("达标则继续");
  await editor.getByLabel("相反预期与行动").fill("不足则调整");
  await editor.getByLabel("意外结果或证据不足时").fill("缺组则补测");
  for (const [index, name] of ["处理", "对照"].entries()) {
    await editor.getByRole("button", { name: "添加分组" }).click();
    await editor.getByLabel("第" + (index + 1) + "组名称").fill(name);
    const number = editor.getByLabel("第" + (index + 1) + "组独立样品数");
    await expect(number).toHaveValue("");
    await expect(
      editor.getByRole("button", { name: "确认方案", exact: true }),
    ).toBeDisabled();
    await number.fill("1");
  }
  const options = page.locator(
    ".ant-select-dropdown:visible .ant-select-item-option-content",
  );
  await editor
    .locator("label")
    .filter({ hasText: "复算规则与核查组" })
    .locator(".ant-select-selector")
    .click();
  await options.filter({ hasText: "联合 · 实测 · 处理 · g" }).click();
  await expect(editor.getByLabel("事前门槛")).toHaveValue("5");
  await editor.getByRole("button", { name: "确认方案", exact: true }).click();
  await expect(editor).toBeHidden();
  const plan = page
    .locator("details.gw-version")
    .filter({ hasText: "实测质量能否达标" });
  await expect(plan).toContainText("待实验");
  await submit("本次处理组", [["A", "处理", "6"]]);
  await submit("本次对照组", [["B", "对照", "3"]]);
  await submit("未采用的同名实测表", [["A", "处理", "0"]]);
  await visit();
  await plan.locator("summary").first().click();
  await plan.locator(".ant-select-selector").first().click();
  await options.filter({ hasText: "本次处理组" }).click();
  await plan.locator(".ant-select-selector").last().click();
  await expect(options.filter({ hasText: "历史记录" })).toHaveCount(0);
  await options.filter({ hasText: "本次对照组" }).click();
  await page.keyboard.press("Escape");
  await plan.getByRole("button", { name: "确认关联执行" }).click();
  const review = plan.locator(".gw-review");
  await expect(review).toContainText("6 g · n=1");
  await expect(review).toContainText("达标则继续");
  await expect(review).not.toContainText("本人决定");
  await review.getByRole("button", { name: "采纳并记录" }).click();
  await expect(review).toContainText("本人决定");
});
