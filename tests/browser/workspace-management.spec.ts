import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page, request }) => {
  await request.post("http://127.0.0.1:38194/__test/reset");
  await page.addInitScript(() =>
    sessionStorage.setItem("egis_access_token", "test-only"),
  );
});
function entry(name: string, is_directory = false, parent = "") {
  return { name, path: parent + name, is_directory, size: 2, modified_at: "" };
}
test("create a folder in the displayed directory, resolve a conflict and upload into it", async ({
  page,
}) => {
  let created = false,
    uploaded = false;
  const creates: unknown[] = [];
  await page.route("**/api/manager/projects/project-1/files?**", (route) => {
    const req = route.request(),
      p = new URL(req.url()).searchParams.get("path");
    if (req.method() === "POST") {
      expect(p).toBe("资料/新版");
      uploaded = true;
      return route.fulfill({ json: entry("文件.txt", false, "资料/新版/") });
    }
    const items =
      p === "资料/新版"
        ? uploaded
          ? [entry("文件.txt", false, "资料/新版/")]
          : []
        : p === "资料"
          ? created
            ? [entry("新版", true, "资料/")]
            : []
          : [entry("资料", true)];
    return route.fulfill({ json: { items } });
  });
  await page.route("**/api/manager/projects/project-1/folders", (route) => {
    const body = route.request().postDataJSON();
    creates.push(body);
    if (body.name === "同名")
      return route.fulfill({
        status: 409,
        json: { detail: "同名文件或文件夹已存在" },
      });
    created = true;
    return route.fulfill({ status: 201, json: entry("新版", true, "资料/") });
  });
  await page.goto("/tasks/s1");
  const panel = page.locator(".workspace-panel");
  await panel.getByRole("button", { name: "资料", exact: true }).click();
  await expect(panel.locator(".breadcrumb")).toHaveText("工作空间/资料");
  await panel.getByRole("button", { name: "新建文件夹" }).click();
  const dialog = page.getByRole("dialog", { name: "新建文件夹" });
  const input = dialog.getByRole("textbox", { name: "文件夹名称" });
  await expect(input).toBeFocused();
  await input.fill("../错误");
  await expect(dialog.getByRole("button", { name: "创建" })).toBeDisabled();
  await input.fill("同名");
  await input.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("已存在");
  await input.fill(" 新版 ");
  await input.press("Enter");
  await expect(dialog).toHaveCount(0);
  expect(creates).toEqual(
    ["同名", "新版"].map((name) => ({ area: "uploads", path: "资料", name })),
  );
  await panel.getByRole("button", { name: "新版", exact: true }).click();
  await expect(panel.locator(".breadcrumb")).toHaveText("工作空间/资料/新版");
  await panel.locator(".list-toolbar input[type=file]").setInputFiles({
    name: "文件.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hi"),
  });
  await expect(panel.locator(".file-open")).toContainText("文件.txt");
  await expect(panel.locator(".breadcrumb")).toHaveText("工作空间/资料/新版");
});

test("Escape restores bulk delete focus without a mouse ring and preserves keyboard focus", async ({
  page,
}) => {
  await page.route("**/api/manager/projects/project-1/files?**", (route) =>
    route.fulfill({ json: { items: [entry("草稿.md")] } }),
  );
  await page.goto("/tasks/s1");
  const panel = page.locator(".workspace-panel");
  await panel.getByRole("button", { name: "多选", exact: true }).click();
  await panel.getByRole("checkbox", { name: "全选已加载" }).check();
  const remove = panel.getByRole("button", { name: /批量删除/ });
  const dialog = page.getByRole("dialog", { name: "批量删除" });
  await remove.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(remove).toBeFocused();
  await expect(remove).toHaveCSS("outline-style", "none");

  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(remove).toBeFocused();
  await expect(remove).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(remove).toBeFocused();
  await expect(remove).toHaveCSS("outline-style", "solid");
});

