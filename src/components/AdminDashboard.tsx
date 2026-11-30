import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  onSnapshot,
  orderBy,
  query,
  type Timestamp,
} from 'firebase/firestore';
import { LogOut, MessageSquare, Search } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { Conversation } from '../types';
import { ChatRoom } from './ChatRoom';

interface AdminDashboardProps {
  onSignOut: () => void;
}

/**
 * Formats conversation update time cleanly for the friend list sidebar.
 */
function formatListTime(ts: Timestamp | null): string {
  if (!ts) return '';
  const date = ts.toDate();
  const now = new Date();
  const isToday =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();

  return isToday
    ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

/**
 * Zablon's Admin Inbox.
 * Shows every friend who has started a conversation on the left,
 * and opens that private chat when clicked.
 */
export function AdminDashboard({ onSignOut }: AdminDashboardProps) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedFriendUid, setSelectedFriendUid] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');

  // Listen in real time to all friends' conversations ordered by most recently active.
  useEffect(() => {
    const q = query(collection(db, 'conversations'), orderBy('updatedAt', 'desc'));

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const items: Conversation[] = snapshot.docs.map((docSnap) => {
          const data = docSnap.data();
          const lastSender =
            data.lastMessageSender === 'friend' || data.lastMessageSender === 'admin'
              ? data.lastMessageSender
              : 'none';
          return {
            id: docSnap.id,
            friendUid: String(data.friendUid || docSnap.id),
            friendName: String(data.friendName || 'Friend'),
            lastMessageText: String(data.lastMessageText || ''),
            lastMessageSender: lastSender,
            createdAt: (data.createdAt as Timestamp | null) ?? null,
            updatedAt: (data.updatedAt as Timestamp | null) ?? null,
          };
        });
        setConversations(items);
        setIsLoading(false);
      },
      (error) => {
        setIsLoading(false);
        handleFirestoreError(error, OperationType.LIST, 'conversations');
      }
    );

    return () => unsubscribe();
  }, []);

  // Filter friends by search input.
  const filteredConversations = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((conv) =>
      conv.friendName.toLowerCase().includes(q)
    );
  }, [conversations, searchTerm]);

  const selectedConversation = useMemo(
    () => conversations.find((c) => c.friendUid === selectedFriendUid) ?? null,
    [conversations, selectedFriendUid]
  );

  return (
    <div className="h-[100dvh] w-full flex bg-[#f7f8fa] overflow-hidden">
      {/* Left Sidebar: Friends List (hidden on mobile when a chat is open) */}
      <aside
        className={`${
          selectedConversation ? 'hidden lg:flex' : 'flex'
        } w-full lg:w-80 xl:w-96 shrink-0 flex-col bg-white border-r border-slate-200`}
      >
        {/* Top Bar */}
        <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <h1 className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            Zablon Chat
          </h1>
          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            <LogOut className="h-4 w-4" />
            Sign out
          </button>
        </div>

        {/* Search Input */}
        <div className="p-3 border-b border-slate-100 shrink-0">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search friends..."
              aria-label="Search friends"
              className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-[#f7f8fa] pl-9 pr-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-slate-900 focus:outline-none"
            />
          </div>
        </div>

        {/* Conversations List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {isLoading ? (
            <div className="p-6 text-center text-sm text-slate-500">
              Loading friends...
            </div>
          ) : filteredConversations.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-medium text-slate-700">
                {searchTerm ? 'No matching friends' : 'No friends have joined yet'}
              </p>
              <p className="mt-1 text-xs text-slate-500 leading-relaxed">
                {searchTerm
                  ? 'Try a different name.'
                  : 'Once a friend logs in with the shared password, their chat will appear here.'}
              </p>
            </div>
          ) : (
            filteredConversations.map((conv) => {
              const isSelected = conv.friendUid === selectedFriendUid;
              const initial = conv.friendName.charAt(0).toUpperCase() || 'F';
              return (
                <button
                  key={conv.friendUid}
                  type="button"
                  onClick={() => setSelectedFriendUid(conv.friendUid)}
                  className={`w-full min-h-[68px] px-4 py-3 flex items-center gap-3 text-left transition-colors ${
                    isSelected ? 'bg-slate-100' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="h-10 w-10 rounded-full bg-slate-900 text-white font-display font-semibold text-sm flex items-center justify-center shrink-0">
                    {initial}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-medium text-sm text-slate-900 truncate">
                        {conv.friendName}
                      </span>
                      <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                        {formatListTime(conv.updatedAt)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500 truncate">
                      {conv.lastMessageText
                        ? `${conv.lastMessageSender === 'admin' ? 'You: ' : ''}${conv.lastMessageText}`
                        : 'Joined chat'}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Pane: Selected Conversation */}
      <main
        className={`${
          selectedConversation ? 'flex' : 'hidden lg:flex'
        } flex-1 flex-col min-w-0`}
      >
        {selectedConversation ? (
          <ChatRoom
            friendUid={selectedConversation.friendUid}
            friendName={selectedConversation.friendName}
            viewerRole="admin"
            viewerName="Zablon"
            onBack={() => setSelectedFriendUid(null)}
          />
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-6">
            <div className="h-12 w-12 rounded-2xl bg-white border border-slate-200 flex items-center justify-center text-slate-400 mb-4">
              <MessageSquare className="h-6 w-6" />
            </div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Select a friend to chat
            </h2>
            <p className="mt-1.5 text-sm text-slate-500 max-w-sm leading-relaxed">
              Click any friend on the left to read their private messages and reply in real time.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
