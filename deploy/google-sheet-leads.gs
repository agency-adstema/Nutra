/**
 * Moja Zdravica — evidencija porudžbina u Google Sheet-u.
 *
 * Server (nutra-orders) posle svake porudžbine šalje POST sa JSON-om
 * { token, lead: {...} } na URL ove web aplikacije, a skripta dodaje red u list „Porudžbine“.
 *
 * Postavljanje (jednom):
 *  1. Google Sheet → Extensions → Apps Script (ili script.google.com + SPREADSHEET_ID) → nalepi ovaj fajl, sačuvaj.
 *  2. Izaberi funkciju „podesi“ → Run → odobri pristup. U Execution log-u piše LEADS_SHEET_TOKEN=…
 *     (token se čuva u Script Properties, ne u kodu).
 *  3. Deploy → New deployment → Web app → Execute as: Me, Who has access: Anyone → Deploy.
 *  4. Na serveru: bash setup-leads-sheet.sh '<URL koji se završava sa /exec>' '<token>'
 */
// ID tabele iz URL-a (…/spreadsheets/d/<ID>/edit). Prazno = tabela za koju je skripta vezana.
const SPREADSHEET_ID = '';
const SHEET_NAME = 'Porudžbine';
const HEADERS = [
  'Datum i vreme', 'Status', 'Zemlja', 'Proizvod', 'Offer ID', 'Pakovanje', 'Cena', 'Valuta',
  'Ime', 'Prezime', 'Telefon', 'Telefon (lokalno)', 'MonadLead ID', 'Greška',
  'UTM source', 'UTM medium', 'UTM kampanja', 'Stranica', 'Napomena',
];

function podesi() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('TOKEN');
  if (!token) {
    token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    props.setProperty('TOKEN', token);
  }
  const sh = sheet_();
  sh.getRange('K2:L').clearFormat(); // telefoni: običan format, tekst čuva apostrof
  // prazan podrazumevani list (Sheet1 / List 1) više ne treba
  sh.getParent().getSheets().forEach((s) => {
    if (s.getName() !== SHEET_NAME && s.getLastRow() === 0) sh.getParent().deleteSheet(s);
  });
  Logger.log('LEADS_SHEET_TOKEN=' + token);
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const data = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const token = PropertiesService.getScriptProperties().getProperty('TOKEN');
    if (!token || data.token !== token) return out_('forbidden');
    const l = data.lead || {};
    sheet_().appendRow([
      text_(l.created_at), text_(l.status), text_(l.country), text_(l.product_name), text_(l.offer_id),
      text_(l.package), typeof l.price === 'number' ? l.price : '', text_(l.currency),
      text_(l.first_name), text_(l.last_name), phone_(l.phone), phone_(l.phone_national),
      text_(l.monadlead_order_id), text_(l.error_kind),
      text_(l.utm_source), text_(l.utm_medium), text_(l.utm_campaign), text_(l.page), '',
    ]);
    return out_('ok');
  } catch (err) {
    return out_('error');
  } finally {
    lock.releaseLock();
  }
}

function doGet() {
  return out_('ok — Moja Zdravica porudžbine');
}

function sheet_() {
  const ss = SPREADSHEET_ID ? SpreadsheetApp.openById(SPREADSHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME, 0);
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold').setBackground('#e8f0e3');
    sh.setFrozenRows(1);
  }
  return sh;
}

// Tekst koji počinje sa = + - @ Sheets ne sme da tumači kao formulu
function text_(v) {
  if (v === undefined || v === null) return '';
  const s = String(v).slice(0, 500);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function phone_(v) {
  if (!v) return '';
  // apostrof = Sheets čuva kao tekst (nula na početku i + ostaju), a apostrof se ne prikazuje
  return "'" + String(v).replace(/[^\d+]/g, '').slice(0, 20);
}

function out_(msg) {
  return ContentService.createTextOutput(msg).setMimeType(ContentService.MimeType.TEXT);
}
