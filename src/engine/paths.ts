export const DEFAULT_SENSITIVE_PATHS: string[] = [
  ".env", ".env.*", "*.env",
  "*.pem", "*.key", "*.p12", "*.pfx",
  "id_rsa*", "id_ed25519*", "id_ecdsa*", "id_dsa*",
  "credentials*", "*credentials*.json", "*credentials*.yaml", "*credentials*.yml",
  "secrets/**", ".secrets/**",
  ".aws/credentials", ".npmrc", ".netrc", ".pypirc",
  "service-account*.json", "*service-account*.json",
  ".git-credentials", ".docker/config.json", ".kube/config", ".ssh/**",
  "*.tfstate", "*.tfstate.*", "*.tfvars",
  "token.json", "client_secret*.json", ".htpasswd", "*.jks", "*.keystore", "*.kdbx",
  ".envrc", "*.envrc",
];

export function normalizePath(p: string): string {
  return p
    .replace(/\\/g, "/")
    .replace(/^[a-z]:/i, "")
    .replace(/^(\.\.\/)+/, "")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "")
    .toLowerCase();
}

export function globToRegex(glob: string): RegExp {
  let n = normalizePath(glob);
  const withDir = n.endsWith("/**");
  if (withDir) n = n.slice(0, -3);
  let out = "";
  for (let i = 0; i < n.length; i++) {
    const c = n[i];
    if (c === "*") {
      if (n[i + 1] === "*") { out += ".*"; i++; }
      else out += "[^/]*";
    } else if (c === "?") out += "[^/]";
    else out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  const prefix = glob.startsWith(".") && glob.includes("/") ? "(?:^|/)" : "^";
  return new RegExp(prefix + out + (withDir ? "(?:/.*)?" : "") + "$", "i");
}

export function isSensitivePath(path: string, patterns: string[]): boolean {
  const rel = normalizePath(path);
  if (rel.endsWith(".pub")) return false;
  for (const pat of patterns) {
    const re = globToRegex(pat);
    if (re.test(rel)) return true;
    if (!pat.includes("/")) {
      const base = rel.split("/").pop()!;
      if (re.test(base)) return true;
    }
  }
  return false;
}
