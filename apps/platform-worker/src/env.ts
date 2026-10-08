function optional(name: string, fallback: string) { return process.env[name] ?? fallback; }
function required(name: string) { const value = process.env[name]; if (!value) throw new Error(`${name} is required`); return value; }

export const env = {
  databaseUrl: required("PLATFORM_DATABASE_URL"),
  redisUrl: optional("REDIS_URL", "redis://localhost:6379"),
  releaseStorage: optional("PLATFORM_RELEASE_STORAGE", "local"),
  localUploadsRoot: optional("PLATFORM_LOCAL_UPLOADS_ROOT", new URL("../../../data/platform-uploads", import.meta.url).pathname),
  localReleasesRoot: optional("PLATFORM_LOCAL_RELEASES_ROOT", new URL("../../../data/platform-releases", import.meta.url).pathname),
  playBaseUrl: optional("PLATFORM_PLAY_BASE_URL", "http://localhost:3200/platform-assets"),
  r2AccountId: process.env.R2_ACCOUNT_ID ?? "",
  r2AccessKeyId: process.env.R2_ACCESS_KEY_ID ?? "",
  r2SecretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? "",
  uploadBucket: optional("PLATFORM_UPLOAD_BUCKET", "flumen-platform-uploads"),
  releaseBucket: optional("PLATFORM_RELEASE_BUCKET", "flumen-platform-releases"),
  maxArchiveBytes: Number(optional("PLATFORM_MAX_ARCHIVE_BYTES", String(1024 ** 3))),
  maxExtractedBytes: Number(optional("PLATFORM_MAX_EXTRACTED_BYTES", String(2 * 1024 ** 3))),
  maxFiles: Number(optional("PLATFORM_MAX_FILES", "10000")),
  smtpHost: process.env.SMTP_HOST ?? "",
  smtpPort: Number(optional("SMTP_PORT", "465")),
  smtpUser: process.env.SMTP_USER ?? process.env.EMAIL_INFO ?? "",
  smtpPassword: process.env.SMTP_PASSWORD ?? process.env.EMAIL_INFO_PASSWORD ?? "",
  smtpFrom: optional("SMTP_FROM", process.env.EMAIL_INFO ?? "Flumen <noreply@flumen.games>"),
};
