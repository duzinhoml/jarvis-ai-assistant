import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createCloudinaryHost } from "../instagram/publishing/cloudinary.js";
import { createInstagramPublishingApi } from "../instagram/publishing/meta.js";
const publicId = "jarvis-publish/00000000-0000-4000-8000-000000000001";
const result = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
test("temporary JPEG hosting signs fixed fields and deletes only its own image ID", async () => {
  let calls = 0;
  const host = createCloudinaryHost(
    {
      cloudName: "synthetic",
      apiKey: "synthetic-key",
      apiSecret: "synthetic-secret",
    },
    async (url, init) => {
      calls++;
      assert.equal(init?.redirect, "error");
      const form = init!.body as FormData;
      assert.equal(form.get("public_id"), publicId);
      assert.equal(form.get("api_key"), "synthetic-key");
      assert.equal(form.get("timestamp"), "1234");
      const upload = String(url).endsWith("/upload");
      const fields = upload
        ? `overwrite=false&public_id=${publicId}&timestamp=1234`
        : `invalidate=true&public_id=${publicId}&timestamp=1234`;
      assert.equal(
        form.get("signature"),
        createHash("sha256")
          .update(fields + "synthetic-secret")
          .digest("hex"),
      );
      return upload
        ? result({
            public_id: publicId,
            format: "jpg",
            width: 1080,
            height: 1350,
            secure_url: `https://res.cloudinary.com/synthetic/image/upload/v1/${publicId}.jpg`,
          })
        : result({ result: "ok" });
    },
    () => 1234000,
  );
  assert.match(
    await host.upload(new Uint8Array([255, 216]), publicId),
    /^https:/,
  );
  await host.remove(publicId);
  assert.equal(calls, 2);
  await assert.rejects(host.remove("someone-elses-photo"));
  assert.equal(calls, 2);
});
test("image hosting rejects wrong-image and foreign-host responses", async () => {
  for (const patch of [
    { public_id: "other" },
    { format: "png" },
    { width: 100 },
    { secure_url: "https://evil.example/image.jpg" },
  ]) {
    const host = createCloudinaryHost(
      { cloudName: "synthetic", apiKey: "synthetic", apiSecret: "synthetic" },
      async () =>
        result({
          public_id: publicId,
          format: "jpg",
          width: 1080,
          height: 1350,
          secure_url: `https://res.cloudinary.com/synthetic/image/upload/v1/${publicId}.jpg`,
          ...patch,
        }),
    );
    await assert.rejects(host.upload(new Uint8Array([1]), publicId));
  }
});
test("Instagram uses fixed Graph origin, verifies destination and transmits the edited caption", async () => {
  let create = 0,
    publish = 0;
  const api = createInstagramPublishingApi(
    "synthetic-token",
    async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.origin, "https://graph.facebook.com");
      assert.equal(init?.redirect, "error");
      assert.equal(
        (init?.headers as Record<string, string>).Authorization,
        "Bearer synthetic-token",
      );
      assert.equal(url.searchParams.has("access_token"), false);
      if (url.pathname.endsWith("/me/assigned_instagram_accounts"))
        return result({ data: [{ id: "111", username: "celticshustle" }] });
      if (url.pathname.endsWith("/111/media")) {
        create++;
        const b = init!.body as URLSearchParams;
        assert.equal(b.get("caption"), "My exact edited caption ☘️");
        return result({ id: "222" });
      }
      if (url.pathname.endsWith("/111/media_publish")) {
        publish++;
        assert.equal((init!.body as URLSearchParams).get("creation_id"), "222");
        return result({ id: "333" });
      }
      if (url.pathname.endsWith("/111"))
        return result({ id: "111", username: "celticshustle" });
      if (url.pathname.endsWith("/222"))
        return result({ status_code: "FINISHED" });
      if (url.pathname.endsWith("/333"))
        return result({
          permalink: "https://www.instagram.com/p/SyntheticOnly/",
        });
      throw Error("Unexpected request");
    },
  );
  const account = await api.account();
  assert.equal(
    await api.create(
      account,
      "https://image.example/post.jpg",
      "My exact edited caption ☘️",
    ),
    "222",
  );
  assert.equal(await api.status("222"), "FINISHED");
  assert.equal(await api.publish(account, "222"), "333");
  assert.equal(
    await api.permalink("333"),
    "https://www.instagram.com/p/SyntheticOnly/",
  );
  assert.equal(create, 1);
  assert.equal(publish, 1);
});
test("wrong Instagram destination and provider failures cannot be treated as success", async () => {
  const wrong = createInstagramPublishingApi("synthetic-token", async (url) =>
    String(url).includes("assigned_instagram_accounts")
      ? result({ data: [{ id: "111", username: "celticshustle" }] })
      : result({ id: "111", username: "someone_else" }),
  );
  await assert.rejects(wrong.account());
  let calls = 0;
  const fail = createInstagramPublishingApi("synthetic-token", async () => {
    calls++;
    return result(
      { error: { message: "synthetic private provider error" } },
      503,
    );
  });
  await assert.rejects(
    fail.publish("111", "222"),
    (error) => error instanceof Error && !error.message.includes("private"),
  );
  assert.equal(calls, 1);
});
