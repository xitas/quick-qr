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

  // Warning text for a foreground/background pair, or '' when it's fine.
  function warning(fg, bg) {
    const ratio = contrastRatio(fg, bg);
    const inverted = luminance(fg) > luminance(bg);
    const parts = [];
    if (ratio < 3) {
      parts.push(`Contrast is very low (${ratio.toFixed(1)}:1), so most scanners won’t read this. Use a darker foreground or a lighter background.`);
    } else if (ratio < 4.5) {
      parts.push(`Contrast is on the low side (${ratio.toFixed(1)}:1), so some phones may struggle. Aim for 4.5:1 or more.`);
    }
    if (inverted) {
      parts.push('Light-on-dark codes don’t work with every scanner app. Dark on light is the safest choice.');
    }
    return parts.join(' ');
  }

  return { luminance, contrastRatio, warning };
})();

// Lets Node tests require() this file; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = Contrast;
