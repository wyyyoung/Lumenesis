import { expect, test } from "@playwright/test";

test("列映射预览与确认分开，复算随原始读数更新并能回到原行", async ({
  page,
  request,
}) => {
  const project = await (
    await request.post("/api/v1/projects", {
      data: { name: "复算试验", request_id: crypto.randomUUID() },
    })
  ).json();
  const samples = [
    ["S1", "25"],
    ["S1", "35"],
    ["S2", "28"],
  ];
  const input = {
    title: "第二批测定",
    experiment_date: "2026-12-12",
    project_id: project.id,
    fields: [
      {
        type: "table",
        label: "样本测量",
        columns: ["样本", "读数（mg）"],
        value: samples,
      },
    ],
  };
  const record = await (
    await request.post("/api/v1/records", {
      data: { ...input, request_id: crypto.randomUUID() },
    })
  ).json();
  const path = "/api/v1/records/" + record.id;
  expect(
    (
      await request.post(path + "/submit", {
        data: { request_id: crypto.randomUUID(), expected_version: 1 },
      })
    ).ok(),
  ).toBe(true);
  const url = "/projects/" + project.id;
  const visit = async () => {
    await page.goto(url);
    await page.getByRole("tab", { name: "原表复算" }).click();
  };
  await visit();
  const panel = page.getByRole("region", { name: "原表复算" });
  await expect(panel.getByLabel("读数单位")).toHaveValue("mg");
  await panel.getByLabel("判据门槛").fill("30");
  await panel.getByRole("button", { name: "预览复算" }).click();
  await expect(panel).toContainText("29 mg");
  await expect(panel).toContainText("未达到判据");
  await expect(panel).toContainText("2 个独立样本");
  expect(
    (await (await request.get("/api/v1" + url + "/calculations")).json())
      .calculations,
  ).toEqual([]);
  await panel.getByRole("button", { name: "确认列映射与判据" }).click();
  await expect(panel).toContainText("已确认映射 v1");
  samples[2][1] = "32";
  expect(
    (
      await request.patch(path, { data: { ...input, expected_version: 2 } })
    ).ok(),
  ).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await visit();
  await expect(panel).toContainText("31 mg");
  await expect(panel).toContainText("2 个独立样本");
  await expect(panel.locator(".calc-pass")).toContainText("达到判据");
  await panel.getByText("核对计算与原行").click();
  await panel.locator("summary").filter({ hasText: "S1" }).click();
  await expect(panel.getByRole("cell", { name: "25" })).toBeVisible();
  await expect(panel.getByRole("cell", { name: "35" })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
});
