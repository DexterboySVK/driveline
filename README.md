# 🚗 DriveLine — Automotive Sales Outreach Tool

AI-powered SMS outreach that automatically texts your leads, handles replies, and alerts you when someone asks if they're talking to an AI.

---

## What You'll Need (all free or cheap)

| Service | Cost | What it's for |
|---|---|---|
| **Railway** | Free tier | Hosts your server |
| **Twilio** | ~$1/mo + $0.008/text | Sends & receives SMS |
| **Anthropic** | ~$3–5/mo for 50 leads/day | AI message writing |
| **GitHub** | Free | Stores your code |

Total cost: roughly **$5–8/month** for 50 texts/day.

---

## Step 1 — Get a Twilio Number (~10 mins)

1. Go to **twilio.com** and sign up for free
2. After signup, you'll see your **Account SID** and **Auth Token** on the dashboard — copy both
3. Go to **Phone Numbers → Manage → Buy a Number**
4. Search for a local area code, buy one ($1/month)
5. Save your new Twilio phone number (e.g. +12025551234)

---

## Step 2 — Deploy to Railway (~10 mins)

1. Go to **github.com** and create a free account if you don't have one
2. Create a new repository called `driveline`
3. Upload all the files from this folder to the repository
4. Go to **railway.app** and sign up with your GitHub account
5. Click **"New Project" → "Deploy from GitHub repo"**
6. Select your `driveline` repository
7. Railway will detect Node.js and start building

---

## Step 3 — Set Environment Variables in Railway

In your Railway project, click **Variables** and add these one by one:

```
TWILIO_ACCOUNT_SID      = ACxxxxxxxxxxxxxxxx  (from Twilio dashboard)
TWILIO_AUTH_TOKEN       = your_auth_token     (from Twilio dashboard)
TWILIO_PHONE_NUMBER     = +12025551234        (your Twilio number)
ANTHROPIC_API_KEY       = sk-ant-xxxx         (from console.anthropic.com)
ALERT_PHONE_NUMBER      = +15559876543        (YOUR personal cell number)
DEALERSHIP_NAME         = Prestige Motors     (your dealership)
SALESPERSON_NAME        = Alex Rivera         (your name)
CUSTOM_OPENER           =                     (optional promotion text)
APP_SECRET              = make_this_something_random_like_blueCar$92!
PORT                    = 3000
```

After adding variables, Railway will automatically redeploy.

---

## Step 4 — Connect Twilio Webhook

This tells Twilio to send incoming texts to your server.

1. In Twilio, go to **Phone Numbers → Manage → Active Numbers**
2. Click your number
3. Under **Messaging → "A message comes in"**:
   - Set type to **Webhook**
   - Enter your Railway URL + `/webhook/sms`
   - Example: `https://driveline-production.railway.app/webhook/sms`
   - Method: **HTTP POST**
4. Save

---

## Step 5 — Open the App on Your Phone

1. Get your Railway URL (shown in Railway dashboard, looks like `https://driveline-xxx.railway.app`)
2. Open Chrome on your Android phone
3. Go to: `https://your-railway-url.railway.app`
4. Enter your Railway URL and your APP_SECRET to log in
5. Tap the Chrome menu (3 dots) → **"Add to Home Screen"**

Now it works like a native app on your phone! 📱

---

## Daily Workflow

1. Open DriveLine on your phone
2. **Upload tab** → paste or upload today's CSV list (Name, Phone)
3. **Outreach tab** → tap **Generate** (AI writes personalized messages)
4. Tap **Send All** → Twilio sends all 50 texts automatically
5. Walk away — replies come in automatically, AI responds to them
6. If someone asks "are you an AI?" → you get a text alert immediately, take over in the app
7. **Booked tab** → track all appointments

---

## CSV Format

Your list should look like this:

```
Name,Phone
John Smith,5551234567
Sarah Jones,5559876543
Mike Johnson,5554445555
```

Phone numbers can be in any format — the app cleans them up.

---

## Troubleshooting

**"Connection failed"** — Double-check your Railway URL has no trailing slash and your APP_SECRET matches exactly

**Texts not sending** — Verify TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in Railway variables

**Replies not showing** — Make sure the Twilio webhook URL is set correctly in Twilio console

**"API error"** — Check your ANTHROPIC_API_KEY is valid at console.anthropic.com

---

## File Structure

```
driveline/
├── server.js          ← Main backend (Node.js + Express)
├── package.json       ← Dependencies
├── .env.example       ← Environment variable template
├── data.json          ← Auto-created, stores contacts & conversations
├── public/
│   └── index.html     ← The mobile web app
└── README.md          ← This file
```
