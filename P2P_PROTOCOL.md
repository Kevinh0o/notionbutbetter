# P2P protocol 4

Hyperswarm supplies discovery and Noise-encrypted direct streams. The topic is SHA-256 of the UTF-8 string `nbb-secure-discovery-v4:` followed by the 64-character hexadecimal project ID. Owners generate the project ID using the OS RNG. Older versions use separate discovery topics. Existing encrypted projects retain their local data and device membership when the owner opens them in protocol 4. Previously issued invites require replacement.

## Application authentication

1. Exchange a HELLO carrying version, project ID, Ed25519 public device ID and a fresh 256-bit nonce.
2. Each device signs a versioned and domain-separated tuple containing the Noise handshake hash, its own HELLO and the other HELLO. Reversing the order produces the other device's proof. Each recipient verifies the corresponding Ed25519 signature. Proofs from another connection are invalid.
3. An invitee presents an owner-signed ticket to the proven pinned owner. The owner persists a pending request tied to that device identity. Approval consumes the ticket and writes a new signed roster in the same commit. Declining or revoking a ticket makes it unavailable. Pending requests receive no project data.
4. A member sends a fresh random AUTH challenge directly to the proven owner. The owner replies over that Noise session with the matching challenge and current signed roster. The recipient validates the response against the outstanding challenge, accepts only the current or a higher revision, and uses a monotonic deadline measured from when it sent the challenge. An owner may push a higher roster to already authorized connections without extending their deadlines.
5. Both sides must send and receive READY for currently authorized device identities before exchanging private data. A higher roster disconnects removed peers. Active members can sync with other authorized members until their local authorization runs out.

A challenge response must arrive within 20 seconds. A member may use it for up to ten minutes from the time it sent the challenge and starts asking for renewal at five minutes remaining. An app restart or project reopen requires a fresh challenge to the owner. Peers unaware of a removal can use their earlier authorization until its local deadline. Wall-clock offsets do not affect invites or this deadline.

## Frames and limits

Each frame is an unsigned big-endian 32-bit length covering one type byte and its payload. The maximum frame length is 256 KiB. Fixed type IDs are defined in `desktop/wire.js`.

| Group | Messages | Meaning |
| --- | --- | --- |
| Auth | HELLO, PROOF, INVITE, ADMISSION, AUTH, ROSTER, READY | Identity proof, admission request and decision, membership authorization |
| Sync | DIRTY, VECTOR, UPDATE, ACK | Revision advertised, state vector requested, chunked Yjs difference, acknowledgement by matching transfer ID |
| Presence | PRESENCE | Device-bound display name, color and current page |
| Attachments | WANT, CHUNK, ERROR | Request at a specific offset, return one authenticated stream chunk or report it missing |

The local service admits up to eight application connections and configures four parallel Hyperswarm connection attempts. Per-connection inbound rate limits are 48 MiB and 1,200 frames per ten-second window. The outgoing queue caps at 18 MiB and observes stream backpressure. Authentication, partial frame and stalled sync timeouts are 20, 15 and 60 seconds respectively. Up to 128 KiB are reserved for a state vector and 16 MiB for an assembled Yjs delta or local document. Each transfer uses 64 KiB chunks with a 32-byte transfer ID or blob hash, a 32-bit offset and a 32-bit total size. The receiver validates message type, length, state, ordering and membership before consuming a frame. A valid Noise connection by itself receives no private application payload.

A peer acknowledges an update only after bounded Yjs staging and local snapshot commit. A status of confirmed refers to the current local revision acknowledged by at least one connected authorized replica after each connected peer has sent its initial state, with no document transfer in progress. It does not guarantee every authorized device is caught up. An offline device retains its last local commit and obtains missing updates on reconnect. A peer controlled by an attacker can misreport its own storage state.

Attachment chunks are requested by SHA-256 and offset, are restricted to references present in the project, and are independently stored authenticated at rest. The final hash and length are verified before a blob is made available. An interrupted download starts at the last complete record. A backup requires all referenced blobs to be present.
