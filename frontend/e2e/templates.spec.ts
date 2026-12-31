import { expect, test } from "@playwright/test";

test("手机新建记录默认留白，替换内容前可以取消", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/records/new");
  const editor = page.locator('.tiptap[contenteditable="true"]');
  const conditions = page.getByLabel("实验条件", { exact: true });
  await expect(editor).toHaveText("");
  await editor.fill("尚未保存的观察");
  await conditions.fill("室温");
  await page.getByRole("button", { name: "选择模板" }).click();
  const picker = page.getByRole("dialog", { name: "选择模板" });
  const presets = picker.getByRole("group", { name: "内置模板" });
  await expect(presets.getByRole("button").nth(7)).toBeVisible();
  await presets.getByRole("button", { name: "文献复现" }).click();
  await expect(
    picker.getByRole("heading", { name: "原文结论与复现目标" }),
  ).toBeVisible();
  await presets.getByRole("button", { name: "连续观察" }).click();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  const replace = picker.getByRole("button", { name: "替换内容" });
  await replace.click();
  const confirm = page
    .getByRole("dialog")
    .filter({ hasText: "替换当前内容？" });
  await confirm.getByRole("button", { name: /取\s*消/ }).click();
  await expect(editor).toHaveText("尚未保存的观察");
  await expect(conditions).toHaveValue("室温");
  await replace.click();
  await page.getByRole("button", { name: "确认替换" }).click();
  await expect(editor.locator("h2")).toContainText(["观察对象"]);
  await expect(conditions).not.toHaveValue("室温");
  await expect(page.locator(".record-fields")).toContainText("观察记录");
});

test("存为模板中断后保留输入，恢复连接可以重试", async ({ page, context }) => {
  await page.goto("/records/new");
  const editor = page.locator('.tiptap[contenteditable="true"]');
  await editor.fill("记录当天的样品编号");
  await page.getByRole("button", { name: "存为模板" }).click();
  const dialog = page.getByRole("dialog", { name: "存为模板" });
  const name = dialog.getByLabel("模板名称");
  const save = dialog.getByRole("button", { name: "保存模板" });
  await name.fill("  ");
  await expect(save).toBeDisabled();
  await name.fill("样品登记");
  await context.setOffline(true);
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("输入已保留");
  await expect(name).toHaveValue("样品登记");
  await context.setOffline(false);
  await save.click();
  await expect(dialog).toBeHidden();
  await expect(editor).toHaveText("记录当天的样品编号");
  await page.getByRole("button", { name: "选择模板" }).click();
  await expect(page.getByRole("button", { name: "样品登记" })).toHaveCount(1);
});

test("跨课题复用模板，修改记录与删除模板互不影响", async ({
  page,
  request,
}) => {
  const project = await (
    await request.post("/api/v1/projects", {
      data: { request_id: crypto.randomUUID(), name: "模板核验课题" },
    })
  ).json();
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const template = "水位巡查";
  await page.goto("/records/new");
  await button("选择模板").click();
  await button("连续观察").click();
  await button("应用模板").click();
  await field("记录标题").fill("原始标题");
  await field("实验日期").fill("2026-02-01");
  await field("实验条件").fill("测站编号");
  await field("结果与观察").fill("水位（米）");
  await button("存为模板").click();
  await field("模板名称").fill(template);
  await button("保存模板").click();
  await expect(page.getByRole("dialog", { name: "存为模板" })).toBeHidden();
  await expect(page.getByRole("status")).toContainText("有修改待保存");

  await page.goto("/records/new?project=" + project.id);
  await field("记录标题").fill("本次巡查");
  await field("实验日期").fill("2026-04-02");
  await button("选择模板").click();
  await button(template).click();
  await button("应用模板").click();
  await expect(field("结果与观察")).toHaveValue("水位（米）");
  await field("结果与观察").fill("水位 12 米");
  await button("保存草稿").click();
  await expect(page).toHaveURL(/\/records\/[a-f0-9-]+$/);
  const saved = page.url();

  await page.goto("/records/new");
  await button("选择模板").click();
  await button(template).click();
  await button("应用模板").click();
  await expect(field("记录标题")).toHaveValue("");
  await expect(field("结果与观察")).toHaveValue("水位（米）");
  await button("选择模板").click();
  await button(template).click();
  await button("删除模板").click();
  await button("确认删除").click();
  await expect(button(template)).toBeHidden();

  await page.goto(saved);
  await expect(field("记录标题")).toHaveValue("本次巡查");
  await expect(field("实验日期")).toHaveValue("2026-04-02");
  await expect(page.locator(".record-fields")).toContainText(project.name);
  await expect(page.locator(".record-fields")).toContainText("观察记录");
  await expect(page.locator(".tiptap h2")).toContainText(["观察对象"]);
  await expect(field("实验条件")).toHaveValue("测站编号");
  await expect(field("结果与观察")).toHaveValue("水位 12 米");
});

