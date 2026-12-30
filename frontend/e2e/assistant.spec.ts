import { expect, test } from "@playwright/test";

test("加入课题与实验资料、对话保存重开、停止生成和输入保留", async ({
  page,
  request,
}) => {
  const project = await (
    await request.post("/api/v1/projects", {
      data: {
        request_id: crypto.randomUUID(),
        name: "助手核验课题",
        goal: "研究连续使用表现",
        criteria: "第二轮去除率达到 90%",
      },
    })
  ).json();
  await request.post("/api/v1/records", {
    data: {
      request_id: crypto.randomUUID(),
      title: "助手核验实验",
      project_id: project.id,
      experiment_date: "2026-12-30",
      results: "第二杯去除率 43%",
    },
  });
  await page.goto("/assistant/new");
  await expect(page.getByRole("heading", { name: /一个问题/ })).toBeVisible();
  await page
    .getByRole("button", { name: "加入资料：助手核验实验", exact: true })
    .click();
  await page.getByRole("tab", { name: "课题", exact: true }).click();
  await page
    .getByRole("button", { name: "加入资料：助手核验课题", exact: true })
    .click();
  await expect(page.locator(".composer-sources>span")).toHaveCount(2);
  await page
    .getByRole("textbox", { name: "发送给格物助手" })
    .fill("请分析选入的课题和实验，提出下一步建议。");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page).toHaveURL(/\/assistant\/[a-f0-9-]+$/, { timeout: 20000 });
  await expect(page.locator(".chat-message.assistant")).toContainText(
    "应先核对同一样片的处理时长",
  );
  await expect(page.locator(".message-sources button")).toHaveCount(2);
  const conversationUrl = page.url();
  await page.reload();
  await expect(page.locator(".chat-message")).toHaveCount(2);
  await page
    .locator(".message-sources button")
    .filter({ hasText: "助手核验实验" })
    .click();
  await expect(
    page.getByRole("dialog").getByText("第二杯去除率 43%", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await page.getByRole("button", { name: "新对话", exact: true }).click();
  await expect(page.getByRole("heading", { name: /一个问题/ })).toBeVisible();
  await page.getByRole("button", { name: "历史对话", exact: true }).click();
  await page
    .getByRole("dialog", { name: "历史对话" })
    .getByRole("button", { name: /请分析选入的课题和实验/ })
    .click();
  await expect(page).toHaveURL(conversationUrl);
  await expect(page.locator(".chat-message")).toHaveCount(2);
  await page.getByRole("textbox", { name: "发送给格物助手" }).fill("停止测试");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".chat-message.assistant").last()).toContainText(
    "停止操作验收",
  );
  await page.getByRole("button", { name: "停止生成", exact: true }).click();
  await expect(page.getByText("已停止生成", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "重试回答", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "发送给格物助手" })
    .fill("网络失败时保留这段输入");
  await page.route("**/api/v1/assistant/conversations/*/messages", (route) =>
    route.abort(),
  );
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "发送给格物助手" }),
  ).toHaveValue("网络失败时保留这段输入");
  await page.unrouteAll();
  await page.getByRole("textbox", { name: "发送给格物助手" }).fill("");
  await page.getByRole("button", { name: "新对话", exact: true }).click();
  await page
    .getByRole("textbox", { name: "发送给格物助手" })
    .fill("停止测试：切换页面");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".chat-message.assistant").last()).toContainText(
    "停止操作验收",
  );
  await page.getByRole("link", { name: "实验记录 Lab notebook" }).click();
  await expect(page).toHaveURL(/\/records$/);
  await page.waitForTimeout(1500);
  await expect(page).toHaveURL(/\/records$/);
});

test("手机助手使用抽屉选择资料", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/assistant");
  await expect(
    page.getByRole("heading", { name: "格物助手", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "加入研究资料", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "研究资料", exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("tab", { name: "实验记录", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
});
