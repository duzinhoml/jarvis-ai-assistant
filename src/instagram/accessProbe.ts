import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { fetchInstagramPhotoCandidates } from "./photoSource.js";
import { matchPhotosToGame } from "../celtics/photoMatching.js";
import { parseStoredVerifiedCelticsGame } from "../celtics/gameValidation.js";
import { loadCelticsDraftFile } from "../celtics/storage.js";
import { celticsDraftFilePath } from "../celtics/config.js";
import type { VerifiedCelticsGame } from "../celtics/types.js";

type JsonObject = Record<string, unknown>;
const object = (value: unknown): JsonObject | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;

type Stage = "account_lookup" | "business_discovery";
type ProbeFailure = {
  status: "unavailable";
  stage: Stage;
  httpStatus?: number;
  errorCode?: number;
  errorSubcode?: number;
};

const publicPostLink = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.hostname !== "www.instagram.com" ||
      !/^\/(p|reel)\/[A-Za-z0-9_-]+\/$/.test(url.pathname)
    )
      return undefined;
    return `${url.origin}${url.pathname}`;
  } catch {
    return undefined;
  }
};

export const probeInstagramAccess = async (
  token: string,
  fetcher: typeof fetch = fetch,
  mode: "access" | "candidates" = "access",
  game?: VerifiedCelticsGame,
) => {
  const verifiedGame =
    game === undefined ? undefined : parseStoredVerifiedCelticsGame(game);
  if (verifiedGame === null)
    return { status: "invalid_game", stage: "game_lookup" };
  const get = async (
    stage: Stage,
    path: string,
    fields: string,
  ): Promise<{ status: "ok"; data: JsonObject } | ProbeFailure> => {
    const url = new URL(`https://graph.facebook.com/v27.0/${path}`);
    url.searchParams.set("fields", fields);
    try {
      const response = await fetcher(url, {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = object(await response.json());
      const error = object(data?.error);
      if (!response.ok || !data || error) {
        return {
          status: "unavailable",
          stage,
          httpStatus: response.status,
          ...(Number.isSafeInteger(error?.code)
            ? { errorCode: error!.code as number }
            : {}),
          ...(Number.isSafeInteger(error?.error_subcode)
            ? { errorSubcode: error!.error_subcode as number }
            : {}),
        };
      }
      return { status: "ok", data };
    } catch {
      return { status: "unavailable", stage };
    }
  };

  const lookup = await get(
    "account_lookup",
    "me/assigned_instagram_accounts",
    "id,username",
  );
  if (lookup.status !== "ok") return lookup;
  const accounts = Array.isArray(lookup.data.data) ? lookup.data.data : [];
  const account = accounts
    .map(object)
    .find(
      (value) =>
        typeof value?.username === "string" &&
        value.username.toLowerCase() === "celticshustle",
    );
  if (
    !account ||
    typeof account.id !== "string" ||
    !/^[0-9]+$/.test(account.id)
  ) {
    return { status: "account_not_found", stage: "account_lookup" };
  }

  if (mode === "candidates" || verifiedGame !== undefined) {
    const result = await fetchInstagramPhotoCandidates(
      account.id,
      token,
      undefined,
      fetcher,
    );
    if (result.status !== "available")
      return { status: "unavailable", stage: "candidate_lookup" };
    if (verifiedGame !== undefined) {
      const matches = matchPhotosToGame(result.photos, verifiedGame);
      const posts = new Map<
        string,
        {
          postLink: string;
          timestamp: string;
          photoCount: number;
          opponentMentioned: boolean;
        }
      >();
      for (const match of matches) {
        const photo = match.photo;
        const current = posts.get(photo.postId);
        if (current) current.photoCount++;
        else
          posts.set(photo.postId, {
            postLink: photo.sourceUrl,
            timestamp: photo.postedAt,
            photoCount: 1,
            opponentMentioned: match.opponentMentioned,
          });
      }
      return {
        status: "available",
        target: "celtics",
        game: {
          gameId: verifiedGame.gameId,
          startsAt: verifiedGame.startsAt,
          homeTeam: verifiedGame.homeTeam.displayName,
          awayTeam: verifiedGame.awayTeam.displayName,
        },
        candidateCount: result.photos.length,
        matchedPhotoCount: matches.length,
        opponentMentionedCount: matches.filter(
          (match) => match.opponentMentioned,
        ).length,
        postCount: posts.size,
        posts: [...posts.values()],
      };
    }
    const posts = new Map<
      string,
      {
        postLink: string;
        timestamp: string;
        captionLength: number;
        photoCount: number;
      }
    >();
    for (const photo of result.photos) {
      const current = posts.get(photo.postId);
      if (current) current.photoCount++;
      else
        posts.set(photo.postId, {
          postLink: photo.sourceUrl,
          timestamp: photo.postedAt,
          captionLength: photo.caption.length,
          photoCount: 1,
        });
    }
    return {
      status: "available",
      target: "celtics",
      candidateCount: result.photos.length,
      postCount: posts.size,
      posts: [...posts.values()],
    };
  }

  const discovery = await get(
    "business_discovery",
    account.id,
    "business_discovery.username(celtics){username,media.limit(3){media_type,timestamp,permalink,media_url,children{media_type,media_url}}}",
  );
  if (discovery.status !== "ok") return discovery;
  const target = object(discovery.data.business_discovery);
  if (
    typeof target?.username !== "string" ||
    target.username.toLowerCase() !== "celtics"
  ) {
    return { status: "unavailable", stage: "business_discovery" };
  }
  const media = object(target.media);
  if (!Array.isArray(media?.data))
    return { status: "unavailable", stage: "business_discovery" };
  const posts = media.data.slice(0, 3).map((value) => {
    const post = object(value);
    const children = object(post?.children);
    const items = Array.isArray(children?.data)
      ? children.data.map(object)
      : [];
    return {
      mediaType: ["IMAGE", "CAROUSEL_ALBUM", "VIDEO"].includes(
        String(post?.media_type),
      )
        ? (post!.media_type as string)
        : "unknown",
      timestamp:
        typeof post?.timestamp === "string" &&
        Number.isFinite(Date.parse(post.timestamp))
          ? new Date(post.timestamp).toISOString()
          : null,
      postLink: publicPostLink(post?.permalink) ?? null,
      stillImageAvailable:
        post?.media_type === "IMAGE" &&
        typeof post.media_url === "string" &&
        post.media_url.length > 0,
      carouselPhotosAvailable: items.filter(
        (item) =>
          item?.media_type === "IMAGE" &&
          typeof item.media_url === "string" &&
          item.media_url.length > 0,
      ).length,
    };
  });
  return {
    status: "accessible",
    target: "celtics",
    postCount: posts.length,
    posts,
  };
};

const main = async () => {
  const args = process.argv.slice(2);
  const gameMode =
    args.length === 2 &&
    args[0] === "--game" &&
    (args[1] === "latest" || /^espn-[0-9]+$/.test(args[1] ?? ""));
  if (
    !gameMode &&
    (args.length > 1 || (args.length === 1 && args[0] !== "--candidates"))
  ) {
    console.log(
      "Usage: node --import tsx src/instagram/accessProbe.ts [--candidates | --game latest | --game espn-ID]",
    );
    process.exitCode = 1;
    return;
  }
  let game: VerifiedCelticsGame | undefined;
  if (gameMode) {
    try {
      const file = await loadCelticsDraftFile(celticsDraftFilePath);
      const draft =
        args[1] === "latest"
          ? [...file.drafts].sort(
              (a, b) =>
                Date.parse(b.game.startsAt) - Date.parse(a.game.startsAt),
            )[0]
          : file.drafts.find((draft) => draft.id === args[1]);
      if (!draft) throw new Error();
      game = draft.game;
    } catch {
      console.log(
        "[instagram-game-candidates] The selected saved verified game could not be loaded. Save a verified draft first.",
      );
      process.exitCode = 1;
      return;
    }
  }

  try {
    loadEnvFile(fileURLToPath(new URL("../../.env", import.meta.url)));
  } catch (error) {
    if (
      !(error instanceof Error && "code" in error && error.code === "ENOENT")
    ) {
      console.log("[instagram-access] Could not load local configuration.");
      process.exitCode = 1;
      return;
    }
  }
  const token = process.env.INSTAGRAM_ACCESS_TOKEN;
  if (!token?.trim()) {
    console.log("[instagram-access] INSTAGRAM_ACCESS_TOKEN is not configured.");
    process.exitCode = 1;
    return;
  }
  const mode = gameMode || args[0] === "--candidates" ? "candidates" : "access";
  const result = await probeInstagramAccess(token, fetch, mode, game);
  console.log(
    gameMode
      ? "[instagram-game-candidates]"
      : mode === "candidates"
        ? "[instagram-candidates]"
        : "[instagram-access]",
    JSON.stringify(result, null, 2),
  );
  if (result.status !== "accessible" && result.status !== "available")
    process.exitCode = 1;
};

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  void main().catch(() => {
    console.log(
      "[instagram-access] The read-only access check could not be completed.",
    );
    process.exitCode = 1;
  });
}
