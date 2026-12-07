import type {
  ContentBlock,
  Msg,
  ToolCallBlock,
  ToolResultBlock,
} from "@agentscope-ai/agentscope/message";
import { marked } from "marked";
import { expertTrialDestination, trialDraft } from "./expertTrial";

export type ActivityStatus =
  | "pending"
  | "waiting"
  | "running"
  | "success"
  | "error"
  | "interrupted"
  | "denied"
  | "incomplete";
export interface ProcessActivity {
  id: string;
  kind: "tool" | "thinking";
  title: string;
  rawName: string;
  summary: string;
  status: ActivityStatus;
  statusLabel: string;
  startedAt?: string;
  input: string;
  output: string;
  knowledgeSearch?: KnowledgeSearchResult;
}

export const knowledgeSourceLabels = { doc: "文档", wiki: "Wiki", web: "网页" } as const;
type KnowledgeSource = keyof typeof knowledgeSourceLabels;
export interface KnowledgeReference {
  index: number;
  source: KnowledgeSource;
  title: string;
  url?: string;
  kb?: string;
  snippet: string;
  kb_id?: string;
  doc_id?: string;
  node_id?: string;
  parent_id?: string;
  ver?: string;
  cpath?: string;
  chunk?: string;
}
interface KnowledgeSearchResult {
  answers: { source: KnowledgeSource; answer: string }[];
  references: KnowledgeReference[];
}
export interface ActivityGroup {
  type: "activities";
  id: string;
  toolCount: number;
  items: ProcessActivity[];
}
export type ProcessEntry =
  ActivityGroup | { type: "text" | "hint"; id: string; text: string };

const toolTitles: Record<string, string> = {
  Read: "读取文件",
  Write: "写入文件",
  Edit: "修改文件",
  Glob: "查找文件",
  Grep: "搜索内容",
  Bash: "执行命令",
  PowerShell: "执行命令",
  WebSearch: "搜索网页",
  WebFetch: "读取网页",
  KnowledgeBaseSearch: "搜索知识",
  Skill: "使用技能",
  CreateSkill: "创建技能",
  CreatePersonalExpert: "创建个人专家",
  InstallSkillPackage: "安装技能",
  CreateScheduledTask: "创建定时任务",
  RunScheduledTask: "测试运行定时任务",
  DeleteScheduledTask: "删除定时任务",
  TeamSay: "联系团队成员",
};
export function toolTitle(name: string) {
  return Object.hasOwn(toolTitles, name) ? toolTitles[name] : name;
}
function excerpt(value: string) {
  return value.replace(/\s+/g, " ").trim().slice(0, 160);
}
function bounded(value: string) {
  const limit = 65536;
  return value.length > limit
    ? value.slice(0, limit) + "\n… 内容较长，详情仅显示前 65,536 个字符。"
    : value;
}
function formattedInput(input: string) {
  try {
    return bounded(JSON.stringify(JSON.parse(input), null, 2));
  } catch {
    return bounded(input);
  }
}
function toolSummary(
  call: ToolCallBlock,
  skillNames?: ReadonlyMap<string, string>,
) {
  try {
    const input = JSON.parse(call.input) as Record<string, unknown>;
    if (call.name === "Skill") {
      return typeof input.skill === "string"
        ? excerpt(skillNames?.get(input.skill) ?? "")
        : "";
    }
    if (typeof input.file_path === "string") {
      const filename = input.file_path.split(/[\\/]/).pop() || input.file_path;
      return excerpt(
        filename +
          (typeof input.pages === "string" ? ` · 第 ${input.pages} 页` : ""),
      );
    }
    for (const key of ["command", "query", "pattern", "url", "path", "to"]) {
      if (typeof input[key] === "string") return excerpt(input[key]);
    }
  } catch {
    /* Incomplete streaming arguments have no stable summary yet. */
  }
  return "";
}
function readableOutput(result?: ToolResultBlock) {
  if (!result) return "";
  if (typeof result.output === "string") return bounded(result.output);
  return bounded(
    result.output
      .map((block) =>
        block.type === "text"
          ? block.text
          : `[附件：${block.name || block.source.media_type}]`,
      )
      .join("\n"),
  );
}
function knowledgeSearchResult(
  result?: ToolResultBlock,
): KnowledgeSearchResult | undefined {
  if (result?.name !== "KnowledgeBaseSearch" || result.state !== "success")
    return;
  const data = result.metadata?.knowledge_search as
    Partial<KnowledgeSearchResult> | undefined;
  const answers = Array.isArray(data?.answers)
    ? data.answers.filter(
        (answer) =>
          answer && Object.hasOwn(knowledgeSourceLabels, answer.source) &&
          typeof answer.answer === "string",
      )
    : [];
  const references = Array.isArray(data?.references)
    ? data.references.filter(
        (ref) =>
          ref && Object.hasOwn(knowledgeSourceLabels, ref.source) &&
          Number.isSafeInteger(ref.index) &&
          ref.index > 0 &&
          typeof ref.title === "string" &&
          (ref.url === undefined || typeof ref.url === "string") &&
          (ref.kb === undefined || typeof ref.kb === "string") &&
          typeof ref.snippet === "string",
      )
    : [];
  if (answers.length || references.length) return { answers, references };
}

