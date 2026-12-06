// SmileyText — renders :code: tokens as images inside plain text.
// Unknown or deleted codes fall back to plain :code: text (live lookup).
// A message that is exactly ONE smiley code renders as a Big Sticker
// (110px) — either via the `big` prop or by auto-detection.
import React from 'react';
import { useSmileys, getSmileyByCode, singleSmileyCode } from '../services/smileyService';
import type { SmileyItem } from '../services/smileyService';
import { SmileyFace } from './SmileyFace';

const CODE_SPLIT_RE = /(:[a-z0-9]{2,10}:)/g;

export function SmileyImage({ item, size }: { item: SmileyItem; size: number }) {
  if (item.src) {
    return (
      <img
        src={item.src}
        alt={`:${item.code}:`}
        title={`:${item.code}: ${item.name}`}
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className="inline-block align-middle object-contain"
        loading="lazy"
      />
    );
  }
  if (item.faceSpec) {
    return <SmileyFace spec={item.faceSpec} size={size} title={`:${item.code}: ${item.name}`} />;
  }
  return (
    <span
      role="img"
      aria-label={item.name}
      title={`:${item.code}: ${item.name}`}
      style={{ fontSize: size, lineHeight: 1 }}
      className="inline-block align-middle"
    >
      🙂
    </span>
  );
}

export const SmileyText: React.FC<{ text: string; big?: boolean; className?: string }> = ({ text, big, className }) => {
  // Subscribe so user-uploaded smileys render once they load.
  useSmileys();
  if (!text) return null;

  const stickerCode = big ? singleSmileyCode(text) : singleSmileyCode(text);
  if (stickerCode) {
    const item = getSmileyByCode(stickerCode);
    if (item) {
      return (
        <span className={className}>
          <SmileyImage item={item} size={110} />
        </span>
      );
    }
  }

  const parts = text.split(CODE_SPLIT_RE);
  return (
    <span className={className}>
      {parts.map((part, i) => {
        const m = part.match(/^:([a-z0-9]{2,10}):$/);
        if (!m) return <React.Fragment key={i}>{part}</React.Fragment>;
        const item = getSmileyByCode(m[1]);
        if (!item) return <React.Fragment key={i}>{part}</React.Fragment>;
        return <SmileyImage key={i} item={item} size={20} />;
      })}
    </span>
  );
};

export default SmileyText;
