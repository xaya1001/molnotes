import { expect, test } from "./helpers/test.ts";
test.setTimeout(90_000);
test("molecule selection supports mouse and keyboard; result is absent until submission", async ({
  page,
}) => {
  await page.goto("/sites/instruments/structures");
  const exercise = page.getByTestId("exercise-pick-atom");
  const atom = exercise.getByRole("button", { name: "原子 2", exact: true });
  await expect(atom).toBeVisible({ timeout: 45_000 });
  await expect(page.getByRole("region", { name: "练习结果" })).toHaveCount(0);
  await expect(exercise.getByText("末端是氧。")).toHaveCount(0);
  await atom.click();
  await expect(atom).toHaveAttribute("aria-pressed", "true");
  await atom.focus();
  await page.keyboard.press("Space");
  await expect(atom).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Enter");
  await exercise.getByRole("button", { name: "提交" }).click();
  await expect(exercise).toHaveAttribute("aria-label", "练习结果");
  await expect(
    exercise.locator('.atom-target[aria-label="原子 2"]'),
  ).toHaveClass(/highlighted/);
  await expect(exercise.getByText("末端是氧。")).toBeVisible();
  const cut = page.getByTestId("exercise-pick-bond");
  const bond = cut.getByRole("button", {
    name: "键 1（原子 1–2）",
    exact: true,
  });
  await bond.click();
  await cut.getByRole("button", { name: "提交" }).click();
  await expect(cut).toHaveAttribute("aria-label", "练习结果");
  await expect(
    cut.locator('.bond-target[aria-label="键 1（原子 1–2）"]'),
  ).toHaveClass(/highlighted/);
  const variants = page.getByRole("region", { name: "改一个基团" });
  await expect(variants).toContainText("78.11");
  await variants.getByRole("combobox").selectOption("1");
  await expect(variants).toContainText("94.11");
  await expect(variants).toContainText("20.23");
});
test("WASM failure leaves the SMILES and an actionable error", async ({
  page,
}) => {
  await page.route(
    (url) => url.pathname.endsWith(".wasm") && !url.searchParams.has("import"),
    (route) => route.abort(),
  );
  await page.goto("/sites/instruments/structures");
  const exercise = page.getByTestId("exercise-pick-atom");
  await expect(exercise.getByRole("alert")).toBeVisible({ timeout: 45_000 });
  await expect(exercise.getByRole("alert")).toContainText("CCO");
  await expect(
    exercise.getByRole("button", { name: "重试结构加载" }),
  ).toBeVisible();
  await page.unrouteAll();
  await exercise.getByRole("button", { name: "重试结构加载" }).click();
  await expect(
    exercise.getByRole("button", { name: "原子 2", exact: true }),
  ).toBeVisible({ timeout: 45_000 });
});

test("pages without molecular content do not request RDKit or WASM", async ({
  page,
}) => {
  const resources: string[] = [];
  page.on("request", (request) => resources.push(request.url()));
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(
    resources.filter((url) => /RDKit_minimal|\.wasm(?:\?|$)/.test(url)),
  ).toEqual([]);
});

