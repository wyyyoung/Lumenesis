import { expect, test } from "@playwright/test";

test("开启课题跟进，提交后自动分析，三个页面展示同一份证据提醒", async ({
  page,
  request,
}) => {
  const project = await (
    await request.post("/api/v1/projects", {
      data: {
        request_id: crypto.randomUUID(),
        name: "主动分析核验课题",
        goal: "筛选可复用净水材料",
        criteria: "第二杯照光20分钟去除率至少90%",
      },
    })
  ).json();
  const old = await (
    await request.post("/api/v1/records", {
      data: {
        request_id: crypto.randomUUID(),
        project_id: project.id,
        title: "M17 上周处理时间",
        experiment_date: "2026-12-23",
        results: "第一杯20分钟去除率94%，实际照光60分钟。",
        thoughts: "以后每杯先试20分钟。",
      },
    })
  ).json();
  await request.post("/api/v1/records/" + old.id + "/submit", {
    data: { request_id: crypto.randomUUID(), expected_version: 1 },
  });
  await page.goto("/projects/" + project.id);
  await page.getByRole("switch", { name: "AI 跟进开关" }).click();
  await page
    .getByLabel("AI 跟进重点")
    .fill("关注处理时间变化对连续使用表现的影响");
  await page.getByRole("button", { name: "确认开启", exact: true }).click();
  await expect(page.getByRole("switch", { name: "AI 跟进开关" })).toBeChecked();
  await page.getByRole("tab", { name: "实验与计划" }).click();
  await page.getByRole("link", { name: "记录实验", exact: true }).click();
  await page.getByLabel("记录标题", { exact: true }).fill("M17 本周连续使用");
  await page
    .getByLabel("结果与观察", { exact: true })
    .fill("同一片第一杯94%，第二杯43%。");
  await page.getByRole("button", { name: "正式提交", exact: true }).click();
  await page.getByRole("button", { name: "确认提交", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "已提交", exact: true }),
  ).toBeDisabled();
  await page.waitForURL(/\/records\/[0-9a-f-]{36}$/);
  const recordUrl = page.url();
  await expect(page.getByText("本次分析已完成", { exact: true })).toBeVisible({
    timeout: 25000,
  });
  await expect(
    page.getByRole("button", { name: "换配方前，先复核处理时间", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "换配方前，先复核处理时间", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "换配方前，先复核处理时间" });
  await expect(
    dialog.getByText("以后每杯先试20分钟。", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByText("同一片第一杯94%，第二杯43%。", { exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "换配方前，先复核处理时间", exact: true }),
  ).toBeVisible();
  await page.goto("/projects/" + project.id);
  await expect(
    page.getByRole("button", { name: "换配方前，先复核处理时间", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByRole("switch", { name: "AI 跟进开关" })).toBeChecked();
  await page.getByRole("switch", { name: "AI 跟进开关" }).click();
  await expect(
    page.getByRole("switch", { name: "AI 跟进开关" }),
  ).not.toBeChecked();
  await page.goto(recordUrl);
  await expect(
    page.getByText("依据已有更新，需重新核对", { exact: true }),
  ).toBeVisible();
});
