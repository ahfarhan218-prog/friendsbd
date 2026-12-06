// SmileyFace — renders a system smiley's face spec as inline SVG.
// Uses the EXACT sample generator (utils/smileyFaceSvg.ts — the five
// functions heartPath/eyesSVG/mouthSVG/extraSVG/faceSVG copied verbatim
// from the approved sample artifact 'smiley', inspection e7b29a52).
// The markup is injected via dangerouslySetInnerHTML: the input is always
// one of the 100 hard-coded face specs in utils/defaultSmileys.ts, never
// user input, so there is no injection vector. The only change vs the
// verbatim generator is the injected width/height on the <svg> tag so the
// face renders at the requested pixel size.
import React from 'react';
import type { FaceSpec } from '../utils/defaultSmileys';
import { faceSVG } from '../utils/smileyFaceSvg';

export const SmileyFace: React.FC<{ spec: FaceSpec; size?: number; title?: string }> = ({ spec, size = 44, title }) => {
  const markup = faceSVG(spec).replace(
    '<svg viewBox=',
    `<svg width="${size}" height="${size}" viewBox=`,
  );
  return (
    <span
      role="img"
      aria-label={title || 'smiley'}
      title={title}
      style={{ width: size, height: size, display: 'inline-block', verticalAlign: 'middle', lineHeight: 0 }}
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
};

export default SmileyFace;
