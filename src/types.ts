export type Severity = "block" | "warn";

export interface Rule {
  id: string;
  severity: Severity;
  pattern: string;
  description: string;
  builtin?: "generic-secret" | "high-entropy";
}

export interface CompiledRule extends Rule {
  re?: RegExp;
}

export interface Finding {
  ruleId: string;
  severity: Severity;
  description: string;
  preview: string;
}

export interface ProjectRules {
  add?: Rule[];
  override?: Record<string, { severity?: Severity }>;
  remove?: string[];
}

export interface JevConfig {
  enabled?: boolean;
  endpoint?: string;
  apiKeyEnv?: string;
  model?: string;
  mode?: Severity;
  threshold?: number;
  timeoutMs?: number;
  questionType?: "noul" | "choice";
}

export interface AiGuardConfig {
  sensitivePaths?: string[];
  genericSecret?: boolean;
  highEntropy?: boolean;
  redactToolOutput?: boolean;
  jev?: JevConfig;
}

export type AuditAction =
  | "blocked" | "warned" | "bypass_granted" | "allowed_after_confirm" | "redacted"
  | "jev_call"
  | "jev_error"
  | "error";

export interface AuditEvent {
  ts: string;
  tool: string;
  event: "prompt" | "file" | "bypass" | "jev" | "error" | "redact";
  action: AuditAction;
  rule?: string;
  preview?: string;
  path?: string;
  scope?: string;
  duration_min?: number;
  count?: number;
  source?: "engine" | "jev";
  score?: number;
  target?: "prompt" | "file" | "doctor";
  endpoint?: string;
  model?: string;
  questionType?: string;
  fallbackFrom?: string;
  status?: number;
  ms?: number;
  inputChars?: number;
  scores?: Record<string, number>;
  answers?: string;
  error?: string;
  command?: string;
  stack?: string;
}
