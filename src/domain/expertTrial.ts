export function trialDraft(id: unknown, version: unknown, prompt: unknown) {
  if (
    typeof id !== "string" ||
    !/^[0-9a-f]{32}$/.test(id) ||
    typeof version !== "string" ||
    !/^[1-9]\d*$/.test(version) ||
    typeof prompt !== "string" ||
    !prompt.trim()
  )
    return;
  return {
    path: `/experts/try/${id}`,
    query: { version, prompt },
  };
}

export function expertTrialDestination(href: string) {
  const match = /^\/experts\/try\/([^/?#]+)\?([^#]+)$/.exec(href);
  if (!match) return;
  const query = new URLSearchParams(match[2]);
  return trialDraft(match[1], query.get("version"), query.get("prompt"));
}
