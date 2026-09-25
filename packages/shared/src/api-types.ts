import type { GameEngine } from "./engine.js";

export type GameCategory =
  | "arcade"
  | "puzzle"
  | "multiplayer"
  | "other";

export interface GameDto {
  id: string;
  title: string;
  engine: GameEngine;
  published: boolean;
  category: GameCategory;
  thumbnailUrl: string | null;
  draftPlayUrl: string | null;
  livePlayUrl: string | null;
  isOwner: boolean;
}

export interface PublishGameBody {
  title: string;
}

export interface CatalogGameDto {
  id: string;
  title: string;
  category: GameCategory;
  thumbnailUrl: string | null;
  engine: GameEngine;
}

export type AgentRunStatus =
  | "queued"
  | "running"
  | "building"
  | "succeeded"
  | "failed";
