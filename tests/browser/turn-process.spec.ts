import { test, expect, type APIRequestContext } from "@playwright/test";
const base = process.env.AGENTKIT_TEST_API_URL || "http://127.0.0.1:38194";
const emit = async (
  request: APIRequestContext,
  events: Record<string, unknown>[],
) => {
  const response = await request.post(base + "/__test/events", {
    data: { session_id: "s1", events },
  });
  expect(response.ok()).toBe(true);
};
const text = (id: string, value: string) => [
  { type: "TEXT_BLOCK_START", block_id: id },
  { type: "TEXT_BLOCK_DELTA", block_id: id, delta: value },
  { type: "TEXT_BLOCK_END", block_id: id },
];
const call = (id: string, name: string, input: unknown) => [
  { type: "TOOL_CALL_START", tool_call_id: id, tool_call_name: name },
  { type: "TOOL_CALL_DELTA", tool_call_id: id, delta: JSON.stringify(input) },
  { type: "TOOL_CALL_END", tool_call_id: id },
];
const done = (
  id: string,
  name: string,
  state = "success",
  output = "读取完成",
) => [
  { type: "TOOL_RESULT_START", tool_call_id: id, tool_call_name: name },
  { type: "TOOL_RESULT_TEXT_DELTA", tool_call_id: id, delta: output },
  { type: "TOOL_RESULT_END", tool_call_id: id, state },
];

test("expert work stays above the growing assistant answer and opens its workspace tab", async ({
  page, request,
}, testInfo) => {
  await page.addInitScript(() => localStorage.setItem("pension-gpt-theme", "dark"));
  await page.goto("/tasks/s1");
  await page.locator(".composer textarea").fill("长任务：创建周报技能");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".process-heading")).toBeVisible();
  const worker = {
    worker_session_id: "skills-worker", worker_agent_id: "skills-agent",
    display_name: "Skills 助手", status: "running", revision: 1,
    started_at: new Date().toISOString(), activities: [],
  };
  await emit(request, [
    { type: "TEXT_BLOCK_START", block_id: "answer" },
    { type: "TEXT_BLOCK_DELTA", block_id: "answer", delta: "周报技能需求已确认。\n\n" },
    { type: "CUSTOM", name: "collaborator_progress", value: worker },
  ]);
  const entry = page.getByRole("button", { name: /Skills 助手开始工作/ });
  const reply = page.locator(".assistant-message").last();
  await expect(entry).toBeVisible();
  await expect(reply).toContainText("周报技能需求已确认");
  expect(await entry.evaluate((element) => !!(
    element.compareDocumentPosition(document.querySelectorAll(".assistant-message").item(
      document.querySelectorAll(".assistant-message").length - 1,
    )) & Node.DOCUMENT_POSITION_FOLLOWING
  ))).toBe(true);
  const top = await entry.evaluate(element => (element as HTMLElement).offsetTop);
  await emit(request, [{
    type: "TEXT_BLOCK_DELTA", block_id: "answer",
    delta: "- 输入：本周工作记录\n- 输出：Markdown 周报\n- 结构：本周完成与下周计划\n\n继续整理创建要求。",
  }]);
  await expect(reply).toContainText("继续整理创建要求");
  expect(await entry.evaluate(element => (element as HTMLElement).offsetTop)).toBe(top);
  await entry.click();
  await expect(page.getByRole("region", { name: "Skills 助手", exact: true })).toBeVisible();
  await emit(request, [
    { type: "TEXT_BLOCK_END", block_id: "answer" },
    { type: "REPLY_END", finished_reason: "completed" },
  ]);
  await expect(page.getByRole("button", { name: "停止生成", exact: true })).toHaveCount(0);
  expect(await entry.evaluate(element => (element as HTMLElement).offsetTop)).toBe(top);
  await page.screenshot({ path: testInfo.outputPath("expert-work-above-answer.png") });
});
test.beforeEach(async ({ page, request }) => {
  await request.post(base + "/__test/reset");
  await page.addInitScript(() =>
    sessionStorage.setItem("egis_access_token", "test-only"),
  );
});