test("journal structures keep monochrome labels, equal screen bonds and only declared abbreviations", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto("/sites/instruments/structures");
  const lactic = page.getByRole("img", {
    name: "手性样品二维结构",
    exact: true,
  });
  await expect(lactic.locator(".CIP_Code").first()).toBeAttached({
    timeout: 45_000,
  });
  for (const [width, height] of [
    [1366, 900],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    const full = page.getByRole("img", {
      name: "完整样品二维结构",
      exact: true,
    });
    const abbreviated = page.getByRole("group", {
      name: "缩写样品二维结构",
      exact: true,
    });
    await expect(full).toBeVisible({ timeout: 45_000 });
    await expect(abbreviated).toBeVisible();
    await expect(full.locator("text.atom-11")).toHaveCount(0);
    await expect
      .poll(async () =>
        (
          await abbreviated
            .locator('.abbreviation-label[data-abbreviation="Boc"]')
            .allTextContents()
        ).join(""),
      )
      .toBe("BocN");
    await expect(abbreviated.locator(".bond-11")).toHaveCount(0);
    const residue = await abbreviated
      .locator("g[aria-hidden]")
      .evaluate((node: SVGGElement) => {
        const full = node.getBBox();
        const boxes = [
          ...node.querySelectorAll<SVGGraphicsElement>(
            "path[class],text[class]",
          ),
        ].map((el) => el.getBBox());
        const left = Math.min(...boxes.map((b) => b.x)),
          right = Math.max(...boxes.map((b) => b.x + b.width));
        const top = Math.min(...boxes.map((b) => b.y)),
          bottom = Math.max(...boxes.map((b) => b.y + b.height));
        return Math.max(
          Math.abs(full.x - left),
          Math.abs(full.y - top),
          Math.abs(full.width - (right - left)),
          Math.abs(full.height - (bottom - top)),
        );
      });
    expect(residue).toBeLessThan(0.5);
    await expect(
      abbreviated.getByRole("button", { name: "原子 11", exact: true }),
    ).toHaveCount(0);
    const atom = abbreviated.getByRole("button", {
      name: "原子 8",
      exact: true,
    });
    await atom.click();
    await expect(atom).toHaveAttribute("aria-pressed", "true");
    await atom.click();
    await expect(atom).toHaveAttribute("aria-pressed", "false");
    const measurements = await page
      .locator(".molecule svg.structure")
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const svg = node as SVGSVGElement;
          return [
            ...svg.querySelectorAll("g[aria-hidden] text, g[aria-hidden] path"),
          ].map((el) => {
            const style = getComputedStyle(el);
            return { fill: style.fill, stroke: style.stroke };
          });
        }),
      );
    for (const elements of measurements)
      for (const { fill, stroke } of elements) {
        expect(["none", "rgb(0, 0, 0)"]).toContain(fill);
        expect(["none", "rgb(0, 0, 0)"]).toContain(stroke);
      }
    const bondLength = async (path: ReturnType<typeof full.locator>) =>
      path.evaluate((el: SVGPathElement) => {
        const a = el.getPointAtLength(0),
          b = el.getPointAtLength(el.getTotalLength());
        const matrix = el.getScreenCTM()!;
        const p = new DOMPoint(a.x, a.y).matrixTransform(matrix),
          q = new DOMPoint(b.x, b.y).matrixTransform(matrix);
        return Math.hypot(p.x - q.x, p.y - q.y);
      });
    const small = page.getByTestId("exercise-pick-atom").locator("path.bond-0");
    const large = full.locator("path.bond-5");
    expect(await bondLength(small)).toBeCloseTo(await bondLength(large), 0);
    expect(await bondLength(large)).toBeCloseTo(28, 0);
    const gaps = await page.locator("svg.structure").evaluateAll((nodes) =>
      nodes.flatMap((node) => {
        const canvas = document.createElement("canvas").getContext("2d")!;
        const distances: number[] = [];
        for (const path of node.querySelectorAll<SVGPathElement>(
          "g[aria-hidden] path[class*='bond-']",
        )) {
          if (getComputedStyle(path).fill !== "none") continue;
          const ids = [...path.classList].filter((c) => /^atom-\d+$/.test(c));
          for (const [side, id] of ids.entries()) {
            const labels = [
              ...node.querySelectorAll<SVGTextElement>(`text.${id}`),
            ];
            if (!labels.length) continue;
            const boxes = labels.map((text) => {
              const style = getComputedStyle(text);
              canvas.font = `${style.fontSize} ${style.fontFamily}`;
              const m = canvas.measureText(text.textContent ?? "");
              const x = Number(text.getAttribute("x")),
                y = Number(text.getAttribute("y"));
              return {
                left: x - m.actualBoundingBoxLeft,
                right: x + m.actualBoundingBoxRight,
                top: y - m.actualBoundingBoxAscent,
                bottom: y + m.actualBoundingBoxDescent,
              };
            });
            const p = path.getPointAtLength(
              side === 0 ? 0 : path.getTotalLength(),
            );
            const rect = {
              left: Math.min(...boxes.map((b) => b.left)),
              right: Math.max(...boxes.map((b) => b.right)),
              top: Math.min(...boxes.map((b) => b.top)),
              bottom: Math.max(...boxes.map((b) => b.bottom)),
            };
            const distance = Math.hypot(
              Math.max(rect.left - p.x, 0, p.x - rect.right),
              Math.max(rect.top - p.y, 0, p.y - rect.bottom),
            );
            distances.push(distance);
          }
        }
        return distances;
      }),
    );
    expect(Math.min(...gaps)).toBeGreaterThan(1.2);
    const oversized = page.getByRole("img", {
      name: "长链样品二维结构",
      exact: true,
    });
    const fit = await oversized.evaluate((el: SVGSVGElement) => ({
      natural: parseFloat(el.style.width),
      actual: el.getBoundingClientRect().width,
      parent: el.parentElement!.getBoundingClientRect().width,
    }));
    expect(fit.actual).toBeLessThan(fit.natural);
    expect(fit.actual).toBeLessThanOrEqual(fit.parent);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
});

