/**
 * Waters Edge Plumbing booking bot (Google Apps Script).
 *
 * What it does, in order, every time the website form is sent:
 *   1. Files the request in the CRM (a Google Sheet: "Requests" and "Customers" tabs).
 *   2. Compares the day and window to the schedule (a Google Calendar).
 *   3. Window open: books it on the calendar and emails the customer a confirmation.
 *      Window full: emails the customer that it is not available, with the next
 *      open window and a one-tap link to take it.
 *   4. Every customer message carries the number to reach Brandon directly.
 *   5. Emails Brandon an alert for every request.
 *   6. Same-day requests: the window is held on the calendar, the customer is told
 *      Brandon will call to confirm (subject to availability), and Brandon gets a
 *      "call now" alert. Windows that have already passed cannot be picked.
 *
 * It runs inside the business's own Google Workspace account. No passwords or keys
 * are stored in this file.
 *
 * One-time install: see SETUP.md. Run setup() once, then deploy as a web app.
 */

const CONFIG = {
  BUSINESS: "Waters Edge Plumbing",
  LICENSE: "CFC1433955",
  PHONE: "(863) 877-8726",                 // Brandon's direct line
  PHONE_HOURS: "7 AM to 9 PM, every day",
  SITE_URL: "https://www.watersedgeplumbing.com",
  ALERT_EMAILS: "info@watersedgeplumbing.com", // who hears about each request (commas for more)
  REPLY_TO: "info@watersedgeplumbing.com",
  TIME_ZONE: "America/New_York",

  // Set by Brandon, 2026-12-19.
  JOBS_PER_WINDOW: 2,        // only 2 appointments per two-hour window
  // Same-day booking is allowed (changed by Wyatt and Brandon, 2026-12-19). A window can be
  // picked until this many minutes before it ends. Same-day visits are held, then confirmed by a call.
  SAME_DAY_CUTOFF_MIN: 60,
  DAYS_AHEAD: 7,             // how many days ahead the website offers

  // Closed on major U.S. holidays (Brandon, 2026-12-20): New Year's Day, Memorial Day,
  // July 4, Labor Day, Thanksgiving, Christmas. Worked out by the calendar every year.
  // Add other closed days here as "YYYY-MM-DD", or put an all-day event on the calendar.
  CLOSED_ON_HOLIDAYS: true,
  EXTRA_CLOSED_DAYS: [],

  LOOK_AHEAD_DAYS: 21,       // how far the bot searches for "the next open window"
  WINDOW_STARTS: [7, 9, 11, 13, 15, 17, 19], // 24-hour clock, each window is 2 hours
  WINDOW_HOURS: 2,
  COUNTIES: ["Hillsborough", "Polk", "Pasco", "Hernando", "Orange"],

  // Abuse limits, so nobody can use the form to flood the calendar or send spam.
  MAX_PER_CONTACT: 3,        // requests per phone or email per 6 hours
  MAX_PER_DAY: 80,           // total requests per day

  SHEET_NAME: "Waters Edge Plumbing CRM",
  CALENDAR_NAME: "Waters Edge Jobs"
};

const REQ_HEAD = ["Request ID", "Received", "Status", "Name", "Phone", "Email", "Street",
  "County", "Job", "Asked day", "Asked window", "Booked day", "Booked window",
  "Offered day", "Offered start hour", "Calendar event", "Notes", "Token"];
const CUST_HEAD = ["Phone", "Name", "Email", "Street", "County", "First request",
  "Last request", "Requests"];
const COL = {};
REQ_HEAD.forEach(function (h, i) { COL[h] = i + 1; });

/* ------------------------------------------------------------------ setup */