/** 回答完成后只展示正文明确引用的来源，检索命中本身不算引用。 */
export function replyKnowledgeReferences(message: Msg): KnowledgeReference[] {
  if (!message.finished_at || (message.finished_reason && message.finished_reason !== "completed")) return [];
  const answer = presentTurn(message).answer;
  if (!answer.trim()) return [];
  const indices = new Set<number>();
  const titles = new Set<string>();
  const linkedUrls = new Set<string>();
  marked.walkTokens(marked.lexer(answer), (token) => {
    if (token.type === "link") {
      titles.add(token.text);
      linkedUrls.add(token.href);
    }
    if (token.type !== "text" || token.tokens?.length) return;
    for (const match of token.text.matchAll(/\[\^?\s*(\d+(?:\s*[,，、]\s*\d+)*)\s*\]|【\s*(\d+(?:\s*[,，、]\s*\d+)*)\s*】/g))
      for (const value of (match[1] || match[2]!).split(/[,，、]/)) indices.add(Number(value.trim()));
    for (const match of token.text.matchAll(/《([^》]+)》|「([^」]+)」|【([^】]+)】/g))
      titles.add((match[1] || match[2] || match[3]!).trim());
  });
  const results = new Map(
    message.content
      .filter((block): block is ToolResultBlock => block.type === "tool_result")
      .map((block) => [block.id, block]),
  );
  const references = new Map<string, KnowledgeReference>();
  const numbered = new Map<number, Set<string>>();
  for (const result of results.values()) {
    for (const reference of knowledgeSearchResult(result)?.references ?? []) {
      const key = JSON.stringify([
        reference.source,
        reference.kb_id ?? reference.kb,
        reference.doc_id ?? reference.url ?? reference.title,
        reference.node_id,
        reference.chunk,
        reference.ver,
        reference.cpath,
        reference.snippet,
      ]);
      if (!references.has(key)) references.set(key, reference);
      const candidates = numbered.get(reference.index) ?? new Set<string>();
      candidates.add(key);
      numbered.set(reference.index, candidates);
    }
  }
  const cited = new Set<string>();
  for (const index of indices) {
    const candidates = numbered.get(index);
    // 多次检索可能重用编号；没有唯一关联时不猜测引用的是哪一段。
    if (candidates?.size === 1) cited.add([...candidates][0]!);
  }
  return [...references].filter(([key, reference]) => {
    if (cited.has(key)) return true;
    return reference.source === "web" && reference.url
      ? linkedUrls.has(reference.url)
      : titles.has(reference.title);
  }).map(([, reference]) => reference);
}
function toolStatus(
  message: Msg,
  call: ToolCallBlock,
  result?: ToolResultBlock,
): Pick<ProcessActivity, "status" | "statusLabel"> {
  const terminal = result?.state;
  if (terminal && terminal !== "running")
    return {
      status: terminal,
      statusLabel: {
        success: "已完成",
        error: "执行失败",
        interrupted: "已停止",
        denied: "已拒绝",
      }[terminal],
    };
  if (message.finished_at) {
    if (message.finished_reason === "interrupted")
      return { status: "interrupted", statusLabel: "已停止" };
    if (message.finished_reason === "error")
      return { status: "error", statusLabel: "执行失败" };
    return { status: "incomplete", statusLabel: "未返回结果" };
  }
  if (call.state === "asking")
    return { status: "waiting", statusLabel: "等待确认" };
  if (call.state === "submitted")
    return { status: "waiting", statusLabel: "等待外部执行" };
  if (result?.state === "running")
    return { status: "running", statusLabel: "执行中" };
  return {
    status: "pending",
    statusLabel: call.finished_at ? "等待执行" : "准备调用",
  };
}
function hintText(block: Extract<ContentBlock, { type: "hint" }>) {
  if (block.source === "chat_input_steering") return "";
  const value =
    typeof block.hint === "string"
      ? block.hint
      : block.hint
          .filter((b) => b.type === "text")
          .map((b) => b.text)
          .join("\n");
  return /<system-reminder(?:\s|>)/i.test(value) ? "" : value;
}

