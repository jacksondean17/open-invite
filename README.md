# 💌 Open Invite

Party invites with no accounts, no app and no company in the middle. Make an event page, send one link, collect RSVPs, and keep track of the people you party with, without a platform holding any of it.

**Try it: https://jacksondean.space/open-invite/**

Open Invite is a decentralized, open source take on apps like Partiful. The whole thing is one static HTML file. There is no backend, no database and no sign-up. Event data is encrypted in the browser and stored on public [Nostr](https://github.com/nostr-protocol/nips) relays, which anyone can run and which are interchangeable.

## What you can do

- Create an event with a name, time, place, description, theme, emoji and optional cover image
- Share it as a link or a QR code
- Guests answer Going / Maybe / Can't go with a name, plus-ones and a note. No account needed
- See the guest list and a comment wall that update live
- Hosts can edit or cancel the event, post updates, remove guests, hide comments and cap the guest count
- Add the event to any calendar (`.ics` file or Google Calendar)
- Manage an event from a second device with a private host link
- See who you know on every invite: "You've partied with Ann, Bo and 3 others"
- Keep a list of the people you've partied with, built in your own browser
- Invite those people to your next event in a couple of taps. The invite lands in their Open Invite inbox
- Carry your identity, events and people to another device with a personal link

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

**Friends can still recognise you.** Each browser also holds one lasting key pair, your identity. An RSVP carries, inside its encrypted body, a proof that ties the throwaway key used at that party to your identity. Relays never see it. People holding the invite link do, so they see the same you at every party you share. That is what the social features are built on:

- Your browser keeps a list of people from the guest lists of events you were part of (hosting, going or maybe). No server computes or stores it.
- An invite to someone you know is encrypted to their identity and left in their inbox on the relays. It is signed with a one-time key, so relays can't tell who sent it; the sender's identity is proven inside. Invites from people you haven't partied with are tucked behind a link.
- Your own list of events and people is saved to the relays encrypted to yourself. Opening your personal link on another device brings it all back.

Untick "Let friends recognise me at other parties" when you answer to be a one-off guest instead.

**Data cleans itself up.** Every stored item carries an expiry 60 days after the event, which relays that support [NIP-40](https://github.com/nostr-protocol/nips/blob/master/40.md) honor by dropping it.

### What "decentralized" means here

| Piece | Who runs it | What if it disappears |
| --- | --- | --- |
| The app | Any static host. This repo deploys to GitHub Pages; your own server or IPFS should do equally well | Open any other copy. Links work with any copy of the app: swap the part before `#` |
| Storage | Five public relays by default, chosen per event | The event lives on the others. Each visitor's browser re-sends its own data to relays that lost it |
| Identity and friend list | A key made in your browser. No accounts | Save your personal link. With it, any copy of the app on any device restores your events and people from the relays |

The minimum real dependency is **one reachable Nostr relay**. If you want to depend on nobody, run your own relay (for example [strfry](https://github.com/hoytech/strfry) or [nostr-rs-relay](https://github.com/scsibug/nostr-rs-relay)) and list it under *Advanced* when you create an event. The relay list travels inside the invite link.

## Privacy and limits

Things worth knowing before you rely on it:

- **Anyone with the link can see the event and guest list, RSVP and comment.** That is the same trust model as an unlisted link. A guest can forward it. The host can remove guests and hide comments, but removal is enforced by guests' apps, not by the relays.
- **Relay operators see metadata**: your IP address, when you connect, how much data an event has, and roughly how many people answered. They don't see content.
- **The host key lives in one browser.** Clearing site data loses the ability to edit the event. Use *Host on another device* on the event page to copy a private host link as a backup.
- **Being recognisable is a trade.** By default, everyone holding an invite link can tell you are the same person they met at another party. That is what makes the people list work. Untick the box when you answer if you don't want it for an event.
- **Your identity lives in the browser.** Save your personal link (the 👤 button on the home page). Without it, clearing site data or switching devices makes you a new person, and your people list starts over. Anyone who gets that link becomes you.
- **Your inbox leaks a count.** Someone who knows your identity key (anyone you've partied with) could count the invites arriving for you, though not read them or see who sent them. Inboxes and backups always use the default relays, since a sender has to know where to leave an invite.
- **No text messages, emails or push notifications.** Those need a server. Guests see updates when they open the link, invites to people you know appear the next time they open the app, and the calendar export is the reminder. There is no phone-number or contact matching either: your people list only grows from parties you actually share.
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

Small enough to implement in an afternoon. The reference code is `src/lib/protocol.ts`, `src/lib/party.ts` and `src/lib/identity.ts`.

**Link.** `#/e/<base64url(0x01 ‖ hostPubkey[32] ‖ secret[16])>`, optionally followed by `?r=<comma-separated relay URLs>` when the event doesn't use the default relays. A host link is `#/h/<base64url(0x01 ‖ hostSecretKey[32] ‖ secret[16])>`.

**Derived values.** With HKDF-SHA256, input key `secret`, salt `hostPubkey`:

- `topic` = 32 bytes, info `open-invite/v1/topic`, hex-encoded
- `key` = 32 bytes, info `open-invite/v1/key`
- a guest's signing key = HKDF-SHA256(device seed, salt `topic`, info `open-invite/v1/guest`)

**Events.** Every item is a Nostr event of kind `30078` (addressable, [NIP-78](https://github.com/nostr-protocol/nips/blob/master/78.md)) with tags `["d", <slot>]`, `["t", <topic>]` and `["expiration", <unix seconds>]`. The content is `base64(nonce[24] ‖ XChaCha20-Poly1305(key, nonce, aad = slot, JSON))`. Clients fetch everything with the filter `{"kinds":[30078],"#t":[topic]}`.

| Slot (`d` tag) | Signed by | JSON body |
| --- | --- | --- |
| `info` | host only | `title, start, end?, tz, location?, description?, hostName, theme, emoji, maxPlus, capacity?, cancelled?, passOn, hostId?, blocked[], hiddenPosts[]` |
| `cover` | host only | `mime, data` (base64 image; empty `data` means no cover) |
| `rsvp` | anyone | `name, status` (`going` / `maybe` / `no`)`, plus, note?, id?` |
| `post:<16 hex>` | anyone | `name, text, deleted?` |

Every body also has `"v": 1`. Times are wall-clock strings (`2026-12-31T21:00`) in the IANA zone `tz`.

**Rules for readers.** Check the signature. Ignore `info` and `cover` not signed by `hostPubkey`. For each (author, slot) keep only the newest event, lowest id winning ties. Drop RSVPs and posts from keys in `blocked`, and posts listed in `hiddenPosts` as `<pubkey>:<slot>`.

**Identity.** One 32-byte seed per person. With HKDF-SHA256 over the seed (no salt): the identity key (info `open-invite/v1/identity`), a backup signing key (`…/backup-signer`) and a backup encryption key (`…/backup-key`). The personal link is `#/i/<base64url(0x01 ‖ seed[32])>`.

- **Recognition proof** (`id` in an RSVP, `hostId` in `info`): `{pub, sig}` where `sig` is a BIP-340 signature by the identity key over `SHA256("open-invite/v1/link:<topic>:<pubkey of the event that carries it>")`. Readers drop a proof that doesn't verify, so it can't be replayed under another key or at another party. A post takes the identity of its author's RSVP.
- **Inbox invite**: a kind `30078` event signed by a one-time key `w`, tagged `["t", hex(SHA256("open-invite/v1/inbox" ‖ recipientPub))]`. The content is sealed as above with key = HKDF-SHA256(ECDH(w, recipientPub).x, salt `open-invite/v1/inbox-key`, info `wPub`). The body is `hash` (the guest link fragment; host links are refused), `title, emoji, start, tz, hostName, name` and `from: {pub, sig}`, a signature by the sender's identity over `SHA256("open-invite/v1/invite:<recipientPub>:<hash>")`.
- **Backup**: one kind `30078` event with `d` = `book`, signed by the backup signing key and sealed with the backup key. The body lists the person's events (link fragment, host key if any, title), removed topics, and their people.

## License

MIT
