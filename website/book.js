// Waters Edge Plumbing: booking form.
// The form logic is carried over unchanged from the live site.
const SITE = {
  phoneDisplay: "(863) 877-8726",
  // The booking bot's web app address (in the info@ Google account).
  bookingEndpoint: "https://script.google.com/macros/s/AKfycby9jbnuged3ryJssMmdzR6EivItDZXkoCncbQUfw0cGJhqC4Ao00eldFUD5tS5I3bbp/exec",
  // Paste the Google Business Profile reviews link here once the profile is verified.
  // The "Read our Google reviews" link stays hidden while this is empty.
  googleReviewsUrl: ""
};
if(SITE.googleReviewsUrl){
  document.getElementById("reviewsLink").href = SITE.googleReviewsUrl;
  document.getElementById("reviewsLinkRow").hidden = false;
}

/* Booking form. With no bookingEndpoint this is a preview and sends nothing.
   With one, the day and window pickers show only what the schedule has open,
   and the form goes to the booking bot, which confirms by email. */
/* Inside the Claude preview the page cannot reach other sites, so it stays a preview there. */
if(/claude/.test(location.hostname)){ SITE.bookingEndpoint = ""; }
/* Opened as a file on a computer (the click-through test copy) it stays a preview too, so a test
   booking cannot put a hold on the real calendar or send Brandon a call-now alert. */
if(location.protocol === "file:"){ SITE.bookingEndpoint = ""; }
const form = document.getElementById("bookForm"), daySel = document.getElementById("day");
const bookMsg = document.getElementById("bookMsg"), bookBtn = form.querySelector("button[type=submit]");
let openDays = null;

function show(el, text, err){
  el.textContent = text; el.className = "msg on" + (err ? " err" : "");
  el.scrollIntoView({ block: "nearest", behavior: "smooth" });
}
function isoDay(d){ return d.getFullYear() + "-" + String(d.getMonth()+1).padStart(2,"0") + "-" + String(d.getDate()).padStart(2,"0"); }
function addDay(value, label){ const o = document.createElement("option"); o.value = value; o.textContent = label; daySel.appendChild(o); }

const WINDOW_STARTS = [7, 9, 11, 13, 15, 17, 19];
function fillDays(){
  daySel.textContent = "";
  if(openDays){ openDays.forEach(d => addDay(d.date, d.today ? "Today" : d.label)); }
  else {
    /* Preview only: build the days from this device's clock. The live site gets them from the schedule. */
    const d = new Date(), fmt = new Intl.DateTimeFormat("en-US",{weekday:"long",month:"short",day:"numeric"});
    if(WINDOW_STARTS.some(h => windowStillOpenToday(h))) addDay(isoDay(d), "Today");
    for(let i = 0; i < 7; i++){ d.setDate(d.getDate()+1); addDay(isoDay(d), fmt.format(d)); }
  }
  markWindows();
}
/* A window stays bookable today until one hour before it ends. */
function windowStillOpenToday(h){ const n = new Date(); return (h + 2) * 60 - (n.getHours() * 60 + n.getMinutes()) >= 60; }
function isToday(){ const d = openDays && openDays.find(x => x.date === daySel.value); return d ? !!d.today : daySel.value === isoDay(new Date()); }
function markWindows(){
  const today = isToday();
  form.classList.toggle("today", today);
  const day = openDays && openDays.find(d => d.date === daySel.value);
  let firstOpen = null;
  form.querySelectorAll("input[name=win]").forEach(r => {
    const w = day && day.windows.find(x => String(x.start) === r.value);
    r.disabled = day ? !(w && w.open) : (today && !windowStillOpenToday(Number(r.value)));
    if(!r.disabled && !firstOpen) firstOpen = r;
  });
  const picked = form.querySelector("input[name=win]:checked");
  if((!picked || picked.disabled) && firstOpen) firstOpen.checked = true;
}
function loadOpenWindows(){
  if(!SITE.bookingEndpoint) return Promise.resolve();
  return fetch(SITE.bookingEndpoint).then(r => r.json()).then(j => {
    if(j && j.ok && j.days.length){ const keep = daySel.value; openDays = j.days; fillDays(); if(openDays.some(d => d.date === keep)){ daySel.value = keep; markWindows(); } }
  }).catch(() => {});  /* schedule unreachable: the form still works, the bot answers by email */
}
daySel.addEventListener("change", markWindows);
const jobSel = document.getElementById("job"), otherBox = document.getElementById("otherBox"), other = document.getElementById("other");
function toggleOther(){ otherBox.hidden = jobSel.value !== "Something else"; if(!otherBox.hidden) other.focus(); }
jobSel.addEventListener("change", toggleOther);
other.addEventListener("input", () => { document.getElementById("otherCount").textContent = other.value.length; });
fillDays();
loadOpenWindows();

