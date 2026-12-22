import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { celticsRendererPythonPath } from "../config.js";
import { validateCelticsPostImage } from "../reviewImage.js";
import { getOpponentNickname } from "../teamNames.js";
import { parseGamedayDraft } from "./validation.js";
import type { GamedayDraft } from "./types.js";

export function gamedayText(input: GamedayDraft) {
  const draft = parseGamedayDraft(input);
  if (!draft) throw new Error("A verified Gameday draft is required.");
  const g = draft.game,
    home = g.homeTeam.id === "2",
    b = home ? g.homeTeam : g.awayTeam,
    o = home ? g.awayTeam : g.homeTeam;
  const stamp = new Date(g.startsAt);
  const date = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
  })
    .format(stamp)
    .toUpperCase();
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "numeric",
    minute: "2-digit",
  })
    .format(stamp)
    .toUpperCase();
  return {
    nickname: getOpponentNickname(o.id, o.abbreviation).toUpperCase(),
    bostonRecord: b.record,
    opponentRecord: o.record,
    date,
    time: `${time} ET`,
    venue: g.venue.toUpperCase(),
    side: home ? "VS" : "AT",
    season: g.seasonLabel,
  };
}

export async function renderGamedayPost(
  draft: GamedayDraft,
  photoPath: string,
  signal?: AbortSignal,
): Promise<{ png: Uint8Array }> {
  const text = gamedayText(draft);
  signal?.throwIfAborted();
  if (Date.parse(draft.game.startsAt) <= Date.now())
    throw new Error("This matchup has already started. Verify the next game.");
  return new Promise((resolve, reject) => {
    const child = spawn(
      celticsRendererPythonPath,
      ["-B", fileURLToPath(new URL("../renderer/gameday.py", import.meta.url))],
      { stdio: "pipe" },
    );
    let settled = false,
      total = 0;
    const chunks: Buffer[] = [];
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      child.kill("SIGKILL");
      reject(error);
    };
    const abort = () =>
      fail(
        new DOMException("Gameday preparation was cancelled.", "AbortError"),
      );
    const timer = setTimeout(
      () => fail(new Error("Gameday preparation timed out.")),
      30_000,
    );
    signal?.addEventListener("abort", abort, { once: true });
    child.stderr.resume();
    child.on("error", () =>
      fail(new Error("The Gameday renderer could not start.")),
    );
    child.stdin.on("error", () =>
      fail(new Error("The Gameday renderer could not receive the request.")),
    );
    child.stdout.on("data", (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > 10_485_760) {
        fail(new Error("The Gameday post exceeded 10 MB."));
        return;
      }
      chunks.push(chunk);
    });
    child.on("close", (code) => {
      if (settled) return;
      if (code !== 0) {
        fail(new Error("The Gameday post could not be prepared."));
        return;
      }
      try {
        const png = Buffer.concat(chunks);
        validateCelticsPostImage(png);
        if (Date.parse(draft.game.startsAt) <= Date.now())
          throw new Error(
            "The matchup started during preparation. No post was saved.",
          );
        settled = true;
        cleanup();
        resolve({ png });
      } catch {
        fail(
          new Error(
            "The Gameday renderer returned an invalid or outdated post.",
          ),
        );
      }
    });
    if (signal?.aborted) {
      abort();
      return;
    }
    child.stdin.end(JSON.stringify({ photoPath, text }));
  });
}