/** Run once by hand. Creates the CRM sheet and the jobs calendar. Safe to run again. */
function setup() {
  const props = PropertiesService.getScriptProperties();
  let ss;
  if (props.getProperty("SHEET_ID")) {
    ss = SpreadsheetApp.openById(props.getProperty("SHEET_ID"));
  } else {
    ss = SpreadsheetApp.create(CONFIG.SHEET_NAME);
    props.setProperty("SHEET_ID", ss.getId());
  }
  tab_(ss, "Requests", REQ_HEAD);
  tab_(ss, "Customers", CUST_HEAD);
  const first = ss.getSheetByName("Sheet1");
  if (first && ss.getSheets().length > 1 && first.getLastRow() === 0) ss.deleteSheet(first);

  if (!props.getProperty("CALENDAR_ID")) {
    const cal = CalendarApp.createCalendar(CONFIG.CALENDAR_NAME, { timeZone: CONFIG.TIME_ZONE });
    props.setProperty("CALENDAR_ID", cal.getId());
  }
  Logger.log("CRM sheet: " + ss.getUrl());
  Logger.log("Calendar: " + CONFIG.CALENDAR_NAME + " (look in Google Calendar, left side)");
  Logger.log("Setup finished. Next: Deploy > New deployment > Web app.");
}

function tab_(ss, name, head) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, sh.getMaxRows(), head.length).setNumberFormat("@"); // keep phones and dates as typed
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight("bold");
    sh.setFrozenRows(1);
  }
  return sh;
}

/* ------------------------------------------------------------- web entry */

/** GET with no parameters: the open windows, as JSON, for the website.
 *  GET with ?offer=TOKEN: the page where a customer takes the offered window. */
function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.offer) return offerPage_(String(p.offer));
  return json_({ ok: true, phone: CONFIG.PHONE, days: openDays_(new Date()) });
}

