import { test, expect } from "@playwright/test";

test("folder pages keep visible rows, allow retry and ignore superseded requests", async ({
  page,
  request,
}) => {
  await request.post("http://127.0.0.1:38194/__test/reset");
  await page.clock.install();
  await page.addInitScript(() =>
    sessionStorage.setItem("egis_access_token", "test-only"),
  );
  const file = (name: string, is_directory = false) => ({
    name,
    path: name,
    is_directory,
    size: 1,
    modified_at: "",
  });
  const root = {
    items: [file("资料", true), file("首页.md")],
    next_cursor: "f:首页.md",
  };
  let pages = 0;
  let stalled = false;
  let folderRequests = 0;
  await page.route(
    "**/api/manager/projects/project-1/files?**",
    async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get("path") === "资料") {
        if (++folderRequests === 1) return;
        return route.fulfill({ json: { items: [file("子目录.md")] } });
      }
      if (params.get("cursor") === "f:首页.md") {
        if (++pages === 1)
          return route.fulfill({ status: 503, json: { detail: "暂时不可用" } });
        return route.fulfill({
          json: { items: [file("末页.md")], next_cursor: null },
        });
      }
      if (stalled) return;
      return route.fulfill({ json: root });
    },
  );
  const initial = page.waitForRequest(
    /projects\/project-1\/files\?area=uploads/,
  );
  await page.goto("/tasks/s1");
  const panel = page.locator(".workspace-panel");
  const rows = panel.locator("button.file-open");
  await expect(rows.filter({ hasText: "首页.md" })).toBeVisible();
  expect(new URL((await initial).url()).searchParams.get("limit")).toBe("50");
  const more = panel.getByRole("button", { name: "加载更多" });
  await more.click();
  await expect(panel.getByText("暂时不可用")).toBeVisible();
  await expect(rows.filter({ hasText: "首页.md" })).toBeVisible();
  await panel.getByRole("button", { name: "重新加载" }).click();
  await expect(rows.filter({ hasText: "末页.md" })).toBeVisible();
  await expect(rows.filter({ hasText: ".work" })).toHaveCount(1);
  await expect(more).toHaveCount(0);
  stalled = true;
  const refreshing = page.waitForRequest(
    /projects\/project-1\/files\?area=uploads/,
  );
  await panel.getByRole("button", { name: "刷新文件" }).click();
  await refreshing;
  await expect(rows.filter({ hasText: "末页.md" })).toBeVisible();
  await page.clock.fastForward(16_000);
  await expect(panel.getByText(/目录加载超时/)).toBeVisible();
  stalled = false;
  await panel.getByRole("button", { name: "重新加载" }).click();
  await expect(more).toBeVisible();
  await rows.filter({ hasText: "资料" }).click();
  await expect.poll(() => folderRequests).toBe(1);
  await expect(rows.filter({ hasText: "首页.md" })).toBeVisible();
  await panel.locator(".breadcrumb button").first().click();
  await expect(more).toBeVisible();
  await rows.filter({ hasText: "资料" }).click();
  await expect(rows.filter({ hasText: "子目录.md" })).toBeVisible();
  await expect(rows.filter({ hasText: "首页.md" })).toHaveCount(0);
  await page.clock.fastForward(16_000);
  await expect(panel.getByText(/目录加载超时/)).toHaveCount(0);
});

