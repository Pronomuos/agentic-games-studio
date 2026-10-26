export type Creator = { id: string; handle: string; displayName: string; avatarUrl: string | null };
export type ViewerProfile = Omit<Creator, "id"> & { userId: string };
export type Game = {
  previewVideoUrl?: string | null;
  summary?: string; experienceType?: string;
  id: string; title: string; slug: string; description: string; category: string; tags: string[];
  engine: string; visibility: "private" | "unlisted" | "public"; thumbnailUrl: string | null;
  playCount: number; likeCount: number; commentCount: number; publishedAt: string | null;
  updatedAt: string; creator: Creator;
};
export type GameDetail = Game & { playUrl: string; playIsolated?: boolean; liked: boolean; followingCreator: boolean; related: Game[] };
export type WorldCollection = { id: string; title: string; description: string; worldIds: string[] };
export type Profile = Creator & { userId: string; bio: string; followerCount: number; following: boolean; games: Game[]; coverUrl?: string; collections?: WorldCollection[] };
export type Comment = {
  id: string; gameId: string; userId: string; parentId: string | null; body: string | null;
  likeCount: number; replyCount: number; editedAt: string | null; deletedAt: string | null; createdAt: string;
  liked: boolean; author: Profile; replies: Comment[];
};
export type Session = { user: { id: string; name: string; email: string; image?: string | null; emailVerified: boolean } } | null;
