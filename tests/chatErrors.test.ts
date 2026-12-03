import { expect, it } from "vitest";
import { replyErrorText } from "../src/domain/chatErrors";

it("keeps the tool name, exact stop reason and count from a tool-loop failure", () => {
  const detail = "工具 Bash 连续返回相同结果（10 次），已停止本轮回复。";
  expect(replyErrorText({ type: "internal", message: detail })).toBe(detail);
  expect(
    replyErrorText({
      type: "internal",
      message:
        "工具 Bash traceback/private.token 连续返回相同结果（10 次），已停止本轮回复。",
    }),
  ).toBe("处理过程中遇到内部错误，请稍后重试。");
});
