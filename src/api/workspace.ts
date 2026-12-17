import { requestRaw } from "./http";
import { manager, workspacePath } from "./manager";
import type { WorkspaceFile } from "../types/api";

export function downloadWorkspaceFile(
  projectId: string,
  file: WorkspaceFile,
  signal: AbortSignal,
) {
  return requestRaw(
    `${workspacePath(projectId)}/file`,
    { signal },
    {
      area: file.area || "uploads",
      path: file.path,
    },
  );
}

// Stream one authorized file at a time. Keep only ZIP chunks, never a second
// uncompressed copy of the entire selection or a recursive project listing.
export async function workspaceArchive(
  projectId: string,
  selection: WorkspaceFile[],
  signal: AbortSignal,
  onFile: (name: string) => void,
) {
  const { Zip, ZipPassThrough } = await import("fflate");
  const parts: BlobPart[] = [];
  const names = new Set<string>();
  let bytes = 0;
  const archive = new Zip((error, data) => {
    if (error) throw error;
    bytes += data.byteLength;
    if (bytes >= 0xffffffff)
      throw new Error("压缩包超过 ZIP 格式限制，请分批下载。");
    parts.push(data);
  });
  async function append(file: WorkspaceFile, prefix: string) {
    signal.throwIfAborted();
    const name = file.name;
    if (
      !name ||
      name === "." ||
      name === ".." ||
      /[\\/\0]/.test(name) ||
      /^[A-Za-z]:/.test(name)
    )
      throw new Error("文件名不适合打包，请检查后重试。");
    const entry = prefix + name + (file.is_directory ? "/" : "");
    if (names.has(entry)) throw new Error("文件列表已变化，请刷新后重试。");
    if (names.size >= 65534)
      throw new Error("文件数量超过 ZIP 格式限制，请分批下载。");
    names.add(entry);
    const stream = new ZipPassThrough(entry);
    const date = new Date(file.modified_at);
    if (date.getFullYear() >= 1980 && date.getFullYear() < 2100)
      stream.mtime = date;
    archive.add(stream);
    if (file.is_directory) {
      stream.push(new Uint8Array(), true);
      let cursor: string | undefined;
      do {
        const page = await manager.files(
          projectId,
          file.area || "uploads",
          file.path,
          signal,
          false,
          { limit: 100, cursor },
        );
        for (const child of page.items)
          await append({ ...child, area: file.area }, entry);
        cursor = page.next_cursor || undefined;
      } while (cursor);
      return;
    }
    onFile(entry);
    const response = await downloadWorkspaceFile(projectId, file, signal);
    const reader = response.body?.getReader();
    if (!reader) throw new Error(`无法读取 ${entry}`);
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      stream.push(value);
    }
    stream.push(new Uint8Array(), true);
  }
  try {
    for (const file of selection) await append(file, "");
    signal.throwIfAborted();
    archive.end();
    return new Blob(parts, { type: "application/zip" });
  } catch (error) {
    archive.terminate();
    throw error;
  }
}
