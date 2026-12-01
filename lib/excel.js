// Reads the host's Excel file and checks it carefully before anything is sent.
import 'server-only';
import ExcelJS from 'exceljs';

const EMAIL_RE = /^[^\s@<>(),;:"\[\]]+@[^\s@<>(),;:"\[\]]+\.[A-Za-z]{2,}$/;

export function isValidEmail(value) {
  return EMAIL_RE.test(String(value || '').trim());
}

// Turn whatever Excel stores in a cell (text, numbers, links, formulas, rich text) into plain text.
function cellText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map((r) => r.text || '').join('').trim();
    if ('result' in value) return cellText(value.result);
    if ('text' in value) return cellText(value.text);
    if (typeof value.hyperlink === 'string') return value.hyperlink.replace(/^mailto:/i, '').trim();
    if ('error' in value) return '';
  }
  return String(value).trim();
}

function normaliseHeader(text) {
  return cellText(text).toLowerCase().replace(/[\s-]+/g, '_');
}

function findSheet(workbook, name) {
  return workbook.worksheets.find((ws) => ws.name.trim().toLowerCase() === name.toLowerCase()) || null;
}

// Read a sheet into [{ rowNumber, values: { header: text } }], skipping fully blank rows.
function readRows(sheet, wanted) {
  const headerRow = sheet.getRow(1);
  const columns = {};
  headerRow.eachCell({ includeEmpty: false }, (cell, col) => {
    const key = normaliseHeader(cell.value);
    if (key && !(key in columns)) columns[key] = col;
  });
  const missing = wanted.filter((w) => !(w in columns));
  const rows = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const values = {};
    let any = false;
    for (const key of wanted) {
      const text = key in columns ? cellText(row.getCell(columns[key]).value) : '';
      values[key] = text;
      if (text) any = true;
    }
    if (any) rows.push({ rowNumber, values });
  });
  return { rows, missing };
}

function describeRow(rowNumber, name, id) {
  if (name) return `Row ${rowNumber}, ${name},`;
  if (id) return `Row ${rowNumber} (guest ${id})`;
  return `Row ${rowNumber}`;
}

