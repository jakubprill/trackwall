import {
  AGENT_TOKEN_EXPIRY_WARNING_DAYS,
  type AgentIdentity,
  DEFAULT_AGENT_TOKEN_VARIABLES,
  ENV_VARIABLE_NAME,
  tokenDaysLeft,
} from "@trackwall/protocol";

/**
 * Agent identities in Settings › Repo hosts (ADR-309): what a saved identity says about its token's end and how the
 * variables field is read. Logic only; the forms are in `views/settings`.
 */

/** The variables field as the user first sees it. */
export const DEFAULT_VARIABLES_TEXT = DEFAULT_AGENT_TOKEN_VARIABLES.join(", ");

/** The names typed, split on commas and spaces, or why they cannot be used. */
export function parseVariables(text: string): { variables: string[] } | { problem: string } {
  const variables = [...new Set(text.split(/[\s,]+/).filter((name) => name !== ""))];
  if (variables.length === 0) return { problem: "Name at least one variable, e.g. GITLAB_TOKEN." };
  const bad = variables.filter((name) => !ENV_VARIABLE_NAME.test(name));
  if (bad.length > 0) return { problem: `Not a variable name: ${bad.join(", ")}.` };
  return { variables };
}

/** What a saved identity's token end means today (`YYYY-MM-DD`); `null` while it is far off. */
export function expiryWarning(identity: AgentIdentity, today: string): string | null {
  if (identity.expiresAt === null) return null;
  const days = tokenDaysLeft(identity.expiresAt, today);
  if (days < 0) return `The token ended on ${identity.expiresAt}, so agents fail to talk to ${identity.host}. Paste a new one.`;
  if (days < AGENT_TOKEN_EXPIRY_WARNING_DAYS)
    return `The token expires in ${days} ${days === 1 ? "day" : "days"} (${identity.expiresAt}). Paste a new one before then.`;
  return null;
}

/** The value of the folded row: whom agents write as on each host. */
export function identitiesText(identities: readonly AgentIdentity[]): string | null {
  return identities.length === 0 ? null : identities.map((i) => `${i.account} on ${i.host}`).join(", ");
}
