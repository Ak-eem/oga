================================================================
  OGA — your personal WhatsApp bot (Baileys edition)
================================================================

Oga don land. A WhatsApp bot with 180+ commands that grows to hundreds,
plus a local DASHBOARD that is your remote window into every linked
number: see the accounts, read their chats, and reply from the browser.

Built on Baileys — talks WhatsApp's protocol directly, NO browser, so it
is light and can run 24/7 on a cheap server or even Termux on a phone.

----------------------------------------------------------------
  FIRST-TIME SETUP (once)
----------------------------------------------------------------
1. Install the packages. Open a terminal in this folder and run:
      npm install

2. Make your settings file:
      - Copy  .env.example  to a new file called  .env
      - Set OWNER_NUMBER to your number, digits only, with country code.
        Example for Nigeria: 2348012345678

3. Try it WITHOUT WhatsApp first (safe, no risk to any number):
      double-click "Test console.cmd"
   Then type:  .menu    .ping    .calc 2+2    .joke
   Type /group to pretend you're in a group, /member to drop admin.

----------------------------------------------------------------
  LINKING A NUMBER (two easy ways, no QR scan needed)
----------------------------------------------------------------
A) By pairing code, remotely (best when the phone is elsewhere):
      double-click "Link by number.cmd", type the number.
   It prints an 8-character code. On THAT phone:
      WhatsApp -> Linked devices -> Link a device ->
      "Link with phone number instead" -> type the code.

B) From the dashboard:
      Start the bot, open the dashboard, use "+ Link a number".
   The pairing code appears right on the page.

Once linked, the session is saved in  auth\<id>\  and you never link
again — the bot reconnects on its own.

----------------------------------------------------------------
  RUNNING IT
----------------------------------------------------------------
      double-click "Start bot.cmd"      (starts the bot + dashboard)
      double-click "Open dashboard.cmd" (opens http://localhost:4545)

THE DASHBOARD (your remote window):
  - Left column: every linked account, with name, number, picture and a
    green/red connected dot.
  - Click an account -> its recent chats load in the middle column.
  - Click a chat -> the conversation opens on the right; type to reply
    AS that number. Everything goes through the bot's own session, so
    there is no second WhatsApp Web window to open — this page IS it.
  - "+ Link a number" adds another of your numbers by pairing code.

----------------------------------------------------------------
  HOW COMMANDS WORK
----------------------------------------------------------------
- Every command starts with a dot:  .menu  .sticker  .play
- .menu lists everything. .help <command> explains one.
- Change the dot with  .setprefix !

WHO THE BOT ANSWERS (important for a main number):
- Default "open" mode: it answers ANYONE, in any chat. Owner commands stay
  locked to you. More fun, but more ban risk.
- .mode allowlist -> you anywhere, plus groups where you send  .bot on
                     Strangers are ignored. Safest for a main number.
- .mode private   -> only you
- The default is "mode" in config.js. Whatever you set with .mode wins.

SHARING OWNER ACCESS:
- .sudo add @user  -> permanent, until you send  .sudo del @user
- .auth <key>      -> temporary (24 hours), for anyone who has the
                     OVERRIDE_KEY from your .env. Works only in a private
                     chat with the bot, and the bot messages you each time.
                     Off unless you set a key. AUTH_HOURS changes the time.
- .sudo list shows both kinds. .sudo del ends either one.

----------------------------------------------------------------
  THE SPECIAL ONES
----------------------------------------------------------------
.vv   - reply to a view-once photo/video/voice and the bot re-sends it.
        (Baileys handles view-once far better than the old browser bot.)

.ghost on / .ghost off
      - While ON: the bot never sends blue ticks, never shows "typing...",
        and never shows itself as "online".
      - The single grey "delivered" tick is sent by the PHONE the instant
        a message arrives — nothing can stop that one. To also hide your
        read receipts and last-seen, use WhatsApp -> Settings -> Privacy.

----------------------------------------------------------------
  ADD YOUR OWN COMMAND (it scales to hundreds)
----------------------------------------------------------------
Drop a file in  src/commands/<category>/  like this:

    module.exports = {
      name: 'hello',
      category: 'fun',
      desc: 'Say hello',
      async run(ctx) { return ctx.reply('Hello ' + ctx.senderName); }
    };

Restart the bot and .hello works. .menu picks it up automatically.
A file can also export an array of several commands. Commands never
touch Baileys directly — only ctx.reply / ctx.sendFile / etc. — so they
stay portable.

----------------------------------------------------------------
  STAYING UN-BANNED
----------------------------------------------------------------
- This is unofficial. WhatsApp can ban numbers that act like bots.
- .broadcast messages all your chats, one at a time with gaps. It asks you
  to confirm first. Mass-sending is the #1 way to get banned, so only use
  it for people who expect to hear from you.
- Sending is rate-limited on purpose. Don't remove those limits.
- A spare SIM is safer than a main line. Your call.

----------------------------------------------------------------
  GOING 24/7
----------------------------------------------------------------
Because Baileys needs no browser, the same code runs on a small VPS or
on Termux on an Android phone. Copy the folder, run npm install, link
once, and keep it running (pm2 / screen). Ask and we'll set it up.

Your logins live in  auth\  — keep that folder private. It, your .env
and downloads are all git-ignored and never committed.
