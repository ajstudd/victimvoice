"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import {
  FileImage,
  Link2,
  Paperclip,
  ShieldCheck,
  X,
  ExternalLink,
  Eye,
} from "lucide-react";
import { getSupabase } from "@/lib/supabase";
import { supportError, reviewEvidence } from "@/lib/support";
import {
  evidenceRpc,
  type EvidenceContext,
  addEvidenceLink,
  listEvidence,
  openEvidence,
  uploadEvidence,
} from "@/shared/case-evidence";
import {
  EVIDENCE_TYPES,
  EvidenceItem,
  evidenceSize,
  validateEvidenceFile,
} from "@/shared/evidence";

type Preview = { item: EvidenceItem; blobUrl?: string; link?: string };
export function EvidencePanel({
  requestId,
  context = "case",
  participantIds,
  owner = false,
  reviewer = false,
  onEvidenceAdded,
  watermark = "Private case",
}: {
  requestId: string;
  context?: EvidenceContext;
  participantIds?: string[];
  owner?: boolean;
  reviewer?: boolean;
  onEvidenceAdded?: () => void;
  watermark?: string;
}) {
  const [items, setItems] = useState<EvidenceItem[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [label, setLabel] = useState("");
  const [link, setLink] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [linkMode, setLinkMode] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const generation = useRef(0);
  const blobUrl = useRef<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const clearPreview = useCallback(() => {
    generation.current++;
    if (blobUrl.current) URL.revokeObjectURL(blobUrl.current);
    blobUrl.current = null;
    setPreview(null);
  }, []);
  const refresh = useCallback(async () => {
    try {
      setItems(
        await listEvidence(getSupabase(), requestId, undefined, context),
      );
      setError("");
    } catch (e) {
      setItems([]);
      clearPreview();
      setError(supportError(e));
    }
  }, [requestId, context, clearPreview]);
  useEffect(() => {
    void refresh();
    const protect = () => {
      if (document.hidden) clearPreview();
    };
    const timer =
      context === "incident" || reviewer
        ? setInterval(() => {
            if (!document.hidden) void refresh();
          }, 10000)
        : null;
    document.addEventListener("visibilitychange", protect);
    window.addEventListener("blur", clearPreview);
    return () => {
      clearPreview();
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", protect);
      window.removeEventListener("blur", clearPreview);
    };
  }, [refresh, clearPreview, context, reviewer]);
  useEffect(() => {
    if (!preview) return;
    let active = true;
    const timer = setInterval(() => {
      void getSupabase()
        .rpc(evidenceRpc("open", context), { p_evidence_id: preview.item.id })
        .then(({ error }) => {
          if (active && error) {
            clearPreview();
            setError("Evidence access has changed.");
          }
        });
    }, 20_000);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") clearPreview();
    };
    document.addEventListener("keydown", escape);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("keydown", escape);
    };
  }, [preview, clearPreview, context]);
  async function share() {
    if (busy) return;
    setBusy(true);
    setError("");
    let name = label.trim() || file?.name.slice(0, 160) || "";
    if (!name) {
      try {
        name = new URL(link.trim()).hostname;
      } catch {}
    }
    try {
      if (file) {
        validateEvidenceFile(file.size, file.type, name);
        const bytes = await file.arrayBuffer();
        const digest = await crypto.subtle.digest("SHA-256", bytes);
        const hash = Array.from(new Uint8Array(digest), (n) =>
          n.toString(16).padStart(2, "0"),
        ).join("");
        await uploadEvidence(
          getSupabase(),
          requestId,
          name,
          file.type,
          bytes,
          hash,
          context,
          participantIds,
        );
      } else
        await addEvidenceLink(
          getSupabase(),
          requestId,
          name,
          link.trim(),
          context,
          participantIds,
        );
      setFile(null);
      setLink("");
      setLabel("");
      setLinkMode(false);
      if (input.current) input.current.value = "";
      await refresh();
      onEvidenceAdded?.();
    } catch (e) {
      setError(supportError(e));
    } finally {
      setBusy(false);
    }
  }
  async function view(item: EvidenceItem) {
    clearPreview();
    const attempt = generation.current;
    setBusy(true);
    setError("");
    try {
      const opened = await openEvidence(getSupabase(), item.id, context, {
        baseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL!,
        publishableKey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      });
      if (generation.current !== attempt) return;
      if (opened.kind === "link") setPreview({ item, link: opened.url });
      else {
        const hash = Array.from(
          new Uint8Array(
            await crypto.subtle.digest(
              "SHA-256",
              await opened.blob.arrayBuffer(),
            ),
          ),
          (n) => n.toString(16).padStart(2, "0"),
        ).join("");
        if (generation.current !== attempt) return;
        if (hash !== opened.sha256)
          throw new Error(
            "The file fingerprint does not match. Do not use this copy as evidence.",
          );
        const url = URL.createObjectURL(opened.blob);
        blobUrl.current = url;
        setPreview({ item, blobUrl: url });
      }
    } catch (e) {
      if (generation.current === attempt) setError(supportError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="evidence-panel"
      aria-label={owner ? "Files and links" : "Shared evidence"}
    >
      <div className="support-section-heading">
        <div>
          {!owner && <p className="support-eyebrow">Shared with this case</p>}
          <h3>
            {owner ? "Files & links" : "Evidence library"}{" "}
            <span className="support-count">{items.length}</span>
          </h3>
        </div>
        <button className="support-text-button" onClick={refresh}>
          Refresh
        </button>
      </div>
      {!owner && (
        <p className="support-helper">
          <ShieldCheck size={14} /> Private originals. Access is recorded.
          Review status does not establish authenticity.
        </p>
      )}
      {error && (
        <p role="alert" className="support-error">
          {error}
        </p>
      )}
      {!items.length && !error && (
        <div className="support-empty-inline">
          <Paperclip size={24} />
          <p>{owner ? "No files added yet." : "No evidence shared with you yet."}</p>
          <span>
            {owner
              ? "Screenshots, photos, voice notes or links can help the team understand."
              : context === "case"
                ? "The case owner chooses which files each staff member can open."
                : "Only files shared with you appear here."}
          </span>
        </div>
      )}
      <div className="evidence-grid">
        {items.map((item) => (
          <article className="evidence-card" key={item.id}>
            <div className="evidence-file-icon">
              {item.kind === "link" ? <Link2 /> : <FileImage />}
            </div>
            <div className="evidence-card-content">
              <strong>{item.label}</strong>
              <span>
                {item.kind === "link"
                  ? "External link"
                  : `${item.mime_type?.split("/")[0]} · ${evidenceSize(item.byte_size)}`}
              </span>
              <small>{new Date(item.created_at).toLocaleString()}</small>
            </div>
            <button
              className="support-icon-button"
              title={`View ${item.label}`}
              aria-label={`View ${item.label}`}
              onClick={() => view(item)}
              disabled={busy}
            >
              <Eye size={18} />
            </button>
            {reviewer ? (
              <label className="evidence-review">
                Review status
                <select
                  value={item.review_status}
                  disabled={busy}
                  onChange={async (e) => {
                    setBusy(true);
                    try {
                      await reviewEvidence(
                        item.id,
                        e.target.value as EvidenceItem["review_status"],
                      );
                      await refresh();
                    } catch (err) {
                      setError(supportError(err));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <option value="new">Not reviewed</option>
                  <option value="under_review">Under review</option>
                  <option value="reviewed">Reviewed</option>
                </select>
              </label>
            ) : (
              <span className="support-pill">
                {item.review_status.replaceAll("_", " ")}
              </span>
            )}
          </article>
        ))}
      </div>
      {owner && (
        <div className="evidence-upload">
          <h4>Share something new</h4>
          {linkMode ? (
            <>
              <label>
                Link
                <input
                  type="url"
                  value={link}
                  disabled={busy}
                  onChange={(e) => setLink(e.target.value)}
                  placeholder="https://…"
                />
              </label>
              <label>
                Short description <small>(optional)</small>
                <input
                  value={label}
                  maxLength={160}
                  onChange={(e) => setLabel(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="support-text-button"
                onClick={() => {
                  setLinkMode(false);
                  setLink("");
                }}
              >
                Choose a file instead
              </button>
            </>
          ) : (
            <>
              <label>
                Photo, video or audio file
                <input
                  ref={input}
                  type="file"
                  accept={EVIDENCE_TYPES.join(",")}
                  disabled={busy}
                  onChange={(e) => {
                    const next = e.target.files?.[0] || null;
                    setFile(next);
                    if (next && !label) setLabel(next.name.slice(0, 160));
                  }}
                />
              </label>
              {file ? (
                <label>
                  Name it so you can find it later
                  <input
                    value={label}
                    maxLength={160}
                    onChange={(e) => setLabel(e.target.value)}
                  />
                </label>
              ) : (
                <button
                  type="button"
                  className="support-text-button"
                  onClick={() => setLinkMode(true)}
                >
                  Share a link instead
                </button>
              )}
            </>
          )}
          {(file || linkMode) && (
            <button
              className="support-primary-button"
              disabled={busy || (!file && !link.trim())}
              onClick={share}
            >
              {busy
                ? "Sharing…"
                : context === "incident"
                  ? "Share with current incident team"
                  : "Share with support team"}
            </button>
          )}
          <p className="support-helper">
            {context === "incident"
              ? "Up to 5 MiB each. Only the current named participants receive access. Incident files are temporary; share evidence in a separate support conversation if you want ongoing help."
              : "Up to 10 MB each. Each view is recorded, and submitted files cannot be changed."}
          </p>
        </div>
      )}
      {owner && context === "case" && (
        <a className="support-link" href="#support-media-access">Manage staff media access</a>
      )}
      {preview && (
        <div
          className="evidence-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={preview.item.label}
          onKeyDown={(e) => {
            if (e.key === "Escape") clearPreview();
            if (e.key === "Tab") {
              const controls = Array.from(
                e.currentTarget.querySelectorAll<HTMLElement>(
                  "button:not(:disabled),a[href],audio[controls],video[controls]",
                ),
              );
              const first = controls[0];
              const last = controls[controls.length - 1];
              if (e.shiftKey && document.activeElement === first) {
                e.preventDefault();
                last?.focus();
              } else if (!e.shiftKey && document.activeElement === last) {
                e.preventDefault();
                first?.focus();
              }
            }
          }}
        >
          <section
            className="evidence-viewer"
            onContextMenu={(e) => e.preventDefault()}
          >
            <header>
              <div>
                <span className="support-eyebrow">
                  Controlled evidence view
                </span>
                <h3>{preview.item.label}</h3>
              </div>
              <button
                className="support-icon-button"
                autoFocus
                onClick={clearPreview}
                aria-label="Close evidence"
              >
                <X />
              </button>
            </header>
            <p className="support-helper">
              This access is logged. Keep this material inside the case. Browser
              capture cannot be blocked.
            </p>
            {preview.link ? (
              <div className="external-evidence">
                <Link2 size={30} />
                <p>
                  This link opens an external website. Its owner may see your
                  visit. Screenshot protection does not apply there.
                </p>
                <code>{preview.link}</code>
                <a
                  className="support-primary-button"
                  href={preview.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  referrerPolicy="no-referrer"
                >
                  Open external website <ExternalLink size={16} />
                </a>
              </div>
            ) : (
              <div className="evidence-media">
                {preview.item.mime_type?.startsWith("image/") ? (
                  <Image
                    src={preview.blobUrl!}
                    alt={preview.item.label}
                    width={900}
                    height={600}
                    unoptimized
                    draggable={false}
                  />
                ) : preview.item.mime_type?.startsWith("video/") ? (
                  <video
                    src={preview.blobUrl}
                    controls
                    controlsList="nodownload noremoteplayback"
                    disablePictureInPicture
                  />
                ) : preview.item.mime_type === "application/pdf" ||
                  preview.item.mime_type === "text/plain" ||
                  preview.item.mime_type ===
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ? (
                  <a
                    href={preview.blobUrl}
                    download={preview.item.label}
                    className="support-link"
                  >
                    Download document to read
                  </a>
                ) : (
                  <audio
                    src={preview.blobUrl}
                    controls
                    controlsList="nodownload noremoteplayback"
                  />
                )}
                <div className="evidence-watermarks" aria-hidden="true">
                  {Array.from({ length: 6 }, (_, i) => (
                    <span key={i}>
                      {watermark} · #{requestId.slice(0, 8)}
                      <br />
                      {new Date().toLocaleDateString()} · Private evidence
                    </span>
                  ))}
                </div>
              </div>
            )}
            <footer>
              Original fingerprint:{" "}
              <code>
                {preview.item.sha256 || "External source; contents may change"}
              </code>
            </footer>
          </section>
        </div>
      )}
    </section>
  );
}
