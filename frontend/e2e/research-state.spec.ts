import { expect, test } from "@playwright/test";

test("提交时的依据固定，跨记录关系由本人确认并可解除", async ({
  page,
  request,
}) => {
  const project = await (
    await request.post("/api/v1/projects", {
      data: {
        request_id: crypto.randomUUID(),
        name: "核对资料范围",
        goal: "逐步追溯来源",
      },
    })
  ).json();
  async function submit(title: string, date: string) {
    const record = await (
      await request.post("/api/v1/records", {
        data: {
          request_id: crypto.randomUUID(),
          project_id: project.id,
          title,
          experiment_date: date,
          results: "已完成记录，可能存在干扰，拟下一轮复测。",
        },
      })
    ).json();
    expect(
      (
        await request.post("/api/v1/records/" + record.id + "/submit", {
          data: { request_id: crypto.randomUUID(), expected_version: 1 },
        })
      ).ok(),
    ).toBeTruthy();
  }
  await submit("原瓶 X17", "2026-09-23");
  await submit("补录子样 Y23", "2026-09-10");
  await page.goto("/projects/" + project.id + "?tab=questions");
  const panel = page.locator(".rs-body").first();
  await panel.locator("summary").filter({ hasText: "原瓶 X17" }).click();
  await expect(panel.getByText("拟执行", { exact: true }).last()).toBeVisible();
  await panel.getByRole("button", { name: /当时依据.*1 份/ }).click();
  const past = page.getByRole("dialog", { name: "提交当时的依据" });
  await expect(past).toContainText("原瓶 X17");
  await expect(past).not.toContainText("补录子样");
  await past.getByRole("button", { name: "Close" }).click();
  await panel.getByRole("button", { name: "关联对象" }).click();
  const dialog = page.getByRole("dialog", { name: "核对对象关系" });
  for (const [label, name] of [
    ["起点", "X17"],
    ["终点", "Y23"],
  ]) {
    await dialog.getByRole("combobox", { name: label + "记录" }).fill(name);
    await page
      .locator(".ant-select-item-option-content")
      .filter({ hasText: name })
      .click();
    await dialog.getByLabel(label + "标识").fill(name);
  }
  await dialog.getByRole("button", { name: "确认关联" }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  const summary = panel.locator("summary").filter({ hasText: "已确认 · X17" });
  await summary.click();
  await panel.getByRole("button", { name: "解除关联" }).click();
  await expect(summary).toHaveCount(0);
});
