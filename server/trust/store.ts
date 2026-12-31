import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  truncateSync,
  writeSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import type { TrustMode } from "../../shared/types.ts";
import { config } from "../lib/config.ts";
import { HttpError } from "../lib/errors.ts";
import type { NodeIdentity } from "./identity.ts";

/** An approval counts only for this machine with this key, while the host is in the same tailnet. */
export interface Approval extends Pick<NodeIdentity, "id" | "key" | "name" | "os" | "login"> {
  /** Tailnet of the machine, and of the host when it was approved. */
  tailnet: string;
  host: string;
  approvedAt: string;
  approvedBy: string;
}

const FIELDS = ["id", "key", "name", "os", "login", "tailnet", "host", "approvedAt", "approvedBy"] as const;

function isApproval(value: unknown): value is Approval {
  const entry = (value ?? {}) as Record<string, unknown>;
  return (
    FIELDS.every((field) => typeof entry[field] === "string") &&
    !!(entry.id && entry.key && entry.tailnet && entry.host)
  );
}

/** Which devices may use Fleet, in a file next to the local settings. */
export class TrustStore {
  mode: TrustMode = "owner";
  approvals: Approval[] = [];
  readonly #file: string;
  #unsaved = false;

  constructor(file = join(dirname(config.localFile), "trust.json")) {
    this.#file = file;
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") this.#lockDown();
      return; // No file yet.
    }
    try {
      const { trust, approved } = JSON.parse(text) as { trust: unknown; approved: unknown };
      if ((trust !== "owner" && trust !== "approved-only") || !Array.isArray(approved)) throw new Error();
      this.mode = trust;
      this.approvals = approved.filter(isApproval);
    } catch {
      this.#lockDown();
    }
  }

  /** The file may have asked for the strict mode, so the open one would be a guess. */
  #lockDown(): void {
    this.mode = "approved-only";
    console.error(
      "trust: trust.json cannot be read. Only the host itself can open Fleet until it is repaired.",
    );
  }

  /** Throws when it could not be written. The file is replaced as a whole and readable only by its owner. */
  save(mode: TrustMode, approvals: Approval[]): void {
    const temporary = `${this.#file}.${randomUUID()}.tmp`;
    try {
      mkdirSync(dirname(this.#file), { recursive: true, mode: 0o700 });
      const file = openSync(temporary, "wx", 0o600);
      try {
        writeSync(file, `${JSON.stringify({ trust: mode, approved: approvals }, null, 2)}\n`);
        fsyncSync(file);
      } finally {
        closeSync(file);
      }
      renameSync(temporary, this.#file);
    } catch (error) {
      rmSync(temporary, { force: true });
      console.error(`trust: could not save: ${(error as NodeJS.ErrnoException).code}`);
      throw new HttpError("The change could not be saved on the host", "not_saved", 500);
    }
    this.mode = mode;
    this.approvals = approvals;
    this.#unsaved = false;
  }

  /**
   * For taking an approval away: counts at once, also when the file cannot be written. That one
   * is emptied then, or a restart would bring the approval back. An empty file lets nobody in.
   */
  withdraw(approvals: Approval[]): void {
    try {
      this.save(this.mode, approvals);
    } catch (error) {
      this.approvals = approvals;
      this.#unsaved = true;
      try {
        truncateSync(this.#file);
      } catch {} // Already reported.
      throw error;
    }
  }

  /** Writes what could not be written before. */
  retry(): void {
    if (!this.#unsaved) return;
    try {
      this.save(this.mode, this.approvals);
    } catch {} // Already reported.
  }
}
