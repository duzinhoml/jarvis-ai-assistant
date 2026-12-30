import { findInstagramAccountId } from "../photoSource.js";
import { providerJson } from "./transport.js";
export type PublishingApi = {
  account: (signal?: AbortSignal) => Promise<string>;
  create: (
    account: string,
    url: string,
    caption: string,
    signal?: AbortSignal,
  ) => Promise<string>;
  status: (container: string, signal?: AbortSignal) => Promise<string>;
  publish: (
    account: string,
    container: string,
    signal?: AbortSignal,
  ) => Promise<string>;
  permalink: (media: string, signal?: AbortSignal) => Promise<string | null>;
};
export function createInstagramPublishingApi(
  accessToken: string,
  fetcher: typeof fetch = fetch,
): PublishingApi {
  const call = (
    path: string,
    method: "GET" | "POST",
    data: Record<string, string>,
    signal?: AbortSignal,
  ) => {
    const url = new URL(`https://graph.facebook.com/v27.0/${path}`);
    if (!/^[0-9]+$/.test(path)) {
      if (
        !/^[0-9]+\/(media|media_publish|content_publishing_limit)$/.test(path)
      )
        throw new Error("Invalid publishing path.");
    }
    if (method === "GET")
      for (const [k, v] of Object.entries(data)) url.searchParams.set(k, v);
    return providerJson(
      url.href,
      {
        method,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          ...(method === "POST"
            ? { "Content-Type": "application/x-www-form-urlencoded" }
            : {}),
        },
        ...(method === "POST" ? { body: new URLSearchParams(data) } : {}),
      },
      fetcher,
      signal,
    );
  };
  const id = (data: Record<string, unknown>) => {
    if (typeof data.id !== "string" || !/^\d+$/.test(data.id))
      throw new Error("No confirmed provider ID.");
    return data.id;
  };
  return {
    account: async (signal) => {
      const account = await findInstagramAccountId(
        accessToken,
        signal,
        fetcher,
      );
      if (!account) throw new Error("Instagram account unavailable.");
      const d = await call(account, "GET", { fields: "id,username" }, signal);
      if (
        id(d) !== account ||
        typeof d.username !== "string" ||
        d.username.toLowerCase() !== "celticshustle"
      )
        throw new Error("Unexpected Instagram destination.");
      return account;
    },
    create: async (account, url, caption, signal) =>
      id(
        await call(
          `${account}/media`,
          "POST",
          { image_url: url, caption },
          signal,
        ),
      ),
    status: async (container, signal) => {
      const d = await call(container, "GET", { fields: "status_code" }, signal);
      if (
        typeof d.status_code !== "string" ||
        !["IN_PROGRESS", "FINISHED", "PUBLISHED", "ERROR", "EXPIRED"].includes(
          d.status_code,
        )
      )
        throw new Error("Unknown container status.");
      return d.status_code;
    },
    publish: async (account, container, signal) =>
      id(
        await call(
          `${account}/media_publish`,
          "POST",
          { creation_id: container },
          signal,
        ),
      ),
    permalink: async (media, signal) => {
      const d = await call(media, "GET", { fields: "permalink" }, signal);
      if (typeof d.permalink !== "string") return null;
      const u = new URL(d.permalink);
      return u.protocol === "https:" &&
        u.hostname === "www.instagram.com" &&
        !u.username &&
        !u.password &&
        !u.port &&
        !u.search &&
        !u.hash &&
        /^\/(p|reel)\/[A-Za-z0-9_-]+\/$/.test(u.pathname)
        ? u.href
        : null;
    },
  };
}
