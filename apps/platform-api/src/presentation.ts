import { worldKind } from "./services/world-kind.js";
export type GameCardRow = {
  id: string;
  title: string;
  slug: string;
  description: string;
  category: string;
  tags: string[];
  engine: string;
  visibility: string;
  thumbnailUrl: string | null;
  previewVideoUrl?: string | null;
  playCount: number;
  likeCount: number;
  commentCount: number;
  publishedAt: Date | null;
  updatedAt: Date;
  ownerId: string;
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  trendingScore?: number;
  artifactUrl?: string | null;
};

export function gameCard(row: GameCardRow) {
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    description: row.description,
    category: row.category,
    experienceType: worldKind(row.category),
    tags: row.tags,
    engine: row.engine,
    visibility: row.visibility,
    thumbnailUrl: row.thumbnailUrl,
    previewVideoUrl: row.previewVideoUrl ?? null,
    playCount: row.playCount,
    likeCount: row.likeCount,
    commentCount: row.commentCount,
    publishedAt: row.publishedAt,
    updatedAt: row.updatedAt,
    creator: {
      id: row.ownerId,
      handle: row.handle,
      displayName: row.displayName,
      avatarUrl: row.avatarUrl,
    },
  };
}

export function encodeCursor(value: string | number | Date, id: string) {
  const normalized = value instanceof Date ? value.toISOString() : String(value);
  return Buffer.from(JSON.stringify([normalized, id])).toString("base64url");
}

export function decodeCursor(cursor?: string): [string, string] | null {
  if (!cursor) return null;
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    return Array.isArray(value) && value.length === 2 && value.every((item) => typeof item === "string")
      ? value as [string, string]
      : null;
  } catch {
    return null;
  }
}
