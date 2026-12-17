(() => {
  const byId = (id) => document.getElementById(id);
  const draftSelect = byId("post-review-draft");
  if (!draftSelect) return;
  const statusText = byId("post-review-status");
  const refreshButton = byId("post-review-refresh");
  const fileInput = byId("post-review-file");
  const importButton = byId("post-review-import");
  const clearFileButton = byId("post-review-clear-file");
  const approveButton = byId("post-review-approve");
  const needsReviewButton = byId("post-review-needs-review");
  const resultPanel = byId("post-review-result");
  const gameText = byId("post-review-game");
  const decisionText = byId("post-review-decision");
  const updatedText = byId("post-review-updated");
  const image = byId("post-review-image");
  const imageStatus = byId("post-review-image-status");
  const caption = byId("post-review-caption");
  const source = byId("post-review-source");

  let draft = null;
  let review;
  let file = null;
  let busy = false;
  let version = 0;
  let imageReady = false;
  let imageUrl;
  const idPattern = /^espn-[0-9]+$/;
  const hashPattern = /^[a-f0-9]{64}$/;
  const labels = {
    awaiting_review: "Awaiting review",
    approved: "Approved",
    needs_review: "Needs review",
  };

  const controls = () => {
    draftSelect.disabled = busy || !draftSelect.options.length;
    refreshButton.disabled = busy;
    fileInput.disabled = busy || !draft || review === undefined;
    importButton.disabled = busy || !file || !draft || review === undefined;
    clearFileButton.disabled = busy || !file;
    approveButton.disabled = busy || !review || !imageReady || Boolean(file);
    needsReviewButton.disabled = busy || !review || Boolean(file);
  };
  const clearImage = () => {
    imageReady = false;
    image.hidden = true;
    image.removeAttribute("src");
    imageStatus.textContent = "";
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = undefined;
  };
  const clearFile = () => {
    file = null;
    fileInput.value = "";
  };
  const fetchResponse = (path, options = {}) =>
    fetch(path, {
      ...options,
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
  const requestJson = async (path, options) => {
    const response = await fetchResponse(path, options);
    return { response, data: await response.json() };
  };
  const readDraft = (value) => {
    const game = value?.game;
    const teams = [game?.homeTeam, game?.awayTeam];
    if (
      !value ||
      typeof value.id !== "string" ||
      !idPattern.test(value.id) ||
      !game ||
      game.provider !== "espn" ||
      game.status !== "final" ||
      value.id !== `espn-${game.gameId}` ||
      game.sourceUrl !==
        `https://www.espn.com/nba/game/_/gameId/${game.gameId}` ||
      !Number.isFinite(Date.parse(game.startsAt)) ||
      !Number.isFinite(Date.parse(game.verifiedAt)) ||
      typeof value.caption !== "string" ||
      !value.caption.trim() ||
      value.caption.length > 2200 ||
      teams.some(
        (team) =>
          !team ||
          typeof team.displayName !== "string" ||
          !team.displayName ||
          !Number.isInteger(team.score) ||
          team.score < 0,
      ) ||
      teams.filter((team) => team.id === "2").length !== 1
    )
      throw new Error("Invalid saved game.");
    return value;
  };
  const readReview = (value, draftId) => {
    if (value === null) return null;
    if (
      !value ||
      value.draftId !== draftId ||
      typeof value.imageSha256 !== "string" ||
      !hashPattern.test(value.imageSha256) ||
      typeof value.revision !== "string" ||
      !hashPattern.test(value.revision) ||
      !Object.hasOwn(labels, value.status) ||
      typeof value.caption !== "string" ||
      !value.caption.trim() ||
      value.caption.length > 2200 ||
      typeof value.updatedAt !== "string" ||
      !Number.isFinite(Date.parse(value.updatedAt))
    ) {
      throw new Error("Invalid saved review.");
    }
    return value;
  };
  const basePath = (draftId) => `/api/celtics/reviews/${draftId}`;
  const dateLabel = (date) =>
    new Date(date).toLocaleDateString(undefined, {
      timeZone: "America/New_York",
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  const gameLabel = (value) => {
    const { homeTeam, awayTeam, startsAt } = value.game;
    return `${dateLabel(startsAt)} — ${awayTeam.displayName} ${awayTeam.score}, ${homeTeam.displayName} ${homeTeam.score}`;
  };

  const showReview = async (token) => {
    resultPanel.hidden = false;
    gameText.textContent = gameLabel(draft);
    source.href = draft.game.sourceUrl;
    source.hidden = false;
    caption.textContent = review?.caption ?? draft.caption;
    decisionText.textContent = review
      ? `Decision: ${labels[review.status]}`
      : "No finished PNG has been imported for this game.";
    updatedText.textContent = review
      ? `Last updated: ${new Date(review.updatedAt).toLocaleString()}`
      : "";
    if (!review) return;
    const snapshot = review;
    imageStatus.textContent = "Loading the saved PNG…";
    try {
      const response = await fetchResponse(
        `${basePath(draft.id)}/images/${snapshot.imageSha256}.png`,
      );
      if (
        !response.ok ||
        response.headers.get("content-type")?.split(";")[0] !== "image/png"
      )
        throw new Error();
      const blob = await response.blob();
      if (token !== version) return;
      if (!blob.size || blob.size > 10_485_760) throw new Error();
      imageUrl = URL.createObjectURL(blob);
      image.src = imageUrl;
      await image.decode();
      if (token !== version) return;
      if (image.naturalWidth !== 1080 || image.naturalHeight !== 1350)
        throw new Error();
      imageReady = true;
      image.hidden = false;
      imageStatus.textContent =
        "Saved 1080 × 1350 PNG. Check its game details, crop, and outlines before approving.";
    } catch {
      if (token !== version) return;
      clearImage();
      imageStatus.textContent =
        "The saved PNG could not be displayed. Refresh or import it again. Approval is disabled; Needs review is still available.";
    }
  };

  const load = async (preferredId = draftSelect.value, notice = "") => {
    const token = ++version;
    busy = true;
    draft = null;
    review = undefined;
    clearFile();
    clearImage();
    resultPanel.hidden = true;
    source.hidden = true;
    source.removeAttribute("href");
    caption.textContent = "";
    statusText.textContent = "Loading saved games and post review…";
    controls();
    try {
      const { response, data } = await requestJson("/api/celtics/drafts");
      if (token !== version) return;
      if (!response.ok || !Array.isArray(data?.drafts)) throw new Error();
      const drafts = data.drafts
        .map(readDraft)
        .sort(
          (a, b) => Date.parse(b.game.startsAt) - Date.parse(a.game.startsAt),
        );
      if (new Set(drafts.map((value) => value.id)).size !== drafts.length)
        throw new Error();
      draftSelect.replaceChildren();
      for (const saved of drafts) {
        const option = document.createElement("option");
        option.value = saved.id;
        option.textContent = gameLabel(saved);
        draftSelect.append(option);
      }
      draft =
        drafts.find((value) => value.id === preferredId) ?? drafts[0] ?? null;
      if (!draft) {
        statusText.textContent =
          "No saved verified games yet. Prepare a Celtics final-score draft first.";
        return;
      }
      draftSelect.value = draft.id;
      const result = await requestJson(basePath(draft.id));
      if (token !== version) return;
      if (!result.response.ok) throw new Error();
      review = readReview(result.data?.review, draft.id);
      await showReview(token);
      if (token !== version) return;
      statusText.textContent =
        notice ||
        (review
          ? "Saved review loaded. Check the image, caption, and source before choosing a decision. Nothing was published."
          : "Choose the finished Canva PNG for this game, then press Import finished PNG. Nothing is imported automatically.");
    } catch {
      if (token !== version) return;
      review = undefined;
      clearImage();
      resultPanel.hidden = true;
      statusText.textContent =
        "The saved post review could not be loaded. Check that JARVIS is running, then press Refresh post review. Decisions are disabled until the saved review can be checked.";
    } finally {
      if (token === version) {
        busy = false;
        controls();
      }
    }
  };

  const mutate = async (decision) => {
    if (busy || !draft || review === undefined) return;
    const uploading = decision === undefined;
    if (
      uploading
        ? !file
        : !review || file || (decision === "approved" && !imageReady)
    )
      return;
    const draftId = draft.id;
    const expectedRevision = review?.revision ?? null;
    const token = ++version;
    busy = true;
    controls();
    statusText.textContent = uploading
      ? "Importing the finished PNG…"
      : "Saving your review decision…";
    try {
      const { response, data } = await requestJson(
        `${basePath(draftId)}/${uploading ? "image" : "decision"}`,
        {
          method: "POST",
          headers: uploading
            ? {
                "Content-Type": "image/png",
                "x-jarvis-request": "workflow",
                "x-jarvis-review-revision": expectedRevision ?? "none",
              }
            : {
                "Content-Type": "application/json",
                "x-jarvis-request": "workflow",
              },
          body: uploading
            ? file
            : JSON.stringify({ status: decision, expectedRevision }),
        },
      );
      if (token !== version) return;
      if (response.status === 409) {
        await load(
          draftId,
          "This review changed on another device. Your request was not applied. The latest review is loaded; inspect it before acting again.",
        );
        return;
      }
      if (!response.ok) {
        if ([400, 404, 413, 415].includes(response.status)) {
          statusText.textContent =
            typeof data?.error === "string"
              ? data.error
              : "The request was rejected. Refresh the review before trying again.";
          return;
        }
        throw new Error();
      }
      if (
        !["saved", "existing"].includes(data?.status) ||
        !readReview(data.review, draftId)
      )
        throw new Error();
      await load(
        draftId,
        uploading
          ? data.status === "existing"
            ? "The same PNG and caption are already saved. The existing decision was preserved."
            : "PNG imported. Review the saved image and caption below. Nothing was approved or published by this import."
          : "Review decision saved. The current saved review is shown below. Nothing was published to Instagram.",
      );
    } catch {
      if (token !== version) return;
      await load(
        draftId,
        "The request outcome was not confirmed. The current saved review has been reloaded; check its image and decision before retrying. No request was automatically repeated.",
      );
    } finally {
      if (token === version) {
        busy = false;
        controls();
      }
    }
  };

  fileInput.addEventListener("change", () => {
    if (busy) return;
    const selected = fileInput.files?.[0];
    clearFile();
    if (!selected) {
      controls();
      return;
    }
    if (
      !/\.png$/i.test(selected.name) ||
      (selected.type && selected.type !== "image/png") ||
      !selected.size ||
      selected.size > 10_485_760
    ) {
      statusText.textContent =
        "Choose a finished PNG no larger than 10 MB. Nothing was uploaded.";
    } else {
      file = selected;
      statusText.textContent = `Selected: ${file.name}. Confirm it belongs to this game, then press Import finished PNG. The saved image below has not changed.`;
    }
    controls();
  });
  clearFileButton.addEventListener("click", () => {
    if (busy) return;
    clearFile();
    controls();
    statusText.textContent =
      "File selection cleared. The saved post and review decision were not changed.";
  });
  draftSelect.addEventListener("change", () => {
    if (!busy) void load(draftSelect.value);
  });
  refreshButton.addEventListener("click", () => {
    if (!busy) void load();
  });
  importButton.addEventListener("click", () => {
    void mutate();
  });
  approveButton.addEventListener("click", () => {
    void mutate("approved");
  });
  needsReviewButton.addEventListener("click", () => {
    void mutate("needs_review");
  });
  window.addEventListener("pagehide", () => {
    version++;
    clearImage();
    controls();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) void load();
  });
  void load();
})();