/** POST from the website form. Body is JSON sent as plain text. */
function doPost(e) {
  let data;
  try { data = JSON.parse(e.postData.contents); } catch (err) {
    return json_({ ok: false, status: "error", message: "We could not read that request. Please call " + CONFIG.PHONE + "." });
  }
  try {
    return json_(handleRequest_(data, new Date()));
  } catch (err) {
    console.error(err && err.stack || err);
    return json_({ ok: false, status: "error", message: "Something went wrong on our side. Please call " + CONFIG.PHONE + " and we will book you by phone." });
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ------------------------------------------------------- the main logic */

function handleRequest_(data, now) {
  // Bots fill every field. Real people never see this one.
  if (data.website) return { ok: true, status: "confirmed", message: "Thanks. Check your email." };

  if (data.type === "today") return handleToday_(data, now);

  const req = clean_(data);
  if (req.error) return { ok: false, status: "invalid", message: req.error };

  if (!underLimit_("p:" + req.phone) || !underLimit_("e:" + req.email) ||
      !underLimit_("all:" + dayStr_(now), CONFIG.MAX_PER_DAY, 21600)) {
    return { ok: false, status: "limit", message: "We already have your request. To change it or talk to Brandon, call " + CONFIG.PHONE + "." };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(25000); // one request at a time, so two people can never get the same last slot
  try {
    const id = "WE-" + Utilities.formatDate(now, CONFIG.TIME_ZONE, "yyMMdd-HHmmss") + "-" + Math.floor(Math.random() * 90 + 10);
    const busy = loadBusy_(now);
    const askedStart = windowStart_(req.day, req.start);
    const asked = { day: req.day, start: req.start };
    const row = {
      "Request ID": id, "Received": stamp_(now), "Name": req.name, "Phone": req.phone,
      "Email": req.email, "Street": req.street, "County": req.county, "Job": req.job,
      "Asked day": req.day, "Asked window": windowLabel_(req.start)
    };
    let out;

    if (isOpen_(askedStart, now, busy)) {
      const placed = place_(req, asked, id, now);
      row["Calendar event"] = placed.evId;
      row["Status"] = placed.status;
      row["Booked day"] = req.day;
      row["Booked window"] = windowLabel_(req.start);
      row["Notes"] = placed.note;
      out = { ok: true, status: placed.sameDay ? "sameday" : "confirmed", when: when_(asked), message: placed.message };
    } else {
      const next = nextOpen_(askedStart, now, busy);
      if (next) {
        row["Status"] = "Offered next window";
        row["Offered day"] = next.day;
        row["Offered start hour"] = String(next.start);
        row["Token"] = Utilities.getUuid();
        row["Notes"] = sendOffer_(req, asked, next, row["Token"]);
        out = { ok: true, status: "offered", when: when_(next), offerUrl: offerUrl_(row["Token"]),
          message: when_(asked) + " is not available. The next open window is " + when_(next) +
            ". We emailed you a link to take it. Need to talk to Brandon? Call " + CONFIG.PHONE + "." };
      } else {
        row["Status"] = "No open window";
        row["Notes"] = sendNoWindow_(req, asked);
        out = { ok: true, status: "full",
          message: "We have no open window in the next few weeks. Call Brandon at " + CONFIG.PHONE + " and he will find you a time." };
      }
    }
    appendRow_("Requests", REQ_HEAD, row);
    fileCustomer_(req, now);
    alertBrandon_(row);
    return out;
  } finally {
    lock.releaseLock();
  }
}

/** Puts a request on the calendar and emails the customer. A window later today is held
 *  and waits for Brandon's call. A window on a later day is confirmed outright. */
function place_(req, slot, id, now) {
  const sameDay = slot.day === dayStr_(now);
  const evId = bookOnCalendar_(req, slot, id, sameDay);
  if (sameDay) {
    return { sameDay: true, evId: evId, status: "SAME-DAY: call to confirm", note: sendSameDay_(req, slot),
      message: "We have your request for today, " + windowLabel_(slot.start) + ". Same-day visits are subject to availability, so Brandon will call you at " +
        phoneLabel_(req.phone) + " to confirm. To reach him now, call " + CONFIG.PHONE + "." };
  }
  return { sameDay: false, evId: evId, status: "Confirmed", note: sendConfirmed_(req, slot),
    message: "You're booked for " + when_(slot) + ". We just emailed your confirmation to " + req.email + "." };
}

/** Older "call me today" form. The website no longer sends it; kept so old pages still work. Not booked. Filed in the CRM and sent to Brandon to call. */
function handleToday_(data, now) {
  const s = function (v, max) { return String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max); };
  const req = { name: s(data.name, 80), phone: s(data.phone, 30).replace(/\D/g, ""), email: "", street: s(data.street, 160), county: "", job: s(data.job, 120) || "Not given" };
  if (req.phone.length === 11 && req.phone.charAt(0) === "1") req.phone = req.phone.slice(1);
  if (!req.name) return { ok: false, status: "invalid", message: "Add your name so Brandon knows who to ask for." };
  if (req.phone.length !== 10) return { ok: false, status: "invalid", message: "Add a 10-digit phone number so Brandon can call you." };
  const callNow = "To reach Brandon right now, call " + CONFIG.PHONE + ".";
  if (!underLimit_("p:" + req.phone) || !underLimit_("all:" + dayStr_(now), CONFIG.MAX_PER_DAY, 21600)) {
    return { ok: false, status: "limit", message: "We already have your request. " + callNow };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const row = {
      "Request ID": "WE-" + Utilities.formatDate(now, CONFIG.TIME_ZONE, "yyMMdd-HHmmss") + "-" + Math.floor(Math.random() * 90 + 10),
      "Received": stamp_(now), "Status": "SAME-DAY: call customer", "Name": req.name, "Phone": req.phone,
      "Street": req.street, "Job": req.job, "Asked day": dayStr_(now), "Asked window": "Today, as soon as possible"
    };
    appendRow_("Requests", REQ_HEAD, row);
    fileCustomer_(req, now);
    const failed = mail_(CONFIG.ALERT_EMAILS, "[CALL NOW] Same-day request: " + req.name + ", " + phoneLabel_(req.phone), [
      "This customer needs a plumber TODAY and is waiting for a call from Brandon. Nothing is booked.",
      "Name: " + req.name + "\nPhone: " + phoneLabel_(req.phone) + "\nWhat's going on: " + req.job + (req.street ? "\nAddress: " + req.street : ""),
      "Request " + row["Request ID"] + ". Sent " + stamp_(now) + "."
    ]);
    if (failed) return { ok: false, status: "error", message: "We could not send your request. " + callNow };
    return { ok: true, status: "callback", message: "Got it, " + firstName_(req.name) + ". Brandon will call you at " + phoneLabel_(req.phone) + " to set a time. We can't promise a same-day visit. " + callNow };
  } finally {
    lock.releaseLock();
  }
}
function phoneLabel_(p) { return "(" + p.slice(0, 3) + ") " + p.slice(3, 6) + "-" + p.slice(6); }

/** Called from the offer page when the customer taps "Take this window". */
function acceptOffer(token) {
  const now = new Date();
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const sh = sheet_("Requests");
    const found = findToken_(sh, String(token || ""));
    if (!found) return { status: "gone", message: "This link is no longer active. Call " + CONFIG.PHONE + " and we will book you by phone." };
    const r = found.values;
    if (r[COL["Status"] - 1] !== "Offered next window") {
      return { status: "done", message: "We already have you down for " + r[COL["Booked day"] - 1] + ", " + r[COL["Booked window"] - 1] + ". Questions? Call " + CONFIG.PHONE + "." };
    }
    const req = {
      name: r[COL["Name"] - 1], phone: r[COL["Phone"] - 1], email: r[COL["Email"] - 1],
      street: r[COL["Street"] - 1], county: r[COL["County"] - 1], job: r[COL["Job"] - 1]
    };
    const offer = { day: r[COL["Offered day"] - 1], start: Number(r[COL["Offered start hour"] - 1]) };
    const busy = loadBusy_(now);
    const start = windowStart_(offer.day, offer.start);

    if (isOpen_(start, now, busy)) {
      const placed = place_(req, offer, r[COL["Request ID"] - 1], now);
      const status = placed.status + " (took offered window)";
      setCells_(sh, found.row, {
        "Status": status, "Booked day": offer.day,
        "Booked window": windowLabel_(offer.start), "Calendar event": placed.evId, "Notes": placed.note
      });
      alertBrandon_({ "Request ID": r[COL["Request ID"] - 1], "Status": status,
        "Name": req.name, "Phone": req.phone, "Email": req.email, "Street": req.street,
        "County": req.county, "Job": req.job, "Booked day": offer.day, "Booked window": windowLabel_(offer.start) });
      return { status: "confirmed", message: placed.message };
    }
    const next = nextOpen_(start, now, busy);
    if (!next) return { status: "full", message: "That window was just taken and nothing else is open soon. Call Brandon at " + CONFIG.PHONE + "." };
    setCells_(sh, found.row, { "Offered day": next.day, "Offered start hour": String(next.start) });
    return { status: "moved", when: when_(next), message: "That window was just taken. The next open window is " + when_(next) + "." };
  } finally {
    lock.releaseLock();
  }
}

/* -------------------------------------------------------- input checking */

function clean_(d) {
  const s = function (v, max) { return String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max); };
  const r = {
    name: s(d.name, 80), phone: s(d.phone, 30).replace(/\D/g, ""), email: s(d.email, 120).toLowerCase(),
    street: s(d.street, 160), county: s(d.county, 30), job: s(d.job, 300),
    day: s(d.day, 10), start: Number(d.start)
  };
  if (r.phone.length === 11 && r.phone.charAt(0) === "1") r.phone = r.phone.slice(1);
  if (!r.name) return { error: "Add your name so the plumber knows who to ask for." };
  if (r.phone.length !== 10) return { error: "Add a 10-digit phone number." };
  if (!/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/.test(r.email)) return { error: "Add an email address. We send your confirmation there." };
  if (!r.street) return { error: "Add the street address for the visit." };
  if (CONFIG.COUNTIES.indexOf(r.county) < 0) return { error: "We cover Hillsborough, Polk, Pasco, Hernando and Orange counties. Call " + CONFIG.PHONE + " and we will tell you if we can make it work." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.day) || dayStr_(noon_(r.day)) !== r.day) return { error: "Pick a day." };
  if (CONFIG.WINDOW_STARTS.indexOf(r.start) < 0) return { error: "Pick an arrival window." };
  if (!r.job) r.job = "Not given";
  return r;
}

