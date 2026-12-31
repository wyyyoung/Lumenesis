import { expect, test } from "@playwright/test";

test("设计模板，实填数值、勾选和表格，跨记录复用空白结构并保留旧修订", async ({
  page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const field = (label: string) => page.getByLabel(label, { exact: true });
  await page.goto("/records/new");
  await button("设计模板").click();
  await button("数值").click();
  await field("字段名称").fill("滴液体积");
  await field("单位").fill("μL");
  await button("勾选框").click();
  await field("字段名称").fill("已核实零点");
  await button("单选").click();
  await field("备选项").fill("样品 A\n空白对照");
  await button("多选").click();
  await button("日期").click();
  await button("数据表").click();
  await field("表头与单位").fill("时间 (s)\n时间 (s)");
  await expect(button("应用到记录")).toBeDisabled();
  await field("表头与单位").fill("时间 (s)\n液滴 (μL)");
  await button("上移字段").click();
  await button("应用到记录").click();
  await field("记录标题").fill("已核实的液滴试验");
  await field("滴液体积").fill("4.98e0");
  await page.getByText("已核实零点", { exact: true }).click();
  await page.getByText("空白对照", { exact: true }).click();
  await page.getByText("气泡", { exact: true }).click();
  await field("校准日期").fill("2026-12-12");
  const first = field("原始读数 第1行 时间 (s)");
  const last = field("原始读数 第2行 液滴 (μL)");
  await first.evaluate((el) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "0\t4.98\r\n60\t4.12\r\n");
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData,
      }),
    );
  });
  await expect(last).toHaveValue("4.12");
  await button("存为模板").click();
  await field("模板名称").fill("液滴空白表");
  await button("保存模板").click();
  await expect(field("模板名称")).toBeHidden();
  await button("保存草稿").click();
  await expect(page).toHaveURL(/\/records\/[a-f0-9-]+$/);
  await page.reload();
  await expect(
    page.getByRole("checkbox", { name: "已核实零点" }),
  ).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "气泡" })).toBeChecked();
  await expect(page.getByRole("radio", { name: "空白对照" })).toBeChecked();
  await expect(last).toHaveValue("4.12");
  await expect(field("校准日期")).toHaveValue("2026-12-12");
  await expect(field("滴液体积")).toHaveValue("4.98e0");
  await last.fill("4.10");
  await button("保存修改").click();
  await expect(page.getByRole("status")).toContainText("版本 2");
  await button("历史版本").click();
  await page.getByRole("button", { name: /版本 1/ }).click();
  await expect(page.locator(".revision-preview")).toContainText("4.12");
  await page.goto("/records/new");
  await page.setViewportSize({ width: 390, height: 844 });
  await button("选择模板").click();
  await button("液滴空白表").click();
  const preview = page.getByRole("region", { name: "模板预览" });
  await expect(preview).toContainText("液滴 (μL)");
  await expect(preview).not.toContainText("4.12");
  await button("应用模板").click();
  await expect(first).toHaveValue("");
  await expect(last).toHaveCount(0);
  await expect(field("滴液体积")).toHaveValue("");
  await expect(
    page.getByRole("checkbox", { name: "已核实零点" }),
  ).not.toBeChecked();
  await button("设计模板").click();
  await button("文本").click();
  await expect(page.getByLabel("字段名称", { exact: true })).toHaveValue(
    "样品编号",
  );
  await button("完整预览").click();
  const sheet = page.getByRole("dialog", { name: "整份记录预览" });
  await expect(sheet).toContainText("样品编号");
  await expect(sheet).toContainText("液滴 (μL)");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
});

test("选择多条前序，分叉汇合后从图谱打开读数并接续记录", async ({
  page,
  request,
}) => {
  const project = await (
    await request.post("/api/v1/projects", {
      data: { name: "测量、复核和汇合", request_id: crypto.randomUUID() },
    })
  ).json();
  async function add(
    day: number,
    title: string,
    predecessor_ids: string[] = [],
  ) {
    const result = await request.post("/api/v1/records", {
      data: {
        project_id: project.id,
        title,
        predecessor_ids,
        experiment_date: "2026-01-0" + day,
        request_id: crypto.randomUUID(),
        next_steps: "复核读数",
        fields:
          day === 2
            ? [
                {
                  type: "table",
                  label: "复核表",
                  columns: ["样品", "时间 (s)", "体积 (μL)", "湿度 (%)"],
                  value: [
                    ["甲", "0", "5", "45"],
                    ["甲", "60", "4.1", "45"],
                    ["乙", "0", "4.9", "44"],
                    ["乙", "60", "4.3", "43"],
                  ],
                },
              ]
            : [],
      },
    });
    expect(result.ok()).toBeTruthy();
    return (await result.json()).id;
  }
  const a = await add(1, "校准仪器");
  const b = await add(2, "首轮实验", [a]);
  const c = await add(3, "独立复核", [a]);
  await add(4, "无关观察");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.goto("/projects/" + project.id);
  await button("实验信息").click();
  const picker = page.getByRole("combobox", { name: "前序记录" });
  await picker.click();
  for (const name of ["首轮实验", "独立复核"])
    await page
      .locator(".ant-select-item-option-content")
      .filter({ hasText: name })
      .click();
  await picker.press("Escape");
  await button("设计模板").click();
  await button("数值").click();
  await button("应用到记录").click();
  await page.getByLabel("记录标题", { exact: true }).fill("合并测量");
  await page.getByLabel("温度", { exact: true }).fill("23.04");
  await button("保存并评估").click();
  const graph = page.getByRole("region", { name: "科研思维链" });
  await expect(graph.locator(".tg-number")).toHaveCount(5);
  await expect(graph.locator("path.tg-predecessor")).toHaveCount(4);
  for (const parent of [b, c])
    await expect(
      graph.locator('path.tg-predecessor[data-from="' + parent + '"]'),
    ).toHaveCount(1);
  await expect(
    page.getByRole("region", { name: "完整实验路径" }),
  ).toContainText("合并测量");
  await button("完整记录与数据").click();
  const drawer = page.getByRole("dialog", { name: "完整记录与数据" });
  await expect(drawer).toContainText("23.04");
  await expect(drawer).toContainText("独立复核");
  await drawer.getByRole("button", { name: "关闭" }).click();
  const quick = page.locator(".quick-body .tiptap");
  await quick.fill("暂存的记录");
  await page.getByRole("button", { name: /聚焦第 .*首轮实验/ }).click();
  await expect(quick).toHaveText("暂存的记录");
  await expect(page).toHaveURL(new RegExp("record=" + b));
  await expect(page.locator(".reading-plot polyline")).toHaveCount(2);
  await page.getByLabel("纵轴指标").selectOption({ label: "湿度 (%)" });
  await expect(page.locator(".reading-plot svg")).toHaveAccessibleName(
    "湿度 (%) 随 时间 (s) 变化",
  );
  await page.locator(".reading-data summary").click();
  await expect(page.locator(".reading-data table")).toContainText("4.1");
  await page.getByRole("button", { name: /聚焦第 .*合并测量/ }).click();
  await page.getByRole("link", { name: "接续实验" }).click();
  await expect(
    page.getByRole("dialog", { name: "保留这次修改？" }),
  ).toBeVisible();
  await button("放弃修改并离开").click();
  await expect(page.locator(".lab-predecessors")).toContainText("合并测量");
});
