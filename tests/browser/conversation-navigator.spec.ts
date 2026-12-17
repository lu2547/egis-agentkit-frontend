import { expect, test, type Page } from "@playwright/test";
import { AssistantMsg, UserMsg } from "@agentscope-ai/agentscope/message";

function history(start: number, count: number) {
  return Array.from({ length: count }, (_, i) => {
    const id = i + start;
    const question = UserMsg({
      name: "user",
      content: "核对第 " + id + " 版材料",
    });
    question.id = "q-" + id;
    const answer = AssistantMsg({
      name: "personal",
      content:
        "第 " +
        id +
        " 版已核对。\n\n" +
        "修改记录和数据来源已标注，附件可供查阅。".repeat(5),
    });
    answer.id = "a-" + id;
    answer.finished_at = new Date().toISOString();
    return [question, answer];
  }).flat();
}
async function openChat(page: Page, count = 12) {
  await page.route("**/api/sessions/s1/messages?**", (route) => {
    const before = new URL(route.request().url()).searchParams.get("before");
    return route.fulfill({
      json: {
        messages: before === "q-3" ? history(1, 2) : history(3, count),
        event_cursor: null,
        is_running: false,
        has_more: !before,
      },
    });
  });
  await page.goto("/tasks/s1");
  return page.getByRole("navigation", { name: "对话导航" });
}
test.beforeEach(async ({ page, request }) => {
  await request.post("http://127.0.0.1:38194/__test/reset");
  await page.addInitScript(() =>
    sessionStorage.setItem("egis_access_token", "test-only"),
  );
});
test("preview a question and its own answer, bookmark it and jump without following the tail", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem("pension-gpt-theme", "dark"),
  );
  const nav = await openChat(page);
  const ticks = nav.locator(".turn-tick");
  await expect(ticks).toHaveCount(12);
  await expect(ticks.last()).toHaveAttribute("aria-current", "location");
  const tick = ticks.nth(2);
  await tick.hover();
  const preview = nav.locator(".turn-preview");
  await expect(preview).toContainText("核对第 5 版材料");
  await expect(preview).toContainText("第 5 版已核对");
  const mark = nav.getByRole("button", { name: "添加书签" });
  await mark.hover();
  await mark.click();
  await expect(tick).toHaveClass(/bookmarked/);
  await expect(ticks.last()).toHaveAttribute("aria-current", "location");
  await page.reload();
  await expect(tick).toHaveClass(/bookmarked/);
  await tick.click();
  await expect(preview).toHaveCount(0);
  await expect(tick).toHaveAttribute("aria-current", "location");
  await expect(page.locator('[data-message-id="q-5"]')).toBeInViewport();
  await page
    .locator(".message-list")
    .evaluate((el) => (el.style.paddingBottom = "500px"));
  await expect(page.locator('[data-message-id="q-5"]')).toBeInViewport();
  await page.getByRole("button", { name: "滚动到底部" }).click();
  await expect(ticks.last()).toHaveAttribute("aria-current", "location");
  await nav.getByRole("button", { name: "加载更早的对话" }).click();
  await expect(ticks).toHaveCount(14);
  await expect(ticks.nth(4)).toHaveClass(/bookmarked/);
  await ticks.nth(4).hover();
  await nav.getByRole("button", { name: "移除书签" }).click();
  await page.reload();
  await expect(ticks).toHaveCount(12);
  await expect(tick).not.toHaveClass(/bookmarked/);
});
test("navigate a long history with the keyboard, dismiss the preview and keep it inside the chat", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1050, height: 540 });
  const nav = await openChat(page, 40);
  const ticks = nav.locator(".turn-tick");
  await expect(ticks.last()).toHaveAttribute("aria-current", "location");
  await ticks.last().focus();
  await page.keyboard.press("Home");
  await expect(ticks.first()).toBeFocused();
  const preview = nav.locator(".turn-preview");
  await expect(preview).toContainText("第 3 版已核对");
  await expect(preview).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("ArrowDown");
  await expect(preview).toContainText("第 4 版已核对");
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-message-id="q-4"]')).toBeInViewport();
  await page.keyboard.press("End");
  await expect(preview).toContainText("第 42 版已核对");
  await expect(preview).toBeInViewport({ ratio: 1 });
});

test.describe("narrow touch screens", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("tap to preview, save a bookmark, dismiss, then jump via the card", async ({
    page,
  }) => {
    const nav = await openChat(page);
    const tick = nav.locator(".turn-tick").nth(2);
    const card = nav.locator(".turn-preview");
    await tick.tap();
    await expect(card).toContainText("第 5 版已核对");
    await expect(card).toBeInViewport({ ratio: 1 });
    await nav.getByRole("button", { name: "添加书签" }).tap();
    await expect(tick).toHaveClass(/bookmarked/);
    await page.locator(".composer textarea").tap();
    await expect(card).toHaveCount(0);
    await tick.tap();
    await card.locator(".preview-text").tap();
    await expect(card).toHaveCount(0);
    await expect(page.locator('[data-message-id="q-5"]')).toBeInViewport();
  });
});
