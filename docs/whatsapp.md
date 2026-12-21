# WhatsApp (#16)

Tickets go out on WhatsApp from the committee's own number through Meta's WhatsApp Cloud API, beside the email. The code is live before Meta is: until the keys below are set, every Ticket's message waits in the outbox, and the backlog sends once they are.

How it works:

- Every Ticket with a phone gets one message: the Guest `ticket_ready`, a Plus-One `plus_one_ticket_ready`, which names the Guest who added them. Both carry a "View your ticket" button to the Ticket.
- The minute job sends up to five a minute, at most 240 in any 24 hours (Meta allows 250 different people a day until the business is verified, then 2,000; raise `WHATSAPP_DAILY_LIMIT` in `src/lib/outbox/whatsapp.ts` then).
- If Meta says a template is not approved, paused or disabled, or the account cannot pay or send, every waiting message waits an hour and tries again; nothing is lost.
- A swapped Plus-One or Guest, or a new phone number, gets a fresh message; a corrected name does not. A cancelled Registration's messages are dropped.
- Delivery receipts show on each sale page under "Official WhatsApp message": Queued, Sent, Delivered, Read or Not delivered.
- Anyone who writes to the number gets one automatic reply naming the help contact set in Admin > Settings > WhatsApp replies, or the help email until it is set. Meta charges for replies after the first 1,000 a month.

## The templates

Create each in WhatsApp Manager > Message templates, on the account the number belongs to (a test account and the real one each need their own copies).

- **Category:** Utility. **Language:** English (`en`, not English (US)). **Type of variable:** Name.
- **Button:** Call to action > Visit website, text "View your ticket", URL type Dynamic, URL `https://fitafricafest.com/t/{{ticket_code}}`, sample `ABCDEFGHIJKLMNOPQRSTUVWX23`.
- No header and no footer, and nothing promotional: a template that reads like an ad is approved as Marketing, which costs several times as much.

`ticket_ready`, sample `first_name` Chiamaka:

> Hi {{first_name}}, your Fit Africa Fest ticket is ready. Show the QR code on your ticket at the gate on Saturday 5 December.

`plus_one_ticket_ready`, samples `first_name` Tunde and `guest_name` Chiamaka Obi:

> Hi {{first_name}}, {{guest_name}} has added you as their Plus-One for Fit Africa Fest. Show the QR code on your ticket at the gate on Saturday 5 December.

`sweat_pass_ready`, sample `first_name` Bisi, with the button text "View your pass" instead (sent once Sweat Passes ship):

> Hi {{first_name}}, your free Fit Africa Fest Sweat Pass (Morning Aerobics) is ready. Show the QR code on your pass at the gate on Saturday 5 December. It gets you into Morning Aerobics, not the after party.

None of the three names the venue or a time, which can still move, so a change of plans never sends them back for approval.

Approval usually takes minutes and at most a day.

## 1. Try it on staging with Meta's test number

No SIM, card or verified business is needed for this.

1. At business.facebook.com, create the Business Portfolio "Fit Africa Fest" with your own Facebook login, and add a second committee member as an admin. Meta's developer site needs a Facebook account (or a managed Meta account), not an Instagram login, and asks for two-factor authentication.
2. At developers.facebook.com, create an app of type Business, attached to that portfolio, and add the WhatsApp product. WhatsApp > API Setup then shows a test number, its **Phone number ID** (a long number Meta gives the phone number, not the phone number itself), and a temporary access token (valid 24 hours).
3. On the same page, add your own WhatsApp number as a recipient (a test number can only message up to five numbers you list there).
4. Create the three templates on the test account (above).
5. Set the staging secrets yourself (the values are Meta's, so they never pass through anyone else):

   ```sh
   npx wrangler secret put WHATSAPP_TOKEN --env staging            # the temporary token
   npx wrangler secret put WHATSAPP_PHONE_NUMBER_ID --env staging  # the test number's id
   npx wrangler secret put WHATSAPP_APP_SECRET --env staging       # App settings > Basic > App secret
   npx wrangler secret put WHATSAPP_VERIFY_TOKEN --env staging     # any long random string
   ```

6. In the app, WhatsApp > Configuration > Webhook: callback URL `https://fit-africa-fest-staging.fit-africa-fest.workers.dev/api/whatsapp/webhook`, the same verify token, then subscribe to the `messages` field.
7. On staging, record an Assisted Sale with your own number. Within a minute the message arrives; the sale page shows Sent, then Delivered and Read. The button opens `fitafricafest.com`, where a staging Ticket code is not found: that is expected.
8. Reply to the message: one automatic reply arrives, and a second message gets none.

If the message does not arrive, the Worker log line `[outbox] whatsapp {...}` and the sale page say why: "Waiting for Meta to approve the message" means a template is missing or not approved in English.

## 2. Production, once the SIM and a card are in hand

1. Keep the SIM out of the WhatsApp and WhatsApp Business apps: a number registered there must be deleted from the app before the Cloud API accepts it. It only needs to receive one SMS or call.
2. WhatsApp Manager > Phone numbers > Add phone number: display name "Fit Africa Fest" (Meta reviews it), category Event planning, then the SMS code. Set the profile picture from `brand/` (the WhatsApp picture).
3. Business settings > Billing: add the committee's card.
4. Create the three templates on this account and wait for all three to show Active.
5. Business settings > Users > System users: add one with the Admin role, assign it the app and the WhatsApp account with full control, then Generate token with `whatsapp_business_messaging` and `whatsapp_business_management`, never expiring.
6. Set the production secrets the same way, without `--env staging`: the System User token, the real number's Phone number ID, the app secret and a new verify token.
7. Point the app's webhook at `https://fitafricafest.com/api/whatsapp/webhook` with the production verify token. One app has one webhook URL, so staging stops receiving receipts from here on. Real people's messages reach the webhook only once the app is Live (App Mode), which asks for the privacy policy URL `https://fitafricafest.com/terms#privacy`.
8. In Admin > Settings > WhatsApp replies, set the help contact's name and number.
9. Delivery drill: an Assisted Sale to an MTN, an Airtel, a Glo and a 9mobile number, each showing Delivered on its sale page.

Business verification (company documents in Business settings > Security Centre) can come later; it lifts the limit from 250 to 2,000 people a day.
