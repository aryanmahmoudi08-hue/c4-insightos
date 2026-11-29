# Twilio dialer + Sendblue texting — setup

Both integrations are built and deployed dark. Nothing works until the steps
below are done, and the Integrations page (**Calling & texting**) shows exactly
what is still missing. Its **Test connection** button makes a real API call to
each provider, so a green result means the keys work. Credentials only go in
Vercel environment variables, never in chat, the database or the code.

---

## Twilio — calling leads from the browser

### 1. Account and number
1. Sign up at twilio.com and upgrade to a paid account (trial accounts can only
   call numbers you verify, and play a trial message on every call).
2. **Phone Numbers → Buy a number** with Voice capability, ideally a local area
   code your leads recognise.
3. For US calling at volume, register the number for **SHAKEN/STIR / Trust Hub
   (Business Profile)** so calls aren't labelled "Spam Likely".

### 2. API key (signs the browser's calling token)
**Account → API keys & tokens → Create API key**, type **Standard**.
Save the **SID** (starts `SK`) and the **Secret** (shown once).

### 3. TwiML App (tells Twilio where browser calls go)
**Voice → TwiML Apps → Create**. Name it "AscendOS dialer".
**Voice Request URL** = the URL shown on Integrations → Calling & texting
(`https://<your app>/api/public/twilio-dialer/connect`), method **HTTP POST**.
Save, and copy its **SID** (starts `AP`).

### 4. Vercel environment variables (Production)
| Name | Value |
|---|---|
| `TWILIO_ACCOUNT_SID` | Account SID (`AC…`), from the Twilio console home |
| `TWILIO_AUTH_TOKEN` | Auth Token, from the console home |
| `TWILIO_API_KEY_SID` | API key SID (`SK…`) |
| `TWILIO_API_KEY_SECRET` | API key secret |
| `TWILIO_TWIML_APP_SID` | TwiML App SID (`AP…`) |
| `TWILIO_WEBHOOK_BASE_URL` | `https://ascendos-app.vercel.app` (no trailing slash) |

Redeploy after adding them.

### 5. In AscendOS
Integrations → Calling & texting → Twilio: **Test connection** (checks the keys
and that the TwiML App points at AscendOS), then **Add** your Twilio number.
Adding checks the number really belongs to your Twilio account.

### Using it
Open any lead → **Call** next to their phone. The browser asks for microphone
access the first time. The lead hears "This call may be recorded…" before
being connected (Settings → Calling & texting can turn recording off). After
hanging up, pick an outcome. The call, outcome, notes, duration and recording
are on the lead's **Calls & texts** tab, and each dial counts as a dial
attempt in the speed-to-lead numbers.

---

## Sendblue — texts, replies and blasts

### 1. Account and line
Sign up at sendblue.com and get a **dedicated line** (the free shared line
needs every contact verified first, so it can't run blasts).

### 2. API keys
Dashboard → **API keys** (or `sendblue show-keys`): the **API key ID** and the
**API secret**.

### 3. Vercel environment variables (Production)
| Name | Value |
|---|---|
| `SENDBLUE_API_KEY_ID` | API key ID |
| `SENDBLUE_API_SECRET` | API secret |
| `SENDBLUE_WEBHOOK_SECRET` | Any long random string you make up (e.g. 40 random letters and digits). It becomes part of the webhook URL, and requests without it are rejected. |

Redeploy.

### 4. Webhook (so replies reach AscendOS)
Integrations → Calling & texting → Sendblue shows the **Receive** URL (admins
only, because it contains the secret). In Sendblue: **Developer → Webhooks →
Receive → add** that URL.

### 5. In AscendOS
**Test connection**, then **Add** your Sendblue line number.

### Using it
**SMS Blasts** (Sales in the sidebar) → **New blast**: write the message, pick
leads by status, CRM stage, source and date, check the count, and send.

- **Pacing.** Sendblue limits how many people a line can text for the first
  time: 15 an hour and 50 a day on its standard plan. Blasts follow those
  limits (Settings → Calling & texting), so 500 leads takes about 10 sending
  days per line. If Sendblue raises your limits, raise the settings to match.
- **Hours.** Blasts only send between the hours set there, in the business
  timezone (9 AM–8 PM by default).
- **First-message rules.** Until someone has replied, Sendblue declines
  messages with links, phone numbers or emails, or over 300 characters. The
  composer checks this before you can send. Ask for a reply first, then send
  the link once they've replied.
- **Opt-outs.** Anyone replying STOP (or UNSUBSCRIBE, CANCEL, END, QUIT) is
  never texted again and is removed from any blast still sending. START
  reverses it.
- Replies show on the lead's **Calls & texts** tab.

---

## What runs where

| Piece | Path |
|---|---|
| Browser token, start call, outcome, recording links | `src/lib/comms/dialer.*` |
| Twilio dialer callbacks (connect, notice, status, recording) | `/api/public/twilio-dialer/$event` |
| Recording playback (10-minute signed links) | `/api/public/call-recording/$id` |
| Sendblue receive + delivery status | `/api/public/sendblue/$event?token=…` |
| Blast queue | `src/lib/comms/sms-blasts.server.ts`, run every minute by the scheduler |
| Rules (opt-out words, first-message rules, pacing, hours) | `src/lib/comms/sms-rules.ts` |
