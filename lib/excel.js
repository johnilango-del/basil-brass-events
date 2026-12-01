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

// Compare names loosely: "Guest ID", " guest_id ", "GuestId" and "guest-id" all match.
function loose(text) {
  return String(text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

// Find a sheet by name, ignoring spaces and capitals ("guests", " GUESTS ", "Guest" all work).
function findSheet(workbook, name) {
  const wanted = loose(name);
  const singular = wanted.replace(/s$/, '');
  const sheets = workbook.worksheets || [];
  return (
    sheets.find((ws) => loose(ws.name) === wanted) ||
    sheets.find((ws) => loose(ws.name) === singular || loose(ws.name) === `${singular}s`) ||
    null
  );
}

function rowIsBlank(row) {
  let blank = true;
  row.eachCell({ includeEmpty: false }, (cell) => {
    if (cellText(cell.value)) blank = false;
  });
  return blank;
}

// Read a sheet into [{ rowNumber, values: { header: text } }].
// The headings are the first row that isn't blank; fully blank rows are ignored.
function readRows(sheet, wanted) {
  let headerRowNumber = null;
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (headerRowNumber === null && !rowIsBlank(row)) headerRowNumber = rowNumber;
  });

  const columns = {};
  if (headerRowNumber !== null) {
    sheet.getRow(headerRowNumber).eachCell({ includeEmpty: false }, (cell, col) => {
      const key = loose(cellText(cell.value));
      if (key && !(key in columns)) columns[key] = col;
    });
  }
  const missing = wanted.filter((w) => !(loose(w) in columns));
  const rows = [];
  if (headerRowNumber === null || missing.length) return { rows, missing };

  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber <= headerRowNumber) return;
    const values = {};
    let any = false;
    for (const key of wanted) {
      const text = cellText(row.getCell(columns[loose(key)]).value);
      values[key] = text;
      if (text) any = true;
    }
    if (any) rows.push({ rowNumber, values });
  });
  return { rows, missing };
}

// VIP can be written Yes/No, Y/N, True/False or 1/0, in any capitals. Blank means not a VIP.
function readVip(text) {
  const v = String(text || '').trim().toLowerCase();
  if (['yes', 'y', 'true', '1'].includes(v)) return { vip: true, known: true };
  if (['', 'no', 'n', 'false', '0'].includes(v)) return { vip: false, known: true };
  return { vip: false, known: false };
}

const XLSX_HELP = 'Please upload the guest list as an Excel workbook saved as .xlsx (in Excel: File → Save As → Excel Workbook) and try again.';

function fileProblem(message) {
  return { ok: false, structural: true, problems: [message], warnings: [], event: null, guests: [] };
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
 * Check the uploaded file. Never throws: anything unexpected becomes a plain-English problem.
 * Returns { ok, structural, problems: string[], warnings: string[], event, guests }
 * `structural` is true when the file itself couldn't be read properly (wrong type, damaged,
 * missing sheets or columns), as opposed to problems with individual guests.
 */
export async function checkWorkbook(buffer) {
  try {
    return await checkWorkbookInner(buffer);
  } catch (err) {
    console.error('Unexpected problem reading workbook:', err);
    return fileProblem(`We couldn't read this file properly. It may be damaged. ${XLSX_HELP}`);
  }
}

async function checkWorkbookInner(buffer) {
  const problems = [];
  const warnings = [];
  let structural = false;

  if (!buffer || buffer.length === 0) {
    return fileProblem(`This file is empty. ${XLSX_HELP}`);
  }
  // Every .xlsx file is a zip archive, which always starts with the letters "PK".
  if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    return fileProblem(`This doesn't look like an Excel file. ${XLSX_HELP}`);
  }

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    return fileProblem(`We couldn't open this file. It may be damaged, or not a real Excel workbook. ${XLSX_HELP}`);
  }
  if (!workbook.worksheets || workbook.worksheets.length === 0) {
    return fileProblem(`This workbook doesn't have any sheets in it. ${XLSX_HELP}`);
  }

  // ── Event sheet ──────────────────────────────────────────
  let event = null;
  const eventSheet = findSheet(workbook, 'Event');
  if (!eventSheet) {
    structural = true;
    problems.push(
      'We couldn\'t find a sheet called "Event". Please add it with one row of event details (event_id, event_name, venue_capacity, host_email, reminder_gap_minutes, rsvp_window_minutes).'
    );
  } else {
    const wanted = ['event_id', 'event_name', 'venue_capacity', 'host_email', 'reminder_gap_minutes', 'rsvp_window_minutes'];
    const { rows, missing } = readRows(eventSheet, wanted);
    for (const col of missing) problems.push(`The "Event" sheet is missing the column "${col}".`);
    if (missing.length) {
      structural = true;
    } else if (rows.length === 0) {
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
    structural = true;
    problems.push('We couldn\'t find a sheet called "Guests". Please add it with the columns guest_id, name, email and vip.');
  } else {
    const { rows, missing } = readRows(guestSheet, ['guest_id', 'name', 'email', 'vip']);
    for (const col of missing) problems.push(`The "Guests" sheet is missing the column "${col}".`);
    if (missing.length) structural = true;

    if (!missing.length && rows.length === 0) {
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

      const vip = readVip(values.vip);
      if (!vip.known) {
        warnings.push(`${label} has "${values.vip}" in the VIP column. We'll treat them as not a VIP — use "Yes" if they should be.`);
      }

      guests.push({
        row_number: rowNumber,
        guest_code: id,
        name,
        email: email.trim(),
        vip: vip.vip,
      });
    }

    if (event?.venue_capacity && guests.length > event.venue_capacity) {
      warnings.push(
        `There are ${guests.length} guests on the list but the venue seats ${event.venue_capacity}. That's okay — we'll seat people in reply order (VIPs first) and kindly waitlist anyone who doesn't fit.`
      );
    }
  }

  return { ok: problems.length === 0, structural, problems, warnings, event, guests };
}
