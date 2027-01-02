import { expect, test } from "@playwright/test";

test("本人确认的研究问题在新计划中找回，问题和方案可双向跳转", async ({
  page,
  request,
}) => {
  async function post(path: string, data: object) {
    const response = await request.post("/api/v1/" + path, {
      data: { request_id: crypto.randomUUID(), ...data },
    });
    expect(response.ok()).toBeTruthy();
    return response.json();
  }
  const project = await post("projects", {
    name: "跨会话研究问题",
    goal: "比较连续使用的去除率",
  });
  const base = "/projects/" + project.id;
  async function submit(data: object) {
    const row = await post("records", {
      experiment_date: "2026-12-30",
      project_id: project.id,
      ...data,
    });
    return post("records/" + row.id + "/submit", {
      expected_version: row.version,
    });
  }
  await submit({ title: "M17 首次观测", thoughts: "以后每杯先试20分钟。" });
  const grant = await request.patch("/api/v1" + base + "/tracking", {
    data: { enabled: true, expected_version: 0 },
  });
  expect(grant.ok()).toBeTruthy();
  const observed = await submit({
    title: "M17 第二次观测",
    results: "同一片第一杯94%，第二杯43%。",
  });
  await page.goto("/records/" + observed.id);
  const open = async (name: string) => {
    await page
      .getByRole("button", { name, exact: true })
      .click({ timeout: 25000 });
    return page.getByRole("dialog", { name, exact: true });
  };
  const source = await open("换配方前，先复核处理时间");
  const notices = await (
    await request.get("/api/v1/notifications?record_id=" + observed.id)
  ).json();
  const save = source.getByRole("button", { name: "保存为研究问题" });
  await save.click();
  const dialog = page.getByRole("dialog", { name: "保存为研究问题" });
  await expect(
    dialog.getByText("以后每杯先试20分钟。", { exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(
    await (await request.get("/api/v1" + base + "/questions")).json(),
  ).toEqual([]);
  await save.click();
  const question = "M17 的去除率是否受到水温影响？";
  await dialog
    .getByRole("textbox", { name: "研究问题", exact: true })
    .fill(question);
  await dialog
    .getByRole("textbox", { name: "待核对的对照或指标" })
    .fill("空白对照、去除率");
  await dialog.getByRole("button", { name: "确认保存" }).click();
  await expect(dialog).toBeHidden();
  await page.goto("/");
  const next_steps = "计划测量 M17 的去除率。";
  const plan = await submit({ title: "下一轮安排", next_steps });
  await page.goto("/records/" + plan.id);
  const follow = await open("新计划仍缺待补测量");
  await expect(follow).toContainText(question);
  await expect(follow).toContainText("空白对照");
  await follow.getByRole("button", { name: "设计验证", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "设计验证 · 独立讨论" });
  await expect(editor.getByLabel("待验证的问题或行动")).toHaveValue(question);
  await expect(editor).toContainText(next_steps);
  await editor.getByRole("button", { name: "保存草稿" }).click();
  await expect(editor).toBeHidden();
  await page.goto(base + "?tab=questions");
  await page.reload();
  const saved = page.locator('details[id^="question-"]');
  await expect(saved).toHaveCount(1);
  await saved.locator("summary").first().click();
  await expect(saved).toContainText("下一轮安排");
  await saved.getByRole("link", { name: /方案草稿/ }).click();
  const back = page.getByRole("link", { name: /返回问题/ });
  await expect(back).toBeVisible();
  await saved.locator("summary").first().click();
  await back.click();
  await expect(saved.getByRole("button", { name: "编辑问题" })).toBeVisible();
  // The dashboard is shared across specs. Leave the separate reminder test its own notification.
  for (const notice of notices) {
    const handled = await request.patch("/api/v1/notifications/" + notice.id, {
      data: { action: "dismiss" },
    });
    expect(handled.ok()).toBeTruthy();
  }
});