test("a slow parallel search stays visible until the single answer arrives", async ({ page, request }) => {
  await page.clock.install();
  await page.goto("/tasks/s1");
  await page.locator(".composer textarea").fill("长任务：综合检索");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".process-heading")).toBeVisible();
  await emit(request, [
    ...call("slow", "KnowledgeBaseSearch", { query: "缴费规则" }),
    ...call("fast", "Read", { file_path: "材料.txt" }),
    { type: "TOOL_RESULT_START", tool_call_id: "slow", tool_call_name: "KnowledgeBaseSearch" },
    ...done("fast", "Read"),
  ]);
  const status = page.locator(".latest-activity");
  await expect(status).toContainText("正在搜索知识");
  await page.clock.fastForward(11_000);
  await expect(status).toContainText("仍在搜索知识");
  await expect(page.getByRole("button", { name: "停止生成", exact: true })).toBeVisible();

  await emit(request, [
    { type: "TOOL_RESULT_TEXT_DELTA", tool_call_id: "slow", delta: "已查到规则" },
    { type: "TOOL_RESULT_END", tool_call_id: "slow", state: "success" },
    ...text("answer", "综合检索完成"),
    { type: "REPLY_END", finished_reason: "completed" },
  ]);
  await expect(status).toHaveCount(0);
  await expect(page.getByText("综合检索完成", { exact: true })).toHaveCount(1);
});

test("knowledge search shows native execution states and structured references", async ({
  page,
  request,
}) => {
  await page.goto("/tasks/s1");
  await page.locator(".composer textarea").fill("长任务：查询缴费规则");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".process-heading")).toBeVisible();
  await emit(request, [
    ...call("search", "KnowledgeBaseSearch", { query: "缴费规则" }),
    {
      type: "TOOL_RESULT_START",
      tool_call_id: "search",
      tool_call_name: "KnowledgeBaseSearch",
    },
  ]);
  await expect(page.locator(".latest-activity")).toContainText("正在搜索知识");
  await page.locator(".process-heading").click();
  await page.getByRole("button", { name: "执行工具 1 次", exact: true }).click();
  const row = page.locator('[data-activity-id="tool:search"]');
  await expect(row).toHaveAttribute("data-status", "running");
  await row.locator("summary").click();
  const metadata = {
    knowledge_search: {
      answers: [
        { source: "doc", answer: "已找到缴费规则。" },
        { source: "wiki", answer: "Wiki 也有操作指引。" },
      ],
      references: [
        {
          index: 1,
          source: "doc",
          title: "年金政策",
          kb: "年金库",
          doc_id: "doc-001",
          snippet: "缴费比例以合同为准。",
        },
      ],
    },
  };
  await emit(request, [
    {
      type: "TOOL_RESULT_TEXT_DELTA",
      tool_call_id: "search",
      delta: "已找到缴费规则。",
    },
    {
      type: "TOOL_RESULT_END",
      tool_call_id: "search",
      state: "success",
      metadata,
    },
    { type: "REPLY_END", finished_reason: "completed" },
  ]);
  await expect(row).toHaveAttribute("data-status", "success");
  await expect(row.getByText("已找到缴费规则。")).toBeVisible();
  await expect(row.getByText("Wiki 也有操作指引。")).toBeVisible();
  await expect(row.getByRole("heading", { name: "参考来源" })).toBeVisible();
  await expect(row.getByText("年金政策", { exact: true })).toBeVisible();
  await expect(row.getByText("缴费比例以合同为准。")).toBeVisible();

  const timestamp = new Date().toISOString();
  const savedBlocks = [
    {
      type: "tool_call",
      id: "search",
      name: "KnowledgeBaseSearch",
      input: '{"query":"缴费规则"}',
      state: "finished",
    },
    {
      type: "tool_result",
      id: "search",
      name: "KnowledgeBaseSearch",
      output: "已找到缴费规则。",
      state: "success",
      metadata,
    },
  ];
  const history = await request.post(base + "/__test/messages", {
    data: {
      session_id: "s1",
      messages: [{
        id: "saved-search",
        role: "assistant",
        name: "assistant",
        created_at: timestamp,
        finished_at: timestamp,
        content: savedBlocks.map((block) => ({
          ...block,
          created_at: timestamp,
          finished_at: timestamp,
        })),
      }],
    },
  });
  expect(history.ok()).toBe(true);
  await page.reload();
  await page.locator(".process-heading").click();
  await page.getByRole("button", { name: "执行工具 1 次", exact: true }).click();
  await row.locator("summary").click();
  await expect(row.getByText("年金政策", { exact: true })).toBeVisible();
});

