import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("样品台账与原始资料分别展示，导出读数并回到来源记录", async ({
  page,
  request,
}) => {
  const title = "橙汁配对取样核查";
  const response = await request.post("/api/v1/records", {
    data: {
      request_id: crypto.randomUUID(),
      title,
      experiment_date: "2026-12-30",
      fields: [
        {
          type: "table",
          label: "样品台账",
          columns: ["样品编号", "批次", "处理方式", "温度 (°C)"],
          value: [["OJ-01", "B01", "独立分装", "4"]],
        },
        {
          type: "table",
          label: "取样日志",
          columns: ["样品编号", "浓度 (mg/100 mL)", "备注"],
          value: [
            ["OJ-01", "36.00", '第 7 天,"首次开瓶"'],
            ["OJ-02", "36.90", ""],
          ],
        },
      ],
    },
  });
  expect(response.ok()).toBeTruthy();
  const { id } = await response.json();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/data");
  const card = page.getByRole("article").filter({
    has: page.getByRole("link", { name: title }),
  });
  await expect(card.getByRole("table", { name: "样品台账" })).toContainText(
    "独立分装",
  );
  await expect(card.getByRole("table", { name: "取样日志" })).toHaveCount(0);
  await page.getByRole("tab", { name: "原始资料" }).click();
  await expect(card.getByRole("table", { name: "取样日志" })).toContainText(
    "36.90",
  );
  await expect(card.getByRole("table", { name: "样品台账" })).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();

  const pending = page.waitForEvent("download");
  await card.getByRole("button", { name: "下载 CSV" }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe(title + "_取样日志.csv");
  expect(await readFile(await download.path(), "utf8")).toBe(
    '\uFEFF"样品编号","浓度 (mg/100 mL)","备注"\r\n' +
      '"OJ-01","36.00","第 7 天,""首次开瓶"""\r\n' +
      '"OJ-02","36.90",""',
  );
  await card.getByRole("link", { name: title }).click();
  await expect(page).toHaveURL("/records/" + id);
  await expect(page.getByLabel("记录标题", { exact: true })).toHaveValue(title);
});
