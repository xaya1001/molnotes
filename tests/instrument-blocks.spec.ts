import { RECORD_VERSION } from "../src/contracts/records.ts";
import { putRecords } from "./helpers/records.ts";
import { expect, test } from "./helpers/test.ts";

test("figures open in a zoomable viewer and report images that fail", async ({
  page,
}) => {
  await page.goto("/sites/instruments/instruments");
  const figure = page.getByRole("img", { name: /合成线段/ });
  await figure.scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      figure.evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBeGreaterThan(0);
  // The closed viewer must not hold a second copy, which would load every
  // page image eagerly and make src-based locators ambiguous.
  await expect(page.locator('img[src$="sample.svg"]')).toHaveCount(1);
  const opener = page.getByRole("button", { name: "放大查看：合成图示" });
  await opener.focus();
  await opener.press("Enter");
  const viewer = page.getByRole("dialog", { name: "合成图示" });
  const fit = viewer.getByRole("button", { name: "适应窗口" });
  const close = viewer.getByRole("button", { name: "关闭图片" });
  await expect(fit).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(fit).toBeFocused();
  const image = viewer.getByRole("img");
  const fitted = (await image.boundingBox())!.width;
  await viewer.getByRole("button", { name: "放大图片" }).click();
  expect((await image.boundingBox())!.width).toBeGreaterThan(fitted);
  await fit.click();
  expect((await image.boundingBox())!.width).toBeCloseTo(fitted, 0);
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(opener).toBeFocused();

  await page.route("**/sample.svg", (route) => route.abort());
  await page.reload();
  await figure.scrollIntoViewIfNeeded();
  await page.getByRole("button", { name: "放大查看：合成图示" }).click();
  await expect(
    page.getByRole("dialog", { name: "合成图示" }).getByRole("alert"),
  ).toHaveText(/图片无法加载/);
  await close.click();
  await expect(opener).toBeFocused();
});

