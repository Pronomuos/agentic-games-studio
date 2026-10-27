export function assertLegalConfiguration(values: Record<string, string | undefined>) {
  if (values.PLATFORM_LEGAL_PUBLISHED !== "true") return;
  for (const key of ["PLATFORM_PUBLISHER_NAME", "PLATFORM_PUBLISHER_ADDRESS", "PLATFORM_HOSTING_LOCATIONS", "PLATFORM_EMAIL_PROVIDER"]) {
    const value = values[key]?.trim();
    if (!value || /to be confirmed|change_me|replace_with|\[|\]/i.test(value)) throw new Error(`Set public ${key} before publishing legal documents`);
  }
  if (values.PLATFORM_PRIVACY_OPERATIONS_VERIFIED !== "true") throw new Error("Verify backup, mailbox and log retention before publishing legal documents");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.PLATFORM_LEGAL_EFFECTIVE_DATE ?? "")) throw new Error("Set PLATFORM_LEGAL_EFFECTIVE_DATE before publication");
}
