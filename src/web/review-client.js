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
  const photoInput = byId("post-review-photo");
  const prepareButton = byId("post-review-prepare");
  const clearPhotoButton = byId("post-review-clear-photo");
  const findPhotosButton = byId("post-review-find-photos");
  const photoSearchStatus = byId("post-review-photo-search-status");
  const photoSuggestions = byId("post-review-photo-suggestions");

  let draft = null;
  let review;
  let file = null;
  let photo = null;
  let selectedPhotoPreview = null;
  let busy = false;
  let version = 0;
  let imageReady = false;
  let imageUrl;
  let prepareController;
  let photoController;
  let draftListController;
  let pageActive = true;
  const suggestions = [];
  const previewUrls = new Set();
  const loadedPreviews = new Map();
  let previewBytes = 0;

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
    approveButton.disabled =
      busy ||
      !review ||
      !imageReady ||
      Boolean(file) ||
      Boolean(photo) ||
      Boolean(selectedPhotoPreview);
    needsReviewButton.disabled =
      busy ||
      !review ||
      Boolean(file) ||
      Boolean(photo) ||
      Boolean(selectedPhotoPreview);
    photoInput.disabled = busy || !draft || review === undefined;
    prepareButton.disabled = busy || !draft || review === undefined || (!photo && !selectedPhotoPreview);
    clearPhotoButton.disabled = busy || (!photo && !selectedPhotoPreview);
    findPhotosButton.disabled = busy || !draft || review === undefined;

    const buttons = photoSuggestions.querySelectorAll("button");
    for (const button of buttons) {
      button.disabled = busy || button.dataset.loaded === "true";
      if (button.dataset.previewId) {
        const selected = selectedPhotoPreview?.preview.id === button.dataset.previewId;
        button.textContent = selected ? "Photo selected" : "Use this photo";
        button.setAttribute("aria-pressed", String(selected));
      }
    }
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

  const clearPhoto = () => {
    photo = null;
    selectedPhotoPreview = null;
    photoInput.value = "";
  };

  const clearSuggestions = () => {
    for (const url of previewUrls) {
      URL.revokeObjectURL(url);
    }

    selectedPhotoPreview = null;
    loadedPreviews.clear();
    previewBytes = 0;
    previewUrls.clear();
    suggestions.length = 0;
    photoSuggestions.replaceChildren();
    photoSearchStatus.textContent =
      "Press Find photos to look for recent @celtics photos for this game. Nothing is selected automatically.";
  };

  const renderSuggestions = () => {
    photoSuggestions.replaceChildren();

    for (const suggestion of suggestions) {
      const container = document.createElement("article");

      const date = document.createElement("p");
      date.textContent = new Date(suggestion.postedAt).toLocaleString();

      const paragraph = document.createElement("p");
      paragraph.textContent = suggestion.caption;

      const link = document.createElement("a");
      link.textContent = "View original @celtics post";
      link.href = suggestion.sourceUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";

      const previewButton = document.createElement("button");
      previewButton.type = "button";
      previewButton.textContent = "Load photo preview";
      previewButton.dataset.photoId = suggestion.id;

      previewButton.addEventListener("click", () => {
        void loadPhotoPreview(suggestion, container, previewButton);
      });

      container.append(date, paragraph, link, previewButton);
      photoSuggestions.append(container);
    }
  };

  const fetchResponse = (path, options = {}, timeoutMs = 30_000) =>
    fetch(path, {
      ...options,
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
      signal: options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs),
    });

  const requestJson = async (path, options, timeoutMs) => {
    const response = await fetchResponse(path, options, timeoutMs);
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

  const readSuggestion = (value, draftId) => {
    if (
      !value ||
      typeof value.id !== "string" ||
      !value.id.match(/^\d+$/) ||
      value.draftId !== draftId ||
      typeof value.sourceUrl !== "string" ||
      !value.sourceUrl.match(
        /^https:\/\/www\.instagram\.com\/p\/[A-Za-z0-9_-]+\/$/,
      ) ||
      typeof value.postedAt !== "string" ||
      !Number.isFinite(Date.parse(value.postedAt)) ||
      typeof value.caption !== "string" ||
      value.caption.length > 10_000 ||
      typeof value.opponentMentioned !== "boolean"
    ) {
      throw new Error("Invalid photo suggestion.");
    }

    return value;
  };

  const readPhotoPreview = (value, draftId) => {
    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

    if (!value || typeof value.id !== "string" || !uuidRegex.test(value.id)) {
      throw new Error("Invalid photo preview.");
    }

    readSuggestion({ ...value, id: "0" }, draftId);

    const { width, height } = value;

    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width <= 0 ||
      height <= 0 ||
      width > 16_384 ||
      height > 16_384 ||
      width * height > 40_000_000
    ) {
      throw new Error("Invalid photo preview.");
    }

    return value;
  };

  const loadPhotoPreview = async (suggestion, container, button) => {
    if (
      busy ||
      !draft ||
      review === undefined ||
      suggestion.draftId !== draft.id ||
      button.dataset.loaded === "true"
    ) {
      return;
    }

    if (loadedPreviews.size >= 8) {
      photoSearchStatus.textContent = "Eight previews are loaded. Use Find photos to clear them before loading more.";
      return;
    }
    const draftId = draft.id;
    const token = ++version;
    const controller = new AbortController();
    photoController = controller;
    busy = true;
    controls();

    let pendingPreviewUrl;

    try {
      photoSearchStatus.textContent = "Loading this photo preview...";

      const { response, data } = await requestJson(
        `/api/celtics/photos/${draftId}/previews/${suggestion.id}`,
        {
          method: "POST",
          headers: {
            "x-jarvis-request": "workflow",
          },
          signal: controller.signal,
        },
        60_000,
      );

      if (token !== version) return;

      if (!response.ok || data?.status !== "available") {
        throw new Error("Invalid photo preview response.");
      }

      const preview = readPhotoPreview(data.preview, draftId);
      const fetchedResponse = await fetchResponse(
        `/api/celtics/photos/${draftId}/images/${preview.id}.png`,
        {
          method: "GET",
          signal: controller.signal,
        },
      );

      if (token !== version) return;

      const contentType = fetchedResponse.headers
        .get("content-type")
        ?.split(";")[0]
        .trim();

      if (!fetchedResponse.ok || contentType !== "image/png") {
        throw new Error("Invalid photo preview image.");
      }

      const blob = await fetchedResponse.blob();

      if (token !== version) return;

      if (blob.size === 0 || blob.size > 10_485_760 || previewBytes + blob.size > 41_943_040) {
        throw new Error("Invalid photo preview image.");
      }

      const previewImage = document.createElement("img");
      previewImage.alt =
        "Photo candidate from @celtics; confirm it belongs to the selected game.";
      previewImage.style.maxWidth = "100%";
      previewImage.style.height = "auto";

      pendingPreviewUrl = URL.createObjectURL(blob);
      previewImage.src = pendingPreviewUrl;

      await previewImage.decode();

      if (token !== version) return;

      if (
        previewImage.naturalWidth !== preview.width ||
        previewImage.naturalHeight !== preview.height
      ) {
        throw new Error("Invalid photo preview image.");
      }

      const selectionButton = document.createElement("button");
      selectionButton.type = "button";
      selectionButton.dataset.previewId = preview.id;
      selectionButton.textContent = "Use this photo";
      selectionButton.addEventListener("click", () => {
        if (busy || !draft || draft.id !== draftId || !loadedPreviews.has(preview.id)) return;
        clearFile();
        clearPhoto();
        selectedPhotoPreview = loadedPreviews.get(preview.id);
        controls();
        photoSearchStatus.textContent = "Photo selected. Press Prepare post, then inspect the finished crop and game details. Nothing has been approved or published.";
      });
      loadedPreviews.set(preview.id, { preview, blob });
      previewBytes += blob.size;
      container.append(previewImage, selectionButton);
      previewUrls.add(pendingPreviewUrl);
      pendingPreviewUrl = undefined;

      button.dataset.loaded = "true";
      button.textContent = "Preview loaded";

      photoSearchStatus.textContent =
        "Photo preview loaded. Check that it belongs to this game. No photo has been selected and the saved post has not changed.";
    } catch (error) {
      if (token === version) {
        photoSearchStatus.textContent =
          "This photo preview could not be loaded. Try again or upload your own game photo.";
      }
    } finally {
      if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
      if (photoController === controller) photoController = null;
      if (token === version) {
        busy = false;
        controls();
      }
    }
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
      : "No finished post has been saved for this game.";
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
    clearImage();
    clearFile();
    clearPhoto();
    clearSuggestions();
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
          : "Choose a game photo and press Prepare post, or import a finished Canva PNG. Nothing is uploaded automatically.");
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

  const syncReadyDraft = async (readyId) => {
    if (!pageActive || busy || draftListController || typeof readyId !== "string" || !idPattern.test(readyId) ||
        Array.from(draftSelect.options).some(option => option.value === readyId)) return;
    const token = version;
    const controller = new AbortController();
    draftListController = controller;
    try {
      const { response, data } = await requestJson("/api/celtics/drafts", { signal: controller.signal });
      if (!pageActive || token !== version || busy) return;
      if (!response.ok || !Array.isArray(data?.drafts)) throw new Error("Invalid saved games response.");
      const savedGames = data.drafts.map(readDraft).sort((a, b) => Date.parse(b.game.startsAt) - Date.parse(a.game.startsAt));
      if (new Set(savedGames.map(game => game.id)).size !== savedGames.length || !savedGames.some(game => game.id === readyId)) {
        throw new Error("Invalid saved games response.");
      }
      const selectedId = draftSelect.value;
      const options = new Map(Array.from(draftSelect.options, option => [option.value, option]));
      const ordered = [];
      for (const saved of savedGames) {
        let option = options.get(saved.id);
        if (!option) {
          option = document.createElement("option");
          option.value = saved.id;
          option.textContent = gameLabel(saved);
        }
        ordered.push(option);
        options.delete(saved.id);
      }
      // Preserve options not present in this response, along with the current selection.
      ordered.push(...options.values());
      draftSelect.replaceChildren(...ordered);
      draftSelect.value = selectedId;
      controls();
    } catch {
      // Keep the current review intact. The next watcher announcement retries
      // because the missing draft was not added to the options.
    } finally {
      if (draftListController === controller) draftListController = undefined;
    }
  };

  const mutate = async (decision) => {
    if (busy || !draft || review === undefined) return;
    const preparing = decision === "prepare";
    const uploading = decision === undefined;
    if (
      preparing
        ? (!photo && !selectedPhotoPreview)
        : uploading
          ? !file
          : !review ||
            file ||
            Boolean(selectedPhotoPreview) ||
            photo ||
            (decision === "approved" && !imageReady)
    ) {
      return;
    }

    const draftId = draft.id;
    const background = photo ?? selectedPhotoPreview?.blob;
    if (preparing && selectedPhotoPreview && selectedPhotoPreview.preview.draftId !== draftId) return;
    const expectedRevision = review?.revision ?? null;
    const token = ++version;
    busy = true;
    controls();
    statusText.textContent = preparing
      ? "Preparing the scorecard with your game photo…"
      : uploading
        ? "Importing the finished PNG…"
        : "Saving your review decision…";
    const controller = preparing ? new AbortController() : undefined;
    if (preparing) prepareController = controller;
    try {
      const { response, data } = await requestJson(
        `${basePath(draftId)}/${preparing ? "render" : uploading ? "image" : "decision"}`,
        {
          method: "POST",
          ...(controller ? { signal: controller.signal } : {}),
          headers:
            uploading || preparing
              ? {
                  "Content-Type": preparing
                    ? background.type ||
                      (/\.png$/i.test(background.name ?? "") ? "image/png" : "image/jpeg")
                    : "image/png",
                  "x-jarvis-request": "workflow",
                  "x-jarvis-review-revision": expectedRevision ?? "none",
                }
              : {
                  "Content-Type": "application/json",
                  "x-jarvis-request": "workflow",
                },
          body: preparing
            ? background
            : uploading
              ? file
              : JSON.stringify({ status: decision, expectedRevision }),
        },
        preparing ? 60_000 : 30_000,
      );
      if (token !== version) return;
      if (response.status === 409) {
        if (data?.status !== "conflict") {
          statusText.textContent =
            "A Celtics photo is already being rendered. Wait for it to finish, then refresh the review before retrying.";
          return;
        }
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
        preparing
          ? data.status === "existing"
            ? "The same post and caption are already saved. The existing decision was preserved."
            : "Post prepared. Inspect the saved crop, scores, opponent, date, and caption before approving. Nothing was approved or published by preparation."
          : uploading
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
      if (prepareController === controller) prepareController = undefined;
      if (token === version) {
        busy = false;
        controls();
      }
    }
  };

  const findPhotos = async () => {
    if (busy || !draft || review === undefined) return;

    const draftId = draft.id;
    const token = ++version;
    busy = true;
    clearSuggestions();
    controls();
    photoSearchStatus.textContent =
      "Looking for recent @celtics photos for this game...";

    const controller = new AbortController();
    photoController = controller;

    try {
      const { response, data } = await requestJson(
        `/api/celtics/photos/${draftId}/suggestions`,
        {
          method: "POST",
          headers: {
            "x-jarvis-request": "workflow",
          },
          signal: controller.signal,
        },
        60_000,
      );

      if (token !== version) return;
      if (
        !response.ok ||
        data?.status !== "available" ||
        !Array.isArray(data?.suggestions)
      ) {
        throw new Error("Invalid photo suggestions response.");
      }

      if (data.suggestions.length > 40)
        throw new Error("Invalid photo suggestions response.");

      const validated = data.suggestions.map((suggestion) => {
        return readSuggestion(suggestion, draftId);
      });

      if (new Set(validated.map((value) => value.id)).size !== validated.length)
        throw new Error("Invalid photo suggestions response.");

      suggestions.push(...validated);
      renderSuggestions();

      photoSearchStatus.textContent = suggestions.length
        ? `Found ${suggestions.length} photo candidates. Check the original posts and previews before selecting one; game association is not confirmed automatically.`
        : "No photo candidates were found in this game's time window. You can upload your own game photo.";
    } catch (error) {
      if (token === version) {
        photoSearchStatus.textContent =
          "Photo suggestions could not be loaded. You can retry Find photos or upload your own game photo.";
      }
    } finally {
      if (photoController === controller) photoController = null;

      if (token === version) {
        busy = false;
        controls();
      }
    }
  };

  findPhotosButton.addEventListener("click", () => void findPhotos());

  fileInput.addEventListener("change", () => {
    if (busy) return;
    const selected = fileInput.files?.[0];
    file = null;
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
      fileInput.value = "";
      statusText.textContent =
        "Choose a finished PNG no larger than 10 MB. Nothing was uploaded.";
    } else {
      clearPhoto();
      file = selected;
      statusText.textContent = `Selected: ${file.name}. Confirm it belongs to this game, then press Import finished PNG. The saved image below has not changed.`;
    }
    controls();
  });

  photoInput.addEventListener("change", () => {
    if (busy) return;
    const selected = photoInput.files?.[0];
    photo = null;
    if (!selected) {
      controls();
      return;
    }
    const expectedType = /\.png$/i.test(selected.name)
      ? "image/png"
      : /\.jpe?g$/i.test(selected.name)
        ? "image/jpeg"
        : null;
    if (
      !expectedType ||
      (selected.type && selected.type !== expectedType) ||
      !selected.size ||
      selected.size > 10_485_760
    ) {
      photoInput.value = "";
      statusText.textContent =
        "Choose a PNG or JPEG game photo no larger than 10 MB. Nothing was uploaded.";
    } else {
      clearFile();
      selectedPhotoPreview = null;
      photo = selected;
      statusText.textContent =
        "Game photo selected. Press Prepare post to create the scorecard. The saved post has not changed.";
    }
    controls();
  });

  clearPhotoButton.addEventListener("click", () => {
    if (busy) return;
    clearPhoto();
    controls();
    statusText.textContent =
      "Photo selection cleared. The saved post and review decision were not changed.";
  });

  prepareButton.addEventListener("click", () => {
    void mutate("prepare");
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

  window.addEventListener("jarvis:celtics-draft-ready", (event) => {
    void syncReadyDraft(event.detail?.draftId);
  });

  window.addEventListener("pagehide", () => {
    pageActive = false;
    version++;
    draftListController?.abort();
    prepareController?.abort();
    photoController?.abort();
    clearFile();
    clearPhoto();
    clearImage();
    clearSuggestions();
    controls();
  });

  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      pageActive = true;
      void load();
    }
  });

  void load();
})();
