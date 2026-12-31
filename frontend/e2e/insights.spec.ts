import { expect, test } from "@playwright/test";

test("工作台选择课题后可从快记正文提取实验线索并全屏核对", async ({
  page,
  request,
}) => {
  const project = await (
    await request.post("/api/v1/projects", {
      data: { request_id: crypto.randomUUID(), name: "玻璃透光率对比" },
    })
  ).json();
  await page.goto("/");
  await page.locator(".quick-project").click();
  await page
    .locator(".ant-select-item-option-content")
    .filter({ hasText: project.name })
    .click();
  const sentence = "可能是表面灰尘导致。";
  await page
    .locator(".quick-body .tiptap")
    .fill(
      "采用相同光源。测得透光率下降到 82%。" + sentence + "下一步清洗后复测。",
    );
  await page.getByRole("button", { name: "保存并评估" }).click();
  await expect(page).toHaveURL(
    new RegExp("/projects/" + project.id + "[?]record="),
  );
  await page.getByRole("button", { name: "全屏查看" }).click();
  await expect(page.getByRole("button", { name: "退出全屏" })).toBeVisible();
  await page.getByRole("button", { name: "查看想法与解释原文" }).click();
  const source = page.getByRole("dialog", { name: "想法与解释原文" });
  await expect(source).toContainText("正文摘录");
  await expect(source).toContainText(sentence);
  await source.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "退出全屏" }).click();
  await expect(page.getByRole("button", { name: "全屏查看" })).toBeVisible();
});