test("workspace breadcrumb restores the root after opening its artifacts folder", async ({
  page,
  request,
}) => {
  await request.post("http://127.0.0.1:38194/__test/reset");
  await page.addInitScript(() =>
    sessionStorage.setItem("egis_access_token", "test-only"),
  );
  await page.route("**/api/manager/projects/project-1/files?**", (route) => {
    const area = new URL(route.request().url()).searchParams.get("area");
    return route.fulfill({
      json: {
        items:
          area === "uploads"
            ? [
                {
                  name: "项目资料.docx",
                  path: "项目资料.docx",
                  is_directory: false,
                  size: 100,
                  modified_at: "",
                },
              ]
            : [],
      },
    });
  });
  await page.goto("/tasks/s1");
  const panel = page.locator(".workspace-panel");
  await expect(
    panel.locator("button.file-open").filter({ hasText: "项目资料.docx" }),
  ).toBeVisible();
  await panel.locator("button.file-open").filter({ hasText: "产物" }).click();
  await expect(panel.locator(".breadcrumb")).toHaveText("工作空间/产物");
  await expect(panel.getByText("暂无文件", { exact: true })).toBeVisible();
  await panel
    .locator(".breadcrumb")
    .getByRole("button", { name: "工作空间", exact: true })
    .click();
  await expect(panel.locator(".breadcrumb")).toHaveText("工作空间");
  await expect(
    panel.locator("button.file-open").filter({ hasText: "项目资料.docx" }),
  ).toBeVisible();
  await expect(
    panel.locator("button.file-open").filter({ hasText: ".work" }),
  ).toBeVisible();
  await expect(
    panel.locator("button.file-open").filter({ hasText: "产物" }),
  ).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`${theme} workspace shows flat uploads, hidden work and deliveries with correct preview locations`, async ({
    page,
    request,
  }, testInfo) => {
    await request.post("http://127.0.0.1:38194/__test/reset");
    await page.addInitScript((value) => {
      sessionStorage.setItem("egis_access_token", "test-only");
      localStorage.setItem("pension-gpt-theme", value);
    }, theme);
    const entry = (name: string, path = name, is_directory = false) => ({
      name,
      path,
      is_directory,
      size: 100,
      modified_at: "",
    });
    let uploaded = false;
    await page.route("**/api/manager/projects/project-1/files?**", (route) => {
      const query = new URL(route.request().url()).searchParams;
      const area = query.get("area"),
        path = query.get("path") || "";
      if (route.request().method() === "POST") {
        uploaded = true;
        return route.fulfill({
          json: { ...entry("新增资料.txt"), area: "uploads" },
        });
      }
      const items =
        area === "uploads"
          ? path === "资料"
            ? [entry("背景.md", "资料/背景.md")]
            : [
                entry("需求.md"),
                entry("资料", "资料", true),
                ...(uploaded ? [entry("新增资料.txt")] : []),
              ]
          : area === "work"
            ? [entry("generate.py")]
            : [entry("report.md")];
      return route.fulfill({ json: { items } });
    });
    await page.route("**/api/manager/projects/project-1/file?**", (route) => {
      const query = new URL(route.request().url()).searchParams;
      return route.fulfill({
        contentType: "text/plain",
        body: `${query.get("area")}:${query.get("path")}`,
      });
    });
    await page.goto("/tasks/s1");
    const panel = page.locator(".workspace-panel");
    await expect(
      panel.getByRole("button", { name: "uploads", exact: true }),
    ).toHaveCount(0);
    await expect(panel.locator(".file-row")).toHaveText([
      ".work",
      "产物",
      "需求.md1 KB",
      "资料",
    ]);
    await expect(
      panel
        .locator(".file-row.is-hidden-directory")
        .getByRole("button", { name: ".work", exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath(`workspace-tree-${theme}.png`),
    });
    await panel
      .locator("button.file-open")
      .filter({ hasText: /需求.md/ })
      .click();
    await expect(panel.locator(".file-preview:visible")).toContainText(
      "uploads:需求.md",
    );
    await panel.getByRole("tab", { name: "工作空间", exact: true }).click();
    await panel.getByRole("button", { name: "资料", exact: true }).click();
    await expect(panel.locator(".breadcrumb")).toHaveText("工作空间/资料");
    await panel
      .locator("button.file-open")
      .filter({ hasText: /背景.md/ })
      .click();
    await expect(panel.locator(".file-preview:visible")).toContainText(
      "uploads:资料/背景.md",
    );
    await panel.getByRole("tab", { name: "工作空间", exact: true }).click();
    await panel
      .locator(".breadcrumb")
      .getByRole("button", { name: "工作空间", exact: true })
      .click();
    await panel.getByRole("button", { name: ".work", exact: true }).click();
    await expect(panel.locator(".breadcrumb")).toHaveText("工作空间/.work");
    await panel
      .locator("button.file-open")
      .filter({ hasText: /generate.py/ })
      .click();
    await expect(panel.locator(".file-preview:visible")).toContainText(
      "work:generate.py",
    );
    await panel.getByRole("tab", { name: "工作空间", exact: true }).click();
    await panel
      .locator(".breadcrumb")
      .getByRole("button", { name: "工作空间", exact: true })
      .click();
    await panel.locator(".file-row").filter({ hasText: "产物" }).click();
    await panel
      .locator("button.file-open")
      .filter({ hasText: /report.md/ })
      .click();
    await expect(panel.locator(".file-preview:visible")).toContainText(
      "artifacts:report.md",
    );
    await panel.getByRole("tab", { name: "工作空间", exact: true }).click();
    await panel.locator(".list-toolbar input[type=file]").setInputFiles({
      name: "新增资料.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("new"),
    });
    await expect(panel.locator(".breadcrumb")).toHaveText("工作空间");
    await expect(
      panel.locator("button.file-open").filter({ hasText: /新增资料.txt/ }),
    ).toBeVisible();
  });
}

test.describe("paged workspace actions", () => {
  test.beforeEach(async ({ page, request }) => {
    await request.post("http://127.0.0.1:38194/__test/reset");
    await page.addInitScript(() =>
      sessionStorage.setItem("egis_access_token", "test-only"),
    );
    await page.route("**/api/manager/projects/project-1/file?**", (route) =>
      route.fulfill({
        contentType: "text/plain",
        body: "内容 " + new URL(route.request().url()).searchParams.get("path"),
      }),
    );
    const file = (path: string, is_directory = false) => ({
      name: path.split("/").pop(),
      path,
      is_directory,
      size: 12,
      modified_at: "2026-12-16T04:05:06Z",
    });
    let deleted = false;
    await page.route("**/api/manager/projects/project-1/files?**", (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (route.request().method() === "DELETE") {
        deleted = true;
        return route.fulfill({ status: 204 });
      }
      if (deleted)
        return route.fulfill({ status: 503, json: { detail: "刷新失败" } });
      if (params.get("path") === "图表")
        return route.fulfill({ json: { items: [file("图表/报告.md")] } });
      if (params.get("cursor"))
        return route.fulfill({ json: { items: [file("末页.md")] } });
      return route.fulfill({
        json: {
          items: [
            file("图表", true),
            ...Array.from({ length: 49 }, (_, n) => file(`资料${n}.md`)),
          ],
          next_cursor: "f:资料48.md",
        },
      });
    });
    await page.goto("/tasks/s1");
  });

  test("preview returns to the same page and scroll position", async ({
    page,
  }) => {
    const panel = page.locator(".workspace-panel");
    await panel.getByRole("button", { name: "加载更多" }).click();
    const last = panel.locator(".file-open").filter({ hasText: "末页.md" });
    await last.click();
    await expect(panel.locator(".file-preview:visible")).toContainText(
      "内容 末页.md",
    );
    await panel.getByRole("tab", { name: "工作空间" }).click();
    await expect
      .poll(() => panel.locator(".file-tree").evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0);
    await expect(last).toBeInViewport();
    await expect(panel.getByRole("button", { name: "加载更多" })).toHaveCount(
      0,
    );
  });

  test("delete stays removed when refresh fails and stale rows are protected", async ({
    page,
  }) => {
    const panel = page.locator(".workspace-panel");
    await panel.locator(".file-row").filter({ hasText: "资料0.md" }).hover();
    await panel.getByRole("button", { name: "删除资料0.md" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "删除", exact: true })
      .click();
    await expect(panel.getByText("刷新失败")).toBeVisible();
    await expect(
      panel.locator(".file-open").filter({ hasText: "资料0.md" }),
    ).toHaveCount(0);
    await expect(
      panel.getByRole("button", { name: "删除资料1.md" }),
    ).toBeDisabled();
  });

  test("a failed download keeps selection and never emits a partial archive", async ({
    page,
  }) => {
    const panel = page.locator(".workspace-panel");
    const downloads: string[] = [];
    page.on("download", (download) =>
      downloads.push(download.suggestedFilename()),
    );
    await page.route(
      "**/api/manager/projects/project-1/file?**",
      (route) =>
        route.fulfill({ status: 403, json: { detail: "文件已不可访问" } }),
      { times: 1 },
    );
    await panel.getByRole("button", { name: "多选" }).click();
    const checked = panel.getByRole("checkbox", { name: "选择资料0.md" });
    await checked.check();
    const save = panel.getByRole("button", { name: /打包下载/ });
    await save.click();
    await expect(panel.getByRole("alert")).toContainText("文件已不可访问");
    await expect(checked).toBeChecked();
    expect(downloads).toEqual([]);
    const next = page.waitForEvent("download");
    await save.click();
    expect((await next).suggestedFilename()).toMatch(/\.zip$/);
  });

  test("downloads selected files and a folder across pages as a real ZIP", async ({
    page,
  }, testInfo) => {
    const { readFile } = await import("node:fs/promises");
    const { unzipSync, strFromU8 } = await import("fflate");
    const panel = page.locator(".workspace-panel");
    await expect(panel.locator(".file-row time").first()).toContainText(
      "2026-12-16",
    );
    await panel.getByRole("button", { name: "多选" }).click();
    await panel.getByRole("checkbox", { name: "选择图表" }).check();
    await panel.getByRole("checkbox", { name: "选择资料0.md" }).check();
    await page.screenshot({
      path: testInfo.outputPath("workspace-select.png"),
    });
    await panel.getByRole("button", { name: "加载更多" }).click();
    await panel.getByRole("checkbox", { name: "选择末页.md" }).check();
    const getting = page.waitForEvent("download");
    await panel.getByRole("button", { name: /打包下载.*3/ }).click();
    const download = await getting;
    expect(download.suggestedFilename()).toMatch(/\.zip$/);
    const archive = unzipSync(await readFile(await download.path()));
    expect(
      Object.keys(archive)
        .filter((key) => !key.endsWith("/"))
        .sort(),
    ).toEqual(["图表/报告.md", "末页.md", "资料0.md"].sort());
    for (const path of ["图表/报告.md", "末页.md", "资料0.md"])
      expect(strFromU8(archive[path]!)).toBe("内容 " + path);
  });
});