test("the expert tab reads the active reply checkpoint, streams command details and keeps them on completion", async ({
  page,
  request,
}, testInfo) => {
  const worker = {
    worker_session_id: "research-worker",
    worker_agent_id: "research-agent",
    display_name: "研究专家",
    reply_id: "r-1",
    revision: 1,
    status: "running",
    started_at: new Date().toISOString(),
    activities: [{ id: "shell", name: "Bash", state: "running" }],
  };
  const command = "python report.py --input 资料.xlsx --output 报告.pdf";
  const input = JSON.stringify({ command, description: "生成报告" });
  const result = "报告生成完成，共 12 页。";
  const reply = {
    id: worker.reply_id,
    name: "research",
    role: "assistant",
    created_at: worker.started_at,
    content: [
      { type: "text", id: "intro", text: "先核对表格，再生成报告。" },
      {
        type: "tool_call",
        id: "shell",
        name: "Bash",
        input,
        state: "finished",
      },
      {
        type: "tool_result",
        id: "shell",
        name: "Bash",
        output: "",
        state: "running",
      },
    ],
  };
  let finished = false;
  await page.route("**/api/sessions/research-worker/messages?**", (route) => {
    expect(new URL(route.request().url()).searchParams.get("agent_id")).toBe(
      worker.worker_agent_id,
    );
    const saved = {
      ...reply,
      finished_at: new Date().toISOString(),
      content: [
        ...reply.content.slice(0, 2),
        { ...reply.content[2], state: "success", output: result },
        { type: "text", id: "answer", text: "请查收报告。" },
      ],
    };
    return route.fulfill({
      json: {
        event_cursor: "checkpoint-1",
        is_running: !finished,
        has_more: false,
        messages: [
          {
            ...reply,
            id: "other",
            content: [{ type: "text", id: "not-this", text: "旧回复不应出现" }],
          },
          finished ? saved : reply,
        ],
      },
    });
  });
  await page.goto("/tasks/s1");
  await page.locator(".composer textarea").fill("长任务：专家处理报表");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".process-heading")).toBeVisible();
  await emit(request, [
    { type: "CUSTOM", name: "collaborator_progress", value: worker },
  ]);
  const connected = page.waitForResponse((r) =>
    r.url().includes("/sessions/research-worker/stream?"),
  );
  await page.getByRole("button", { name: "研究专家开始工作" }).click();
  const panel = page.getByRole("region", {
    name: worker.display_name,
    exact: true,
  });
  const row = panel.locator('[data-activity-id="tool:shell"]');
  await expect(row.locator("summary")).toContainText(command);
  await expect(panel.getByText("先核对表格，再生成报告。")).toBeVisible();
  await expect(panel).not.toContainText("旧回复不应出现");
  const url = new URL((await connected).url());
  expect(url.searchParams.get("after")).toBe("checkpoint-1");
  expect(url.searchParams.get("agent_id")).toBe(worker.worker_agent_id);
  await row.locator("summary").click();
  await expect(row.locator("pre").first()).toContainText(command);
  const response = await request.post(base + "/__test/events", {
    data: {
      session_id: worker.worker_session_id,
      reply_id: worker.reply_id,
      events: [
        {
          type: "TOOL_RESULT_TEXT_DELTA",
          tool_call_id: "shell",
          delta: result,
        },
        { type: "TOOL_RESULT_END", tool_call_id: "shell", state: "success" },
        ...call("read", "Read", { file_path: "/workspace/报告.pdf" }),
        ...done("read", "Read"),
        ...text("answer", "请查收报告。"),
      ],
    },
  });
  expect(response.ok()).toBeTruthy();
  await expect(row).toHaveAttribute("data-status", "success");
  await expect(row.getByText(result, { exact: true })).toBeVisible();
  await expect(
    panel.locator('[data-activity-id="tool:read"] summary'),
  ).toContainText("报告.pdf");
  await expect(panel.getByText("请查收报告。")).toBeVisible();
  await expect(page.locator(".message-list")).not.toContainText(command);
  await panel.screenshot({
    path: testInfo.outputPath("worker-command-details.png"),
  });
  finished = true;
  await emit(request, [
    {
      type: "CUSTOM",
      name: "collaborator_progress",
      value: {
        ...worker,
        revision: 2,
        status: "completed",
        finished_at: new Date().toISOString(),
      },
    },
  ]);
  await expect(panel.getByRole("status")).toContainText("已完成");
  await expect(row.getByText(result, { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "返回" }).click();
  await page.getByRole("button", { name: "研究专家已完成" }).click();
  await expect(row.locator("summary")).toContainText(command);
  await row.locator("summary").click();
  await expect(row.getByText(result, { exact: true })).toBeVisible();
});

