import { expect, test } from "@playwright/test";

test("课题、富文本、保存提交、历史版本与离开保护", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: /从每一次观察/ }),
  ).toBeVisible();
  await page.getByRole("link", { name: "课题 Research projects" }).click();
  await page.getByRole("button", { name: "新建课题" }).click();
  await page.getByLabel("课题名称").fill("合成核验 · 净水材料");
  await page.getByLabel("研究目标", { exact: true }).fill("验证连续使用表现");
  await page.getByLabel("评价标准").fill("第二轮去除率达到 90%");
  await page.getByRole("button", { name: "创建课题", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "合成核验 · 净水材料" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "编辑课题" }).click();
  await page.getByLabel("课题简介").fill("这是独立测试数据库中的合成课题。");
  await page.getByRole("button", { name: "保存修改", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "编辑课题" }),
  ).not.toBeVisible();
  await expect(
    page.getByText("这是独立测试数据库中的合成课题。", { exact: true }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "实验与计划" }).click();
  await page.getByRole("link", { name: "记录实验", exact: true }).click();
  await page.getByLabel("记录标题", { exact: true }).fill("M17 第二杯观察");
  await page
    .locator('.tiptap[contenteditable="true"]')
    .fill("07 号片的第二杯去除率为 43%。");
  await page.getByRole("button", { name: "粗体", exact: true }).click();
  await page.locator('.tiptap[contenteditable="true"]').press("End");
  await page
    .locator('.tiptap[contenteditable="true"]')
    .pressSequentially(" 需要复核处理时长。");
  await page
    .getByLabel("结果与观察", { exact: true })
    .fill("第一杯 94%，第二杯 43%。");
  await page.getByRole("button", { name: "保存草稿", exact: true }).click();
  await expect(page).toHaveURL(/\/records\/[a-f0-9-]+$/);
  const recordUrl = page.url();
  await page.reload();
  await expect(page.getByLabel("记录标题", { exact: true })).toHaveValue(
    "M17 第二杯观察",
  );
  await expect(page.locator(".tiptap")).toContainText("43%");
  await expect(page.locator(".record-fields")).toContainText(
    "合成核验 · 净水材料",
  );
  await page.getByRole("button", { name: "正式提交", exact: true }).click();
  await page.getByRole("button", { name: "确认提交", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "已提交", exact: true }),
  ).toBeDisabled();
  await page
    .getByLabel("记录标题", { exact: true })
    .fill("M17 第二杯观察 · 补记");
  await page.getByRole("link", { name: "工作台 Workspace" }).click();
  await expect(page.getByText("保留这次修改？")).toBeVisible();
  await page.getByRole("button", { name: "继续编辑" }).click();
  await expect(page.getByLabel("记录标题", { exact: true })).toHaveValue(
    "M17 第二杯观察 · 补记",
  );
  await page.getByRole("button", { name: "保存修改", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("版本 3");
  await page.getByRole("button", { name: "历史版本" }).click();
  await page.getByRole("button", { name: /版本 1/ }).click();
  await expect(
    page
      .getByRole("dialog", { name: "版本 1" })
      .getByRole("heading", { name: "M17 第二杯观察", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("dialog", { name: "版本 1" })
    .getByRole("button", { name: /关\s*闭/ })
    .last()
    .click();
  await page
    .getByRole("dialog", { name: "记录修订历史" })
    .getByRole("button", { name: "关闭", exact: true })
    .click();
  await page.getByRole("link", { name: "实验记录 Lab notebook" }).click();
  await page.getByLabel("搜索实验记录").fill("处理时长");
  await expect(
    page.getByRole("heading", { name: "M17 第二杯观察 · 补记" }),
  ).toBeVisible();
  await page.getByText("按日期", { exact: true }).click();
  await expect(page.locator(".date-heading")).toBeVisible();
  await page.goto(recordUrl);
  await page.getByLabel("记录标题", { exact: true }).fill("网络失败保留输入");
  await page.route("**/api/v1/records/*", (route) =>
    route.request().method() === "PATCH" ? route.abort() : route.continue(),
  );
  await page.getByRole("button", { name: "保存修改", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "输入已保留" }),
  ).toBeVisible();
  await expect(page.getByLabel("记录标题", { exact: true })).toHaveValue(
    "网络失败保留输入",
  );
  await page.unrouteAll();
  await page.getByRole("button", { name: "重试保存", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("版本 4");
  expect(errors).toEqual([]);
});

test("手机四入口布局与样品资料页", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: /从每一次观察/ }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await page.getByRole("button", { name: "打开导航" }).click();
  await page
    .getByRole("link", { name: "样品与数据 Samples & data" })
    .last()
    .click();
  await expect(
    page.getByRole("heading", { name: "连接样品、实验与证据" }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "原始资料" }).click();
  await expect(
    page.getByRole("heading", { name: "让研究依据触手可及" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await expect(page.getByText(/未实现|开发中|敬请期待/)).toHaveCount(0);
});
