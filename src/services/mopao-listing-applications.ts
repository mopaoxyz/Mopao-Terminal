import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "../storage/files.js";
import { dirname } from "node:path";
import type { VerifiedListingPayment } from "./listing-payments.js";

export type MopaoApplicationStatus = "in_review" | "approved" | "rejected";
export interface MopaoListingApplication {
  id: string;
  projectName: string;
  ticker: string;
  contractAddress: string;
  network: "robinhood";
  geckoTerminalUrl: string;
  website: string;
  xUrl: string;
  telegramUrl: string;
  description: string;
  payment: VerifiedListingPayment;
  status: MopaoApplicationStatus;
  submittedAt: string;
  decidedAt?: string;
  rejectionReason?: string;
}

const FILE = process.env.MOPAO_LISTING_APPLICATIONS_FILE?.trim() || ".cache/mopao-listing-applications.json";
let applications = load();

function load(): MopaoListingApplication[] {
  try {
    const parsed: unknown = JSON.parse(readFileSync(FILE, "utf8"));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is MopaoListingApplication => Boolean(entry && typeof entry === "object"
      && typeof (entry as MopaoListingApplication).id === "string"
      && ["in_review", "approved", "rejected"].includes((entry as MopaoListingApplication).status)
      && typeof (entry as MopaoListingApplication).contractAddress === "string"
      && typeof (entry as MopaoListingApplication).payment?.transactionHash === "string"));
  } catch { return []; }
}

function persist(next: MopaoListingApplication[]): void {
  mkdirSync(dirname(FILE), { recursive: true });
  const temporary = `${FILE}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(temporary, JSON.stringify(next, null, 2), "utf8");
  renameSync(temporary, FILE);
}

export function listMopaoListingApplications(): MopaoListingApplication[] {
  return [...applications].sort((a, b) => b.submittedAt.localeCompare(a.submittedAt)).map((application) => ({ ...application, payment: { ...application.payment } }));
}

export function getMopaoListingApplication(id: string): MopaoListingApplication | null {
  const application = applications.find((entry) => entry.id === id);
  return application ? { ...application, payment: { ...application.payment } } : null;
}

export function createMopaoListingApplication(input: Omit<MopaoListingApplication, "id" | "status" | "submittedAt">): MopaoListingApplication {
  const txHash = input.payment.transactionHash.toLowerCase();
  if (applications.some((entry) => entry.payment.transactionHash.toLowerCase() === txHash)) {
    throw Object.assign(new Error("This payment transaction has already been submitted."), { status: 409 });
  }
  if (applications.some((entry) => entry.contractAddress.toLowerCase() === input.contractAddress.toLowerCase() && entry.status !== "rejected")) {
    throw Object.assign(new Error("An application for this token is already in review or has been approved."), { status: 409 });
  }
  const application: MopaoListingApplication = {
    ...input,
    id: randomBytes(16).toString("hex"),
    contractAddress: input.contractAddress.toLowerCase(),
    payment: { ...input.payment, transactionHash: txHash },
    status: "in_review",
    submittedAt: new Date().toISOString(),
  };
  const next = [...applications, application];
  persist(next);
  applications = next;
  return application;
}

export function decideMopaoListingApplication(id: string, status: "approved" | "rejected", rejectionReason = ""): MopaoListingApplication | null {
  const current = applications.find((entry) => entry.id === id);
  if (!current || current.status !== "in_review") return null;
  const updated: MopaoListingApplication = {
    ...current,
    status,
    decidedAt: new Date().toISOString(),
    ...(status === "rejected" ? { rejectionReason: rejectionReason.trim().slice(0, 500) } : { rejectionReason: undefined }),
  };
  const next = applications.map((entry) => entry.id === id ? updated : entry);
  persist(next);
  applications = next;
  return { ...updated, payment: { ...updated.payment } };
}