function underLimit_(key, max, seconds) {
  const cache = CacheService.getScriptCache();
  const n = Number(cache.get(key) || 0) + 1;
  cache.put(key, String(n), seconds || 21600);
  return n <= (max || CONFIG.MAX_PER_CONTACT);
}

/* -------------------------------------------------------------- schedule */

/** Reads the jobs calendar once and returns a function that says how full a window is.
 *  Rules Brandon can use by hand on the calendar:
 *    any event            takes one slot in every window it overlaps
 *    an all-day event     closes that whole day
 *    title starts CLOSED  closes every window it overlaps */
function loadBusy_(now) {
  const from = new Date(now.getTime() - 24 * 3600000);
  const to = new Date(now.getTime() + (CONFIG.LOOK_AHEAD_DAYS + 2) * 24 * 3600000);
  const tz = Session.getScriptTimeZone();
  const closedDays = {};
  const timed = [];
  calendar_().getEvents(from, to).forEach(function (ev) {
    if (ev.isAllDayEvent()) {
      let d = ev.getAllDayStartDate().getTime();
      const end = ev.getAllDayEndDate().getTime();
      for (; d < end; d += 24 * 3600000) closedDays[Utilities.formatDate(new Date(d + 12 * 3600000), tz, "yyyy-MM-dd")] = true;
    } else {
      timed.push({ s: ev.getStartTime().getTime(), e: ev.getEndTime().getTime(), closed: /^\s*closed/i.test(ev.getTitle()) });
    }
  });
  return function (start) {
    if (closedDays[dayStr_(start)] || isHoliday_(dayStr_(start))) return Infinity;
    const s = start.getTime(), e = s + CONFIG.WINDOW_HOURS * 3600000;
    let n = 0;
    for (let i = 0; i < timed.length; i++) {
      if (timed[i].s < e && timed[i].e > s) { if (timed[i].closed) return Infinity; n++; }
    }
    return n;
  };
}

