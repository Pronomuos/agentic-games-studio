// Keep these standalone defaults aligned with @flumen/shared publish-limits.
// The npm CLI does not depend on private workspace packages.
export const MAX_ARCHIVE_BYTES = 1024 ** 3;
export const MAX_EXTRACTED_BYTES = 2 * 1024 ** 3;
export const MAX_GAME_FILES = 15_000;

export function assertArchiveSize(bytes: number) {
  if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new Error("The ZIP archive must not be empty.");
  if (bytes > MAX_ARCHIVE_BYTES) throw new Error("The ZIP archive exceeds the 1 GiB upload limit. Remove unused assets and try again.");
}
