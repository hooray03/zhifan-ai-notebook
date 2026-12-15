import { test as base, expect } from "@playwright/test";
import { Store } from "../../server/store";
import { createApp } from "../../server/app";
import { createAnalyzer } from "../../server/ai";
import { once } from "node:events";

const test = base.extend({
  baseURL: async ({}, use) => {
    const db = new Store(":memory:");
    const server = createApp(db, createAnalyzer({})).listen(0, "127.0.0.1");
    try {
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Expected TCP port");
      await use("http://127.0.0.1:" + address.port);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    }
  },
});

test("mobile first visit: find demo without scrolling and go from evidence to practice", async ({
  page,
}) => {
  const db = new Store(":memory:");
  const server = createApp(db, createAnalyzer({})).listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Expected TCP port");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("http://127.0.0.1:" + address.port);
    const demo = page.getByRole("button", { name: "导入 20 道示例" });
    await expect(demo).toBeInViewport();
    await demo.click();
    await page.getByRole("button", { name: "移项", exact: true }).click();
    await page
      .locator(".mistake-row")
      .filter({ hasText: "3x + 5 = 17" })
      .click();
    await expect(page.getByText("教学样例的预设建议")).toBeVisible();
    await expect(page.locator(".flagged")).toHaveText("3x = 17 + 5");
    await expect(page.getByRole("combobox")).toHaveCount(0);
    await page.getByRole("button", { name: "修改分类" }).click();
    await page.getByLabel("练哪一步").selectOption("balance");
    await page.getByRole("button", { name: "取消修改" }).click();
    await page.getByRole("button", { name: "练一道同类题" }).click();
    await expect(page.getByRole("dialog")).toContainText("4x + 3 = 23");
  } finally {
    await page.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});

test("local check replaces a false all-clear in the student view", async ({
  page,
}) => {
  const db = new Store(":memory:");
  const server = createApp(db, {
    enabled: true,
    analyze: async () => ({
      topic: null,
      cause: "uncertain",
      evidence: "",
      explanation: "步骤正确，未发现明显错误。",
      question: "还需要核对吗？",
    }),
  }).listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Expected TCP port");
    await page.goto("http://127.0.0.1:" + address.port);
    await page.getByRole("button", { name: "＋ 录入错题" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("题目", { exact: true }).fill("解方程：3x-9=12。");
    await dialog.getByLabel("你的原始解题步骤").fill("3x=21\nx=21/3\nx=6");
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "保存错题" }).click();
    await page.getByText("使用真实模型分析", { exact: true }).click();
    await page.getByLabel("同意发送这道题的文本").check();
    await page.getByRole("button", { name: "请求 AI 归因" }).click();
    await expect(page.getByText("本地验算提醒 · 尚未归因")).toBeVisible();
    await expect(page.locator(".diagnosis")).toContainText("第 2、3 行");
    await expect(page.getByText(/步骤正确，未发现明显错误/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "编辑原题" })).toBeEnabled();
  } finally {
    await page.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});

test("desktop: import, verify evidence, confirm, grade, reload and see persisted result", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: "导入 20 道示例" }).click();
  await expect(
    page.getByText("已补齐 20 道示例", { exact: false }),
  ).toBeVisible();
  const card = page.locator(".topic-card").filter({
    has: page.getByRole("button", { name: "移项", exact: true }),
  });
  await card.getByRole("button", { name: /练这个知识点/ }).click();
  await page.getByRole("textbox", { name: "你的答案", exact: true }).fill("5");
  await page.getByRole("button", { name: "提交答案", exact: true }).click();
  await expect(page.getByText("这一步，做对了。")).toBeVisible();
  await page.getByRole("button", { name: "回到知识点概览" }).click();
  await page.reload();
  await expect(page.getByText("已练 1 次，答对 1 次")).toBeVisible();
  await expect(page.locator("body")).toContainText("5%");
  await page.screenshot({
    path: "test-results/desktop.png",
    fullPage: true,
    animations: "disabled",
  });
  expect(errors).toEqual([]);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "隐藏示例" }).click();
  await expect(page.getByRole("status")).toContainText("示例已隐藏");
});

test("unified notebook: restore sample progress after reload", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".review-line")).toHaveCount(0);
  await page.getByRole("button", { name: "导入 20 道示例" }).click();
  await expect(page.locator(".review-line")).toHaveCount(4);
  await expect(page.locator(".review-line").first()).toContainText("6 道错题");
  await page.screenshot({
    path: "test-results/history.png",
    fullPage: true,
    animations: "disabled",
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.screenshot({
    path: "test-results/history-mobile.png",
    animations: "disabled",
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const row = page.locator(".review-line").filter({ hasText: "去括号" });
  await row.locator(".topic-action").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("去括号");
  await dialog.getByLabel("方框中的数").fill("12");
  await dialog.getByLabel("你的答案").fill("2");
  await dialog.getByRole("button", { name: "提交答案" }).click();
  await expect(dialog).toContainText("已练 1 次，答对 1 次");
  await dialog.getByRole("button", { name: "再练一道" }).click();
  await expect(dialog.getByLabel("你的答案")).toHaveValue("");
  await expect(dialog.getByLabel("方框中的数")).toHaveCount(0);
  await dialog.getByRole("button", { name: "暂不练习，不计完成" }).click();
  await page.reload();
  await expect(row).toContainText("已练 1 次，答对 1 次");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "隐藏示例" }).click();
  await expect(page.getByRole("status")).toContainText("示例已隐藏");
  await page.reload();
  await page.getByRole("button", { name: "恢复 20 道示例" }).click();
  await expect(row).toContainText("已练 1 次，答对 1 次");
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
  await page.getByRole("button", { name: "编辑原题" }).click();
  await page.getByLabel("补充解题步骤").fill("2x+1=8\n2x=7\nx=7/2");
  await page.getByLabel(/已核对符号和步骤/).check();
  await page.getByRole("button", { name: "保存修改" }).click();
  await expect(page.locator("pre")).toContainText("2x=7");
  await page.getByLabel("练哪一步").selectOption("distribution");
  await page.getByLabel("错误表现").selectOption("procedure");
  await page.getByRole("button", { name: "只保存分类" }).click();
  await expect(page.getByText(/已保存至/)).toBeVisible();
  await page.getByRole("button", { name: /知识点概览/ }).click();
  await expect(
    page
      .locator(".topic-card")
      .filter({
        has: page.getByRole("button", { name: "去括号", exact: true }),
      })
      .getByText("漏项或漏步骤 1"),
  ).toBeVisible();
  const card = page.locator(".topic-card").filter({ hasText: "去括号" });
  await card.locator(".topic-action").click();
  await page.getByLabel("方框中的数").fill("3");
  await page.getByLabel("你的答案").fill("2");
  await page.getByRole("button", { name: "提交答案" }).click();
  await expect(page.getByText("x 答对了，再核对常数项。")).toBeVisible();
  await expect(page.getByText(/应填 12/)).toBeVisible();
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
