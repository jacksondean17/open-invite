# 💌 Open Invite

Party invites with no accounts, no app and no company in the middle. Make an event page, send one link, collect RSVPs.

**Try it: https://jacksondean17.github.io/open-invite/**

Open Invite is a decentralized, open source take on apps like Partiful. The whole thing is one static HTML file. There is no backend, no database and no sign-up. Event data is encrypted in the browser and stored on public [Nostr](https://github.com/nostr-protocol/nips) relays, which anyone can run and which are interchangeable.

## What you can do

- Create an event with a name, time, place, description, theme, emoji and optional cover image
- Share it as a link or a QR code
- Guests answer Going / Maybe / Can't go with a name, plus-ones and a note. No account needed
- See the guest list and a comment wall that update live
- Hosts can edit or cancel the event, post updates, remove guests, hide comments and cap the guest count
- Add the event to any calendar (`.ics` file or Google Calendar)
- Manage an event from a second device with a private host link

## How it works

```
 host's browser                     public Nostr relays                  guest's browser
┌───────────────┐   encrypted    ┌──────────────────────┐   encrypted   ┌───────────────┐
│ index.html    │ ─────────────► │ opaque blobs filed   │ ◄──────────── │ index.html    │
│ + host key    │ ◄───────────── │ under a random topic │ ────────────► │ + invite link │
└───────────────┘                └──────────────────────┘               └───────────────┘
        └──────── the invite link, sent however you like (text, chat, email) ───────┘
```

**The link is the invite.** A link looks like `https://…/#/e/<code>`. The code holds two things:

1. **The host's public key for this event.** A fresh key pair is made for every event. Only the matching secret key, which stays in the host's browser, can publish or change the event details. Guests' browsers reject details signed by anyone else.
2. **A random 128-bit secret** shared by everyone who has the link. The encryption key and the topic the data is filed under are both derived from it.

Everything after the `#` in a URL stays in the browser. It is never sent to the web server that hosts the page.

**Relays store ciphertext.** Details, cover image, RSVPs and comments are each encrypted with XChaCha20-Poly1305, signed, and published to several relays as Nostr events. A relay sees an opaque topic, throwaway public keys, timestamps and sizes. It cannot read the event or the guest list.

**Guests need nothing.** A guest's browser makes a key for them the first time they answer. Each event gets an unrelated key, so relays can't tell that the same person went to two parties.

**Data cleans itself up.** Every stored item carries an expiry 60 days after the event, which relays that support [NIP-40](https://github.com/nostr-protocol/nips/blob/master/40.md) honor by dropping it.

### What "decentralized" means here

| Piece | Who runs it | What if it disappears |
| --- | --- | --- |
| The app | Any static host. This repo deploys to GitHub Pages; your own server or IPFS should do equally well | Open any other copy. Links work with any copy of the app: swap the part before `#` |
| Storage | Five public relays by default, chosen per event | The event lives on the others. Each visitor's browser re-sends its own data to relays that lost it |
| Identity | Keys made in the browser | Nothing to lose. There are no accounts |

The minimum real dependency is **one reachable Nostr relay**. If you want to depend on nobody, run your own relay (for example [strfry](https://github.com/hoytech/strfry) or [nostr-rs-relay](https://github.com/scsibug/nostr-rs-relay)) and list it under *Advanced* when you create an event. The relay list travels inside the invite link.

## Privacy and limits

Things worth knowing before you rely on it:

- **Anyone with the link can see the event and guest list, RSVP and comment.** That is the same trust model as an unlisted link. A guest can forward it. The host can remove guests and hide comments, but removal is enforced by guests' apps, not by the relays.
- **Relay operators see metadata**: your IP address, when you connect, how much data an event has, and roughly how many people answered. They don't see content.
- **The host key lives in one browser.** Clearing site data loses the ability to edit the event. Use *Host on another device* on the event page to copy a private host link as a backup.
- **A guest who switches devices is a new guest.** They can answer again and the host can remove the stale answer.
- **No text messages, emails or push notifications.** Those need a server. Guests see updates when they open the link; the calendar export is the reminder.
- **The guest limit is a courtesy**, enforced by the app and not by cryptography.
- **Public relays are best-effort.** They are free services with their own rules and rate limits. Using several at once covers for any one of them, but nobody guarantees storage.
- **Cover images are small** (at most about 27 KB after compression) because relays cap message size.
- This code has not had an independent security review.

## Run it yourself

```sh
npm install
npm run dev        # local dev server
npm test           # unit tests
npm run test:live  # end-to-end check against the real default relays
npm run build      # writes dist/index.html, the entire app in one file
```

Put `dist/index.html` on any static host. It makes no requests except to the relays, so it should also run opened straight from disk, though that has not been tested. Forks deploy to GitHub Pages with the included workflow: enable Pages with "GitHub Actions" as the source.

`node scripts/probe-relays.mjs` tests a list of public relays for everything the app needs (accepting events from new keys, serving them back, replacing old versions, live updates). The default relay list in `src/lib/protocol.ts` comes from that survey. Relays change over time, so re-run it before changing the defaults.

## Protocol (v1)

Small enough to implement in an afternoon. The reference code is `src/lib/protocol.ts` and `src/lib/party.ts`.

**Link.** `#/e/<base64url(0x01 ‖ hostPubkey[32] ‖ secret[16])>`, optionally followed by `?r=<comma-separated relay URLs>` when the event doesn't use the default relays. A host link is `#/h/<base64url(0x01 ‖ hostSecretKey[32] ‖ secret[16])>`.

**Derived values.** With HKDF-SHA256, input key `secret`, salt `hostPubkey`:

- `topic` = 32 bytes, info `open-invite/v1/topic`, hex-encoded
- `key` = 32 bytes, info `open-invite/v1/key`
- a guest's signing key = HKDF-SHA256(device seed, salt `topic`, info `open-invite/v1/guest`)

**Events.** Every item is a Nostr event of kind `30078` (addressable, [NIP-78](https://github.com/nostr-protocol/nips/blob/master/78.md)) with tags `["d", <slot>]`, `["t", <topic>]` and `["expiration", <unix seconds>]`. The content is `base64(nonce[24] ‖ XChaCha20-Poly1305(key, nonce, aad = slot, JSON))`. Clients fetch everything with the filter `{"kinds":[30078],"#t":[topic]}`.

| Slot (`d` tag) | Signed by | JSON body |
| --- | --- | --- |
| `info` | host only | `title, start, end?, tz, location?, description?, hostName, theme, emoji, maxPlus, capacity?, cancelled?, blocked[], hiddenPosts[]` |
| `cover` | host only | `mime, data` (base64 image; empty `data` means no cover) |
| `rsvp` | anyone | `name, status` (`going` / `maybe` / `no`)`, plus, note?` |
| `post:<16 hex>` | anyone | `name, text, deleted?` |

Every body also has `"v": 1`. Times are wall-clock strings (`2026-12-31T21:00`) in the IANA zone `tz`.

**Rules for readers.** Check the signature. Ignore `info` and `cover` not signed by `hostPubkey`. For each (author, slot) keep only the newest event, lowest id winning ties. Drop RSVPs and posts from keys in `blocked`, and posts listed in `hiddenPosts` as `<pubkey>:<slot>`.

## License

MIT