form.addEventListener("submit", e => {
  e.preventDefault();
  const f = form, m = bookMsg;
  const name = f.name.value.trim(), phone = f.phone.value.replace(/\D/g,""), email = f.email.value.trim();
  if(!name) return show(m, "Add your name so the plumber knows who to ask for.", true);
  if(phone.length < 10) return show(m, "Add a 10-digit mobile number.", true);
  let job = f.job.value;
  if(job === "Something else"){
    const detail = other.value.trim().slice(0, 250);
    if(!detail) return show(m, "Tell us in a few words what's going on.", true);
    job = "Something else: " + detail;
  }
  if(!/^\S+@\S+\.\S+$/.test(email)) return show(m, "Add your email. We send your confirmation there.", true);
  if(!f.street.value.trim()) return show(m, "Add the street address for the visit.", true);
  if(f.county.value === "Somewhere else") return show(m, "We only cover Hillsborough, Polk, Pasco, Hernando and Orange counties right now. Call us and we'll tell you if we can make it work.", true);
  const win = f.querySelector("input[name=win]:checked");
  if(!win || win.disabled) return show(m, "Pick an arrival window that is still open.", true);
  const dayLabel = daySel.options[daySel.selectedIndex].textContent;
  if(!SITE.bookingEndpoint){
    return show(m, isToday()
      ? "Draft preview: nothing was sent. On the live site this window would be held, Brandon would get a call-now alert, and " + name.split(" ")[0] + " would get an email saying Brandon will call to confirm today, " + win.dataset.label + "."
      : "Draft preview: nothing was sent. On the live site " + name.split(" ")[0] + " would now get an email confirming " + dayLabel + ", " + win.dataset.label + ", and the job would be on the schedule and in the CRM.");
  }
  send({ name: name, phone: phone, email: email, street: f.street.value.trim(), county: f.county.value,
    job: job, day: daySel.value, start: Number(win.value), website: f.website.value });
});

function send(payload){
  const f = form, m = bookMsg;
  bookBtn.disabled = true;
  show(m, "Checking the schedule...");
  fetch(SITE.bookingEndpoint, { method: "POST", body: JSON.stringify(payload) })
    .then(r => r.json())
    .then(j => {
      show(m, j.message || "Call " + SITE.phoneDisplay + " and we'll book you by phone.", !j.ok || j.status === "full");
      if(j.status === "offered" && j.offerUrl){
        const a = document.createElement("a"); a.href = j.offerUrl; a.textContent = " Take " + j.when; a.style.cssText = "display:block;margin-top:8px;font-weight:700;color:#fff";
        m.appendChild(a);
      }
      if(j.status === "confirmed" || j.status === "sameday"){ f.reset(); toggleOther(); document.getElementById("otherCount").textContent = "0"; fillDays(); }
      return loadOpenWindows();
    })
    .catch(() => show(m, "We couldn't reach the schedule. Call " + SITE.phoneDisplay + " and we'll book you by phone.", true))
    .finally(() => { bookBtn.disabled = false; });
}

/* The booking form is part of the page, at the top. Every "Book a visit" button goes back to it:
   a quick fade, a jump to the top, and the form is ready to type in. */
const card = document.getElementById("book"), jump = document.getElementById("jump");
function ready(){
  card.classList.remove("nudge"); void card.offsetWidth; card.classList.add("nudge");
  jobSel.focus({ preventScroll: true });
}
function toForm(){
  const top = card.getBoundingClientRect().top + scrollY - 84;
  if(Math.abs(scrollY - top) < innerHeight * 0.6){ scrollTo({ top: Math.max(0, top > innerHeight * 0.3 ? top : 0), behavior: "smooth" }); return ready(); }
  jump.classList.add("on");
  setTimeout(() => {
    scrollTo(0, innerWidth <= 820 ? Math.max(0, top) : 0);
    if(window.__snap) window.__snap();
    requestAnimationFrame(() => { jump.classList.remove("on"); ready(); });
  }, 240);
}
document.querySelectorAll("[data-book]").forEach(b => b.addEventListener("click", e => { e.preventDefault(); toForm(); }));