/** True on the six major U.S. holidays and any day listed in EXTRA_CLOSED_DAYS. */
function isHoliday_(day) {
  if (CONFIG.EXTRA_CLOSED_DAYS.indexOf(day) >= 0) return true;
  if (!CONFIG.CLOSED_ON_HOLIDAYS) return false;
  const y = Number(day.slice(0, 4)), m = Number(day.slice(5, 7)), d = Number(day.slice(8, 10));
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 Sunday, 1 Monday, 4 Thursday
  if ((m === 1 && d === 1) || (m === 7 && d === 4) || (m === 12 && d === 25)) return true; // New Year's, July 4, Christmas
  if (m === 5 && weekday === 1 && d >= 25) return true;             // Memorial Day: last Monday of May
  if (m === 9 && weekday === 1 && d <= 7) return true;              // Labor Day: first Monday of September
  if (m === 11 && weekday === 4 && d >= 22 && d <= 28) return true; // Thanksgiving: fourth Thursday of November
  return false;
}

function isOpen_(start, now, busy) {
  const t = start.getTime();
  return t + CONFIG.WINDOW_HOURS * 3600000 - now.getTime() >= CONFIG.SAME_DAY_CUTOFF_MIN * 60000 && // not already past
         t <= now.getTime() + CONFIG.LOOK_AHEAD_DAYS * 24 * 3600000 &&
         busy(start) < CONFIG.JOBS_PER_WINDOW;
}

/** The first open window that starts after the given time. */
function nextOpen_(after, now, busy) {
  const today = dayStr_(now);
  for (let i = 0; i <= CONFIG.LOOK_AHEAD_DAYS; i++) {
    const day = addDays_(today, i);
    for (let w = 0; w < CONFIG.WINDOW_STARTS.length; w++) {
      const start = windowStart_(day, CONFIG.WINDOW_STARTS[w]);
      if (start.getTime() > after.getTime() && isOpen_(start, now, busy)) return { day: day, start: CONFIG.WINDOW_STARTS[w] };
    }
  }
  return null;
}

/** What the website shows: each day with its windows marked open or full. */
function openDays_(now) {
  const busy = loadBusy_(now);
  const today = dayStr_(now);
  const days = [];
  for (let i = 0; i <= CONFIG.DAYS_AHEAD; i++) {
    const day = addDays_(today, i);
    const windows = CONFIG.WINDOW_STARTS.map(function (h) {
      return { start: h, label: windowLabel_(h), open: isOpen_(windowStart_(day, h), now, busy) };
    });
    if (windows.some(function (w) { return w.open; })) days.push({ date: day, label: dayLabel_(day), today: i === 0, windows: windows });
  }
  return days;
}

function bookOnCalendar_(req, slot, id, sameDay) {
  const start = windowStart_(slot.day, slot.start);
  const end = new Date(start.getTime() + CONFIG.WINDOW_HOURS * 3600000);
  const ev = calendar_().createEvent((sameDay ? "SAME-DAY, CALL TO CONFIRM: " : "JOB: ") + req.name + " (" + req.job + ")", start, end, {
    location: req.street + ", " + req.county + " County, FL",
    description: "Request " + id + "\nName: " + req.name + "\nPhone: " + req.phone + "\nEmail: " + req.email +
      "\nJob: " + req.job + "\nArrival window: " + when_(slot) + "\nBooked by the website bot."
  });
  return ev.getId();
}

