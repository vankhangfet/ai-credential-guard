export interface InstallOptions {
  instructions: boolean;
}

export interface InstallResult {
  adapter: string;
  ok: boolean;
  detail: string;
}

export interface AdapterBase {
  id: string;
  label: string;
  detect(projectRoot: string): boolean;
  install(projectRoot: string, opts: InstallOptions): InstallResult;
  uninstall(projectRoot: string): InstallResult;
  doctor(projectRoot: string): { ok: boolean; detail: string };
}