test("published notes keep authored coordinates at the shared scale and render their declared groups", async ({
  page,
}) => {
  await page.goto("/notes/reader-test/second");
  await test.step("aligned structures keep a triple-bond centre linear", async () => {
    const svg = page.getByRole("img", { name: "样品 C二维结构" });
    await expect(svg.locator("path.bond-6").first()).toBeAttached({
      timeout: 45_000,
    });
    const angle = await svg.evaluate((element) => {
      const direction = (selector: string) => {
        const path = element.querySelector(selector)!;
        const values = [
          ...path
            .getAttribute("d")!
            .matchAll(/[ML]\s+(-?[\d.]+)[,\s]+(-?[\d.]+)/g),
        ].map((m) => [Number(m[1]), Number(m[2])]);
        return [values[1][0] - values[0][0], values[1][1] - values[0][1]];
      };
      const a = direction("path.bond-5"),
        b = direction("path.bond-6");
      return (
        (Math.acos(
          Math.min(
            1,
            Math.abs(
              (a[0] * b[0] + a[1] * b[1]) /
                (Math.hypot(...a) * Math.hypot(...b)),
            ),
          ),
        ) *
          180) /
        Math.PI
      );
    });
    expect(angle).toBeLessThan(5);
  });
  await test.step("vertical bond to nitrogen retains visible length", async () => {
    const svg = page.getByRole("img", { name: "样品 E二维结构" });
    await expect(svg.locator("path.bond-1").first()).toBeAttached({
      timeout: 45_000,
    });
    const visible = await svg.evaluate((element) => {
      const points = (selector: string) =>
        [...element.querySelectorAll(selector)].flatMap((path) =>
          [
            ...path
              .getAttribute("d")!
              .matchAll(/[ML]\s+(-?[\d.]+)[,\s]+(-?[\d.]+)/g),
          ].map((m) => ({ x: Number(m[1]), y: Number(m[2]) })),
        );
      const wedge = points("path.bond-1"),
        adjoining = points("path.bond-0");
      const origin = adjoining.reduce((a, b) => (a.y > b.y ? a : b));
      return Math.max(...wedge.map((p) => Math.abs(p.y - origin.y))) / 14.4;
    });
    expect(visible).toBeGreaterThanOrEqual(0.4);
  });
  await test.step("two-letter silicon label is centred on its bonds", async () => {
    const svg = page.getByRole("img", { name: "样品 F二维结构" });
    await expect(svg.locator("text.atom-1").first()).toBeAttached({
      timeout: 45_000,
    });
    const offset = await svg.evaluate((element) => {
      const lines = [
        ...element.querySelectorAll(
          "path.bond-0, path.bond-1, path.bond-2, path.bond-3",
        ),
      ].map((path) =>
        [
          ...path
            .getAttribute("d")!
            .matchAll(/[ML]\s+(-?[\d.]+)[,\s]+(-?[\d.]+)/g),
        ].map((m) => ({ x: Number(m[1]), y: Number(m[2]) })),
      );
      const [a, b] = lines[0];
      const second = lines.slice(1).sort((first, second) => {
        const cross = ([c, d]: typeof first) =>
          Math.abs((b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x));
        return cross(second) - cross(first);
      })[0];
      const [c, d] = second,
        ux = b.x - a.x,
        uy = b.y - a.y,
        vx = d.x - c.x,
        vy = d.y - c.y;
      const t = ((c.x - a.x) * vy - (c.y - a.y) * vx) / (ux * vy - uy * vx);
      const atom = { x: a.x + t * ux, y: a.y + t * uy };
      const text = [...element.querySelectorAll<SVGTextElement>("text.atom-1")];
      const canvas = document.createElement("canvas").getContext("2d")!;
      canvas.font = `${text[0].style.fontSize} Arial, Helvetica, sans-serif`;
      const glyphs = text.map((n) => ({
        node: n,
        metric: canvas.measureText(n.textContent ?? ""),
      }));
      const x =
        (Math.min(
          ...glyphs.map(
            ({ node, metric }) =>
              Number(node.getAttribute("x")) - metric.actualBoundingBoxLeft,
          ),
        ) +
          Math.max(
            ...glyphs.map(
              ({ node, metric }) =>
                Number(node.getAttribute("x")) + metric.actualBoundingBoxRight,
            ),
          )) /
        2;
      const y =
        Number(text[0].getAttribute("y")) +
        (glyphs[0].metric.actualBoundingBoxDescent -
          glyphs[0].metric.actualBoundingBoxAscent) /
          2;
      return { x: Math.abs(x - atom.x), y: Math.abs(y - atom.y) };
    });
    expect(offset.x).toBeLessThan(1);
    expect(offset.y).toBeLessThan(1);
  });
  await test.step("a timeline fence shows as a figure inside the note", async () => {
    const figure = page.locator(".note-diagram figure.timeline");
    await expect(figure.locator(".timeline-label")).toHaveText([
      /2024 年 3 月\s*第一组读数/,
      /2025 年 9 月\s*第二组读数/,
    ]);
    await expect(
      figure.locator(".timeline-label.timeline--accent"),
    ).toHaveCount(1);
  });

  const a = page.getByRole("img", { name: "样品 A二维结构", exact: true });
  const b = page.getByRole("img", { name: "样品 B二维结构", exact: true });
  const short = page.getByRole("img", {
    name: "样品 B 缩写二维结构",
    exact: true,
  });
  await expect(a).toBeVisible({ timeout: 45_000 });
  for (const abbreviation of ["Boc", "CO2Et"])
    await expect(
      short.locator(`.abbreviation-label[data-abbreviation="${abbreviation}"]`),
    ).toHaveCount(1);
  const lengths = await Promise.all(
    [a.locator("path.bond-0"), b.locator("path.bond-5")].map((path) =>
      path.evaluate((el: SVGPathElement) => {
        const start = el.getPointAtLength(0),
          end = el.getPointAtLength(el.getTotalLength());
        const matrix = el.getScreenCTM()!;
        const a = new DOMPoint(start.x, start.y).matrixTransform(matrix),
          b = new DOMPoint(end.x, end.y).matrixTransform(matrix);
        return Math.hypot(a.x - b.x, a.y - b.y);
      }),
    ),
  );
  expect(lengths[0]).toBeCloseTo(lengths[1], 0);
  expect(lengths[0]).toBeCloseTo(28, 0);
});
