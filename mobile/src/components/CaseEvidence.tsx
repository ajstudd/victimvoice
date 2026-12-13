import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  useMemo,
} from "react";
import {
  View,
  Image,
  AppState,
  Platform,
  Linking,
  Pressable,
} from "react-native";
import { useFocusEffect } from "expo-router";
import * as Picker from "expo-document-picker";
import * as Crypto from "expo-crypto";
import * as Sharing from "expo-sharing";
import { File, Paths } from "expo-file-system";
import { fetch as expoFetch } from "expo/fetch";
import { useVideoPlayer, VideoView } from "expo-video";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { Button, Field, Notice, T, Row, Icon, s, colors } from "./ui";
import { useApp } from "../state/AppState";
import { useConversationSync } from "../hooks/useConversationSync";
import { supabase, accountClient, cloudError } from "../lib/supabase";
import {
  evidenceRpc,
  evidenceDownloadUrl,
  type EvidenceContext,
  addEvidenceLink,
  listEvidence,
  uploadEvidence,
} from "../../../shared/case-evidence";
import {
  EvidenceItem,
  EVIDENCE_TYPES,
  evidenceSize,
  validateEvidenceFile,
  publicEvidenceLink,
} from "../../../shared/evidence";

const digest = async (bytes: ArrayBuffer) =>
  Array.from(
    new Uint8Array(
      await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes),
    ),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