test("an empty expert history replays only its own reply and stops streaming when switching tabs", async ({
  page,
  request,
}) => {
  const worker = {
    worker_session_id: "live-worker",
    worker_agent_id: "worker-agent",
    display_name: "制图专家",
    reply_id: "active",
    revision: 1,
    status: "running",
    activities: [],
  };
  const other = {
    ...worker,
    worker_session_id: "other-worker",
    display_name: "复核专家",
  };
  await page.route("**/api/manager/tasks/s1", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      json: {
        ...(await response.json()),
        collaborator_progress: [worker, other],
      },
    });
  });
  await page.goto("/tasks/s1");
  const connected = page.waitForResponse((r) =>
    r.url().includes("/sessions/live-worker/stream?"),
  );
  await page.getByRole("button", { name: "制图专家开始工作" }).click();
  await connected;
  const send = (events: unknown[]) =>
    request.post(base + "/__test/events", {
      data: {
        session_id: worker.worker_session_id,
        reply_id: worker.reply_id,
        events,
      },
    });
  const start = { type: "REPLY_START", name: "artist", role: "assistant" };
  expect(
    (
      await send([
        { ...start, reply_id: "previous" },
        ...text("old", "其他轮次").map((event) => ({
          ...event,
          reply_id: "previous",
        })),
        start,
        ...text("step", "正在逐页生成图表。"),
        ...Array.from({ length: 21 }, (_, i) => [
          ...call("page-" + i, "Bash", {
            command: "python render.py --page " + (i + 1),
          }),
          ...done(
            "page-" + i,
            "Bash",
            "success",
            "已生成第 " + (i + 1) + " 页",
          ),
        ]).flat(),
      ])
    ).ok(),
  ).toBeTruthy();
  const panel = page.getByRole("region", {
    name: worker.display_name,
    exact: true,
  });
  await expect(panel.locator(".activity-row")).toHaveCount(21);
  await expect(panel.locator(".activity-summary").first()).toContainText(
    "python render.py --page 1",
  );
  await expect(panel.locator(".activity-summary").last()).toContainText(
    "python render.py --page 21",
  );
  await expect(panel).not.toContainText("其他轮次");
  await page.getByRole("button", { name: "复核专家开始工作" }).click();
  await expect.poll(async () => (await send([])).status()).toBe(409);
  await expect(
    page.getByRole("region", { name: other.display_name, exact: true }),
  ).not.toContainText("render.py");
});

