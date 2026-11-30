import type { Timestamp } from 'firebase/firestore';

/**
 * The two possible roles in Zablon Chat:
 * - 'friend': a friend chatting privately with Zablon (messages appear on the left)
 * - 'admin': Zablon himself replying from his inbox (messages appear on the right)
 */
export type UserRole = 'friend' | 'admin';

/**
 * Represents one friend's private conversation summary stored at:
 * /conversations/{friendUid}
 */
export interface Conversation {
  id: string;
  friendUid: string;
  friendName: string;
  lastMessageText: string;
  lastMessageSender: 'friend' | 'admin' | 'none';
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

/**
 * Represents one chat message stored at:
 * /conversations/{friendUid}/messages/{messageId}
 */
export interface ChatMessage {
  id: string;
  friendUid: string;
  senderUid: string;
  senderName: string;
  senderRole: UserRole;
  text: string;
  createdAt: Timestamp | null;
}

/**
 * Holds the active user's verified password session in React memory.
 * We intentionally keep this in React state instead of localStorage for safety.
 */
export interface VerifiedSession {
  role: UserRole;
  name: string;
  token: string;
}
