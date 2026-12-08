/**
 * Minimal `os` module shim. Most values are fabricated to look Linux-like to
 * match what the virtual shell reports.
 */

export function platform(): string {
  return "linux";
}

export function arch(): string {
  return "wasm32";
}

export function type(): string {
  return "Linux";
}

export function release(): string {
  return "1.0.0-aquarium";
}

export function hostname(): string {
  return "aquarium";
}

export function homedir(): string {
  return "/workspace";
}

export function tmpdir(): string {
  return "/tmp";
}

export function endianness(): "BE" | "LE" {
  return "LE";
}

export const EOL = "\n";

export function cpus(): Array<{ model: string; speed: number; times: Record<string, number> }> {
  return [];
}

export function totalmem(): number {
  return 0;
}

export function freemem(): number {
  return 0;
}

export function uptime(): number {
  return 0;
}

export function userInfo(): {
  username: string;
  uid: number;
  gid: number;
  shell: string;
  homedir: string;
} {
  return {
    username: "user",
    uid: 1000,
    gid: 1000,
    shell: "/bin/bash",
    homedir: "/workspace",
  };
}

export default {
  platform,
  arch,
  type,
  release,
  hostname,
  homedir,
  tmpdir,
  endianness,
  EOL,
  cpus,
  totalmem,
  freemem,
  uptime,
  userInfo,
};
