import { RECORD_VERSION } from "../src/contracts/records.ts";
import { test, expect } from "./helpers/test.ts";
import { putRecords } from "./helpers/records.ts";

test("Markdown exercises preserve records and review on a phone", async ({
  page,
}) => {
  const endpoint = "/api/records/topics/sample";
  const readRecords = async () => (await page.request.get(endpoint)).json();
  await putRecords(page.request, endpoint, {
    data: {
      version: RECORD_VERSION,
      complete: [],
      bookmarks: [],
      notes: {},
      answers: {},
      diagnostic: {},
      exercises: {},
      problems: {},
    },
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "light" });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const fitsViewport = async () => {
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  };
  const choice = page.getByTestId("exercise-written-choice");
  const submitChoice = async (answer: string) => {
    await choice.getByRole("radio", { name: answer, exact: true }).check();
    await choice.getByRole("button", { name: "提交" }).click();
  };
  await page.goto("/notes/reader-test/second");
  const link = page.locator('a[href="/practice/sample/written"]');
  await expect(link).toBeVisible();
  await expect(link.locator(".practice-next-title")).toHaveCount(1);
  const energy = page.locator("figure.energy");
  await expect(energy).toHaveCount(4);
  await expect(energy.first().locator(".energy-tick")).not.toHaveCount(0);
  await expect(energy.nth(1).locator(".energy-tick")).toHaveCount(0);
  await expect(page.locator("aside.note-callout[role=note]")).toHaveCount(2);
  await fitsViewport();
  await link.click();
  await expect(
    page.locator('article a[href="/notes/reader-test/second"]'),
  ).toBeVisible();
  await page.locator(".chapter-note").click();
  await expect(page).toHaveURL(/\/notes\/reader-test\/second$/);
  await page.locator(".practice-next").click();
  await expect(page).toHaveURL(/\/practice\/sample\/written$/);
  const open = page.getByTestId("problem-written-open");
  const atom = page.getByTestId("exercise-written-atom");
  const oxygen = atom.getByRole("button", { name: "原子 8", exact: true });
  await expect(oxygen).toBeVisible();
  await expect(atom.locator("text.atom-9, text.atom-10")).toHaveText([
    "H",
    "H",
  ]);
  await expect(atom.locator("path.atom-9, path.atom-10")).toHaveCount(2);
  await expect(atom.getByRole("button", { name: /^原子 \d+$/ })).toHaveCount(9);
  await fitsViewport();
  await submitChoice("B");
  await open.getByRole("textbox").fill("A 比 B 多一个。");
  await open.getByRole("button").first().click();
  await open.getByRole("group").getByRole("button").nth(1).click();
  await oxygen.click();
  await atom.getByRole("button", { name: "提交" }).click();
  await expect
    .poll(async () => {
      const records = await readRecords();
      return {
        choice: records.answers["written-choice"],
        atom: records.exercises["written-atom"],
        open: records.problems["written-open"],
      };
    })
    .toEqual({
      choice: 1,
      atom: { selected: [8] },
      open: { response: "A 比 B 多一个。", rating: "unknown" },
    });
  await fitsViewport();
  await page.reload();
  await expect(choice.getByRole("radio")).toHaveCount(0);
  await expect(atom.getByRole("button")).toHaveCount(0);
  await expect(open.getByRole("textbox")).toHaveValue("A 比 B 多一个。");
  await page.goto("/review/");
  await expect(
    page.getByTestId("mistake-exercise-written-choice"),
  ).toBeVisible();
  await expect(page.getByTestId("mistake-problem-written-open")).toBeVisible();
  await page.goto("/practice/sample/written");
  await choice.getByRole("button", { name: "重新判断" }).click();
  await submitChoice("A");
  await open.getByRole("button").first().click();
  await open.getByRole("group").getByRole("button").first().click();
  await expect
    .poll(async () => {
      const records = await readRecords();
      return [
        records.answers["written-choice"],
        records.problems["written-open"]?.rating,
      ];
    })
    .toEqual([0, "know"]);
  await page.goto("/review/");
  await expect(page.getByTestId("mistake-exercise-written-choice")).toHaveCount(
    0,
  );
  await expect(page.getByTestId("mistake-problem-written-open")).toHaveCount(0);
  await page.goto("/practice/sample/next");
  await expect(
    page.getByTestId("problem-compare-zh").getByRole("textbox"),
  ).toBeVisible();
  await fitsViewport();
  expect(errors).toEqual([]);
});