test("expert work entries open full workspace tabs and switch between workers", async ({
  page,
  request,
}, testInfo) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/tasks/s1");
  await page.locator(".composer textarea").fill("长任务：专家协作");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".process-heading")).toBeVisible();
  const startedAt = Date.now();
  const worker = {
    worker_session_id: "skills-worker",
    worker_agent_id: "skills-agent",
    display_name: "Skills 助手",
    status: "running",
    reply_id: "skills-reply",
    started_at: new Date(startedAt).toISOString(),
    revision: 1,
    activities: [{ id: "create", name: "CreateSkill", state: "running" }],
  };
  const other = {
    ...worker,
    worker_session_id: "document-worker",
    display_name: "文档专家",
    started_at: new Date(startedAt + 1).toISOString(),
    activities: [{ id: "read", name: "Read", state: "running" }],
  };
  await emit(request, [
    { type: "REPLY_END", finished_reason: "completed" },
    { type: "CUSTOM", name: "collaborator_progress", value: worker },
    { type: "CUSTOM", name: "collaborator_progress", value: other },
  ]);
  const firstEntry = page.getByRole("button", { name: /Skills 助手开始工作/ });
  const secondEntry = page.getByRole("button", { name: /文档专家开始工作/ });
  await expect(firstEntry).toBeVisible({ timeout: 1500 });
  await expect(secondEntry).toBeVisible();
  await expect(page.locator(".collaborator-window")).toHaveCount(0);
  await firstEntry.click();
  const panel = page.locator(".workspace-panel");
  const first = panel.getByRole("region", { name: "Skills 助手", exact: true });
  const second = panel.getByRole("region", { name: "文档专家", exact: true });
  await expect(firstEntry).toHaveAttribute("aria-expanded", "true");
  await expect(first.getByText("创建技能")).toBeVisible();
  await expect(first.getByRole("status")).toContainText("正在处理");
  const bounds = (await first.boundingBox())!;
  expect(bounds.width).toBeGreaterThan(360);
  expect(bounds.height).toBeGreaterThan(700);
  await secondEntry.click();
  await expect(second.getByText("读取文件")).toBeVisible();
  await expect(firstEntry).toHaveAttribute("aria-expanded", "false");
  await panel.getByRole("tab", {name:"Skills 助手"}).click();
  await expect(first).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("expert-work-panel.png") });
  await page.route("**/api/sessions/skills-worker/messages?**", (route) => {
    expect(new URL(route.request().url()).searchParams.get("agent_id")).toBe("skills-agent");
    const timestamp = new Date().toISOString();
    return route.fulfill({ json: {
      event_cursor: null,
      is_running: false,
      has_more: false,
      messages: [{
        id: "skills-reply", role: "assistant", name: "skills-assistant",
        created_at: timestamp, finished_at: timestamp,
        content: [
          {
            id: "answer",
            type: "text",
            created_at: timestamp,
            text: "## 登记结果\n\n周报技能已登记。\n\n- **交付物** `artifacts/weekly-report/SKILL.md`",
          },
        ],
      }],
    } });
  });
  const finishedAt = new Date().toISOString();
  await emit(request, [{
    type: "CUSTOM", name: "collaborator_progress",
    value: { ...worker, revision: 2, status: "completed", finished_at: finishedAt },
  }]);
  await expect(first.getByText("已完成")).toBeVisible();
  const completedEntry = page.getByRole("button", { name: /Skills 助手已完成/ });
  await expect(completedEntry).toBeVisible();
  await expect(firstEntry).not.toContainText("已完成");
  await expect(page.locator(".collaborator-work-entry .work-label")).toHaveText([
    "Skills 助手开始工作", "文档专家开始工作", "Skills 助手已完成",
  ]);
  await page.screenshot({ path: testInfo.outputPath("expert-work-start-and-finish.png") });
  await expect(first.getByText("周报技能已登记。")).toBeVisible();
  await first.getByRole("button", { name: "返回" }).click();
  await expect(first).toHaveCount(0);
  await expect(firstEntry).toBeVisible();
  await expect(firstEntry).toBeFocused();
  await completedEntry.click();
  await expect(first.getByText("周报技能已登记。")).toBeVisible();
  await page.route("**/api/manager/tasks/s1", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ json: {
      ...(await response.json()),
      collaborator_progress: [{ ...worker, revision: 2, status: "completed", finished_at: finishedAt }, other],
    } });
  });
  await page.reload();
  await expect(firstEntry).toBeVisible();
  await expect(completedEntry).toBeVisible();
  await expect(page.locator(".collaborator-window")).toHaveCount(0);
  await firstEntry.click();
  await secondEntry.click();
  await expect(first).toHaveCount(0);
  await expect(second.getByText("读取文件")).toBeVisible();
  await emit(request, [{
    type: "CUSTOM", name: "collaborator_progress_removed",
    value: { worker_session_id: other.worker_session_id },
  }]);
  await expect(second).toHaveCount(0);
  await expect(secondEntry).toHaveCount(0);
});

test("an expert work entry opens and closes within a narrow viewport", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/manager/tasks/s1", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ json: {
      ...(await response.json()),
      collaborator_progress: [{
        worker_session_id: "narrow-worker",
        worker_agent_id: "narrow-agent",
        display_name: "文档专家",
        revision: 1,
        status: "completed",
        activities: [{ id: "read", name: "Read", state: "success" }],
      }],
    } });
  });
  await page.goto("/tasks/s1");
  const entry = page.getByRole("button", { name: /文档专家开始工作/ });
  await expect(entry).toBeVisible();
  await entry.click();
  const window = page.getByRole("region", { name: "文档专家", exact: true });
  await expect(window.getByText("读取文件")).toBeVisible();
  await expect.poll(() => window.evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(390);
  expect((await window.boundingBox())!.x).toBeGreaterThanOrEqual(0);
  await page.screenshot({ path: testInfo.outputPath("expert-work-narrow.png") });
  await window.getByRole("button", { name: "返回" }).click();
  await expect(window).toHaveCount(0);
  await expect(entry).toHaveAttribute("aria-expanded", "false");
  const toggle = page.getByRole("button", {name:"切换工作区概览"});
  await toggle.click();
  const overview = page.getByRole("complementary", {name:"工作区概览"});
  await expect(overview.getByText("文档专家")).toBeVisible();
  await toggle.click();
  await expect(overview).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});

test("the active Skill activity shows the catalog display name", async ({
  page,
  request,
}) => {
  const alias = "skill-0123456789abcdef0123456789abcdef_0123456789ab";
  await page.route((url) => url.pathname === "/api/manager/skills", (route) =>
    route.fulfill({
      json: { items: [{ runtime_name: alias, display_name: "ppt-master" }] },
    }),
  );
  await page.goto("/tasks/s1");
  await page.locator(".composer textarea").fill("长任务：用技能制作演示文稿");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".process-heading")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await emit(request, call("skill", "Skill", { skill: alias }));
  const activity = page.locator(".latest-activity");
  await expect(activity).toHaveText("正在使用技能 · ppt-master");
  await expect(activity).not.toContainText(alias);
});

