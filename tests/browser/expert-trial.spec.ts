import { expect, test, type Page } from "@playwright/test";

const id = "0123456789abcdef0123456789abcdef";
const prompt = "整理 A&B 的本周进度（含风险）";
const query = new URLSearchParams({ version: "1", prompt });
const trialLink = `[试用这个专家](/experts/try/${id}?${query})`;

async function openReply(
  page: Page,
  finalText: string,
  session = "s1",
  bindings: object[] = [],
) {
  await page.addInitScript(() =>
    sessionStorage.setItem("egis_access_token", "test-only"),
  );
  const stamp = "2026-12-01T10:00:00Z";
  const tool = {
    id: "create-expert",
    name: "CreatePersonalExpert",
    created_at: stamp,
    finished_at: stamp,
  };
  await page.route(`**/api/sessions/${session}/messages?**`, (route) =>
    route.fulfill({
      json: {
        messages: [
          {
            id: "created",
            name: "assistant",
            role: "assistant",
            metadata: {},
            created_at: stamp,
            finished_at: stamp,
            finished_reason: "completed",
            content: [
              { ...tool, type: "tool_call", input: "{}", state: "finished" },
              {
                ...tool,
                type: "tool_result",
                state: "success",
                output: [
                  {
                    type: "text",
                    text: `已创建个人专家「周报专家」。\n\n${trialLink}`,
                  },
                ],
                metadata: {
                  expert_trial: {
                    definition_id: id,
                    resource_version: "1",
                    prompt,
                  },
                },
              },
              { type: "text", id: "final", text: finalText, created_at: stamp },
            ],
          },
        ],
        is_running: false,
        has_more: false,
        event_cursor: null,
      },
    }),
  );
  // Only the exact private edition is available in this fixture.
  await page.route(
    `**/manager/agents/${id}?view=private&resource_version=1`,
    (route) =>
      route.fulfill({
        json: {
          id,
          definition_type: "agent",
          agent_type: "expert",
          agent_display_name: "周报专家",
          is_usable: true,
          resource_view_type: "private",
          resource_version: "1",
          payload: { starter_prompts: [], bindings },
        },
      }),
  );
  await page.goto("/tasks/s1");
}

test("assistant trial link opens an editable draft with the created private expert", async ({
  page,
}) => {
  const writes: string[] = [];
  page.on("request", (req) => {
    if (
      req.method() === "POST" &&
      /\/api\/(?:manager\/tasks|chat\/)/.test(req.url())
    )
      writes.push(req.url());
  });
  await openReply(page, `${trialLink}\n\n[行动计划](行动计划.md)`);
  await page.getByRole("link", { name: "行动计划" }).click();
  await expect(page.locator(".file-preview")).toBeVisible();
  await expect(page).toHaveURL(/\/tasks\/s1$/);
  const trial = page.getByRole("link", { name: "试用这个专家" });
  await expect(trial).toHaveCount(1);
  await trial.click();
  await expect(page.getByLabel("会话助手", { exact: true })).toContainText(
    "周报专家",
  );
  await expect(page.locator(".composer textarea")).toHaveValue(prompt);
  await expect(
    page.getByRole("button", { name: "发送消息", exact: true }),
  ).toBeEnabled();
  expect(writes).toEqual([]);
  await page.locator(".composer textarea").fill("请先整理本周风险");
  const creating = page.waitForRequest(
    (req) =>
      req.method() === "POST" &&
      new URL(req.url()).pathname === "/api/manager/tasks",
  );
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  expect((await creating).postDataJSON()).toMatchObject({
    definition_id: id,
    resource_view_type: "private",
    resource_version: "1",
    project_id: "project-1",
  });
  await expect(
    page.getByRole("heading", { name: "已完成研究简报" }),
  ).toBeVisible();
  expect(writes.some((url) => url.endsWith("/collaborators"))).toBe(false);
});

test("successful tool result supplies a visible trial even when the final reply omits it", async ({
  page,
}) => {
  await openReply(page, "周报专家已准备好。");
  await page.getByRole("link", { name: "试用这个专家" }).click();
  await expect(page.getByLabel("会话助手", { exact: true })).toContainText(
    "周报专家",
  );
  await expect(page.locator(".composer textarea")).toHaveValue(prompt);
  await page.goBack();
  await page.locator(".process-heading").click();
  await page
    .getByRole("button", { name: "执行工具 1 次", exact: true })
    .click();
  const activity = page.locator('[data-activity-id="tool:create-expert"]');
  await activity.locator("summary").click();
  await activity.getByRole("link", { name: "试用这个专家" }).click();
  await expect(page.getByLabel("会话助手", { exact: true })).toContainText(
    "周报专家",
  );
  await expect(page.locator(".composer textarea")).toHaveValue(prompt);
});

test("a summoned expert assistant exposes its completed tool trial inside its work window", async ({
  page,
}) => {
  const stamp = "2026-12-01T10:00:00Z";
  await page.route("**/api/manager/tasks/s1", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      json: {
        ...(await response.json()),
        collaborator_progress: [
          {
            worker_session_id: "expert-worker",
            worker_agent_id: "expert-assistant",
            display_name: "专家助手",
            reply_id: "created",
            status: "completed",
            revision: 1,
            started_at: stamp,
            finished_at: stamp,
            activities: [
              {
                id: "create-expert",
                name: "CreatePersonalExpert",
                state: "success",
              },
            ],
          },
        ],
      },
    });
  });
  await openReply(page, "周报专家已准备好。", "expert-worker");
  await page.getByRole("button", { name: "专家助手已完成" }).click();
  const worker = page.getByRole("region", { name: "专家助手", exact: true });
  await expect(worker.getByText("周报专家已准备好。")).toBeVisible();
  await worker
    .getByRole("link", { name: "试用这个专家" })
    .click({ timeout: 5000 });
  await expect(page.getByLabel("会话助手", { exact: true })).toContainText(
    "周报专家",
  );
  await expect(page.locator(".composer textarea")).toHaveValue(prompt);
});

test("the trial draft names only bound connectors needing this user's authorization", async ({
  page,
}) => {
  const fetched: string[] = [];
  const connectors = {
    "work-calendar": {
      display_name: "工作日历",
      auth_type: "oauth",
      is_authorized: false,
    },
    reports: {
      display_name: "报表服务",
      auth_type: "api_key",
      is_authorized: true,
    },
    docs: { display_name: "公开资料", auth_type: "none", is_authorized: false },
  };
  await page.route("**/manager/connectors/*", (route) => {
    const key = new URL(route.request().url()).pathname.split("/").at(-1)!;
    fetched.push(key);
    return route.fulfill({ json: connectors[key as keyof typeof connectors] });
  });
  await openReply(page, trialLink, "s1", [
    ...Object.keys(connectors).map((resource_id) => ({
      resource_id,
      resource_type: "mcp",
      resource_view_type: "system",
    })),
    {
      resource_id: "unrelated-skill",
      resource_type: "skill",
      resource_version: "1",
      resource_view_type: "system",
    },
  ]);
  await page.getByRole("link", { name: "试用这个专家" }).click();
  const notice = page.getByRole("status").filter({ hasText: "工作日历" });
  await expect(notice).toContainText("授权");
  await expect(notice).not.toContainText(/报表服务|公开资料/);
  await expect(notice.getByRole("link")).toHaveAttribute("href", "/connectors");
  expect(fetched.sort()).toEqual(["docs", "reports", "work-calendar"]);
});
