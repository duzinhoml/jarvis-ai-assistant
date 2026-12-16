import { useEffect, useState } from "react";
import { Button, Rows, Text } from "@canva/app-ui-kit";
import { openDesign } from "@canva/design";
import * as styles from "styles/components.css";
import { parseEditorData, editorFileDraftId } from "./editor-data";
import type { EditorData } from "./editor-data";
import { planTemplateChanges, TemplateValidationError } from "./template-plan";
import { applyPhotoBackground, MAX_PHOTO_BYTES } from "./photo-background";

export const App = () => {
  const [data, setData] = useState<EditorData | undefined>();
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [photo, setPhoto] = useState<{ name: string; url: string; file: File }>();
  const [photoReady, setPhotoReady] = useState(false);
  const [photoApplied, setPhotoApplied] = useState(false);
  const [photoMessage, setPhotoMessage] = useState("Choose an unfiltered JPG or PNG from the selected game. Selecting a photo only previews it. Apply uploads it to Canva and replaces the current page background.");
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);

  const choosePhoto = (file: File | undefined) => {
    if (!file) return;
    setPhoto(undefined);
    setPhotoReady(false); setPhotoApplied(false);
    const supported = (file.type === "image/png" && /\.png$/i.test(file.name))
      || (file.type === "image/jpeg" && /\.jpe?g$/i.test(file.name));
    if (!supported || file.size === 0 || file.size > MAX_PHOTO_BYTES) {
      setPhotoMessage("Choose a nonempty JPG or PNG up to 7 MB. Nothing was uploaded or changed in Canva.");
      return;
    }
    setPhoto({ name: file.name, url: URL.createObjectURL(file), file });
    setPhotoMessage("Loading photo preview. Nothing has been uploaded or applied to Canva.");
  };
  const [message, setMessage] = useState("Open your separate two-layer scorecard copy. Both scores must have two 444 layers, with Boston on the left and the opponent on the right.");

  const loadData = async (file: File | undefined) => {
    setData(undefined); setReady(false);
    setPhotoApplied(false);
    if (!file) return;
    const expectedDraftId = editorFileDraftId(file.name);
    if (!expectedDraftId) {
      setMessage("Choose the game-data JSON downloaded from JARVIS. Team/date filenames and browser suffixes such as (1) are supported. Nothing was changed."); return;
    }
    if (file.size > 16384) {
      setMessage("This file is larger than the 16 KB game-data limit. Choose JARVIS's game-data JSON, not an image or another export. Nothing was changed."); return;
    }
    setBusy(true);
    try {
      const parsed = parseEditorData(JSON.parse(await file.text()));
      if (parsed.draftId !== expectedDraftId) throw new Error("Game identity mismatch.");
      setData(parsed);
      setMessage("Game data loaded. Check the displayed scores, nickname, date, and source, then inspect your disposable copy. The file is a snapshot, not a live lookup.");
    } catch {
      setMessage("Game data was rejected. Choose an unchanged JSON download from JARVIS. Nothing was changed.");
    } finally { setBusy(false); }
  };

  const inspect = async () => {
    if (!data) return;
    setBusy(true); setReady(false);
    try {
      await openDesign({ type: "current_page" }, async (session) => {
        planTemplateChanges(session.page, data);
        setReady(true);
        setMessage("Copy recognized: two 444 layers on the left for Boston and two on the right for the opponent. Confirm this is a separate copy and review the imported game before filling.");
      });
    } catch (error) {
      setMessage(error instanceof TemplateValidationError
        ? error.message : "Could not inspect this page. Check design read/write permissions. Nothing was changed.");
    } finally { setBusy(false); }
  };

  const fill = async () => {
    if (!data) return;
    setBusy(true);
    setReady(false);
    try {
      await openDesign({ type: "current_page" }, async (session) => {
        // Revalidate and prepare every target before mutating any existing range.
        const changes = planTemplateChanges(session.page, data);
        for (const { element, original, value } of changes) {
          element.text.replaceText({ index: 0, length: original.length }, value);
        }
        await session.sync();
        setMessage("Both layers of each score, opponent nickname, and date were updated from the imported draft. No formatting or effects were explicitly changed. Review the design and PNG before use. Nothing has been published.");
      });
    } catch {
      setMessage("The edit was not confirmed. Inspect the disposable copy before retrying; partial changes may exist.");
    } finally { setBusy(false); }
  };

  const applyPhoto = async () => {
    if (!photo || !photoReady || !data || busy || photoApplied) return;
    setBusy(true);
    setPhotoMessage("Uploading the selected photo and applying it behind the scorecard. Stay on this page until the operation finishes.");
    try {
      await applyPhotoBackground(photo.file, data);
      setPhotoApplied(true);
      setPhotoMessage("Photo background applied without filters. Review Canva's crop and adjust it if needed. Scorecard elements were not edited. Export a PNG to check the finished post; nothing has been published.");
    } catch (error) {
      setPhotoMessage(error instanceof TemplateValidationError ? error.message
        : "The photo operation was not confirmed. Inspect the background before retrying; the photo may already be in your Canva uploads or on the page.");
    } finally { setBusy(false); }
  };

  return (
    <div className={styles.scrollContainer}>
      <Rows spacing="2u">
        <Text>JARVIS Celtics scorecard</Text>
        <Text>Use a separate copy. Canva may autosave edits. Never fill the master. Import a game-data JSON downloaded from JARVIS; do not edit its contents.</Text>
        <label>Saved JARVIS draft JSON<input type="file" accept=".json,application/json" disabled={busy} onChange={(event) => { void loadData(event.target.files?.[0]); event.target.value = ""; }} /></label>
        {data && <>
          <Text>Celtics {data.text.boston} — {data.text.nickname} {data.text.opponent}. {data.text.date}. {data.text.status}.</Text>
          <Text>Draft: {data.draftId}. Verified at: {data.verifiedAt}.</Text>
          <Text>Source: {data.sourceUrl}</Text>
        </>}
        <label>Game photo (JPG or PNG, up to 7 MB)<input type="file" accept=".jpg,.jpeg,.png,image/jpeg,image/png" disabled={busy} onChange={(event) => { choosePhoto(event.target.files?.[0]); event.target.value = ""; }} /></label>
        {photo && <>
          <Text>Selected photo: {photo.name}</Text>
          <img className={styles.photoPreview} src={photo.url} alt="Selected game photo preview"
            onLoad={() => { setPhotoReady(true); setPhotoMessage("Photo preview ready. Confirm this is a separate scorecard copy and the photo belongs to the imported game. Apply replaces the existing page background without filters. Filling game text remains a separate action."); }}
            onError={() => { setPhoto(undefined); setPhotoReady(false); setPhotoMessage("The photo could not be decoded. Choose another JPG or PNG. Nothing was uploaded or changed in Canva."); }} />
          <Button variant="secondary" disabled={busy} onClick={() => { setPhoto(undefined); setPhotoReady(false); setPhotoApplied(false); setPhotoMessage("Photo selection cleared. Clearing the selection does not remove a background already applied to Canva."); }}>Clear selected photo</Button>
        </>}
        <Button variant="primary" disabled={busy || !data || !photoReady || !photo || photoApplied} onClick={applyPhoto}>Apply photo as background</Button>
        <Text>{photoMessage}</Text>
        <Button variant="secondary" disabled={busy || !data} onClick={inspect}>Inspect Canva copy</Button>
        <Button variant="primary" disabled={busy || !ready || !data} onClick={fill}>Fill selected game in Canva copy</Button>
        <Text>{message}</Text>
      </Rows>
    </div>
  );
};
