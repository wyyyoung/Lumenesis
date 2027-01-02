import { expect, test } from "@playwright/test";

test("只提交最新表即可找出同温对照，能从发现回到反向样本的原始读数", async ({
  page,
  request,
}) => {
  async function post(path: string, data: object) {
    const r = await request.post("/api/v1/" + path, {
      data: { request_id: crypto.randomUUID(), ...data },
    });
    expect(r.ok()).toBeTruthy();
    return r.json();
  }
  const project = await post("projects", {
    name: "称重比对",
    goal: "比较涂层与空白的重量，固定温度",
  });
  const path = "projects/" + project.id;
  const submit = (row: { id: string; version: number }) =>
    post("records/" + row.id + "/submit", { expected_version: row.version });
  const draft = (
    title: string,
    group: string,
    values: number[],
    temperature = "常温",
  ) =>
    post("records", {
      project_id: project.id,
      experiment_date: "2027-01-01",
      title,
      fields: [
        {
          type: "table",
          label: "称量",
          columns: ["编号", "来源", "组别", "温度", "重量"],
          value: values.map((v, i) => [
            group + i,
            ["东", "南", "北"][i],
            group,
            temperature,
            String(v),
          ]),
        },
      ],
    });
  const a = await submit(await draft("原对照", "空白", [1, 2, 1], "低温"));
  const b = await submit(await draft("同温留样", "薄膜", [4, 6, 3]));
  await post(path + "/calculations/joint", {
    readings: [a, b].map((r) => ({
      record_id: r.id,
      version: r.version,
      field_index: 0,
    })),
    mapping: {
      entity: "编号",
      value: "重量",
      unit: "g",
      pair: "来源",
      group: "组别",
      control: "空白",
      operation: "mean",
      mode: "source",
    },
  });
  const grant = await request.patch("/api/v1/" + path + "/tracking", {
    data: { enabled: true, expected_version: 0 },
  });
  expect(grant.ok()).toBeTruthy();
  const latest = await draft("新样本", "涂层", [10, 5, 8]);
  const jobs = await request.get(
    "/api/v1/analysis/jobs?record_id=" + latest.id,
  );
  expect(await jobs.json()).toEqual([]);
  const started = Date.now();
  await submit(latest);
  await page.goto("/records/" + latest.id);
  await page
    .getByRole("button", { name: "同源比较需要核对反例", exact: true })
    .click({ timeout: 25000 });
  console.log("虚构材料提交至页面打开提醒耗时（毫秒）", Date.now() - started);
  const dialog = page.getByRole("dialog", { name: "同源比较需要核对反例" });
  await expect(dialog).toContainText("涂层 − 薄膜 = 3.3333 g（n=3）");
  await expect(dialog).toContainText(/反向样本\s*南/);
  await dialog.getByRole("button", { name: "查看计算依据" }).click();
  const source = page.getByRole("dialog", { name: "跨记录复算 · 原始依据" });
  await source.getByText(/核对独立样本与原始单元格/).click();
  await source.getByText(/南 · 5 − 6/).click();
  for (const value of ["5", "6"])
    await expect(
      source.getByRole("cell", { name: value, exact: true }),
    ).toBeVisible();
});
