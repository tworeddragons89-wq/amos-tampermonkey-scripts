# amos-tampermonkey-scripts

Tampermonkey scripts for Amos Exteriors (AccuLynx, GroupMe and Google Sheets helpers).

Each script has an update link built in. After you install a script from the link below, Tampermonkey checks this page by itself and offers the newest version whenever the `@version` number goes up.

## How to install a script (one time per script)

1. Click the **Install link** for the script in the table below.
2. Tampermonkey opens a page showing the code. Click **Install**.
3. Open the Tampermonkey **Dashboard**. If an older copy of the same script is listed, turn it off or delete it, so only one copy runs.

## How to get an update right away

Tampermonkey checks about once a day. To force it: click the Tampermonkey icon, then **Dashboard**, go to **Installed Userscripts**, and use **Check for userscript updates**. After a new version is saved here, give it about 5 minutes first.

## The scripts

| Script | What it does | Install link |
| --- | --- | --- |
| AccuLynx text and comment buttons | The "24", "Any", "M" and "CONF" buttons on AccuLynx text and comment boxes | [Install](https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/acculynx-text-buttons.user.js) |
| Quick Click Calendars | One-click calendar groups (VERIFY, RUNS, SALES, FINALS) on the AccuLynx calendar page | [Install](https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/quick-click-calendars.user.js) |
| Activity Tracker | Records the AccuLynx Activity Feed to a Google Sheet (asks once for its web app address and token) | [Install](https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/activity-tracker.user.js) |
| Enter Dispo | "Enter Dispo" button in GroupMe that posts a rep's dispo on the AccuLynx job | [Install](https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/enter-dispo.user.js) |
| Enter Lead | "Enter Lead" button in GroupMe that enters the lead into AccuLynx | [Install](https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/enter-lead.user.js) |
| Insurance Updater | Fills blank Insurance and Adjuster fields from the carrier's scope | [Install](https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/insurance-updater.user.js) |
| Lead Fit Finder | Best open Lead Table slots for a customer address | [Install](https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/lead-fit-finder.user.js) |
| Lead Slots | GroupMe board of confirmable lead slots, marks slots TAKEN on the Lead Table | [Install](https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/lead-slots.user.js) |
| Storm Report Button | Storm report and nearby insurance jobs from one click on a job | [Install](https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/storm-report-button.user.js) |
| Field Marketing Leads | Today's Field Marketing leads report and GroupMe snapshot image | [Install](https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/field-marketing-leads.user.js) |
| Mars 3 NAX2 Follow-Up | "Mars 3" button: moves the appointment, posts the comment, texts the customer | [Install](https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/mars3-nax2-followup.user.js) |
| Mars Lead Form | Green "+ LEAD" button next to CONF in GroupMe: in-house lead form with Check for Duplicate (AccuLynx, Street View, storm map, service area); Complete enters the lead in AccuLynx and the Lead Table | [Install](https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/mars-lead-form.user.js) |
| Speak-to-Text Mic | Draggable mic on every page: click into a text box, tap the mic and talk, and your words are typed in | [Install](https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/speak-to-text-mic.user.js) |
| Sales Relay | Sends every new message in the reps' personal GroupMe threads to the Sales COMM's Activity Google Chat space and @mentions everyone (asks once for the GroupMe token and Chat webhook; works while GroupMe Web is open) | [Install](https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/sales-relay.user.js) |
| Marketing Relay | Same as Sales Relay for the OG Street Sharks and Events Team marketers' personal threads, posting to the Marketing COMM's Google Chat space | [Install](https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/marketing-relay.user.js) |
| MARS Relay | Same relay for the MARS GroupMe threads, posting to the MARS COMM's Google Chat space (the James Hardie, Moneypenny and website-lead emails come from apps-script/mars-email-relay.gs) | [Install](https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/mars-relay.user.js) |
| Owner & Phone Lookup | "OWNER LOOKUP" button next to the customer name on an AccuLynx job: finds the owner on onX Hunt and the phone numbers White Pages shows for that name and address, then posts them as a new comment | [Install](https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/owner-phone-lookup.user.js) |

## Rules for this page

This repository is public. Never put passwords, tokens, web app addresses, customer names, phone numbers or addresses in any script here.
