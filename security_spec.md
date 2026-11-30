# Zablon Chat Security Specification

## 1. Data Invariants

1. **Private Conversation Ownership**: A conversation document at `/conversations/{friendUid}` belongs strictly to the friend whose Firebase Auth UID equals `friendUid` and to Zablon (the owner/admin). Friends can never read, list, create, or update any other friend's conversation.
2. **Message Isolation**: Every message at `/conversations/{friendUid}/messages/{messageId}` can only be read or listed by the owning friend (`request.auth.uid == friendUid`) or by Zablon (admin).
3. **Role & Sender Integrity**: Friends can only create messages with `senderRole == "friend"` and `senderUid == request.auth.uid` inside their own conversation. Only Zablon (admin) can create messages with `senderRole == "admin"`.
4. **Atomic Sync**: Creating a message must atomically update the parent `/conversations/{friendUid}` document's `updatedAt` timestamp in the same batch (`getAfter(...).data.updatedAt == request.time`).
5. **Immutable Audit Fields & Server Timestamps**: `createdAt` and `friendUid` cannot be altered after creation. All `createdAt` and `updatedAt` timestamps must equal `request.time`.
6. **Verified Identity**: All reads and writes require a signed-in, email-verified Firebase Auth user (`request.auth != null && request.auth.token.email_verified == true`).

## 2. The "Dirty Dozen" Payloads

1. **Unauthenticated Conversation Read**: Anonymous/unauthenticated client attempts `GET /conversations/friend_abc`. Expected: `PERMISSION_DENIED`.
2. **Cross-Friend Conversation Read**: Friend A (`uid_A`) attempts `GET /conversations/uid_B`. Expected: `PERMISSION_DENIED`.
3. **Friend Listing All Conversations**: Friend A (`uid_A`) attempts `LIST /conversations`. Expected: `PERMISSION_DENIED`.
4. **Cross-Friend Message List**: Friend A (`uid_A`) attempts `LIST /conversations/uid_B/messages`. Expected: `PERMISSION_DENIED`.
5. **Role Spoofing on Message Create**: Friend A (`uid_A`) creates a message in `/conversations/uid_A/messages/m1` with `senderRole: "admin"`. Expected: `PERMISSION_DENIED`.
6. **Sender UID Spoofing**: Friend A (`uid_A`) creates a message in `/conversations/uid_A/messages/m1` with `senderUid: "uid_B"`. Expected: `PERMISSION_DENIED`.
7. **Shadow Field Injection ("Ghost Field")**: Friend A creates `/conversations/uid_A` with extra field `isAdmin: true`. Expected: `PERMISSION_DENIED`.
8. **Backdated Timestamp Tampering**: Friend A creates a message with a client-forged `createdAt` timestamp not equal to `request.time`. Expected: `PERMISSION_DENIED`.
9. **Oversized Message Text (Denial of Wallet)**: Friend A creates a message with `text` longer than 2000 characters. Expected: `PERMISSION_DENIED`.
10. **Invalid Path ID Poisoning**: Attacker attempts `GET /conversations/../../invalid$id` with characters outside `^[a-zA-Z0-9_\-]+$`. Expected: `PERMISSION_DENIED`.
11. **Non-Atomic Orphaned Message**: Friend A creates a message without updating parent conversation `updatedAt == request.time` in the same batch. Expected: `PERMISSION_DENIED`.
12. **Self-Assigned Admin Privilege Escalation**: Friend A attempts `CREATE /admins/uid_A`. Expected: `PERMISSION_DENIED`.