test("process and activity groups start folded, stream status updates correctly and preserve reading order", async ({
  page,
  request,
}) => {
  await page.goto("/tasks/s1");
  await page.locator(".composer textarea").fill("长任务：分组过程验证");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const process = page.locator(".process-heading");
  await expect(process).toHaveAttribute("aria-expanded", "false");
  await emit(request, [
    ...text("intro", "先核对上传资料。"),
    { type: "THINKING_BLOCK_START", block_id: "think" },
    {
      type: "THINKING_BLOCK_DELTA",
      block_id: "think",
      delta: "根据文件结构选择读取范围。",
    },
    { type: "THINKING_BLOCK_END", block_id: "think" },
    ...call("read", "Read", {
      file_path: "/workspace/业务 说明.pdf",
      pages: "1-3",
    }),
    ...call("glob", "Glob", { pattern: "*.pdf" }),
    { type: "TOOL_RESULT_START", tool_call_id: "read", tool_call_name: "Read" },
  ]);
  await expect(process).toContainText("2 项工具活动");
  await expect(page.locator(".activity-group")).toHaveCount(0);
  await process.click();
  const group = page.getByRole("button", {
    name: "执行工具 2 次",
    exact: true,
  });
  await expect(group).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".process-commentary")).toContainText(
    "先核对上传资料。",
  );
  await group.click();
  const read = page.locator('[data-activity-id="tool:read"]');
  await expect(read).toHaveAttribute("data-status", "running");
  await expect(read.locator(".activity-state")).toHaveText("执行中");
  await expect(read.locator(".activity-summary")).toContainText(
    "业务 说明.pdf · 第 1-3 页",
  );
  await emit(request, [
    {
      type: "TOOL_RESULT_TEXT_DELTA",
      tool_call_id: "read",
      delta: "PDF 中的业务段落。",
    },
    { type: "TOOL_RESULT_END", tool_call_id: "read", state: "success" },
    ...done("glob", "Glob"),
  ]);
  await expect(read).toHaveAttribute("data-status", "success");
  await expect(read.locator(".activity-state")).toHaveCount(0);
  await expect(read.locator(".activity-icon")).toHaveAttribute(
    "aria-label",
    "已完成",
  );
  await read.locator("summary").click();
  await expect(read.locator(".activity-detail")).toContainText(
    "PDF 中的业务段落。",
  );
  await emit(request, [
    ...text("comment", "资料已核对，再校验交付。"),
    ...call("bash", "Bash", { command: "python validate.py" }),
    ...done("bash", "Bash"),
    ...text("answer", "## 已完成交付\n\n这是最终回答。"),
    { type: "REPLY_END", finished_reason: "completed" },
  ]);
  await expect(process).toHaveAttribute("aria-expanded", "true");
  await expect(process).toContainText("3 项工具活动");
  await expect(page.getByRole("heading", { name: "已完成交付" })).toBeVisible();
  await expect(
    page.locator(".process-body").first().locator(":scope > *"),
  ).toHaveClass([
    "process-commentary",
    "activity-group",
    "process-commentary",
    "activity-group",
  ]);
  await expect(
    page.getByRole("button", { name: "执行工具 1 次", exact: true }),
  ).toHaveAttribute("aria-expanded", "false");
  await expect(group).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".thinking")).toHaveCount(0);
  await read.locator("summary").click();
  await page
    .getByRole("button", { name: "执行工具 1 次", exact: true })
    .click();
  await page.screenshot({
    path: "docs/screenshots/workbuddy/process-grouped.png",
    animations: "disabled",
  });
  await process.click();
  await expect(process).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("heading", { name: "已完成交付" })).toBeVisible();
  // MotionCollapse keeps mounted descendants to preserve the user's detail state.
  // Assert the clipping container, rather than descendants whose boxes remain laid out.
  const folded = page.locator(".turn-process > .motion-collapse");
  await expect(folded).toHaveAttribute("aria-hidden", "true");
  await expect(folded).toHaveCSS("grid-template-rows", "0px");
});

