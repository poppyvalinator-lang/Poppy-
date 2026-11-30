import React, { useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { ArrowLeft, LogOut, Send } from 'lucide-react';
import {
  auth,
  db,
  handleFirestoreError,
  MAX_MESSAGE_LENGTH,
  MAX_NAME_LENGTH,
  MAX_PREVIEW_LENGTH,
  OperationType,
} from '../firebase';
import type { ChatMessage, UserRole } from '../types';

interface ChatRoomProps {
  friendUid: string;
  friendName: string;
  viewerRole: UserRole;
  viewerName: string;
  onBack?: () => void;
  onSignOut?: () => void;
}

/**
 * Formats a Firestore timestamp into a clean, readable time (e.g. "2:14 PM").
 */
function formatTimestamp(ts: Timestamp | null): string {
  if (!ts) return 'Sending...';
  const date = ts.toDate();
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/**
 * Real-time private chat room between one friend and Zablon.
 * - Friend's messages always appear on the LEFT.
 * - Zablon's messages always appear on the RIGHT.
 */
export function ChatRoom({
  friendUid,
  friendName,
  viewerRole,
  viewerName,
  onBack,
  onSignOut,
}: ChatRoomProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState('');

  const bottomRef = useRef<HTMLDivElement | null>(null);

  // Listen in real time to messages inside /conversations/{friendUid}/messages.
  useEffect(() => {
    setIsLoading(true);
    const messagesPath = `conversations/${friendUid}/messages`;
    const q = query(collection(db, 'conversations', friendUid, 'messages'), orderBy('createdAt', 'asc'));

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const loaded: ChatMessage[] = snapshot.docs.map((docSnap) => {
          const data = docSnap.data();
          return {
            id: docSnap.id,
            friendUid: String(data.friendUid || friendUid),
            senderUid: String(data.senderUid || ''),
            senderName: String(data.senderName || 'User'),
            senderRole: data.senderRole === 'admin' ? 'admin' : 'friend',
            text: String(data.text || ''),
            createdAt: (data.createdAt as Timestamp | null) ?? null,
          };
        });
        setMessages(loaded);
        setIsLoading(false);
      },
      (error) => {
        setIsLoading(false);
        handleFirestoreError(error, OperationType.LIST, messagesPath);
      }
    );

    return () => unsubscribe();
  }, [friendUid]);

  // Keep the chat scrolled to the newest message whenever messages update.
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  // Sends a message and updates the parent conversation preview in one atomic batch.
  async function handleSend() {
    const trimmed = draft.trim().slice(0, MAX_MESSAGE_LENGTH);
    if (!trimmed || isSending) return;
    if (!auth.currentUser) return;

    setSendError('');
    setIsSending(true);
    setDraft('');

    const cleanSenderName = (viewerRole === 'admin' ? 'Zablon' : viewerName).trim().slice(0, MAX_NAME_LENGTH) || 'Friend';
    const preview =
      trimmed.length > MAX_PREVIEW_LENGTH
        ? `${trimmed.slice(0, MAX_PREVIEW_LENGTH - 3)}...`
        : trimmed;

    const messageRef = doc(collection(db, 'conversations', friendUid, 'messages'));
    const convRef = doc(db, 'conversations', friendUid);
    const writePath = `conversations/${friendUid}/messages/${messageRef.id}`;

    try {
      const batch = writeBatch(db);
      batch.set(messageRef, {
        friendUid,
        senderUid: auth.currentUser.uid,
        senderName: cleanSenderName,
        senderRole: viewerRole,
        text: trimmed,
        createdAt: serverTimestamp(),
      });
      batch.update(convRef, {
        lastMessageText: preview,
        lastMessageSender: viewerRole,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (error) {
      setDraft(trimmed);
      if (error instanceof Error && error.message.includes('Missing or insufficient permissions')) {
        handleFirestoreError(error, OperationType.CREATE, writePath);
      }
      setSendError('Could not send message. Please check your connection and try again.');
    } finally {
      setIsSending(false);
    }
  }

  // Pressing Enter (without Shift) sends the message immediately.
  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSend();
    }
  }

  return (
    <div className="flex flex-col h-full bg-[#f7f8fa]">
      {/* Chat Header */}
      <header className="shrink-0 h-14 px-4 sm:px-6 bg-white border-b border-slate-200 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to friends list"
              className="lg:hidden min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
          )}
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-slate-900 truncate">
              {viewerRole === 'admin' ? friendName : 'Zablon'}
            </h2>
            <p className="text-xs text-slate-500 truncate">
              {viewerRole === 'admin'
                ? 'Private conversation'
                : `Chatting as ${friendName}`}
            </p>
          </div>
        </div>

        {onSignOut && (
          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[40px] inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            <LogOut className="h-4 w-4" />
            Sign out
          </button>
        )}
      </header>

      {/* Scrollable Messages Area */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-3">
        {isLoading ? (
          <div className="h-full flex items-center justify-center text-sm text-slate-500">
            Loading conversation...
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center max-w-xs mx-auto">
            <p className="font-display text-base font-semibold text-slate-800">
              No messages yet
            </p>
            <p className="mt-1 text-sm text-slate-500 leading-relaxed">
              {viewerRole === 'admin'
                ? `Send a message below to start chatting with ${friendName}.`
                : 'Say hello to Zablon below. Messages appear here in real time.'}
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            // Requirement: Friend's messages appear on the LEFT; Zablon's on the RIGHT.
            const isZablon = msg.senderRole === 'admin';
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isZablon ? 'items-end' : 'items-start'}`}
              >
                <div className="flex items-center gap-2 mb-1 px-1 text-[11px] text-slate-500">
                  <span className="font-medium text-slate-600">
                    {isZablon ? 'Zablon' : msg.senderName}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{formatTimestamp(msg.createdAt)}</span>
                </div>

                <div
                  className={`max-w-[82%] sm:max-w-[70%] px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                    isZablon
                      ? 'bg-slate-900 text-white rounded-2xl rounded-br-sm'
                      : 'bg-white border border-slate-200 text-slate-900 rounded-2xl rounded-bl-sm'
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Bottom Message Input Bar */}
      <div className="shrink-0 bg-white border-t border-slate-200 px-3 sm:px-6 py-3">
        {sendError && (
          <p className="mb-2 text-xs text-red-600">{sendError}</p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSend();
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              viewerRole === 'admin'
                ? `Reply to ${friendName}...`
                : 'Type a message to Zablon...'
            }
            maxLength={MAX_MESSAGE_LENGTH}
            aria-label="Message input"
            className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-[#f7f8fa] px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
          />
          <button
            type="submit"
            disabled={!draft.trim() || isSending}
            className="min-h-[44px] px-4 sm:px-5 rounded-xl bg-slate-900 text-white text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            <span>Send</span>
            <Send className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