test("bulk delete excludes virtual folders, confirms once and retries only failures", async ({
  page,
}) => {
  const requests: unknown[] = [];
  await page.route("**/api/manager/projects/project-1/files?**", (route) =>
    route.fulfill({
      json: {
        items: [
          ...(requests.length ? [] : [entry("旧资料", true)]),
          ...(requests.length > 1 ? [] : [entry("草稿.md")]),
        ],
      },
    }),
  );
  await page.route(
    "**/api/manager/projects/project-1/files/batch-delete",
    (route) => {
      requests.push(route.request().postDataJSON());
      return route.fulfill({
        json:
          requests.length === 1
            ? {
                deleted: ["旧资料"],
                failed: [{ path: "草稿.md", message: "文件暂时被占用" }],
              }
            : { deleted: ["草稿.md"], failed: [] },
      });
    },
  );
  await page.goto("/tasks/s1");
  const panel = page.locator(".workspace-panel");
  await panel.getByRole("button", { name: "多选", exact: true }).click();
  const remove = panel.getByRole("button", { name: /批量删除/ });
  await expect(remove).toBeDisabled();
  await panel.getByRole("checkbox", { name: "全选已加载" }).check();
  await remove.click();
  const dialog = page.getByRole("dialog", { name: "批量删除" });
  await expect(dialog).toContainText("2 项");
  await expect(dialog).toContainText("全部内容");
  await expect(dialog).toContainText("旧资料");
  await dialog.getByRole("button", { name: "取消" }).click();
  expect(requests).toHaveLength(0);
  await remove.click();
  await dialog.getByRole("button", { name: "删除", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("草稿.md");
  await expect(dialog.getByRole("alert")).toContainText("文件暂时被占用");
  await expect(
    panel.locator(".file-open").filter({ hasText: "旧资料" }),
  ).toHaveCount(0);
  await dialog.getByRole("button", { name: "重试" }).click();
  await expect(dialog).toHaveCount(0);
  expect(requests).toEqual(
    [["旧资料", "草稿.md"], ["草稿.md"]].map((names) => ({
      area: "uploads",
      path: "",
      names,
    })),
  );
  await expect(panel.locator(".file-row")).toHaveText([".work", "产物"]);
});

test("multiple uploads keep their folder and continue past conflicts and failures", async ({
  page,
}) => {
  const saved: string[] = [];
  const attempts: string[] = [];
  await page.route(
    "**/api/manager/projects/project-1/files?**",
    async (route) => {
      const req = route.request(),
        query = new URL(req.url()).searchParams;
      if (req.method() !== "POST") {
        const items =
          query.get("path") === "资料"
            ? saved.map((n) => entry(n, false, "资料/"))
            : [entry("资料", true)];
        return route.fulfill({ json: { items } });
      }
      const name = req
        .postDataBuffer()!
        .toString()
        .match(/filename="([^"]+)"/)![1]!;
      const overwrite = query.get("overwrite") === "true";
      attempts.push([query.get("path"), name, overwrite].join("|"));
      if (name === "失败.txt")
        return route.fulfill({
          status: 413,
          json: { detail: "文件超过大小限制" },
        });
      if (!overwrite && name !== "新增.txt")
        return route.fulfill({
          status: 409,
          json: { code: "upload_name_conflict", detail: "已存在" },
        });
      saved.push(name);
      return route.fulfill({ json: entry(name, false, "资料/") });
    },
  );
  await page.goto("/tasks/s1");
  const panel = page.locator(".workspace-panel");
  await panel.getByRole("button", { name: "资料", exact: true }).click();
  await expect(panel.locator(".breadcrumb")).toHaveText("工作空间/资料");
  const input = panel.locator(".list-toolbar input[type=file]");
  await expect(input).toHaveJSProperty("multiple", true);
  const names = ["跳过.txt", "失败.txt", "替换.txt", "新增.txt"];
  await input.setInputFiles(
    names.map((name) => ({
      name,
      mimeType: "text/plain",
      buffer: Buffer.from(name),
    })),
  );
  const overwrite = page.getByRole("dialog", { name: "覆盖同名文件" });
  await expect(overwrite).toContainText("跳过.txt");
  await expect(panel.locator(".upload")).toContainText("1/4");
  await overwrite.getByRole("button", { name: "取消", exact: true }).click();
  await expect(overwrite).toContainText("替换.txt");
  await expect(panel.locator(".upload")).toContainText("3/4");
  await overwrite.getByRole("button", { name: "覆盖", exact: true }).click();
  await expect(panel.getByRole("alert")).toContainText("跳过.txt");
  await expect(panel.getByRole("alert")).toContainText("失败.txt");
  await expect(panel.getByRole("alert")).toContainText("文件超过大小限制");
  await expect(panel.locator(".file-open")).toHaveText([
    "替换.txt1 KB",
    "新增.txt1 KB",
  ]);
  await expect(input).toBeEnabled();
  await expect(input).toHaveValue("");
  expect(attempts).toEqual([
    "资料|跳过.txt|false",
    "资料|失败.txt|false",
    "资料|替换.txt|false",
    "资料|替换.txt|true",
    "资料|新增.txt|false",
  ]);
});