test("confirmation is actionable outside the folded process and clears when stopped", async ({
  page,
  request,
}) => {
  await page.goto("/tasks/s1");
  await page.locator(".composer textarea").fill("长任务：确认测试");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await emit(request, [
    ...call("approval", "Bash", { command: "touch report.txt" }),
    {
      type: "REQUIRE_USER_CONFIRM",
      tool_calls: [
        {
          type: "tool_call",
          id: "approval",
          name: "Bash",
          input: '{"command":"touch report.txt"}',
          state: "asking",
          created_at: new Date().toISOString(),
        },
      ],
    },
  ]);
  await expect(page.locator(".process-heading")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(
    page.getByRole("button", { name: "允许此次操作", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".turn-process .permission-card")).toHaveCount(0);
  await page.getByRole("button", { name: "停止生成", exact: true }).click();
  await expect(page.getByText("已停止生成", { exact: true })).toBeVisible();
  await expect(page.locator(".permission-card")).toHaveCount(0);
  await page.locator(".process-heading").click();
  await page
    .getByRole("button", { name: "执行工具 1 次", exact: true })
    .click();
  await expect(
    page.locator('[data-activity-id="tool:approval"]'),
  ).toHaveAttribute("data-status", "interrupted");
});

test("text-only replies retain the duration summary when completed and reopened from history", async ({
  page,
  request,
}) => {
  await page.goto("/tasks/s1");
  await page.locator(".composer textarea").fill("长任务：纯正文回复");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const process = page.locator(".process-heading");
  await expect(process).toContainText("正在处理");
  await emit(request, [
    ...text("answer", "这是没有工具调用的回答。"),
    { type: "REPLY_END", finished_reason: "completed" },
  ]);
  await expect(process).toContainText("处理时长");
  await expect(process).toHaveAttribute("aria-expanded", "false");
  await expect(
    page.getByText("这是没有工具调用的回答。", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".tool-count")).toHaveCount(0);
  await page.route("**/api/sessions/s1/messages?**", (route) =>
    route.fulfill({
      json: {
        messages: [
          {
            id: "plain-history",
            name: "expert",
            role: "assistant",
            metadata: {},
            created_at: "2026-11-05T00:00:00Z",
            finished_at: "2026-11-05T00:00:12Z",
            finished_reason: "completed",
            content: [
              {
                type: "text",
                id: "answer",
                text: "这是没有工具调用的回答。",
                created_at: "2026-11-05T00:00:00Z",
              },
            ],
          },
        ],
        is_running: false,
        has_more: false,
        event_cursor: null,
      },
    }),
  );
  await page.reload();
  await expect(process).toContainText("处理时长 12 秒");
  await expect(process).toHaveAttribute("aria-expanded", "false");
  await expect(
    page.getByText("这是没有工具调用的回答。", { exact: true }),
  ).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`completed history is folded by default in ${theme} and tool details stay readable`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    const stamp = "2026-11-05T00:00:00Z";
    const call = {
      type: "tool_call",
      id: "t",
      name: "Read",
      input: '{"file_path":"/work/规则.md"}',
      state: "finished",
      created_at: stamp,
      finished_at: stamp,
    };
    await page.route("**/api/sessions/s1/messages?**", (route) =>
      route.fulfill({
        json: {
          messages: [
            {
              id: "history",
              name: "expert",
              role: "assistant",
              metadata: {},
              created_at: stamp,
              finished_at: "2026-11-05T00:01:45Z",
              finished_reason: "completed",
              content: [
                {
                  type: "text",
                  id: "n",
                  text: "先检查历史资料。",
                  created_at: stamp,
                },
                call,
                {
                  type: "tool_result",
                  id: "t",
                  name: "Read",
                  state: "error",
                  output: "无法读取此文件",
                  created_at: stamp,
                  finished_at: stamp,
                },
                {
                  type: "text",
                  id: "final",
                  text: "请检查文件是否仍然存在。",
                  created_at: stamp,
                },
              ],
            },
          ],
          is_running: false,
          has_more: false,
          event_cursor: null,
        },
      }),
    );
    await page.goto("/tasks/s1");
    const process = page.locator(".process-heading");
    await expect(process).toHaveAttribute("aria-expanded", "false");
    await expect(process).toContainText("处理时长 1 分 45 秒");
    await expect(
      page.getByText("请检查文件是否仍然存在。", { exact: true }),
    ).toBeVisible();
    await process.click();
    const group = page.getByRole("button", {
      name: "执行工具 1 次",
      exact: true,
    });
    await expect(group).toHaveAttribute("aria-expanded", "false");
    await group.click();
    const row = page.locator('[data-activity-id="tool:t"]');
    await expect(row).toHaveAttribute("data-status", "error");
    await expect(row.locator(".activity-state")).toHaveText("执行失败");
    await row.locator("summary").click();
    await expect(row.locator(".activity-detail")).toContainText(
      "无法读取此文件",
    );
    expect(
      await row
        .locator("pre")
        .first()
        .evaluate((el) => getComputedStyle(el).color),
    ).toBe(theme === "dark" ? "rgb(237, 237, 237)" : "rgb(25, 25, 25)");
    await page.screenshot({
      path: `docs/screenshots/workbuddy/process-${theme}.png`,
      animations: "disabled",
    });
    await page.reload();
    await expect(process).toHaveAttribute("aria-expanded", "false");
  });
}

test("collapsed workspace overview links plan, experts, uploads and outputs", async ({
  page,
}, testInfo) => {
  await page.addInitScript(() =>
    localStorage.setItem("pension-gpt-theme", "dark"),
  );
  await page.route("**/api/manager/tasks/s1", async (route) => {
    const response = await route.fetch();
    return route.fulfill({
      json: {
        ...(await response.json()),
        plan: [{ id: "1", subject: "核对本月数据", state: "in_progress" }],
        collaborator_progress: ["running", "completed"].map((status, n) => ({
          worker_session_id: "worker-" + n,
          worker_agent_id: "agent-" + n,
          display_name: n ? "复核专家" : "写作专家",
          revision: 1,
          status,
          activities: [],
        })),
      },
    });
  });
  await page.route("**/api/manager/projects/project-1/files?**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const name =
      params.get("area") === "uploads" ? "本月统计.xlsx" : "月度总结.md";
    return route.fulfill({
      json: {
        items: [
          {
            name,
            path: name,
            is_directory: false,
            size: 13,
            modified_at: "2026-12-15T11:45:00Z",
          },
        ],
      },
    });
  });
  await page.route("**/api/manager/projects/project-1/file?**", (route) =>
    route.fulfill({ body: "月度总结内容", contentType: "text/plain" }),
  );
  await page.goto("/tasks/s1");
  const panel = page.locator(".workspace-panel");
  const overview = page.getByRole("complementary", { name: "工作区概览" });
  const hide = panel.getByRole("button", { name: "关闭工作空间" });
  await expect(overview).toHaveCount(0);
  await hide.click();
  for (const label of [
    "计划",
    "核对本月数据",
    "子智能体",
    "正在运行",
    "已结束",
    "来源",
    "本月统计.xlsx",
    "输出内容",
    "月度总结.md",
  ])
    await expect(overview).toContainText(label);
  await expect(panel).toBeHidden();
  const bounds = await overview.boundingBox();
  const header = await page.locator(".task-header").boundingBox();
  expect(bounds!.width).toBe(240);
  expect(bounds!.y - header!.y - header!.height).toBeGreaterThanOrEqual(16);
  expect(bounds!.height).toBeLessThanOrEqual(330);
  expect(header!.x + header!.width).toBeGreaterThan(bounds!.x + bounds!.width);
  await page.screenshot({
    path: testInfo.outputPath("overview.png"),
    animations: "disabled",
  });
  await page.getByRole("button", { name: "切换浅色模式", exact: true }).click();
  await page.screenshot({
    path: testInfo.outputPath("overview-light.png"),
    animations: "disabled",
  });
  await page.getByRole("button", { name: "添加资源", exact: true }).click();
  await page.getByRole("menuitem", { name: "专家", exact: true }).hover();
  await expect(page.getByPlaceholder("搜索专家")).toBeVisible();
  expect((await page.locator(".picker-panel").boundingBox())!.width).toBe(
    bounds!.width,
  );
  await page.keyboard.press("Escape");
  const groups = [
    ["计划", "核对本月数据"],
    ["子智能体", "写作专家"],
    ["来源", "本月统计.xlsx"],
    ["输出内容", "月度总结.md"],
  ] as const;
  for (const [title, item] of groups) {
    await overview.locator("summary").filter({ hasText: title }).click();
    await expect(overview.getByText(item)).toBeHidden();
  }
  await page.screenshot({
    path: testInfo.outputPath("overview-folded.png"),
    animations: "disabled",
  });
  for (const [title, item] of groups) {
    await overview.locator("summary").filter({ hasText: title }).press("Enter");
    await expect(overview.getByText(item)).toBeVisible();
  }
  await overview.getByText("复核专家").click();
  await expect(overview).toHaveCount(0);
  await expect(panel.getByRole("tab", { name: "复核专家" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await hide.click();
  await overview.getByText("核对本月数据").click();
  await expect(panel.locator(".plan")).toContainText("核对本月数据");
  await hide.click();
  await overview.getByText("月度总结.md").click();
  await expect(panel.locator(".file-preview:visible")).toContainText(
    "月度总结内容",
  );
});
