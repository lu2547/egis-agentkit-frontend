import { ApiError } from "../api/http";

const messages: Record<string, string> = {
  authentication: "登录或模型凭据已失效，请重新登录或联系管理员。",
  permission: "当前账号没有调用该服务的权限，请联系管理员。",
  rate_limit: "服务请求过于频繁或额度已用尽，请稍后重试。",
  invalid_request: "服务无法处理当前请求，请调整输入后再试。",
  upstream: "上游服务暂时不可用，请稍后重试。",
  connection: "连接服务失败或等待超时，请检查网络后重试。",
  conflict: "会话状态已更新，请刷新查看进度。",
  not_found: "会话或资源已不存在，请刷新后查看。",
  internal: "处理过程中遇到内部错误，请稍后重试。",
  setup: "会话准备失败，请检查模型、工具或工作区配置。",
  unknown: "本次处理意外中断。请展开过程查看执行记录后重试。",
};

// The tool-loop middleware emits this bounded template for a registered tool.
const toolLoopNotice =
  /^工具 [A-Za-z0-9_-]{1,128} (?:连续返回相同结果|重复返回相同的终态错误|持续查询同一任务且进度未变|两个调用交替执行且结果未变|持续重复读取本轮已返回且内容相同的图片)（[1-9][0-9]{0,5} 次），已停止本轮回复。$/u;

export function replyErrorText(
  error?: { type?: string; message?: string } | null,
) {
  if (!error) return "";
  // EGIS sends short user-facing Chinese explanations for sandbox and model failures.
  const detail = error.message?.trim();
  if (
    detail &&
    detail.length <= 180 &&
    (/^[\p{Script=Han}0-9，。！？、：；…（） ]+$/u.test(detail) ||
      toolLoopNotice.test(detail))
  )
    return detail;
  return messages[error.type || "unknown"] ?? messages.unknown!;
}

export function chatErrorText(error: unknown) {
  const status = error instanceof ApiError ? error.status : 0;
  const type =
    {
      401: "authentication",
      403: "permission",
      429: "rate_limit",
      404: "not_found",
      409: "conflict",
      400: "invalid_request",
      422: "invalid_request",
    }[status] ??
    (status >= 500 ? "upstream" : status ? "unknown" : "connection");
  return replyErrorText({
    type,
    message: error instanceof Error ? error.message : "",
  });
}
