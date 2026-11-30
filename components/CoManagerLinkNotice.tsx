"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

const buttonClass =
    "px-3 py-1.5 bg-surface-2 hover:bg-line rounded-control text-xs font-medium text-parchment-2 transition-colors border border-line-strong disabled:opacity-50";

interface CoManagerLinkNoticeProps {
    name: string;
    link: string;
    onDone: () => void;
    /** Extra sentence shown above the link, e.g. which linked accounts carried over. */
    note?: string;
}

/**
 * @component CoManagerLinkNotice
 * @description Shows a freshly minted co-manager admin link once, with a copy button and the
 * reminder to share it privately. Used wherever a co-manager link is issued.
 */
export function CoManagerLinkNotice({ name, link, onDone, note }: CoManagerLinkNoticeProps) {
    const [copied, setCopied] = useState(false);
    const [error, setError] = useState("");

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(link);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            setError("Could not copy the link. Select it and copy it by hand.");
        }
    };

    return (
        <div className="p-3 bg-maybe-bg border border-maybe rounded-control space-y-2" role="status">
            <p className="text-xs text-maybe">
                <b>Link for {name}.</b> It works like their own admin link: whoever opens it can manage
                this event. Share it privately. It is shown only once, so copy it now.
            </p>
            {note && <p className="text-xs text-maybe">{note}</p>}
            <div className="flex items-center gap-2">
                <input
                    readOnly
                    value={link}
                    aria-label={`Admin link for ${name}`}
                    onFocus={(e) => e.currentTarget.select()}
                    className="flex-1 min-w-0 bg-field border border-line-strong text-parchment text-xs rounded-control p-2"
                />
                <button type="button" onClick={handleCopy} className={`${buttonClass} flex items-center gap-1`}>
                    {copied ? <Check className="w-3 h-3 text-yes" /> : <Copy className="w-3 h-3" />}
                    {copied ? "Copied!" : "Copy"}
                </button>
            </div>
            {error && <p className="text-no text-xs">{error}</p>}
            <button type="button" onClick={onDone} className="text-xs text-mist underline">
                Done
            </button>
        </div>
    );
}