test("课题快记生成思维链，查看原文并校准评分后在手机上复核", async ({
  page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.goto("/projects");
  await button("新建课题").click();
  await page.getByLabel("课题名称").fill("溪流水位");
  await page.getByLabel("研究目标", { exact: true }).fill("追踪水位变化");
  await button("创建课题").click();

  const editor = page.locator('.quick-entry .tiptap[contenteditable="true"]');
  const save = button("保存并评估");
  const graph = page.getByRole("region", { name: "科研思维链" });
  const peer = graph.getByRole("button", {
    name: /^溪流水位读数 42 厘米，价值分/,
  });
  const source = graph.getByRole("button", { name: /^桥下水位复测，价值分/ });
  const score = page.getByLabel("当前价值分");
  await expect(save).toBeDisabled();
  await editor.fill("溪流水位读数 42 厘米");
  await save.click();
  await expect(peer).toHaveAttribute("aria-pressed", "true");
  const previous = Number(await score.innerText());
  await expect(editor).toHaveText("");

  // 补录较早的实验，保存后应选中刚创建的记录。
  await editor.fill("桥下水位复测");
  await editor.press("End");
  await editor.press("Enter");
  await page.keyboard.insertText("取自北侧标尺");
  await button("实验信息").click();
  await page.getByLabel("实验日期").fill("2023-04-08");
  const result = "水位下降到 38 厘米。";
  await page.getByLabel("结果与观察", { exact: true }).fill(result);
  await save.click();
  await expect(source).toHaveAttribute("aria-pressed", "true");
  await expect(graph.locator("path.tg-time")).toHaveCount(1);
  const stage = graph.locator(".tg-stage");
  const position = await source.getAttribute("style");
  await stage.dragTo(stage, {
    sourcePosition: { x: 12, y: 12 },
    targetPosition: { x: 112, y: 60 },
  });
  await expect(source).not.toHaveAttribute("style", position!);
  await button("复位视角").click();
  await button("查看结果与观察原文").click();
  const evidence = page.getByRole("dialog", { name: "结果与观察原文" });
  await expect(evidence).toContainText(result);
  await evidence.getByRole("button", { name: "Close" }).click();
  await expect(evidence).toBeHidden();

  const details = page.getByRole("dialog", { name: "评分依据与权重" });
  const weight = details
    .getByRole("heading", { name: /结果与证据/ })
    .locator("span");
  await button("评分依据").click();
  await expect(details).toContainText(result);
  const original = await weight.innerText();
  await details.getByRole("button", { name: "Close" }).click();
  await expect(details).toBeHidden();
  await button("修改评分").click();
  await page.getByLabel("我的评分").fill("92");
  await button("保存并校准").click();
  await expect(score).toHaveText("92");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await peer.click();
  await expect(peer).toHaveAttribute("aria-pressed", "true");
  expect(Number(await score.innerText())).toBeGreaterThan(previous);
  await source.click();
  await expect(score).toHaveText("92");
  await expect(page.locator(".score-source")).toContainText("我的评分");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await button("评分依据").click();
  expect(await weight.innerText()).not.toBe(original);
});

test("多条记录按标题和日期选链，切换视角后记录居中并仅显示相邻日期", async ({
  page,
  request,
}) => {
  const project = await (
    await request.post("/api/v1/projects", {
      data: { request_id: crypto.randomUUID(), name: "十四次水位观测" },
    })
  ).json();
  const ids = [];
  for (let i = 1; i <= 14; i++) {
    const result = await request.post("/api/v1/records", {
      data: {
        request_id: crypto.randomUUID(),
        project_id: project.id,
        experiment_date: "2026-04-" + String(i).padStart(2, "0"),
        title: "北侧桥墩的连续水位观测与复核 · 第" + i + "次",
        results: "标尺读数 " + (40 + i) + " 厘米",
      },
    });
    expect(result.ok()).toBeTruthy();
    ids.push((await result.json()).id);
  }
  await page.goto("/projects/" + project.id + "?record=" + ids[4]);
  const graph = page.getByRole("region", { name: "科研思维链" });
  const active = graph.locator('.tg-dot[aria-pressed="true"]');
  const distance = () =>
    active.evaluate((element) => {
      const point = element.getBoundingClientRect();
      const stage = element.parentElement!.getBoundingClientRect();
      return Math.hypot(
        point.left + point.width / 2 - stage.left - stage.width / 2,
        point.top + point.height / 2 - stage.top - stage.height / 2,
      );
    });
  const picker = graph.getByRole("combobox", { name: "搜索记录标题或日期" });
  async function pick(query: string, expected: number) {
    await picker.click();
    await picker.fill(query);
    await expect(
      page.locator(".tg-options .ant-select-item-option-content"),
    ).toHaveCount(1);
    await picker.press("Enter");
    await expect(active).toHaveAccessibleName(
      new RegExp("第" + expected + "次，价值分"),
    );
    await expect.poll(distance).toBeLessThan(1);
  }
  await expect(active).toHaveAccessibleName(/第5次，价值分/);
  await expect.poll(distance).toBeLessThan(1);
  const grid = graph.locator(".tg-grid");
  const initial = await grid.getAttribute("style");
  const next = graph.getByRole("button", { name: /第6次，价值分/ });
  const depth = await next.locator("i").getAttribute("style");
  await graph.getByRole("button", { name: "下一条记录" }).click();
  await expect(next).toHaveAttribute("aria-pressed", "true");
  await expect.poll(distance).toBeLessThan(1);
  await expect(grid).not.toHaveAttribute("style", initial!);
  await expect(next.locator("i")).not.toHaveAttribute("style", depth!);
  await expect(graph.locator(".tg-dot.tg-record")).toHaveCount(3);
  await expect(graph.locator("path.tg-time")).toHaveCount(2);
  await graph.getByRole("button", { name: "总览" }).click();
  await expect(graph.locator(".tg-dot.tg-record")).toHaveCount(14);
  await pick("第13次", 13);
  await graph.getByRole("button", { name: "查看结果与观察原文" }).click();
  const original = page.getByRole("dialog", { name: "结果与观察原文" });
  await expect(original).toContainText("标尺读数 53 厘米");
  await original.getByRole("button", { name: "Close" }).click();
  await expect(original).toBeHidden();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await pick("2026-04-02", 2);
  await graph.getByRole("button", { name: "上一条记录" }).click();
  await expect(active).toHaveAccessibleName(/第1次，价值分/);
  await expect(graph.locator("path.tg-time")).toHaveCount(1);
  await expect.poll(distance).toBeLessThan(1);
});