// A successful tool can be the only source of a trial when the final answer omits its link.
export function missingExpertTrials(results: Iterable<ToolResultBlock>, answer: string) {
  const trials = new Map<string, NonNullable<ReturnType<typeof trialDraft>>>();
  for (const block of results) {
    if (block.name !== "CreatePersonalExpert" || block.state !== "success")
      continue;
    const trial = block.metadata?.expert_trial;
    if (!trial || typeof trial !== "object" || Array.isArray(trial)) continue;
    const data = trial as Record<string, unknown>;
    const draft = trialDraft(
      data.definition_id,
      data.resource_version,
      data.prompt,
    );
    if (draft) trials.set(draft.path + ":" + draft.query.version, draft);
  }
  if (trials.size) {
    marked.walkTokens(marked.lexer(answer), (token) => {
      if (token.type !== "link") return;
      const draft = expertTrialDestination(token.href);
      if (draft) trials.delete(draft.path + ":" + draft.query.version);
    });
  }
  return [...trials.values()];
}

/** Derive an immutable display view; native SDK events and message ordering stay intact. */
export function presentTurn(
  message: Msg,
  skillNames?: ReadonlyMap<string, string>,
) {
  const results = new Map(
    message.content
      .filter((b): b is ToolResultBlock => b.type === "tool_result")
      .map((b) => [b.id, b]),
  );
  const visible = message.content.filter(
    (block) =>
      block.type === "tool_call" ||
      block.type === "thinking" ||
      (block.type === "text" && block.text.trim()) ||
      (block.type === "hint" && hintText(block).trim()),
  );
  // Text before a later tool/thinking block is commentary, not the answer.
  // Status hints are separate notes; a trailing hint must not hide the answer.
  let answerStart = visible.length;
  while (
    answerStart > 0 &&
    (visible[answerStart - 1]?.type === "text" ||
      visible[answerStart - 1]?.type === "hint")
  )
    answerStart--;
  const answer = visible
    .slice(answerStart)
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n\n");
  const entries: ProcessEntry[] = [];
  const seenCalls = new Set<string>();
  let toolCount = 0;
  function appendActivity(activity: ProcessActivity) {
    let group = entries.at(-1);
    if (!group || group.type !== "activities") {
      group = {
        type: "activities",
        id: `group:${activity.id}`,
        toolCount: 0,
        items: [],
      };
      entries.push(group);
    }
    group.items.push(activity);
    if (activity.kind === "tool") {
      group.toolCount++;
      toolCount++;
    }
  }
  for (const block of visible.filter(
    (block, index) => index < answerStart || block.type === "hint",
  )) {
    if (block.type === "text")
      entries.push({ type: "text", id: block.id, text: block.text });
    else if (block.type === "hint")
      entries.push({ type: "hint", id: block.id, text: hintText(block) });
    else if (block.type === "thinking") {
      const done = !!(block.finished_at || message.finished_at);
      appendActivity({
        id: `thinking:${block.id}`,
        kind: "thinking",
        rawName: "thinking",
        title: done ? "已思考" : "思考中",
        summary: excerpt(block.thinking),
        status: done ? "success" : "running",
        statusLabel: done ? "已思考" : "思考中",
        input: "",
        output: bounded(block.thinking),
      });
    } else if (block.type === "tool_call" && !seenCalls.has(block.id)) {
      seenCalls.add(block.id);
      const summary = toolSummary(block, skillNames);
      const result = results.get(block.id);
      appendActivity({
        id: `tool:${block.id}`,
        kind: "tool",
        rawName: block.name,
        title: toolTitle(block.name),
        summary,
        ...toolStatus(message, block, result),
        startedAt: result?.created_at,
        input: block.name === "Skill" ? summary : formattedInput(block.input),
        output: readableOutput(result),
        knowledgeSearch: knowledgeSearchResult(result),
      });
    }
  }
  const confirmations = message.finished_at
    ? []
    : message.content.filter(
        (b): b is ToolCallBlock =>
          b.type === "tool_call" && b.state === "asking" && !results.has(b.id),
      );
  return {
    entries, answer, toolCount, confirmations,
    expertTrials: missingExpertTrials(results.values(), answer),
  };
}
