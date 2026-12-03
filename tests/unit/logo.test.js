// SVG logos are untrusted: Logo.clean keeps only drawing elements and safe
// attributes. Each test feeds it a malicious file and checks what comes out.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Resvg } = require('@resvg/resvg-js');
const Logo = require(path.join(__dirname, '..', '..', 'assets', 'js', 'logo.js'));

const svg = (body, attrs = 'viewBox="0 0 10 10"') => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;
const cleaned = (text) => Logo.clean(text).svg;

// Nothing that runs code or reaches another site may survive.
function assertHarmless(out) {
  assert.doesNotMatch(out, /<script|<foreignObject|<iframe|<object|<embed|<set\b|<animate|<a\b|<html|<body/i);
  assert.doesNotMatch(out, /\son\w+\s*=\s*["']/i); // a real attribute, not escaped text inside one
  assert.doesNotMatch(out, /javascript:|vbscript:/i);
  assert.doesNotMatch(out, /https?:\/\/(?!www\.w3\.org\/(2000\/svg|1999\/xlink)")/i);
  assert.doesNotMatch(out, /@import|expression\(|-moz-binding/i);
  assert.doesNotMatch(out, /<!DOCTYPE|<!ENTITY|SYSTEM/i);
  // It is still an SVG an SVG renderer accepts.
  assert.ok(new Resvg(out).render().width > 0);
}

describe('telling file types apart from their bytes', () => {
  const bytes = (s) => [...Buffer.from(s, 'latin1')];
  test('PNG, JPEG, WebP and SVG', () => {
    assert.equal(Logo.sniff([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), 'png');
    assert.equal(Logo.sniff([0xff, 0xd8, 0xff, 0xe0]), 'jpeg');
    assert.equal(Logo.sniff(bytes('RIFF\x10\x00\x00\x00WEBPVP8 ')), 'webp');
    assert.equal(Logo.sniff(bytes('<svg xmlns="http://www.w3.org/2000/svg"/>')), 'svg');
    assert.equal(Logo.sniff(bytes('\xef\xbb\xbf  <?xml version="1.0"?>\n<!-- logo -->\n<svg width="1">')), 'svg');
  });

  test('anything else, whatever its name says', () => {
    assert.equal(Logo.sniff(bytes('GIF89a')), null);
    assert.equal(Logo.sniff(bytes('<html><body>hi</body></html>')), null);
    assert.equal(Logo.sniff(bytes('%PDF-1.7')), null);
    assert.equal(Logo.sniff(bytes('MZ\x90\x00')), null);
    assert.equal(Logo.sniff([]), null);
    assert.equal(Logo.sniff(undefined), null);
  });
});

describe('cleaning malicious SVG logos', () => {
  test('script elements are removed, in every spelling', () => {
    const out = cleaned(svg('<script>alert(1)</script><svg:script>alert(2)</svg:script><script><![CDATA[alert(3)]]></script><path d="M0 0h5v5z"/>'));
    assertHarmless(out);
    assert.doesNotMatch(out, /alert/);
    assert.match(out, /<path d="M0 0h5v5z"><\/path>/);
  });

  test('event attributes are removed (onload, onclick, odd casing)', () => {
    const out = cleaned(svg('<rect width="5" height="5" onclick="alert(1)" OnMouseOver="x()" onfocusin="y()"/>', 'viewBox="0 0 10 10" onload="alert(1)"'));
    assertHarmless(out);
    assert.match(out, /<rect width="5" height="5"><\/rect>/);
  });

  test('links to other sites are removed: images, use, links and styles', () => {
    const out = cleaned(svg([
      '<image href="https://evil.example/track.png" width="5" height="5"/>',
      '<image xlink:href="http://evil.example/x.svg" width="5" height="5"/>',
      '<use href="https://evil.example/sprite.svg#icon"/>',
      '<use xlink:href="file:///etc/passwd#x"/>',
      '<a href="javascript:alert(1)"><circle r="2"/></a>',
      '<rect width="2" height="2" fill="url(https://evil.example/p.svg#g)"/>',
      '<rect width="2" height="2" style="fill: url(\'//evil.example/x\'); stroke: red"/>',
      '<style>@import url(https://evil.example/a.css); rect { background: url(http://evil.example/b) } .k{behavior:expression(alert(1))}</style>',
    ].join('')));
    assertHarmless(out);
    assert.doesNotMatch(out, /evil|passwd/);
    // The drawing inside the link is kept, the link isn't.
    assert.match(out, /<circle r="2"><\/circle>/);
    assert.match(out, /stroke: red/);
  });

  test('foreignObject and the HTML inside it are removed', () => {
    const out = cleaned(svg('<foreignObject width="10" height="10"><body xmlns="http://www.w3.org/1999/xhtml"><iframe src="https://evil.example"></iframe><img src="x" onerror="alert(1)"/></body></foreignObject><rect width="1" height="1"/>'));
    assertHarmless(out);
    assert.doesNotMatch(out, /img|evil/);
  });

  test('animation that could turn a link into script is removed', () => {
    const out = cleaned(svg('<a><animate attributeName="href" values="javascript:alert(1)"/><set attributeName="href" to="javascript:alert(2)"/><text y="5">hi</text></a>'));
    assertHarmless(out);
    assert.match(out, /<text y="5">hi<\/text>/);
  });

  test('entities are never expanded: no “billion laughs”, no local files', () => {
    const bomb = '<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;"><!ENTITY xxe SYSTEM "file:///etc/passwd">]>' +
      svg('<text>&c;&xxe;&amp;&#65;&#x42;</text>');
    const out = cleaned(bomb);
    assertHarmless(out);
    assert.match(out, /<text>&amp;AB<\/text>/);
  });

  test('a data: URL may embed a raster picture in an <image>, but nothing else', () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const out = cleaned(svg(`<image href="${png}" width="5" height="5"/><image href="data:text/html;base64,PHNjcmlwdD4=" width="5" height="5"/><image href="data:image/svg+xml,&lt;svg onload=alert(1)&gt;" width="5" height="5"/>`));
    assertHarmless(out);
    assert.equal(out.match(/<image /g).length, 1);
    assert.ok(out.includes(png));
  });

  test('internal references keep working: gradients, clip paths and <use>', () => {
    const out = cleaned(svg('<defs><linearGradient id="g"><stop offset="0" stop-color="#000"/></linearGradient><clipPath id="c"><rect width="5" height="5"/></clipPath><path id="p" d="M0 0h1v1z"/></defs><rect width="9" height="9" fill="url(#g)" clip-path="url(#c)"/><use href="#p"/><use xlink:href="#p"/>'));
    assertHarmless(out);
    assert.match(out, /fill="url\(#g\)" clip-path="url\(#c\)"/);
    assert.match(out, /<use href="#p"><\/use><use xlink:href="#p"><\/use>/);
  });

  test('other namespaces and unknown elements are left out', () => {
    const out = cleaned(svg('<metadata><rdf:RDF/></metadata><sodipodi:namedview inkscape:zoom="1"/><html:script xmlns:html="http://www.w3.org/1999/xhtml">x()</html:script><rect width="1" height="1" inkscape:label="a"/>', 'viewBox="0 0 10 10" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"'));
    assertHarmless(out);
    assert.doesNotMatch(out, /inkscape|sodipodi|rdf|x\(\)/);
  });

  test('quotes and brackets in values can’t break out of an attribute', () => {
    const out = cleaned(svg('<text x="1&quot; onload=&quot;alert(1)">a&lt;script&gt;b</text>'));
    assertHarmless(out);
    assert.match(out, /<text x="1&quot; onload=&quot;alert\(1\)">a&lt;script&gt;b<\/text>/);
  });

  test('it gets a size, so every browser can draw it as an image', () => {
    assert.deepEqual(Logo.clean(svg('<rect width="1" height="1"/>', 'viewBox="0 0 40 20"')), {
      svg: '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="40" height="20" viewBox="0 0 40 20"><rect width="1" height="1"></rect></svg>',
      width: 40, height: 20,
    });
    const sized = Logo.clean(svg('', 'width="100%" height="50" viewBox="0 0 200 100"'));
    assert.deepEqual([sized.width, sized.height], [100, 50]);
    const none = Logo.clean('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    assert.deepEqual([none.width, none.height], [100, 100]);
  });

  test('files that aren’t usable SVGs are refused with a message', () => {
    assert.throws(() => Logo.clean(''), /empty/);
    assert.throws(() => Logo.clean('<html><body>no</body></html>'), /isn’t an SVG/);
    assert.throws(() => Logo.clean('<svg>' + '<g>'.repeat(200) + '</svg>'), /too complex/);
    assert.throws(() => Logo.clean('<svg>' + '<rect/>'.repeat(20001) + '</svg>'), /too complex/);
    assert.throws(() => Logo.clean('<svg>' + ' '.repeat(1024 * 1024) + '</svg>'), /too large/);
  });

  test('a data: URL of the cleaned SVG keeps non-Latin text', () => {
    const url = Logo.svgDataUrl('<svg xmlns="http://www.w3.org/2000/svg"><text>Café ☕</text></svg>');
    assert.match(url, /^data:image\/svg\+xml;base64,/);
    assert.equal(Buffer.from(url.split(',')[1], 'base64').toString('utf8'), '<svg xmlns="http://www.w3.org/2000/svg"><text>Café ☕</text></svg>');
  });
});