test("课题快记、草稿和已提交记录可预览并追加模板", async ({
  page,
  request,
}) => {
  const project = await (
    await request.post("/api/v1/projects", {
      data: { request_id: crypto.randomUUID(), name: "河岸巡查" },
    })
  ).json();
  const extra = {
    conditions: "补记气温",
    results: "补记水位",
    thoughts: "分析降雨影响",
    next_steps: "核对上游记录",
  };
  const template = await request.post("/api/v1/record-templates", {
    data: {
      request_id: crypto.randomUUID(),
      name: "汛期复测",
      kind: "observation",
      body: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "测站标尺", marks: [{ type: "bold" }] },
            ],
          },
        ],
      },
      ...extra,
    },
  });
  expect(template.ok()).toBeTruthy();
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const editor = page.locator('.tiptap[contenteditable="true"]');
  await page.goto("/projects/" + project.id);
  await editor.fill("第一次巡查");
  await button("实验信息").click();
  await field("结果与观察").fill("本次水位 20 厘米");
  await button("选择模板").click();
  await button("汛期复测").click();
  const preview = page.getByRole("region", { name: "模板预览" });
  await expect(preview.locator("strong")).toHaveText("测站标尺");
  for (const text of Object.values(extra))
    await expect(preview).toContainText(text);
  await expect(editor).toHaveText("第一次巡查");
  await button("追加模板").click();
  await expect(field("结果与观察")).toHaveValue("本次水位 20 厘米\n补记水位");
  await button("保存并评估").click();
  await page
    .locator(".project-log")
    .getByRole("link", { name: /第一次巡查/ })
    .click();
  await expect(page.getByRole("heading", { name: "文献依据" })).toBeVisible();
  await button("选择模板").click();
  await button("连续观察").click();
  await button("追加模板").click();
  await expect(page.locator(".record-fields")).toContainText("实验记录");
  await button("正式提交").click();
  await button("确认提交").click();
  await expect(button("已提交")).toBeDisabled();
  await button("选择模板").click();
  await button("实验复盘").click();
  await button("追加模板").click();
  await expect(page.getByRole("status")).toContainText("有修改待保存");
  await button("保存修改").click();
  await expect(page.getByRole("status")).toContainText("已保存");
  await page.reload();
  await expect(editor).toContainText("第一次巡查");
  await expect(editor.locator("strong")).toHaveText("测站标尺");
  await expect(editor.locator("h2")).toContainText(["观察对象", "原先的预期"]);
  await expect(field("实验条件")).toHaveValue(/^补记气温\n观察地点/);
  await expect(field("结果与观察")).toHaveValue("本次水位 20 厘米\n补记水位");
  await expect(field("想法与解释")).toHaveValue(extra.thoughts);
  await expect(field("下一步")).toHaveValue(extra.next_steps);
  await expect(page.getByRole("heading", { name: "文献依据" })).toBeVisible();
});
