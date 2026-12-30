import { createHash } from "node:crypto";
import { providerJson } from "./transport.js";
export type ImageHost = {
  upload: (
    jpeg: Uint8Array,
    publicId: string,
    signal?: AbortSignal,
  ) => Promise<string>;
  remove: (publicId: string) => Promise<void>;
};
export function createCloudinaryHost(
  config: { cloudName: string; apiKey: string; apiSecret: string },
  fetcher: typeof fetch = fetch,
  now: () => number = Date.now,
): ImageHost {
  if (
    !/^[a-z0-9-]+$/.test(config.cloudName) ||
    !config.apiKey.trim() ||
    !config.apiSecret.trim()
  )
    throw new Error("Image hosting is not configured.");
  const send = async (
    operation: "upload" | "destroy",
    publicId: string,
    jpeg?: Uint8Array,
    signal?: AbortSignal,
  ) => {
    if (!/^jarvis-publish\/[0-9a-f-]{36}$/.test(publicId))
      throw new Error("Invalid temporary image ID.");
    const fields: Record<string, string> = {
      public_id: publicId,
      timestamp: String(Math.floor(now() / 1000)),
      ...(operation === "upload"
        ? { overwrite: "false" }
        : { invalidate: "true" }),
    };
    const sign = Object.keys(fields)
      .sort()
      .map((k) => `${k}=${fields[k]}`)
      .join("&");
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    form.set("api_key", config.apiKey);
    form.set(
      "signature",
      createHash("sha256")
        .update(sign + config.apiSecret)
        .digest("hex"),
    );
    if (jpeg)
      form.set(
        "file",
        new Blob([Buffer.from(jpeg)], { type: "image/jpeg" }),
        "post.jpg",
      );
    return providerJson(
      `https://api.cloudinary.com/v1_1/${config.cloudName}/image/${operation}`,
      { method: "POST", body: form },
      fetcher,
      signal,
    );
  };
  return {
    upload: async (bytes, id, signal) => {
      const d = await send("upload", id, bytes, signal);
      if (
        d.public_id !== id ||
        d.format !== "jpg" ||
        d.width !== 1080 ||
        d.height !== 1350 ||
        typeof d.secure_url !== "string"
      )
        throw new Error("Invalid hosted image.");
      const u = new URL(d.secure_url);
      if (
        u.protocol !== "https:" ||
        u.hostname !== "res.cloudinary.com" ||
        u.port ||
        u.username ||
        u.password ||
        u.search ||
        u.hash ||
        !u.pathname.startsWith(`/${config.cloudName}/image/upload/`) ||
        !u.pathname.endsWith(`/${id}.jpg`)
      )
        throw new Error("Invalid hosted image URL.");
      return u.href;
    },
    remove: async (id) => {
      const d = await send("destroy", id);
      if (d.result !== "ok" && d.result !== "not found")
        throw new Error("Image cleanup not confirmed.");
    },
  };
}
