import { AssistantMsg } from "@agentscope-ai/agentscope/message";
import { expect, test, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const reply = AssistantMsg({ name: "analyst", content: "媒体文件已生成。" });
reply.finished_at = reply.created_at;

test.beforeEach(async ({ page, request }) => {
  await request.post("/api/__test/reset");
  await request.post("/api/__test/messages", {
    data: { session_id: "s1", messages: [reply] },
  });
  await page.addInitScript(() =>
    sessionStorage.setItem("egis_access_token", "test-only"),
  );
});

async function artifactCard(
  page: Page,
  name: string,
  body: Buffer,
  contentType: string,
  responseETag?: () => string | undefined,
) {
  const path = `演示/${name}`;
  await page.route("**/api/manager/tasks/s1/artifacts", (route) =>
    route.fulfill({
      json: {
        items: [
          {
            reply_id: reply.id,
            area: "artifacts",
            name,
            path,
            size: body.length,
            is_directory: false,
            modified_at: reply.created_at,
          },
        ],
      },
    }),
  );
  await page.route("**/api/manager/projects/project-1/file?**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get("area") !== "artifacts" || params.get("path") !== path)
      return route.fulfill({ status: 404 });
    const etag = responseETag?.();
    return route.fulfill({ body, contentType, headers: etag ? { etag } : {} });
  });
  await page.goto("/tasks/s1");
  const card = page.locator(".artifact-card").filter({ hasText: name });
  await expect(card).toBeVisible();
  return card;
}

function recordDocumentPreviewRequests(page: Page) {
  const urls: string[] = [];
  page.on("request", (request) => {
    if (
      /\/project-1\/(?:preview|presentation|preview-options)(?:\?|$)/.test(
        request.url(),
      )
    )
      urls.push(request.url());
  });
  return urls;
}

for (const fixture of ["animated.gif", "still.gif"]) {
  test(`the generated ${fixture} displays the original image inline`, async ({
    page,
  }) => {
    const body = readFileSync(`tests/fixtures/${fixture}`);
    const name = fixture.toUpperCase();
    const card = await artifactCard(
      page,
      name,
      body,
      "application/octet-stream",
    );
    const documentRequests = recordDocumentPreviewRequests(page);
    await card.click();
    const preview = page.locator(".file-preview:visible");
    const image = preview.getByRole("img", { name: `演示/${name}` });
    await expect(image).toBeVisible();
    await expect
      .poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth))
      .toBe(16);
    expect(documentRequests).toEqual([]);
    await expect(
      preview.getByRole("navigation", { name: "文件框选引用" }),
    ).toHaveCount(0);
    await expect(preview.getByRole("button", { name: "加入对话" })).toHaveCount(
      0,
    );
    const info = await image.evaluate(async (el: HTMLImageElement) => {
      const blob = await (await fetch(el.src)).blob();
      const digest = await crypto.subtle.digest(
        "SHA-256",
        await blob.arrayBuffer(),
      );
      return {
        type: blob.type,
        hash: Array.from(new Uint8Array(digest), (b) =>
          b.toString(16).padStart(2, "0"),
        ).join(""),
      };
    });
    expect(info).toEqual({
      type: "image/gif",
      hash: createHash("sha256").update(body).digest("hex"),
    });
    if (fixture === "animated.gif") {
      const first = await image.screenshot();
      await expect
        .poll(async () => (await image.screenshot()).equals(first))
        .toBe(false);
    }
  });
}

test("a generated MP4 plays and seeks in the workspace without document conversion or capture", async ({
  page,
}) => {
  const card = await artifactCard(
    page,
    "成片.MP4",
    readFileSync("tests/fixtures/clip.mp4"),
    "application/octet-stream",
  );
  const documentRequests = recordDocumentPreviewRequests(page);
  await card.click();
  const preview = page.locator(".file-preview:visible");
  const video = page.locator(".file-preview video");
  await expect(video).toBeVisible();
  await expect(video).toHaveJSProperty("controls", true);
  await expect(video).toHaveJSProperty("videoWidth", 64);
  await expect(video).toHaveJSProperty("duration", 2);
  await expect(
    preview.getByRole("navigation", { name: "文件框选引用" }),
  ).toHaveCount(0);
  expect(documentRequests).toEqual([]);
  await video.evaluate((el: HTMLVideoElement) => el.play());
  await expect
    .poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime))
    .toBeGreaterThan(0);
  await page.getByRole("tab", { name: "工作空间", exact: true }).click();
  await expect(video).toHaveJSProperty("paused", true);
  await page.getByRole("tab", { name: "成片.MP4", exact: true }).click();
  await video.evaluate((el: HTMLVideoElement) => {
    el.currentTime = 1.5;
  });
  await expect(video).toHaveJSProperty("seeking", false);
  await expect(video).toHaveJSProperty("currentTime", 1.5);
});

test("an undecodable MP4 offers its original file for download", async ({
  page,
}) => {
  const body = Buffer.from("incomplete mp4");
  const card = await artifactCard(page, "未完成.mp4", body, "video/mp4");
  await card.click();
  const preview = page.locator(".file-preview:visible");
  await expect(preview).toContainText("无法播放");
  const result = page.waitForEvent("download");
  await preview.getByRole("link", { name: "下载文件" }).click();
  const download = await result;
  expect(download.suggestedFilename()).toBe("未完成.mp4");
  expect(readFileSync((await download.path())!)).toEqual(body);
});

test("refreshing a video trusts only a strong SHA-256 ETag and preserves the playhead", async ({
  page,
}) => {
  const body = readFileSync("tests/fixtures/clip.mp4");
  const strong = `"${createHash("sha256").update(body).digest("hex")}"`;
  let etag: string | undefined = strong;
  const card = await artifactCard(
    page,
    "成片.mp4",
    body,
    "video/mp4",
    () => etag,
  );
  const hashes = await page.evaluateHandle(() => {
    const lengths: number[] = [];
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    crypto.subtle.digest = (algorithm, data) => {
      lengths.push(data.byteLength);
      return digest(algorithm, data);
    };
    return lengths;
  });
  await card.click();
  const video = page.locator(".file-preview video");
  await expect(video).toHaveJSProperty("duration", 2);
  expect(await hashes.jsonValue()).toEqual([]);
  await video.evaluate((el: HTMLVideoElement) => {
    el.currentTime = 1.5;
  });
  await expect(video).toHaveJSProperty("seeking", false);
  const source = await video.getAttribute("src");
  const expectedHashes: number[] = [];
  for (const tag of [undefined, `W/${strong}`, '"opaque-tag"', strong]) {
    etag = tag;
    if (etag !== strong) expectedHashes.push(body.length);
    const read = page.waitForResponse((response) =>
      response.url().includes("/project-1/file?"),
    );
    await page.getByRole("button", { name: "刷新文件", exact: true }).click();
    await (await read).finished();
    await expect.poll(() => hashes.jsonValue()).toEqual(expectedHashes);
    await expect(video).toHaveAttribute("src", source!);
    await expect(video).toHaveJSProperty("currentTime", 1.5);
  }
});
