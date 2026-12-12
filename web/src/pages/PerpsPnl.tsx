import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { drawPerpsCard, type PerpsCard } from "../lib/export-perps-card";

/** Shows the PnL picture first. Nothing is saved or copied until the user asks. */
export function PnlPreview({ card, onClose }: { card: PerpsCard; onClose: () => void }) {
  const [image, setImage] = useState<{ url: string; blob: Blob } | null>(null);
  const [note, setNote] = useState("");

  // The card is a snapshot of the moment it was opened, so it is drawn once.
  const [snapshot] = useState(card);
  useEffect(() => {
    let url = "";
    let gone = false;
    drawPerpsCard(snapshot)
      .then((canvas) => new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(Error("empty image"))), "image/png")))
      .then((blob) => {
        if (gone) return;
        url = URL.createObjectURL(blob);
        setImage({ url, blob });
      })
      .catch(() => !gone && setNote("Could not draw the card. Try again."));
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [snapshot]);

  useEffect(() => {
    const escape = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [onClose]);

  const copy = () =>
    navigator.clipboard
      .write([new ClipboardItem({ "image/png": image!.blob })])
      .then(() => setNote("Image copied. Paste it into your post."))
      .catch(() => setNote("This browser cannot copy images. Use Download."));

  return createPortal(
    <div className="pp-pnl-veil" onClick={onClose}>
      <div className="pp-pnl-box" role="dialog" aria-modal="true" aria-label={`${snapshot.symbol} PnL card`} onClick={(e) => e.stopPropagation()}>
        <button type="button" className="pp-pnl-x" aria-label="Close" onClick={onClose}><X size={18} /></button>
        {image ? <img src={image.url} alt={`${snapshot.symbol} PnL card`} /> : <div className="pp-pnl-wait">{note || "Drawing your card…"}</div>}
        <div className="pp-pnl-actions">
          <button type="button" disabled={!image} onClick={() => void copy()}>Copy Image</button>
          {image && <a href={image.url} download={`mopao-pnl-${snapshot.symbol.replace(/[^a-z0-9]/gi, "")}.png`}>Download</a>}
        </div>
        {image && note && <p role="status">{note}</p>}
      </div>
    </div>,
    document.body,
  );
}
