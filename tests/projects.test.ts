import { beforeEach, describe, expect, it, vi } from "vitest";
import { manager } from "../src/api/manager";
import { downloadWorkspaceFile } from "../src/api/workspace";

describe("project API targeting", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset().mockImplementation(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("sessionStorage", { getItem: () => "token" });
  });
  it("creates projects and places new conversations inside the selected project", async () => {
    await manager.createProject("客户服务");
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/manager/projects");
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1].body)).toEqual({
      project_name: "客户服务",
    });
    await manager.createTask(
      { definition_id: "personal", resource_view_type: "private" },
      undefined,
      "default",
      "p 1",
    );
    expect(JSON.parse(fetchMock.mock.calls[1]?.[1].body)).toMatchObject({
      project_id: "p 1",
    });
  });
  it("targets project files and downloads using the project ID", async () => {
    await manager.files("p 1", "uploads", "资料");
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "/api/manager/projects/p%201/files?area=uploads&path=%E8%B5%84%E6%96%99",
    );
    await downloadWorkspaceFile(
      "p 1",
      {
        name: "f",
        area: "work",
        path: "a/f",
        is_directory: false,
        size: 1,
        modified_at: "",
      },
      new AbortController().signal,
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "/api/manager/projects/p%201/file?area=work&path=a%2Ff",
    );
  });
});