test("the data explorer sorts, keeps bounds marked and leaves missing cells out of the plot", async ({
  page,
}) => {
  await page.goto("/sites/instruments/observations");
  const explorer = page.getByRole("region", { name: "8 个样品的数据探索" });
  const rows = explorer.locator("tbody tr");
  const row = (name: string) =>
    rows.filter({ has: page.getByRole("button", { name, exact: true }) });
  await expect(rows).toHaveCount(8);
  await expect(row("苯酚")).toContainText(">10,000");
  await expect(row("乙酸")).toContainText("<50");
  await expect(row("乙醛")).toContainText("未测");
  await expect(row("丙酮")).toContainText("第二张表 110");
  await expect(row("乙醇")).not.toContainText("第二张表");

  await explorer.getByRole("button", { name: /^演示活性 A/ }).click();
  await expect(
    rows.first().getByRole("button", { name: "苯", exact: true }),
  ).toBeVisible();
  await expect(
    rows.last().getByRole("button", { name: "苯酚", exact: true }),
  ).toBeVisible();
  await explorer.getByRole("button", { name: /^演示活性 A/ }).click();
  await expect(
    rows.first().getByRole("button", { name: "苯酚", exact: true }),
  ).toBeVisible();
  await explorer.getByRole("button", { name: /^演示活性 B/ }).click();
  await expect(
    rows.first().getByRole("button", { name: "乙酸", exact: true }),
  ).toBeVisible();
  await expect(
    rows.last().getByRole("button", { name: "乙醛", exact: true }),
  ).toBeVisible();
  await explorer.getByRole("button", { name: /^演示活性 B/ }).click();
  await expect(
    rows.last().getByRole("button", { name: "乙醛", exact: true }),
  ).toBeVisible();

  const points = explorer.locator('svg g[role="button"]');
  await expect(points).toHaveCount(7);
  await expect(explorer.locator("polygon.mark.open")).toHaveCount(1);
  await expect(
    explorer.getByText("1 个样品在这两列里缺值或没有画出"),
  ).toBeVisible();
  await explorer.getByRole("combobox", { name: "纵轴" }).selectOption("b");
  await expect(points).toHaveCount(7);
  await expect(explorer.locator("polygon.mark.open")).toHaveCount(2);
  await expect(explorer.locator("circle.ring")).toHaveCount(2);
  const acetone = explorer.getByRole("button", { name: /^丙酮/ }).last();
  await expect(acetone).toHaveAccessibleName(/演示活性 B 1,100/);
  await explorer.getByRole("radio", { name: "第二张表的值" }).check();
  await expect(acetone).toHaveAccessibleName(/演示活性 B 110/);
  await expect(explorer.locator("circle.ring")).toHaveCount(2);

  await explorer
    .getByLabel("官能团")
    .selectOption({ label: "羰基与羧酸（3）" });
  await expect(rows).toHaveCount(3);
  await row("丙酮").getByRole("button", { name: "丙酮", exact: true }).click();
  const detail = explorer.getByRole("region", { name: "所选样品" });
  await expect(detail.getByRole("heading", { name: "丙酮" })).toBeVisible();
  await expect(detail).toContainText("第二张表 演示表 B，原写 110 nM");
  await expect(detail).toContainText("第一张表写 1.1 µM，第二张表写 110 nM");
  await expect(detail).toContainText("演示备注");
  await expect(detail.getByRole("img", { name: "丙酮二维结构" })).toBeVisible({
    timeout: 15_000,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("the prediction matrix opens after every required cell and never fills an untested one", async ({
  page,
  request,
}) => {
  const endpoint = "/api/records/topics/instruments";
  await expect(
    await putRecords(request, endpoint, {
      data: {
        version: RECORD_VERSION,
        complete: [],
        bookmarks: [],
        notes: {},
        matrices: {},
      },
    }),
  ).toBeOK();
  const savedCells = async () =>
    (await (await request.get(endpoint)).json()).matrices.outcomes?.cells;
  await page.goto("/sites/instruments/observations");
  const grid = page.getByRole("region", { name: "演示矩阵" });
  async function predict(id: string, option: string) {
    const card = page.getByTestId(`matrix-${id}`);
    await card.getByRole("radio", { name: option, exact: true }).check();
    await card.getByRole("button", { name: "提交预测", exact: true }).click();
    return card;
  }
  await expect(grid).toHaveCount(0);
  await expect(page.getByText("A with X: turned blue.")).toHaveCount(0);
  const first = await predict("a:x", "变色");
  await expect(first.getByText("判断符合证据")).toBeVisible();
  await expect(first.getByText("A with X: turned blue.")).toBeVisible();
  await expect(first.getByRole("radio", { name: "变色" })).toBeDisabled();
  const second = await predict("b:y", "变色");
  await expect(second.getByText("再看证据")).toBeVisible();
  await expect(grid).toHaveCount(0);
  const third = await predict("c:z", "不变");
  await expect(third.getByText("再看证据")).toBeVisible();
  await expect(third.getByText("原文：未测")).toBeVisible();
  await expect(third.getByText("演示数据里没有做这一组。")).toBeVisible();

  await expect(grid).toBeVisible();
  await expect(grid.locator("tbody tr")).toHaveCount(3);
  await expect(grid.locator("tbody button")).toHaveCount(9);
  await expect(
    grid.getByRole("button", { name: "样品 A 对 试剂 X：变色" }),
  ).toContainText("你猜对");
  await expect(
    grid.getByRole("button", { name: "样品 C 对 试剂 Z：未测" }),
  ).toContainText("你猜错");
  await expect(
    grid.getByRole("button", { name: "样品 C 对 试剂 Z：未测" }),
  ).not.toContainText("不变");
  await expect(
    grid.getByRole("button", { name: /^样品 B 对 试剂 Z/ }),
  ).toContainText("仅见于图");
  await grid.getByRole("button", { name: "样品 C 对 试剂 Z：未测" }).click();
  const detail = grid.getByRole("region", { name: "所选格子的证据" });
  await expect(detail).toContainText("演示数据里没有做这一组。");
  await expect(detail).not.toContainText("turned blue");
  await grid.getByRole("button", { name: "样品 A 对 试剂 Z：变色" }).click();
  await expect(detail).toContainText("只做了一次，没有重复。");
  await expect(detail).toContainText("演示表 1，第 1 页");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.setViewportSize({ width: 1280, height: 900 });

  await expect.poll(savedCells).toEqual({ "a:x": 0, "b:y": 0, "c:z": 1 });
  await first.getByRole("button", { name: "重新判断" }).click();
  await expect(grid).toHaveCount(0);
  await expect(first.getByRole("radio", { name: "变色" })).not.toBeChecked();
  await expect(first.getByRole("radio", { name: "变色" })).toBeEnabled();
  await expect.poll(savedCells).toEqual({ "b:y": 0, "c:z": 1 });
  await page.reload();
  await expect(page.getByTestId("matrix-a:x")).toBeVisible();
  await expect(
    page.getByTestId("matrix-a:x").getByRole("radio", { name: "变色" }),
  ).not.toBeChecked();
});
