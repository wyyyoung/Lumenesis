import { expect, test } from "@playwright/test";

test("上传课题文献、检索页码、快记关联和移除文献", async ({
  page,
  request,
}) => {
  const project = await (
    await request.post("/api/v1/projects", {
      data: { request_id: crypto.randomUUID(), name: "温度与液滴蒸发" },
    })
  ).json();
  const path = "/projects/" + project.id;
  await page.goto(path);
  const library = page.getByRole("tab", { name: /文献库/ });
  await library.click();
  const file = {
    name: "液滴研究.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      "Experimental design.\fEthanol droplet evaporation depends on the substrate temperature.",
    ),
  };
  const upload = page.getByLabel("上传文献文件");
  await upload.setInputFiles(file);
  await expect(page.locator(".volume-title")).toContainText("液滴研究");
  await upload.setInputFiles(file);
  await expect(page.locator(".library-upload")).toContainText("上传文献");
  await expect(page.locator(".volume-title")).toHaveCount(1);
  await page.getByLabel("检索课题文献").fill("乙醇蒸发");
  await page.getByRole("button", { name: "检索", exact: true }).click();
  const results = page.locator(".library-results");
  await results.getByText("第 2 页").click();
  await expect(results.locator("blockquote")).toContainText("Ethanol droplet");
  await expect(results.getByRole("link", { name: "打开原文" })).toHaveAttribute(
    "href",
    /file#page=2$/,
  );
  await page.getByRole("tab", { name: "课题概览" }).click();
  await page.locator(".quick-body .tiptap").fill("乙醇液滴蒸发，基底温度 28 ℃");
  await page.getByRole("button", { name: "保存并评估" }).click();
  await expect(page.locator(".record-literature")).toContainText("液滴研究");
  await expect(page.locator(".tg-match")).toHaveCount(1);
  await page.locator(".tg-dot.tg-paper").click();
  const drawer = page.getByRole("dialog", { name: "文献与关联记录" });
  await expect(drawer).toContainText("关联实验记录 · 1 条");
  await drawer.getByRole("link", { name: /乙醇液滴蒸发/ }).click();
  await expect(page.locator(".record-literature")).toContainText("第 2 页");
  await page.getByRole("link", { name: "课题文献库" }).click();
  await page.getByRole("button", { name: /移除文献 液滴研究/ }).click();
  await page
    .locator(".ant-popconfirm")
    .getByRole("button", { name: /移\s*除/ })
    .click();
  await expect(page.locator(".volume-title")).toHaveCount(0);
  await page.getByRole("tab", { name: "课题概览" }).click();
  await expect(page.locator(".tg-dot.tg-paper")).toHaveCount(0);
  await expect(page.locator(".tg-dot.tg-record")).toHaveCount(1);
});

test("助手能在选入课题后检索文献并回看引用页", async ({ page, request }) => {
  const project = await (
    await request.post("/api/v1/projects", {
      data: { request_id: crypto.randomUUID(), name: "示踪粒子与甘油扩散" },
    })
  ).json();
  const sentence = "Glycerol diffusion and viscosity are related.";
  const file = {
    name: "glycerol.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("Introduction.\f" + sentence),
  };
  const url = "/api/v1/projects/" + project.id + "/literature";
  expect((await request.post(url, { multipart: { file } })).ok()).toBeTruthy();
  await page.goto("/assistant/new");
  await page.getByRole("tab", { name: "课题", exact: true }).click();
  await page.getByRole("button", { name: "加入资料：" + project.name }).click();
  await page.getByLabel("发送给格物助手").fill("甘油的扩散与黏度有关吗？");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page).toHaveURL(/\/assistant\/[a-f0-9-]+$/, { timeout: 20000 });
  await page.reload();
  await page
    .locator(".message-sources button")
    .filter({ hasText: "文献片段 1" })
    .click();
  const modal = page.getByRole("dialog");
  await modal.getByText("第 2 页").click();
  await expect(modal.locator("blockquote")).toHaveText(sentence);
  await expect(modal.locator(".citation-foot a")).toHaveAttribute(
    "href",
    new RegExp(url + "/.+/file#page=2$"),
  );
});
