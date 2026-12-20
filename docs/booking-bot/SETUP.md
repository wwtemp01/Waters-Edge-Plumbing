# Booking bot: install steps

Time: about 10 minutes. Cost: $0. Who: Brandon, signed in to info@watersedgeplumbing.com.
Claude can drive the browser for every step except typing the password and the two
"Allow" clicks, which must be Brandon's.

## What gets created in Brandon's Google account

| Thing | What it is |
|---|---|
| Google Sheet "Waters Edge Plumbing CRM" | Every request (Requests tab) and one line per customer (Customers tab) |
| Google Calendar "Waters Edge Jobs" | The schedule the bot checks and books on |
| Apps Script project "Waters Edge Booking Bot" | The bot |

## Steps

1. Sign in to Google as info@watersedgeplumbing.com.
2. Go to script.google.com and click **New project**.
3. Click the name "Untitled project" at the top and rename it **Waters Edge Booking Bot**.
4. Delete everything in the editor. Paste in all of `Code.gs` from this folder. Click the save icon.
5. Click the gear (Project Settings) on the left. Set **Time zone** to Eastern Time (New York).
6. Back in the editor (the `< >` icon), pick **setup** in the function dropdown at the top and click **Run**.
7. Google asks for permission. Click **Review permissions**, choose info@watersedgeplumbing.com, then **Allow**.
   It asks for three things: Google Sheets (the CRM), Google Calendar (the schedule), and Gmail (the confirmations).
   The Gmail permission is worded broadly (read, compose, send and delete mail). The bot only sends. It needs Gmail itself because Google's lighter script mailer did not reach outside inboxes.
8. Wait for "Execution completed" at the bottom. The CRM sheet and the calendar now exist.
9. Click **Deploy** (top right), then **New deployment**. Click the gear next to "Select type" and choose **Web app**.
10. Set **Execute as: Me** and **Who has access: Anyone**. Click **Deploy**.
    "Anyone" is needed so customers on the website can reach the bot. They can only send the form and see open windows. They cannot see the CRM or the calendar.
11. Copy the **Web app URL** (it ends in `/exec`) and send it to Claude. It goes into the website's `bookingEndpoint` line. That switches the form from preview to live.

## Get alerts on Brandon's phone

The bot emails info@ within seconds of every request. To make that land like a text:

1. Install the Gmail app on Brandon's phone and add info@watersedgeplumbing.com.
2. In the Gmail app: Settings, pick the info@ account, Notifications, **All**.
3. Same-day requests arrive with the subject **[CALL NOW]**. Bookings arrive as **[Booking]**.

Real text messages (to customers and to Brandon) come later. US carriers require a
business to register before any automated texts go out.

## How Brandon runs the schedule

Open Google Calendar and look at the "Waters Edge Jobs" calendar.

- The bot adds each booked job as `JOB: name (job)` in its two-hour window.
- A same-day request shows as `SAME-DAY, CALL TO CONFIRM: name`. Call the customer. If you can't make it, delete the event.
- Booked a job by phone? Add it to this calendar yourself. Any event takes one of the 2 slots in every window it touches.
- The six major U.S. holidays are closed automatically every year: New Year's Day, Memorial Day, July 4, Labor Day, Thanksgiving, Christmas.
- Any other day off? Add an **all-day event**. That day disappears from the website.
- Need to block part of a day? Add an event whose title starts with **CLOSED**. Those windows show as full.
- Customer cancels? Delete the event. The window opens again right away.

## The rules the bot follows (change them at the top of Code.gs)

| Rule | Setting | Set by |
|---|---|---|
| 2 appointments per two-hour window | `JOBS_PER_WINDOW: 2` | Brandon, 2026-12-19 |
| Same-day booking allowed; a window closes 1 hour before it ends | `SAME_DAY_CUTOFF_MIN: 60` | Wyatt and Brandon, 2026-12-19 (cutoff is Claude's default) |
| Same-day requests are held, and Brandon calls to confirm | built in | Wyatt and Brandon, 2026-12-19 |
| Alerts go to info@watersedgeplumbing.com | `ALERT_EMAILS` | Brandon, 2026-12-19 |
| Windows 7 AM to 9 PM, two hours each | `WINDOW_STARTS` | Brandon, 2026-12-19 |
| Website offers 7 days ahead | `DAYS_AHEAD: 7` | Claude's default |

After changing a setting: Deploy, Manage deployments, pencil icon, Version: New version, Deploy.
The web app URL stays the same.

## What was tested before install

Run on 2026-12-19 against a simulated calendar, sheet and mailbox (not yet against the real Google account):
open window confirms; full window offers the next one; a taken offer moves to the next;
third booking in a window is refused; today is never bookable; all-day and CLOSED events block;
same-day request alerts Brandon and books nothing; bad input, spam-bot field and flood limits.
The first real test happens after step 11, with a test booking.
