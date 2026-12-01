// Small helpers for API routes: friendly responses and reading the uploaded file.
import 'server-only';

export const SORRY =
  "Something went wrong on our side and we couldn't finish that. Please try again in a minute — and if it keeps happening, let the Basil & Brass Events team know.";

export function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function friendlyError(err, status = 500) {
  console.error(err);
  return json({ ok: false, message: SORRY }, status);
}

const MAX_BYTES = 4 * 1024 * 1024;

/** Returns { buffer } or { message } explaining kindly what went wrong. */
export async function readUpload(request) {
  let form;
  try {
    form = await request.formData();
  } catch {
    return { message: "We didn't receive a file. Please choose your Excel guest list and try again." };
  }
  const file = form.get('file');
  if (!file || typeof file === 'string') {
    return { message: "We didn't receive a file. Please choose your Excel guest list and try again." };
  }
  if (!file.size) {
    return { message: 'This file is empty. Please upload the guest list as an Excel workbook saved as .xlsx and try again.' };
  }
  if (!/\.xlsx\s*$/i.test(file.name || '')) {
    return {
      message: 'This system reads Excel files saved as .xlsx. In Excel, choose File → Save As → Excel Workbook (.xlsx), then upload that copy.',
    };
  }
  if (file.size > MAX_BYTES) {
    return { message: 'That file is a little too large for us (over 4 MB). Could you remove any extra sheets or images and try again?' };
  }
  return { buffer: Buffer.from(await file.arrayBuffer()) };
}
