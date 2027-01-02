import { expect, test } from "@playwright/test";

test("刷新与返回助手恢复对话，继续提问带上历史，生成中刷新仍保留消息", async ({
  page,
}) => {
  await page.goto("/assistant/new");
  await page
    .getByRole("textbox", { name: "发送给格物助手" })
    .fill("本次实验代号 MEMORY-42，请记住。");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page).toHaveURL(/\/assistant\/[a-f0-9-]+$/, { timeout: 15000 });
  await expect(
    page.getByRole("button", { name: "新对话", exact: true }),
  ).toBeEnabled();
  const original = page.url();
  await page.reload();
  await expect(page.locator(".chat-message")).toHaveCount(2);
  await page.goto("/assistant");
  await expect(page).toHaveURL(original);
  await expect(page.locator(".chat-message.user")).toContainText("MEMORY-42");
  await page.getByRole("link", { name: "实验记录 Lab notebook" }).click();
  await page.getByRole("link", { name: "格物助手 Research assistant" }).click();
  await expect(page).toHaveURL(original);
  await page
    .getByRole("textbox", { name: "发送给格物助手" })
    .fill("记忆核验：之前的实验代号是什么？");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".chat-message.assistant").last()).toContainText(
    "此前的实验代号是 MEMORY-42",
  );
  await expect(
    page.getByRole("button", { name: "新对话", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "新对话", exact: true }).click();
  await expect(page).toHaveURL(/\/assistant\/new$/);
  await page
    .getByRole("textbox", { name: "发送给格物助手" })
    .fill("停止测试：刷新前已保存的消息");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page).toHaveURL(/\/assistant\/[a-f0-9-]+$/, { timeout: 15000 });
  await expect(page.locator(".chat-message.user")).toContainText(
    "刷新前已保存的消息",
  );
  await page.reload();
  await expect(page.locator(".chat-message.user")).toContainText(
    "刷新前已保存的消息",
  );
  await page.getByRole("button", { name: "历史对话", exact: true }).click();
  await page
    .getByRole("dialog", { name: "历史对话" })
    .getByRole("button", { name: /本次实验代号 MEMORY-42，请记住。/ })
    .click();
  await expect(page).toHaveURL(original);
  await expect(page.locator(".chat-message")).toHaveCount(4);
  await page.reload();
  await expect(page.locator(".chat-message")).toHaveCount(4);
});
