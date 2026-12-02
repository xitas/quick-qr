/* ============================================================
   Quick QR — contrast.js
   Luminance and contrast checks for the code's colors, and the warning
   text shown under the color pickers. Pure logic: no document, no window.
   Exposes: Contrast
   ============================================================ */
var Contrast = (() => {
  'use strict';

  function luminance(hex) {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function contrastRatio(a, b) {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  }

  // Ratio as text for a warning about missing `threshold`. One decimal normally,
  // but never a value that rounds up to the threshold it misses:
  // 4.478 shows as "4.48", not "4.5", and 4.497 as "4.49", not "4.50".
  function formatRatio(ratio, threshold) {
    const short = ratio.toFixed(1);
    if (ratio >= threshold || Number(short) < threshold) return short;
    const two = ratio.toFixed(2);
    return Number(two) < threshold ? two : (Math.floor(ratio * 100) / 100).toFixed(2);
  }

  // Warning text for a foreground/background pair, or '' when it's fine.
  // Thresholds compare the exact ratio, never the rounded one.
  function warning(fg, bg) {
    const ratio = contrastRatio(fg, bg);
    const inverted = luminance(fg) > luminance(bg);
    const parts = [];
    if (ratio < 3) {
      parts.push(`Contrast is very low (${formatRatio(ratio, 3)}:1), so most scanners won’t read this. Use a darker foreground or a lighter background.`);
    } else if (ratio < 4.5) {
      parts.push(`Contrast is on the low side (${formatRatio(ratio, 4.5)}:1), so some phones may struggle. Aim for 4.5:1 or more.`);
    }
    if (inverted) {
      parts.push('Light-on-dark codes don’t work with every scanner app. Dark on light is the safest choice.');
    }
    return parts.join(' ');
  }

  // The colors a style paints against its background, and where they are.
  function inkColors(style) {
    const inks = [{ color: style.fg, where: null }];
    if (style.eyeColor) inks.push({ color: style.eyeColor, where: 'corners' });
    return inks;
  }

  // The lowest contrast any part of the code has with the background.
  function worstContrast(style) {
    let worst = null;
    for (const ink of inkColors(style)) {
      const ratio = contrastRatio(ink.color, style.bg);
      if (!worst || ratio < worst.ratio) worst = { ...ink, ratio };
    }
    return worst;
  }

  // Warning text for a whole style: the worst contrast anywhere in the code,
  // and light-on-dark if any part is lighter than the background. With one
  // color it's exactly warning(fg, bg).
  function styleWarning(style) {
    const inks = inkColors(style);
    if (inks.length === 1) return warning(style.fg, style.bg);
    const worst = worstContrast(style);
    const parts = [];
    const fix = worst.where === 'corners' ? 'a darker corner color' : 'a darker foreground';
    const place = worst.where === 'corners' ? ' in the corner squares' : '';
    if (worst.ratio < 3) {
      parts.push(`Contrast is very low${place} (${formatRatio(worst.ratio, 3)}:1), so most scanners won’t read this. Use ${fix} or a lighter background.`);
    } else if (worst.ratio < 4.5) {
      parts.push(`Contrast is on the low side${place} (${formatRatio(worst.ratio, 4.5)}:1), so some phones may struggle. Aim for 4.5:1 or more.`);
    }
    if (inks.some((ink) => luminance(ink.color) > luminance(style.bg))) {
      parts.push('Light-on-dark codes don’t work with every scanner app. Dark on light is the safest choice.');
    }
    return parts.join(' ');
  }

  // For the scan check: is any part lighter than the background, or too faint?
  const styleFlags = (style) => ({
    inverted: inkColors(style).some((ink) => luminance(ink.color) > luminance(style.bg)),
    lowContrast: worstContrast(style).ratio < 3,
  });

  return { luminance, contrastRatio, formatRatio, warning, worstContrast, styleWarning, styleFlags };
})();

// Lets Node tests require() this file; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = Contrast;