/* ------------------------------------------------------------------ dates */

function pad_(n) { return (n < 10 ? "0" : "") + n; }
function windowStart_(day, hour) { return Utilities.parseDate(day + " " + pad_(hour) + ":00", CONFIG.TIME_ZONE, "yyyy-MM-dd HH:mm"); }
function noon_(day) { return Utilities.parseDate(day + " 12:00", CONFIG.TIME_ZONE, "yyyy-MM-dd HH:mm"); }
function dayStr_(date) { return Utilities.formatDate(date, CONFIG.TIME_ZONE, "yyyy-MM-dd"); }
function addDays_(day, n) { return dayStr_(new Date(noon_(day).getTime() + n * 24 * 3600000)); }
function dayLabel_(day) { return Utilities.formatDate(noon_(day), CONFIG.TIME_ZONE, "EEEE, MMM d"); }
function stamp_(date) { return Utilities.formatDate(date, CONFIG.TIME_ZONE, "yyyy-MM-dd h:mm a"); }
function hour_(h) { return (h % 12 === 0 ? 12 : h % 12); }
function windowLabel_(h) {
  const e = h + CONFIG.WINDOW_HOURS;
  const a = h < 12 ? "AM" : "PM", b = e < 12 ? "AM" : "PM";
  return a === b ? hour_(h) + " to " + hour_(e) + " " + b : hour_(h) + " " + a + " to " + hour_(e) + " " + b;
}
function when_(slot) { return dayLabel_(slot.day) + ", " + windowLabel_(slot.start); }

/* ------------------------------------------------------------- CRM sheet */

function sheet_(name) {
  return SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty("SHEET_ID")).getSheetByName(name);
}
function calendar_() {
  return CalendarApp.getCalendarById(PropertiesService.getScriptProperties().getProperty("CALENDAR_ID"));
}
/** Stops a typed value from being run as a spreadsheet formula. */
function safe_(v) { v = String(v == null ? "" : v); return /^[=+\-@\t]/.test(v) ? "'" + v : v; }

function appendRow_(tab, head, obj) {
  sheet_(tab).appendRow(head.map(function (h) { return safe_(obj[h]); }));
}
function setCells_(sh, row, obj) {
  Object.keys(obj).forEach(function (h) { sh.getRange(row, COL[h]).setValue(safe_(obj[h])); });
}
function findToken_(sh, token) {
  if (!/^[0-9a-f-]{36}$/.test(token) || sh.getLastRow() < 2) return null;
  const vals = sh.getRange(2, 1, sh.getLastRow() - 1, REQ_HEAD.length).getValues();
  for (let i = 0; i < vals.length; i++) {
    if (vals[i][COL["Token"] - 1] === token) return { row: i + 2, values: vals[i].map(String) };
  }
  return null;
}
/** One line per customer, matched by phone number. */
function fileCustomer_(req, now) {
  const sh = sheet_("Customers");
  const last = sh.getLastRow();
  if (last >= 2) {
    const phones = sh.getRange(2, 1, last - 1, 1).getValues();
    for (let i = 0; i < phones.length; i++) {
      if (String(phones[i][0]) === req.phone) {
        const count = Number(sh.getRange(i + 2, 8).getValue() || 0) + 1;
        const old = sh.getRange(i + 2, 2, 1, 4).getValues()[0]; // keep what we know when a short form leaves blanks
        sh.getRange(i + 2, 2, 1, 4).setValues([[safe_(req.name), safe_(req.email || old[1]), safe_(req.street || old[2]), safe_(req.county || old[3])]]);
        sh.getRange(i + 2, 7, 1, 2).setValues([[stamp_(now), String(count)]]);
        return;
      }
    }
  }
  sh.appendRow([req.phone, safe_(req.name), safe_(req.email), safe_(req.street), safe_(req.county), stamp_(now), stamp_(now), "1"]);
}

/* ---------------------------------------------------------------- emails */

