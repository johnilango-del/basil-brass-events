// Turns simple content blocks into a clean HTML email (and a plain-text twin).
import { escapeHtml } from './format';

export const PALETTE = {
  basil: '#2F4A3A',
  basilSoft: '#E6EDE7',
  brass: '#B08D57',
  brassSoft: '#F3EADB',
  cream: '#F8F4EC',
  ink: '#2A2A27',
  muted: '#6E6A60',
  line: '#E4DCCB',
};

export const SIGNOFF = ['Warm regards,', 'the Basil & Brass Events team'];

/*
 Block types:
   { p: 'text' }                      paragraph
   { h: 'text' }                      small serif heading
   { list: ['a', 'b'] }               bullet list
   { button: { label, url } }         call-to-action button (+ link written out)
   { pre: 'text' }                    monospaced block (report lines)
   { note: 'text' }                   highlighted box
   { divider: true }
*/

function textBlock(block) {
  if (block.p !== undefined) return block.p;
  if (block.h !== undefined) return block.h.toUpperCase();
  if (block.list) return block.list.map((i) => `  • ${i}`).join('\n');
  if (block.button) return `${block.button.label}: ${block.button.url}`;
  if (block.pre !== undefined) return block.pre;
  if (block.note !== undefined) return block.note;
  if (block.divider) return '— — —';
  return '';
}

function htmlBlock(block) {
  const P = PALETTE;
  const para = `margin:0 0 16px;font-size:15px;line-height:1.65;color:${P.ink};`;
  if (block.p !== undefined) {
    return `<p style="${para}">${escapeHtml(block.p).replace(/\n/g, '<br>')}</p>`;
  }
  if (block.h !== undefined) {
    return `<h2 style="margin:26px 0 10px;font-family:Georgia,'Times New Roman',serif;font-weight:normal;font-size:19px;color:${P.basil};border-bottom:1px solid ${P.line};padding-bottom:6px;">${escapeHtml(block.h)}</h2>`;
  }
  if (block.list) {
    const items = block.list
      .map((i) => `<li style="margin:0 0 6px;">${escapeHtml(i).replace(/\n/g, '<br>')}</li>`)
      .join('');
    return `<ul style="margin:0 0 16px;padding-left:22px;font-size:15px;line-height:1.6;color:${P.ink};">${items}</ul>`;
  }
  if (block.button) {
    const url = escapeHtml(block.button.url);
    return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 20px;"><tr><td style="background:${P.basil};border-radius:999px;">
<a href="${url}" style="display:inline-block;padding:13px 30px;font-family:Georgia,'Times New Roman',serif;font-size:16px;color:#ffffff;text-decoration:none;letter-spacing:0.3px;">${escapeHtml(block.button.label)}</a>
</td></tr></table>
<p style="margin:0 0 18px;font-size:12px;line-height:1.5;color:${P.muted};">Or copy this link into your browser:<br><a href="${url}" style="color:${P.basil};word-break:break-all;">${url}</a></p>`;
  }
  if (block.pre !== undefined) {
    return `<pre style="margin:0 0 18px;padding:14px 16px;background:${P.cream};border:1px solid ${P.line};border-radius:8px;font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:13px;line-height:1.6;color:${P.ink};white-space:pre-wrap;">${escapeHtml(block.pre)}</pre>`;
  }
  if (block.note !== undefined) {
    return `<div style="margin:0 0 18px;padding:14px 16px;background:${P.brassSoft};border-left:3px solid ${P.brass};border-radius:6px;font-size:14px;line-height:1.6;color:${P.ink};">${escapeHtml(block.note).replace(/\n/g, '<br>')}</div>`;
  }
  if (block.divider) {
    return `<hr style="border:none;border-top:1px solid ${P.line};margin:22px 0;">`;
  }
  return '';
}

/**
 * Render an email. `testLine` (if given) is placed as the very first line of the body.
 * `signoff` defaults to true. `header: false` drops the green banner so the content comes first.
 */
export function renderEmail({ blocks, testLine, signoff = true, header = true }) {
  const P = PALETTE;
  const allBlocks = signoff ? [...blocks, { p: SIGNOFF.join('\n') }] : blocks;

  const textParts = [];
  if (testLine) textParts.push(testLine, '');
  textParts.push(allBlocks.map(textBlock).join('\n\n'));
  const text = textParts.join('\n');

  const testHtml = testLine
    ? `<div style="font-family:Arial,Helvetica,sans-serif;font-size:12px;color:${P.muted};padding:0 0 10px;">${escapeHtml(testLine)}</div>`
    : '';

  const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:${P.cream};">
<div style="padding:24px 12px;background:${P.cream};font-family:'Helvetica Neue',Arial,sans-serif;">
${testHtml}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid ${P.line};border-radius:14px;overflow:hidden;">
${header ? `<tr><td style="background:${P.basil};padding:22px 32px;">
<div style="font-family:Georgia,'Times New Roman',serif;font-size:22px;color:#ffffff;letter-spacing:0.5px;">Basil <span style="color:${P.brass};">&amp;</span> Brass Events</div>
</td></tr>` : ''}
<tr><td style="height:3px;background:${P.brass};line-height:3px;font-size:0;">&nbsp;</td></tr>
<tr><td style="padding:30px 32px 18px;">
${allBlocks.map(htmlBlock).join('\n')}
</td></tr>
<tr><td style="padding:16px 32px 22px;border-top:1px solid ${P.line};font-size:12px;color:${P.muted};font-family:Georgia,'Times New Roman',serif;">Basil &amp; Brass Events · Pune</td></tr>
</table>
</div>
</body></html>`;

  return { html, text };
}