function positiveNumber(text) {
  const n = Number(String(text).replace(/,/g, '').trim());
  return text !== '' && Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Check the uploaded file.
 * Returns { ok, problems: string[], warnings: string[], event, guests }
 */
export async function checkWorkbook(buffer) {
  const problems = [];
  const warnings = [];
  const workbook = new ExcelJS.Workbook();

  try {
    await workbook.xlsx.load(buffer);
  } catch {
    return {
      ok: false,
      problems: [
        "We couldn't open this file. Please make sure it's an Excel workbook saved as .xlsx (in Excel: File → Save As → Excel Workbook) and try again.",
      ],
      warnings,
      event: null,
      guests: [],
    };
  }

  // ── Event sheet ──────────────────────────────────────────
  let event = null;
  const eventSheet = findSheet(workbook, 'Event');
  if (!eventSheet) {
    problems.push(
      'We couldn\'t find a sheet called "Event". Please add it with one row of event details (event_id, event_name, venue_capacity, host_email, reminder_gap_minutes, rsvp_window_minutes).'
    );
  } else {
    const wanted = ['event_id', 'event_name', 'venue_capacity', 'host_email', 'reminder_gap_minutes', 'rsvp_window_minutes'];
    const { rows, missing } = readRows(eventSheet, wanted);
    for (const col of missing) problems.push(`The "Event" sheet is missing the column "${col}".`);
    if (rows.length === 0) {
      problems.push('The "Event" sheet is empty. We need one row underneath the headings with the event details.');
    } else {
      if (rows.length > 1) {
        warnings.push(`The "Event" sheet has ${rows.length} rows of details. We'll use the first one (row ${rows[0].rowNumber}) and ignore the rest.`);
      }
      const v = rows[0].values;
      if (!v.event_id) problems.push('The event has no event ID (for example "EV-01"). We use it to label every email.');
      if (!v.event_name) problems.push('The event has no name, so we wouldn\'t know what to call it in the invitations.');
      if (!v.host_email) {
        problems.push('The event has no host email, so we wouldn\'t know where to send updates and the final headcount.');
      } else if (!isValidEmail(v.host_email)) {
        problems.push(`The host email ("${v.host_email}") doesn't look quite right. Could you double-check it?`);
      }

      const capacity = positiveNumber(v.venue_capacity);
      if (capacity === null || !Number.isInteger(capacity)) {
        problems.push(
          `The venue capacity needs to be a positive whole number of seats${v.venue_capacity ? ` (we found "${v.venue_capacity}")` : ', but it\'s blank'}.`
        );
      }
      const gap = positiveNumber(v.reminder_gap_minutes);
      if (gap === null) {
        problems.push(
          `The reminder gap needs to be a positive number of minutes${v.reminder_gap_minutes ? ` (we found "${v.reminder_gap_minutes}")` : ', but it\'s blank'}.`
        );
      }
      const windowMins = positiveNumber(v.rsvp_window_minutes);
      if (windowMins === null) {
        problems.push(
          `The RSVP window needs to be a positive number of minutes${v.rsvp_window_minutes ? ` (we found "${v.rsvp_window_minutes}")` : ', but it\'s blank'}.`
        );
      }

      event = {
        event_code: v.event_id,
        event_name: v.event_name,
        venue_capacity: capacity,
        host_email: v.host_email && isValidEmail(v.host_email) ? v.host_email.trim() : null,
        host_email_raw: v.host_email || null,
        reminder_gap_minutes: gap,
        rsvp_window_minutes: windowMins,
      };
    }
  }

  // ── Guests sheet ─────────────────────────────────────────
  const guests = [];
  const guestSheet = findSheet(workbook, 'Guests');
  if (!guestSheet) {
    problems.push('We couldn\'t find a sheet called "Guests". Please add it with the columns guest_id, name, email and vip.');
  } else {
    const { rows, missing } = readRows(guestSheet, ['guest_id', 'name', 'email', 'vip']);
    for (const col of missing) problems.push(`The "Guests" sheet is missing the column "${col}".`);

    if (rows.length === 0) {
      problems.push('The guest list is empty. Please add at least one guest to the "Guests" sheet.');
    }

    const seenIds = new Map();
    const seenEmails = new Map();

    for (const { rowNumber, values } of rows) {
      const id = values.guest_id;
      const name = values.name;
      const email = values.email;
      const label = describeRow(rowNumber, name, id);

      if (!id) problems.push(`${label} has no guest ID.`);
      if (!name) problems.push(`${label} has no name, and we'd like to greet every guest personally.`);

      if (!email) {
        problems.push(`${label} has no email address.`);
      } else if (!isValidEmail(email)) {
        problems.push(`${label} has an email address that doesn't look quite right ("${email}").`);
      }

      if (id) {
        const key = id.toLowerCase();
        if (seenIds.has(key)) {
          const first = seenIds.get(key);
          problems.push(
            `${label} has the guest ID ${id}, which is also used in row ${first.rowNumber}${first.name ? ` (${first.name})` : ''}. Each guest needs their own ID.`
          );
        } else seenIds.set(key, { rowNumber, name });
      }

      if (email) {
        const key = email.toLowerCase();
        if (seenEmails.has(key)) {
          const first = seenEmails.get(key);
          problems.push(
            `${label} has the same email address (${email}) as row ${first.rowNumber}${first.name ? ` (${first.name})` : ''}. Each guest needs their own email address.`
          );
        } else seenEmails.set(key, { rowNumber, name });
      }

      const vipText = values.vip.trim().toLowerCase();
      if (vipText && !['yes', 'no', 'y', 'n'].includes(vipText)) {
        warnings.push(`${label} has "${values.vip}" in the VIP column. We'll treat them as not a VIP — use "Yes" if they should be.`);
      }

      guests.push({
        row_number: rowNumber,
        guest_code: id,
        name,
        email: email.trim(),
        vip: vipText === 'yes' || vipText === 'y',
      });
    }

    if (event?.venue_capacity && guests.length > event.venue_capacity) {
      warnings.push(
        `There are ${guests.length} guests on the list but the venue seats ${event.venue_capacity}. That's okay — we'll seat people in reply order (VIPs first) and kindly waitlist anyone who doesn't fit.`
      );
    }
  }

  return { ok: problems.length === 0, problems, warnings, event, guests };
}
