/**
 * Security test specification for Zablon Chat Firestore rules.
 *
 * Run against the Firebase Emulator Suite (`firebase emulators:exec --only firestore ...`)
 * when testing locally with `@firebase/rules-unit-testing`.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  actor: 'unauthenticated' | 'friendA' | 'friendB' | 'spoofedAdmin';
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated conversation read',
    actor: 'unauthenticated',
    operation: 'get',
    path: 'conversations/friendA',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Cross-friend conversation read',
    actor: 'friendA',
    operation: 'get',
    path: 'conversations/friendB',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Friend listing all conversations',
    actor: 'friendA',
    operation: 'list',
    path: 'conversations',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Cross-friend message list',
    actor: 'friendA',
    operation: 'list',
    path: 'conversations/friendB/messages',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Role spoofing on message create',
    actor: 'friendA',
    operation: 'create',
    path: 'conversations/friendA/messages/msg1',
    payload: {
      friendUid: 'friendA',
      senderUid: 'friendA',
      senderName: 'Friend A',
      senderRole: 'admin',
      text: 'Pretending to be Zablon',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Sender UID spoofing',
    actor: 'friendA',
    operation: 'create',
    path: 'conversations/friendA/messages/msg2',
    payload: {
      friendUid: 'friendA',
      senderUid: 'friendB',
      senderName: 'Friend B',
      senderRole: 'friend',
      text: 'Impersonating Friend B',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Shadow field injection on conversation create',
    actor: 'friendA',
    operation: 'create',
    path: 'conversations/friendA',
    payload: {
      friendUid: 'friendA',
      friendName: 'Friend A',
      lastMessageText: '',
      lastMessageSender: 'none',
      isAdmin: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Backdated timestamp tampering',
    actor: 'friendA',
    operation: 'create',
    path: 'conversations/friendA/messages/msg3',
    payload: {
      friendUid: 'friendA',
      senderUid: 'friendA',
      senderName: 'Friend A',
      senderRole: 'friend',
      text: 'Forged time',
      createdAt: '2020-01-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Oversized message text (Denial of Wallet)',
    actor: 'friendA',
    operation: 'create',
    path: 'conversations/friendA/messages/msg4',
    payload: {
      friendUid: 'friendA',
      senderUid: 'friendA',
      senderName: 'Friend A',
      senderRole: 'friend',
      text: 'x'.repeat(2001),
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Invalid path ID poisoning',
    actor: 'friendA',
    operation: 'get',
    path: 'conversations/invalid$id!',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Non-atomic orphaned message without parent updatedAt batch',
    actor: 'friendA',
    operation: 'create',
    path: 'conversations/friendA/messages/msg5',
    payload: {
      friendUid: 'friendA',
      senderUid: 'friendA',
      senderName: 'Friend A',
      senderRole: 'friend',
      text: 'Missing batch parent update',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Self-assigned admin privilege escalation',
    actor: 'friendA',
    operation: 'create',
    path: 'admins/friendA',
    payload: {
      uid: 'friendA',
      email: 'friendA@example.com',
    },
    expected: 'PERMISSION_DENIED',
  },
];