function esc_(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function offerUrl_(token) { return ScriptApp.getService().getUrl() + "?offer=" + encodeURIComponent(token); }
function firstName_(name) { return String(name).split(/\s+/)[0]; }
function brandonLine_() {
  return "Need to talk to Brandon directly? Call " + CONFIG.PHONE + ", " + CONFIG.PHONE_HOURS + ".";
}

/** Sends one email. Returns "" when sent, or a note for the CRM when it failed. */
function mail_(to, subject, lines, button) {
  const text = lines.join("\n\n") + (button ? "\n\n" + button.label + ": " + button.url : "") +
    "\n\n" + CONFIG.BUSINESS + "\nFlorida license " + CONFIG.LICENSE;
  const html = '<div style="font:16px/1.5 Arial,sans-serif;color:#16202c;max-width:560px">' +
    lines.map(function (l) { return "<p>" + esc_(l).replace(/\n/g, "<br>") + "</p>"; }).join("") +
    (button ? '<p><a href="' + esc_(button.url) + '" style="display:inline-block;background:#1466d6;color:#fff;padding:13px 22px;border-radius:4px;text-decoration:none;font-weight:bold">' + esc_(button.label) + "</a></p>" : "") +
    '<p style="color:#5b6b7d;font-size:14px">' + esc_(CONFIG.BUSINESS) + "<br>Florida license " + esc_(CONFIG.LICENSE) + "</p></div>";
  try {
    // GmailApp sends through the account's own Gmail, exactly like a hand-typed email.
    // MailApp (Google's shared script mailer) was accepted but never reached outside inboxes in the 2026-12-19 tests.
    GmailApp.sendEmail(to, subject, text, { htmlBody: html, name: CONFIG.BUSINESS, replyTo: CONFIG.REPLY_TO });
    return "";
  } catch (err) {
    console.error("Email to " + to + " failed: " + err);
    return "EMAIL FAILED, call the customer: " + err;
  }
}

function sendConfirmed_(req, slot) {
  return mail_(req.email, "Confirmed: your plumber visit, " + when_(slot), [
    "Hi " + firstName_(req.name) + ",",
    "You're booked. A " + CONFIG.BUSINESS + " plumber will arrive " + dayLabel_(slot.day) + " between " + windowLabel_(slot.start).replace(" to ", " and ") + ".",
    "Address: " + req.street + ", " + req.county + " County\nJob: " + req.job,
    "You get a written price before any work starts. If we are running late, we call you.",
    "Need to change the time? Reply to this email or call us.",
    brandonLine_()
  ]);
}

function sendSameDay_(req, slot) {
  return mail_(req.email, "We got your same-day request: today, " + windowLabel_(slot.start), [
    "Hi " + firstName_(req.name) + ",",
    "Thanks for choosing " + CONFIG.BUSINESS + ". We have your request for today between " + windowLabel_(slot.start).replace(" to ", " and ") + ".",
    "Same-day visits are subject to availability. Brandon will call you at " + phoneLabel_(req.phone) + " to confirm.",
    "Address: " + req.street + ", " + req.county + " County\nJob: " + req.job,
    "You get a written price before any work starts.",
    brandonLine_()
  ]);
}

function sendOffer_(req, asked, next, token) {
  return mail_(req.email, "Your requested time is not available. Next open: " + when_(next), [
    "Hi " + firstName_(req.name) + ",",
    "Thanks for choosing " + CONFIG.BUSINESS + ". The window you asked for, " + when_(asked) + ", is not available.",
    "The next open window is " + when_(next) + ".",
    "Tap the button below to take it. It is not held for you until you do.",
    "Want a different day? Pick one at " + CONFIG.SITE_URL + " or reply to this email.",
    brandonLine_()
  ], { label: "Take " + when_(next), url: offerUrl_(token) });
}

function sendNoWindow_(req, asked) {
  return mail_(req.email, "Your requested time is not available", [
    "Hi " + firstName_(req.name) + ",",
    "Thanks for choosing " + CONFIG.BUSINESS + ". The window you asked for, " + when_(asked) + ", is not available, and our online schedule is full for the next few weeks.",
    "We have your request, and Brandon will call you at the number you gave us to find a time.",
    brandonLine_()
  ]);
}

function alertBrandon_(row) {
  const status = row["Status"];
  const sameDay = status.indexOf("SAME-DAY") === 0;
  const action = sameDay ? "SAME-DAY request. The window is held on the calendar. CALL THIS CUSTOMER to confirm. If you can't make it, tell them and delete the calendar event."
    : status.indexOf("Confirmed") === 0 ? "Booked on the calendar. Nothing to do."
    : status === "Offered next window" ? "Their window was full. The bot offered the next open one. They have not taken it yet."
    : "No open window found. CALL THIS CUSTOMER.";
  const note = row["Notes"] ? "\n\nNote: " + row["Notes"] : "";
  mail_(CONFIG.ALERT_EMAILS, (sameDay ? "[CALL NOW] " : "[Booking] ") + status + ": " + row["Name"] + ", " + (row["Booked day"] || row["Asked day"]) + " " + (row["Booked window"] || row["Asked window"]), [
    action + note,
    "Name: " + row["Name"] + "\nPhone: " + row["Phone"] + "\nEmail: " + row["Email"] +
      "\nAddress: " + row["Street"] + ", " + row["County"] + " County\nJob: " + row["Job"],
    "Asked for: " + (row["Asked day"] || "") + " " + (row["Asked window"] || "") +
      (row["Booked day"] ? "\nBooked: " + row["Booked day"] + " " + row["Booked window"] : "") +
      (row["Offered day"] ? "\nOffered: " + when_({ day: row["Offered day"], start: Number(row["Offered start hour"]) }) : ""),
    "Request " + row["Request ID"] + ". Full record is in the CRM sheet."
  ]);
}

/* ------------------------------------------------------------ offer page */

function offerPage_(token) {
  const found = findToken_(sheet_("Requests"), token);
  let heading, body, canTake = false;
  if (!found) {
    heading = "This link is no longer active";
    body = "Call " + CONFIG.PHONE + " and we will book you by phone.";
  } else if (found.values[COL["Status"] - 1] !== "Offered next window") {
    heading = "You're already booked";
    body = found.values[COL["Booked day"] - 1] + ", " + found.values[COL["Booked window"] - 1] + ". Questions? Call " + CONFIG.PHONE + ".";
  } else {
    heading = "Take this window?";
    body = when_({ day: found.values[COL["Offered day"] - 1], start: Number(found.values[COL["Offered start hour"] - 1]) });
    canTake = true;
  }
  const html = '<!doctype html><html><head><base target="_top"><style>' +
    "body{margin:0;background:#070d16;color:#e8eef6;font:18px/1.5 Arial,sans-serif;display:grid;place-items:center;min-height:100vh}" +
    "main{max-width:460px;padding:28px}h1{font-size:28px;margin:0 0 8px}#when{font-size:22px;font-weight:bold;margin:0 0 22px}" +
    "button{background:#1466d6;color:#fff;border:0;border-radius:4px;padding:15px 24px;font:bold 18px Arial;cursor:pointer;width:100%}" +
    "button[disabled]{opacity:.6}p.small{color:#9fb0c3;font-size:15px;margin-top:22px}a{color:#7db4ff}" +
    "</style></head><body><main><h1 id=\"h\">" + esc_(heading) + '</h1><p id="when">' + esc_(body) + "</p>" +
    (canTake ? '<button id="go">Take this window</button>' : "") +
    '<p class="small">' + esc_(brandonLine_()) + "</p></main>" +
    (canTake ? "<script>var b=document.getElementById('go'),h=document.getElementById('h'),w=document.getElementById('when');" +
      "b.addEventListener('click',function(){b.disabled=true;b.textContent='Booking...';" +
      "google.script.run.withSuccessHandler(function(r){" +
      "if(r.status==='moved'){h.textContent='Take this window instead?';w.textContent=r.when;b.disabled=false;b.textContent='Take this window';}" +
      "else{h.textContent=r.status==='confirmed'?'Booked':'One more step';w.textContent=r.message;b.remove();}" +
      "}).withFailureHandler(function(){h.textContent='Something went wrong';w.textContent='Please call " + esc_(CONFIG.PHONE) + ".';b.remove();})" +
      ".acceptOffer(" + JSON.stringify(token) + ");});</script>" : "") +
    "</body></html>";
  return HtmlService.createHtmlOutput(html).setTitle(CONFIG.BUSINESS + " booking")
    .addMetaTag("viewport", "width=device-width, initial-scale=1");
}
