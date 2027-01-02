import { expect, test } from "@playwright/test";

test("确认方案与启用的复盘检查方法可回查，停用后不再提醒", async ({
  page,
  request,
}) => {
  const project = await (
    await request.post("/api/v1/projects", {
      data: {
        request_id: crypto.randomUUID(),
        name: "验证与复盘",
        goal: "核对批次差异",
      },
    })
  ).json();
  async function submit(title: string, thoughts = "") {
    const row = await (
      await request.post("/api/v1/records", {
        data: {
          request_id: crypto.randomUUID(),
          project_id: project.id,
          title,
          thoughts,
          experiment_date: "2026-12-03",
        },
      })
    ).json();
    const response = await request.post(
      "/api/v1/records/" + row.id + "/submit",
      {
        data: {
          request_id: crypto.randomUUID(),
          expected_version: row.version,
        },
      },
    );
    expect(response.ok()).toBeTruthy();
  }
  await submit("来源复盘", "保留同批对照");
  const questions = page.getByRole("tab", { name: "研究问题与判断" });
  const methods = page.getByRole("tab", { name: "方法与经验" });
  await page.goto("/projects/" + project.id);
  await questions.click();
  await page.getByRole("button", { name: "设计验证", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "设计验证 · 独立讨论" });
  await editor.getByLabel("待验证的问题或行动").fill("批次能否合并");
  await editor.getByLabel("固定条件与分组目的").fill("同一读数方法");
  await editor.getByLabel("观察指标").fill("差值");
  await editor.getByLabel("符合判据的预期与行动").fill("相近时保留原安排");
  await editor.getByLabel("相反预期与行动").fill("差值大时分开记录");
  await editor.getByLabel("意外结果或证据不足时").fill("补齐缺组");
  await editor.getByRole("button", { name: "确认方案", exact: true }).click();
  await expect(editor).toBeHidden();
  await page.reload();
  await questions.click();
  const plan = page
    .locator("details.gw-version")
    .filter({ hasText: "批次能否合并" });
  await plan.locator("summary").first().click();
  await expect(plan).toContainText("差值大时分开记录");
  await plan.locator(".ant-select-selector").click();
  await page
    .locator(".ant-select-item-option-content")
    .filter({ hasText: "来源复盘" })
    .click();
  await plan.getByRole("button", { name: "确认关联执行" }).click();
  const keep = plan.getByRole("button", { name: "保留原安排" });
  await expect(keep).toBeEnabled();
  await plan.getByLabel("执行偏差").fill("仪器变化");
  await expect(keep).toBeDisabled();
  await plan.getByRole("button", { name: "更新执行记录" }).click();
  await expect(plan).toContainText("执行有偏差");
  await methods.click();
  await page.getByRole("button", { name: "从复盘提炼" }).click();
  const rule = page.getByRole("dialog", { name: "把复盘整理为检查方法" });
  await rule.locator(".ant-select-selector").first().click();
  await page
    .locator(".ant-select-item-option-content")
    .filter({ hasText: "来源复盘" })
    .click();
  await rule.getByLabel("任务目的").fill("比对");
  await rule.getByLabel("触发条件").fill("新批");
  await expect(rule.getByLabel("下次先检查什么")).toHaveValue("保留同批对照");
  await rule.getByRole("button", { name: "确认启用" }).click();
  await expect(rule).toBeHidden();
  await submit("比对新批的读数");
  await page.goto("/projects/" + project.id);
  const reminder = page.getByText(/按你确认的经验.*保留同批对照/);
  await expect(reminder).toBeVisible();
  await methods.click();
  await page.getByRole("button", { name: "停用", exact: true }).click();
  await expect(page.getByText(/已停用.*v2/)).toBeVisible();
  await page.getByRole("tab", { name: "课题概览" }).click();
  await expect(reminder).toHaveCount(0);
});
