import { expect, test } from "@playwright/test";

test("单链记录围绕课题展开，旋转和复位保留前序关系", async ({
  page,
  request,
}) => {
  const project = await (
    await request.post("/api/v1/projects", {
      data: { name: "连续测量", request_id: crypto.randomUUID() },
    })
  ).json();
  const ids: string[] = [];
  for (let day = 1; day <= 5; day++) {
    const response = await request.post("/api/v1/records", {
      data: {
        project_id: project.id,
        request_id: crypto.randomUUID(),
        title: "测量第 " + day + " 天",
        experiment_date: "2026-04-0" + day,
        predecessor_ids: ids.slice(-1),
      },
    });
    expect(response.ok()).toBeTruthy();
    ids.push((await response.json()).id);
  }
  for (const title of ["测量方法", "仪器校准"]) {
    const file = {
      name: title + ".txt",
      mimeType: "text/plain",
      buffer: Buffer.from(title + "对连续测量精度的影响。"),
    };
    const url = "/api/v1/projects/" + project.id + "/literature";
    expect(
      (await request.post(url, { multipart: { file } })).ok(),
    ).toBeTruthy();
  }

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/projects/" + project.id);
  const stage = page.locator(".tg-stage");
  const records = stage.locator(".tg-dot.tg-record");
  await expect(records).toHaveCount(5);
  await expect(stage.locator(".tg-dot.tg-paper")).toHaveCount(2);
  await stage.scrollIntoViewIfNeeded();
  await expect(stage.locator(".tg-dot.tg-project")).toBeInViewport();
  for (const node of await records.all()) await expect(node).toBeInViewport();

  const edges = stage.locator("path.tg-predecessor");
  const checkChain = async () => {
    await expect(edges).toHaveCount(4);
    for (let i = 1; i < ids.length; i++) {
      await expect(
        stage.locator(
          `path.tg-predecessor[data-from="${ids[i - 1]}"][data-to="${ids[i]}"]`,
        ),
      ).toHaveCount(1);
    }
  };
  await checkChain();
  const positions = () =>
    records.evaluateAll((nodes) =>
      nodes.map((node) => {
        const box = node.getBoundingClientRect();
        const origin = node.closest(".tg-stage")!.getBoundingClientRect();
        return {
          x: Math.round(box.x + box.width / 2 - origin.x),
          y: Math.round(box.y + box.height / 2 - origin.y),
        };
      }),
    );
  const initial = await positions();
  const tracks = stage.locator("path.tg-orbit");
  await expect(tracks).toHaveCount(2);
  const orbit = await tracks.first().getAttribute("d");
  // 排除选中状态的放大效果，检查近处和远处的记录仍有大小差异。
  const diameters = () =>
    stage
      .locator('.tg-record[aria-pressed="false"] .tg-number')
      .evaluateAll((nodes) =>
        nodes.map((node) => node.getBoundingClientRect().width),
      );
  const sizes = await diameters();
  expect(sizes).toHaveLength(4);
  expect(Math.max(...sizes)).toBeGreaterThan(Math.min(...sizes) * 1.15);
  // 至少一个节点距前两点所在直线超过一个节点宽度，排除斜线排列。
  const [a, b, ...rest] = initial;
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const distances = rest.map(
    (p) => Math.abs(dx * (p.y - a.y) - dy * (p.x - a.x)) / Math.hypot(dx, dy),
  );
  expect(Math.max(...distances)).toBeGreaterThan(
    (await records.first().boundingBox())!.width,
  );

  await stage.dragTo(stage, {
    sourcePosition: { x: 12, y: 12 },
    targetPosition: { x: 112, y: 60 },
  });
  await expect.poll(positions).not.toEqual(initial);
  await expect.poll(diameters).not.toEqual(sizes);
  await expect(tracks.first()).not.toHaveAttribute("d", orbit!);
  await checkChain();
  await page.getByRole("button", { name: "复位视角", exact: true }).click();
  await expect.poll(positions).toEqual(initial);
  await expect.poll(diameters).toEqual(sizes);
});