type Preview = { item: EvidenceItem; uri?: string; link?: string };
export function CaseEvidence({
  requestId,
  context = "case",
  participantIds,
  mode = "library",
  onShared,
  onManageAccess,
}: {
  requestId: string;
  context?: EvidenceContext;
  participantIds?: string[];
  mode?: "library" | "chat" | "compose";
  onShared?: () => void;
  onManageAccess?: () => void;
}) {
  const { session: authSession } = useApp();
  const client = useMemo(
    () => (authSession ? accountClient(authSession) : supabase),
    [authSession],
  );
  const [items, setItems] = useState<EvidenceItem[]>([]);
  const [label, setLabel] = useState("");
  const [link, setLink] = useState("");
  const [selected, setSelected] = useState<Picker.DocumentPickerAsset | null>(
    null,
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [linkMode, setLinkMode] = useState(false);
  const generation = useRef(0);
  const local = useRef<File | null>(null);
  const objectUrl = useRef<string | null>(null);
  const picked = useRef<File | null>(null);
  const close = useCallback(() => {
    generation.current++;
    if (local.current?.exists) local.current.delete();
    local.current = null;
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = null;
    setPreview(null);
  }, []);
  const loadEvidence = useCallback(
    async (signal: AbortSignal) =>
      listEvidence(client, requestId, signal, context),
    [client, requestId, context],
  );
  const receiveEvidence = useCallback((value: EvidenceItem[]) => {
    setItems(value);
    setError("");
  }, []);
  const failEvidence = useCallback(
    (cause: unknown) => {
      setItems([]);
      close();
      setError(cloudError(cause));
    },
    [close],
  );
  const refresh = useConversationSync(
    loadEvidence,
    receiveEvidence,
    failEvidence,
  );
  useFocusEffect(
    useCallback(() => {
      void refresh();
      const listener = AppState.addEventListener("change", (state) => {
        if (state !== "active") close();
      });
      return () => {
        listener.remove();
        close();
        if (picked.current?.exists) picked.current.delete();
        picked.current = null;
        setSelected(null);
      };
    }, [refresh, close]),
  );
  async function choose() {
    try {
      const result = await Picker.getDocumentAsync({
        type: EVIDENCE_TYPES,
        multiple: false,
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      if (picked.current?.exists) picked.current.delete();
      const asset = result.assets[0];
      setSelected(asset);
      setLink("");
      if (Platform.OS !== "web") picked.current = new File(asset.uri);
      if (!label) setLabel(asset.name.slice(0, 160));
    } catch (e) {
      setError(cloudError(e));
    }
  }
  async function share(name: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (selected) {
        const size =
          selected.size ??
          (Platform.OS === "web"
            ? selected.file?.size
            : new File(selected.uri).size) ??
          0;
        const mime = selected.mimeType || selected.file?.type || "";
        validateEvidenceFile(size, mime, name);
        const bytes =
          Platform.OS === "web"
            ? await selected.file!.arrayBuffer()
            : await new File(selected.uri).arrayBuffer();
        await uploadEvidence(
          client,
          requestId,
          name,
          mime,
          bytes,
          await digest(bytes),
          context,
          participantIds,
        );
        if (picked.current?.exists) picked.current.delete();
        picked.current = null;
      } else
        await addEvidenceLink(
          client,
          requestId,
          name,
          link.trim(),
          context,
          participantIds,
        );
      setSelected(null);
      setLink("");
      setLabel("");
      setLinkMode(false);
      await refresh();
      onShared?.();
    } catch (e) {
      setError(cloudError(e));
    } finally {
      setBusy(false);
    }
  }
  async function view(item: EvidenceItem) {
    close();
    const attempt = generation.current;
    setBusy(true);
    setError("");
    try {
      const result = await client.rpc(evidenceRpc("open", context), {
        p_evidence_id: item.id,
      });
      if (result.error) throw result.error;
      if (attempt !== generation.current) return;
      const opened = result.data;
      if (opened.kind === "link") {
        setPreview({ item, link: publicEvidenceLink(opened.url) });
        return;
      }
      const token = authSession?.access_token;
      if (!token) throw new Error("Please sign in again.");
      const response = await expoFetch(
        evidenceDownloadUrl(process.env.EXPO_PUBLIC_SUPABASE_URL!, context, opened.storage_path),
        {
          headers: {
            Authorization: `Bearer ${token}`,
            apikey: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
          },
        },
      );
      if (!response.ok)
        throw new Error(
          "This evidence could not be opened. Your case access may have changed.",
        );
      const bytes = await response.arrayBuffer();
      if (attempt !== generation.current) return;
      if ((await digest(bytes)) !== opened.sha256)
        throw new Error(
          "The file fingerprint does not match. Do not use this copy as evidence.",
        );
      if (attempt !== generation.current) return;
      let uri: string;
      if (Platform.OS === "web") {
        uri = URL.createObjectURL(
          new Blob([bytes], { type: opened.mime_type }),
        );
        objectUrl.current = uri;
      } else {
        const ext = opened.mime_type.split("/")[1].replace("mpeg", "mp3");
        const f = new File(
          Paths.cache,
          `vv-evidence-${Crypto.randomUUID()}.${ext}`,
        );
        f.create();
        f.write(new Uint8Array(bytes));
        local.current = f;
        uri = f.uri;
      }
      setPreview({ item, uri });
    } catch (e) {
      if (attempt === generation.current) setError(cloudError(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!preview) return;
    let active = true;
    const timer = setInterval(() => {
      void client
        .rpc(evidenceRpc("open", context), { p_evidence_id: preview.item.id })
        .then(({ error }) => {
          if (active && error) {
            close();
            setError("Evidence access has changed.");
          }
        });
    }, 20_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [preview, close, context, client]);
  const linkLabel = () => {
    try {
      return new URL(link.trim()).hostname;
    } catch {
      return "";
    }
  };
  const ready = selected ? true : Boolean(link.trim());
  return (
    <View style={{ gap: 16 }}>
      {mode !== "compose" && (
        <>
          <View style={s.between}>
            <T kind="heading">
              {mode === "chat" ? "Shared in this chat" : "Files & links"}
            </T>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh files"
              onPress={refresh}
              style={{
                width: 48,
                height: 48,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="refresh-cw" size={18} />
            </Pressable>
          </View>
          {onManageAccess && (
            <Button title="Manage staff media access" tone="outline" onPress={onManageAccess} />
          )}
          {items.length ? (
            <View>
              {items.map((item) => (
                <Row
                  key={item.id}
                  title={item.label}
                  subtitle={`${item.kind === "link" ? "Link" : evidenceSize(item.byte_size)} · ${new Date(item.created_at).toLocaleString()} · Tap to open`}
                  icon={
                    item.kind === "link"
                      ? "link"
                      : item.mime_type?.startsWith("image/")
                        ? "image"
                        : item.mime_type?.startsWith("video/")
                          ? "film"
                          : item.mime_type?.startsWith("audio/")
                            ? "music"
                            : "file-text"
                  }
                  onPress={() => {
                    if (!busy) void view(item);
                  }}
                />
              ))}
            </View>
          ) : (
            <T>
              Nothing shared yet. Screenshots, photos, voice notes or links can
              help the team understand.
            </T>
          )}
          {preview && (
            <View style={[s.panel, { backgroundColor: colors.peach }]}>
              <View style={s.between}>
                <T kind="label" style={{ flex: 1 }}>
                  {preview.item.label}
                </T>
                <Button title="Close" tone="outline" onPress={close} />
              </View>
              <T kind="caption">
                Private file · Case #{requestId.slice(0, 8)} ·{" "}
                {new Date().toLocaleDateString()}
              </T>
              {preview.link ? (
                <>
                  <Notice text="This opens an external website. Its owner may see your visit; app screenshot protection does not apply there." />
                  <T selectable>{preview.link}</T>
                  <Button
                    title="Open external website"
                    tone="outline"
                    onPress={() => {
                      void Linking.openURL(preview.link!).catch(() =>
                        setError(
                          "Could not open this website. Please check your connection.",
                        ),
                      );
                    }}
                  />
                </>
              ) : (
                preview.uri && (
                  <NativeMedia
                    uri={preview.uri}
                    mime={preview.item.mime_type || ""}
                    label={preview.item.label}
                  />
                )
              )}
            </View>
          )}
        </>
      )}
      {mode !== "chat" && (
        <View style={[s.panel, { backgroundColor: colors.lilac }]}>
          <T kind="label">Share something new</T>
          {selected ? (
            <>
              <View style={[s.row, { alignItems: "center" }]}>
                <Icon name="file" size={18} />
                <T kind="label" numberOfLines={1} style={{ flex: 1 }}>
                  {selected.name}
                </T>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Remove selected file"
                  disabled={busy}
                  onPress={() => {
                    if (picked.current?.exists) picked.current.delete();
                    picked.current = null;
                    setSelected(null);
                    setLabel("");
                  }}
                  style={{
                    width: 48,
                    height: 48,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="x" size={18} />
                </Pressable>
              </View>
              <Field
                label="Name it so you can find it later"
                value={label}
                onChangeText={setLabel}
                maxLength={160}
              />
            </>
          ) : linkMode ? (
            <>
              <Field
                label="Link"
                value={link}
                onChangeText={setLink}
                autoCapitalize="none"
                keyboardType="url"
                placeholder="https://"
                maxLength={2048}
              />
              <Field
                label="Short description (optional)"
                value={label}
                onChangeText={setLabel}
                maxLength={160}
              />
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setLinkMode(false);
                  setLink("");
                }}
                style={{ minHeight: 44, justifyContent: "center" }}
              >
                <T style={s.link}>Choose a file instead</T>
              </Pressable>
            </>
          ) : (
            <>
              <Button
                title="Choose media or a document"
                icon="paperclip"
                tone="cream"
                onPress={choose}
                disabled={busy}
              />
              <Pressable
                accessibilityRole="button"
                onPress={() => setLinkMode(true)}
                style={{ minHeight: 44, justifyContent: "center" }}
              >
                <T style={s.link}>Share a link instead</T>
              </Pressable>
            </>
          )}
          {(selected || linkMode) && (
            <Button
              title={
                context === "incident"
                  ? "Share with current incident team"
                  : "Add to support chat"
              }
              disabled={!ready}
              busy={busy}
              onPress={() =>
                void share(label.trim() || selected?.name || linkLabel())
              }
            />
          )}
          <T kind="caption">
            {context === "incident"
              ? "Up to 5 MiB each. Shared with the current named participants only. Incident files are temporary; use a separate support conversation for ongoing help."
              : "Up to 10 MB each. Choose who can open your files in Who can see. Each view is recorded. Submitted files cannot be changed."}
          </T>
        </View>
      )}
      {Boolean(error) && <Notice text={error} tone="error" />}
    </View>
  );
}
function NativeMedia({
  uri,
  mime,
  label,
}: {
  uri: string;
  mime: string;
  label: string;
}) {
  const [documentError, setDocumentError] = useState("");
  if (mime.startsWith("image/"))
    return (
      <Image
        source={{ uri }}
        accessibilityLabel={label}
        style={{ width: "100%", height: 300, borderRadius: 10 }}
        resizeMode="contain"
      />
    );
  if (
    mime === "application/pdf" ||
    mime === "text/plain" ||
    mime ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  )
    return (
      <View style={{ gap: 12 }}>
        <Notice text="Opening in another app can create a copy there. Screenshot protection does not apply outside Victim Voice." />
        {Platform.OS === "web" ? (
          <a href={uri} download={label}>
            Open document
          </a>
        ) : (
          <Button
            title="Open document in another app"
            tone="outline"
            onPress={async () => {
              const copy = new File(
                Paths.cache,
                `vv-document-${Crypto.randomUUID()}.${mime === "application/pdf" ? "pdf" : mime === "text/plain" ? "txt" : "docx"}`,
              );
              try {
                copy.create();
                copy.write(new Uint8Array(await new File(uri).arrayBuffer()));
                await Sharing.shareAsync(copy.uri, { mimeType: mime });
              } catch {
                setDocumentError(
                  "Could not open this document. Please try again.",
                );
              } finally {
                if (copy.exists) copy.delete();
              }
            }}
          />
        )}
        {Boolean(documentError) && <Notice text={documentError} tone="error" />}
      </View>
    );
  if (mime.startsWith("video/")) return <VideoEvidence uri={uri} />;
  return <AudioEvidence uri={uri} />;
}
function VideoEvidence({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri);
  return (
    <VideoView
      player={player}
      style={{ width: "100%", height: 240 }}
      fullscreenOptions={{ enable: false }}
      allowsPictureInPicture={false}
    />
  );
}
function AudioEvidence({ uri }: { uri: string }) {
  const player = useAudioPlayer(uri);
  const status = useAudioPlayerStatus(player);
  return (
    <Button
      title={status.playing ? "Pause audio" : "Play audio"}
      tone="outline"
      onPress={() => (status.playing ? player.pause() : player.play())}
    />
  );
}
