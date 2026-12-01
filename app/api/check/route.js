// Checks an uploaded guest list. Nothing is sent to guests from here.
import { checkFile, summarise } from '@/lib/checkFile';
import { sendEmail } from '@/lib/mailer';
import { fileProblemsEmail } from '@/lib/emails';
import { friendlyError, json, readUpload } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function POST(request) {
  try {
    const upload = await readUpload(request);
    if (upload.message) return json({ ok: false, problems: [upload.message], warnings: [] });

    const result = await checkFile(upload.buffer);

    let hostEmailed = false;
    // Problems with individual guests are emailed to the host; an unreadable file (wrong type, damaged,
    // missing sheets or columns) is only shown on screen and nothing is sent.
    if (!result.ok && !result.structural && result.event?.host_email) {
      const content = fileProblemsEmail(result.event.event_code, result.event.event_name, result.problems);
      const sent = await sendEmail({
        kind: 'file_check',
        to: { name: 'Event host', email: result.event.host_email },
        ...content,
      });
      hostEmailed = sent.ok;
    }

    return json({
      ok: result.ok,
      problems: result.problems,
      warnings: result.warnings,
      hostEmailed,
      summary: summarise(result),
    });
  } catch (err) {
    return friendlyError(err);
  }
}
