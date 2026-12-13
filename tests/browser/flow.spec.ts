import { test, expect } from "@playwright/test";

test("desktop: import, verify evidence, confirm, grade, reload and see persisted result", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: "导入演示样例", exact: true }).click();
  await expect(page.getByText("教学样例的预设建议")).toBeVisible();
  await page.getByRole("button", { name: "确认归类", exact: true }).click();
  await page.getByRole("button", { name: /知识点概览/ }).click();
  const card = page
    .locator(".topic-card")
    .filter({
      has: page.getByRole("button", { name: "移项与符号", exact: true }),
    });
  await card.getByRole("button", { name: /练这个知识点/ }).click();
  await page.getByRole("textbox", { name: "你的答案", exact: true }).fill("5");
  await page.getByRole("button", { name: "提交答案", exact: true }).click();
  await expect(page.getByText("这一步，做对了。")).toBeVisible();
  await page.getByRole("button", { name: "回到知识点概览" }).click();
  await page.reload();
  await expect(page.getByText("已练 1 次，答对 1 次")).toBeVisible();
  await expect(page.locator("body")).toContainText("17%");
  await page.screenshot({
    path: "test-results/desktop.png",
    fullPage: true,
    animations: "disabled",
  });
  expect(errors).toEqual([]);
});

test("mobile: add a real text record, classify manually without a model, no horizontal overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "＋ 录入错题" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("题目", { exact: true }).fill("解方程：2(x+1)=8。");
  await dialog.getByLabel("你的原始解题步骤").fill("2x+1=8\nx=7/2");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "保存错题" }).click();
  await expect(page.getByText("还没有 AI 归因")).toBeVisible();
  await page
    .getByLabel("确认知识点", { exact: true })
    .selectOption("distribution");
  await page
    .getByLabel("这次错误更接近", { exact: true })
    .selectOption("procedure");
  await page.getByRole("button", { name: "确认归类", exact: true }).click();
  await page.getByRole("button", { name: /知识点概览/ }).click();
  await expect(
    page
      .locator(".topic-card")
      .filter({
        has: page.getByRole("button", { name: "去括号", exact: true }),
      })
      .getByText("步骤使用不完整 1"),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "test-results/mobile.png",
    fullPage: true,
    animations: "disabled",
  });
});
