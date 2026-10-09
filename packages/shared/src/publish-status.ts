export type ExternalPublishStatus = "idle" | "uploading" | "processing" | "ready" | "failed";

const INTERNAL_PROCESSING = new Set(["building", "validating"]);

export function externalPublishStatus(status: string): ExternalPublishStatus {
  if (INTERNAL_PROCESSING.has(status)) return "processing";
  if (status === "idle" || status === "uploading" || status === "ready" || status === "failed") return status;
  return "idle";
}
